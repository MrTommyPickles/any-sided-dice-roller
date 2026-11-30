/** Builds a three.js mesh for a DieModel, with numbers drawn into a texture atlas. */
import * as THREE from 'three';
import { fitTextHeight, layoutLabels, type LabelInstance } from '../dice/labels';
import type { DieModel } from '../dice/model';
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
