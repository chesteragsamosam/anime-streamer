import { test } from "node:test";
import assert from "node:assert/strict";
import { openingFor } from "./openings";

const name = (moves: string) => openingFor(moves.split(" "))?.name;

test("openings are named like on lichess.org", () => {
  assert.deepEqual(openingFor(["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"]), {
    eco: "B90",
    name: "Sicilian Defense: Najdorf Variation",
  });
  assert.equal(name("d4 Nf6 c4 e6 Nc3 Bb4"), "Nimzo-Indian Defense");
  assert.equal(name("e4"), "King's Pawn Game");
  assert.equal(openingFor([]), undefined);
});

test("by position: a transposition gets the same name", () => {
  assert.equal(name("c4 e6 Nc3 d5 d4 Nf6"), "Queen's Gambit Declined: Normal Defense");
  assert.equal(name("d4 d5 c4 e6 Nc3 Nf6"), "Queen's Gambit Declined: Normal Defense");
});

test("out of book, the last named position keeps its name", () => {
  assert.equal(name("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Rb1 Rg8 Ra1 Rh8"), "Sicilian Defense: Najdorf Variation");
});

test("no name from a set-up position, and a bad move stops the lookup", () => {
  assert.equal(openingFor(["e4"], "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")?.eco, "B00");
  assert.equal(openingFor(["e4"], "startpos")?.eco, "B00");
  assert.equal(openingFor(["e4"], "bqnbrkrn/pppppppp/8/8/8/8/PPPPPPPP/BQNBRKRN w KQkq - 0 1"), undefined);
  assert.equal(openingFor(["e4", "Ke7??", "Nf3"])?.name, "King's Pawn Game");
});
