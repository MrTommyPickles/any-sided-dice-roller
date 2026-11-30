/** Builds a three.js mesh for a DieModel, with numbers drawn into a texture atlas. */
import * as THREE from 'three';
import { fitTextHeight, layoutLabels, type LabelInstance } from '../dice/labels';
import type { DieModel } from '../dice/model';
import { CYLINDER_D1 } from '../dice/shapes';
import { sub, dot } from '../math/vec';

export interface DieStyle {
  body: string;
  ink: string;
  edge: string;
}

export const DEFAULT_STYLE: DieStyle = { body: '#2f5fd0', ink: '#f8fafc', edge: '#173074' };

export interface DieVisual {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  edges: THREE.BufferGeometry;
  edgeMaterial: THREE.LineBasicMaterial;
  dispose(): void;
}

const FONT = (px: number) => `700 ${px}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
const TARGET_TEXT_PX = 84;
/** Default largest atlas edge. Phones should pass a smaller `maxAtlas` to save memory. */
const MAX_ATLAS = 4096;
const GUTTER = 4;
/** Fraction of the largest fitting text box actually used. */
const TEXT_FILL = 0.74;

export interface BuildOptions {
  style?: DieStyle;
  /** Upper bound on the atlas width and height, in pixels. */
  maxAtlas?: number;
}

export function buildDieVisual(
  model: DieModel,
  { style = DEFAULT_STYLE, maxAtlas = MAX_ATLAS }: BuildOptions = {},
): DieVisual {
  if (model.family === 'cylinder') return buildCylinderVisual(model, style, maxAtlas);
  const layout = layoutLabels(model);
  const measureCanvas = document.createElement('canvas').getContext('2d')!;
  measureCanvas.font = FONT(100);
  const aspectOf = new Map<string, number>();
  const aspect = (t: string) => {
    let a = aspectOf.get(t);
    if (a === undefined) {
      a = measureCanvas.measureText(t).width / 100;
      aspectOf.set(t, a);
    }
    return a;
  };

  // One uniform text height for the whole die, limited by the tightest label.
  let fit = Infinity;
  for (const inst of layout.instances) fit = Math.min(fit, fitTextHeight(inst.region, aspect(inst.text)));
  const textH = fit * TEXT_FILL;

  // Cell = union of every instance's region bounds, relative to its text origin.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const inst of layout.instances) {
    for (const [x, y] of inst.region) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  const cellW = maxX - minX;
  const cellH = maxY - minY;
  const cells = model.sides;
  let cols = 1;
  let best = Infinity;
  for (let c = 1; c <= cells; c++) {
    const r = Math.ceil(cells / c);
    const size = Math.max(c * cellW, r * cellH);
    if (size < best - 1e-12) {
      best = size;
      cols = c;
    }
  }
  const rows = Math.ceil(cells / cols);
  let ppu = TARGET_TEXT_PX / textH;
  const need = (p: number) => Math.max(cols * (cellW * p + GUTTER), rows * (cellH * p + GUTTER)) + GUTTER;
  for (let i = 0; i < 20 && need(ppu) > maxAtlas; i++) ppu *= (maxAtlas / need(ppu)) * 0.995;
  const cellPxW = Math.ceil(cellW * ppu) + GUTTER;
  const cellPxH = Math.ceil(cellH * ppu) + GUTTER;
  const width = cols * cellPxW + GUTTER;
  const height = rows * cellPxH + GUTTER;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = style.body;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fontPx = textH * ppu;
  ctx.font = FONT(fontPx);

  /** Pixel position of a value's text origin in the atlas. */
  const originPx = (value: number): [number, number] => {
    const i = value - 1;
    const cx = GUTTER + (i % cols) * cellPxW + GUTTER / 2;
    const cy = GUTTER + Math.floor(i / cols) * cellPxH + GUTTER / 2;
    return [cx - minX * ppu, cy + maxY * ppu];
  };

  const drawn = new Set<number>();
  for (const inst of layout.instances) {
    if (drawn.has(inst.value)) continue;
    drawn.add(inst.value);
    const [ox, oy] = originPx(inst.value);
    // Nudge digits up slightly so the underline (when present) stays inside the box.
    const ty = oy - fontPx * 0.04;
    ctx.fillText(inst.text, ox, ty);
    if (inst.marked) {
      const w = ctx.measureText(inst.text).width;
      ctx.fillRect(ox - w / 2, ty + fontPx * 0.38, w, Math.max(2, fontPx * 0.07));
    }
  }

  const uvOf = (inst: LabelInstance, p: [number, number, number]): [number, number] => {
    const r = sub(p, inst.origin);
    const x = dot(r, inst.ex);
    const y = dot(r, inst.ey);
    const [ox, oy] = originPx(inst.value);
    return [(ox + x * ppu) / width, 1 - (oy - y * ppu) / height];
  };
  const blankUV: [number, number] = [1 / width, 1 - 1 / height];

  const tris = layout.triangles;
  const positions = new Float32Array(tris.length * 9);
  const normals = new Float32Array(tris.length * 9);
  const uvs = new Float32Array(tris.length * 6);
  tris.forEach((t, i) => {
    const inst = t.instance >= 0 ? layout.instances[t.instance] : null;
    t.points.forEach((p, k) => {
      positions.set(p, i * 9 + k * 3);
      normals.set(t.normal, i * 9 + k * 3);
      uvs.set(inst ? uvOf(inst, p) : blankUV, i * 6 + k * 2);
    });
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  // Once the pixels are on the GPU, shrink the canvas so the browser frees its copy (a large
  // atlas is tens of MB, and keeping both crashes mobile tabs). The texture can't be
  // re-uploaded after this, so after a WebGL context loss callers must rebuild the visual.
  texture.onUpdate = () => {
    canvas.width = canvas.height = 1;
  };
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.38, metalness: 0.04 });

  const { vertices, edges: solidEdges } = model.solid;
  const edgePositions = new Float32Array(solidEdges.length * 6);
  solidEdges.forEach((e, i) => {
    edgePositions.set(vertices[e.a].map((v) => v * 1.002), i * 6);
    edgePositions.set(vertices[e.b].map((v) => v * 1.002), i * 6 + 3);
  });
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
  const edgeMaterial = new THREE.LineBasicMaterial({ color: style.edge, transparent: true, opacity: 0.55 });

  return {
    geometry,
    material,
    edges,
    edgeMaterial,
    dispose() {
      geometry.dispose();
      texture.dispose();
      material.dispose();
      edges.dispose();
      edgeMaterial.dispose();
    },
  };
}

/**
 * The d1 is simulated as a many-faceted solid but drawn smooth: a cylinder (axis z) with its ends
 * cut at opposite slants, and one "1" upright along the short side, which ends up on top.
 */
function buildCylinderVisual(model: DieModel, style: DieStyle, maxAtlas: number): DieVisual {
  // It rolls on spheres of the full radius (see CYLINDER_D1), so draw it at that radius.
  const { radius, halfLength, slope } = CYLINDER_D1;
  // The solid was shifted to put its centre of mass at the origin; the ring of vertices is
  // symmetric, so its mean gives the axis position in this frame.
  const { vertices } = model.solid;
  const axisY = vertices.reduce((s, v) => s + v[1], 0) / vertices.length;
  const endZ = (y: number) => halfLength - slope * y; // y relative to the axis
  const maxZ = endZ(-radius);
  const shortZ = endZ(radius);

  // Texture: u runs once round the circumference with the 1 (at +y) in the middle; v runs along
  // z from -maxZ to +maxZ, so the print isn't stretched where the ends slant.
  const width = Math.min(1024, maxAtlas);
  const height = Math.round((width * 2 * maxZ) / (2 * Math.PI * radius));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = style.body;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = FONT(Math.round(height * (shortZ / maxZ) * 0.55));
  ctx.fillText('1', width / 2, height / 2);

  const segments = 64;
  const positions: number[] = [];
  const normalsOut: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const ring = (i: number) => {
    const a = Math.PI / 2 - Math.PI + (2 * Math.PI * i) / segments; // starts opposite the 1
    return { a, c: Math.cos(a), s: Math.sin(a) };
  };
  for (let i = 0; i <= segments; i++) {
    const { c, s } = ring(i);
    const z = endZ(radius * s);
    for (const zz of [-z, z]) {
      positions.push(radius * c, axisY + radius * s, zz);
      normalsOut.push(c, s, 0);
      uvs.push(i / segments, (zz + maxZ) / (2 * maxZ));
    }
    if (i < segments) {
      const k = i * 2;
      index.push(k, k + 2, k + 3, k, k + 3, k + 1);
    }
  }
  // Oval end caps, textured with a blank corner of the canvas. The +z end is the plane
  // z = halfLength − slope·y, so its outward normal is (0, slope, 1); the -z end mirrors it.
  const blank = [2 / width, 1 - 2 / height];
  for (const sign of [-1, 1]) {
    const n = new THREE.Vector3(0, slope, sign).normalize();
    const centre = positions.length / 3;
    positions.push(0, axisY, sign * halfLength);
    normalsOut.push(n.x, n.y, n.z);
    uvs.push(blank[0], blank[1]);
    for (let i = 0; i <= segments; i++) {
      const { c, s } = ring(i);
      positions.push(radius * c, axisY + radius * s, sign * endZ(radius * s));
      normalsOut.push(n.x, n.y, n.z);
      uvs.push(blank[0], blank[1]);
      if (i < segments) {
        const k = centre + 1 + i;
        if (sign > 0) index.push(centre, k, k + 1);
        else index.push(centre, k + 1, k);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normalsOut, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.onUpdate = () => {
    canvas.width = canvas.height = 1;
  };
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.38, metalness: 0.04 });

  // Outline just the two oval rims, a hair outside the surface.
  const rim: number[] = [];
  for (const sign of [-1, 1]) {
    for (let i = 0; i < segments; i++) {
      for (const j of [i, i + 1]) {
        const { c, s } = ring(j);
        const r = radius * 1.002;
        rim.push(r * c, axisY + r * s, sign * (endZ(radius * s) + 0.002));
      }
    }
  }
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.Float32BufferAttribute(rim, 3));
  const edgeMaterial = new THREE.LineBasicMaterial({ color: style.edge, transparent: true, opacity: 0.55 });

  return {
    geometry,
    material,
    edges,
    edgeMaterial,
    dispose() {
      geometry.dispose();
      texture.dispose();
      material.dispose();
      edges.dispose();
      edgeMaterial.dispose();
    },
  };
}
