/** Convex polyhedron construction and measurement. */
import { add, average, cross, dot, length, normalize, scale, sub, type V3 } from '../math/vec';

export interface Polyhedron {
  vertices: V3[];
  /** Vertex index loops. After `analyze`, counter-clockwise seen from outside. */
  faces: number[][];
}

export interface Plane {
  n: V3;
  d: number;
}

export interface Edge {
  a: number;
  b: number;
  faces: [number, number];
}

export interface Solid extends Polyhedron {
  normals: V3[];
  /** Plane offsets: dot(normals[f], x) = offsets[f] on face f. */
  offsets: number[];
  /** Area centroids of the faces. */
  centroids: V3[];
  edges: Edge[];
  edgeIndex: Map<string, number>;
}

export const edgeKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/**
 * Intersection of half-spaces dot(n, x) <= d (origin must be strictly inside).
 * Brute force over plane triples — fine for the <= ~120 planes we use.
 */
export function fromHalfspaces(input: Plane[]): Polyhedron {
  const planes = input.map((p) => {
    const l = length(p.n);
    return { n: scale(p.n, 1 / l), d: p.d / l };
  });
  const m = planes.length;
  const s = Math.max(...planes.map((p) => p.d));
  const nx = Float64Array.from(planes, (p) => p.n[0]);
  const ny = Float64Array.from(planes, (p) => p.n[1]);
  const nz = Float64Array.from(planes, (p) => p.n[2]);
  const pd = Float64Array.from(planes, (p) => p.d);
  const feasEps = 1e-9 * s;
  const dupEps = 1e-7 * s;
  const verts: V3[] = [];

  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const ijx = ny[i] * nz[j] - nz[i] * ny[j];
      const ijy = nz[i] * nx[j] - nx[i] * nz[j];
      const ijz = nx[i] * ny[j] - ny[i] * nx[j];
      if (ijx * ijx + ijy * ijy + ijz * ijz < 1e-20) continue;
      for (let k = j + 1; k < m; k++) {
        const det = ijx * nx[k] + ijy * ny[k] + ijz * nz[k];
        if (Math.abs(det) < 1e-10) continue;
        const jkx = ny[j] * nz[k] - nz[j] * ny[k];
        const jky = nz[j] * nx[k] - nx[j] * nz[k];
        const jkz = nx[j] * ny[k] - ny[j] * nx[k];
        const kix = ny[k] * nz[i] - nz[k] * ny[i];
        const kiy = nz[k] * nx[i] - nx[k] * nz[i];
        const kiz = nx[k] * ny[i] - ny[k] * nx[i];
        const x = (pd[i] * jkx + pd[j] * kix + pd[k] * ijx) / det;
        const y = (pd[i] * jky + pd[j] * kiy + pd[k] * ijy) / det;
        const z = (pd[i] * jkz + pd[j] * kiz + pd[k] * ijz) / det;
        let feasible = true;
        for (let q = 0; q < m; q++) {
          if (nx[q] * x + ny[q] * y + nz[q] * z > pd[q] + feasEps) {
            feasible = false;
            break;
          }
        }
        if (!feasible) continue;
        if (verts.some((v) => Math.abs(v[0] - x) < dupEps && Math.abs(v[1] - y) < dupEps && Math.abs(v[2] - z) < dupEps)) {
          continue;
        }
        verts.push([x, y, z]);
      }
    }
  }

  const onEps = 1e-6 * s;
  const faces = planes.map((p, f) => {
    const idx = verts.flatMap((v, vi) => (Math.abs(dot(p.n, v) - p.d) < onEps ? [vi] : []));
    if (idx.length < 3) throw new Error(`Half-space ${f} does not form a face`);
    return sortAround(idx, verts, p.n);
  });
  return { vertices: verts, faces };
}

/** Order vertex indices counter-clockwise around normal `n`. */
function sortAround(idx: number[], verts: V3[], n: V3): number[] {
  const c = average(idx.map((i) => verts[i]));
  const u = normalize(sub(verts[idx[0]], c));
  const w = cross(n, u);
  const angle = (i: number) => {
    const r = sub(verts[i], c);
    return Math.atan2(dot(r, w), dot(r, u));
  };
  return [...idx].sort((a, b) => angle(a) - angle(b));
}

function newellNormal(pts: V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return normalize([x, y, z]);
}

function polygonCentroid(pts: V3[]): V3 {
  const o = pts[0];
  let area = 0;
  let c: V3 = [0, 0, 0];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = length(cross(sub(pts[i], o), sub(pts[i + 1], o))) / 2;
    area += a;
    c = add(c, scale(add(add(o, pts[i]), pts[i + 1]), a / 3));
  }
  return scale(c, 1 / area);
}

/** Orient faces outward and compute normals, centroids and edge adjacency. */
export function analyze(poly: Polyhedron): Solid {
  const vertices = poly.vertices;
  const inside = average(vertices);
  const faces = poly.faces.map((f) => {
    const pts = f.map((i) => vertices[i]);
    const n = newellNormal(pts);
    return dot(n, sub(average(pts), inside)) < 0 ? [...f].reverse() : [...f];
  });
  const normals = faces.map((f) => newellNormal(f.map((i) => vertices[i])));
  const offsets = faces.map((f, i) => dot(normals[i], vertices[f[0]]));
  const centroids = faces.map((f) => polygonCentroid(f.map((i) => vertices[i])));

  const edgeIndex = new Map<string, number>();
  const edges: Edge[] = [];
  faces.forEach((f, fi) => {
    f.forEach((a, k) => {
      const b = f[(k + 1) % f.length];
      const key = edgeKey(a, b);
      const existing = edgeIndex.get(key);
      if (existing === undefined) {
        edgeIndex.set(key, edges.length);
        edges.push({ a, b, faces: [fi, -1] });
      } else {
        const e = edges[existing];
        if (e.faces[1] !== -1) throw new Error(`Edge ${key} shared by more than two faces`);
        e.faces[1] = fi;
      }
    });
  });
  for (const e of edges) if (e.faces[1] === -1) throw new Error('Polyhedron is not closed');
  return { vertices, faces, normals, offsets, centroids, edges, edgeIndex };
}

export function scalePolyhedron(p: Polyhedron, s: number): Polyhedron {
  return { vertices: p.vertices.map((v) => scale(v, s)), faces: p.faces.map((f) => [...f]) };
}

export interface MassProperties {
  volume: number;
  centerOfMass: V3;
  /** Inertia tensor about the centre of mass for unit density, row-major 3x3. */
  inertia: number[];
  surfaceArea: number;
}

/** Exact mass properties of a uniform-density solid via tetrahedral decomposition. */
export function massProperties(solid: Polyhedron): MassProperties {
  let volume = 0;
  let area = 0;
  let com: V3 = [0, 0, 0];
  const C = new Array<number>(9).fill(0); // second moment ∫ x xᵀ dV about origin
  for (const f of solid.faces) {
    const p0 = solid.vertices[f[0]];
    for (let i = 1; i + 1 < f.length; i++) {
      const p1 = solid.vertices[f[i]];
      const p2 = solid.vertices[f[i + 1]];
      area += length(cross(sub(p1, p0), sub(p2, p0))) / 2;
      const det = dot(p0, cross(p1, p2));
      const v = det / 6;
      volume += v;
      const s = add(add(p0, p1), p2);
      com = add(com, scale(s, v / 4));
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          C[r * 3 + c] += (det / 120) * (p0[r] * p0[c] + p1[r] * p1[c] + p2[r] * p2[c] + s[r] * s[c]);
        }
      }
    }
  }
  com = scale(com, 1 / volume);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] -= volume * com[r] * com[c];
  const tr = C[0] + C[4] + C[8];
  const inertia = C.map((v, i) => (i % 4 === 0 ? tr - v : -v));
  return { volume, centerOfMass: com, inertia, surfaceArea: area };
}

/**
 * Signed distance (in length units) from the foot of the perpendicular dropped from `com`
 * onto face `f` to the nearest edge of that face. Positive means the foot lies inside the face,
 * i.e. the solid can rest stably on that face.
 */
export function restMargin(solid: Solid, f: number, com: V3 = [0, 0, 0]): number {
  const n = solid.normals[f];
  const foot = sub(com, scale(n, dot(n, com) - solid.offsets[f]));
  const loop = solid.faces[f];
  let min = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = solid.vertices[loop[i]];
    const b = solid.vertices[loop[(i + 1) % loop.length]];
    const ab = sub(b, a);
    min = Math.min(min, dot(cross(ab, sub(foot, a)), n) / length(ab));
  }
  return min;
}
