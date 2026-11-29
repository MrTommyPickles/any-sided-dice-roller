/**
 * Finite point groups (3x3 orthogonal matrices) used to generate face normals.
 *
 * A die whose face normals form a single orbit under a symmetry group, with every face
 * plane at the same distance from the centre, is face-transitive (isohedral): any face
 * can be carried onto any other by a symmetry of the solid. That is what makes it fair.
 */
import type { V3 } from './vec';

/** Row-major 3x3 matrix. */
export type M3 = readonly number[];

export const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const INVERSION: M3 = [-1, 0, 0, 0, -1, 0, 0, 0, -1];

export function mul(a: M3, b: M3): M3 {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return r;
}

export function apply(m: M3, v: V3): V3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/** Rotation about a (not necessarily unit) axis by `angle` radians (Rodrigues). */
export function rotation(axis: V3, angle: number): M3 {
  const l = Math.hypot(axis[0], axis[1], axis[2]);
  const [x, y, z] = [axis[0] / l, axis[1] / l, axis[2] / l];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

const sameMatrix = (a: M3, b: M3, eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);

/** Smallest group containing the generators (breadth-first closure). */
export function closure(generators: M3[], limit = 1000): M3[] {
  const elements: M3[] = [IDENTITY];
  for (let i = 0; i < elements.length; i++) {
    for (const g of generators) {
      const p = mul(elements[i], g);
      if (!elements.some((e) => sameMatrix(e, p))) {
        elements.push(p);
        if (elements.length > limit) throw new Error('Group closure did not terminate');
      }
    }
  }
  return elements;
}

/** Distinct images of `seed` under every element of `group`. */
export function orbit(group: M3[], seed: V3, eps = 1e-9): V3[] {
  const out: V3[] = [];
  for (const g of group) {
    const p = apply(g, seed);
    if (!out.some((q) => Math.abs(q[0] - p[0]) < eps && Math.abs(q[1] - p[1]) < eps && Math.abs(q[2] - p[2]) < eps)) {
      out.push(p);
    }
  }
  return out;
}

export const PHI = (1 + Math.sqrt(5)) / 2;

const C3: M3 = [0, 0, 1, 1, 0, 0, 0, 1, 0]; // (x,y,z) -> (z,x,y), 3-fold about (1,1,1)
const C2X: M3 = [1, 0, 0, 0, -1, 0, 0, 0, -1]; // 2-fold about x
const C4Z: M3 = [0, -1, 0, 1, 0, 0, 0, 0, 1]; // 4-fold about z
const SWAP_XY: M3 = [0, 1, 0, 1, 0, 0, 0, 0, 1]; // mirror x = y
// 5-fold about an icosahedron vertex (0, 1, φ) in the standard (0, ±1, ±φ) frame.
const C5: M3 = rotation([0, 1, PHI], (2 * Math.PI) / 5);

function lazy<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

/** Chiral tetrahedral group T (12). */
export const groupT = lazy(() => closure([C2X, C3]));
/** Full tetrahedral group Td (24). */
export const groupTd = lazy(() => closure([C2X, C3, SWAP_XY]));
/** Chiral octahedral group O (24). */
export const groupO = lazy(() => closure([C4Z, C3]));
/** Full octahedral group Oh (48). */
export const groupOh = lazy(() => closure([C4Z, C3, INVERSION]));
/** Chiral icosahedral group I (60). */
export const groupI = lazy(() => closure([C2X, C3, C5]));
/** Full icosahedral group Ih (120). */
export const groupIh = lazy(() => closure([C2X, C3, C5, INVERSION]));
