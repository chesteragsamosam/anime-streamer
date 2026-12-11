import { winChance } from "../../shared/material";
import type { UciScore } from "../engine/uci";

/**
 * How good a move was, from Stockfish's view of the position before it and after it. Pure.
 *
 * The scale is Lichess's: a move is judged by how much it lowers the mover's winning chances
 * (the same curve as shared/material.ts winChance). Lichess's thresholds are 0.1 / 0.2 / 0.3 on
 * a −1…+1 scale; on the 0…1 scale used here that is 0.05 / 0.10 / 0.15. Forced mates follow
 * Lichess's rules too: allowing a mate, or letting one slip, is judged by the score around it.
 */

export type Verdict = "best" | "good" | "inaccuracy" | "mistake" | "blunder";

/** Drops in winning chance (0–1) that make a move an inaccuracy, a mistake, a blunder. */
export const DROP = { inaccuracy: 0.05, mistake: 0.1, blunder: 0.15 } as const;

export type Side = "white" | "black";

export interface MoveJudgement {
  verdict: Verdict;
  /** The mover's winning chance (0–1) with best play before the move, and after it. */
  before: number;
  after: number;
  /** before − after (negative: the move did better than expected). */
  drop: number;
  /** The move let the other side force mate. */
  allowsMate: boolean;
  /** The mover could force mate before the move and can't after it. */
  lostMate: boolean;
}

/** A score as centipawns; a forced mate counts as ±10 000 (capped to ±1000 by the curve). */
const cpOf = (s: UciScore) => ("cp" in s ? s.cp : s.mate > 0 ? 10_000 : -10_000);

/** `s` (White's side) from `side`'s point of view. */
export function forSide(s: UciScore, side: Side): UciScore {
  if (side === "white") return s;
  return "cp" in s ? { cp: -s.cp } : { mate: -s.mate };
}

/** `side`'s winning chance (0–1) from a White-side score. */
export const chanceFor = (white: UciScore, side: Side) => winChance(cpOf(white), side);

const mateOf = (s: UciScore) => ("mate" in s ? s.mate : null);

/**
 * Judges `side`'s move from Stockfish's White-side scores before it (best play) and after it.
 * `played` and `best`: the move and Stockfish's best move in the position before (UCI); a
 * match is "best" whatever the scores say (two short searches can disagree a little).
 */
export function judgeMove(beforeWhite: UciScore, afterWhite: UciScore, side: Side, played?: string, best?: string): MoveJudgement {
  const before = chanceFor(beforeWhite, side);
  const after = chanceFor(afterWhite, side);
  const drop = before - after;
  const mineBefore = forSide(beforeWhite, side);
  const mineAfter = forSide(afterWhite, side);
  const mBefore = mateOf(mineBefore);
  const mAfter = mateOf(mineAfter);

  // The other side can now force mate, and couldn't before.
  const allowsMate = (mBefore === null || mBefore > 0) && mAfter !== null && mAfter < 0;
  const lostMate = mBefore !== null && mBefore > 0 && (mAfter === null || mAfter < 0);
  const result = (verdict: Verdict): MoveJudgement => ({ verdict, before, after, drop, allowsMate, lostMate });

  if (played && best && played === best) return result("best");
  // Lichess: "checkmate is now unavoidable", judged by how bad things already were.
  if (mBefore === null && allowsMate) {
    const was = "cp" in mineBefore ? mineBefore.cp : 0;
    return result(was < -999 ? "inaccuracy" : was < -700 ? "mistake" : "blunder");
  }
  // Lichess: "lost forced checkmate sequence", judged by what is left.
  if (lostMate) {
    if (!("cp" in mineAfter)) return result("blunder");
    return result(mineAfter.cp > 999 ? "inaccuracy" : mineAfter.cp > 700 ? "mistake" : "blunder");
  }
  if (drop >= DROP.blunder) return result("blunder");
  if (drop >= DROP.mistake) return result("mistake");
  if (drop >= DROP.inaccuracy) return result("inaccuracy");
  return result("good");
}

/** "White is clearly better", "about level"… from a White-side score. */
export function whoIsBetter(white: UciScore): { side: Side | null; words: string } {
  if ("mate" in white) {
    if (white.mate === 0) return { side: null, words: "game over" };
    const side: Side = white.mate > 0 ? "white" : "black";
    return { side, words: `${cap(side)} is winning` };
  }
  const cp = white.cp;
  const side: Side = cp > 0 ? "white" : "black";
  const a = Math.abs(cp);
  if (a < 50) return { side: null, words: "about level" };
  if (a < 150) return { side, words: `${cap(side)} is slightly better` };
  if (a < 300) return { side, words: `${cap(side)} is clearly better` };
  return { side, words: `${cap(side)} is winning` };
}

/** A White-side score as chat shows it: "+1.3", "-0.4", "0.0", "#3" / "#-2" (forced mate). */
export function scoreText(white: UciScore): string {
  if ("mate" in white) return `#${white.mate}`;
  const pawns = white.cp / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  return `${pawns > 0 ? "+" : "-"}${Math.abs(pawns).toFixed(1)}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
