import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { stockfishInstalled, stockfishPath } from "../config";
import { StockfishEngine } from "./stockfish";

const fenAfter = (moves: string) => {
  const c = new Chess();
  for (const m of moves.split(" ")) c.move(m);
  return c.fen();
};

// Runs the real binary; skipped when it isn't installed.
test("Stockfish scores from White's side and finds mates for either side", { skip: !stockfishInstalled && "Stockfish not installed" }, async () => {
  const engine = new StockfishEngine({ path: stockfishPath, threads: 1, hashMb: 16 });
  try {
    const white = await engine.analyse(fenAfter("e4 e5 Bc4 Nc6 Qh5 Nf6"), 200);
    assert.deepEqual(white.white, { mate: 1 });
    assert.equal(white.pv[0], "h5f7");
    // Black to move and mate: still White's side, so a negative mate.
    const black = await engine.analyse(fenAfter("f3 e5 g4"), 200);
    assert.deepEqual(black.white, { mate: -1 });
    assert.equal(black.pv[0], "d8h4");
    // Mated already: no move to give.
    await assert.rejects(engine.analyse(fenAfter("f3 e5 g4 Qh4#"), 200));
  } finally {
    await engine.quit();
  }
});
