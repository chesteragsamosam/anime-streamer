import type { SpeechAlignment } from "./lipsync";
import type { ReviewFrame } from "./types";

/**
 * The timing of her after-game review on the board (server/explain builds the steps, the
 * overlays play them): which position is up at a given moment of a step.
 */

/** Cued positions never come closer together than this, so every slide can be seen. */
export const MIN_CUED_GAP_MS = 250;

/**
 * When each frame's cue is said, in ms into her line (null: no cue, or not found in what she
 * says). Cues are found in order, each after the one before, in the text the voice was made
 * from, so the same words earlier in the line don't count.
 */
export function cueTimes(frames: readonly ReviewFrame[], timing: SpeechAlignment): (number | null)[] {
  let said = "";
  const at: number[] = [];
  timing.chars.forEach((c, i) => {
    for (const ch of c.toLowerCase()) {
      said += ch;
      at.push(i);
    }
  });
  let from = 0;
  return frames.map((f) => {
    if (!f.cue) return null;
    const found = said.indexOf(f.cue.toLowerCase(), from);
    if (found < 0) return null;
    from = found + f.cue.length;
    return timing.startsMs[at[found]] ?? null;
  });
}

/**
 * The frame up `elapsedMs` into the step (negative: not started, the first one). A cued frame
 * goes up when its cue is said; one without (or whose cue wasn't found) `gapMs` after the one
 * before.
 */
export function frameAt(frames: readonly ReviewFrame[], gapMs: number, elapsedMs: number, cues: readonly (number | null)[] = []): number {
  let index = 0;
  let shownAt = 0;
  for (let k = 1; k < frames.length; k++) {
    const cue = cues[k];
    const due = cue != null ? Math.max(cue, shownAt + MIN_CUED_GAP_MS) : shownAt + gapMs;
    if (elapsedMs < due) break;
    index = k;
    shownAt = due;
  }
  return index;
}

/** How long a step without a line takes to play through (ms). */
export const playbackMs = (frames: readonly ReviewFrame[], gapMs: number) => Math.max(0, frames.length - 1) * gapMs;
