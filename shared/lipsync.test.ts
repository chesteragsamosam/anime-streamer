import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateAlignment, mouthAt, mouthFor, mouthTimeline } from "./lipsync";

test("letters map to mouth pictures", () => {
  assert.equal(mouthFor("A"), "wide");
  assert.equal(mouthFor("o"), "round");
  assert.equal(mouthFor("w"), "round");
  assert.equal(mouthFor("m"), "closed");
  assert.equal(mouthFor("e"), "small");
  assert.equal(mouthFor("t"), "small");
  assert.equal(mouthFor(" "), "closed");
  assert.equal(mouthFor("!"), "closed");
});

test("estimated timing fills the whole duration, with longer pauses at punctuation", () => {
  const a = estimateAlignment("Hi, ok.", 1000);
  assert.equal(a.chars.length, 7);
  assert.equal(a.startsMs[0], 0);
  assert.ok(Math.abs(a.endsMs.at(-1)! - 1000) < 1e-6);
  const comma = a.endsMs[2] - a.startsMs[2];
  const letter = a.endsMs[0] - a.startsMs[0];
  assert.ok(comma > letter * 2);
});

test("timeline merges repeats and ends closed", () => {
  const frames = mouthTimeline({ chars: ["a", "a", "o", " "], startsMs: [0, 100, 200, 300], endsMs: [100, 200, 300, 400] });
  assert.deepEqual(frames, [
    { atMs: 0, shape: "wide" },
    { atMs: 200, shape: "round" },
    { atMs: 300, shape: "closed" },
  ]);
});

test("shapes too short to see are folded into the next one", () => {
  const frames = mouthTimeline({ chars: ["a", "t", "o"], startsMs: [0, 100, 120], endsMs: [100, 120, 300] });
  assert.deepEqual(frames, [
    { atMs: 0, shape: "wide" },
    { atMs: 100, shape: "round" },
    { atMs: 300, shape: "closed" },
  ]);
});

test("mouthAt finds the shape at a moment in the line", () => {
  const frames = [
    { atMs: 0, shape: "wide" as const },
    { atMs: 200, shape: "round" as const },
    { atMs: 300, shape: "closed" as const },
  ];
  assert.equal(mouthAt(frames, -5), "closed");
  assert.equal(mouthAt(frames, 0), "wide");
  assert.equal(mouthAt(frames, 250), "round");
  assert.equal(mouthAt(frames, 999), "closed");
  assert.equal(mouthAt([], 10), "closed");
});
