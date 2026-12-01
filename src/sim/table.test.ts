import * as CANNON from 'cannon-es';
import { describe, expect, it } from 'vitest';
import { diceOptions } from '../dice/catalog';
import type { DieModel } from '../dice/model';
import { seededRng } from './random';
import { diceScale, diceScaleRange, DiceTable, faceDownQuaternion } from './table';
import { TABLE_SHAPES, TableOutline } from './tableShape';

const model = (n: number, id?: string): DieModel => {
  const r = diceOptions(n);
  if (r.status !== 'ok') throw new Error(`no die for ${n}`);
  return id ? r.options.find((m) => m.id === id)! : r.options[0];
};

describe('dice table', () => {
  it('reads the face lying on the table', () => {
    const t = new DiceTable(seededRng(1));
    for (const m of [model(4), model(20), model(7), model(16, 'trapezohedron-8')]) {
      t.setDice(m, 1);
      const d = t.dice[0];
      for (const f of m.valueFaces) {
        d.body.quaternion.copy(faceDownQuaternion(m.solid.normals[f]));
        expect(t.read(d)).toBe(m.values[f]);
      }
    }
  });

  it.each([
    [6, 3],
    [20, 2],
    [7, 3],
    [120, 1],
    [1, 3],
    [2, 3],
    [20, 8],
    [1, 8],
  ])('d%i x%i rolls and settles with valid results', (n, count) => {
    const t = new DiceTable(seededRng(n * 31 + count));
    let results: number[] | null = null;
    t.onSettled = (v) => (results = v);
    t.setDice(model(n), count);
    for (let roll = 0; roll < 3; roll++) {
      results = null;
      t.roll();
      for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
      expect(results, `roll ${roll}`).not.toBeNull();
      expect(results!.length).toBe(count);
      for (const v of results!) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(n);
      }
    }
  });

  it('freezes when halted and settles after resuming', () => {
    const t = new DiceTable(seededRng(5));
    let results: number[] | null = null;
    t.onSettled = (v) => (results = v);
    t.setDice(model(20), 2);
    t.roll();
    for (let i = 0; i < 10; i++) t.step(1 / 60);
    t.halt();
    expect(t.simulating).toBe(false);
    const frozen = t.dice.map((d) => d.body.position.clone());
    for (let i = 0; i < 60; i++) t.step(1 / 60);
    t.dice.forEach((d, i) => expect(d.body.position.almostEquals(frozen[i], 1e-9)).toBe(true));
    t.resume();
    expect(t.phase).toBe('rolling');
    for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
    expect(results).toHaveLength(2);
  });
});

describe('coin and d1', () => {
  const settle = (t: DiceTable) => {
    let results: number[] | null = null;
    t.onSettled = (v) => (results = v);
    t.roll();
    for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
    return results as number[] | null;
  };

  it('always brings a d1 to rest showing 1', () => {
    const t = new DiceTable(seededRng(11));
    t.setDice(model(1), 2);
    for (let i = 0; i < 12; i++) expect(settle(t)).toEqual([1, 1]);
    for (const d of t.dice) expect(d.righting).toBeNull();
  });

  /** Lay one d1 on its side, turned `angle` about its axis from 1-up, and let physics alone run. */
  const fallFrom = (angle: number) => {
    const m = model(1);
    const t = new DiceTable(seededRng(1));
    t.setDice(m, 1);
    const b = t.dice[0].body;
    // Base facet down, then turn about the cylinder's axis (z in the body frame, here world z).
    b.quaternion.copy(faceDownQuaternion(m.solid.normals[m.valueFaces[0]]));
    const turn = new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(0, 0, 1), angle);
    b.quaternion.copy(turn.mult(b.quaternion));
    b.position.set(0, 1.5, 0);
    t.phase = 'halted';
    t.resume(); // start a roll without a throw
    let righted = false;
    for (let i = 0; i < 60 * 8 && t.simulating; i++) {
      t.step(1 / 60);
      righted ||= t.dice[0].righting !== null;
    }
    return { value: t.dice[0].value, righted };
  };

  it('rolls a d1 off its long side by physics alone', () => {
    // Long side up (the 1 facing down), nudged 2° off balance.
    expect(fallFrom(Math.PI - 0.035)).toEqual({ value: 1, righted: false });
    expect(fallFrom(-Math.PI + 0.035)).toEqual({ value: 1, righted: false });
  });

  it('settles a d1 dropped on its side with the 1 up, by physics alone', () => {
    for (const a of [0.3, 1.2, 2, -1, -2.5]) expect(fallFrom(a), `from ${a}`).toEqual({ value: 1, righted: false });
  });

  it('flips a coin to both faces', () => {
    const t = new DiceTable(seededRng(3));
    t.setDice(model(2), 1);
    const seen = new Set<number>();
    for (let i = 0; i < 16; i++) seen.add(settle(t)![0]);
    expect([...seen].sort()).toEqual([1, 2]);
  });
});

describe('dice scale', () => {
  const area = new DiceTable().outline.area;
  const shapes = () => [1, 2, 3, 4, 6, 7, 20, 99, 120].flatMap((n) => {
    const r = diceOptions(n);
    return r.status === 'ok' ? r.options : [];
  });

  it('keeps a single die at full size, whatever the shape', () => {
    for (const m of shapes()) expect(diceScale(m, 1, area), m.id).toBe(1);
  });

  it('shrinks crowded dice, never growing as dice are added', () => {
    for (const m of shapes()) {
      const sizes = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => diceScale(m, n, area));
      sizes.slice(1).forEach((s, i) => expect(s, m.id).toBeLessThanOrEqual(sizes[i]));
      expect(sizes[7], m.id).toBeLessThan(0.9);
      expect(sizes[7], m.id).toBeGreaterThanOrEqual(0.45);
    }
    // A few dice of an ordinary shape stay full size.
    expect(diceScale(model(20), 3, area)).toBe(1);
  });

  it('lets the player resize dice within limits', () => {
    for (const m of shapes()) {
      for (const n of [1, 3, 8]) {
        const r = diceScaleRange(m, n, area);
        expect(r.min, m.id).toBe(0.45);
        expect(r.max, m.id).toBeLessThanOrEqual(1.5);
        expect(r.max, m.id).toBeGreaterThanOrEqual(r.auto);
        expect(r.auto, m.id).toBeGreaterThanOrEqual(r.min);
        expect(diceScale(m, n, area, 1)).toBe(r.auto);
        expect(diceScale(m, n, area, 0.01)).toBe(r.min);
        expect(diceScale(m, n, area, 100)).toBe(r.max);
        // Where the automatic size isn't clamped, the dice cover 12% of the table at it, and the
        // covered area grows with the square of the size: at their largest, at most 30%.
        if (r.auto > r.min && r.auto < 1) {
          expect(0.12 * (r.max / r.auto) ** 2, m.id).toBeLessThanOrEqual(0.3 + 1e-9);
        }
      }
    }
  });

  it.each([
    ['largest', 100],
    ['smallest', 0.01],
  ])('rolls the %s dice on every table', (_, size) => {
    for (const { id } of TABLE_SHAPES) {
      for (const [n, count] of [[20, 8], [6, 1]]) {
        const t = new DiceTable(seededRng(count + n), id);
        t.size = size;
        t.setDice(model(n), count);
        expect(t.scale).toBe(size > 1 ? t.scaleRange.max : t.scaleRange.min);
        let results: number[] | null = null;
        t.onSettled = (v) => (results = v);
        t.roll(count % 2 ? [-1, 0] : [0, 1]);
        for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
        expect(results, `${id} d${n}x${count}`).toHaveLength(count);
        for (const d of t.dice) expect(t.outline.inset([d.body.position.x, d.body.position.z])).toBeGreaterThan(0);
      }
    }
  });

  it('builds the physics at that size', () => {
    const t = new DiceTable(seededRng(2));
    const m = model(20);
    t.setDice(m, 8);
    expect(t.scale).toBeLessThan(1);
    const shape = t.dice[0].body.shapes[0] as CANNON.ConvexPolyhedron;
    const radius = (vs: { x: number; y: number; z: number }[]) => Math.max(...vs.map((v) => Math.hypot(v.x, v.y, v.z)));
    const full = Math.max(...m.solid.vertices.map((v) => Math.hypot(...v)));
    expect(radius(shape.vertices)).toBeCloseTo(full * t.scale, 9);
  });
});

describe('locking settled dice', () => {
  it('locks each die as soon as it has a value, and nothing moves it after', () => {
    const t = new DiceTable(seededRng(4));
    t.setDice(model(6), 8);
    const lockedAt = new Map<number, CANNON.Vec3>();
    let earlyLocks = 0;
    t.onDieLocked = (i) => {
      lockedAt.set(i, t.dice[i].body.position.clone());
      if (t.dice.some((d) => !d.locked)) earlyLocks++;
    };
    let results: number[] | null = null;
    t.onSettled = (v) => (results = v);
    t.roll();
    for (let i = 0; i < 60 * 30 && !results; i++) {
      t.step(1 / 60);
      for (const [j, p] of lockedAt) {
        const d = t.dice[j];
        expect(d.locked).toBe(true);
        expect(d.body.position.almostEquals(p, 1e-9), `die ${j} moved after locking`).toBe(true);
      }
    }
    expect(results).toHaveLength(8);
    // Dice lock one by one, not all at the end.
    expect(earlyLocks).toBeGreaterThan(0);
    // Each locked value is the one it reports at the end.
    t.dice.forEach((d, i) => d.locked && expect(results![i]).toBe(d.value));
  });

  it('re-rolls only the die that is picked up and flicked', () => {
    const t = new DiceTable(seededRng(9));
    t.setDice(model(20), 4);
    let results: number[] | null = null;
    t.onSettled = (v) => (results = v);
    t.roll();
    for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
    const first = results!;
    expect(t.dice.every((d) => d.locked)).toBe(true);

    results = null;
    const b = t.dice[0].body;
    t.grabDie(0, [b.position.x, b.position.y, b.position.z]);
    expect(t.dice[0].locked).toBe(false);
    expect(t.dice.slice(1).every((d) => d.locked)).toBe(true);
    for (let i = 0; i < 20; i++) {
      t.moveHand([b.position.x + 0.1 * i, 2.6, b.position.z]);
      t.step(1 / 60);
    }
    t.release();
    for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
    expect(results).toHaveLength(4);
    expect(results!.slice(1)).toEqual(first.slice(1));
  });
});

describe('table shapes', () => {
  it('describes each outline consistently', () => {
    for (const t of TABLE_SHAPES) {
      const o = new TableOutline(t);
      // All about the same size, so dice come out about the same size on each.
      expect(o.area, t.id).toBeGreaterThan(95);
      expect(o.area, t.id).toBeLessThan(110);
      expect(o.inset([0, 0]), t.id).toBeGreaterThan(3.5);
      for (const c of o.corners) expect(Math.abs(o.inset(c)), t.id).toBeLessThan(1e-9);
      // Clamping lands inside (by the margin) and leaves inside points alone.
      for (const p of [[20, 3], [-9, -9], [0, 30], [6, 5]] as const) {
        expect(o.inset(o.clamp([p[0], p[1]], 1)), t.id).toBeGreaterThan(1 - 1e-6);
      }
      expect(o.clamp([0.5, -0.5], 1)).toEqual([0.5, -0.5]);
      // The rim's outer edge is the outline grown evenly on every side.
      const outer = new TableOutline({ ...t, corners: o.grown(0.45) });
      for (const c of o.corners) expect(outer.inset(c), t.id).toBeCloseTo(0.45, 9);
    }
    const hex = new TableOutline(TABLE_SHAPES.find((t) => t.id === 'hexagon')!);
    expect(hex.edges).toHaveLength(6);
    expect(hex.chord(0)).toEqual([expect.closeTo(-6.2 * Math.sin(Math.PI / 3), 9), expect.closeTo(6.2 * Math.sin(Math.PI / 3), 9)]);
    expect(hex.chord(6.3)).toBeNull();
  });

  it.each(TABLE_SHAPES.map((t) => t.id))('lays out, rolls and settles 8 dice on the %s table', (id) => {
    const t = new DiceTable(seededRng(id.length * 7), id);
    const inside = () => {
      for (const d of t.dice) expect(t.outline.inset([d.body.position.x, d.body.position.z])).toBeGreaterThan(0);
    };
    for (const n of [6, 20, 1]) {
      t.setDice(model(n), 8);
      inside();
      let results: number[] | null = null;
      t.onSettled = (v) => (results = v);
      for (let roll = 0; roll < 2; roll++) {
        results = null;
        t.roll();
        for (let i = 0; i < 60 * 30 && !results; i++) t.step(1 / 60);
        expect(results, `d${n} roll ${roll}`).toHaveLength(8);
        inside();
      }
    }
  });

  it.each([
    ['wide view', [0, 1]],
    ['tall view', [-1, 0]],
  ] as const)('tosses a full hand of dice in over the near rim, to spread over the table (%s)', (_, toward) => {
    for (const { id } of TABLE_SHAPES) {
      const t = new DiceTable(seededRng(21), id);
      t.setDice(model(20), 8);
      const along = (d: { body: CANNON.Body }) => d.body.position.x * toward[0] + d.body.position.z * toward[1];
      const ends: number[] = [];
      for (let roll = 0; roll < 4; roll++) {
        let results: number[] | null = null;
        t.onSettled = (v) => (results = v);
        t.roll([...toward]);
        // Every die starts beyond the edge nearest the viewer, above the rim.
        for (const d of t.dice) {
          expect(t.outline.inset([d.body.position.x, d.body.position.z])).toBeLessThan(0);
          expect(along(d)).toBeGreaterThan(0);
          expect(d.body.position.y).toBeGreaterThan(1);
        }
        // Every die flies in with the others: none is put back on the table somewhere else.
        let prev = t.dice.map((d) => d.body.position.clone());
        for (let i = 0; i < 60 * 30 && !results; i++) {
          t.step(1 / 60);
          t.dice.forEach((d, j) => expect(d.body.position.distanceTo(prev[j]), `${id} die ${j} jumped`).toBeLessThan(1));
          prev = t.dice.map((d) => d.body.position.clone());
        }
        expect(results).toHaveLength(8);
        for (const d of t.dice) {
          expect(d.through).toBeNull();
          expect(t.outline.inset([d.body.position.x, d.body.position.z])).toBeGreaterThan(0);
          ends.push(along(d));
        }
      }
      // Spread around the middle: not piled up at either end.
      const reach = Math.max(...t.outline.corners.map((c) => c[0] * toward[0] + c[1] * toward[1]));
      const mean = ends.reduce((a, b) => a + b) / ends.length / reach;
      expect(Math.abs(mean), id).toBeLessThan(0.45);
      expect(ends.filter((a) => a < -0.5 * reach).length / ends.length, id).toBeLessThan(0.6);
      expect(ends.filter((a) => a > 0.5 * reach).length / ends.length, id).toBeLessThan(0.6);
    }
  });

  it('tosses dice so they tumble over a few times after landing, as real dice do', () => {
    const m = model(6);
    let tumbles = 0;
    let dice = 0;
    for (const seed of [1, 2, 3, 4]) {
      const t = new DiceTable(seededRng(seed));
      t.setDice(m, 3);
      for (let roll = 0; roll < 4; roll++) {
        let results: number[] | null = null;
        t.onSettled = (v) => (results = v);
        t.roll(roll % 2 ? [-1, 0] : [0, 1]);
        // Count changes of the face lying lowest, from first touching down until the die locks.
        const down = t.dice.map(() => -1);
        for (let i = 0; i < 60 * 30 && !results; i++) {
          t.step(1 / 60);
          t.dice.forEach((d, j) => {
            if (d.locked || d.through || d.body.position.y > 1.4) return;
            const ys = m.solid.normals.map((n) => d.body.quaternion.vmult(new CANNON.Vec3(...n)).y);
            const f = ys.indexOf(Math.min(...ys));
            if (down[j] >= 0 && f !== down[j]) tumbles++;
            down[j] = f;
          });
        }
        dice += t.dice.length;
      }
    }
    // Before the throw was made low and lively, a d6 went over about once on average.
    expect(tumbles / dice).toBeGreaterThan(1.8);
  });

  it('switches tables, rebuilding the walls', () => {
    const t = new DiceTable(seededRng(3));
    const walls = () => t.world.bodies.filter((b) => b.shapes[0] instanceof CANNON.Plane).length;
    expect(walls()).toBe(1 + 4); // floor + sides
    t.setTable('hexagon');
    expect(walls()).toBe(1 + 6);
    t.setTable('round');
    expect(walls()).toBe(1 + 32);
    expect(t.outline.shape.id).toBe('round');
  });
});
