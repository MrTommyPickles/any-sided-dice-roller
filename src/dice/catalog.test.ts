import { describe, expect, it } from 'vitest';
import { cross, dot, sub } from '../math/vec';
import { diceOptions, MAX_SIDES, MIN_POLYHEDRAL_SIDES } from './catalog';
import { createModel, type DieModel } from './model';
import { ALL_ORBIT_SHAPES, closedShapesFor } from './shapes';
import { isFaceTransitive } from './verify';

const allSides = Array.from({ length: MAX_SIDES - MIN_POLYHEDRAL_SIDES + 1 }, (_, i) => i + MIN_POLYHEDRAL_SIDES);

function expectSoundDie(m: DieModel) {
  const s = m.solid;
  // Euler characteristic of a convex polyhedron.
  expect(s.vertices.length - s.edges.length + s.faces.length).toBe(2);
  for (let f = 0; f < s.faces.length; f++) {
    // Convex: every vertex is on or inside every face plane.
    for (const v of s.vertices) expect(dot(s.normals[f], v)).toBeLessThanOrEqual(s.offsets[f] + 1e-9);
    // Outward orientation: counter-clockwise loop around the outward normal.
    const [a, b, c] = s.faces[f].slice(0, 3).map((i) => s.vertices[i]);
    expect(dot(cross(sub(b, a), sub(c, a)), s.normals[f])).toBeGreaterThan(0);
  }
  expect(m.valueFaces.length).toBe(m.sides);
  // Numbers 1..n each exactly once.
  expect(m.valueFaces.map((f) => m.values[f]).sort((a, b) => a - b)).toEqual(Array.from({ length: m.sides }, (_, i) => i + 1));
  // Fair by symmetry: every numbered face maps onto every other.
  expect(isFaceTransitive(s, m.valueFaces), `${m.id} is face-transitive`).toBe(true);
  // Each numbered face is a stable rest; any blank face (long-die caps) cannot hold the die.
  expect(m.minValueRestMargin).toBeGreaterThan(0);
  expect(m.maxBlankRestMargin).toBeLessThan(0);
  expect(m.readable).toBe(true);
  // Inertia is diagonal (the physics engine only supports a diagonal local tensor).
  [1, 2, 3, 5, 6, 7].forEach((i) => expect(Math.abs(m.inertia[i])).toBeLessThan(1e-9));
}

describe('dice options', () => {
  it.each(allSides)('offers only fair dice for %i sides', (n) => {
    const res = diceOptions(n);
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    expect(res.options.length).toBeGreaterThan(0);
    for (const m of res.options) {
      expect(m.sides).toBe(n);
      expectSoundDie(m);
    }
    if (n % 2) {
      expect(res.options.map((m) => m.family)).toEqual(['long']);
      expect(res.note).toMatch(/No closed solid/);
      expect(res.suggestions).toEqual([n - 1, n + 1].filter((k) => k >= MIN_POLYHEDRAL_SIDES && k <= MAX_SIDES));
    } else {
      expect(res.options.every((m) => m.family !== 'long')).toBe(true);
      expect(res.note).toBeNull();
      // Closed dice are isohedral over all their faces, not just the numbered ones.
      for (const m of res.options) expect(m.valueFaces.length).toBe(m.solid.faces.length);
    }
  });

  it('defaults to the Platonic solid where one exists, else the roundest', () => {
    const first = (n: number) => {
      const r = diceOptions(n);
      return r.status === 'ok' ? r.options[0].id : null;
    };
    expect(first(4)).toBe('tetrahedron');
    expect(first(6)).toBe('cube');
    expect(first(8)).toBe('octahedron');
    expect(first(12)).toBe('dodecahedron');
    expect(first(20)).toBe('icosahedron');
    expect(first(10)).toBe('trapezohedron-5');
    expect(first(120)).toBe('disdyakis-triacontahedron');
  });

  it('builds every Platonic and Catalan solid in canonical form', () => {
    for (const spec of ALL_ORBIT_SHAPES) {
      const def = closedShapesFor(spec.sides).find((d) => d.id === spec.id)!;
      const m = createModel(def);
      expect(m.solid.faces.length).toBe(spec.sides);
      // Canonical: every edge is tangent to one common midsphere.
      const r = m.solid.edges.map((e) => {
        const a = m.solid.vertices[e.a];
        const ab = sub(m.solid.vertices[e.b], a);
        const t = -dot(a, ab) / dot(ab, ab);
        return Math.hypot(a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]);
      });
      expect(Math.max(...r) - Math.min(...r), spec.id).toBeLessThan(1e-6);
    }
  });

  it.each([
    [NaN, /whole number/],
    [0, /at least 1 side/],
    [121, /up to 120/],
    [1000, /up to 120/],
    [7.5, /whole number/],
  ])('advises a different number for %s', (n, msg) => {
    const res = diceOptions(n);
    expect(res.status).toBe('invalid');
    if (res.status !== 'invalid') return;
    expect(res.message).toMatch(msg);
    expect(res.suggestions.length).toBeGreaterThan(0);
    for (const s of res.suggestions) expect(diceOptions(s).status).toBe('ok');
  });
});

describe('coin and d1', () => {
  const only = (n: number) => {
    const r = diceOptions(n);
    if (r.status !== 'ok') throw new Error(`no option for ${n}`);
    expect(r.options).toHaveLength(1);
    expect(r.note).toBeTruthy();
    return r.options[0];
  };

  it('offers a fair coin for 2', () => {
    const m = only(2);
    expect(m.family).toBe('coin');
    const s = m.solid;
    expect(s.vertices.length - s.edges.length + s.faces.length).toBe(2);
    expect(m.valueFaces.map((f) => m.values[f]).sort()).toEqual([1, 2]);
    // Each face carries the other's number, which ends up on top.
    for (const f of m.valueFaces) {
      const site = m.sites[f]!;
      expect(site.kind).toBe('face');
      if (site.kind === 'face') expect(m.valueFaces).toContain(site.face);
    }
    expect(isFaceTransitive(s, m.valueFaces)).toBe(true);
    expect(m.minValueRestMargin).toBeGreaterThan(0);
    [1, 2, 3, 5, 6, 7].forEach((i) => expect(Math.abs(m.inertia[i])).toBeLessThan(1e-9));
  });

  it('offers a d1 that rests on its side with the 1 on top', () => {
    const m = only(1);
    expect(m.family).toBe('cylinder');
    const s = m.solid;
    expect(s.vertices.length - s.edges.length + s.faces.length).toBe(2);
    for (let f = 0; f < s.faces.length; f++) {
      for (const v of s.vertices) expect(dot(s.normals[f], v)).toBeLessThanOrEqual(s.offsets[f] + 1e-9);
      const [a, b, c] = s.faces[f].slice(0, 3).map((i) => s.vertices[i]);
      expect(dot(cross(sub(b, a), sub(c, a)), s.normals[f])).toBeGreaterThan(0);
    }
    expect(m.valueFaces).toHaveLength(1);
    expect(m.values[m.valueFaces[0]]).toBe(1);
    expect(m.sites[m.valueFaces[0]]?.kind).toBe('face');
    expect(m.minValueRestMargin).toBeGreaterThan(0);
    [1, 2, 3, 5, 6, 7].forEach((i) => expect(Math.abs(m.inertia[i])).toBeLessThan(1e-9));
    // Weighted toward the long side: the body origin (centre of mass) is below the axis, on the
    // side of the base it rests on. Rollers sit on the axis and fit inside the slanted ends.
    const base = s.normals[m.valueFaces[0]];
    const axis = m.rollers[0].center;
    expect(m.rollers.length).toBeGreaterThanOrEqual(1);
    expect(dot(axis, base)).toBeLessThan(-0.1);
    for (const r of m.rollers) {
      const [, , capA, capB] = [0, 0, s.faces.length - 2, s.faces.length - 1];
      for (const cap of [capA, capB]) {
        expect(s.offsets[cap] - dot(s.normals[cap], r.center)).toBeGreaterThanOrEqual(r.radius - 1e-9);
      }
    }
  });
});
