import { describe, expect, it } from 'vitest';
import { Watchdog } from './watchdog';

const run = (w: Watchdog, n: number, frameMs: number | null, stepMs: number | null, canLower = true) => {
  const actions = [];
  for (let i = 0; i < n; i++) actions.push(w.sample(frameMs, stepMs, canLower));
  return actions;
};

describe('watchdog', () => {
  it('stays quiet at a healthy frame rate', () => {
    expect(run(new Watchdog(), 200, 16.7, 1).every((a) => a === 'none')).toBe(true);
  });

  it('halts at once on a frozen physics step', () => {
    const w = new Watchdog();
    run(w, 5, 16.7, 1);
    expect(w.sample(16.7, 400, true)).toBe('halt');
  });

  it('halts when physics is slow on average, but not on one hiccup', () => {
    const w = new Watchdog({ window: 10 });
    expect(run(w, 9, 30, 2)).not.toContain('halt');
    expect(w.sample(30, 200, true)).toBe('none');
    expect(run(new Watchdog({ window: 10 }), 10, 80, 60)).toContain('halt');
  });

  it('ignores warm-up frames', () => {
    const w = new Watchdog();
    w.warmUp(3);
    expect(run(w, 3, 1000, 1000)).toEqual(['none', 'none', 'none']);
    expect(w.sample(16, 1000, true)).toBe('halt');
  });

  it('lowers quality when frames are slow but physics is fine', () => {
    const actions = run(new Watchdog({ window: 10 }), 10, 70, 2);
    expect(actions.at(-1)).toBe('lower-quality');
    expect(run(new Watchdog({ window: 10 }), 30, 70, 2, false)).not.toContain('lower-quality');
  });

  it('lets a slow simulation carry on when allowed', () => {
    const w = new Watchdog({ window: 10 });
    w.allowSlow = true;
    expect(run(w, 30, 16, 500, false).every((a) => a === 'none')).toBe(true);
  });
});
