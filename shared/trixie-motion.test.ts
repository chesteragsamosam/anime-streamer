import assert from "node:assert/strict";
import { test } from "node:test";
import { motionMouthFor, motionPose } from "./trixie-motion";

const idle = { emotion: "neutral", onMove: false, speech: null, elapsed: null } as const;

test("gaze follows Trixie's turn and chat replies override the board", () => {
  assert.equal(motionPose(idle), "rest");
  assert.equal(motionPose({ ...idle, onMove: true }), "board");
  assert.equal(motionPose({ ...idle, onMove: true, emotion: "smug" }), "tactic");
  assert.equal(motionPose({ ...idle, onMove: true, speech: {} }), "rest");
  assert.equal(motionPose({ ...idle, onMove: true, speech: { output: "text" } }), "board");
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


test("motion mouth draws a teeth pose for F/V and a flat mouth for written ee", () => {
  assert.equal(motionMouthFor(Array.from("Five"), 0), "teeth");
  assert.equal(motionMouthFor(Array.from("Five"), 2), "teeth");
  assert.equal(motionMouthFor(Array.from("see"), 1), "spread");
  assert.equal(motionMouthFor(Array.from("see"), 2), "spread");
  assert.equal(motionMouthFor(Array.from("give"), 3), "small");
  assert.equal(motionMouthFor(["a"], 0), "wide");
  assert.equal(motionMouthFor(["o"], 0), "round");
  assert.equal(motionMouthFor(["m"], 0), "closed");
});
