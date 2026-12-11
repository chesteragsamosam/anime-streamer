import { Chess, type PieceSymbol, type Square } from "chess.js";
import { fenAfter, walk } from "./features";
import type { Side } from "./judge";

/**
 * Human chess ideas found on the board (chess.js), for moves Stockfish didn't like for a reason a
 * material count can't show: a weakened king, doubled or isolated pawns, a passed pawn given away,
 * a battery or an open file handed over, the bishop pair given up, lost development time.
 *
 * Stockfish gives a score and a line, never a reason, so these are our own rules. To stay honest,
 * a reason is only given when the position a few moves into the played line is clearly worse in
 * that way than a few moves into Stockfish's better line, and (for the king) when the line really
 * goes for the king. Used after the game only (fair play: during a game, describing the board's
 * weaknesses could point the way). Pure functions.
 */

export type Positional =
  /** The mover's king lost its pawn cover (`file`: a file next to it that opened). */
  | { kind: "king"; file?: string }
  /** The mover's pawn on `square` was left with no pawns beside it. */
  | { kind: "isolated"; square: Square }
  /** The mover got two pawns on `file`. */
  | { kind: "doubled"; file: string }
  /** The other side got a passed pawn on `square`. */
  | { kind: "passed"; square: Square }
  /** The other side lined up two pieces: on `file`, or (no file) a diagonal aimed at the mover's king. */
  | { kind: "battery"; pieces: string; file?: string }
  /** The other side's rook took the open `file`. */
  | { kind: "open_file"; file: string }
  /** The mover gave up the bishop pair. */
  | { kind: "bishop_pair" }
  /** Early in the game, the move didn't develop while pieces were still at home. */
  | { kind: "development" };

type Color = "w" | "b";
interface Piece {
  type: PieceSymbol;
  color: Color;
  /** 0–7 = a–h. */
  file: number;
  /** 0–7 = 1st–8th rank. */
  rank: number;
}

const FILES = "abcdefgh";
const sq = (file: number, rank: number) => `${FILES[file]}${rank + 1}` as Square;
const opp = (c: Color): Color => (c === "w" ? "b" : "w");
const colorOf = (s: Side): Color => (s === "white" ? "w" : "b");

function piecesOf(fen: string): Piece[] {
  const out: Piece[] = [];
  const rows = new Chess(fen).board();
  rows.forEach((row, i) => row.forEach((p, file) => p && out.push({ type: p.type, color: p.color, file, rank: 7 - i })));
  return out;
}

/** Pawn structure: files with two or more pawns, isolated pawns, passed pawns. */
export function pawnStructure(fen: string, side: Side): { doubled: string[]; isolated: Square[]; passed: Square[] } {
  const c = colorOf(side);
  const all = piecesOf(fen).filter((p) => p.type === "p");
  const mine = all.filter((p) => p.color === c);
  const theirs = all.filter((p) => p.color !== c);
  const perFile = (f: number) => mine.filter((p) => p.file === f).length;
  const ahead = (p: Piece, q: Piece) => (c === "w" ? q.rank > p.rank : q.rank < p.rank);
  return {
    doubled: [...new Set(mine.map((p) => p.file))].filter((f) => perFile(f) >= 2).map((f) => FILES[f]),
    isolated: mine.filter((p) => !perFile(p.file - 1) && !perFile(p.file + 1)).map((p) => sq(p.file, p.rank)),
    passed: mine.filter((p) => !theirs.some((q) => Math.abs(q.file - p.file) <= 1 && ahead(p, q))).map((p) => sq(p.file, p.rank)),
  };
}

/** The king's pawn cover: own pawns one or two squares in front of it (one per file), and the files beside it with no own pawn. */
export function kingCover(fen: string, side: Side): { king: Square | null; shield: number; open: string[] } {
  const c = colorOf(side);
  const ps = piecesOf(fen);
  const k = ps.find((p) => p.type === "k" && p.color === c);
  if (!k) return { king: null, shield: 0, open: [] };
  const dir = c === "w" ? 1 : -1;
  const files = [k.file - 1, k.file, k.file + 1].filter((f) => f >= 0 && f < 8);
  const pawns = ps.filter((p) => p.type === "p" && p.color === c);
  const shield = files.filter((f) => pawns.some((p) => p.file === f && (p.rank === k.rank + dir || p.rank === k.rank + 2 * dir))).length;
  const open = files.filter((f) => !pawns.some((p) => p.file === f)).map((f) => FILES[f]);
  return { king: sq(k.file, k.rank), shield, open };
}

/**
 * Batteries: two rooks, or queen and rook, on a file with nothing between them and no own pawn on
 * it; queen and bishop on a diagonal with nothing between, aimed at the enemy king.
 */
export function batteries(fen: string, side: Side): { pieces: string; file?: string }[] {
  const c = colorOf(side);
  const ps = piecesOf(fen);
  const at = (f: number, r: number) => ps.find((p) => p.file === f && p.rank === r);
  const out: { pieces: string; file?: string }[] = [];
  for (let f = 0; f < 8; f++) {
    if (ps.some((p) => p.type === "p" && p.color === c && p.file === f)) continue;
    const heavy = ps.filter((p) => p.color === c && p.file === f && (p.type === "r" || p.type === "q")).sort((a, b) => a.rank - b.rank);
    for (let i = 0; i + 1 < heavy.length; i++) {
      const [a, b] = [heavy[i], heavy[i + 1]];
      if (a.type === "q" && b.type === "q") continue;
      if (ps.some((p) => p.file === f && p.rank > a.rank && p.rank < b.rank)) continue;
      out.push({ pieces: a.type === "r" && b.type === "r" ? "two rooks" : "queen and rook", file: FILES[f] });
      break;
    }
  }
  const enemyKing = ps.find((p) => p.type === "k" && p.color === opp(c));
  const queen = ps.find((p) => p.type === "q" && p.color === c);
  if (queen && enemyKing) {
    for (const b of ps.filter((p) => p.type === "b" && p.color === c)) {
      const df = Math.sign(queen.file - b.file);
      const dr = Math.sign(queen.rank - b.rank);
      if (Math.abs(queen.file - b.file) !== Math.abs(queen.rank - b.rank)) continue;
      // Nothing between them; then follow the line past the front piece toward the king.
      let blocked = false;
      for (let f = b.file + df, r = b.rank + dr; f !== queen.file; f += df, r += dr) if (at(f, r)) blocked = true;
      if (blocked) continue;
      for (const [front, back] of [
        [queen, b],
        [b, queen],
      ] as const) {
        const sf = Math.sign(front.file - back.file);
        const sr = Math.sign(front.rank - back.rank);
        for (let f = front.file + sf, r = front.rank + sr; f >= 0 && f < 8 && r >= 0 && r < 8; f += sf, r += sr) {
          if (Math.max(Math.abs(f - enemyKing.file), Math.abs(r - enemyKing.rank)) <= 1) {
            out.push({ pieces: "queen and bishop" });
            break;
          }
          const p = at(f, r);
          if (p && p.color === c) break;
        }
      }
    }
  }
  return out.filter((x, i) => out.findIndex((y) => y.pieces === x.pieces && y.file === x.file) === i);
}

/** Files with no pawns at all that one of `side`'s rooks stands on. */
export function rooksOnOpenFiles(fen: string, side: Side): string[] {
  const c = colorOf(side);
  const ps = piecesOf(fen);
  const open = (f: number) => !ps.some((p) => p.type === "p" && p.file === f);
  return [...new Set(ps.filter((p) => p.type === "r" && p.color === c && open(p.file)).map((p) => FILES[p.file]))];
}

const HOME: Record<Color, Square[]> = { w: ["b1", "c1", "f1", "g1"], b: ["b8", "c8", "f8", "g8"] };

/** Knights and bishops still on their starting squares. */
export function undeveloped(fen: string, side: Side): number {
  const c = colorOf(side);
  return piecesOf(fen).filter((p) => p.color === c && (p.type === "n" || p.type === "b") && HOME[c].includes(sq(p.file, p.rank))).length;
}

const bishops = (fen: string, side: Side) => piecesOf(fen).filter((p) => p.type === "b" && p.color === colorOf(side)).length;

/** How far ahead (plies after the move) the two lines are compared. */
const HORIZON = 4;

/**
 * Why `played` (UCI, from `fenBefore`) was worse than Stockfish's line `best` (from `fenBefore`,
 * best move first), in human terms, given Stockfish's reply line `refutation` (from the position
 * after `played`). Null when no clear reason shows: then it's just "a mistake".
 */
export function positionalReason(fenBefore: string, played: string, best: readonly string[], refutation: readonly string[]): Positional | null {
  if (!best.length || best[0] === played) return null;
  const bad = walk(fenBefore, [played, ...refutation].slice(0, HORIZON + 1));
  const good = walk(fenBefore, best.slice(0, HORIZON + 1));
  const n = Math.min(bad.length, good.length);
  if (n === 0) return null;
  const mover = bad[0].color;
  const other: Side = mover === "white" ? "black" : "white";
  const badFen = fenAfter(bad[n - 1]);
  const goodFen = fenAfter(good[n - 1]);

  // The king: less cover than in the better line, and either the move itself pushed a pawn away
  // from her castled king, or the line goes for the king.
  const kb = kingCover(badFen, mover);
  const kg = kingCover(goodFen, mover);
  const newlyOpen = kb.open.filter((f) => !kg.open.includes(f));
  const k0 = kingCover(fenBefore, mover);
  if (k0.king && kb.shield < kg.shield) {
    const kf = FILES.indexOf(k0.king[0]);
    const castled = kf <= 2 || kf >= 5;
    const shieldPush = bad[0].piece === "p" && Math.abs(FILES.indexOf(bad[0].from[0]) - kf) <= 1 && kingCover(fenAfter(bad[0]), mover).shield < k0.shield;
    if (castled && shieldPush) return { kind: "king", ...(newlyOpen.length ? { file: newlyOpen[0] } : {}) };
  }
  if (kb.king && (kb.shield < kg.shield || newlyOpen.length)) {
    const kf = FILES.indexOf(kb.king[0]);
    const kr = Number(kb.king[1]) - 1;
    const pressure = bad.slice(1).some((s) => {
      if (s.color !== other) return false;
      if (s.san.includes("+")) return true;
      const f = FILES.indexOf(s.to[0]);
      const r = Number(s.to[1]) - 1;
      return Math.max(Math.abs(f - kf), Math.abs(r - kr)) <= 2;
    });
    if (pressure) return { kind: "king", ...(newlyOpen.length ? { file: newlyOpen[0] } : {}) };
  }

  // Pawn weaknesses count only when they're new, missing from the better line, and the played line
  // itself moved or took a pawn where it matters: not a side effect of other trades.
  const touched = new Set(bad.filter((s) => s.piece === "p" || s.captured === "p").flatMap((s) => [s.from[0], s.to[0]]));
  const near = (file: string) => [-1, 0, 1].some((d) => touched.has(FILES[FILES.indexOf(file) + d] ?? ""));
  const beside = (file: string) => [-1, 1].some((d) => touched.has(FILES[FILES.indexOf(file) + d] ?? ""));

  // A passed pawn for the other side.
  const passedBefore = pawnStructure(fenBefore, other).passed;
  const passedBad = pawnStructure(badFen, other).passed;
  const passedGood = pawnStructure(goodFen, other).passed;
  const newPassed = passedBad.filter((s) => !passedGood.includes(s) && !passedBefore.includes(s) && near(s[0]));
  if (newPassed.length && passedBad.length > passedGood.length) {
    const rank = (s: Square) => (other === "white" ? Number(s[1]) : 9 - Number(s[1]));
    return { kind: "passed", square: [...newPassed].sort((a, b) => rank(b) - rank(a))[0] };
  }

  // The mover's pawns: doubled, then isolated.
  const p0 = pawnStructure(fenBefore, mover);
  const pb = pawnStructure(badFen, mover);
  const pg = pawnStructure(goodFen, mover);
  const doubled = pb.doubled.find((f) => !pg.doubled.includes(f) && !p0.doubled.includes(f) && touched.has(f));
  if (doubled && pb.doubled.length > pg.doubled.length) return { kind: "doubled", file: doubled };
  const isolatedFiles = (list: Square[]) => new Set(list.map((s) => s[0]));
  const goodIso = isolatedFiles(pg.isolated);
  const iso0 = isolatedFiles(p0.isolated);
  const isolated = pb.isolated.find((s) => !goodIso.has(s[0]) && !iso0.has(s[0]) && beside(s[0]));
  if (isolated && isolatedFiles(pb.isolated).size > goodIso.size) return { kind: "isolated", square: isolated };

  // The other side's pieces: a battery, a rook on an open file.
  const bb = batteries(badFen, other);
  const bg = batteries(goodFen, other);
  const battery = bb.find((x) => !bg.some((y) => y.pieces === x.pieces && y.file === x.file));
  if (battery) return { kind: "battery", ...battery };
  const ob = rooksOnOpenFiles(badFen, other);
  const og = rooksOnOpenFiles(goodFen, other);
  const openFile = ob.find((f) => !og.includes(f));
  if (openFile) return { kind: "open_file", file: openFile };

  // The bishop pair, kept in the better line.
  if (bishops(fenBefore, mover) >= 2 && bishops(badFen, mover) < 2 && bishops(goodFen, mover) >= 2) return { kind: "bishop_pair" };

  // Development: early on, the better move brought a piece out and this one didn't.
  const moveNo = Number(fenBefore.split(" ")[5]) || 1;
  if (moveNo <= 12 && undeveloped(fenBefore, mover) >= 2) {
    const after1 = (s: (typeof bad)[number]) => undeveloped(fenAfter(s), mover);
    if (after1(good[0]) < undeveloped(fenBefore, mover) && after1(bad[0]) >= undeveloped(fenBefore, mover)) return { kind: "development" };
  }
  return null;
}

/**
 * The reason in words. `owner`: whose move it was, as a possessive ("my", "their", "White's");
 * `other`: the other side, as an object ("them", "me", "Black").
 */
export function positionalWords(p: Positional, owner: string, other: string): string {
  switch (p.kind) {
    case "king":
      return `it weakened ${owner} king${p.file ? `, opening the ${p.file}-file` : ""}`;
    case "isolated":
      return `it left ${owner} pawn on ${p.square} isolated`;
    case "doubled":
      return `it doubled ${owner} pawns on the ${p.file}-file`;
    case "passed":
      return `it gave ${other} a passed pawn on ${p.square}`;
    case "battery":
      return p.file ? `it let ${other} line up ${p.pieces} on the ${p.file}-file` : `it let ${other} aim ${p.pieces} at ${owner} king`;
    case "open_file":
      return `it handed ${other} the open ${p.file}-file`;
    case "bishop_pair":
      return `it gave up ${owner} bishop pair`;
    case "development":
      return `it lost time while ${owner} pieces were still at home`;
  }
}

/** The squares a reason names (for the rewording check). */
export const positionalSquares = (p: Positional): string[] => ("square" in p ? [p.square] : []);
