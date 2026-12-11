import type { GameView } from "../../shared/types";
import type { Side } from "./judge";

/**
 * Lichess fair play for a stream the opponent may be watching. While a game is on, nothing that
 * is said or shown may help either side find a move:
 * - only moves already played are explained, and a bad move only once the board has punished it
 *   (features.ts settledAt), so a blunder is never announced while it can still be exploited;
 * - never the best move, a threat, a hanging piece or a line for the position on the board;
 * - an engine score only for the position Trixie last moved in (what the overlay's eval bar
 *   already shows), never one that judges her newest move or her opponent's before she answers;
 * - after the game everything is fair: better moves, missed chances, forced mates.
 * Pure functions.
 */

/** Who plays move `ply` (1-based) when `first` moves first. */
export const moverOf = (ply: number, first: Side): Side => (ply % 2 === 1 ? first : first === "white" ? "black" : "white");

/**
 * The position (0 = the start) whose score may be told live: the one Trixie last moved in, like
 * the eval bar. Null before she has moved.
 */
export function settledPosition(moves: number, trixie: Side, first: Side): number | null {
  for (let ply = moves; ply >= 1; ply--) if (moverOf(ply, first) === trixie) return ply - 1;
  return null;
}

/** SAN-looking tokens: piece moves, pawn captures, promotions, castling. (Bare squares can't be told from a pawn move, so they aren't moves here.) */
const SAN = /(?<![\w-])(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][18]=[QRBN]|O-O(?:-O)?)[+#]?(?![\w-])/g;
/** A UCI move ("e2e4", "e7e8q"). */
const UCI = /(?<![\w-])[a-h][1-8][a-h][1-8][qrbn]?(?![\w-])/;
const bare = (san: string) => san.replace(/[+#!?]+$/g, "");

/** Telling someone what to play, or naming a threat on the board. */
const ADVICE = [
  /\bbest move\b/i,
  /\b(?:should|must|could|can|need(?:s)? to|ha(?:s|ve) to|gotta|ought to|better)\s+(?:just\s+)?(?:play|take|capture|grab|push|move|trade|sac(?:rifice)?|check|fork|pin|attack|go for)\b/i,
  /\b(?:watch out|look out|careful)\b/i,
  /\b(?:is|are|still)\s+hanging\b/i,
  /\b(?:threatens|threatening)\b/i,
];

/**
 * A Gemini line during a live game that could help a player: it names a move nobody played,
 * the best move, or gives advice. `played`: the game's SAN moves so far. Returns why, or null.
 */
export function liveMoveProblem(text: string, played: readonly string[]): string | null {
  const known = new Set(played.map(bare));
  for (const m of text.matchAll(SAN)) if (!known.has(bare(m[0]))) return `names a move that wasn't played (${m[0]})`;
  if (UCI.test(text)) return "names a move in engine notation";
  for (const re of ADVICE) if (re.test(text)) return "sounds like advice on what to play";
  return null;
}

/**
 * For any line Gemini writes (chat replies, her own talk): while a game is on, why it could help a
 * player (fair play), or null. Nothing is checked between games.
 */
export function fairPlayCheck(game: GameView | null, text: string): string | null {
  if (!game || (game.status !== "started" && game.status !== "created")) return null;
  return liveMoveProblem(text, game.moves);
}

const SQUARE_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8" };
/** "f7", "f-7", "f 7", "f seven": a square, however it's written. */
const SQUARE = /(?<![\w-])([a-h])[\s-]?([1-8]|one|two|three|four|five|six|seven|eight)(?![\w-])/gi;
/** Engine talk and numbers that read like a score. */
const ENGINE_TALK = /\b(?:engine|eval(?:uation)?s?|centipawns?|accuracy|best move|winning chances?|percent)\b|%|\b(?:plus|minus)\s+(?:\d|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const LINK = /(?:https?:\/\/|www\.|\b[\w-]+\.(?:com|org|net|tv|gg|io|co|ly)\b)/i;

/**
 * Checks Gemini's version of an explanation against the facts it was given (rephrase.ts): only
 * the allowed moves and squares, no other numbers, no engine talk, no advice, no links.
 * Returns why it's refused, or null.
 */
export function rephraseProblem(text: string, allow: { san: readonly string[]; squares: readonly string[]; numbers?: readonly number[] }): string | null {
  if (!text.trim()) return "nothing to say";
  if (text.length > 400) return "too long";
  if (LINK.test(text)) return "has a link";
  if (ENGINE_TALK.test(text)) return "engine talk or a score";
  const moves = new Set(allow.san.map(bare));
  for (const m of text.matchAll(SAN)) if (!moves.has(bare(m[0]))) return `names a move that isn't in the facts (${m[0]})`;
  if (UCI.test(text)) return "names a move in engine notation";
  const squares = new Set(allow.squares.map((s) => s.toLowerCase()));
  // Squares inside the allowed moves are fine; any other square is new information.
  let rest = text;
  for (const m of text.matchAll(SQUARE)) {
    const sq = `${m[1].toLowerCase()}${SQUARE_WORDS[m[2].toLowerCase()] ?? m[2]}`;
    if (!squares.has(sq)) return `names a square that isn't in the facts (${m[0]})`;
    rest = rest.replace(m[0], " ");
  }
  for (const m of text.matchAll(SAN)) rest = rest.replace(m[0], " ");
  // Audio tags are delivery, not facts.
  rest = rest.replace(/\[[^\]]*\]/g, " ");
  // The move numbers the facts are about (her review: "Move 7, ...").
  const numbers = new Set((allow.numbers ?? []).map(String));
  for (const m of rest.matchAll(/\d+/g)) if (!numbers.has(m[0])) return "has a number that isn't in the facts";
  for (const re of ADVICE) if (re.test(text)) return "sounds like advice on what to play";
  return null;
}
