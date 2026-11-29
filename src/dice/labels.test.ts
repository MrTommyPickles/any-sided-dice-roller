import { describe, expect, it } from 'vitest';
import { cross, dot } from '../math/vec';
import { diceOptions } from './catalog';
import { fitTextHeight, isAmbiguous, layoutLabels } from './labels';

const models = [4, 6, 8, 10, 12, 16, 20, 24, 27, 60, 119, 120].flatMap((n) => {
  const r = diceOptions(n);
  return r.status === 'ok' ? r.options : [];
});

describe('label layout', () => {
  it.each(models.map((m) => [m.id, m] as const))('places every number on %s', (_, m) => {
    const layout = layoutLabels(m);
    expect(new Set(layout.instances.map((i) => i.value)).size).toBe(m.sides);
    for (const inst of layout.instances) {
      // Right-handed frame on the outside of the face, so text is never mirrored.
      expect(dot(cross(inst.ex, inst.ey), m.solid.normals[inst.face])).toBeGreaterThan(0.999);
      expect(fitTextHeight(inst.region, 0.6 * inst.text.length)).toBeGreaterThan(0);
    }
    // Every label instance is backed by surface triangles.
    const used = new Set(layout.triangles.map((t) => t.instance));
    layout.instances.forEach((_, i) => expect(used.has(i)).toBe(true));
  });

  it('marks numbers that read as another number upside down', () => {
    expect(isAmbiguous(6, 6)).toBe(false);
    expect(isAmbiguous(6, 9)).toBe(true);
    expect(isAmbiguous(9, 20)).toBe(true);
    expect(isAmbiguous(68, 89)).toBe(true);
    expect(isAmbiguous(68, 80)).toBe(false);
    expect(isAmbiguous(88, 120)).toBe(false);
    expect(isAmbiguous(10, 20)).toBe(false);
    expect(isAmbiguous(18, 120)).toBe(true);
  });
});
