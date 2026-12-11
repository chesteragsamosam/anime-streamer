import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateAlignment } from "./lipsync";
import { cueTimes, frameAt, playbackMs } from "./review-board";
import type { ReviewFrame } from "./types";

const frame = (cue?: string): ReviewFrame => ({ fen: "8/8/8/8/8/8/8/8 w - - 0 1", arrows: [], marks: [], ...(cue ? { cue } : {}) });

test("a walk through the game: one position every gap", () => {
  const frames = [frame(), frame(), frame(), frame()];
  assert.equal(frameAt(frames, 500, -1), 0);
  assert.equal(frameAt(frames, 500, 0), 0);
  assert.equal(frameAt(frames, 500, 499), 0);
  assert.equal(frameAt(frames, 500, 500), 1);
  assert.equal(frameAt(frames, 500, 1_200), 2);
  assert.equal(frameAt(frames, 500, 99_999), 3);
  assert.equal(playbackMs(frames, 500), 1_500);
});

test("Stockfish's line: each move goes up as she says it", () => {
  const text = "[thoughtfully] Move 7, my bishop to a6, a blunder. After bishop to a6, pawn takes a6, bishop to g5, Black is winning.";
  const timing = estimateAlignment(text, 10_000);
  const frames = [frame(), frame("after bishop to a6"), frame("pawn takes a6"), frame("bishop to g5")];
  const cues = cueTimes(frames, timing);
  assert.equal(cues[0], null);
  const whenSaid = (words: string) => timing.startsMs[text.toLowerCase().indexOf(words)];
  // The second "bishop to a6", not the first.
  assert.equal(cues[1], whenSaid("after bishop to a6"));
  assert.equal(cues[2], whenSaid("pawn takes a6"));
  assert.equal(cues[3], whenSaid("bishop to g5"));
  assert.equal(frameAt(frames, 300, cues[1]! - 1, cues), 0);
  assert.equal(frameAt(frames, 300, cues[1]!, cues), 1);
  assert.equal(frameAt(frames, 300, cues[3]! + 1, cues), 3);
});

test("cues said too close together still each get a moment, and a missing cue falls back to the gap", () => {
  const frames = [frame(), frame("a"), frame("b"), frame("missing")];
  const cues = [null, 1_000, 1_010, null];
  assert.equal(frameAt(frames, 400, 1_100, cues), 1);
  assert.equal(frameAt(frames, 400, 1_250, cues), 2);
  assert.equal(frameAt(frames, 400, 1_649, cues), 2);
  assert.equal(frameAt(frames, 400, 1_650, cues), 3);
  assert.deepEqual(cueTimes(frames, estimateAlignment("nothing here", 1_000)), [null, null, null, null]);
});
