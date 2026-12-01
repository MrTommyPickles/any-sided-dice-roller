/** A point on the table top: [x, z]. */
export type P2 = [number, number];

export type TableId = 'rectangle' | 'hexagon' | 'octagon' | 'round';

export interface TableShape {
  id: TableId;
  name: string;
  /** Corners of the playing area, centred on the origin. */
  corners: P2[];
}

/** `n` corners on a circle of radius `r`, the first at angle `start` from +x. */
function regular(n: number, r: number, start = 0): P2[] {
  return Array.from({ length: n }, (_, i): P2 => {
    const a = start + (i * 2 * Math.PI) / n;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
}

/**
 * The tables on offer, all with roughly the same playing area (about 100 square units) so dice
 * come out the same size on each. Long axes run along x, the way the dice are thrown.
 */
export const TABLE_SHAPES: readonly TableShape[] = [
  { id: 'rectangle', name: 'Rectangle', corners: [[-6.5, -4], [6.5, -4], [6.5, 4], [-6.5, 4]] },
  // Corners at ±x, so it is wider than it is deep, like the rectangle.
  { id: 'hexagon', name: 'Hexagon', corners: regular(6, 6.2) },
  { id: 'octagon', name: 'Octagon', corners: regular(8, 5.95, Math.PI / 8) },
  // A 32-sided polygon: round to the eye, and still cheap for the physics (one wall per side).
  { id: 'round', name: 'Round', corners: regular(32, 5.66, Math.PI / 32) },
];

export const DEFAULT_TABLE: TableId = 'rectangle';

/** Height of the wooden rim around every table. */
export const RIM_HEIGHT = 0.5;

export function tableShape(id: string | null | undefined): TableShape {
  return TABLE_SHAPES.find((t) => t.id === id) ?? TABLE_SHAPES.find((t) => t.id === DEFAULT_TABLE)!;
}

/** One side of the table: inside is where `n·p ≥ c`, with `n` the unit normal pointing inward. */
export interface Edge {
  a: P2;
  b: P2;
  n: P2;
  c: number;
}

/** Geometry of a convex table outline. */
export class TableOutline {
  readonly corners: P2[];
  readonly edges: Edge[];
  /** Half the width (x) and depth (z) of the bounding box. */
  readonly half: { x: number; z: number };
  readonly area: number;

  constructor(readonly shape: TableShape) {
    const pts = shape.corners;
    // Shoelace; a negative sum means the corners run clockwise in (x, z).
    let twice = 0;
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      twice += a[0] * b[1] - b[0] * a[1];
    });
    this.area = Math.abs(twice) / 2;
    this.corners = twice >= 0 ? pts : [...pts].reverse();
    this.edges = this.corners.map((a, i) => {
      const b = this.corners[(i + 1) % this.corners.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // Counter-clockwise in (x, z): inside is to the left of a→b.
      const n: P2 = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      return { a, b, n, c: n[0] * a[0] + n[1] * a[1] };
    });
    this.half = {
      x: Math.max(...pts.map((p) => Math.abs(p[0]))),
      z: Math.max(...pts.map((p) => Math.abs(p[1]))),
    };
  }

  /** Distance from `p` to the nearest side: positive inside, negative outside. */
  inset([x, z]: P2): number {
    let d = Infinity;
    for (const e of this.edges) d = Math.min(d, e.n[0] * x + e.n[1] * z - e.c);
    return d;
  }

  /** The nearest point to `p` that is at least `margin` inside every side. */
  clamp(p: P2, margin = 0): P2 {
    let [x, z] = p;
    // Projecting onto each violated side in turn converges quickly for a convex outline.
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const e of this.edges) {
        const d = e.n[0] * x + e.n[1] * z - e.c - margin;
        if (d < 0) {
          x -= d * e.n[0];
          z -= d * e.n[1];
          moved = true;
        }
      }
      if (!moved) break;
    }
    return [x, z];
  }

  /** The range of z at `x` that is at least `margin` inside every side, or null if there is none. */
  chord(x: number, margin = 0): [number, number] | null {
    let lo = -Infinity;
    let hi = Infinity;
    for (const e of this.edges) {
      const need = e.c + margin - e.n[0] * x; // n_z · z ≥ need
      if (Math.abs(e.n[1]) < 1e-12) {
        if (need > 1e-12) return null;
      } else if (e.n[1] > 0) {
        lo = Math.max(lo, need / e.n[1]);
      } else {
        hi = Math.min(hi, need / e.n[1]);
      }
    }
    return lo <= hi ? [lo, hi] : null;
  }

  /** Corners of the outline pushed `m` outward (each side moved out, then re-intersected). */
  grown(m: number): P2[] {
    const k = this.edges.length;
    return this.corners.map((_, i) => {
      const e1 = this.edges[(i + k - 1) % k];
      const e2 = this.edges[i];
      // Solve n1·q = c1 - m, n2·q = c2 - m.
      const det = e1.n[0] * e2.n[1] - e1.n[1] * e2.n[0];
      const r1 = e1.c - m;
      const r2 = e2.c - m;
      return [(r1 * e2.n[1] - r2 * e1.n[1]) / det, (e1.n[0] * r2 - e2.n[0] * r1) / det];
    });
  }
}
