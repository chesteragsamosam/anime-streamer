import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { voiceScript } from "../../shared/voice";
import { reviewSteps } from "./explain";
import { tacticalHighlight } from "./highlight";
import type { UciScore } from "../engine/uci";

function highlight(fen: string, moves: string[], white: UciScore, depth = 16) {
  const board = new Chess(fen);
  const side = board.turn() === "w" ? "white" : "black";
  const played = board.move(moves[0]!).lan;
  const after = board.fen();
  const pv = moves.slice(1).map(san => board.move(san).lan);
  return tacticalHighlight(1, side, played, { fen, pv: [played], depth, white }, { fen: after, pv, depth, white });
}

test("a queen offer pulls the defender away from the mating square, for either color", () => {
  const opera = "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16";
  const mirrored = "2kr4/ppp2ppp/1q6/4p3/4P1b1/4Q3/P2N1PPP/4KB1R b K - 0 16";
  for (const [fen, moves, mate] of [
    [opera, ["Qb8+", "Nxb8", "Rd8#"], 2],
    [mirrored, ["Qb1+", "Nxb1", "Rd1#"], -2],
  ] as const) {
    const shot = highlight(fen, [...moves], { mate });
    assert.match(shot?.reason ?? "", /offered my queen.*delivers checkmate/);
    assert.deepEqual(shot?.line.map(s => s.san), moves);
    assert.equal(shot?.sacrifice, "q");
    assert.equal(highlight(fen, [...moves], { mate: -mate }), undefined);
    assert.equal(highlight(fen, [...moves], { mate }, 3), undefined);
  }
});

test("neither a hanging bishop nor a normal bishop-for-knight trade earns a highlight", () => {
  const board = new Chess();
  for (const san of "e4 e5 Nf3 Nc6 Bb5 a6".split(" ")) board.move(san);
  assert.equal(highlight(board.fen(), ["Bxc6", "dxc6"], { cp: 350 }), undefined);
  assert.equal(highlight(board.fen(), ["Bxa6", "Rxa6"], { cp: -350 }), undefined);
});

test("a rook offer can draw the king away from its queen, with a reply to confirm the payoff", () => {
  const fen = "4k3/3q4/8/8/6B1/8/8/K4R2 w - - 0 1";
  const line = ["Rf8+", "Kxf8", "Bxd7", "Ke7"];
  const shot = highlight(fen, line, { cp: 350 });
  assert.equal(shot?.sacrifice, "r");
  assert.match(shot.reason, /win their queen on d7/);
  assert.equal(highlight(fen, line.slice(0, 3), { cp: 350 }), undefined);
});

test("the rook shout is confined to the verified offer, including when another rook delivers mate", () => {
  const start = "r5k1/5ppp/8/8/8/8/4R3/4R1K1 w - - 0 1";
  const moves = ["Re8+", "Rxe8", "Rxe8#"];
  const shot = highlight(start, moves, { mate: 2 });
  assert.equal(shot?.sacrifice, "r");
  const steps = reviewSteps({
    gameId: "rook", start, moves: shot.line.map(s => s.uci), highlight: shot,
    moments: [], result: "win", seed: 0, names: { white: "Trixie", black: "Opponent", trixie: "white" },
  });
  const reactions = steps.filter(step => step.spoken?.text.includes("roooookkk"));
  assert.equal(reactions.length, 1);
  const { spoken, board } = reactions[0]!;
  assert.ok(spoken);
  assert.equal(spoken.emotion, "happy");
  const script = `[${spoken.voice}] ${spoken.text}`;
  assert.match(voiceScript(script, spoken.emotion, "eleven_v3"), /^\[excited\] \[shouts\] She sacrificed the roooookkk! \[cheerfully\] I offered my rook/);
  assert.match(voiceScript(script, spoken.emotion, "eleven_multilingual_v2"), /^She sacrificed the roooookkk! I offered my rook/);
  assert.match(spoken.text, /delivers checkmate on e8/);
  assert.deepEqual(board.frames.slice(1).map(f => f.lastMove), ["e2e8", "a8e8", "e1e8"]);
});
