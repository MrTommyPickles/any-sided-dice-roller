/** Decides which fair dice exist for a requested number of sides, and advises otherwise. */
import { createModel, type DieModel } from './model';
import { closedShapesFor, longDieShape, type Family, type ShapeDef } from './shapes';

export const MIN_SIDES = 3;
export const MAX_SIDES = 120;

export type Options =
  | { status: 'ok'; sides: number; options: DieModel[]; note: string | null; suggestions: number[] }
  | { status: 'invalid'; message: string; suggestions: number[] };

const FAMILY_RANK: Record<Family, number> = { platonic: 0, catalan: 1, trapezohedron: 2, bipyramid: 3, long: 4 };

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
    return {
      status: 'invalid',
      message:
        n === 2
          ? 'A 2-sided die is a coin. No fair polyhedron has fewer than 3 numbered sides.'
          : `No fair die can have ${n} side${n === 1 ? '' : 's'}.`,
      suggestions: [3, 4],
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
    const suggestions = [n - 1, n + 1].filter(inRange);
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
