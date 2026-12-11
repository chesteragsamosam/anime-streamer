import { test } from "node:test";
import assert from "node:assert/strict";
import { batteries, kingCover, pawnStructure, positionalReason, positionalWords, rooksOnOpenFiles, undeveloped } from "./positional";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

test("pawn structure: doubled, isolated, passed", () => {
  const s = pawnStructure("4k3/1p6/8/3P4/8/4P3/P3P3/4K3 w - - 0 1", "white");
  assert.deepEqual(s.doubled, ["e"]);
  // The d5 pawn stands next to the e-pawns, so only a2 has no neighbour.
  assert.deepEqual(s.isolated, ["a2"]);
  // b7 stops a2 (next file); nothing stops d5, e3 or e2.
  assert.deepEqual(s.passed.sort(), ["d5", "e2", "e3"]);
  assert.deepEqual(pawnStructure(START, "white"), { doubled: [], isolated: [], passed: [] });
});

test("king cover: pawns in front of the king, and open files beside it", () => {
  assert.deepEqual(kingCover("6k1/8/8/8/8/8/5PPP/6K1 w - - 0 1", "white"), { king: "g1", shield: 3, open: [] });
  assert.deepEqual(kingCover("6k1/8/8/8/6P1/8/5P1P/6K1 w - - 0 1", "white"), { king: "g1", shield: 2, open: [] });
  assert.deepEqual(kingCover("6k1/8/8/8/8/8/5P1P/6K1 w - - 0 1", "white"), { king: "g1", shield: 2, open: ["g"] });
  assert.deepEqual(kingCover("6k1/5ppp/8/8/8/8/8/6K1 b - - 0 1", "black").shield, 3);
});

test("batteries: rooks or queen and rook on a file, queen and bishop aimed at the king", () => {
  assert.deepEqual(batteries("4k3/8/8/8/8/8/3R4/3RK3 w - - 0 1", "white"), [{ pieces: "two rooks", file: "d" }]);
  assert.deepEqual(batteries("4k3/8/8/8/8/3Q4/8/3RK3 w - - 0 1", "white"), [{ pieces: "queen and rook", file: "d" }]);
  assert.deepEqual(batteries("4k3/8/8/8/8/3N4/8/3RK3 w - - 0 1", "white"), [], "a knight is no battery");
  assert.deepEqual(batteries("4k3/8/8/8/3P4/8/3R4/3RK3 w - - 0 1", "white"), [], "a pawn of her own blocks the file");
  assert.deepEqual(batteries("6k1/8/8/8/8/3Q4/2B5/4K3 w - - 0 1", "white"), [{ pieces: "queen and bishop" }]);
  assert.deepEqual(batteries("k7/8/8/8/8/3Q4/2B5/4K3 w - - 0 1", "white"), [], "not aimed at the king");
});

test("open files and development", () => {
  assert.deepEqual(rooksOnOpenFiles("4k3/p7/8/8/8/8/P7/3RK2R w - - 0 1", "white"), ["d", "h"]);
  assert.equal(undeveloped(START, "white"), 4);
  assert.equal(undeveloped("rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1", "white"), 3);
});

test("a weakened king, when the line goes for it", () => {
  const fen = "2bq2k1/5ppp/8/8/8/8/P4PPP/5RK1 w - - 0 1";
  const reason = positionalReason(fen, "g2g4", ["a2a3", "d8d7", "a3a4", "d7d6"], ["d8h4", "a2a3", "h4h3"]);
  assert.deepEqual(reason, { kind: "king" });
  assert.equal(positionalWords(reason!, "my", "them"), "it weakened my king");
  // Pushing a pawn away from her own castled king is a weakness even before the attack comes.
  assert.deepEqual(positionalReason(fen, "g2g4", ["a2a3", "d8d7", "a3a4", "d7d6"], ["d8d7", "a2a3", "d7d6"]), { kind: "king" });
  // A king still in the centre, a pawn move far from it, and a line that leaves it alone: no reason claimed.
  const centre = "3qk3/5ppp/8/8/8/8/P4PPP/4K3 w - - 0 1";
  assert.equal(positionalReason(centre, "a2a4", ["h2h3", "d8d7", "h3h4", "d7d6"], ["d8d7", "a4a5", "d7d6"]), null);
});

test("doubled pawns, and nothing when the better move is the one played", () => {
  const fen = "4k3/8/8/8/8/4n3/3PP3/4K3 w - - 0 1";
  assert.deepEqual(positionalReason(fen, "d2e3", ["e1f2"], []), { kind: "doubled", file: "e" });
  assert.equal(positionalReason(fen, "e1f2", ["e1f2"], []), null);
  assert.equal(positionalReason(fen, "d2e3", [], []), null);
});

test("a passed pawn given away", () => {
  // 1.b4?? axb4 leaves Black a passed pawn on b4; 1.b3 keeps the a-pawn in check.
  const fen = "4k3/8/8/p7/8/8/1P6/4K3 w - - 0 1";
  assert.deepEqual(positionalReason(fen, "b2b4", ["b2b3", "e8d7"], ["a5b4"]), { kind: "passed", square: "b4" });
  assert.equal(positionalWords({ kind: "passed", square: "b4" }, "my", "them"), "it gave them a passed pawn on b4");
});

test("reasons in words, for her, her opponent, and chat", () => {
  assert.equal(positionalWords({ kind: "king", file: "g" }, "my", "them"), "it weakened my king, opening the g-file");
  assert.equal(positionalWords({ kind: "isolated", square: "d4" }, "their", "me"), "it left their pawn on d4 isolated");
  assert.equal(positionalWords({ kind: "battery", pieces: "two rooks", file: "e" }, "White's", "Black"), "it let Black line up two rooks on the e-file");
  assert.equal(positionalWords({ kind: "battery", pieces: "queen and bishop" }, "my", "them"), "it let them aim queen and bishop at my king");
  assert.equal(positionalWords({ kind: "open_file", file: "d" }, "my", "them"), "it handed them the open d-file");
  assert.equal(positionalWords({ kind: "bishop_pair" }, "my", "them"), "it gave up my bishop pair");
  assert.equal(positionalWords({ kind: "development" }, "my", "them"), "it lost time while my pieces were still at home");
});
