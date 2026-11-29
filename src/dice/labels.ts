/**
 * Surface triangulation and number placement (pure geometry; drawing happens in render/).
 *
 * Every face is split into "half-wedges" (centroid, vertex, edge midpoint). Each half-wedge
 * touches exactly one vertex and one edge, so it can be assigned to the face's own label,
 * to an edge label straddling that edge, or to a vertex label in that corner.
 */
import { add, cross, dist, dot, normalize, reject, scale, sub, type V3 } from '../math/vec';
import type { DieModel } from './model';
import { edgeKey } from './polyhedron';

export type P2 = [number, number];

export interface LabelInstance {
  value: number;
  text: string;
  /** Underline numbers that read as another valid number upside down (6/9, 66/99, …). */
  marked: boolean;
  face: number;
  /** Text is centred here; `ex` is the reading direction and `ey` points to the top of the glyphs. */
  origin: V3;
  ex: V3;
  ey: V3;
  /** Convex region (in the ex/ey frame, relative to origin) available for the text. */
  region: P2[];
}

export interface SurfaceTriangle {
  points: [V3, V3, V3];
  normal: V3;
  /** Index into `instances`, or -1 for blank surface. */
  instance: number;
}

export interface LabelLayout {
  triangles: SurfaceTriangle[];
  instances: LabelInstance[];
}

const ROTATED: Record<string, string> = { '0': '0', '1': '1', '6': '9', '8': '8', '9': '6' };

/** True if `value` turned 180° reads as a different number that is also on the die. */
export function isAmbiguous(value: number, max: number): boolean {
  const s = String(value);
  if (![...s].every((c) => c in ROTATED)) return false;
  const turned = [...s].reverse().map((c) => ROTATED[c]).join('');
  if (turned === s || turned.startsWith('0')) return false;
  const t = Number(turned);
  return t >= 1 && t <= max;
}

const project = (p: V3, origin: V3, ex: V3, ey: V3): P2 => {
  const r = sub(p, origin);
  return [dot(r, ex), dot(r, ey)];
};

/** Up direction for a face-centred number. */
function faceUp(model: DieModel, f: number): V3 {
  const { vertices, faces, centroids, normals } = model.solid;
  const loop = faces[f];
  const c = centroids[f];
  const d = loop.map((i) => dist(vertices[i], c));
  const regular = Math.max(...d) / Math.min(...d) < 1 + 1e-6;
  let target: V3;
  if (regular) {
    // Odd polygons point at a corner (d20 style), even ones at an edge (d6 style).
    target = loop.length % 2 ? vertices[loop[0]] : scale(add(vertices[loop[0]], vertices[loop[1]]), 0.5);
  } else {
    target = vertices[loop[d.indexOf(Math.max(...d))]];
  }
  return normalize(reject(sub(target, c), normals[f]));
}

export function layoutLabels(model: DieModel): LabelLayout {
  const { vertices, faces, normals, centroids, edges } = model.solid;
  const instances: LabelInstance[] = [];
  const faceSite = new Map<number, number>();
  const edgeSite = new Map<string, number>(); // `${edgeKey}:${face}`
  const vertexSite = new Map<string, number>(); // `${vertex}:${face}`

  const push = (inst: Omit<LabelInstance, 'text' | 'marked'>) => {
    instances.push({ ...inst, text: String(inst.value), marked: isAmbiguous(inst.value, model.sides) });
    return instances.length - 1;
  };

  for (const f of model.valueFaces) {
    const site = model.sites[f]!;
    const value = model.values[f];
    if (site.kind === 'face') {
      const g = site.face;
      const ey = faceUp(model, g);
      const ex = cross(ey, normals[g]);
      const origin = centroids[g];
      const region = faces[g].map((i) => project(vertices[i], origin, ex, ey));
      faceSite.set(g, push({ value, face: g, origin, ex, ey, region }));
    } else if (site.kind === 'edge') {
      const e = edges[site.edge];
      const [g1, g2] = e.faces;
      const a = vertices[e.a];
      const b = vertices[e.b];
      const origin = scale(add(a, b), 0.5);
      let ex = normalize(sub(b, a));
      let ey1 = normalize(reject(sub(centroids[g1], origin), ex));
      if (dot(cross(ex, ey1), normals[g1]) < 0) ex = scale(ex, -1);
      ey1 = normalize(reject(sub(centroids[g1], origin), ex));
      const ey2 = scale(normalize(reject(sub(centroids[g2], origin), ex)), -1);
      // Unfold both faces into one plane around the edge so the number straddles it.
      const region: P2[] = [
        project(a, origin, ex, ey1),
        project(centroids[g1], origin, ex, ey1),
        project(b, origin, ex, ey1),
        project(centroids[g2], origin, ex, ey2),
      ];
      const key = edgeKey(e.a, e.b);
      edgeSite.set(`${key}:${g1}`, push({ value, face: g1, origin, ex, ey: ey1, region }));
      edgeSite.set(`${key}:${g2}`, push({ value, face: g2, origin, ex, ey: ey2, region }));
    } else {
      const v = site.vertex;
      faces.forEach((loop, g) => {
        const k = loop.indexOf(v);
        if (k < 0) return;
        const prev = vertices[loop[(k - 1 + loop.length) % loop.length]];
        const next = vertices[loop[(k + 1) % loop.length]];
        const p = vertices[v];
        const c = centroids[g];
        const mPrev = scale(add(prev, p), 0.5);
        const mNext = scale(add(p, next), 0.5);
        const origin = scale(add(add(c, mPrev), add(p, mNext)), 0.25);
        const ey = normalize(reject(sub(p, c), normals[g]));
        const ex = cross(ey, normals[g]);
        const region = [c, mNext, p, mPrev].map((q) => project(q, origin, ex, ey));
        vertexSite.set(`${v}:${g}`, push({ value, face: g, origin, ex, ey, region }));
      });
    }
  }

  const triangles: SurfaceTriangle[] = [];
  faces.forEach((loop, f) => {
    const c = centroids[f];
    const n = normals[f];
    const own = faceSite.get(f);
    loop.forEach((vi, k) => {
      const wi = loop[(k + 1) % loop.length];
      const p = vertices[vi];
      const q = vertices[wi];
      const m = scale(add(p, q), 0.5);
      const onEdge = edgeSite.get(`${edgeKey(vi, wi)}:${f}`);
      const pick = (corner: number) => own ?? onEdge ?? vertexSite.get(`${corner}:${f}`) ?? -1;
      triangles.push({ points: [c, p, m], normal: n, instance: pick(vi) });
      triangles.push({ points: [c, m, q], normal: n, instance: pick(wi) });
    });
  });
  return { triangles, instances };
}

/**
 * Largest height h of a text box (width = aspect·h) centred at the origin that fits in the
 * convex polygon `region`.
 */
export function fitTextHeight(region: P2[], aspect: number): number {
  // Orient counter-clockwise.
  let area = 0;
  for (let i = 0; i < region.length; i++) {
    const [x1, y1] = region[i];
    const [x2, y2] = region[(i + 1) % region.length];
    area += x1 * y2 - x2 * y1;
  }
  const poly = area < 0 ? [...region].reverse() : region;
  let h = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1e-12) continue;
    // Outward normal of a CCW edge and distance from the origin to the edge line.
    const nx = (y2 - y1) / len;
    const ny = -(x2 - x1) / len;
    const c = nx * x1 + ny * y1;
    if (c <= 0) return 0;
    h = Math.min(h, c / ((Math.abs(nx) * aspect) / 2 + Math.abs(ny) / 2));
  }
  return h;
}
