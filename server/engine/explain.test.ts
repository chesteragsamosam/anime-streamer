import { test } from "node:test";
import assert from "node:assert/strict";
import { describeMove, findReasons, findThreat, judgeMove, liveEvalText, sanLine, verdict, winPercent } from "./explain";
import { extractFeatures } from "./explain-features";

const SCHOLAR = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";
const FORK = "r3kb1r/ppp2ppp/2n1b3/1N1q4/8/8/PPPB1PPP/R2QKB1R w KQkq - 0 1";

test("verdict bands", () => {
  assert.equal(verdict({ cp: 20 }).level, "equal");
  assert.equal(verdict({ cp: -60 }).side, "b");
  assert.equal(verdict({ cp: 120 }).level, "clear");
  assert.equal(verdict({ cp: 900 }).level, "winning");
  assert.match(verdict({ mate: -2 }).text, /Black has a forced checkmate in 2 moves/);
  assert.ok(winPercent({ cp: 100 }) > 55 && winPercent({ cp: 100 }) < 70);
});

test("findThreat spots the Scholar's mate threat", () => {
  assert.deepEqual(findThreat(SCHOLAR), { san: "Qxf7#", mate: true });
});

test("describeMove names a fork", () => {
  const d = describeMove(FORK, "b5c7", "middlegame");
  assert.equal(d.san, "Nxc7+");
  assert.match(d.idea, /fork/);
  assert.match(d.idea, /queen on d5/);
});

test("sanLine numbers moves for Black to move", () => {
  assert.equal(sanLine(SCHOLAR, ["g7g6", "h5f3", "g8f6"]), "3... g6 4. Qf3 Nf6");
});

test("features: pawns, king and material", () => {
  const f = extractFeatures("8/5k2/8/3P4/8/8/5K2/8 w - - 0 1");
  assert.equal(f.phaseName, "endgame");
  assert.deepEqual(f.w.pawns.passed, ["d5"]);
  assert.equal(f.w.material - f.b.material, 1);
});

test("tactic reason names what the main line wins", () => {
  const r = findReasons(extractFeatures(FORK), { multipv: 1, depth: 10, score: { cp: 700 }, pv: ["b5c7", "e8e7", "c7d5", "e6d5", "c2c3"] });
  assert.equal(r[0].key, "tactic");
  assert.match(r[0].text, /wins the queen for a knight/);
});

test("judgeMove flags a mate-allowing blunder and shows the punishment after the game", () => {
  const before = [{ multipv: 1, depth: 10, score: { cp: -30 }, pv: ["g7g6"] }];
  const after = [{ multipv: 1, depth: 10, score: { mate: 1 }, pv: ["h5f7"] }];
  const j = judgeMove(SCHOLAR, "g8f6", before, after);
  assert.equal(j.classification, "blunder");
  assert.match(j.text, /Qxf7#/);
  assert.match(j.text, /Better was 3\.\.\. g6/);
});

test("judgeMove in a live game never names the reply that punishes it", () => {
  const before = [{ multipv: 1, depth: 10, score: { cp: -30 }, pv: ["g7g6"] }];
  const after = [{ multipv: 1, depth: 10, score: { mate: 1 }, pv: ["h5f7"] }];
  const j = judgeMove(SCHOLAR, "g8f6", before, after, { live: true });
  assert.equal(j.classification, "blunder");
  assert.doesNotMatch(j.text, /Qxf7|Now /);
  assert.match(j.text, /Better was 3\.\.\. g6/);
});

test("liveEvalText gives the verdict and reasons, never a move to play", () => {
  const text = liveEvalText(FORK, { multipv: 1, depth: 10, score: { cp: 700 }, pv: ["b5c7", "e8e7", "c7d5"] })!;
  assert.match(text, /^Stockfish: \+7\.0\. White is winning\./);
  assert.match(text, /White/);
  assert.doesNotMatch(text, /Nxc7|fork|wins the queen/);
  assert.ok(text.length <= 200);
  assert.match(liveEvalText(SCHOLAR, { multipv: 1, depth: 10, score: { mate: 2 }, pv: ["g8f6", "h5f7"] })!, /White has a forced mate/);
});
