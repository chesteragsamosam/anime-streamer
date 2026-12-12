import { PIECE_NAME, VALUE, walk, type Step } from "./features";
import { forSide, judgeMove, type Side } from "./judge";
import type { Analysis } from "./stockfish";

export interface Highlight {
  ply: number;
  line: Step[];
  /** The offered piece, only when the verified continuation accepts it. */
  sacrifice?: Step["piece"];
  reason: string;
  priority: number;
}

/** Only called when building a finished game's review. Require the played move to be the
 * engine's first choice and show the compensation against its best reply. */
export function tacticalHighlight(ply: number, side: Side, played: string, before: Analysis, after: Analysis): Highlight | undefined {
  if (before.pv[0] !== played || before.depth < 10 || after.depth < 10) return;
  const score = forSide(after.white, side);
  const quality = judgeMove(before.white, after.white, side);
  if (quality.drop >= 0.05 || quality.lostMate || ("mate" in score ? score.mate <= 0 : score.cp < 200)) return;

  // Replay the full continuation to catch a later recapture, but only narrate a short tactic.
  const line = walk(before.fen, [played, ...after.pv]);
  if (line.length !== 1 + after.pv.length) return;
  const [move, reply] = line;
  if (!move || move.color !== side || !reply || reply.before !== after.fen || move.uci.length !== 4) return;
  const cost = VALUE[move.piece] - (move.captured ? VALUE[move.captured] : 0);
  const offered = cost >= 2 && reply.captured === move.piece && reply.capturedOn === move.to;
  const mate = line.findIndex(step => step.color === side && step.san.endsWith("#"));
  if (mate >= 2 && mate < 7 && "mate" in score && (offered || (!move.captured && move.san.endsWith("+")))) {
    const reason = offered
      ? `I offered my ${PIECE_NAME[move.piece]} on ${move.to}. Taking it draws their ${PIECE_NAME[reply.piece]} to ${reply.to}, and my ${PIECE_NAME[line[mate]!.piece]} delivers checkmate on ${line[mate]!.to}.`
      : "My check starts a forced mate.";
    return { ply, line: line.slice(0, mate + 1), reason, sacrifice: offered ? move.piece : undefined, priority: offered ? 20 + cost : 1 };
  }
  if (!offered) return;

  // An immediate recapture can be an ordinary exchange. Look for a subsequent capture
  // on a different square and a net gain that survives the rest of the engine line.
  let balance = -cost;
  let payoff = -1;
  for (let j = 2; j < line.length; j++) {
    const step = line[j]!;
    if (step.uci.length !== 4) return; // Promotion changes the material arithmetic.
    if (step.captured) balance += VALUE[step.captured] * (step.color === side ? 1 : -1);
    if (balance < 2) payoff = -1;
    else if (payoff < 0 && step.color === side && step.captured && step.to !== move.to) payoff = j;
  }
  if (payoff < 0 || payoff >= 7 || line.length <= payoff + 1) return;
  const win = line[payoff]!;
  const reason = `I offered my ${PIECE_NAME[move.piece]} on ${move.to}. If they take it, I can win their ${PIECE_NAME[win.captured!]} on ${win.to} and come out ahead on the exchange.`;
  return { ply, line: line.slice(0, payoff + 1), reason, sacrifice: move.piece, priority: 5 + cost };
}
