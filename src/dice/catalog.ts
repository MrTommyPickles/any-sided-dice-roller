/** Decides which fair dice exist for a requested number of sides, and advises otherwise. */
import { createModel, type DieModel } from './model';
import { closedShapesFor, COIN_SHAPE, longDieShape, CYLINDER_D1_SHAPE, type Family, type ShapeDef } from './shapes';

export const MIN_SIDES = 1;
export const MAX_SIDES = 120;
/** Below this, the "die" is a coin (2) or a novelty d1 (1). */
export const MIN_POLYHEDRAL_SIDES = 3;

export type Options =
  | { status: 'ok'; sides: number; options: DieModel[]; note: string | null; suggestions: number[] }
  | { status: 'invalid'; message: string; suggestions: number[] };

const FAMILY_RANK: Record<Family, number> = {
  platonic: 0,
  catalan: 1,
  trapezohedron: 2,
  bipyramid: 3,
  long: 4,
  coin: 5,
  cylinder: 6,
};

const cache = new Map<string, DieModel>();

export function modelFor(def: ShapeDef): DieModel {
  let m = cache.get(def.id);
  if (!m) {
    m = createModel(def);
    cache.set(def.id, m);
  }
  return m;
}

/** A shape is offered only if it is readable and every numbered face is a stable resting face. */
const usable = (m: DieModel) => m.readable && m.minValueRestMargin > 1e-6 && m.maxBlankRestMargin < 0;

const inRange = (n: number) => n >= MIN_SIDES && n <= MAX_SIDES;

export function diceOptions(raw: number): Options {
  if (!Number.isFinite(raw)) {
    return { status: 'invalid', message: `Enter a whole number of sides from ${MIN_SIDES} to ${MAX_SIDES}.`, suggestions: [6, 20] };
  }
  if (!Number.isInteger(raw)) {
    const s = [Math.floor(raw), Math.ceil(raw)].filter(inRange);
    return { status: 'invalid', message: 'A die needs a whole number of sides.', suggestions: s.length ? s : [6] };
  }
  const n = raw;
  if (n < MIN_SIDES) {
    return { status: 'invalid', message: 'A die needs at least 1 side.', suggestions: [1, 6] };
  }
  if (n === 1) {
    return {
      status: 'ok',
      sides: 1,
      options: [modelFor(CYLINDER_D1_SHAPE)],
      note:
        'A novelty d1: a cylinder with its ends cut at opposite slants. The longer side is heavier, so it settles with the 1 on top.',
      suggestions: [],
    };
  }
  if (n === 2) {
    return {
      status: 'ok',
      sides: 2,
      options: [modelFor(COIN_SHAPE)],
      note: 'A d2 is a coin, with 1 on one face and 2 on the other. If it lands on its edge, it’s flipped again.',
      suggestions: [],
    };
  }
  if (n > MAX_SIDES) {
    return {
      status: 'invalid',
      message: `This roller goes up to ${MAX_SIDES} sides. Beyond that the numbers are too small to read.`,
      suggestions: [MAX_SIDES],
    };
  }

  if (n % 2 === 1) {
    const suggestions = [n - 1, n + 1].filter((k) => k >= MIN_POLYHEDRAL_SIDES && inRange(k));
    return {
      status: 'ok',
      sides: n,
      options: [modelFor(longDieShape(n))],
      note:
        `No closed solid with ${n} identical faces exists, because fair polyhedral dice always have an even number of faces. ` +
        `This is a ${n}-sided long die instead: it rolls on its ${n} sides, can't stay on its pointed ends, ` +
        `and you read the number along the top edge. For a closed die, pick ${suggestions.join(' or ')}.`,
      suggestions,
    };
  }

  const options = closedShapesFor(n)
    .map(modelFor)
    .filter(usable)
    .sort((a, b) => FAMILY_RANK[a.family] - FAMILY_RANK[b.family] || b.sphericity - a.sphericity);
  if (options.length === 0) {
    // Should be unreachable: every even n >= 4 has a trapezohedron or a bipyramid. Advise anyway.
    return { status: 'invalid', message: `No fair ${n}-sided die is available.`, suggestions: [n - 2, n + 2].filter(inRange) };
  }
  return { status: 'ok', sides: n, options, note: null, suggestions: [] };
}
