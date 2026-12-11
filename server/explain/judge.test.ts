import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeMove, scoreText, whoIsBetter } from "./judge";

test("moves are judged by how much they cost the mover's winning chances (Lichess thresholds)", () => {
  assert.equal(judgeMove({ cp: 30 }, { cp: 0 }, "white").verdict, "good");
  assert.equal(judgeMove({ cp: 0 }, { cp: -60 }, "white").verdict, "inaccuracy");
  assert.equal(judgeMove({ cp: 0 }, { cp: -130 }, "white").verdict, "mistake");
  assert.equal(judgeMove({ cp: 30 }, { cp: -470 }, "white").verdict, "blunder");
  // Black's side: a score going up for White is Black's loss.
  assert.equal(judgeMove({ cp: -30 }, { cp: 470 }, "black").verdict, "blunder");
  assert.equal(judgeMove({ cp: 30 }, { cp: -470 }, "black").verdict, "good");
});

test("the engine's own move is best, whatever two short searches say", () => {
  assert.equal(judgeMove({ cp: 30 }, { cp: -200 }, "white", "e2e4", "e2e4").verdict, "best");
});

test("allowing a forced mate, by Lichess's rules", () => {
  const j = judgeMove({ cp: 0 }, { mate: -3 }, "white");
  assert.equal(j.allowsMate, true);
  assert.equal(j.verdict, "blunder");
  // Already lost: allowing mate is only a mistake or an inaccuracy.
  assert.equal(judgeMove({ cp: -800 }, { mate: -3 }, "white").verdict, "mistake");
  assert.equal(judgeMove({ cp: -1200 }, { mate: -3 }, "white").verdict, "inaccuracy");
  assert.equal(judgeMove({ cp: 0 }, { mate: 3 }, "black").allowsMate, true);
});

test("letting a forced mate slip, by what is left", () => {
  const j = judgeMove({ mate: 2 }, { cp: 800 }, "white");
  assert.equal(j.lostMate, true);
  assert.equal(j.verdict, "mistake");
  assert.equal(judgeMove({ mate: 2 }, { cp: 1500 }, "white").verdict, "inaccuracy");
  assert.equal(judgeMove({ mate: 2 }, { cp: 100 }, "white").verdict, "blunder");
  assert.equal(judgeMove({ mate: 2 }, { mate: 3 }, "white").lostMate, false, "still mating");
});

test("who is better, in words", () => {
  assert.equal(whoIsBetter({ cp: 20 }).words, "about level");
  assert.equal(whoIsBetter({ cp: 100 }).words, "White is slightly better");
  assert.equal(whoIsBetter({ cp: -200 }).words, "Black is clearly better");
  assert.equal(whoIsBetter({ cp: 500 }).words, "White is winning");
  assert.equal(whoIsBetter({ mate: 3 }).words, "White is winning");
  assert.equal(whoIsBetter({ mate: -2 }).words, "Black is winning");
});

test("scores as chat shows them", () => {
  assert.equal(scoreText({ cp: 130 }), "+1.3");
  assert.equal(scoreText({ cp: -40 }), "-0.4");
  assert.equal(scoreText({ cp: 2 }), "0.0");
  assert.equal(scoreText({ mate: 3 }), "#3");
  assert.equal(scoreText({ mate: -2 }), "#-2");
});
