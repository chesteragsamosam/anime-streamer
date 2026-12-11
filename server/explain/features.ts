import { Chess, type Color as ChessColor, type Move, type PieceSymbol, type Square } from "chess.js";
import { moveEvents } from "../lichess/move-events";
import type { LastMove } from "../lichess/game-state";
import type { Side } from "./judge";

/**
 * Chess facts behind an explanation, found by playing Stockfish's line on a real board (chess.js):
 * what a bad move lost and how (a piece left hanging, a fork, a pin…), and the material count.
 * Pure functions; nothing here talks to the engine.
 */

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME: Record<PieceSymbol, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

/** How far into a line material is counted (plies). Long enough for a fork and its capture. */
const LINE_PLIES = 10;
/** A loss that only sticks deeper in the line than this isn't what made the move bad. */
const MAX_LOSS_PLY = 7;

const colorOf = (c: ChessColor): Side => (c === "w" ? "white" : "black");
export const other = (s: Side): Side => (s === "white" ? "black" : "white");

/** One move of a line, played on a board. */
export interface Step {
  san: string;
  uci: string;
  color: Side;
  piece: PieceSymbol;
  from: Square;
  to: Square;
  /** The piece it took, and where that piece stood (differs from `to` only en passant). */
  captured?: PieceSymbol;
  capturedOn?: Square;
  /** The position before this move. */
  before: string;
}

function toStep(m: Move, before: string): Step {
  const capturedOn = m.captured ? ((m.flags.includes("e") ? `${m.to[0]}${m.from[1]}` : m.to) as Square) : undefined;
  return {
    san: m.san,
    uci: `${m.from}${m.to}${m.promotion ?? ""}`,
    color: colorOf(m.color),
    piece: m.piece,
    from: m.from,
    to: m.to,
    captured: m.captured,
    capturedOn,
    before,
  };
}

/** Plays one UCI move (castling as e1g1). Null when it isn't legal. */
export function playUci(chess: Chess, uci: string): Step | null {
  const before = chess.fen();
  try {
    const m = chess.move({ from: uci.slice(0, 2) as Square, to: uci.slice(2, 4) as Square, promotion: uci[4] });
    return toStep(m, before);
  } catch {
    return null;
  }
}

/** Plays the line from `fen`, at most `max` moves; stops at the first illegal one. */
export function walk(fen: string, uci: readonly string[], max = uci.length): Step[] {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }
  const out: Step[] = [];
  for (const m of uci.slice(0, max)) {
    const step = playUci(chess, m);
    if (!step) break;
    out.push(step);
  }
  return out;
}

/** The position after a step. */
export function fenAfter(step: Step): string {
  const chess = new Chess(step.before);
  playUci(chess, step.uci);
  return chess.fen();
}

/** The step as move-events.ts wants it. */
const lastMove = (s: Step): LastMove => {
  const chess = new Chess(s.before);
  const m = chess.move({ from: s.from, to: s.to, promotion: s.uci[4] });
  return { piece: m.piece, color: s.color, san: m.san, flags: m.flags, promotion: m.promotion, from: m.from, to: m.to, captured: m.captured };
};

export type Tactic = "royal fork" | "knight fork" | "fork" | "double check" | "discovered check" | "skewer" | "pin";

/** Most telling first. move-events.ts triggers from the mover's side ("my_…"). */
const TACTICS: [string, Tactic][] = [
  ["my_royal_fork", "royal fork"],
  ["my_knight_fork", "knight fork"],
  ["my_fork", "fork"],
  ["my_double_check", "double check"],
  ["my_discovered_check", "discovered check"],
  ["my_skewer", "skewer"],
  ["my_pin", "pin"],
];

/** The tactic a move makes, if any (a fork, a pin, a skewer, a discovered or double check). */
export function tacticOf(step: Step): Tactic | undefined {
  try {
    const triggers = new Set(moveEvents(step.before, lastMove(step), step.color).map((e) => e.trigger));
    return TACTICS.find(([t]) => triggers.has(t))?.[1];
  } catch {
    return undefined;
  }
}

/** What a bad move cost, from Stockfish's best line after it. */
export interface LossFacts {
  /** Who made the bad move. */
  loser: Side;
  /** The loser's material balance (their points minus the other side's) before the bad move. */
  before: number;
  /**
   * Points of material the loser stays down, against before the bad move, from the victim's capture
   * to the end of the line (≥ 1): what is never won back.
   */
  net: number;
  /**
   * The loser's pieces taken, and the other side's pieces the loser took (the bad move included),
   * up to where the loss settles, even trades taken out, most valuable first: "a bishop for a pawn".
   */
  lost: PieceSymbol[];
  won: PieceSymbol[];
  /** The capture that makes the loss stick: from it to the end of the line the loser stays down. */
  victim: {
    piece: PieceSymbol;
    /** Where it was taken. */
    square: Square;
    /** Which move of the punishing line takes it (1 = the very next move). */
    at: number;
    /** That move, UCI and SAN. */
    uci: string;
    san: string;
    /** The piece that takes it. */
    by: PieceSymbol;
    /** Nothing of the loser's guarded its square after the bad move. */
    undefended: boolean;
  };
  /** The punishing line, UCI, up to and including that capture. */
  line: string[];
  /** The punishing line's first move was a tactic (only when the victim falls later, not at once). */
  tactic?: Tactic;
}

/** The loser's material minus the other side's (points). */
function balance(fen: string, loser: Side): number {
  let w = 0;
  let b = 0;
  for (const ch of fen.split(" ")[0] ?? "") {
    const kind = ch.toLowerCase() as PieceSymbol;
    if (!(kind in VALUE)) continue;
    if (ch === kind) b += VALUE[kind];
    else w += VALUE[kind];
  }
  return loser === "white" ? w - b : b - w;
}

/** Takes out even trades (a bishop for a knight, a rook for a rook): what's left is the real loss. */
export function cancelTrades(lost: readonly PieceSymbol[], won: readonly PieceSymbol[]): { lost: PieceSymbol[]; won: PieceSymbol[] } {
  const byValue = (a: PieceSymbol, b: PieceSymbol) => VALUE[b] - VALUE[a];
  const l = [...lost].sort(byValue);
  const w = [...won].sort(byValue);
  for (let i = 0; i < l.length; ) {
    const j = w.findIndex((p) => VALUE[p] === VALUE[l[i]]);
    if (j >= 0) {
      l.splice(i, 1);
      w.splice(j, 1);
    } else i++;
  }
  return { lost: l, won: w };
}

/**
 * What `move` (UCI, played in `fenBefore`) cost, if Stockfish's best reply line `refutation`
 * (UCI, from the position after the move) wins material: null when it doesn't (the move may still
 * be bad, for reasons a material count can't tell).
 */
export function lossFacts(fenBefore: string, move: string, refutation: readonly string[]): LossFacts | null {
  let chess: Chess;
  try {
    chess = new Chess(fenBefore);
  } catch {
    return null;
  }
  const bad = playUci(chess, move);
  if (!bad) return null;
  const loser = bad.color;
  const fenAfterBad = chess.fen();
  const all = walk(fenAfterBad, refutation);
  // Count to LINE_PLIES, and on through a capture sequence that is still going.
  let end = Math.min(all.length, LINE_PLIES);
  while (end < all.length && all[end - 1]?.captured) end++;
  const steps = all.slice(0, end);
  if (steps.length === 0) return null;

  const start = balance(fenBefore, loser);
  // down[i]: how far the loser is behind after move i of the line; stuck[i]: the least of that
  // from move i to the end (what they never win back).
  const down = steps.map((s) => start - balance(fenAfter(s), loser));
  const stuck = [...down];
  for (let i = stuck.length - 2; i >= 0; i--) stuck[i] = Math.min(stuck[i], stuck[i + 1]);
  // The loss is made by one of the punishing side's early captures: the first one after which the
  // loser stays down within a pawn of the most any of them keeps. So a pawn won later in the line
  // doesn't hide the piece that fell first, and a piece traded back doesn't count.
  const captures = steps.flatMap((s, i) => (i < MAX_LOSS_PLY && s.captured && s.capturedOn && s.color !== loser ? [i] : []));
  const most = Math.max(0, ...captures.map((i) => stuck[i]));
  if (most < 1) return null;
  const k = captures.find((i) => stuck[i] >= Math.max(1, most - 1))!;
  const sticks = steps[k];
  // Both set: `captures` only holds captures.
  const victimPiece = sticks.captured!;
  const victimSquare = sticks.capturedOn!;
  const net = stuck[k];
  // Count the pieces up to where the loser is first down by exactly what sticks.
  let settle = k;
  while (down[settle] > net) settle++;

  const lostAll: PieceSymbol[] = [];
  const wonAll: PieceSymbol[] = bad.captured ? [bad.captured] : [];
  for (const s of steps.slice(0, settle + 1)) if (s.captured) (s.color === loser ? wonAll : lostAll).push(s.captured);
  const { lost, won } = cancelTrades(lostAll, wonAll);
  return {
    loser,
    before: start,
    net,
    lost,
    won,
    victim: {
      piece: victimPiece,
      square: victimSquare,
      at: k + 1,
      uci: sticks.uci,
      san: sticks.san,
      by: sticks.piece,
      undefended: new Chess(fenAfterBad).attackers(victimSquare, loser === "white" ? "w" : "b").length === 0,
    },
    line: steps.slice(0, k + 1).map((s) => s.uci),
    tactic: k > 0 ? tacticOf(steps[0]) : undefined,
  };
}

/** Material the mover of a line's first move gains along it (at most LINE_PLIES), in points. Null for an empty line. */
function lineGain(fen: string, line: readonly string[]): number | null {
  const steps = walk(fen, line, LINE_PLIES);
  if (steps.length === 0) return null;
  const mover = steps[0].color;
  return balance(fenAfter(steps.at(-1)!), mover) - balance(fen, mover);
}

/**
 * What the mover could have won with Stockfish's best line `best` from `fen` (after the game:
 * "it missed a free bishop"), against the line the game took: `played` (the move played, then
 * Stockfish's best reply line). Null when the best line wins less than two points more, or
 * doesn't win material itself (then it was only a smaller loss).
 */
export function missedGain(fen: string, best: readonly string[], played: readonly string[] = []): { gain: number; won: PieceSymbol[]; lost: PieceSymbol[] } | null {
  const steps = walk(fen, best, LINE_PLIES);
  if (steps.length === 0) return null;
  const mover = steps[0].color;
  const own = lineGain(fen, best) ?? 0;
  const gain = own - (played.length ? (lineGain(fen, played) ?? 0) : 0);
  // A missed win is one the better line really wins, not just a smaller loss than the game's.
  if (gain < 2 || own < 2) return null;
  const wonAll: PieceSymbol[] = [];
  const lostAll: PieceSymbol[] = [];
  for (const s of steps) if (s.captured) (s.color === mover ? wonAll : lostAll).push(s.captured);
  const { lost, won } = cancelTrades(wonAll, lostAll);
  // From the mover's side: `lost` above is what they'd have won.
  const worth = (list: PieceSymbol[]) => list.reduce((sum, p) => sum + VALUE[p], 0);
  if (worth(lost) - worth(won) < 2) return null;
  return { gain, won: lost, lost: won };
}

/** When and how the board punished a bad move: see settledAt. */
export interface Settled {
  /** Which move after the bad one took the piece (1 = at once). */
  capture: number;
  /** How many moves after the bad one the loss was sure (the capture, or the loser's answer to it). */
  settled: number;
}

/**
 * Whether the board really punished the bad move, so it can be told live (fair play: a bad move is
 * only explained once it was punished). `actual`: the moves played after the bad move, UCI.
 * Settled when the punishing side took the piece that fell in Stockfish's line, on its square:
 * - at once, by the line's own move, or by any move if nothing guarded it;
 * - by playing the line's moves up to the capture (the loser's replies may differ);
 * - or some other way, within a move of the line: then once the loser has answered and is still
 *   down by the loss (no recapture).
 * Null: not yet, or not like that.
 */
export function settledAt(facts: LossFacts, fenAfterBad: string, actual: readonly string[]): Settled | null {
  const { victim } = facts;
  const played = walk(fenAfterBad, actual.slice(0, victim.at + 2));
  const takes = (s: Step | undefined) => Boolean(s && s.color !== facts.loser && s.captured === victim.piece && s.capturedOn === victim.square);
  if (takes(played[0]) && ((victim.at === 1 && played[0].uci === victim.uci) || victim.undefended)) return { capture: 1, settled: 1 };
  if (victim.at > 1 && takes(played[victim.at - 1]) && facts.line.every((m, i) => i % 2 === 1 || played[i]?.uci === m)) {
    return { capture: victim.at, settled: victim.at };
  }
  for (let i = 0; i + 1 < played.length; i++) {
    if (!takes(played[i])) continue;
    const down = facts.before - balance(fenAfter(played[i + 1]), facts.loser);
    // The same story within a pawn (a knight taking the queen instead of the line's other knight).
    return down >= Math.max(2, facts.net - 1) ? { capture: i + 1, settled: i + 2 } : null;
  }
  return null;
}

/** Material in words, from `side`'s view: "up a pawn", "down the exchange", "level". */
export function materialWords(fen: string, side: Side): { diff: number; words: string } {
  const diff = balance(fen, side);
  const a = Math.abs(diff);
  if (a === 0) return { diff, words: "level" };
  const amount =
    a === 1 ? "a pawn" : a === 2 ? "two pawns" : a === 3 ? "a piece" : a === 4 ? "a piece and a pawn" : a === 5 ? "a rook" : a === 9 ? "a queen" : `${a} points`;
  return { diff, words: `${diff > 0 ? "up" : "down"} ${amount}` };
}

/** The bishop pair: two bishops against fewer. */
export function bishopPair(fen: string): Side | null {
  const board = fen.split(" ")[0] ?? "";
  const w = (board.match(/B/g) ?? []).length;
  const b = (board.match(/b/g) ?? []).length;
  if (w >= 2 && b < 2) return "white";
  if (b >= 2 && w < 2) return "black";
  return null;
}

const COUNT = ["", "a", "two", "three", "four", "five", "six", "seven", "eight"];

/** "a bishop", "a knight for two pawns", "a rook and a knight"… (at most two kinds of piece a side, most valuable first). */
export function piecesWords(lost: readonly PieceSymbol[], won: readonly PieceSymbol[]): string {
  const list = (ps: readonly PieceSymbol[]) => {
    const counts = new Map<PieceSymbol, number>();
    for (const p of ps) if (p !== "k") counts.set(p, (counts.get(p) ?? 0) + 1);
    const names = [...counts]
      .sort(([a], [b]) => VALUE[b] - VALUE[a])
      .slice(0, 2)
      .map(([p, n]) => (n === 1 ? `a ${PIECE_NAME[p]}` : `${COUNT[n] ?? n} ${PIECE_NAME[p]}s`));
    return names.length <= 1 ? (names[0] ?? "") : `${names[0]} and ${names[1]}`;
  };
  const gave = list(lost);
  const got = list(won);
  return got ? `${gave} for ${got}` : gave;
}

/** "knight to f3", "bishop takes e5", "castling short", "pawn to e8, making a queen". Check signs aren't said. */
export function moveWords(san: string): string {
  const s = san.replace(/[+#!?]+$/g, "");
  if (s === "O-O") return "castling short";
  if (s === "O-O-O") return "castling long";
  const m = /^([KQRBN])?([a-h]?[1-8]?)(x?)([a-h][1-8])(?:=([QRBN]))?$/.exec(s);
  if (!m) return san;
  const piece = m[1] ? PIECE_NAME[m[1].toLowerCase() as PieceSymbol] : "pawn";
  const promo = m[5] ? `, making a ${PIECE_NAME[m[5].toLowerCase() as PieceSymbol]}` : "";
  return `${piece} ${m[3] ? "takes" : "to"} ${m[4]}${promo}`;
}

/** "21.Bc4" / "21...Bxf3": SAN with its move number, from the position it was played in. */
export function numbered(fenBefore: string, san: string): string {
  const parts = fenBefore.split(" ");
  const n = Number(parts[5]) || 1;
  return parts[1] === "b" ? `${n}...${san}` : `${n}.${san}`;
}
