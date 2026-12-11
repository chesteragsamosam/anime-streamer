/** Material on the board, worked out from a FEN, for the overlay's capture rows. */

export type PieceKind = "p" | "n" | "b" | "r" | "q";

const VALUE: Record<PieceKind, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START: Record<PieceKind, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
/** Most valuable first, the order the capture row is drawn in. */
export const PIECE_ORDER: PieceKind[] = ["q", "r", "b", "n", "p"];

export interface SideMaterial {
  /** Opponent pieces this side has taken, most valuable first. */
  captured: PieceKind[];
  /** Points ahead of the other side (0 when level or behind). */
  advantage: number;
}

/**
 * Counts pieces on the board. A side's captures are the opponent's pieces missing
 * from a normal starting set (so promoted pieces never show as captured), and the
 * advantage is the plain point difference (pawn 1, knight/bishop 3, rook 5, queen 9).
 */
export function material(fen: string | undefined): { white: SideMaterial; black: SideMaterial } {
  if (!fen) return { white: { captured: [], advantage: 0 }, black: { captured: [], advantage: 0 } };
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(" ")[0] ?? "") {
    const kind = ch.toLowerCase() as PieceKind;
    if (!(kind in VALUE)) continue;
    count[ch === kind ? "b" : "w"][kind]++;
  }
  const points = (side: "w" | "b") => PIECE_ORDER.reduce((sum, k) => sum + count[side][k] * VALUE[k], 0);
  const taken = (from: "w" | "b") => PIECE_ORDER.flatMap((k) => Array<PieceKind>(Math.max(0, START[k] - count[from][k])).fill(k));
  const diff = points("w") - points("b");
  return {
    white: { captured: taken("b"), advantage: Math.max(0, diff) },
    black: { captured: taken("w"), advantage: Math.max(0, -diff) },
  };
}

/** Each side's material in points (pawn 1, knight/bishop 3, rook 5, queen 9; kings 0). */
export function sidePoints(fen: string): { w: number; b: number } {
  const points = { w: 0, b: 0 };
  for (const ch of fen.split(" ")[0] ?? "") {
    const kind = ch.toLowerCase() as PieceKind;
    if (kind in VALUE) points[ch === kind ? "b" : "w"] += VALUE[kind];
  }
  return points;
}

/** Trixie's chance of winning in [0, 1] from a White-side score in centipawns (Lichess's curve). */
export function winChance(cpWhite: number, trixie: "white" | "black"): number {
  const cp = Math.max(-1000, Math.min(1000, trixie === "white" ? cpWhite : -cpWhite));
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

// ── Material imbalances, in words ("a queen for a rook") ────────────────────

const NAME: Record<PieceKind, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };
const COUNT = ["", "a", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** What one side has that the other has no match for: "a queen for a rook" is mine [q], theirs [r]. */
export interface Imbalance {
  /** `side`'s extra pieces, most valuable first. */
  mine: PieceKind[];
  /** The other side's extra pieces, most valuable first. */
  theirs: PieceKind[];
  /** Points ahead for `side` (negative: behind). */
  diff: number;
}

/**
 * The material imbalance from `side`'s view. Pieces of the same kind cancel out, and so do bishops
 * and knights (both minor pieces: a bishop for a knight is no imbalance worth a word). What's left
 * is what really differs: a queen for a rook, the exchange (a rook for a minor piece), a piece for
 * pawns.
 */
export function imbalance(fen: string, side: "white" | "black"): Imbalance {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(" ")[0] ?? "") {
    const kind = ch.toLowerCase() as PieceKind;
    if (kind in VALUE) count[ch === kind ? "b" : "w"][kind]++;
  }
  const us = side === "white" ? "w" : "b";
  const them = us === "w" ? "b" : "w";
  const net = Object.fromEntries(PIECE_ORDER.map((k) => [k, count[us][k] - count[them][k]])) as Record<PieceKind, number>;
  // A bishop against a knight is even: cancel minors of opposite kinds.
  if (net.b * net.n < 0) {
    const even = Math.min(Math.abs(net.b), Math.abs(net.n));
    net.b -= Math.sign(net.b) * even;
    net.n -= Math.sign(net.n) * even;
  }
  const extra = (sign: 1 | -1) => PIECE_ORDER.flatMap((k) => Array<PieceKind>(Math.max(0, sign * net[k])).fill(k));
  const p = sidePoints(fen);
  return { mine: extra(1), theirs: extra(-1), diff: p[us] - p[them] };
}

/** Both sides have something the other hasn't, and a piece is involved: "a queen for a rook", "a knight for two pawns". */
export const isMixed = (i: Imbalance) => i.mine.length > 0 && i.theirs.length > 0 && [...i.mine, ...i.theirs].some((p) => p !== "p");

/**
 * "a queen", "two pawns", "a rook and a pawn", "a rook, a knight and a pawn". `bare`: no article on
 * a single piece, to follow "my" or "their" ("my rook and two pawns").
 */
export function piecesList(pieces: readonly PieceKind[], bare = false): string {
  const parts = PIECE_ORDER.flatMap((k) => {
    const n = pieces.filter((p) => p === k).length;
    if (n === 0) return [];
    return [n === 1 ? (bare ? NAME[k] : `a ${NAME[k]}`) : `${COUNT[n] ?? n} ${NAME[k]}s`];
  });
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** The exchange: a rook against a bishop or a knight, nothing else. */
const isExchange = (more: readonly PieceKind[], less: readonly PieceKind[]) =>
  more.length === 1 && more[0] === "r" && less.length === 1 && (less[0] === "b" || less[0] === "n");

/**
 * The imbalance in Trixie's words, from her side: "I have a queen for a rook", "I'm down the
 * exchange: my rook for their bishop", "I'm down material: my knight for their two pawns",
 * "I'm up a knight". Null when the material is the same on both sides.
 */
export function imbalanceSpoken(i: Imbalance): string | null {
  const { mine, theirs, diff } = i;
  if (mine.length === 0 && theirs.length === 0) return null;
  if (theirs.length === 0) return `I'm up ${piecesList(mine)}`;
  if (mine.length === 0) return `I'm down ${piecesList(theirs)}`;
  if (diff > 0) return isExchange(mine, theirs) ? `I'm up the exchange: ${piecesList(mine)} for ${piecesList(theirs)}` : `I have ${piecesList(mine)} for ${piecesList(theirs)}`;
  if (diff < 0) {
    const what = `my ${piecesList(theirs, true)} for their ${piecesList(mine, true)}`;
    return isExchange(theirs, mine) ? `I'm down the exchange: ${what}` : `I'm down material: ${what}`;
  }
  return `material is even, but I have ${piecesList(mine)} for ${piecesList(theirs)}`;
}

/**
 * The imbalance about a side, for chat and the review: "White has a queen for a rook", "Black is up
 * a knight", "material is level". `who` names the side `i` is from.
 */
export function imbalanceAbout(i: Imbalance, who: string, other: string): string {
  const { mine, theirs, diff } = i;
  if (mine.length === 0 && theirs.length === 0) return "material is level";
  // Told from the side that's ahead (or has more pieces, when it's even).
  const [name, more, less] = diff > 0 || (diff === 0 && mine.length >= theirs.length) ? [who, mine, theirs] : [other, theirs, mine];
  if (less.length === 0) return `${name} is up ${piecesList(more)}`;
  return `${name} has ${piecesList(more)} for ${piecesList(less)}`;
}
