import assert from "node:assert/strict";
import { test } from "node:test";
import { motionPose } from "./trixie-motion";

const idle = { emotion: "neutral", onMove: false, speech: null, elapsed: null } as const;

test("gaze follows Trixie's turn and chat replies override the board", () => {
  assert.equal(motionPose(idle), "rest");
  assert.equal(motionPose({ ...idle, onMove: true }), "board");
  assert.equal(motionPose({ ...idle, onMove: true, emotion: "smug" }), "tactic");
  assert.equal(motionPose({ ...idle, onMove: true, speech: { replyTo: { id: "1", text: "Hi", displayName: "Leo" } } }), "rest");
});

test("an actual review line raises her hand once and lowers it on the speech clock", () => {
  const review = { ...idle, reviewKey: "review-a", speech: { boardKey: "review-a" } };
  assert.equal(motionPose(review), "rest");
  assert.equal(motionPose({ ...review, elapsed: 159 }), "rest");
  assert.equal(motionPose({ ...review, elapsed: 160 }), "explain");
  assert.equal(motionPose({ ...review, elapsed: 1419 }), "explain");
  assert.equal(motionPose({ ...review, elapsed: 1420 }), "rest");
  assert.equal(motionPose({ ...review, elapsed: 500, reviewKey: "stale" }), "rest");
  assert.equal(motionPose({ ...review, elapsed: 500, speech: { boardKey: "review-a", output: "text" } }), "rest");
});
