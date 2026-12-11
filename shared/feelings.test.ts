import { test } from "node:test";
import assert from "node:assert/strict";
import { FEELING_EMOTION, readFeeling } from "./feelings";
import type { EvalSample, GameView } from "./types";

function game(patch: Partial<GameView> = {}): GameView {
  return {
    id: "g",
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    trixieColor: "white",
    white: { name: "Trixie_Tal", clockMs: 180_000 },
    black: { name: "Opp", clockMs: 180_000 },
    turn: "black",
    moves: ["e4", "e5", "Nf3", "Nc6"],
    status: "started",
    clockAt: 0,
    ...patch,
  };
}
const evals = (...cps: number[]): EvalSample[] => cps.map((cp, i) => ({ ply: i * 2, cp }));
const face = (g: GameView | null, now = 0) => FEELING_EMOTION[readFeeling(g, now).key];

test("before and after a game", () => {
  assert.equal(face(null), "neutral");
  assert.equal(face(game()), "happy"); // a new game, nothing evaluated yet: excited
  assert.equal(face(game({ status: "mate", winner: "white" })), "happy");
  assert.equal(face(game({ status: "resign", winner: "black" })), "sad");
  assert.equal(face(game({ status: "draw" })), "neutral");
  assert.equal(face(game({ status: "aborted" })), "thinking");
});

test("her face follows her chances", () => {
  assert.equal(face(game({ evalHistory: evals(700) })), "smug");
  assert.equal(face(game({ evalHistory: evals(0) })), "thinking");
  assert.equal(face(game({ evalHistory: evals(-300) })), "scared");
  assert.equal(face(game({ evalHistory: evals(-900) })), "scared");
});

test("chances are read from her side when she plays black", () => {
  assert.equal(face(game({ trixieColor: "black", evalHistory: evals(-700) })), "smug");
  assert.equal(face(game({ trixieColor: "black", evalHistory: evals(700) })), "scared");
});

test("a big swing from one move to the next is news", () => {
  assert.equal(readFeeling(game({ evalHistory: evals(0, -400) }), 0).key, "badNews");
  assert.equal(face(game({ evalHistory: evals(0, -400) })), "shocked");
  assert.equal(face(game({ evalHistory: evals(-400, 0) })), "happy");
  assert.equal(face(game({ evalHistory: evals(0, 30) })), "thinking");
});

test("her clock running low makes her scared, counting the time since the last update", () => {
  const g = game({ evalHistory: evals(300), turn: "white", white: { name: "T", clockMs: 20_000 } });
  assert.equal(readFeeling(g, 0).key, "happy");
  assert.equal(readFeeling(g, 6_000).key, "rushing"); // 14 s left now
  assert.equal(face(g, 6_000), "scared");
  // Her clock doesn't run on the opponent's turn, or before the first moves.
  assert.equal(readFeeling({ ...g, turn: "black" }, 6_000).key, "happy");
  assert.equal(readFeeling({ ...g, white: { name: "T", clockMs: 10_000 }, clockRunning: false }, 0).key, "happy");
});
