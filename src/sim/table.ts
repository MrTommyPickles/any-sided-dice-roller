/** Rigid-body dice table (cannon-es). Renderer-agnostic so it also runs headless in tests. */
import * as CANNON from 'cannon-es';
import { readDie, type DieModel } from '../dice/model';
import type { V3 } from '../math/vec';
import { cryptoRng, randomQuaternion, type Rng } from './random';

export type Phase = 'idle' | 'held' | 'rolling' | 'settled' | 'halted';

export interface Die {
  body: CANNON.Body;
  restTime: number;
  unsettledTime: number;
  value: number | null;
}

const GRAVITY = -40;
const FIXED_STEP = 1 / 120;
const REST_LINEAR = 0.06;
const REST_ANGULAR = 0.12;
const REST_TIME = 0.3;
/** How long a tilted die must sit still before it is re-tossed: quickly if propped on a wall or
 * another die, slowly if only the floor touches it (it may still be tipping over an edge). */
const COCKED_TIME = 0.4;
const EDGE_WAIT_TIME = 2.5;
/** A die that has not settled for this long (jittering, wedged) gets shaken loose. */
const UNSETTLED_TIMEOUT = 7;
const MAX_FLING_SPEED = 32;
/** Stand-in for rolling resistance (cannon-es has none). Isotropic, so it cannot bias a face. */
export const DAMPING = { linear: 0.1, angular: 0.4, longAngular: 0.8 };

export class DiceTable {
  readonly world: CANNON.World;
  readonly bounds = { x: 6.5, z: 4 };
  dice: Die[] = [];
  model: DieModel | null = null;
  phase: Phase = 'idle';
  onSettled: ((values: number[]) => void) | null = null;

  private readonly diceMaterial = new CANNON.Material('dice');
  private readonly hand: CANNON.Body;
  private grab: { die: Die; constraint: CANNON.PointToPointConstraint } | null = null;
  private shape: CANNON.ConvexPolyhedron | null = null;
  private readonly floor: CANNON.Body;

  constructor(private readonly rng: Rng = cryptoRng) {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, GRAVITY, 0) });
    (world.solver as CANNON.GSSolver).iterations = 20;
    world.allowSleep = false;
    this.world = world;

    const floorMat = new CANNON.Material('floor');
    const wallMat = new CANNON.Material('wall');
    world.addContactMaterial(new CANNON.ContactMaterial(this.diceMaterial, floorMat, { friction: 0.32, restitution: 0.3 }));
    world.addContactMaterial(new CANNON.ContactMaterial(this.diceMaterial, wallMat, { friction: 0.1, restitution: 0.45 }));
    world.addContactMaterial(new CANNON.ContactMaterial(this.diceMaterial, this.diceMaterial, { friction: 0.15, restitution: 0.3 }));

    const floor = new CANNON.Body({ mass: 0, material: floorMat, shape: new CANNON.Plane() });
    this.floor = floor;
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(floor);
    const walls: [V3, V3][] = [
      [[-this.bounds.x, 0, 0], [0, Math.PI / 2, 0]],
      [[this.bounds.x, 0, 0], [0, -Math.PI / 2, 0]],
      [[0, 0, -this.bounds.z], [0, 0, 0]],
      [[0, 0, this.bounds.z], [0, Math.PI, 0]],
    ];
    for (const [p, e] of walls) {
      const wall = new CANNON.Body({ mass: 0, material: wallMat, shape: new CANNON.Plane() });
      wall.position.set(...p);
      wall.quaternion.setFromEuler(...e);
      world.addBody(wall);
    }

    this.hand = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC });
    this.hand.collisionResponse = false;
    world.addBody(this.hand);
  }

  /** Replace the dice on the table with `count` copies of `model`, laid out at rest. */
  setDice(model: DieModel, count: number): void {
    this.release();
    for (const d of this.dice) this.world.removeBody(d.body);
    this.model = model;
    const { vertices, faces } = model.solid;
    this.shape = new CANNON.ConvexPolyhedron({
      vertices: vertices.map((v) => new CANNON.Vec3(...v)),
      faces: faces.map((f) => [...f]),
    });
    this.dice = [];
    for (let i = 0; i < count; i++) {
      const body = new CANNON.Body({ mass: 1, material: this.diceMaterial });
      this.restoreDamping(body);
      body.addShape(this.shape);
      applyInertia(body, model.inertia);
      this.world.addBody(body);
      this.dice.push({ body, restTime: 0, unsettledTime: 0, value: null });
    }
    this.layOut();
    this.phase = 'idle';
  }

  /** Throw every die from the left edge of the table. */
  roll(): void {
    if (!this.model) return;
    this.release();
    const rng = this.rng;
    const r = this.boundingRadius();
    const spacing = 2 * r + 0.15;
    const perRow = Math.max(1, Math.floor((2 * this.bounds.z - 0.4) / spacing));
    const count = this.dice.length;
    this.dice.forEach((d, i) => {
      const row = i % perRow;
      const layer = Math.floor(i / perRow);
      const inRow = Math.min(count - layer * perRow, perRow);
      const b = d.body;
      b.position.set(
        -this.bounds.x + r + 0.3 + (layer % 2) * spacing,
        r + 1.5 + layer * spacing,
        (row - (inRow - 1) / 2) * spacing,
      );
      b.quaternion.copy(toQuat(randomQuaternion(rng)));
      b.velocity.set(8 + 5 * rng(), -2 + 4 * rng(), (rng() - 0.5) * 7);
      b.angularVelocity.set((rng() - 0.5) * 50, (rng() - 0.5) * 50, (rng() - 0.5) * 50);
    });
    this.startRolling();
  }

  /** Whether the dice are moving (or held) and the world needs stepping. */
  get simulating(): boolean {
    return this.phase === 'rolling' || this.phase === 'held';
  }

  /** Freeze the dice where they are, e.g. because the device can't keep up. */
  halt(): void {
    if (this.grab) {
      this.world.removeConstraint(this.grab.constraint);
      this.restoreDamping(this.grab.die.body);
      this.grab = null;
    }
    for (const d of this.dice) {
      d.body.velocity.setZero();
      d.body.angularVelocity.setZero();
      d.value = null;
    }
    this.phase = 'halted';
  }

  /** Continue a halted roll. */
  resume(): void {
    if (this.phase === 'halted') this.startRolling();
  }

  step(dt: number): void {
    if (this.phase === 'halted') return;
    this.world.step(FIXED_STEP, dt, 10);
    if (this.phase !== 'rolling') return;
    // Bodies touching something other than the floor (a wall or another die).
    const propped = new Set<CANNON.Body>();
    for (const c of this.world.contacts) {
      if (c.bi !== this.floor && c.bj !== this.floor) {
        propped.add(c.bi);
        propped.add(c.bj);
      }
    }
    let allSettled = true;
    for (const d of this.dice) {
      this.keepOnTable(d);
      const b = d.body;
      const resting = b.velocity.lengthSquared() < REST_LINEAR && b.angularVelocity.lengthSquared() < REST_ANGULAR;
      d.restTime = resting ? d.restTime + dt : 0;
      if (d.restTime < REST_TIME) {
        d.value = null; // still moving, or knocked by another die
      } else if (d.value === null) {
        d.value = this.read(d);
        // Tilted: cocked against a wall/die, or (floor only) still tipping slowly over an edge.
        if (d.value === null && d.restTime >= (propped.has(b) ? COCKED_TIME : EDGE_WAIT_TIME)) this.nudge(d);
      }
      if (d.value === null) {
        allSettled = false;
        d.unsettledTime += dt;
        // Jittering or wedged for far too long: shake it loose.
        if (d.unsettledTime > UNSETTLED_TIMEOUT) this.nudge(d);
      } else {
        d.unsettledTime = 0;
      }
    }
    if (!allSettled) return;
    this.phase = 'settled';
    this.onSettled?.(this.dice.map((d) => d.value!));
  }

  read(d: Die): number | null {
    if (!this.model) return null;
    const q = d.body.quaternion;
    return readDie(this.model, (v) => {
      const w = q.vmult(new CANNON.Vec3(...v));
      return [w.x, w.y, w.z];
    }).value;
  }

  /** Index of the die whose body is `body`, or -1. */
  indexOf(body: CANNON.Body): number {
    return this.dice.findIndex((d) => d.body === body);
  }

  /** Pick up die `index` at world point `point` (drag-to-fling). */
  grabDie(index: number, point: V3): void {
    this.release();
    const die = this.dice[index];
    if (!die) return;
    const pivot = die.body.pointToLocalFrame(new CANNON.Vec3(...point));
    this.hand.position.set(...point);
    const constraint = new CANNON.PointToPointConstraint(die.body, pivot, this.hand, new CANNON.Vec3(0, 0, 0), 400);
    this.world.addConstraint(constraint);
    die.body.linearDamping = 0.5;
    die.body.angularDamping = 0.7;
    this.grab = { die, constraint };
    this.phase = 'held';
    for (const d of this.dice) d.value = null;
  }

  moveHand(point: V3): void {
    this.hand.position.set(...point);
  }

  get holding(): boolean {
    return this.grab !== null;
  }

  /** Let go of the held die, keeping its momentum and adding spin. */
  release(): void {
    if (!this.grab) return;
    const { die, constraint } = this.grab;
    this.world.removeConstraint(constraint);
    this.grab = null;
    const b = die.body;
    this.restoreDamping(b);
    const v = b.velocity;
    const speed = v.length();
    if (speed > MAX_FLING_SPEED) v.scale(MAX_FLING_SPEED / speed, v);
    const spin = 10 + Math.min(speed, 20);
    b.angularVelocity.set((this.rng() - 0.5) * spin * 2, (this.rng() - 0.5) * spin * 2, (this.rng() - 0.5) * spin * 2);
    this.startRolling();
  }

  private restoreDamping(b: CANNON.Body): void {
    b.linearDamping = DAMPING.linear;
    b.angularDamping = this.model?.family === 'long' ? DAMPING.longAngular : DAMPING.angular;
  }

  private startRolling(): void {
    for (const d of this.dice) {
      d.restTime = 0;
      d.unsettledTime = 0;
      d.value = null;
    }
    this.phase = 'rolling';
  }

  /**
   * Re-toss a die that is cocked (leaning on a wall or another die). Hop it toward the
   * most open spot on the table (away from walls and other dice) so it lands somewhere free.
   */
  private nudge(d: Die): void {
    const rng = this.rng;
    const p = d.body.position;
    const r = this.boundingRadius();
    const mx = Math.max(0, this.bounds.x - r - 0.3);
    const mz = Math.max(0, this.bounds.z - r - 0.3);
    let target: [number, number] = [0, 0];
    let bestScore = -Infinity;
    for (let i = 0; i < 24; i++) {
      const x = (rng() * 2 - 1) * mx;
      const z = (rng() * 2 - 1) * mz;
      let score = Math.min(this.bounds.x - Math.abs(x), this.bounds.z - Math.abs(z));
      for (const o of this.dice) {
        if (o !== d) score = Math.min(score, Math.hypot(x - o.body.position.x, z - o.body.position.z) - r);
      }
      if (score > bestScore) {
        bestScore = score;
        target = [x, z];
      }
    }
    // Ballistic hop: up and over, landing near the target after `flight` seconds.
    const flight = 0.55 + 0.15 * rng();
    d.body.velocity.set((target[0] - p.x) / flight, (-GRAVITY * flight) / 2, (target[1] - p.z) / flight);
    d.body.angularVelocity.set((rng() - 0.5) * 24, (rng() - 0.5) * 24, (rng() - 0.5) * 24);
    d.restTime = 0;
    d.unsettledTime = 0;
  }

  /** Teleport back any die that escaped the table (e.g. tunnelled through a wall). */
  private keepOnTable(d: Die): void {
    const p = d.body.position;
    if (p.y < -2 || Math.abs(p.x) > this.bounds.x + 1 || Math.abs(p.z) > this.bounds.z + 1) {
      p.set(0, 4, 0);
      d.body.velocity.set(0, 0, 0);
      this.nudge(d);
    }
  }

  private boundingRadius(): number {
    return Math.max(...this.model!.solid.vertices.map((v) => Math.hypot(...v)));
  }

  /** Place dice in a grid, each lying flat on a random face. */
  private layOut(): void {
    const model = this.model!;
    const n = this.dice.length;
    const placed = this.dice.map((d) => {
      const f = model.valueFaces[Math.floor(this.rng() * model.valueFaces.length)];
      const q = faceDownQuaternion(model.solid.normals[f]);
      // Long dice lie along z so a row of them packs tightly in x.
      if (model.family === 'long') {
        const axis = q.vmult(new CANNON.Vec3(0, 0, 1));
        const yaw = new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(0, 1, 0), Math.atan2(-axis.x, axis.z));
        q.copy(yaw.mult(q));
      } else {
        const yaw = new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(0, 1, 0), this.rng() * Math.PI * 2);
        q.copy(yaw.mult(q));
      }
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const v of model.solid.vertices) {
        const w = q.vmult(new CANNON.Vec3(...v));
        minX = Math.min(minX, w.x); maxX = Math.max(maxX, w.x);
        minZ = Math.min(minZ, w.z); maxZ = Math.max(maxZ, w.z);
      }
      return { d, q, f, w: maxX - minX, depth: maxZ - minZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
    });
    const cellW = Math.max(...placed.map((p) => p.w)) + 0.35;
    const cellD = Math.max(...placed.map((p) => p.depth)) + 0.35;
    const cols = Math.max(1, Math.min(n, Math.floor((2 * this.bounds.x - 0.5) / cellW)));
    const rows = Math.ceil(n / cols);
    placed.forEach((p, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const inRow = Math.min(n - row * cols, cols);
      const b = p.d.body;
      b.quaternion.copy(p.q);
      b.position.set((col - (inRow - 1) / 2) * cellW - p.cx, model.solid.offsets[p.f] + 1e-3, (row - (rows - 1) / 2) * cellD - p.cz);
      b.velocity.set(0, 0, 0);
      b.angularVelocity.set(0, 0, 0);
      p.d.value = null;
      p.d.restTime = 0;
    });
  }
}

/** cannon-es approximates inertia from the bounding box; use the exact tensor instead. */
function applyInertia(body: CANNON.Body, inertia: number[]): void {
  // Our solids are built with a symmetry axis along a coordinate axis, so the tensor is diagonal.
  body.inertia.set(inertia[0], inertia[4], inertia[8]);
  body.invInertia.set(1 / inertia[0], 1 / inertia[4], 1 / inertia[8]);
  body.updateInertiaWorld(true);
}

const toQuat = ([x, y, z, w]: [number, number, number, number]) => new CANNON.Quaternion(x, y, z, w);

/** Rotation taking body-space normal `n` to world -y. */
export function faceDownQuaternion(n: V3): CANNON.Quaternion {
  const q = new CANNON.Quaternion();
  q.setFromVectors(new CANNON.Vec3(...n).unit(), new CANNON.Vec3(0, -1, 0));
  return q;
}
