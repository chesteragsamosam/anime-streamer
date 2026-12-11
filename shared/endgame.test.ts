import { test } from "node:test";
import assert from "node:assert/strict";
import { advancedPawns, armies, describeArmy, endingOf, isEndgame, rooksOnSeventh } from "./endgame";
import { describePieces } from "../server/brain/context";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const kind = (fen: string) => endingOf(fen)?.kind ?? null;

test("counts each side's pieces and the color of each bishop's square", () => {
  const a = armies(START)!;
  assert.deepEqual(a.w, { q: 1, r: 2, b: 2, n: 2, p: 8, bishops: ["dark", "light"], rookRanks: [1, 1] }, "c1 is dark, f1 is light");
  assert.deepEqual(a.b.rookRanks, [8, 8]);
  assert.deepEqual(a.b.bishops, ["light", "dark"], "c8 is light, f8 is dark");
  assert.equal(armies("nonsense"), null);
});

test("rooks on the 7th rank, counted from each side", () => {
  // White rooks on b7 and g7 (pigs on the seventh); a black rook on d2.
  const a = armies("6k1/1R4R1/8/8/8/8/3r1PPP/6K1 w - - 0 40")!;
  assert.equal(rooksOnSeventh(a.w, "w"), 2);
  assert.equal(rooksOnSeventh(a.b, "b"), 1, "Black's 7th is rank 2");
  assert.equal(rooksOnSeventh(armies(START)!.w, "w"), 0);
  const facts = describePieces({ fen: "6k1/1R4R1/8/8/8/8/3r1PPP/6K1 w - - 0 40", trixieColor: "white" });
  assert.ok(facts.some((l) => /Both her rooks are on the 7th rank.*pigs on the seventh/.test(l)));
  assert.ok(facts.some((l) => /^Their rook is on her 2nd rank/.test(l)));
  const asBlack = describePieces({ fen: "6k1/1R4R1/8/8/8/8/3r1PPP/6K1 w - - 0 40", trixieColor: "black" });
  assert.ok(asBlack.some((l) => /^Her rook is on the 7th rank \(their 2nd rank\)/.test(l)));
  assert.ok(asBlack.some((l) => /^Both their rooks are on her 2nd rank/.test(l)));
});

test("pawns near promotion: 6th and 7th ranks from each side, passed or not", () => {
  // White: e7 (passed), b6 (blocked by Black's a7). Black: h2 (passed: White's g-pawn is behind it), c4 (only its 5th).
  const fen = "6k1/p3P3/1P6/8/2p5/8/6Pp/6K1 w - - 0 50";
  const near = advancedPawns(fen)!;
  assert.deepEqual(near.w, [
    { square: "e7", rank: 7, passed: true },
    { square: "b6", rank: 6, passed: false },
  ]);
  assert.deepEqual(near.b, [{ square: "h2", rank: 7, passed: true }]);
  assert.deepEqual(advancedPawns(START), { w: [], b: [] });
  const facts = describePieces({ fen, trixieColor: "black" });
  assert.ok(facts.includes("Her pawns close to promotion: h2 (its 7th rank, one step from queening, a passed pawn: no pawn can stop it). She can dream of a new queen."));
  assert.ok(facts.some((l) => /^Their pawns close to promotion: e7 \(its 7th rank.*passed.*; b6 \(its 6th rank, two steps from queening\)\. A danger/.test(l)));
});

test("the opening and middlegame aren't endgames", () => {
  assert.equal(endingOf(START), null);
  const a = armies("r1bq1rk1/pp3ppp/2n2n2/8/8/2N2N2/PP3PPP/R1BQ1RK1 w - - 0 10")!;
  assert.equal(isEndgame(a.w, a.b), false);
});

test("names the endings players know", () => {
  assert.equal(kind("8/5k2/8/4p3/4P3/4K3/8/8 w - - 0 50"), "pawn", "kings and pawns only");
  assert.equal(kind("8/8/4k3/8/8/4K3/8/8 w - - 0 80"), "bare_kings");
  assert.equal(kind("8/8/4k3/8/8/4K1N1/8/8 w - - 0 80"), "insufficient", "a lone knight can't mate");
  assert.equal(kind("3r4/5pk1/6p1/8/8/6P1/5PK1/3R4 w - - 0 40"), "rook", "rooks and pawns");
  assert.equal(kind("6k1/5ppp/8/3q4/3Q4/8/5PPP/6K1 w - - 0 40"), "queen");
  assert.equal(kind("6k1/5ppp/4n3/8/8/4N3/5PPP/6K1 w - - 0 40"), "knight");
  // White bishop on d3 (light), black bishop on d6 (dark).
  assert.equal(kind("6k1/5ppp/3b4/8/8/3B4/5PPP/6K1 w - - 0 40"), "opposite_bishops");
  // White bishop on d3 (light), black bishop on c6 (light).
  assert.equal(kind("6k1/5ppp/2b5/8/8/3B4/5PPP/6K1 w - - 0 40"), "same_bishops");
  assert.equal(kind("6k1/5ppp/2n5/8/8/3B4/5PPP/6K1 w - - 0 40"), "bishop_vs_knight");
  assert.equal(kind("3r2k1/5ppp/3b4/8/8/3B4/5PPP/3R2K1 w - - 0 40"), "opposite_bishops_with_rooks");
  assert.equal(kind("6k1/5ppp/2n5/8/8/8/5PPP/3R2K1 w - - 0 40"), "rook_vs_minor");
  assert.equal(kind("6k1/8/8/8/8/8/8/3QK3 w - - 0 60"), "basic_mate", "queen against a bare king");
  assert.equal(kind("7k/8/8/8/8/8/8/2B1KN2 w - - 0 60"), "basic_mate", "bishop and knight");
  assert.equal(kind("7k/8/8/8/8/8/8/4KNN1 w - - 0 60"), "insufficient", "two knights can't force mate");
  assert.equal(kind("8/8/8/8/1k6/8/1p6/4K2R w - - 0 60"), "piece_vs_pawns");
  assert.equal(kind("6k1/5ppp/8/8/8/8/5PPP/3QR1K1 w - - 0 40"), "piece_vs_pawns", "white has pieces, black only pawns");
});

test("each ending has a name and a player's note", () => {
  const e = endingOf("6k1/5ppp/3b4/8/8/3B4/5PPP/6K1 w - - 0 40")!;
  assert.match(e.label, /opposite-colored bishop/);
  assert.match(e.note, /drawish/);
});

test("pieces in words, bishops by their color", () => {
  assert.equal(describeArmy(armies(START)!.w), "king, a queen, 2 rooks, a light-squared bishop, a dark-squared bishop, 2 knights, 8 pawns");
  assert.equal(describeArmy(armies("8/8/4k3/8/8/4K3/8/8 w - - 0 80")!.w), "just the king");
  assert.equal(describeArmy(armies("8/8/4k3/8/8/4K3/4P3/8 w - - 0 80")!.w), "king, 1 pawn");
});

test("her game facts: what's left from her side, and the ending when there is one", () => {
  const rook = describePieces({ fen: "3r4/5pk1/6p1/8/8/6P1/4PPK1/3R4 w - - 0 40", trixieColor: "black" });
  assert.equal(rook[0], "Pieces left: she has king, a rook, 2 pawns; they have king, a rook, 3 pawns.");
  assert.match(rook[1], /^ENDGAME: a rook endgame \(rooks and pawns\)\. Pawns: 2 for her, 3 for them\. /);
  assert.equal(describePieces({ fen: START, trixieColor: "white" }).length, 1, "no ENDGAME line in the opening");
});
