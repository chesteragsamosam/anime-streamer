import { test } from "node:test";
import assert from "node:assert/strict";
import { isLight, kingSquare, lastMoveSquares, matchPieces, readFen, squareAt, squareXY, START_FEN, type Placed } from "./board-svg";

const ids = () => {
  let n = 0;
  return () => `new${++n}`;
};
const place = (fen: string) => matchPieces([], readFen(fen), ids()).pieces;

test("reads a FEN", () => {
  const b = readFen(START_FEN);
  assert.equal(b.size, 32);
  assert.deepEqual(b.get("e1"), { color: "w", role: "k" });
  assert.deepEqual(b.get("d8"), { color: "b", role: "q" });
  assert.equal(b.get("e4"), undefined);
  assert.equal(readFen(undefined).size, 32, "no FEN: the start position");
  assert.equal(readFen("8/8/8/8/8/8/8/K6k w - - 0 1").size, 2);
});

test("squares sit on the grid for both sides, light square top-left", () => {
  assert.deepEqual(squareXY("a8", "white"), [0, 0]);
  assert.deepEqual(squareXY("h1", "white"), [7, 7]);
  assert.deepEqual(squareXY("h1", "black"), [0, 0]);
  assert.deepEqual(squareXY("e4", "black"), [3, 3]);
  for (const side of ["white", "black"] as const)
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) assert.deepEqual(squareXY(squareAt(x, y, side), side), [x, y]);
  assert.equal(isLight("a1"), false);
  assert.equal(isLight("h1"), true);
  assert.equal(isLight(squareAt(0, 0, "white")), true);
  assert.equal(isLight(squareAt(0, 0, "black")), true);
});

test("a move keeps the piece's id, so it slides", () => {
  const before = place(START_FEN);
  const e2 = before.find((p) => p.square === "e2")!;
  const { pieces, gone } = matchPieces(before, readFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"), ids());
  assert.equal(pieces.find((p) => p.square === "e4")!.id, e2.id);
  assert.equal(gone.length, 0);
  assert.equal(new Set(pieces.map((p) => p.id)).size, 32, "no piece got a new id");
});

test("castling slides king and rook; a capture leaves the taken piece to fade", () => {
  const before = place("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  const byId = (ps: Placed[], sq: string) => ps.find((p) => p.square === sq)!.id;
  const castled = matchPieces(before, readFen("r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1"), ids());
  assert.equal(byId(castled.pieces, "g1"), byId(before, "e1"));
  assert.equal(byId(castled.pieces, "f1"), byId(before, "h1"));
  assert.equal(byId(castled.pieces, "a1"), byId(before, "a1"), "the other rook stays");

  const taken = matchPieces(castled.pieces, readFen("R3k2r/8/8/8/8/8/8/5RK1 b k - 0 1"), ids());
  assert.equal(byId(taken.pieces, "a8"), byId(before, "a1"));
  assert.deepEqual(taken.gone.map((p) => [p.square, p.role]), [["a8", "r"]]);
});

test("en passant and promotion", () => {
  const ep = place("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2");
  const after = matchPieces(ep, readFen("4k3/8/3P4/8/8/8/8/4K3 b - - 0 2"), ids());
  assert.equal(after.pieces.find((p) => p.square === "d6")!.id, ep.find((p) => p.square === "e5")!.id);
  assert.deepEqual(after.gone.map((p) => p.square), ["d5"]);

  const pawn = place("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
  const promoted = matchPieces(pawn, readFen("Q3k3/8/8/8/8/8/8/4K3 b - - 0 1"), ids());
  assert.equal(promoted.pieces.find((p) => p.square === "a8")!.role, "q");
  assert.deepEqual(promoted.gone.map((p) => [p.square, p.role]), [["a7", "p"]]);
});

test("last move and king in check", () => {
  assert.deepEqual(lastMoveSquares("e7e8q"), ["e7", "e8"]);
  assert.deepEqual(lastMoveSquares(undefined), []);
  assert.deepEqual(lastMoveSquares("bad"), []);
  assert.equal(kingSquare(readFen(START_FEN), "black"), "e8");
  assert.equal(kingSquare(readFen("8/8/8/8/8/8/8/K7 w - - 0 1"), "black"), undefined);
});
