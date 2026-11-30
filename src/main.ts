import * as THREE from 'three';
import './style.css';
import { diceOptions, MAX_SIDES, MIN_SIDES } from './dice/catalog';
import type { DieModel } from './dice/model';
import { buildDieVisual, type DieVisual } from './render/dieVisual';
import { DiceTable } from './sim/table';
import { Watchdog } from './sim/watchdog';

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
const historyToggle = el<HTMLButtonElement>('history-toggle');
const historyCount = el('history-count');
const badges = el('badges');
const notice = el('notice');
const noticeText = el('notice-text');
const noticeButtons = el('notice-buttons');

/** Phones and tablets: far less GPU memory than a desktop, so keep textures small. */
const lowMemory = window.matchMedia('(pointer: coarse)').matches;
/** Bottom-sheet layout; must match the media query in style.css. */
const sheetLayout = window.matchMedia('(orientation: portrait) and (max-width: 760px)');

/** localStorage that tolerates being unavailable (private browsing, storage disabled). */
const store = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
  remove: (key: string) => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

// ---------- Crash detection ----------
// While dice are moving we leave a marker in storage and clear it when they stop or the page is
// closed normally. If it's still there on the next load, the page died mid-roll.
const BUSY_KEY = 'any-sided-dice-busy-v1';
const QUALITY_KEY = 'any-sided-dice-quality-v1';
const crashedWhile: string | null = (() => {
  try {
    const m = JSON.parse(store.get(BUSY_KEY) ?? 'null') as { label: string; t: number } | null;
    return m && Date.now() - m.t < 10 * 60_000 ? m.label : null;
  } catch {
    return null;
  }
})();
store.remove(BUSY_KEY);

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const maxAtlas = Math.min(renderer.capabilities.maxTextureSize, lowMemory ? 2048 : 4096);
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
sun.shadow.mapSize.setScalar(lowMemory ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 });
sun.shadow.bias = -0.0005;
scene.add(sun);

/** Frames still to draw while nothing is moving; the loop skips rendering at 0. */
let redraw = 0;
const requestRender = () => {
  redraw = 2;
};

// ---------- Graphics quality ----------
/** Lowest first. The watchdog steps down a level when frames are slow. */
const QUALITY = [
  { name: 'low', pixelRatio: 1, shadows: false },
  { name: 'medium', pixelRatio: 1.5, shadows: true },
  { name: 'high', pixelRatio: 2, shadows: true },
] as const;
const HIGH = QUALITY.length - 1;
/** Phones start at medium: the difference is hard to see on a small screen, the cost isn't. */
const defaultQuality = lowMemory ? 1 : HIGH;
let quality = Number(store.get(QUALITY_KEY) ?? defaultQuality);
if (!(quality >= 0 && quality <= HIGH)) quality = defaultQuality;
if (crashedWhile) {
  quality = 0;
  store.set(QUALITY_KEY, '0');
}

function setQuality(q: number) {
  quality = q;
  const level = QUALITY[q];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, level.pixelRatio));
  sun.castShadow = level.shadows;
  requestRender();
}
setQuality(quality);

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

let drawW = 0;
let drawH = 0;

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w !== drawW || h !== drawH) {
    renderer.setSize(w, h, false);
    drawW = w;
    drawH = h;
  }
  const p = panel.getBoundingClientRect();
  const sidePanel = p.height >= h - 1 && p.width < w;
  const offX = sidePanel ? p.right : 0;
  const offY = sidePanel ? 0 : h - p.top;
  const freeW = Math.max(1, w - offX);
  const freeH = Math.max(1, h - offY);
  camera.aspect = w / h;
  // Fit the table into the free area, seen from ~58° above the horizon. On tall screens,
  // look along the table's long side instead, so the dice come out bigger.
  const elev = (58 * Math.PI) / 180;
  const vfov = (camera.fov * Math.PI) / 180;
  const tanV = Math.tan(vfov / 2) * (freeH / h);
  const tanH = Math.tan(vfov / 2) * (freeW / h);
  const fit = (across: number, deep: number) =>
    Math.max(across / tanH, (deep * Math.sin(elev) + 0.6) / tanV) + deep * Math.cos(elev);
  const wideDist = fit(BX + 0.8, BZ + 0.8);
  const tallDist = fit(BZ + 0.8, BX + 0.8);
  const y = (d: number) => d * Math.sin(elev);
  const back = (d: number) => d * Math.cos(elev);
  if (tallDist < wideDist) {
    // Viewer at the -x end: dice are thrown from the near edge, away from you.
    camera.position.set(-back(tallDist), y(tallDist), 0);
    camera.lookAt(-0.2, 0, 0);
  } else {
    camera.position.set(0, y(wideDist), back(wideDist));
    camera.lookAt(0, 0, 0.2);
  }
  camera.setViewOffset(w, h, -offX / 2, offY / 2, w, h);
  camera.updateProjectionMatrix();
  requestRender();
}
window.addEventListener('resize', resize);
// The panel changes size as advice, results and history come and go.
new ResizeObserver(resize).observe(panel);

// ---------- Dice ----------
const visuals = new Map<string, DieVisual>();
let dieObjects: THREE.Group[] = [];
let currentModel: DieModel | null = null;
let badgeEls: HTMLElement[] = [];
let badgeLift = 1;

/** Visuals kept for quick switching. Each can hold a large texture, so keep only a few. */
const MAX_CACHED_VISUALS = lowMemory ? 2 : 4;

function visualFor(model: DieModel) {
  let v = visuals.get(model.id);
  if (v) {
    visuals.delete(model.id); // re-insert to mark as most recently used
  } else {
    v = buildDieVisual(model, { maxAtlas });
  }
  visuals.set(model.id, v);
  for (const [id, old] of visuals) {
    if (visuals.size <= MAX_CACHED_VISUALS) break;
    if (id === model.id) continue;
    old.dispose();
    visuals.delete(id);
  }
  return v;
}

function applyVisual(group: THREE.Group, v: DieVisual) {
  const [mesh, edges] = group.children as [THREE.Mesh, THREE.LineSegments];
  mesh.geometry = v.geometry;
  mesh.material = v.material;
  edges.geometry = v.edges;
  edges.material = v.edgeMaterial;
}

// Textures can't be re-uploaded after a context loss (their canvases are freed once on the
// GPU), so rebuild every die visual when the browser hands the context back.
canvas.addEventListener('webglcontextrestored', () => {
  for (const v of visuals.values()) v.dispose();
  visuals.clear();
  if (!currentModel) return;
  const v = visualFor(currentModel);
  for (const g of dieObjects) applyVisual(g, v);
  requestRender();
});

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
  hideNotice();
  // New settings: start watching afresh (and skip the shader compile / texture upload frames).
  watchdog.allowSlow = false;
  watchdog.warmUp();
  requestRender();
}

// ---------- Notices & performance ----------
const watchdog = new Watchdog();

function showNotice(text: string, actions: [label: string, run: () => void][]) {
  notice.hidden = false;
  noticeText.textContent = text;
  noticeButtons.replaceChildren(
    ...actions.map(([label, run]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => {
        hideNotice();
        run();
      });
      return b;
    }),
  );
}

function hideNotice() {
  notice.hidden = true;
}

/** e.g. "d20" or "8 × d120". */
function diceLabel() {
  const n = table.dice.length;
  return `${n > 1 ? `${n} × ` : ''}d${currentModel?.sides ?? '?'}`;
}

/** Stop a roll the device can't keep up with, and let the user pick what to do. */
function haltForPerformance() {
  table.halt();
  markBusy(false);
  showResult('halted');
  requestRender();
  const count = table.dice.length;
  const actions: [string, () => void][] = [];
  if (count > 1) {
    actions.push([
      'Fewer dice',
      () => {
        countInput.value = String(Math.max(1, Math.floor(count / 2)));
        applyShape();
      },
    ]);
  }
  actions.push(
    ['Reset dice', () => currentModel && setDice(currentModel, count)],
    [
      'Keep going',
      () => {
        watchdog.allowSlow = true;
        table.resume();
        showResult('rolling');
      },
    ],
  );
  showNotice(
    `Paused: this device can't keep up with ${diceLabel()}. Try fewer dice or fewer sides, or keep going (the page may freeze).`,
    actions,
  );
}

let busyMarked = false;
function markBusy(on: boolean) {
  if (on === busyMarked) return;
  busyMarked = on;
  if (on) store.set(BUSY_KEY, JSON.stringify({ label: diceLabel(), t: Date.now() }));
  else store.remove(BUSY_KEY);
}
// Leaving the page (or switching apps) isn't a crash.
window.addEventListener('pagehide', () => markBusy(false));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) markBusy(false);
});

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
  pendingTimer = 0;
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
for (const input of [sidesInput, countInput]) {
  // Enter commits (via `change`) and closes the on-screen keyboard.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
  });
}
shapeSelect.addEventListener('change', applyShape);
countInput.addEventListener('change', () => {
  countInput.value = String(diceCount());
  applyShape();
});

// −/+ buttons, so phones don't need the keyboard.
for (const b of document.querySelectorAll<HTMLButtonElement>('.stepper button')) {
  b.addEventListener('click', () => {
    const step = Number(b.dataset.step);
    if (b.dataset.for === 'count') {
      countInput.value = String(Math.min(8, Math.max(1, diceCount() + step)));
      applyShape();
      return;
    }
    const cur = Math.round(Number(sidesInput.value));
    const base = Number.isFinite(cur) && sidesInput.value.trim() !== '' ? cur : 20;
    sidesInput.value = String(Math.min(MAX_SIDES, Math.max(MIN_SIDES, base + step)));
    // Debounce so tapping through several values only builds the last die.
    window.clearTimeout(pendingTimer);
    pendingTimer = window.setTimeout(applySides, 250);
  });
}

function roll() {
  // A side count still waiting on its debounce should apply before this roll.
  if (pendingTimer) applySides();
  if (!currentModel || rollButton.disabled) return;
  hideNotice();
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
  historyCount.textContent = history.length ? ` (${history.length})` : '';
}
el('clear-history').addEventListener('click', () => {
  history = [];
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
});

function setHistoryOpen(open: boolean) {
  historyToggle.setAttribute('aria-expanded', String(open));
  historyList.hidden = !open;
}
historyToggle.addEventListener('click', () =>
  setHistoryOpen(historyToggle.getAttribute('aria-expanded') !== 'true'),
);
// Collapsed by default in the bottom sheet, so the table keeps most of the screen.
setHistoryOpen(!sheetLayout.matches);
sheetLayout.addEventListener('change', () => setHistoryOpen(!sheetLayout.matches));

function showResult(state: null | 'rolling' | 'halted' | number[]) {
  if (state === null) {
    resultBox.innerHTML = `<span class="muted">${currentModel ? `${currentModel.name}. Ready to roll.` : ''}</span>`;
  } else if (state === 'rolling') {
    resultBox.innerHTML = '<span class="muted">Rolling…</span>';
  } else if (state === 'halted') {
    resultBox.innerHTML = '<span class="muted">Paused</span>';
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

/** The pointer (finger or mouse) holding a die; other touches are ignored meanwhile. */
let dragPointer: number | null = null;

canvas.addEventListener('pointerdown', (e) => {
  // Tapping the table closes the on-screen keyboard (and commits the typed value).
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  if (dragPointer !== null) return;
  setPointer(e);
  const hit = pickDie();
  if (!hit) return;
  dragPointer = e.pointerId;
  canvas.setPointerCapture(e.pointerId);
  table.grabDie(hit.index, [hit.point.x, hit.point.y, hit.point.z]);
  showResult('rolling');
  canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', (e) => {
  if (dragPointer === null) {
    // Hover feedback only makes sense for a mouse.
    if (e.pointerType !== 'mouse') return;
    setPointer(e);
    canvas.style.cursor = pickDie() ? 'grab' : 'default';
    return;
  }
  if (e.pointerId !== dragPointer || !table.holding) return;
  setPointer(e);
  if (raycaster.ray.intersectPlane(holdPlane, tmp)) {
    tmp.x = THREE.MathUtils.clamp(tmp.x, -BX + 1, BX - 1);
    tmp.z = THREE.MathUtils.clamp(tmp.z, -BZ + 1, BZ - 1);
    table.moveHand([tmp.x, tmp.y, tmp.z]);
  }
});
const endDrag = (e: PointerEvent) => {
  if (e.pointerId !== dragPointer) return;
  dragPointer = null;
  canvas.style.cursor = 'default';
  if (table.holding) table.release();
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------- Loop ----------
const timer = new THREE.Timer();
const projected = new THREE.Vector3();

let lastFrameAt = 0;
let drewLastFrame = false;

function frame(now: number) {
  requestAnimationFrame(frame);
  timer.update(now);
  const dt = Math.min(timer.getDelta(), 1 / 30);
  const frameMs = drewLastFrame ? now - lastFrameAt : null;
  lastFrameAt = now;

  // Only step and draw while something is changing; an idle table costs nothing.
  const simulating = table.simulating;
  let stepMs: number | null = null;
  if (simulating) {
    const t0 = performance.now();
    table.step(dt);
    stepMs = performance.now() - t0;
  }
  markBusy(table.simulating);
  drewLastFrame = simulating || redraw > 0;
  if (!drewLastFrame) return;
  if (!simulating) redraw--;
  draw();

  const action = watchdog.sample(frameMs, stepMs, quality > 0);
  if (action === 'halt') {
    haltForPerformance();
  } else if (action === 'lower-quality') {
    setQuality(quality - 1);
    console.info(`Graphics quality lowered to ${QUALITY[quality].name} to keep up.`);
  }
}

function draw() {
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
}

sidesInput.min = String(MIN_SIDES);
sidesInput.max = String(MAX_SIDES);
resize();
renderHistory();
applySides();
if (crashedWhile) {
  showNotice(
    `The page seems to have crashed while rolling ${crashedWhile}, so graphics are now on low. If it happens again, try fewer dice or fewer sides.`,
    [
      ['OK', () => {}],
      [
        'Restore graphics',
        () => {
          store.remove(QUALITY_KEY);
          setQuality(defaultQuality);
        },
      ],
    ],
  );
}
requestAnimationFrame(frame);
