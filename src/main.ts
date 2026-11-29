import * as THREE from 'three';
import './style.css';
import { diceOptions, MAX_SIDES, MIN_SIDES } from './dice/catalog';
import type { DieModel } from './dice/model';
import { buildDieVisual, type DieVisual } from './render/dieVisual';
import { DiceTable } from './sim/table';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>('scene');
const panel = document.querySelector<HTMLElement>('.panel')!;
const sidesInput = el<HTMLInputElement>('sides');
const shapeSelect = el<HTMLSelectElement>('shape');
const countInput = el<HTMLInputElement>('count');
const rollButton = el<HTMLButtonElement>('roll');
const advice = el('advice');
const adviceText = el('advice-text');
const adviceButtons = el('advice-buttons');
const resultBox = el('result');
const historyList = el<HTMLOListElement>('history');
const badges = el('badges');

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b1220');
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);

scene.add(new THREE.HemisphereLight('#ffffff', '#334155', 1.1));
const sun = new THREE.DirectionalLight('#ffffff', 2.4);
sun.position.set(-5, 14, 7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 });
sun.shadow.bias = -0.0005;
scene.add(sun);

const table = new DiceTable();
const { x: BX, z: BZ } = table.bounds;

const felt = new THREE.Mesh(
  new THREE.PlaneGeometry(BX * 2, BZ * 2),
  new THREE.MeshStandardMaterial({ color: '#1d6b52', roughness: 0.95 }),
);
felt.rotation.x = -Math.PI / 2;
felt.receiveShadow = true;
scene.add(felt);
const rimMat = new THREE.MeshStandardMaterial({ color: '#5b3a24', roughness: 0.6 });
const RIM = 0.45;
for (const [w, d, x, z] of [
  [BX * 2 + RIM * 2, RIM, 0, -BZ - RIM / 2],
  [BX * 2 + RIM * 2, RIM, 0, BZ + RIM / 2],
  [RIM, BZ * 2, -BX - RIM / 2, 0],
  [RIM, BZ * 2, BX + RIM / 2, 0],
]) {
  const rim = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), rimMat);
  rim.position.set(x, 0.25, z);
  rim.castShadow = rim.receiveShadow = true;
  scene.add(rim);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  const p = panel.getBoundingClientRect();
  const sidePanel = p.height >= h - 1 && p.width < w;
  const offX = sidePanel ? p.width : 0;
  const offY = sidePanel ? 0 : p.height;
  const freeW = w - offX;
  const freeH = h - offY;
  camera.aspect = w / h;
  // Fit the table into the free area, seen from ~58° above the horizon.
  const elev = (58 * Math.PI) / 180;
  const vfov = (camera.fov * Math.PI) / 180;
  const halfW = BX + 0.8;
  const halfD = BZ + 0.8;
  const tanV = Math.tan(vfov / 2) * (freeH / h);
  const tanH = Math.tan(vfov / 2) * (freeW / h);
  const dist = Math.max(halfW / tanH, (halfD * Math.sin(elev) + 0.6) / tanV) + halfD * Math.cos(elev);
  camera.position.set(0, dist * Math.sin(elev), dist * Math.cos(elev));
  camera.lookAt(0, 0, 0.2);
  camera.setViewOffset(w, h, -offX / 2, offY / 2, w, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ---------- Dice ----------
const visuals = new Map<string, DieVisual>();
let dieObjects: THREE.Group[] = [];
let currentModel: DieModel | null = null;
let badgeEls: HTMLElement[] = [];
let badgeLift = 1;

function visualFor(model: DieModel) {
  let v = visuals.get(model.id);
  if (!v) {
    v = buildDieVisual(model);
    visuals.set(model.id, v);
  }
  return v;
}

function setDice(model: DieModel, count: number) {
  currentModel = model;
  for (const o of dieObjects) scene.remove(o);
  const v = visualFor(model);
  dieObjects = Array.from({ length: count }, (_, i) => {
    const g = new THREE.Group();
    const mesh = new THREE.Mesh(v.geometry, v.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.dieIndex = i;
    g.add(mesh, new THREE.LineSegments(v.edges, v.edgeMaterial));
    scene.add(g);
    return g;
  });
  table.setDice(model, count);
  badgeLift = Math.max(...model.solid.vertices.map((p) => Math.hypot(...p))) + 0.25;
  badges.replaceChildren();
  badgeEls = dieObjects.map(() => {
    const b = document.createElement('div');
    b.className = 'badge';
    b.hidden = true;
    badges.append(b);
    return b;
  });
  showResult(null);
}

// ---------- Panel ----------
let pendingTimer = 0;

function showAdvice(text: string | null, suggestions: number[] = [], kind: 'note' | 'error' = 'note') {
  advice.hidden = text === null;
  advice.classList.toggle('error', kind === 'error');
  adviceText.textContent = text ?? '';
  adviceButtons.replaceChildren(
    ...suggestions.map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `d${n}`;
      b.addEventListener('click', () => {
        sidesInput.value = String(n);
        applySides();
      });
      return b;
    }),
  );
}

let options: DieModel[] = [];

function applySides() {
  window.clearTimeout(pendingTimer);
  const raw = sidesInput.value.trim();
  const result = diceOptions(raw === '' ? NaN : Number(raw));
  if (result.status === 'invalid') {
    sidesInput.setAttribute('aria-invalid', 'true');
    showAdvice(result.message, result.suggestions, 'error');
    rollButton.disabled = true;
    return;
  }
  sidesInput.removeAttribute('aria-invalid');
  rollButton.disabled = false;
  showAdvice(result.note, result.suggestions);
  options = result.options;
  shapeSelect.replaceChildren(
    ...options.map((m, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = i === 0 && options.length > 1 ? `${m.name} (roundest)` : m.name;
      return o;
    }),
  );
  shapeSelect.disabled = options.length < 2;
  applyShape();
}

function diceCount() {
  const n = Math.round(Number(countInput.value));
  return Number.isFinite(n) ? Math.min(8, Math.max(1, n)) : 1;
}

function applyShape() {
  const model = options[Number(shapeSelect.value)] ?? options[0];
  // Inputs also fire `change` on blur (e.g. when grabbing a die), so skip no-op rebuilds.
  if (!model || (model === currentModel && diceCount() === table.dice.length)) return;
  setDice(model, diceCount());
}

sidesInput.addEventListener('input', () => {
  window.clearTimeout(pendingTimer);
  pendingTimer = window.setTimeout(applySides, 400);
});
sidesInput.addEventListener('change', applySides);
sidesInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') applySides();
});
shapeSelect.addEventListener('change', applyShape);
countInput.addEventListener('change', () => {
  countInput.value = String(diceCount());
  applyShape();
});

function roll() {
  if (!currentModel || rollButton.disabled) return;
  table.roll();
  showResult('rolling');
}
rollButton.addEventListener('click', roll);
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (e.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(t.tagName)) {
    e.preventDefault();
    roll();
  }
});

// ---------- Results & history ----------
interface HistoryEntry {
  label: string;
  values: number[];
  total: number;
}
const HISTORY_KEY = 'any-sided-dice-history-v1';
let history: HistoryEntry[] = [];
try {
  history = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
} catch {
  history = [];
}

function renderHistory() {
  historyList.replaceChildren(
    ...history.map((h) => {
      const li = document.createElement('li');
      const what = document.createElement('span');
      what.className = 'what';
      what.textContent = h.label;
      const vals = document.createElement('span');
      vals.className = 'vals';
      vals.textContent = h.values.join(', ');
      vals.title = h.values.join(', ');
      const sum = document.createElement('span');
      sum.className = 'sum';
      sum.textContent = String(h.total);
      li.append(what, vals, sum);
      return li;
    }),
  );
}
el('clear-history').addEventListener('click', () => {
  history = [];
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
});

function showResult(state: null | 'rolling' | number[]) {
  if (state === null) {
    resultBox.innerHTML = `<span class="muted">${currentModel ? `${currentModel.name}. Ready to roll.` : ''}</span>`;
  } else if (state === 'rolling') {
    resultBox.innerHTML = '<span class="muted">Rolling…</span>';
  } else {
    const total = state.reduce((a, b) => a + b, 0);
    resultBox.innerHTML =
      state.length === 1
        ? `<span class="total">${total}</span>`
        : `<span class="total">${total}</span><span class="muted">${state.join(' + ')}</span>`;
  }
}

table.onSettled = (values) => {
  showResult(values);
  const label = `${values.length > 1 ? values.length : ''}d${currentModel!.sides}`;
  history.unshift({ label, values, total: values.reduce((a, b) => a + b, 0) });
  history = history.slice(0, 100);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  renderHistory();
};

// ---------- Drag to fling ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const holdPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.6);
const tmp = new THREE.Vector3();

function setPointer(e: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
}

function pickDie(): { index: number; point: THREE.Vector3 } | null {
  const meshes = dieObjects.map((g) => g.children[0]);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  return hit ? { index: hit.object.userData.dieIndex as number, point: hit.point } : null;
}

canvas.addEventListener('pointerdown', (e) => {
  setPointer(e);
  const hit = pickDie();
  if (!hit) return;
  canvas.setPointerCapture(e.pointerId);
  table.grabDie(hit.index, [hit.point.x, hit.point.y, hit.point.z]);
  showResult('rolling');
  canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', (e) => {
  setPointer(e);
  if (table.holding) {
    if (raycaster.ray.intersectPlane(holdPlane, tmp)) {
      tmp.x = THREE.MathUtils.clamp(tmp.x, -BX + 1, BX - 1);
      tmp.z = THREE.MathUtils.clamp(tmp.z, -BZ + 1, BZ - 1);
      table.moveHand([tmp.x, tmp.y, tmp.z]);
    }
  } else {
    canvas.style.cursor = pickDie() ? 'grab' : 'default';
  }
});
const endDrag = () => {
  if (!table.holding) return;
  table.release();
  canvas.style.cursor = 'default';
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------- Loop ----------
const timer = new THREE.Timer();
const projected = new THREE.Vector3();

function frame() {
  timer.update();
  const dt = Math.min(timer.getDelta(), 1 / 30);
  table.step(dt);
  table.dice.forEach((d, i) => {
    const o = dieObjects[i];
    o.position.set(d.body.position.x, d.body.position.y, d.body.position.z);
    o.quaternion.set(d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w);
  });
  const settled = table.phase === 'settled';
  badgeEls.forEach((b, i) => {
    const d = table.dice[i];
    if (!settled || !d || d.value === null) {
      b.hidden = true;
      return;
    }
    projected.set(d.body.position.x, d.body.position.y + badgeLift, d.body.position.z).project(camera);
    b.hidden = false;
    b.textContent = String(d.value);
    b.style.left = `${((projected.x + 1) / 2) * window.innerWidth}px`;
    b.style.top = `${((1 - projected.y) / 2) * window.innerHeight}px`;
  });
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

sidesInput.min = String(MIN_SIDES);
sidesInput.max = String(MAX_SIDES);
resize();
renderHistory();
applySides();
requestAnimationFrame(frame);
