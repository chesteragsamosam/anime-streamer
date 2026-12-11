import { test } from "node:test";
import assert from "node:assert/strict";
import { moveNumber, pushEval, shouldAcceptDraw, shouldOfferDraw, shouldResign, toScore, type EvalPoint } from "./eval-policy";

/** Her evaluations at plies 0, 2, 4 … (she's White). */
const hist = (...scores: number[]): EvalPoint[] => scores.map((score, i) => ({ ply: i * 2, score }));

const resign = { resign: true, resignCp: 800, resignStreak: 3 };
const offer = { offerDraws: true, offerDrawCp: 25, offerDrawStreak: 3, offerDrawAfterMove: 30 };

test("toScore ranks mates above any centipawn score", () => {
  assert.equal(toScore({ cp: -120 }), -120);
  assert.equal(toScore({ mate: 3 }), 99_997);
  assert.equal(toScore({ mate: -3 }), -99_997);
  assert.ok(toScore({ mate: -10 }) < toScore({ cp: -3000 }));
  assert.ok(toScore({ mate: -1 }) < toScore({ mate: -5 }));
});

test("pushEval drops evaluations made obsolete by a takeback", () => {
  const h = pushEval(hist(10, 20, 30), { ply: 2, score: -5 });
  assert.deepEqual(h, [
    { ply: 0, score: 10 },
    { ply: 2, score: -5 },
  ]);
});

test("moveNumber", () => {
  assert.equal(moveNumber(0), 1);
  assert.equal(moveNumber(1), 1);
  assert.equal(moveNumber(78), 40);
});

test("resigns only after a full streak of lost evaluations", () => {
  assert.equal(shouldResign(hist(-900, -950), resign), false);
  assert.equal(shouldResign(hist(-900, -500, -950, -1000), resign), false);
  assert.equal(shouldResign(hist(-100, -900, -950, -1000), resign), true);
  assert.equal(shouldResign(hist(-900, -950, toScore({ mate: -4 })), resign), true);
  assert.equal(shouldResign(hist(-900, -950, -1000), { ...resign, resign: false }), false);
});

test("doesn't resign while the opponent is about to flag", () => {
  const lost = hist(-900, -950, -1000);
  assert.equal(shouldResign(lost, resign, { opponentClockMs: 9_000 }), false);
  assert.equal(shouldResign(lost, resign, { opponentClockMs: 60_000 }), true);
});

test("offers a draw when it's been level long enough, late enough", () => {
  const level = hist(...Array(30).fill(0), 10, -20, 25);
  const ply = 64; // move 33
  assert.equal(shouldOfferDraw(level, offer, { ply, lastOfferPly: null }), true);
  assert.equal(shouldOfferDraw(level, offer, { ply: 40, lastOfferPly: null }), false, "before move 30");
  assert.equal(shouldOfferDraw(hist(...Array(30).fill(0), 10, 40, 0), offer, { ply, lastOfferPly: null }), false, "one eval out of range");
  assert.equal(shouldOfferDraw(level, { ...offer, offerDraws: false }, { ply, lastOfferPly: null }), false);
});

test("waits before offering a draw again", () => {
  const level = hist(...Array(40).fill(0));
  assert.equal(shouldOfferDraw(level, offer, { ply: 70, lastOfferPly: 60, cooldownMoves: 10 }), false);
  assert.equal(shouldOfferDraw(level, offer, { ply: 80, lastOfferPly: 60, cooldownMoves: 10 }), true);
});

test("accepting the opponent's draw offer", () => {
  const s = { draws: "level" as const, drawAcceptCp: 50 };
  assert.equal(shouldAcceptDraw(hist(30), s), true);
  assert.equal(shouldAcceptDraw(hist(-40), s), true);
  assert.equal(shouldAcceptDraw(hist(120), s), false, "she's better: play on");
  assert.equal(shouldAcceptDraw(hist(-300), s), false, "level only");
  assert.equal(shouldAcceptDraw(hist(-300), { ...s, draws: "worse" }), true);
  assert.equal(shouldAcceptDraw(hist(toScore({ mate: -2 })), { ...s, draws: "worse" }), true);
  assert.equal(shouldAcceptDraw(hist(0), { ...s, draws: "never" }), false);
  assert.equal(shouldAcceptDraw([], s), false, "no evaluation yet");
});
