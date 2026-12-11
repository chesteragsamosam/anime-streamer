import { test } from "node:test";
import assert from "node:assert/strict";
import { imbalance, imbalanceAbout, imbalanceSpoken, isMixed, material, piecesList, winChance } from "./material";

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

// Only the pieces matter here, not whether the positions are legal.
const QUEEN_FOR_ROOK = "4k3/8/8/8/8/8/8/Q3K2r w - - 0 1";
const ROOK_FOR_BISHOP = "4k3/8/8/8/8/8/8/R3K2b w - - 0 1";
const KNIGHT_FOR_PAWNS = "4k3/pp6/8/8/8/8/8/N3K3 w - - 0 1";

test("the imbalance: what each side has that the other hasn't", () => {
  assert.deepEqual(imbalance(QUEEN_FOR_ROOK, "white"), { mine: ["q"], theirs: ["r"], diff: 4 });
  assert.deepEqual(imbalance(QUEEN_FOR_ROOK, "black"), { mine: ["r"], theirs: ["q"], diff: -4 });
  // A bishop against a knight is even: nothing to say.
  assert.deepEqual(imbalance("4k1n1/8/8/8/8/8/8/2B1K3 w - - 0 1", "white"), { mine: [], theirs: [], diff: 0 });
  assert.equal(isMixed(imbalance(KNIGHT_FOR_PAWNS, "white")), true);
  assert.equal(isMixed(imbalance("4k3/8/8/8/8/8/8/N3K3 w - - 0 1", "white")), false, "just a piece up");
  assert.equal(isMixed(imbalance("4k3/p7/8/8/8/8/1P6/4K3 w - - 0 1", "white")), false, "a pawn each: no piece involved");
});

test("in her words, from her side", () => {
  assert.equal(imbalanceSpoken(imbalance(QUEEN_FOR_ROOK, "white")), "I have a queen for a rook");
  assert.equal(imbalanceSpoken(imbalance(ROOK_FOR_BISHOP, "white")), "I'm up the exchange: a rook for a bishop");
  assert.equal(imbalanceSpoken(imbalance(ROOK_FOR_BISHOP, "black")), "I'm down the exchange: my rook for their bishop");
  assert.equal(imbalanceSpoken(imbalance(QUEEN_FOR_ROOK, "black")), "I'm down material: my queen for their rook");
  assert.equal(imbalanceSpoken(imbalance(KNIGHT_FOR_PAWNS, "white")), "I have a knight for two pawns");
  assert.equal(imbalanceSpoken(imbalance("4k3/8/8/8/8/8/8/N3K3 w - - 0 1", "white")), "I'm up a knight");
  assert.equal(imbalanceSpoken(imbalance("4k3/8/8/8/8/8/8/N3K3 w - - 0 1", "black")), "I'm down a knight");
  assert.equal(imbalanceSpoken(imbalance("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "white")), null);
  // Three minor pieces for a queen: the same points.
  assert.equal(imbalanceSpoken(imbalance("3qk3/8/8/8/8/8/8/1NBBK3 w - - 0 1", "white")), "material is even, but I have two bishops and a knight for a queen");
});

test("about a side, for chat and the review", () => {
  assert.equal(imbalanceAbout(imbalance(QUEEN_FOR_ROOK, "white"), "White", "Black"), "White has a queen for a rook");
  assert.equal(imbalanceAbout(imbalance(QUEEN_FOR_ROOK, "black"), "Black", "White"), "White has a queen for a rook", "told from the side ahead");
  assert.equal(imbalanceAbout(imbalance("4k3/8/8/8/8/8/8/N3K3 w - - 0 1", "black"), "Black", "White"), "White is up a knight");
  assert.equal(imbalanceAbout(imbalance("4k3/8/8/8/8/8/8/4K3 w - - 0 1", "white"), "White", "Black"), "material is level");
});

test("lists of pieces, most valuable first", () => {
  assert.equal(piecesList(["p", "r", "n", "p"]), "a rook, a knight and two pawns");
  assert.equal(piecesList(["r", "p", "p"], true), "rook and two pawns");
  assert.equal(piecesList([]), "");
});
