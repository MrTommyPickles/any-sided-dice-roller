/**
 * Shape families. Every closed die is built as the intersection of half-spaces whose
 * normals are one orbit of a symmetry group, all at the same distance from the centre,
 * so all faces are congruent and symmetry-equivalent (isohedral) by construction.
 */
import { groupI, groupIh, groupO, groupOh, groupTd, orbit, PHI, type M3 } from '../math/groups';
import type { V3 } from '../math/vec';
import { fromHalfspaces, type Polyhedron } from './polyhedron';

export type Family = 'platonic' | 'catalan' | 'trapezohedron' | 'bipyramid' | 'long' | 'coin' | 'cylinder';

export interface ShapeDef {
  id: string;
  name: string;
  family: Family;
  sides: number;
  build: () => BuiltShape;
}

export interface BuiltShape {
  poly: Polyhedron;
  /** Faces that carry numbers. `null` means every face. */
  valueFaces: number[] | null;
  /** Centre of mass of a weighted die (default: uniform density). */
  centerOfMass?: V3;
  /** Extra collision spheres, e.g. so a cylinder rolls on a round side, not on facets. */
  rollers?: Roller[];
}

export interface Roller {
  center: V3;
  radius: number;
}

const SQRT2 = Math.SQRT2;
/** Tribonacci constant — snub cube vertex coordinates are permutations of (1, 1/t, t). */
const TRIBONACCI = 1.839286755214161;
/** One vertex of a canonical snub dodecahedron in the (0, ±1, ±φ) frame (solved numerically; see tests). */
const SNUB_DODECAHEDRON_SEED: V3 = [0.7639342186476535, -0.3931419208944728, 0.511706888379083];

function orbitShape(group: () => M3[], seed: V3): () => BuiltShape {
  return () => {
    const normals = orbit(group(), seed);
    return { poly: fromHalfspaces(normals.map((n) => ({ n, d: 1 }))), valueFaces: null };
  };
}

interface OrbitSpec {
  id: string;
  name: string;
  family: 'platonic' | 'catalan';
  sides: number;
  group: () => M3[];
  seed: V3;
}

/** Seeds are vertices of the dual (Platonic/Archimedean) solid, giving canonical forms. */
const ORBIT_SHAPES: OrbitSpec[] = [
  { id: 'tetrahedron', name: 'Tetrahedron', family: 'platonic', sides: 4, group: groupTd, seed: [1, 1, 1] },
  { id: 'cube', name: 'Cube', family: 'platonic', sides: 6, group: groupOh, seed: [0, 0, 1] },
  { id: 'octahedron', name: 'Octahedron', family: 'platonic', sides: 8, group: groupOh, seed: [1, 1, 1] },
  { id: 'dodecahedron', name: 'Dodecahedron', family: 'platonic', sides: 12, group: groupIh, seed: [0, 1, PHI] },
  { id: 'icosahedron', name: 'Icosahedron', family: 'platonic', sides: 20, group: groupIh, seed: [1, 1, 1] },

  { id: 'triakis-tetrahedron', name: 'Triakis tetrahedron', family: 'catalan', sides: 12, group: groupTd, seed: [3, 1, 1] },
  { id: 'rhombic-dodecahedron', name: 'Rhombic dodecahedron', family: 'catalan', sides: 12, group: groupOh, seed: [1, 1, 0] },
  { id: 'triakis-octahedron', name: 'Triakis octahedron', family: 'catalan', sides: 24, group: groupOh, seed: [SQRT2 - 1, 1, 1] },
  { id: 'tetrakis-hexahedron', name: 'Tetrakis hexahedron', family: 'catalan', sides: 24, group: groupOh, seed: [0, 1, 2] },
  { id: 'deltoidal-icositetrahedron', name: 'Deltoidal icositetrahedron', family: 'catalan', sides: 24, group: groupOh, seed: [1, 1, 1 + SQRT2] },
  { id: 'pentagonal-icositetrahedron', name: 'Pentagonal icositetrahedron', family: 'catalan', sides: 24, group: groupO, seed: [1, 1 / TRIBONACCI, TRIBONACCI] },
  { id: 'rhombic-triacontahedron', name: 'Rhombic triacontahedron', family: 'catalan', sides: 30, group: groupIh, seed: [0, 0, PHI] },
  { id: 'disdyakis-dodecahedron', name: 'Disdyakis dodecahedron', family: 'catalan', sides: 48, group: groupOh, seed: [1, 1 + SQRT2, 1 + 2 * SQRT2] },
  { id: 'triakis-icosahedron', name: 'Triakis icosahedron', family: 'catalan', sides: 60, group: groupIh, seed: [1 / PHI, 0, 2 + PHI] },
  { id: 'pentakis-dodecahedron', name: 'Pentakis dodecahedron', family: 'catalan', sides: 60, group: groupIh, seed: [0, 1, 3 * PHI] },
  { id: 'deltoidal-hexecontahedron', name: 'Deltoidal hexecontahedron', family: 'catalan', sides: 60, group: groupIh, seed: [1, 1, PHI ** 3] },
  { id: 'pentagonal-hexecontahedron', name: 'Pentagonal hexecontahedron', family: 'catalan', sides: 60, group: groupI, seed: SNUB_DODECAHEDRON_SEED },
  { id: 'disdyakis-triacontahedron', name: 'Disdyakis triacontahedron', family: 'catalan', sides: 120, group: groupIh, seed: [1 / PHI, 1 / PHI, 3 + PHI] },
];

const POLYGON_NAMES: Record<number, string> = {
  3: 'Triangular', 4: 'Square', 5: 'Pentagonal', 6: 'Hexagonal', 7: 'Heptagonal', 8: 'Octagonal',
  9: 'Enneagonal', 10: 'Decagonal', 11: 'Hendecagonal', 12: 'Dodecagonal',
};
const polygonName = (k: number) => POLYGON_NAMES[k] ?? `${k}-gonal`;

const MIN_ELEVATION = (32 * Math.PI) / 180;

/**
 * k kites on top, k on the bottom, the bottom ring rotated by π/k. The normals form one
 * orbit of the antiprismatic group D_kd. Elevation follows the canonical form (dual of the
 * uniform antiprism) but is never flatter than 32° so large ones don't become needles.
 */
function trapezohedron(k: number): BuiltShape {
  const h = Math.sqrt((Math.cos(Math.PI / k) - Math.cos((2 * Math.PI) / k)) / 2);
  const e = Math.max(Math.atan(h), MIN_ELEVATION);
  const normals: V3[] = [];
  for (let i = 0; i < k; i++) {
    const t = (2 * Math.PI * i) / k;
    normals.push([Math.cos(e) * Math.cos(t), Math.sin(e), Math.cos(e) * Math.sin(t)]);
    const b = t + Math.PI / k;
    normals.push([Math.cos(e) * Math.cos(b), -Math.sin(e), Math.cos(e) * Math.sin(b)]);
  }
  return { poly: fromHalfspaces(normals.map((n) => ({ n, d: 1 }))), valueFaces: null };
}

/** Two k-gonal pyramids base to base; normals are one orbit of D_kh. */
function bipyramid(k: number): BuiltShape {
  const e = Math.max(Math.atan(Math.sin(Math.PI / k)), MIN_ELEVATION);
  const normals: V3[] = [];
  for (let i = 0; i < k; i++) {
    const t = (2 * Math.PI * (i + 0.5)) / k;
    normals.push([Math.cos(e) * Math.cos(t), Math.sin(e), Math.cos(e) * Math.sin(t)]);
    normals.push([Math.cos(e) * Math.cos(t), -Math.sin(e), Math.cos(e) * Math.sin(t)]);
  }
  return { poly: fromHalfspaces(normals.map((n) => ({ n, d: 1 }))), valueFaces: null };
}

/**
 * Long-die proportions. The radius grows with n (up to a cap) so faces stay wide enough to
 * print on. With half-length L and cap height H, a cap face can only hold the die if
 * L·H < apothem², so L·H = 1.36·R² guarantees the die rolls off its ends.
 */
export function longDieProportions(n: number) {
  const radius = Math.min(0.9, Math.max(0.72, 0.24 / (2 * Math.sin(Math.PI / n))));
  return { radius, halfLength: 1.6 * radius, capHeight: 0.85 * radius };
}

/**
 * An n-sided prism with pyramidal end caps. The n side faces are congruent and
 * symmetry-equivalent (D_nh). The caps are shaped so the centre of mass never projects
 * inside a cap face, so the die cannot come to rest on an end.
 */
function longDie(n: number): BuiltShape {
  const { radius: R, halfLength: L, capHeight: H } = longDieProportions(n);
  const vertices: V3[] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    vertices.push([R * Math.cos(t), R * Math.sin(t), -L]);
  }
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    vertices.push([R * Math.cos(t), R * Math.sin(t), L]);
  }
  const bottomApex = vertices.push([0, 0, -L - H]) - 1;
  const topApex = vertices.push([0, 0, L + H]) - 1;
  const faces: number[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, j, n + j, n + i]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([n + i, n + j, topApex]);
    faces.push([j, i, bottomApex]);
  }
  return { poly: { vertices, faces }, valueFaces: Array.from({ length: n }, (_, i) => i) };
}

/** Every closed isohedral shape we know how to build with exactly `n` faces. */
export function closedShapesFor(n: number): ShapeDef[] {
  const out: ShapeDef[] = ORBIT_SHAPES.filter((s) => s.sides === n).map((s) => ({
    id: s.id,
    name: s.name,
    family: s.family,
    sides: s.sides,
    build: orbitShape(s.group, s.seed),
  }));
  if (n % 2 === 0) {
    const k = n / 2;
    // k = 3 trapezohedron is the cube; k = 4 bipyramid is the octahedron.
    if (k >= 4) {
      out.push({ id: `trapezohedron-${k}`, name: `${polygonName(k)} trapezohedron`, family: 'trapezohedron', sides: n, build: () => trapezohedron(k) });
    }
    if (k >= 3 && k !== 4) {
      out.push({ id: `bipyramid-${k}`, name: `${polygonName(k)} bipyramid`, family: 'bipyramid', sides: n, build: () => bipyramid(k) });
    }
  }
  return out;
}

export function longDieShape(n: number): ShapeDef {
  return { id: `long-${n}`, name: `${n}-sided long die`, family: 'long', sides: n, build: () => longDie(n) };
}

/** Rim segments of the coin; enough to look round, few enough to keep collisions cheap. */
const COIN_SEGMENTS = 40;

/**
 * A d2: a thin regular prism. The two faces are swapped by a reflection, so it is fair.
 * It can balance on its rim, which counts as a cocked die and gets re-flipped.
 */
function coin(): BuiltShape {
  const k = COIN_SEGMENTS;
  const radius = 1.1;
  const half = 0.12;
  const vertices: V3[] = [];
  for (const z of [-half, half]) {
    for (let i = 0; i < k; i++) {
      const t = (2 * Math.PI * i) / k;
      vertices.push([radius * Math.cos(t), radius * Math.sin(t), z]);
    }
  }
  const faces: number[][] = [];
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    faces.push([i, j, k + j, k + i]);
  }
  const top = faces.push(Array.from({ length: k }, (_, i) => k + i)) - 1;
  const bottom = faces.push(Array.from({ length: k }, (_, i) => k - 1 - i)) - 1;
  return { poly: { vertices, faces }, valueFaces: [top, bottom] };
}

export const COIN_SHAPE: ShapeDef = { id: 'coin', name: 'Coin', family: 'coin', sides: 2, build: coin };

/**
 * The novelty d1: a cylinder whose two ends are cut at opposite 45° slants, so it is much longer
 * on one side than the other. It is weighted toward the long side, so it rolls to rest with the
 * short side, which carries the 1, on top. The axis is z; the long side faces -y.
 */
export const CYLINDER_D1 = {
  /** Side facets of the collision hull (it is drawn smooth, and rolls on spheres; see below). */
  segments: 24,
  radius: 0.55,
  /** Half the length along the axis, measured through the axis. */
  halfLength: 1.15,
  /** Each end leans this much (dz per unit of y): length is 2·(halfLength − slope·y). */
  slope: 1,
  /** Centre of mass, as a fraction of the radius from the axis toward the long side. */
  weight: 0.45,
};

function slantedCylinder(): BuiltShape {
  const { segments: k, radius, halfLength, slope, weight } = CYLINDER_D1;
  const vertices: V3[] = [];
  // Offset by half a facet so one side facet points straight down (-y): the side it rests on.
  for (const end of [-1, 1]) {
    for (let i = 0; i < k; i++) {
      const t = (2 * Math.PI * (i + 0.5)) / k;
      const [x, y] = [radius * Math.cos(t), radius * Math.sin(t)];
      vertices.push([x, y, end * (halfLength - slope * y)]);
    }
  }
  const faces: number[][] = [];
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    faces.push([i, j, k + j, k + i]);
  }
  faces.push(Array.from({ length: k }, (_, i) => k + i));
  faces.push(Array.from({ length: k }, (_, i) => k - 1 - i));
  // Side facet i has its outward normal at angle 2π(i + 1)/k; pick the one pointing along -y.
  const base = (Math.round((3 * k) / 4) - 1 + k) % k;

  // Flat facets would let it balance with the long side up, which a round cylinder can't do. So
  // the side it rolls on is a row of spheres on the axis, a hair proud of the facets, placed as far
  // out as they fit inside the slanted ends.
  const reach = halfLength - radius * Math.hypot(1, slope);
  const rollerZ = reach > 0 ? [-reach, 0, reach] : [0];
  const rollers: Roller[] = rollerZ.map((z) => ({ center: [0, 0, z], radius }));

  // The physics body's origin is the centre of mass: weighted toward the long side (-y). The solid
  // is mirror-symmetric in x and z, so its inertia tensor stays diagonal.
  const c: V3 = [0, -weight * radius, 0];
  const shift = ([x, y, z]: V3): V3 => [x - c[0], y - c[1], z - c[2]];
  return {
    poly: { vertices: vertices.map(shift), faces },
    valueFaces: [base],
    centerOfMass: [0, 0, 0],
    rollers: rollers.map((r) => ({ center: shift(r.center), radius: r.radius })),
  };
}

export const CYLINDER_D1_SHAPE: ShapeDef = {
  id: 'cylinder-d1',
  name: 'Slant-cut cylinder d1',
  family: 'cylinder',
  sides: 1,
  build: slantedCylinder,
};

export const ALL_ORBIT_SHAPES = ORBIT_SHAPES;
