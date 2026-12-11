import { Chess, type Square } from "chess.js";
import { BIG_CHANGE } from "../../shared/feelings";
import { sidePoints, winChance } from "../../shared/material";
import type { EngineLine, UciScore } from "../engine/uci";

/**
 * Spots the big moments of a game from Patricia's own lines: sacrifices, brilliant moves
 * and blunders, hers and her opponent's. Pure functions, no I/O.
 *
 * Sacrifices use the rule of Patricia's analysis app (static/js/app.js, materialLoss): play the
 * engine's expected line from the position and compare the side to move's material after 3
 * and 5 plies with where it started. Down any material → a sacrifice; down more than 2 points
 * (a piece) → brilliant. The engine still picks that line, so the material is given up on
 * purpose, not just left hanging. Blunders are big drops in winning chances.
 */

/** The dialogue triggers this module can fire. */
export type Reaction =
  | "trixie_blunder"
  | "brilliant_move_or_tactic"
  | "trixie_sacrifice"
  | "opponent_blunder"
  | "opponent_sacrifice";

export interface Judgement {
  trigger: Reaction;
  /** What was seen, for the log. */
  why: string;
}

/** Material given up "more than 2" (a piece) makes a sacrifice brilliant, as in Patricia's app. */
export const BRILLIANT_LOSS = 2;
/** Up to this move number, a pawn given up is a normal gambit, not worth a comment. */
const GAMBIT_MOVES = 8;

/** Plays one UCI move (castling as e1g1). Throws on an illegal move. */
function play(chess: Chess, uci: string) {
  chess.move({ from: uci.slice(0, 2) as Square, to: uci.slice(2, 4) as Square, promotion: uci[4] });
}

/**
 * Patricia's app's rule: how much material the side to move in `fen` is down, 3 and 5 plies
 * into the line `pv`, compared with now (the larger of the two). 0 or less = nothing given up.
 * A line too short to reach ply 3 counts as no loss there; an illegal move ends the walk.
 */
export function materialLoss(fen: string, pv: readonly string[]): number {
  if (pv.length === 0) return 0;
  const us = fen.split(" ")[1] === "b" ? "b" : "w";
  const them = us === "w" ? "b" : "w";
  const imbalance = (f: string) => {
    const p = sidePoints(f);
    return p[us] - p[them];
  };
  const base = imbalance(fen);
  let at3 = base;
  let at5 = base;
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return 0;
  }
  for (let i = 0; i < Math.min(5, pv.length); i++) {
    try {
      play(chess, pv[i]);
    } catch {
      break;
    }
    if (i === 2) at3 = imbalance(chess.fen());
    if (i === 4) at5 = imbalance(chess.fen());
  }
  return Math.max(base - at3, base - at5);
}

/** A score as centipawns from the same side; a forced mate counts as ±10 000. */
const cp = (s: UciScore) => ("cp" in s ? s.cp : s.mate > 0 ? 10_000 : -10_000);
/** Winning chance (0–1) for the side the score is from (Lichess's curve, capped). */
export const chanceOf = (s: UciScore) => winChance(cp(s), "white");

const fmt = (s: UciScore) => ("cp" in s ? `${s.cp >= 0 ? "+" : ""}${s.cp}` : `mate ${s.mate}`);
const moveNumber = (fen: string) => Number(fen.split(" ")[5]) || 1;
/** A pawn given up in the opening is just a gambit. */
const quietGambit = (loss: number, fen: string) => loss <= 1 && moveNumber(fen) <= GAMBIT_MOVES;

export interface OwnMoveInput {
  /** The position she is moving in. */
  fen: string;
  /** Line 1 of her search: the best move, from her side. */
  best: EngineLine;
  /** The line she plays (Patricia's weakened mode doesn't always play line 1). */
  chosen: EngineLine;
}

/** Her move, judged before she plays it. */
export function judgeOwnMove({ fen, best, chosen }: OwnMoveInput): Judgement | null {
  // The mating move is left to the game-over lines.
  if ("mate" in chosen.score && chosen.score.mate === 1) return null;
  const drop = chanceOf(best.score) - chanceOf(chosen.score);
  if (drop >= BIG_CHANGE) {
    return { trigger: "trixie_blunder", why: `played ${chosen.pv[0]} (${fmt(chosen.score)}) over ${best.pv[0]} (${fmt(best.score)})` };
  }
  const loss = materialLoss(fen, chosen.pv);
  if (loss <= 0 || quietGambit(loss, fen)) return null;
  const why = `${chosen.pv[0]} gives up ${loss} (line ${chosen.pv.slice(0, 5).join(" ")}, ${fmt(chosen.score)})`;
  return { trigger: loss > BRILLIANT_LOSS ? "brilliant_move_or_tactic" : "trixie_sacrifice", why };
}

export interface OpponentMoveInput {
  /** The position before their move. */
  fenBefore: string;
  /** Their move, UCI. */
  move: string;
  /** Line 1 of her search after their move, from her side. */
  bestNow: EngineLine;
  /** The score of the move she played last time, from her side, if she searched the move before. */
  prevChosen?: UciScore;
}

/** The opponent's last move, judged when her search after it finishes. */
export function judgeOpponentMove({ fenBefore, move, bestNow, prevChosen }: OpponentMoveInput): Judgement | null {
  if (prevChosen) {
    const swing = chanceOf(bestNow.score) - chanceOf(prevChosen);
    const why = `${move}: ${fmt(prevChosen)} → ${fmt(bestNow.score)}`;
    if (swing >= BIG_CHANGE) return { trigger: "opponent_blunder", why };
    // She expected better: her own last move was the mistake, and she has just seen it.
    if (swing <= -BIG_CHANGE) return { trigger: "trixie_blunder", why: `realised after ${why}` };
  }
  // Their line: their move, then what she expects to happen.
  const loss = materialLoss(fenBefore, [move, ...bestNow.pv]);
  if (loss <= 0 || quietGambit(loss, fenBefore)) return null;
  return { trigger: "opponent_sacrifice", why: `${move} gives up ${loss} (line ${[move, ...bestNow.pv].slice(0, 5).join(" ")})` };
}

/** Which reaction wins when both moves are worth one: the earlier in this list. */
const RANK: ((j: Judgement, own: boolean) => boolean)[] = [
  (j, own) => own && j.trigger === "trixie_blunder",
  (j) => j.trigger === "brilliant_move_or_tactic",
  (j) => j.trigger === "opponent_blunder",
  (j, own) => !own && j.trigger === "trixie_blunder",
  (j) => j.trigger === "trixie_sacrifice",
  (j) => j.trigger === "opponent_sacrifice",
];

/** At most one reaction per turn: the most important of the two. */
export function pickReaction(own: Judgement | null, opponent: Judgement | null): Judgement | null {
  for (const matches of RANK) {
    if (own && matches(own, true)) return own;
    if (opponent && matches(opponent, false)) return opponent;
  }
  return null;
}
