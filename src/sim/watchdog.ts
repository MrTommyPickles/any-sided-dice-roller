/**
 * Watches frame and physics timings and decides when to lower graphics quality or stop the
 * simulation, so a slow device gets a chance to change settings instead of freezing or crashing.
 * Pure bookkeeping (no DOM), so it can be unit-tested.
 */

export type WatchdogAction = 'none' | 'lower-quality' | 'halt';

export interface WatchdogOptions {
  /** A single physics step slower than this halts at once (the page is effectively frozen). */
  haltStepMs: number;
  /** Halt if the average physics step over `window` simulated frames exceeds this. */
  slowStepMs: number;
  /** Lower quality if the average frame interval over `window` drawn frames exceeds this. */
  slowFrameMs: number;
  /** Number of frames averaged. */
  window: number;
}

export const DEFAULT_WATCHDOG: WatchdogOptions = {
  haltStepMs: 250,
  slowStepMs: 45,
  slowFrameMs: 50,
  window: 20,
};

export class Watchdog {
  /** When true, a slow simulation keeps running (the user chose to carry on). */
  allowSlow = false;
  private readonly opts: WatchdogOptions;
  private steps: number[] = [];
  private frames: number[] = [];
  private skip = 0;

  constructor(opts: Partial<WatchdogOptions> = {}) {
    this.opts = { ...DEFAULT_WATCHDOG, ...opts };
  }

  /** Ignore the next few frames, e.g. after new dice or a quality change (shader compiles, uploads). */
  warmUp(frames = 10): void {
    this.skip = Math.max(this.skip, frames);
    this.steps = [];
    this.frames = [];
  }

  /**
   * Record one drawn frame.
   * @param frameMs time since the previous drawn frame, or null if the previous frame was idle
   * @param stepMs time spent in physics this frame, or null if nothing was simulated
   * @param canLowerQuality whether a lower quality level remains
   */
  sample(frameMs: number | null, stepMs: number | null, canLowerQuality: boolean): WatchdogAction {
    if (this.skip > 0) {
      this.skip--;
      return 'none';
    }
    const { haltStepMs, slowStepMs, slowFrameMs, window } = this.opts;
    if (stepMs !== null && !this.allowSlow) {
      if (stepMs > haltStepMs) return this.reset('halt');
      push(this.steps, stepMs, window);
      if (this.steps.length === window && mean(this.steps) > slowStepMs) return this.reset('halt');
    }
    if (frameMs !== null) {
      push(this.frames, frameMs, window);
      if (canLowerQuality && this.frames.length === window && mean(this.frames) > slowFrameMs) {
        return this.reset('lower-quality');
      }
    }
    return 'none';
  }

  private reset(action: WatchdogAction): WatchdogAction {
    this.warmUp();
    return action;
  }
}

function push(list: number[], v: number, max: number) {
  list.push(v);
  if (list.length > max) list.shift();
}

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
