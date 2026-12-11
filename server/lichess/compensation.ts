import { Chess, type Square } from "chess.js";
import { imbalance, imbalanceSpoken, type Imbalance } from "../../shared/material";
import type { UciScore } from "../engine/uci";

/**
 * "I'm down the exchange: my rook for their bishop, but my position is better." When she plays on
 * a material deficit because her engine likes her position (a sacrifice that worked, or one she's
 * still cashing in), she says so as she moves. Pure: no I/O.
 *
 * Fair play: the judgement is Patricia's (her own engine, not outside help) about the position
 * she's moving in, which the overlay's eval bar shows once she has moved; and the material is on
 * the board for everyone to count.
 */

/** Down at least this many points (the exchange) before it's worth a word. */
export const DOWN_AT_LEAST = 2;
/** Her engine's score, from her side: from here her position counts as better… */
export const BETTER_CP = 60;
/** …and from here as much better. */
export const MUCH_BETTER_CP = 250;
/**
 * Plies of her line after her move the deficit must last (her opponent's reply and her next move),
 * so she never says it in the middle of a trade she's about to win back.
 */
const HOLD_PLIES = 2;

export interface CompensationInput {
  /** The position she is moving in. */
  fen: string;
  /** Her side. */
  side: "white" | "black";
  /** The line she plays, from her move on (UCI). */
  pv: readonly string[];
  /** Her engine's score for it, from her side. */
  score: UciScore;
}

/** What she says, and a key for the material situation (said once per game for each). */
export interface Compensation {
  text: string;
  key: string;
}

/** Plays UCI moves; null if one can't be played. */
function after(fen: string, moves: readonly string[]): string | null {
  try {
    const chess = new Chess(fen);
    for (const m of moves) chess.move({ from: m.slice(0, 2) as Square, to: m.slice(2, 4) as Square, promotion: m[4] });
    return chess.fen();
  } catch {
    return null;
  }
}

const keyOf = (i: Imbalance) => `${i.mine.join("")}/${i.theirs.join("")}`;

export function compensation({ fen, side, pv, score }: CompensationInput): Compensation | null {
  if (pv.length === 0) return null;
  const cp = "cp" in score ? score.cp : score.mate > 0 ? Infinity : -Infinity;
  if (cp < BETTER_CP) return null;
  const moved = after(fen, pv.slice(0, 1));
  if (!moved) return null;
  const now = imbalance(moved, side);
  if (now.diff > -DOWN_AT_LEAST) return null;
  // Still down a few moves into her line: a real deficit, not a recapture on its way.
  const later = after(moved, pv.slice(1, 1 + HOLD_PLIES));
  if (later && imbalance(later, side).diff > -DOWN_AT_LEAST) return null;
  const words = imbalanceSpoken(now);
  if (!words) return null;
  const how = cp >= MUCH_BETTER_CP ? "my position is much better" : "my position is better";
  return { text: `${words[0].toUpperCase()}${words.slice(1)}, but ${how}.`, key: keyOf(now) };
}
