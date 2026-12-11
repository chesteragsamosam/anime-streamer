/**
 * Hand-written position features that a human would use to explain an
 * evaluation: material, king safety, piece activity, pawn structure,
 * loose pieces and development. Pure functions over chess.js boards.
 */
import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

export const PIECE_VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME: Record<PieceSymbol, string> = {
  p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king",
};

type Board = ({ type: PieceSymbol; color: Color } | null)[][]; // [rank 0..7 (1..8)][file 0..7 (a..h)]

const FILES = "abcdefgh";
const sq = (f: number, r: number) => (FILES[f] + (r + 1)) as Square;
const inside = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
const other = (c: Color): Color => (c === "w" ? "b" : "w");

function toBoard(chess: Chess): Board {
  const b: Board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const row of chess.board()) for (const p of row) {
    if (!p) continue;
    const f = p.square.charCodeAt(0) - 97;
    const r = Number(p.square[1]) - 1;
    b[r][f] = { type: p.type, color: p.color };
  }
  return b;
}

/** Squares attacked by the piece standing on (f, r). Sliding pieces stop at the first blocker. */
function attacksFrom(b: Board, f: number, r: number): [number, number][] {
  const p = b[r][f]!;
  const out: [number, number][] = [];
  const step = (df: number, dr: number, slide: boolean) => {
    let x = f + df, y = r + dr;
    while (inside(x, y)) {
      out.push([x, y]);
      if (!slide || b[y][x]) break;
      x += df; y += dr;
    }
  };
  const diag: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const orth: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  switch (p.type) {
    case "p": {
      const dir = p.color === "w" ? 1 : -1;
      for (const df of [-1, 1]) if (inside(f + df, r + dir)) out.push([f + df, r + dir]);
      break;
    }
    case "n":
      for (const [df, dr] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) {
        if (inside(f + df, r + dr)) out.push([f + df, r + dr]);
      }
      break;
    case "b": diag.forEach(([a, c]) => step(a, c, true)); break;
    case "r": orth.forEach(([a, c]) => step(a, c, true)); break;
    case "q": [...diag, ...orth].forEach(([a, c]) => step(a, c, true)); break;
    case "k": [...diag, ...orth].forEach(([a, c]) => step(a, c, false)); break;
  }
  return out;
}

interface AttackMap {
  /** attackers[color][rank][file] = values of that color's pieces attacking the square */
  attackers: Record<Color, number[][][]>;
}

function attackMap(b: Board): AttackMap {
  const mk = () => Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => [] as number[]));
  const attackers: Record<Color, number[][][]> = { w: mk(), b: mk() };
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = b[r][f];
    if (!p) continue;
    const v = p.type === "k" ? 100 : PIECE_VALUE[p.type];
    for (const [x, y] of attacksFrom(b, f, r)) attackers[p.color][y][x].push(v);
  }
  return { attackers };
}

export interface SideFeatures {
  material: number;
  pieces: Record<PieceSymbol, number>;
  bishopPair: boolean;
  /** Squares reachable by N/B/R/Q that are not own-occupied and not hit by enemy pawns. */
  mobility: number;
  /** Control of d4, e4, d5, e5 (number of attacks). */
  centerControl: number;
  king: {
    square: Square;
    castled: boolean;
    canCastle: boolean;
    /** Own pawns directly shielding the king (one or two ranks ahead, adjacent files). */
    shieldPawns: number;
    /** Files next to the king with no own pawn. */
    openFilesNearKing: number;
    /** Distinct enemy pieces (not pawns/king) hitting squares around the king. */
    attackers: number;
    /** Total enemy attacks on squares around the king. */
    attackWeight: number;
  };
  pawns: {
    doubled: Square[];
    isolated: Square[];
    passed: Square[];
    /** Most advanced passed pawn, with its rank counted from this side (2..7). */
    bestPassed?: { square: Square; rank: number };
  };
  /** Own pieces that are attacked and either undefended or attacked by something cheaper. */
  loosePieces: { square: Square; piece: PieceSymbol; attackedBy: number; defended: boolean }[];
  /** Minor pieces still on their starting squares. */
  undevelopedMinors: number;
  inCheck: boolean;
}

export interface PositionFeatures {
  fen: string;
  turn: Color;
  /** 0 = endgame, 1 = full opening material. */
  phase: number;
  phaseName: "opening" | "middlegame" | "endgame";
  w: SideFeatures;
  b: SideFeatures;
}

export function extractFeatures(fen: string): PositionFeatures {
  const chess = new Chess(fen);
  const b = toBoard(chess);
  const map = attackMap(b);
  const nonPawn = { w: 0, b: 0 };
  for (const row of b) for (const p of row) if (p && p.type !== "p" && p.type !== "k") nonPawn[p.color] += PIECE_VALUE[p.type];
  const phase = Math.min(1, (nonPawn.w + nonPawn.b) / 62);
  const fullmove = Number(fen.split(" ")[5] ?? 1);
  const phaseName = phase > 0.8 && fullmove <= 15 ? "opening" : phase < 0.35 ? "endgame" : "middlegame";
  const castling = fen.split(" ")[2] ?? "-";
  return {
    fen,
    turn: chess.turn(),
    phase,
    phaseName,
    w: side(b, map, "w", castling, chess),
    b: side(b, map, "b", castling, chess),
  };
}

function side(b: Board, map: AttackMap, c: Color, castling: string, chess: Chess): SideFeatures {
  const enemy = other(c);
  const pieces: Record<PieceSymbol, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  let material = 0, mobility = 0, kf = 4, kr = 0;
  const pawnFiles: number[][] = Array.from({ length: 8 }, () => []);
  const enemyPawnFiles: number[][] = Array.from({ length: 8 }, () => []);
  const loose: SideFeatures["loosePieces"] = [];

  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = b[r][f];
    if (!p) continue;
    if (p.color !== c) {
      if (p.type === "p") enemyPawnFiles[f].push(r);
      continue;
    }
    pieces[p.type]++;
    material += PIECE_VALUE[p.type];
    if (p.type === "k") { kf = f; kr = r; continue; }
    if (p.type === "p") pawnFiles[f].push(r);
    if ("nbrq".includes(p.type)) {
      for (const [x, y] of attacksFrom(b, f, r)) {
        const occ = b[y][x];
        if (occ && occ.color === c) continue;
        if (map.attackers[enemy][y][x].includes(1) && !(occ && occ.color === enemy)) continue; // pawn-guarded
        mobility++;
      }
    }
    const att = map.attackers[enemy][r][f];
    if (att.length) {
      const defended = map.attackers[c][r][f].length > 0;
      const cheapest = Math.min(...att);
      if (!defended || cheapest < PIECE_VALUE[p.type]) {
        loose.push({ square: sq(f, r), piece: p.type, attackedBy: att.length, defended });
      }
    }
  }

  let centerControl = 0;
  for (const [f, r] of [[3, 3], [4, 3], [3, 4], [4, 4]]) centerControl += map.attackers[c][r][f].length;

  // King safety
  const fwd = c === "w" ? 1 : -1;
  let shield = 0, openNear = 0;
  for (let f = kf - 1; f <= kf + 1; f++) {
    if (f < 0 || f > 7) continue;
    for (const dr of [1, 2]) {
      const y = kr + fwd * dr;
      if (inside(f, y) && b[y][f]?.type === "p" && b[y][f]?.color === c) { shield++; break; }
    }
    if (pawnFiles[f].length === 0) openNear++;
  }
  const kingAttackers = new Set<string>();
  let attackWeight = 0;
  for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 2; dr++) {
    const x = kf + df, y = kr + fwd * dr;
    if (!inside(x, y)) continue;
    // Recompute which enemy pieces hit this square so we can count distinct attackers.
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const p = b[r][f];
      if (!p || p.color !== enemy || p.type === "p" || p.type === "k") continue;
      if (attacksFrom(b, f, r).some(([ax, ay]) => ax === x && ay === y)) {
        kingAttackers.add(`${f}${r}`);
        attackWeight++;
      }
    }
  }
  const homeRank = c === "w" ? 0 : 7;
  const castled = kr === homeRank && (kf >= 6 || kf <= 2);
  const canCastle = c === "w" ? /[KQ]/.test(castling) : /[kq]/.test(castling);

  // Pawn structure
  const doubled: Square[] = [], isolated: Square[] = [], passed: Square[] = [];
  let bestPassed: SideFeatures["pawns"]["bestPassed"];
  for (let f = 0; f < 8; f++) {
    const ranks = pawnFiles[f];
    if (ranks.length > 1) ranks.slice(1).forEach((r) => doubled.push(sq(f, r)));
    const neighbours = (pawnFiles[f - 1]?.length ?? 0) + (pawnFiles[f + 1]?.length ?? 0);
    for (const r of ranks) {
      if (neighbours === 0) isolated.push(sq(f, r));
      const blocked = [f - 1, f, f + 1].some((x) =>
        (enemyPawnFiles[x] ?? []).some((er) => (c === "w" ? er > r : er < r)));
      if (!blocked) {
        passed.push(sq(f, r));
        const rel = c === "w" ? r + 1 : 8 - r;
        if (!bestPassed || rel > bestPassed.rank) bestPassed = { square: sq(f, r), rank: rel };
      }
    }
  }

  let undeveloped = 0;
  const startMinors = c === "w" ? ["b1", "g1", "c1", "f1"] : ["b8", "g8", "c8", "f8"];
  for (const s of startMinors) {
    const p = chess.get(s as Square);
    if (p && p.color === c && (p.type === "n" || p.type === "b")) undeveloped++;
  }

  return {
    material,
    pieces,
    bishopPair: pieces.b >= 2,
    mobility,
    centerControl,
    king: {
      square: sq(kf, kr),
      castled,
      canCastle,
      shieldPawns: shield,
      openFilesNearKing: openNear,
      attackers: kingAttackers.size,
      attackWeight,
    },
    pawns: { doubled, isolated, passed, bestPassed },
    loosePieces: loose,
    undevelopedMinors: undeveloped,
    inCheck: chess.turn() === c && chess.inCheck(),
  };
}

/** Material balance in pawns from White's point of view. */
export const materialBalance = (f: PositionFeatures) => f.w.material - f.b.material;
