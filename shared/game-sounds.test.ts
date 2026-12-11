import { test } from "node:test";
import assert from "node:assert/strict";
import { gameSounds, lowTime, moveSound } from "./game-sounds";
import type { GameView } from "./types";

const game = (over: Partial<GameView> = {}): GameView =>
  ({
    id: "g1",
    fen: "",
    trixieColor: "white",
    white: { name: "Trixie_Tal", clockMs: 60_000 },
    black: { name: "Opp", clockMs: 60_000 },
    turn: "white",
    moves: [],
    status: "started",
    clockAt: 0,
    ...over,
  }) as GameView;

test("each move sounds like what it did", () => {
  assert.equal(moveSound("e4"), "move");
  assert.equal(moveSound("Nxe5"), "capture");
  assert.equal(moveSound("O-O"), "castle");
  assert.equal(moveSound("O-O-O+"), "check");
  assert.equal(moveSound("e8=Q"), "promote");
  assert.equal(moveSound("exd8=Q+"), "check");
  assert.equal(moveSound("Qxf7#"), "check");
});

test("a new game chimes, a move knocks once even after a jump, and nothing plays on first sight", () => {
  assert.deepEqual(gameSounds(null, game()), ["start"]);
  assert.deepEqual(gameSounds(game({ id: "old", status: "mate" }), game()), ["start"]);
  assert.deepEqual(gameSounds(null, game({ moves: ["e4", "e5"] })), [], "joined mid-game: quiet");
  assert.deepEqual(gameSounds(game({ moves: ["e4"] }), game({ moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6"] })), ["capture"]);
  assert.deepEqual(gameSounds(game({ moves: ["e4"] }), game({ moves: ["e4"] })), [], "a clock update isn't a move");
  assert.deepEqual(gameSounds(game(), null), []);
});

test("the result from her side, after the last move's sound; an aborted game is quiet", () => {
  const before = game({ moves: ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6"] });
  assert.deepEqual(gameSounds(before, game({ moves: [...before.moves, "Qxf7#"], status: "mate", winner: "white" })), ["check", "win"]);
  assert.deepEqual(gameSounds(before, game({ moves: before.moves, status: "resign", winner: "black" })), ["loss"]);
  assert.deepEqual(gameSounds(before, game({ moves: before.moves, status: "draw" })), ["draw"]);
  assert.deepEqual(gameSounds(game(), game({ status: "aborted" })), []);
  assert.deepEqual(gameSounds(game({ status: "mate", winner: "white" }), game({ status: "mate", winner: "white" })), [], "already over: no second fanfare");
});

test("low time: once, when her clock drops under 10 seconds", () => {
  const at = (ms: number, over: Partial<GameView> = {}) => game({ white: { name: "Trixie_Tal", clockMs: ms }, ...over });
  assert.equal(lowTime(at(12_000), at(9_000)), true);
  assert.equal(lowTime(at(9_000), at(8_000)), false, "already low");
  assert.equal(lowTime(game({ black: { name: "Opp", clockMs: 12_000 } }), game({ black: { name: "Opp", clockMs: 9_000 } })), false, "their clock isn't hers");
  assert.equal(lowTime(at(12_000), at(9_000, { status: "mate" })), false, "game over");
});
