import { test } from "node:test";
import assert from "node:assert/strict";
import { compensation } from "./compensation";

// White (Trixie) to move with a bishop against Black's rook: down the exchange.
const DOWN_EXCHANGE = "4k3/8/8/8/8/8/8/4KB1r w - - 0 1";
const QUIET_LINE = ["e1e2", "h1h2", "e2e3"];

test("down the exchange but better: she says both, in her words", () => {
  const c = compensation({ fen: DOWN_EXCHANGE, side: "white", pv: QUIET_LINE, score: { cp: 80 } });
  assert.deepEqual(c, { text: "I'm down the exchange: my rook for their bishop, but my position is better.", key: "b/r" });
  const much = compensation({ fen: DOWN_EXCHANGE, side: "white", pv: QUIET_LINE, score: { cp: 320 } });
  assert.equal(much?.text, "I'm down the exchange: my rook for their bishop, but my position is much better.");
  assert.match(compensation({ fen: DOWN_EXCHANGE, side: "white", pv: QUIET_LINE, score: { mate: 4 } })?.text ?? "", /much better/);
});

test("nothing when her position isn't better, or she isn't really down", () => {
  assert.equal(compensation({ fen: DOWN_EXCHANGE, side: "white", pv: QUIET_LINE, score: { cp: 20 } }), null, "about level");
  assert.equal(compensation({ fen: DOWN_EXCHANGE, side: "white", pv: QUIET_LINE, score: { mate: -3 } }), null);
  // A pawn down is a gambit, not worth this line.
  assert.equal(compensation({ fen: "4k3/p7/8/8/8/8/8/4K3 w - - 0 1", side: "white", pv: ["e1e2", "e8e7", "e2e3"], score: { cp: 90 } }), null);
  assert.equal(compensation({ fen: DOWN_EXCHANGE, side: "white", pv: [], score: { cp: 80 } }), null);
});

test("not in the middle of a trade she's about to win back", () => {
  // Down a knight, but her line takes it back next move: nothing to say.
  const knight = "7k/8/8/8/8/6n1/8/4K3 w - - 0 1";
  assert.equal(compensation({ fen: knight, side: "white", pv: ["e1f2", "h8g8", "f2g3"], score: { cp: 100 } }), null);
  // The same deficit she keeps: said.
  assert.equal(
    compensation({ fen: knight, side: "white", pv: ["e1f2", "h8g8", "f2e3"], score: { cp: 100 } })?.text,
    "I'm down a knight, but my position is better.",
  );
});
