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
