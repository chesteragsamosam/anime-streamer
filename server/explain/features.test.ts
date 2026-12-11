import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { cancelTrades, lossFacts, materialWords, missedGain, moveWords, numbered, piecesWords, settledAt, walk } from "./features";

/** The position after these SAN moves from the start. */
function after(sans: string): string {
  const c = new Chess();
  for (const m of sans.split(/\s+/).filter(Boolean)) c.move(m);
  return c.fen();
}

/** A SAN line as UCI, played from `fen`. */
function uci(fen: string, sans: string): string[] {
  const c = new Chess(fen);
  return sans
    .split(/\s+/)
    .filter(Boolean)
    .map((m) => {
      const x = c.move(m);
      return `${x.from}${x.to}${x.promotion ?? ""}`;
    });
}

// An Italian game where White puts a bishop en prise on a6.
const ITALIAN = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O";

test("a piece left hanging: the capture right after it is the loss", () => {
  const f = lossFacts(after(ITALIAN), "c4a6", uci(after(`${ITALIAN} Ba6`), "bxa6 Bg5 Bb6 Nbd2 h6 Bh4 Nb8 Nc4 Re8 a4"));
  assert.ok(f);
  assert.equal(f.loser, "white");
  assert.equal(f.net, 3);
  assert.deepEqual(f.lost, ["b"]);
  assert.deepEqual(f.won, []);
  assert.deepEqual(f.victim, { piece: "b", square: "a6", at: 1, uci: "b7a6", san: "bxa6", by: "p", undefended: true });
  assert.deepEqual(f.line, ["b7a6"]);
  assert.equal(f.tactic, undefined);
});

test("pawns won later in Stockfish's line don't hide the piece that fell first", () => {
  // Real Stockfish lines after 7.Ba6 that used to give no facts: they win pawns on moves 7 and 9.
  for (const line of [
    "bxa6 Bg5 Rb8 d4 Bb6 Nbd2 exd4 e5 dxe5 Ne4 Bf5 Bxf6 gxf6",
    "bxa6 Bg5 Bb6 Nbd2 h6 Bh4 Rb8 d4 exd4 cxd4 Nxd4 e5 dxe5 Ne4 Nf5 Nxf6+ gxf6 Qc1",
  ]) {
    const f = lossFacts(after(ITALIAN), "c4a6", uci(after(`${ITALIAN} Ba6`), line));
    assert.ok(f, line);
    assert.equal(f.net, 3, line);
    assert.deepEqual(f.lost, ["b"], line);
    assert.equal(f.victim.square, "a6", line);
    assert.equal(f.victim.at, 1, line);
  }
});

test("what's won back counts: a knight for two pawns", () => {
  // 3.Nxe5? dxe5 4.Qh5 Nf6 5.Qxe5+: White got two pawns for the knight.
  const f = lossFacts(after("e4 e5 Nf3 d6"), "f3e5", uci(after("e4 e5 Nf3 d6 Nxe5"), "dxe5 Qh5 Nf6 Qxe5+ Be7"));
  assert.ok(f);
  assert.equal(f.net, 1);
  assert.deepEqual(f.lost, ["n"]);
  assert.deepEqual(f.won, ["p", "p"]);
  assert.equal(piecesWords(f.lost, f.won), "a knight for two pawns");
  assert.equal(f.victim.at, 1);
});

test("a tactic: the queen falls three moves later, after a discovered check", () => {
  // Petrov trap: 3.Nxe5 Nxe4? 4.Qe2 Nf6?? 5.Nc6+ wins the queen on d8.
  const before = after("e4 e5 Nf3 Nf6 Nxe5 Nxe4 Qe2");
  const f = lossFacts(before, "e4f6", uci(after("e4 e5 Nf3 Nf6 Nxe5 Nxe4 Qe2 Nf6"), "Nc6+ Be7 Nxd8 Kxd8 d4"));
  assert.ok(f);
  assert.equal(f.loser, "black");
  assert.equal(f.net, 6);
  assert.deepEqual(f.lost, ["q"]);
  assert.deepEqual(f.won, ["n"]);
  assert.equal(f.victim.piece, "q");
  assert.equal(f.victim.square, "d8");
  assert.equal(f.victim.at, 3);
  assert.equal(f.victim.by, "n");
  assert.deepEqual(f.line, ["e5c6", "f8e7", "c6d8"]);
  assert.ok(f.tactic, "the first move of the line is a tactic");
});

test("no facts when the line wins nothing, or only trades", () => {
  assert.equal(lossFacts(after("e4 e5"), "g1f3", uci(after("e4 e5 Nf3"), "Nc6 Bb5 a6 Ba4")), null);
  // 2.d4 exd4 3.Qxd4: a pawn each.
  assert.equal(lossFacts(after("e4 e5"), "d2d4", uci(after("e4 e5 d4"), "exd4 Qxd4 Nc6")), null);
  assert.equal(lossFacts(after("e4 e5"), "e1e3", []), null, "an illegal move");
});

test("settledAt: told only once the board has really punished the move", () => {
  const fenAfterBad = after(`${ITALIAN} Ba6`);
  const f = lossFacts(after(ITALIAN), "c4a6", uci(fenAfterBad, "bxa6 Bg5"));
  assert.ok(f);
  assert.equal(settledAt(f, fenAfterBad, []), null, "not answered yet");
  assert.equal(settledAt(f, fenAfterBad, ["g8h8"]), null, "they played something else");
  assert.deepEqual(settledAt(f, fenAfterBad, ["b7a6"]), { capture: 1, settled: 1 });

  const fenAfterNf6 = after("e4 e5 Nf3 Nf6 Nxe5 Nxe4 Qe2 Nf6");
  const trap = lossFacts(after("e4 e5 Nf3 Nf6 Nxe5 Nxe4 Qe2"), "e4f6", uci(fenAfterNf6, "Nc6+ Be7 Nxd8 Kxd8"));
  assert.ok(trap);
  assert.equal(settledAt(trap, fenAfterNf6, uci(fenAfterNf6, "Nc6+ Be7")), null, "the queen hasn't fallen yet");
  assert.deepEqual(settledAt(trap, fenAfterNf6, uci(fenAfterNf6, "Nc6+ Be7 Nxd8")), { capture: 3, settled: 3 });
  assert.equal(settledAt(trap, fenAfterNf6, uci(fenAfterNf6, "Nc6+ Qe7 Nxe7")), null, "the queen fell elsewhere, a different story");
  assert.equal(settledAt(trap, fenAfterNf6, uci(fenAfterNf6, "d4 d6 Nc6")), null, "White missed it");
});

test("settledAt follows the board, not the order of Stockfish's line", () => {
  // Stockfish's line takes the hanging bishop on its third move; the opponent takes it at once.
  const fenAfterBad = after(`${ITALIAN} Ba6`);
  const f = lossFacts(after(ITALIAN), "c4a6", uci(fenAfterBad, "Bg4 h3 bxa6"));
  assert.ok(f && f.victim.at === 3);
  assert.deepEqual(settledAt(f, fenAfterBad, ["b7a6"]), { capture: 1, settled: 1 });

  // A guarded queen: the line takes it with one knight, the board with the other. Sure once Black has answered.
  const before = "3q2k1/8/8/4p3/8/1N3N2/8/6K1 b - - 0 1";
  const queen = lossFacts(before, "d8d4", ["f3d4", "e5d4"]);
  assert.ok(queen);
  assert.equal(queen.net, 6);
  assert.equal(queen.victim.undefended, false);
  const fenAfterQd4 = "6k1/8/8/4p3/3q4/1N3N2/8/6K1 w - - 1 2";
  assert.equal(settledAt(queen, fenAfterQd4, ["b3d4"]), null, "wait for Black's answer");
  assert.deepEqual(settledAt(queen, fenAfterQd4, ["b3d4", "e5d4"]), { capture: 1, settled: 2 });
  assert.deepEqual(settledAt(queen, fenAfterQd4, ["b3d4", "g8h8"]), { capture: 1, settled: 2 });
});

test("cancelTrades takes out even trades, most valuable first", () => {
  assert.deepEqual(cancelTrades(["b", "b", "p"], ["n", "b"]), { lost: ["p"], won: [] });
  assert.deepEqual(cancelTrades(["r"], ["b"]), { lost: ["r"], won: ["b"] });
  assert.deepEqual(cancelTrades(["q", "p"], ["p"]), { lost: ["q"], won: [] });
});

test("missedGain: what the best line would have won", () => {
  assert.deepEqual(missedGain(after(`${ITALIAN} Ba6`), uci(after(`${ITALIAN} Ba6`), "bxa6 Bg5")), { gain: 3, won: ["b"], lost: [] });
  assert.equal(missedGain(after("e4"), uci(after("e4"), "e5 Nf3")), null);
  // Taking back with the pawn instead of the queen also wins the bishop back: nothing missed.
  const fen = after("e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Bg4 h3 Bxf3");
  assert.equal(missedGain(fen, uci(fen, "Qxf3 Qd7 d3"), uci(fen, "gxf3 Qd7 d3")), null);
  // Not taking back at all misses it.
  assert.deepEqual(missedGain(fen, uci(fen, "Qxf3 Qd7 d3"), uci(fen, "d3 Bh5 Nc3")), { gain: 3, won: ["b"], lost: [] });
});

test("material in words", () => {
  assert.deepEqual(materialWords(after(""), "white"), { diff: 0, words: "level" });
  assert.deepEqual(materialWords(after("e4 d5 exd5"), "white"), { diff: 1, words: "up a pawn" });
  assert.deepEqual(materialWords(after("e4 d5 exd5"), "black"), { diff: -1, words: "down a pawn" });
  assert.deepEqual(materialWords(after(`${ITALIAN} Ba6 bxa6`), "black"), { diff: 3, words: "up a piece" });
});

test("pieces in words", () => {
  assert.equal(piecesWords(["b"], []), "a bishop");
  assert.equal(piecesWords(["r"], ["b"]), "a rook for a bishop");
  assert.equal(piecesWords(["q", "r"], []), "a queen and a rook");
  assert.equal(piecesWords(["p", "p", "p"], []), "three pawns");
  assert.equal(piecesWords(["q", "r", "b"], ["n"]), "a queen and a rook for a knight");
});

test("moves in words, as she says them", () => {
  assert.equal(moveWords("Nf3"), "knight to f3");
  assert.equal(moveWords("Bxe5+"), "bishop takes e5");
  assert.equal(moveWords("exd5"), "pawn takes d5");
  assert.equal(moveWords("Rad1"), "rook to d1");
  assert.equal(moveWords("O-O"), "castling short");
  assert.equal(moveWords("O-O-O#"), "castling long");
  assert.equal(moveWords("e8=Q+"), "pawn to e8, making a queen");
});

test("numbered moves", () => {
  assert.equal(numbered(after(""), "e4"), "1.e4");
  assert.equal(numbered(after("e4"), "e5"), "1...e5");
  assert.equal(numbered(after(ITALIAN), "Ba6"), "7.Ba6");
});

test("walk stops at the first illegal move", () => {
  const steps = walk(after(""), ["e2e4", "e2e4", "e7e5"]);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].san, "e4");
  assert.deepEqual(walk("not a fen", ["e2e4"]), []);
});
