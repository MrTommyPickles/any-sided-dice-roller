import { describe, expect, it } from 'vitest';
import type { V3 } from '../math/vec';
import { analyze, fromHalfspaces, massProperties, restMargin } from './polyhedron';

const cubeNormals: V3[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];
const cubePlanes = cubeNormals.map((n) => ({ n, d: 1 }));

describe('polyhedron', () => {
  it('builds a cube from half-spaces', () => {
    const s = analyze(fromHalfspaces(cubePlanes));
    expect(s.vertices.length).toBe(8);
    expect(s.faces.every((f) => f.length === 4)).toBe(true);
    expect(s.edges.length).toBe(12);
    s.offsets.forEach((d) => expect(d).toBeCloseTo(1));
  });

  it('computes exact mass properties', () => {
    const m = massProperties(analyze(fromHalfspaces(cubePlanes)));
    expect(m.volume).toBeCloseTo(8);
    expect(m.surfaceArea).toBeCloseTo(24);
    // Solid cube of side 2, density 1: I = m (a² + a²) / 12 = 8 · 8 / 12.
    expect(m.inertia[0]).toBeCloseTo(64 / 12);
    expect(m.inertia[1]).toBeCloseTo(0);
    m.centerOfMass.forEach((c) => expect(c).toBeCloseTo(0));
  });

  it('measures rest margins', () => {
    const s = analyze(fromHalfspaces(cubePlanes));
    expect(restMargin(s, 0)).toBeCloseTo(1);
    // A centre of mass far off to the side cannot balance on that face.
    expect(restMargin(s, 2, [1.6, 0, 0])).toBeLessThan(0);
  });
});
