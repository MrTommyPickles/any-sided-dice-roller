/**
 * A DieModel is a solid plus everything needed to number, read and simulate it.
 *
 * Reading convention: the result is the face resting on the table. Its number is printed at
 * the feature that ends up on top: the opposite face (d6, d20…), the top edge (long dice and
 * some trapezohedra) or the top vertex (d4 style, number repeated on each face meeting it).
 */
import { dot, normalize, scale, type V3 } from '../math/vec';
import { analyze, edgeKey, massProperties, restMargin, scalePolyhedron, type Polyhedron, type Solid } from './polyhedron';
import type { Family, Roller, ShapeDef } from './shapes';

export type Site =
  | { kind: 'face'; face: number }
  | { kind: 'edge'; edge: number }
  | { kind: 'vertex'; vertex: number };

export interface DieModel {
  id: string;
  name: string;
  family: Family;
  sides: number;
  solid: Solid;
  /** Faces that produce a result when resting on the table. */
  valueFaces: number[];
  /** Number for each face index (0 for faces that never count, e.g. long-die caps). */
  values: number[];
  /** For each face index: where its number is printed (null for non-value faces). */
  sites: (Site | null)[];
  /** True when every value face shows its number at a distinct, visible top feature. */
  readable: boolean;
  /** Smallest stable-rest margin over value faces (must be > 0). */
  minValueRestMargin: number;
  /** Largest rest margin over non-value faces (must be < 0: they can't hold the die). */
  maxBlankRestMargin: number;
  /** cos of the max tilt for a resting die to count as flat on a face. */
  flatCos: number;
  /** Inertia tensor about the centre for unit mass (row-major 3x3). */
  inertia: number[];
  volume: number;
  /** Isoperimetric quotient 36πV²/A³ (1 = sphere). Used to rank "roundness". */
  sphericity: number;
  /** Extra collision spheres in body space (see BuiltShape.rollers). */
  rollers: Roller[];
}

/** Closed dice are scaled so √(inradius · circumradius) = this. */
const TARGET_SIZE = 1;

function normalizeSize(poly: Polyhedron, family: Family): Polyhedron {
  // These are built at their final size.
  if (family === 'long' || family === 'coin' || family === 'cylinder') return poly;
  const solid = analyze(poly);
  const circum = Math.max(...poly.vertices.map((v) => Math.hypot(...v)));
  const inr = Math.min(...solid.offsets);
  return scalePolyhedron(poly, TARGET_SIZE / Math.sqrt(circum * inr));
}

function findOpposite(solid: Solid, f: number): number {
  const n = solid.normals[f];
  return solid.normals.findIndex((m) => dot(m, n) < -1 + 1e-9);
}

function assignValues(solid: Solid, valueFaces: number[]): number[] {
  const values = new Array<number>(solid.faces.length).fill(0);
  const order = [...valueFaces].sort((a, b) => {
    const na = solid.normals[a];
    const nb = solid.normals[b];
    if (Math.abs(na[1] - nb[1]) > 1e-6) return nb[1] - na[1];
    return Math.atan2(na[2], na[0]) - Math.atan2(nb[2], nb[0]);
  });
  const n = valueFaces.length;
  const valueSet = new Set(valueFaces);
  const opposite = new Map(valueFaces.map((f) => [f, findOpposite(solid, f)]));
  const centrallySymmetric = valueFaces.every((f) => valueSet.has(opposite.get(f)!));
  if (centrallySymmetric) {
    // Classic convention: opposite faces sum to n + 1.
    let next = 1;
    for (const f of order) {
      if (values[f]) continue;
      values[f] = next;
      values[opposite.get(f)!] = n + 1 - next;
      next++;
    }
  } else {
    order.forEach((f, i) => (values[f] = i + 1));
  }
  return values;
}

/** The feature of the solid that points straight up when face `f` lies on the table. */
function topSite(solid: Solid, f: number): Site {
  const up = scale(solid.normals[f], -1);
  const dots = solid.vertices.map((v) => dot(v, up));
  const max = Math.max(...dots);
  const top = dots.flatMap((d, i) => (d > max - 1e-7 ? [i] : []));
  if (top.length === 1) return { kind: 'vertex', vertex: top[0] };
  if (top.length === 2) {
    const edge = solid.edgeIndex.get(edgeKey(top[0], top[1]));
    if (edge === undefined) throw new Error('Top vertices are not joined by an edge');
    return { kind: 'edge', edge };
  }
  const face = solid.normals.findIndex((m) => dot(m, up) > 1 - 1e-7);
  if (face < 0) throw new Error('Top vertices do not form a face');
  return { kind: 'face', face };
}

const siteKey = (s: Site) => (s.kind === 'face' ? `f${s.face}` : s.kind === 'edge' ? `e${s.edge}` : `v${s.vertex}`);

export function createModel(def: ShapeDef): DieModel {
  const built = def.build();
  const solid = analyze(normalizeSize(built.poly, def.family));
  const valueFaces = built.valueFaces ?? solid.faces.map((_, i) => i);
  if (valueFaces.length !== def.sides) throw new Error(`${def.name}: expected ${def.sides} value faces, got ${valueFaces.length}`);

  const values = assignValues(solid, valueFaces);
  const sites: (Site | null)[] = solid.faces.map(() => null);
  for (const f of valueFaces) sites[f] = topSite(solid, f);
  const keys = new Set(valueFaces.map((f) => siteKey(sites[f]!)));
  const readable = keys.size === valueFaces.length;

  const mass = massProperties(solid);
  // A weighted die has its own centre of mass; otherwise it's the uniform-density one.
  const com = built.centerOfMass ?? mass.centerOfMass;
  // Inertia about `com` (parallel-axis theorem), per unit mass.
  const d = mass.centerOfMass.map((v, i) => v - com[i]);
  const d2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  const inertia = mass.inertia.map((v, i) => v / mass.volume + ((i % 4 === 0 ? d2 : 0) - d[Math.floor(i / 3)] * d[i % 3]));
  const valueSet = new Set(valueFaces);
  const margins = solid.faces.map((_, f) => restMargin(solid, f, com));
  const blank = solid.faces.map((_, f) => f).filter((f) => !valueSet.has(f));

  // Tolerance for "flat": well under half the smallest angle between neighbouring faces.
  let minNeighbourAngle = Math.PI;
  for (const e of solid.edges) {
    const [a, b] = e.faces;
    if (!valueSet.has(a) && !valueSet.has(b)) continue;
    const c = Math.min(1, Math.max(-1, dot(solid.normals[a], solid.normals[b])));
    minNeighbourAngle = Math.min(minNeighbourAngle, Math.acos(c));
  }
  const tolerance = Math.min((4 * Math.PI) / 180, 0.4 * minNeighbourAngle);

  return {
    id: def.id,
    name: def.name,
    family: def.family,
    sides: def.sides,
    solid,
    valueFaces,
    values,
    sites,
    readable,
    minValueRestMargin: Math.min(...valueFaces.map((f) => margins[f])),
    maxBlankRestMargin: blank.length ? Math.max(...blank.map((f) => margins[f])) : -Infinity,
    flatCos: Math.cos(tolerance),
    inertia,
    volume: mass.volume,
    sphericity: (36 * Math.PI * mass.volume ** 2) / mass.surfaceArea ** 3,
    rollers: built.rollers ?? [],
  };
}

export interface Reading {
  /** Face index that is (most nearly) facing straight down. */
  face: number;
  /** Its value, or null when the die is cocked or resting on a non-value face. */
  value: number | null;
  cos: number;
}

/**
 * Read a die from the world-space directions of its face normals.
 * `rotate` maps a body-space vector to world space.
 */
export function readDie(model: DieModel, rotate: (v: V3) => V3): Reading {
  let best = -1;
  let bestCos = -Infinity;
  model.solid.normals.forEach((n, f) => {
    const c = -normalize(rotate(n))[1];
    if (c > bestCos) {
      bestCos = c;
      best = f;
    }
  });
  const value = model.values[best] > 0 && bestCos >= model.flatCos ? model.values[best] : null;
  return { face: best, value, cos: bestCos };
}
