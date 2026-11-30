import * as CANNON from 'cannon-es';
import { describe, expect, it } from 'vitest';
import { diceOptions } from '../dice/catalog';
import type { DieModel } from '../dice/model';
import { seededRng } from './random';
import { diceScale, DiceTable, faceDownQuaternion } from './table';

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
  const bounds = new DiceTable().bounds;
  const shapes = () => [1, 2, 3, 4, 6, 7, 20, 99, 120].flatMap((n) => {
    const r = diceOptions(n);
    return r.status === 'ok' ? r.options : [];
  });

  it('keeps a single die at full size, whatever the shape', () => {
    for (const m of shapes()) expect(diceScale(m, 1, bounds), m.id).toBe(1);
  });

  it('shrinks crowded dice, never growing as dice are added', () => {
    for (const m of shapes()) {
      const sizes = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => diceScale(m, n, bounds));
      sizes.slice(1).forEach((s, i) => expect(s, m.id).toBeLessThanOrEqual(sizes[i]));
      expect(sizes[7], m.id).toBeLessThan(0.9);
      expect(sizes[7], m.id).toBeGreaterThanOrEqual(0.45);
    }
    // A few dice of an ordinary shape stay full size.
    expect(diceScale(model(20), 3, bounds)).toBe(1);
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
