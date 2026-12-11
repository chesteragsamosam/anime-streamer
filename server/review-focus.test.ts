import { test } from "node:test";
import assert from "node:assert/strict";
import type { SpeechSource } from "../shared/types";
import { mayPlay } from "./review-focus";

const SOURCES: SpeechSource[] = ["admin", "brain", "alert", "chat", "game", "idle"];
const review = (source: SpeechSource) => ({ source, boardKey: "review_abc123_2" });

test("no review: every line may play", () => {
  for (const source of SOURCES) assert.ok(mayPlay({ source }, "none"), source);
});

test("review on the board: only her review's lines (and yours) until it's done", () => {
  assert.ok(mayPlay(review("game"), "onBoard"));
  assert.ok(mayPlay(review("brain"), "onBoard"), "a review line Gemini reworded");
  assert.ok(mayPlay({ source: "admin" }, "onBoard"), "your own lines always go");
  for (const source of ["brain", "alert", "chat", "game", "idle"] as const) {
    assert.ok(!mayPlay({ source }, "onBoard"), `${source} waits for the review`);
  }
  // A board step of something else (not the review) isn't a review line.
  assert.ok(!mayPlay({ source: "game", boardKey: "banter_x" }, "onBoard"));
});

test("review coming: her game-end words go, chat, alerts and small talk wait", () => {
  assert.ok(mayPlay({ source: "game" }, "coming"), "her line about how it ended");
  assert.ok(mayPlay({ source: "brain" }, "coming"), "the same, written by Gemini");
  assert.ok(mayPlay(review("game"), "coming"), "the review's first line");
  assert.ok(mayPlay({ source: "admin" }, "coming"));
  for (const source of ["alert", "chat", "idle"] as const) assert.ok(!mayPlay({ source }, "coming"), source);
});
