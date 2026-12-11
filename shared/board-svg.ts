/**
 * The board drawn as one SVG (components/overlay/SvgBoard.tsx): everything is placed on an 8×8 grid
 * of user units, so squares, pieces, highlights and coordinates scale together and can't drift apart
 * at any size or zoom. This file is the pure part: reading the position, where a square sits for each
 * side, and which piece went where between two positions (so moves slide instead of jumping).
 */

export type Side = "white" | "black";
export type Role = "p" | "n" | "b" | "r" | "q" | "k";
export interface Piece {
  color: "w" | "b";
  role: Role;
}
/** A piece on the board with a stable id, so it can slide from one square to the next. */
export interface Placed extends Piece {
  id: string;
  square: string;
}

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
export const FILES = "abcdefgh";

/** The pieces of a FEN by square ("e4"). A bad FEN gives what it could read. */
export function readFen(fen: string | undefined): Map<string, Piece> {
  const out = new Map<string, Piece>();
  const rows = (fen || START_FEN).split(" ")[0].split("/");
  rows.slice(0, 8).forEach((row, i) => {
    const rank = 8 - i;
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
        continue;
      }
      const role = ch.toLowerCase();
      if (file < 8 && "pnbrqk".includes(role)) out.set(`${FILES[file]}${rank}`, { color: ch === role ? "b" : "w", role: role as Role });
      file++;
    }
  });
  return out;
}

/** Top-left corner of a square in board units (0–7 each way), seen from `side`. */
export function squareXY(square: string, side: Side): [number, number] {
  const f = FILES.indexOf(square[0]);
  const r = Number(square[1]) - 1;
  return side === "white" ? [f, 7 - r] : [7 - f, r];
}

/** The square at column x, row y (board units) seen from `side`. */
export function squareAt(x: number, y: number, side: Side): string {
  return side === "white" ? `${FILES[x]}${8 - y}` : `${FILES[7 - x]}${y + 1}`;
}

/** A light square? (a1 is dark.) */
export const isLight = (square: string) => (FILES.indexOf(square[0]) + Number(square[1])) % 2 === 0;

const dist = (a: string, b: string) => {
  const [ax, ay] = squareXY(a, "white");
  const [bx, by] = squareXY(b, "white");
  return (ax - bx) ** 2 + (ay - by) ** 2;
};

/**
 * Gives each piece of the new position an id: the same piece if it stayed put, the nearest piece of
 * the same kind that left its square if it moved (castling moves both king and rook), or a new id
 * (a promoted queen, a new game's extra pieces). Pieces with no place in the new position are `gone`
 * (captured, or the pawn that promoted), to fade out.
 */
export function matchPieces(prev: readonly Placed[], next: Map<string, Piece>, newId: () => string): { pieces: Placed[]; gone: Placed[] } {
  const left = new Set(prev);
  const pieces: Placed[] = [];
  const open: [string, Piece][] = [];
  for (const [square, p] of next) {
    const stayed = prev.find((q) => left.has(q) && q.square === square && q.color === p.color && q.role === p.role);
    if (stayed) {
      left.delete(stayed);
      pieces.push(stayed);
    } else open.push([square, p]);
  }
  for (const [square, p] of open) {
    let best: Placed | undefined;
    for (const q of left) if (q.color === p.color && q.role === p.role && (!best || dist(q.square, square) < dist(best.square, square))) best = q;
    if (best) left.delete(best);
    pieces.push({ id: best?.id ?? newId(), square, color: p.color, role: p.role });
  }
  return { pieces, gone: [...left] };
}

/** "e2e4" / "e7e8q" → ["e2", "e4"]. */
export function lastMoveSquares(uci?: string): string[] {
  return uci && /^[a-h][1-8][a-h][1-8]/.test(uci) ? [uci.slice(0, 2), uci.slice(2, 4)] : [];
}

/** The square of `side`'s king, if it's on the board. */
export function kingSquare(board: Map<string, Piece>, side: Side): string | undefined {
  const c = side === "white" ? "w" : "b";
  for (const [sq, p] of board) if (p.role === "k" && p.color === c) return sq;
  return undefined;
}
