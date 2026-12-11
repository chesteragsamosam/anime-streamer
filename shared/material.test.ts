import { test } from "node:test";
import assert from "node:assert/strict";
import { material, winChance } from "./material";

test("start position: nothing captured, level", () => {
  const m = material("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  assert.deepEqual(m.white, { captured: [], advantage: 0 });
  assert.deepEqual(m.black, { captured: [], advantage: 0 });
});

test("captures are listed most valuable first; advantage goes to the side ahead", () => {
  // White has taken Black's queen and a pawn; Black has taken a white knight.
  const m = material("rnb1kbnr/ppp1pppp/8/8/8/8/PPPPPPPP/R1BQKBNR w KQkq - 0 5");
  assert.deepEqual(m.white.captured, ["q", "p"]);
  assert.deepEqual(m.black.captured, ["n"]);
  assert.equal(m.white.advantage, 7);
  assert.equal(m.black.advantage, 0);
});

test("a promoted queen isn't a capture but counts as material", () => {
  // White promoted a pawn (two queens, seven pawns) and is missing a rook.
  const m = material("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBNQ w - - 0 30");
  assert.deepEqual(m.black.captured, ["r", "p"]);
  assert.deepEqual(m.white.captured, []);
  assert.equal(m.white.advantage, 3);
});

test("no FEN means no game", () => {
  assert.deepEqual(material(undefined).white, { captured: [], advantage: 0 });
});

test("win chance is from Trixie's side", () => {
  assert.equal(winChance(0, "white"), 0.5);
  assert.ok(winChance(300, "white") > 0.7);
  assert.ok(winChance(300, "black") < 0.3);
  assert.ok(winChance(10_000, "white") > 0.97, "mates are capped, not infinite");
});
