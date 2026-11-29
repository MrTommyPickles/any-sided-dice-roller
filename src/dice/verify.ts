/**
 * Independent fairness check: for faces A and B, search for an orthogonal map of the whole
 * solid onto itself that carries A onto B. If one exists for every pair (A, B) of numbered
 * faces, the die is face-transitive, so every face has exactly the same chance by symmetry.
 * This does not trust the construction; it only looks at the final vertices and faces.
 */
import type { M3 } from '../math/groups';
import { apply } from '../math/groups';
import type { V3 } from '../math/vec';
import type { Solid } from './polyhedron';

function inverse3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}

function mul(a: number[], b: number[]): number[] {
  const r: number[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
  return r;
}

/** Matrix whose columns are the three vectors. */
const columns = (p: V3, q: V3, r: V3) => [p[0], q[0], r[0], p[1], q[1], r[1], p[2], q[2], r[2]];

function isOrthogonal(m: number[], eps: number): boolean {
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const d = m[i * 3] * m[j * 3] + m[i * 3 + 1] * m[j * 3 + 1] + m[i * 3 + 2] * m[j * 3 + 2];
      if (Math.abs(d - (i === j ? 1 : 0)) > eps) return false;
    }
  }
  return true;
}

function mapsVerticesOntoThemselves(solid: Solid, m: M3, eps: number): boolean {
  return solid.vertices.every((v) => {
    const w = apply(m, v);
    return solid.vertices.some((u) => Math.abs(u[0] - w[0]) < eps && Math.abs(u[1] - w[1]) < eps && Math.abs(u[2] - w[2]) < eps);
  });
}

/** A symmetry of `solid` (about the origin) taking face `from` to face `to`, or null. */
export function symmetryBetween(solid: Solid, from: number, to: number, eps = 1e-6): M3 | null {
  const A = solid.faces[from];
  const B = solid.faces[to];
  if (A.length !== B.length) return null;
  const m = A.length;
  const P = solid.vertices;
  const inv = inverse3(columns(P[A[0]], P[A[1]], P[A[2]]));
  if (!inv) return null;
  for (let shift = 0; shift < m; shift++) {
    for (const dir of [1, -1]) {
      const idx = (k: number) => B[(((shift + dir * k) % m) + m) % m];
      const map = mul(columns(P[idx(0)], P[idx(1)], P[idx(2)]), inv);
      if (!isOrthogonal(map, eps)) continue;
      if (mapsVerticesOntoThemselves(solid, map, eps)) return map;
    }
  }
  return null;
}

/** True if every face in `faces` can be carried onto every other by a symmetry of the solid. */
export function isFaceTransitive(solid: Solid, faces: number[]): boolean {
  // Transitivity from one face suffices: compose maps for any other pair.
  return faces.every((f) => symmetryBetween(solid, faces[0], f) !== null);
}
