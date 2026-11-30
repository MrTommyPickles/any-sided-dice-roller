import { describe, expect, it } from 'vitest';
import { diceOptions } from '../dice/catalog';
import type { DieModel } from '../dice/model';
import { seededRng } from './random';
import { DiceTable, faceDownQuaternion } from './table';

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
