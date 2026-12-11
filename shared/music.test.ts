import { test } from "node:test";
import assert from "node:assert/strict";
import { autoTrack, resolveTrack } from "./music";
import type { GameView } from "./types";

function game(patch: Partial<GameView> = {}): GameView {
  return {
    id: "g",
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    trixieColor: "white",
    white: { name: "Trixie_Tal" },
    black: { name: "Opp" },
    turn: "white",
    moves: [],
    status: "started",
    clockAt: 0,
    ...patch,
  };
}

test("no game, or a finished one, plays the lobby music", () => {
  assert.equal(autoTrack(null, "playing"), "lobby");
  assert.equal(autoTrack(game({ status: "mate", winner: "white", evalCp: 900 }), "winning"), "lobby");
  assert.equal(autoTrack(game({ status: "aborted" }), "playing"), "lobby");
});

test("a live game plays the playing music until she's clearly ahead", () => {
  assert.equal(autoTrack(game({ status: "created" }), "lobby"), "playing");
  assert.equal(autoTrack(game({ evalCp: 40 }), "lobby"), "playing");
  assert.equal(autoTrack(game({ evalCp: -500 }), "playing"), "playing");
  assert.equal(autoTrack(game({ evalCp: 400 }), "playing"), "winning");
});

test("evaluation is read from her side when she plays Black", () => {
  assert.equal(autoTrack(game({ trixieColor: "black", evalCp: -400 }), "playing"), "winning");
  assert.equal(autoTrack(game({ trixieColor: "black", evalCp: 400 }), "playing"), "playing");
});

test("winning music doesn't flicker on small swings", () => {
  // +2.2 pawns: not enough to start the winning music, enough to keep it.
  assert.equal(autoTrack(game({ evalCp: 220 }), "playing"), "playing");
  assert.equal(autoTrack(game({ evalCp: 220 }), "winning"), "winning");
  assert.equal(autoTrack(game({ evalCp: 100 }), "winning"), "playing");
});

test("a forced mate counts for whoever delivers it", () => {
  assert.equal(autoTrack(game({ mate: 3 }), "playing"), "winning");
  assert.equal(autoTrack(game({ mate: -3 }), "winning"), "playing");
  assert.equal(autoTrack(game({ trixieColor: "black", mate: -2 }), "playing"), "winning");
});

test("falls back to the last evaluation in the history", () => {
  assert.equal(autoTrack(game({ evalHistory: [{ ply: 0, cp: 20 }, { ply: 2, cp: 500 }] }), "playing"), "winning");
});

test("a picked track holds no matter what the game does", () => {
  assert.equal(resolveTrack({ pick: "intro", now: "lobby" }, game({ evalCp: 900 })), "intro");
  assert.equal(resolveTrack({ pick: "auto", now: "intro" }, null), "lobby");
});
