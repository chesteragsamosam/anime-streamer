import type { PlaySettings } from "../../shared/types";
import type { UciScore } from "../engine/uci";

/**
 * Draw and resign decisions from Patricia's evaluations. Pure functions, so
 * they are easy to test. Every score here is from Trixie's side: positive =
 * she's better.
 */

/** Big enough that any forced mate outranks any centipawn score. */
const MATE = 100_000;

/** One evaluation, taken when Trixie searched the position at `ply`. */
export interface EvalPoint {
  ply: number;
  score: number;
}

/** Folds a UCI score into one number: mate in 3 for her = 99 997, mated in 3 = -99 997. */
export function toScore(s: UciScore): number {
  if ("cp" in s) return s.cp;
  if (s.mate > 0) return MATE - s.mate;
  return -MATE - s.mate;
}

/**
 * Adds an evaluation, dropping any taken at or after this ply (left over from a
 * takeback), so the history always follows the game as it now stands.
 */
export function pushEval(history: readonly EvalPoint[], point: EvalPoint): EvalPoint[] {
  return [...history.filter((p) => p.ply < point.ply), point];
}

/** Her last `n` evaluations, if she has made that many. */
function lastN(history: readonly EvalPoint[], n: number): number[] | null {
  if (n < 1 || history.length < n) return null;
  return history.slice(-n).map((p) => p.score);
}

/** The game's move number (1, 2, 3 …) for a ply count. */
export const moveNumber = (ply: number) => Math.floor(ply / 2) + 1;

/**
 * Resign when she has been lost (down `resignCp` or facing mate) on each of her
 * last `resignStreak` moves. Not while the opponent is about to run out of time:
 * a human would hope for the flag too.
 */
export function shouldResign(
  history: readonly EvalPoint[],
  s: Pick<PlaySettings, "resign" | "resignCp" | "resignStreak">,
  opts: { opponentClockMs?: number } = {},
): boolean {
  if (!s.resign) return false;
  if (opts.opponentClockMs !== undefined && opts.opponentClockMs < 15_000) return false;
  const recent = lastN(history, s.resignStreak);
  return recent !== null && recent.every((x) => x <= -s.resignCp);
}

/**
 * Offer a draw when the position has been dead level (within ±`offerDrawCp`)
 * for her last `offerDrawStreak` moves, from move `offerDrawAfterMove` on, and
 * not again within `cooldownMoves` of her last offer.
 */
export function shouldOfferDraw(
  history: readonly EvalPoint[],
  s: Pick<PlaySettings, "offerDraws" | "offerDrawCp" | "offerDrawAfterMove" | "offerDrawStreak">,
  opts: { ply: number; lastOfferPly: number | null; cooldownMoves?: number },
): boolean {
  if (!s.offerDraws) return false;
  if (moveNumber(opts.ply) < s.offerDrawAfterMove) return false;
  const cooldownPlies = (opts.cooldownMoves ?? 10) * 2;
  if (opts.lastOfferPly !== null && opts.ply - opts.lastOfferPly < cooldownPlies) return false;
  const recent = lastN(history, s.offerDrawStreak);
  return recent !== null && recent.every((x) => Math.abs(x) <= s.offerDrawCp);
}

/**
 * Answer to the opponent's draw offer, from her latest evaluation:
 * "level" = within ±`drawAcceptCp`; "worse" = level or worse for her.
 * With no evaluation yet (the offer came before her first move) she plays on.
 */
export function shouldAcceptDraw(history: readonly EvalPoint[], s: Pick<PlaySettings, "draws" | "drawAcceptCp">): boolean {
  if (s.draws === "never") return false;
  const last = history.at(-1)?.score;
  if (last === undefined) return false;
  return s.draws === "level" ? Math.abs(last) <= s.drawAcceptCp : last <= s.drawAcceptCp;
}
