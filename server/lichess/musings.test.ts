import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView, MusingMode } from "../../shared/types";
import { MUSING_TIMING, Musings, isMusing, musingSituation, pieceMaterial } from "./musings";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// One rook each and some pawns: 10 points of pieces, an endgame.
const ENDGAME = "4k3/pp3r2/8/8/8/8/PP3R2/4K3 w - - 0 40";

function game(over: Partial<GameView> = {}): GameView {
  return {
    id: "g1",
    fen: START,
    trixieColor: "white",
    white: { name: "Trixie", clockMs: 300_000 },
    black: { name: "Them", clockMs: 300_000 },
    turn: "black",
    moves: Array(20).fill("e4"),
    status: "started",
    clockAt: 0,
    evalHistory: [{ ply: 19, cp: 0 }],
    ...over,
  };
}

test("the situation picks the musing: opening, endgame, winning, losing, tense", () => {
  assert.equal(pieceMaterial(START), 62);
  assert.equal(pieceMaterial(ENDGAME), 10);
  assert.equal(musingSituation(game({ moves: ["e4", "e5"] }), 0), "muse_opening");
  assert.equal(musingSituation(game({ fen: ENDGAME }), 0), "muse_endgame");
  assert.equal(musingSituation(game({ evalHistory: [{ ply: 19, cp: 400 }] }), 0), "muse_winning");
  assert.equal(musingSituation(game({ evalHistory: [{ ply: 19, cp: -400 }] }), 0), "muse_losing");
  // Scores are from White's side: +400 is losing when she plays Black.
  assert.equal(musingSituation(game({ trixieColor: "black", evalHistory: [{ ply: 19, cp: 400 }] }), 0), "muse_losing");
  assert.equal(musingSituation(game(), 0), "muse_tense");
  // Not when the game is over. (A low clock switches her to move comments: shared/game-talk.ts.)
  assert.equal(musingSituation(game({ status: "mate" }), 0), null);
});

function setup(mode: MusingMode = "often") {
  let now = 0;
  let quiet = true;
  const said: string[] = [];
  const m = new Musings({ mode: () => mode, quiet: () => quiet, say: (l) => said.push(l.id), now: () => now, random: () => 0 });
  return {
    m,
    said,
    at: (ms: number) => (now = ms),
    talking: (on: boolean) => (quiet = !on),
  };
}

test("she thinks out loud only after a quiet stretch, and not too often", () => {
  const { quietMs, gapMs } = MUSING_TIMING.often;
  const t = setup("often");
  assert.equal(t.m.tick(game()), null, "the first tick starts the quiet clock");
  t.at(quietMs - 1);
  assert.equal(t.m.tick(game()), null);
  t.at(quietMs);
  const first = t.m.tick(game());
  assert.ok(first && isMusing(first.id) && first.trigger === "muse_tense");
  assert.ok(first.script?.startsWith("["), "tagged all the way through");

  // Talking resets the quiet clock; and the gap holds even after a long silence.
  t.at(quietMs + 1_000);
  t.talking(true);
  t.m.tick(game());
  t.talking(false);
  t.at(quietMs + gapMs - 1);
  assert.equal(t.m.tick(game()), null);
  t.at(quietMs * 2 + gapMs);
  const second = t.m.tick(game());
  assert.ok(second);
  assert.notEqual(second.id, first.id, "a different one while others are left");
  assert.equal(t.said.length, 2);
});

test("off, no game, or a game that isn't on: silence", () => {
  const off = setup("off");
  off.at(10 * 60_000);
  assert.equal(off.m.tick(game()), null);
  const t = setup("sometimes");
  t.m.tick(null);
  t.at(10 * 60_000);
  assert.equal(t.m.tick(null), null);
  assert.equal(t.m.tick(game({ status: "resign" })), null);
});
