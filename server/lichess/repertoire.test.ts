import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { openingFor } from "./openings";
import { DIALOGUE } from "../../shared/dialogue";
import { REPERTOIRE, buildIndex, repertoireMove, signatureOf } from "./repertoire";

/** SAN moves from the start → UCI. */
function uci(san: string): string[] {
  const chess = new Chess();
  return san
    .split(" ")
    .filter(Boolean)
    .map((s) => {
      const m = chess.move(s);
      return `${m.from}${m.to}${m.promotion ?? ""}`;
    });
}

const book = (san: string, color: "white" | "black" = "white") => repertoireMove(uci(san), color)?.uci;

test("every line and signature is legal, and each signature is on one of its lines", () => {
  assert.doesNotThrow(() => buildIndex(REPERTOIRE));
  for (const op of REPERTOIRE) assert.ok(op.lines.some((l) => l.startsWith(op.signature)), `${op.name}: signature not on a line`);
  assert.throws(() => buildIndex([{ name: "Bad", color: "white", signature: "e4", trigger: "x", lines: ["e4 e5 Ke3"] }]), /Bad: illegal move "Ke3"/);
  // Each opening's line is in shared/dialogue.ts.
  for (const op of REPERTOIRE) assert.ok(DIALOGUE.some((l) => l.trigger === op.trigger), `${op.name}: no lines for ${op.trigger}`);
});

test("as White she walks into the Smith-Morra", () => {
  assert.equal(book(""), "e2e4");
  assert.equal(book("e4 c5"), "d2d4");
  assert.equal(book("e4 c5 d4 cxd4"), "c2c3");
  assert.equal(book("e4 c5 d4 cxd4 c3 dxc3"), "b1c3");
  assert.equal(book("e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6"), "f1c4");
  assert.equal(book("e4 c5 d4 cxd4 c3 d3"), "f1d3");
  assert.equal(repertoireMove(uci("e4 c5"), "white")?.opening, "Smith-Morra Gambit");
});

test("a transposition stays in book", () => {
  assert.equal(book("e4 c5 d4 cxd4 c3 dxc3 Nxc3 d6 Nf3 Nc6"), "f1c4");
});

test("out of book, not her turn, as Black or from a set-up position: no book move", () => {
  assert.equal(book("e4 e5"), undefined);
  assert.equal(book("e4 c5 d4 e6"), undefined);
  assert.equal(book("e4 c5 d4 cxd4 c3 Nf6 e5 Nd5 Nf3 d6"), undefined, "past the end of a line");
  assert.equal(book("e4"), undefined, "the opponent's turn");
  assert.equal(book("e4", "black"), undefined, "no Black repertoire yet");
  assert.equal(repertoireMove([], "white", "bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w KQkq - 0 1"), null);
  assert.equal(repertoireMove([], "white", "startpos")?.uci, "e2e4");
  assert.equal(repertoireMove(["e2e5"], "black"), null, "an illegal move list");
});

test("where lines branch on her move, every choice is kept", () => {
  const index = buildIndex([{ name: "Two", color: "white", signature: "e4", trigger: "x", lines: ["e4", "d4"] }]);
  assert.deepEqual([...index.moves.values()][0].map((m) => m.uci), ["e2e4", "d2d4"]);
});

test("against the Caro-Kann she goes for the Alien Gambit", () => {
  assert.equal(book("e4 c6"), "d2d4");
  assert.equal(book("e4 c6 d4 d5"), "b1c3");
  assert.equal(book("e4 c6 d4 d5 Nc3 dxe4"), "c3e4");
  assert.equal(book("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6"), "e4g5");
  assert.equal(book("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 h6"), "g5f7");
  assert.equal(repertoireMove(uci("e4 c6"), "white")?.opening, "Alien Gambit");
  assert.equal(book("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 e6"), undefined, "no ...h6: the engine plays");
  assert.equal(book("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 h6 Nxf7 Kxf7"), undefined, "after the sacrifice: the engine plays");
  assert.deepEqual(signatureOf(uci("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 h6 Nxf7")), { name: "Alien Gambit", trigger: "trixie_alien_gambit" });
  assert.equal(openingFor("e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 h6 Nxf7".split(" "))?.name, "Caro-Kann Defense: Alien Gambit");
});

test("the signature is 3.c3, the move that gives the pawn", () => {
  assert.deepEqual(signatureOf(uci("e4 c5 d4 cxd4 c3")), { name: "Smith-Morra Gambit", trigger: "trixie_smith_morra" });
  assert.equal(signatureOf(uci("e4 c5 d4")), null);
  assert.equal(signatureOf(uci("e4 c5 d4 cxd4 c3 dxc3")), null);
  assert.equal(openingFor("e4 c5 d4 cxd4 c3".split(" "))?.name, "Sicilian Defense: Smith-Morra Gambit");
});
