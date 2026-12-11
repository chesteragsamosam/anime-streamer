import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import type { EngineLine, UciScore } from "../engine/uci";
import { judgeOpponentMove, judgeOwnMove, materialLoss, pickReaction, type Judgement } from "./move-judge";

/** The position after these SAN moves from the start. */
function fenAfter(san: string): string {
  const chess = new Chess();
  for (const m of san.split(" ")) chess.move(m);
  return chess.fen();
}
/** The same position later in the game (move number changed). */
const lateGame = (fen: string, move = 20) => fen.replace(/\d+$/, String(move));
const line = (score: UciScore, pv: string, multipv = 1): EngineLine => ({ multipv, score, pv: pv.split(" ") });

// Legal's trap: White gives up the queen and mates (5.Nxe5! Bxd1 6.Bxf7+ Ke7 7.Nd5#).
const LEGAL = fenAfter("e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6");
const LEGAL_PV = "f3e5 g4d1 c4f7 e8e7 c3d5";
// The Queen's Gambit: 2.c4 dxc4 3.e3 b5 4.a4 leaves White a pawn down for now.
const QG = fenAfter("d4 d5");
const QG_PV = "c2c4 d5c4 e2e3 b7b5 a2a4";
// The Exchange Ruy Lopez: bishop for knight, nothing given up.
const RUY = fenAfter("e4 e5 Nf3 Nc6 Bb5 a6");
const RUY_PV = "b5c6 d7c6 e1g1 f7f6 d2d4";

test("material loss follows Patricia's app: down after 3 or 5 plies of the engine's line", () => {
  // Nxe5 (+1) Bxd1 (−9) Bxf7+ (+1): White is 7 points down at ply 3 and still at ply 5.
  assert.equal(materialLoss(LEGAL, LEGAL_PV.split(" ")), 7);
  assert.equal(materialLoss(QG, QG_PV.split(" ")), 1);
  assert.equal(materialLoss(RUY, RUY_PV.split(" ")), 0);
  // Too short to reach ply 3: nothing to compare.
  assert.equal(materialLoss(LEGAL, ["f3e5", "g4d1"]), 0);
  // An illegal move ends the walk; what was played so far still counts (here: not past ply 3).
  assert.equal(materialLoss(LEGAL, ["f3e5", "g4d1", "a1a8"]), 0);
  assert.equal(materialLoss("not a fen", ["e2e4"]), 0);
});

test("her own move: brilliant sacrifice, plain sacrifice, quiet gambit, blunder", () => {
  const legal = line({ cp: 600 }, LEGAL_PV);
  assert.equal(judgeOwnMove({ fen: LEGAL, best: legal, chosen: legal })?.trigger, "brilliant_move_or_tactic");

  // A pawn gambit in the opening is normal chess: quiet. The same pawn later is a sacrifice.
  const qg = line({ cp: 30 }, QG_PV);
  assert.equal(judgeOwnMove({ fen: QG, best: qg, chosen: qg }), null);
  assert.equal(judgeOwnMove({ fen: lateGame(QG), best: qg, chosen: qg })?.trigger, "trixie_sacrifice");

  const ruy = line({ cp: 20 }, RUY_PV);
  assert.equal(judgeOwnMove({ fen: RUY, best: ruy, chosen: ruy }), null);

  // Weakened mode played line 3, far worse than line 1: a blunder, even if it's also a sacrifice.
  const best = line({ cp: 50 }, RUY_PV);
  const bad = line({ cp: -300 }, LEGAL_PV, 3);
  assert.equal(judgeOwnMove({ fen: LEGAL, best, chosen: bad })?.trigger, "trixie_blunder");
  // A little worse is fine.
  assert.equal(judgeOwnMove({ fen: RUY, best, chosen: line({ cp: 10 }, RUY_PV, 2) }), null);

  // The mating move itself is left to the game-over lines.
  const mate = line({ mate: 1 }, LEGAL_PV);
  assert.equal(judgeOwnMove({ fen: LEGAL, best: mate, chosen: mate }), null);
});

test("the opponent's move: blunder, her own blunder realised, sacrifice", () => {
  const after = (cp: number, pv = "e1g1") => line({ cp }, pv);
  // She expected level, now she's clearly winning: they blundered.
  assert.equal(judgeOpponentMove({ fenBefore: RUY, move: "b5c6", bestNow: after(400), prevChosen: { cp: 0 } })?.trigger, "opponent_blunder");
  // She expected better, now she's worse: her last move was the mistake.
  assert.equal(judgeOpponentMove({ fenBefore: RUY, move: "b5c6", bestNow: after(-250), prevChosen: { cp: 100 } })?.trigger, "trixie_blunder");
  // Mates in different lengths are not a swing.
  assert.equal(judgeOpponentMove({ fenBefore: RUY, move: "b5c6", bestNow: line({ mate: 3 }, "d7c6"), prevChosen: { mate: 5 } }), null);
  // Already crushing: another 300 points don't count (chances are capped).
  assert.equal(judgeOpponentMove({ fenBefore: RUY, move: "b5c6", bestNow: after(1300), prevChosen: { cp: 1000 } }), null);

  // Their sacrifice, judged on their move followed by her expected line.
  const theirs = judgeOpponentMove({ fenBefore: LEGAL, move: "f3e5", bestNow: line({ cp: -40 }, "g4d1 c4f7 e8e7 c3d5"), prevChosen: { cp: -30 } });
  assert.equal(theirs?.trigger, "opponent_sacrifice");
  // Without an earlier search (her first move), only the sacrifice check runs.
  assert.equal(judgeOpponentMove({ fenBefore: RUY, move: "b5c6", bestNow: after(0, "d7c6 e1g1 f7f6 d2d4") }), null);
});

test("one reaction per turn, the most important first", () => {
  const j = (trigger: Judgement["trigger"]): Judgement => ({ trigger, why: "" });
  assert.equal(pickReaction(j("brilliant_move_or_tactic"), j("opponent_blunder"))?.trigger, "brilliant_move_or_tactic");
  assert.equal(pickReaction(j("trixie_sacrifice"), j("opponent_blunder"))?.trigger, "opponent_blunder");
  assert.equal(pickReaction(j("trixie_blunder"), j("opponent_blunder"))?.trigger, "trixie_blunder");
  assert.equal(pickReaction(j("trixie_sacrifice"), j("opponent_sacrifice"))?.trigger, "trixie_sacrifice");
  assert.equal(pickReaction(null, j("opponent_sacrifice"))?.trigger, "opponent_sacrifice");
  assert.equal(pickReaction(null, null), null);
});
