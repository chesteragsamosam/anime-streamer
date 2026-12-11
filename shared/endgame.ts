/**
 * What's left on the board and what kind of ending it is, from a FEN: so Trixie can talk about
 * the endgame like a player ("a rook endgame", "opposite-colored bishops, so drawish").
 * Plain counting, no engine.
 */

export type Side = "w" | "b";
export type SquareColor = "light" | "dark";

/** One side's pieces (kings left out: there's always one each). */
export interface Army {
  q: number;
  r: number;
  b: number;
  n: number;
  p: number;
  /** The square color of each bishop, in board order. */
  bishops: SquareColor[];
  /** The rank (1–8) of each rook, in board order. */
  rookRanks: number[];
}

export interface Ending {
  /** Short id, for tests and code. */
  kind:
    | "bare_kings"
    | "insufficient"
    | "pawn"
    | "rook"
    | "queen"
    | "knight"
    | "same_bishops"
    | "opposite_bishops"
    | "opposite_bishops_with_rooks"
    | "bishop_vs_knight"
    | "minor"
    | "rook_vs_minor"
    | "queen_vs_rook"
    | "piece_vs_pawns"
    | "basic_mate"
    | "mixed";
  /** In words: "a rook endgame (rooks and pawns)". */
  label: string;
  /** What players know about it, in a sentence. */
  note: string;
}

const empty = (): Army => ({ q: 0, r: 0, b: 0, n: 0, p: 0, bishops: [], rookRanks: [] });

/** Both sides' pieces from a FEN (null for a FEN that isn't a board). */
export function armies(fen: string | undefined): { w: Army; b: Army } | null {
  const rows = (fen ?? "").split(" ")[0]?.split("/") ?? [];
  if (rows.length !== 8) return null;
  const out = { w: empty(), b: empty() };
  rows.forEach((row, i) => {
    const rank = 7 - i; // 0 = rank 1
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
        continue;
      }
      const kind = ch.toLowerCase();
      const side: Side = ch === kind ? "b" : "w";
      if (kind === "q" || kind === "r" || kind === "n" || kind === "p") out[side][kind]++;
      if (kind === "r") out[side].rookRanks.push(rank + 1);
      else if (kind === "b") {
        out[side].b++;
        // a1 (file 0, rank 0) is a dark square.
        out[side].bishops.push((file + rank) % 2 === 0 ? "dark" : "light");
      }
      file++;
    }
  });
  return out;
}

/**
 * Rooks on the 7th rank, counted from that side: White's on rank 7, Black's on rank 2 (the
 * opponent's second rank, where their pawns start and their king hides).
 */
export const rooksOnSeventh = (a: Army, side: Side) => a.rookRanks.filter((r) => r === (side === "w" ? 7 : 2)).length;

/** A pawn close to queening: on its 6th or 7th rank, counted from its own side. */
export interface AdvancedPawn {
  /** "e7" */
  square: string;
  /** 6 or 7, from its own side (a black pawn on e2 is on its 7th). */
  rank: 6 | 7;
  /** No enemy pawn ahead of it on its own or a neighbouring file: nothing but pieces can stop it. */
  passed: boolean;
}

/** Each side's pawns on their 6th or 7th rank, most advanced first. Null for a FEN that isn't a board. */
export function advancedPawns(fen: string | undefined): { w: AdvancedPawn[]; b: AdvancedPawn[] } | null {
  const rows = (fen ?? "").split(" ")[0]?.split("/") ?? [];
  if (rows.length !== 8) return null;
  const pawns: { side: Side; file: number; rank: number }[] = [];
  rows.forEach((row, i) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) file += Number(ch);
      else {
        if (ch === "P" || ch === "p") pawns.push({ side: ch === "P" ? "w" : "b", file, rank: 8 - i });
        file++;
      }
    }
  });
  const out = { w: [] as AdvancedPawn[], b: [] as AdvancedPawn[] };
  for (const p of pawns) {
    const own = p.side === "w" ? p.rank : 9 - p.rank;
    if (own !== 6 && own !== 7) continue;
    const ahead = (r: number) => (p.side === "w" ? r > p.rank : r < p.rank);
    const passed = !pawns.some((q) => q.side !== p.side && Math.abs(q.file - p.file) <= 1 && ahead(q.rank));
    out[p.side].push({ square: `${"abcdefgh"[p.file]}${p.rank}`, rank: own, passed });
  }
  for (const side of ["w", "b"] as const) out[side].sort((a, b) => b.rank - a.rank);
  return out;
}

/** Pieces other than pawns and the king. */
export const pieceCount = (a: Army) => a.q + a.r + a.b + a.n;
const minors = (a: Army) => a.b + a.n;

/**
 * It's an endgame when each side has at most two pieces besides the king and pawns, or there are no
 * queens and each side has at most three.
 */
export function isEndgame(w: Army, b: Army): boolean {
  if (pieceCount(w) <= 2 && pieceCount(b) <= 2) return true;
  return w.q === 0 && b.q === 0 && pieceCount(w) <= 3 && pieceCount(b) <= 3;
}

/** Only these pieces (and any pawns)? */
const only = (a: Army, want: Partial<Record<"q" | "r" | "b" | "n", number>>) =>
  (["q", "r", "b", "n"] as const).every((k) => a[k] === (want[k] ?? 0));

/** A lone minor piece can't mate: K+B or K+N (or nothing) against a bare king. */
const cantMate = (a: Army) => a.p === 0 && a.q === 0 && a.r === 0 && minors(a) <= 1;

/** The kind of ending on the board, or null in the opening or middlegame. */
export function endingOf(fen: string | undefined): Ending | null {
  const arm = armies(fen);
  if (!arm) return null;
  const { w, b } = arm;
  if (!isEndgame(w, b)) return null;
  const pawns = w.p + b.p > 0;
  const withPawns = pawns ? " and pawns" : "";

  if (pieceCount(w) === 0 && pieceCount(b) === 0) {
    if (!pawns) return { kind: "bare_kings", label: "only the two kings left", note: "A dead draw: nobody can ever checkmate." };
    return {
      kind: "pawn",
      label: "a pawn endgame (only kings and pawns)",
      note: "Every tempo counts: king activity, the opposition, outside and passed pawns decide it, and one pawn up is often winning.",
    };
  }
  if (cantMate(w) && cantMate(b))
    return { kind: "insufficient", label: "not enough material to mate", note: "A dead draw: a lone bishop or knight can't checkmate." };

  // One side has only its king (and maybe pawns): the classic basic mates and piece-vs-pawns races.
  for (const [strong, weak] of [
    [w, b],
    [b, w],
  ] as const) {
    if (pieceCount(weak) > 0 || pieceCount(strong) === 0) continue;
    if (weak.p === 0 && strong.p === 0) {
      if (only(strong, { q: 1 }) || only(strong, { r: 1 }))
        return { kind: "basic_mate", label: `a basic mate (${strong.q ? "queen" : "rook"} against a bare king)`, note: "A textbook win: push the king to the edge and mate." };
      if (only(strong, { b: 1, n: 1 }))
        return { kind: "basic_mate", label: "bishop and knight against a bare king", note: "A win, but the hardest basic mate: the king must be driven to a corner of the bishop's color, within 50 moves." };
      if (only(strong, { b: 2 }) && new Set(strong.bishops).size === 2)
        return { kind: "basic_mate", label: "two bishops against a bare king", note: "A textbook win: the bishops box the king into a corner." };
      if (only(strong, { n: 2 })) return { kind: "insufficient", label: "two knights against a bare king", note: "Famously a draw: two knights can't force mate." };
    }
    if (weak.p === 0)
      return { kind: "basic_mate", label: "pieces against a bare king", note: "Should be a win: just mate, and don't stalemate." };
    if (pieceCount(strong) === 1 && strong.q + strong.r === 1)
      return {
        kind: "piece_vs_pawns",
        label: `${strong.q ? "a queen" : "a rook"} against pawns`,
        note: "Usually the piece wins, unless the pawns are far advanced with their king helping: then it's a race.",
      };
    return {
      kind: "piece_vs_pawns",
      label: "pieces against pawns",
      note: "The pieces stop the pawns, but a lone bishop or knight can't mate by itself: without pawns of its own, often a draw.",
    };
  }

  if (only(w, { r: 1 }) && only(b, { r: 1 }))
    return {
      kind: "rook",
      label: `a rook endgame (rooks${withPawns})`,
      note: 'The most common ending. "All rook endgames are drawn" is the old joke: an active rook, rooks behind passed pawns and the king up the board matter most.',
    };
  if (only(w, { q: 1 }) && only(b, { q: 1 }))
    return { kind: "queen", label: `a queen endgame (queens${withPawns})`, note: "Endless checks: king safety and a passed pawn decide it, and perpetual check is always around." };
  if (only(w, { n: 1 }) && only(b, { n: 1 }))
    return { kind: "knight", label: `a knight endgame (knights${withPawns})`, note: "Close to a pawn endgame: an extra pawn often wins, and knights hate far-apart passed pawns." };
  if (only(w, { b: 1 }) && only(b, { b: 1 })) {
    if (w.bishops[0] !== b.bishops[0])
      return {
        kind: "opposite_bishops",
        label: `an opposite-colored bishop endgame (one light-squared, one dark-squared bishop${withPawns})`,
        note: "Famously drawish: even two pawns up is often only a draw, because the bishops never meet and the defender blockades on their color.",
      };
    return {
      kind: "same_bishops",
      label: `a same-colored bishop endgame (bishops on ${w.bishops[0]} squares${withPawns})`,
      note: "Good bishop vs bad bishop: pawns stuck on the bishop's own color make it bad, and an extra pawn can win.",
    };
  }
  if ((only(w, { b: 1 }) && only(b, { n: 1 })) || (only(w, { n: 1 }) && only(b, { b: 1 })))
    return {
      kind: "bishop_vs_knight",
      label: `bishop against knight${withPawns}`,
      note: "The bishop loves an open board and pawns on both wings; the knight loves closed positions and outposts.",
    };
  if (w.q === 0 && b.q === 0 && w.r === 1 && b.r === 1 && only(w, { r: 1, b: 1 }) && only(b, { r: 1, b: 1 }) && w.bishops[0] !== b.bishops[0])
    return {
      kind: "opposite_bishops_with_rooks",
      label: `rooks with opposite-colored bishops${withPawns}`,
      note: "Unlike pure opposite bishops, this is sharp: the attacker's bishop has no rival on its color, so attacks on the king are strong.",
    };
  if (w.q === 0 && b.q === 0 && w.r === 0 && b.r === 0)
    return { kind: "minor", label: `a minor-piece endgame (bishops and knights${withPawns})`, note: "Bishops love open boards, knights love outposts; king activity matters a lot." };
  const minorSide = only(w, { r: 1 }) && (only(b, { b: 1 }) || only(b, { n: 1 })) ? b : only(b, { r: 1 }) && (only(w, { b: 1 }) || only(w, { n: 1 })) ? w : null;
  if (minorSide)
    return {
      kind: "rook_vs_minor",
      label: `rook against a ${minorSide.b ? "bishop" : "knight"}${withPawns}`,
      note: "The rook is the exchange up and usually wins with pawns on the board; with no pawns it's often a draw.",
    };
  if ((only(w, { q: 1 }) && only(b, { r: 1 })) || (only(w, { r: 1 }) && only(b, { q: 1 })))
    return { kind: "queen_vs_rook", label: `queen against rook${withPawns}`, note: "The queen should win, but the defence is tricky, with the rook checking from far away." };
  return { kind: "mixed", label: "an endgame with mixed pieces", note: "Few pieces left: kings come out, and passed pawns grow in value." };
}

const NAME: Record<"q" | "r" | "b" | "n" | "p", [string, string]> = {
  q: ["queen", "queens"],
  r: ["rook", "rooks"],
  b: ["bishop", "bishops"],
  n: ["knight", "knights"],
  p: ["pawn", "pawns"],
};

/** "queen, 2 rooks, a light-squared bishop, 5 pawns" (or "just the king"). */
export function describeArmy(a: Army): string {
  const parts: string[] = [];
  for (const k of ["q", "r", "b", "n", "p"] as const) {
    const n = a[k];
    if (!n) continue;
    if (k === "b") {
      const light = a.bishops.filter((c) => c === "light").length;
      const dark = a.bishops.length - light;
      if (light) parts.push(`${light === 1 ? "a light-squared bishop" : `${light} light-squared bishops`}`);
      if (dark) parts.push(`${dark === 1 ? "a dark-squared bishop" : `${dark} dark-squared bishops`}`);
      continue;
    }
    parts.push(n === 1 ? `${k === "p" ? "1 pawn" : `a ${NAME[k][0]}`}` : `${n} ${NAME[k][1]}`);
  }
  return parts.length ? `king, ${parts.join(", ")}` : "just the king";
}
