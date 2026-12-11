/**
 * Turns Stockfish's lines + position features into plain-language explanations, for chat
 * (!eval) and for blunder reactions. Pure functions, no I/O: the engine side is
 * server/engine/explainer.ts.
 *
 * Fair play: in a live game, only explain moves that are already on the board, and never
 * say what the side to move should play. liveEvalText and judgeMove({ live: true }) follow
 * that; explainPosition names the best move and is for finished games and offline use.
 *
 * Everything here is rule-based and deterministic. `facts` is a structured summary a
 * brain prompt can rephrase without inventing moves.
 */
import { Chess, type Color, type Move, type PieceSymbol } from "chess.js";
import { extractFeatures, materialBalance, PIECE_NAME, PIECE_VALUE, type PositionFeatures, type SideFeatures } from "./explain-features";

/** A score from White's point of view: cp, or mate in N (+ White mates, - Black mates). */
export interface EngineScore {
  cp?: number;
  mate?: number;
}

/** One of Stockfish's candidate lines, score from White's point of view. */
export interface ExplainLine {
  multipv: number;
  depth?: number;
  score: EngineScore;
  /** UCI moves; pv[0] is the candidate move. */
  pv: string[];
}

const SIDE = { w: "White", b: "Black" } as const;
const other = (c: Color): Color => (c === "w" ? "b" : "w");

// ---------------------------------------------------------------- eval → words

/** Lichess' win-probability curve. Returns White's winning chance 0..100. */
export function winPercent(score: EngineScore): number {
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, score.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatScore(score: EngineScore): string {
  if (score.mate !== undefined) return score.mate > 0 ? `#${score.mate}` : `#-${-score.mate}`;
  const p = (score.cp ?? 0) / 100;
  return (p > 0 ? "+" : "") + p.toFixed(1);
}

export type VerdictLevel = "equal" | "slight" | "clear" | "big" | "winning" | "mate";

export interface Verdict {
  /** Side that stands better, or null when roughly equal. */
  side: Color | null;
  level: VerdictLevel;
  score: string;
  /** White's winning chance in percent. */
  whiteWinPct: number;
  text: string;
  /** Same verdict without the score or extra clause. */
  short: string;
}

export function verdict(score: EngineScore): Verdict {
  const whiteWinPct = Math.round(winPercent(score));
  const s = formatScore(score);
  if (score.mate !== undefined) {
    const side: Color = score.mate > 0 ? "w" : "b";
    const n = Math.abs(score.mate);
    return { side, level: "mate", score: s, whiteWinPct,
      text: n === 0 ? `${SIDE[side]} has delivered checkmate.` : `${SIDE[side]} has a forced checkmate in ${n} ${n === 1 ? "move" : "moves"}.`,
      short: `${SIDE[side]} mates in ${n}` };
  }
  const cp = score.cp ?? 0;
  const a = Math.abs(cp);
  const side: Color | null = a <= 35 ? null : cp > 0 ? "w" : "b";
  const pct = side === "b" ? 100 - whiteWinPct : whiteWinPct;
  if (!side) return { side, level: "equal", score: s, whiteWinPct, text: `The position is about equal (${s}).`, short: "About equal" };
  const who = SIDE[side];
  if (a <= 70) return { side, level: "slight", score: s, whiteWinPct, text: `${who} is slightly better (${s}), but it is still very playable for both sides.`, short: `${who} is slightly better` };
  if (a <= 150) return { side, level: "clear", score: s, whiteWinPct, text: `${who} is clearly better (${s}), with roughly a ${pct}% winning chance.`, short: `${who} is clearly better` };
  if (a <= 300) return { side, level: "big", score: s, whiteWinPct, text: `${who} has a big advantage (${s}) and should be winning with careful play.`, short: `${who} has a big advantage` };
  return { side, level: "winning", score: s, whiteWinPct, text: `${who} is winning (${s}).`, short: `${who} is winning` };
}

// ---------------------------------------------------------------- moves → words

function moveNumberPrefix(fen: string): { n: number; white: boolean } {
  const parts = fen.split(" ");
  return { n: Number(parts[5] ?? 1), white: parts[1] !== "b" };
}

/** Play UCI moves from `fen` and return chess.js moves (stops at the first illegal move). */
export function playUci(fen: string, uci: string[], max = 99): { chess: Chess; moves: Move[] } {
  const chess = new Chess(fen);
  const moves: Move[] = [];
  for (const u of uci.slice(0, max)) {
    try {
      moves.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }));
    } catch {
      break;
    }
  }
  return { chess, moves };
}

/** "23. Nxe5 Qe7 24. Nc4" or "23... Qe7 24. Nc4". */
export function sanLine(fen: string, uci: string[], max = 8): string {
  const { moves } = playUci(fen, uci, max);
  let { n, white } = moveNumberPrefix(fen);
  const out: string[] = [];
  moves.forEach((m, i) => {
    if (white) out.push(`${n}. ${m.san}`);
    else out.push(i === 0 ? `${n}... ${m.san}` : m.san);
    if (!white) n++;
    white = !white;
  });
  return out.join(" ");
}

export function moveLabel(fen: string, san: string): string {
  const { n, white } = moveNumberPrefix(fen);
  return white ? `${n}. ${san}` : `${n}... ${san}`;
}

const article = (p: PieceSymbol) => `the ${PIECE_NAME[p]}`;

/** Describe what a single move does, in words. */
export function describeMove(fen: string, uci: string, phaseName: PositionFeatures["phaseName"]): { san: string; idea: string } {
  const { chess, moves } = playUci(fen, [uci], 1);
  const m = moves[0];
  if (!m) return { san: uci, idea: "" };
  const parts: string[] = [];
  const name = PIECE_NAME[m.piece];

  if (m.isKingsideCastle() || m.isQueensideCastle()) {
    parts.push(`castles ${m.isKingsideCastle() ? "kingside" : "queenside"}, tucking the king away and bringing the rook into play`);
  } else if (m.isPromotion()) {
    parts.push(`promotes the pawn to a ${PIECE_NAME[m.promotion!]}`);
  } else if (m.captured) {
    const even = PIECE_VALUE[m.captured] === PIECE_VALUE[m.piece] && m.piece !== "p";
    parts.push(even ? `trades ${m.piece === m.captured ? "pieces" : "off"} on ${m.to}, taking ${article(m.captured)}`
      : `takes ${article(m.captured)} on ${m.to}`);
  } else if (m.piece === "p") {
    const after = extractFeatures(chess.fen());
    const passed = after[m.color].pawns.passed.includes(m.to);
    parts.push(passed ? `pushes the passed pawn to ${m.to}` : `pushes the pawn to ${m.to}`);
  } else if (phaseName === "opening" && (m.piece === "n" || m.piece === "b") && /[18]/.test(m.from[1])) {
    parts.push(`develops the ${name} to ${m.to}`);
  } else {
    parts.push(`brings the ${name} to ${m.to}`);
  }

  if (chess.isCheckmate()) parts[parts.length - 1] += ", and it is checkmate";
  else if (m.isEnPassant()) parts.push("(en passant)");

  // New targets: enemy pieces the moved piece now attacks that are worth more or are undefended.
  if (!chess.isCheckmate()) {
    const enemy = other(m.color);
    const targets: string[] = [];
    for (const row of chess.board()) for (const p of row) {
      if (!p || p.color !== enemy || p.type === "k") continue;
      if (!chess.attackers(p.square, m.color).includes(m.to)) continue;
      const defended = chess.attackers(p.square, enemy).length > 0;
      const moverValue = PIECE_VALUE[m.promotion ?? m.piece];
      if (PIECE_VALUE[p.type] > moverValue || !defended) targets.push(`${article(p.type)} on ${p.square}`);
    }
    const check = chess.inCheck();
    if (check && targets.length) parts.push(`with check, also hitting ${targets.join(" and ")} (a fork)`);
    else if (check) parts.push("with check");
    else if (targets.length >= 2) parts.push(`attacking both ${targets.join(" and ")} at once`);
    else if (targets.length === 1) parts.push(`and attacks ${targets[0]}`);
  }
  return { san: m.san, idea: parts.join(" ") };
}

// ---------------------------------------------------------------- reasons

export interface Reason {
  key: "material" | "tactic" | "king" | "activity" | "passer" | "structure" | "development" | "bishops" | "center" | "loose";
  favours: Color;
  /** Rough importance in centipawn-like units, used only for ranking. */
  weight: number;
  text: string;
}

function materialDiffText(f: PositionFeatures, side: Color): string | null {
  const s = f[side].pieces, o = f[other(side)].pieces;
  const gained: string[] = [], lost: string[] = [];
  for (const t of ["q", "r", "b", "n", "p"] as PieceSymbol[]) {
    const d = s[t] - o[t];
    const label = (k: number) => (k === 1 ? `a ${PIECE_NAME[t]}` : `${k === 2 ? "two" : k === 3 ? "three" : k} ${PIECE_NAME[t]}s`);
    if (d > 0) gained.push(label(d));
    if (d < 0) lost.push(label(-d));
  }
  if (!gained.length) return null;
  const rookForMinor = gained.join() === "a rook" && (lost.join() === "a bishop" || lost.join() === "a knight");
  if (rookForMinor) return "is up the exchange (a rook for a minor piece)";
  const g = gained.join(" and ");
  if (!lost.length) return `is up ${g}`;
  return `has ${g} for ${lost.join(" and ")}`;
}

function kingDanger(k: SideFeatures["king"], phase: number, inCheck: boolean) {
  const raw = (2 - Math.min(2, k.shieldPawns)) * 15 + k.openFilesNearKing * 12 + k.attackers * 18 + k.attackWeight * 4
    + (!k.castled && !k.canCastle && phase > 0.5 ? 35 : 0) + (inCheck ? 15 : 0);
  return raw * phase;
}

function kingDangerText(f: PositionFeatures, c: Color): string {
  const k = f[c].king;
  const bits: string[] = [];
  if (k.attackers >= 2) bits.push(`${k.attackers} ${SIDE[other(c)]} pieces are aiming at it`);
  if (k.shieldPawns <= 1) bits.push(k.shieldPawns === 0 ? "no pawns shield it" : "only one pawn shields it");
  if (k.openFilesNearKing >= 2) bits.push("the files next to it are open");
  if (!k.castled && !k.canCastle && f.phase > 0.5) bits.push("it can no longer castle");
  return `${SIDE[c]}'s king is the more exposed one` + (bits.length ? ` (${bits.join(", ")})` : "");
}

export function findReasons(f: PositionFeatures, best?: ExplainLine): Reason[] {
  const reasons: Reason[] = [];
  const mat = materialBalance(f);

  if (mat !== 0) {
    const side: Color = mat > 0 ? "w" : "b";
    const t = materialDiffText(f, side);
    if (t) reasons.push({ key: "material", favours: side, weight: Math.abs(mat) * 100, text: `${SIDE[side]} ${t}` });
  } else {
    const t = materialDiffText(f, "w") ?? materialDiffText(f, "b");
    if (t) reasons.push({ key: "material", favours: "w", weight: 0, text: `material is level but unbalanced: White ${t.replace(/^is up /, "has ")}` });
  }

  // What the engine's main line captures (tactics the static features can't see). We count captured
  // material only, so a promotion is not reported as "winning a queen". We also look only up to the end of a
  // capture sequence: captures at the very end of the line are dropped, since the line may stop mid-trade.
  if (best && best.pv.length && best.score.mate === undefined) {
    const { moves } = playUci(f.fen, best.pv, 10);
    let cut = moves.length;
    while (cut > 0 && moves[cut - 1].captured) cut--;
    if (cut === 0) cut = moves.length;
    const got: Record<Color, PieceSymbol[]> = { w: [], b: [] };
    for (const m of moves.slice(0, cut)) if (m.captured) got[m.color].push(m.captured);
    const sum = (xs: PieceSymbol[]) => xs.reduce((a, t) => a + PIECE_VALUE[t], 0);
    const gain = sum(got.w) - sum(got.b); // White's point of view
    if (Math.abs(gain) >= 2) {
      const side: Color = gain > 0 ? "w" : "b";
      const won = [...got[side]], gave = [...got[other(side)]];
      // Cancel out like-for-like trades, then name the biggest thing won and given up.
      for (const t of [...gave]) {
        const i = won.indexOf(t);
        if (i >= 0) { won.splice(i, 1); gave.splice(gave.indexOf(t), 1); }
      }
      const top = (xs: PieceSymbol[]) => xs.sort((a, b) => PIECE_VALUE[b] - PIECE_VALUE[a])[0];
      const w = top(won), g = top(gave);
      const name = (t: PieceSymbol) => (t === "q" ? "the queen" : `a ${PIECE_NAME[t]}`);
      const what = w ? name(w) + (g ? ` for ${name(g)}` : "") : "material";
      reasons.push({ key: "tactic", favours: side, weight: Math.abs(gain) * 100 + 40,
        text: `${SIDE[side]} has a tactic that wins ${what}` });
    }
  }

  const kd = { w: kingDanger(f.w.king, f.phase, f.w.inCheck), b: kingDanger(f.b.king, f.phase, f.b.inCheck) };
  if (Math.abs(kd.w - kd.b) >= 25) {
    const weaker: Color = kd.w > kd.b ? "w" : "b";
    reasons.push({ key: "king", favours: other(weaker), weight: Math.abs(kd.w - kd.b), text: kingDangerText(f, weaker) });
  }

  const mob = f.w.mobility - f.b.mobility;
  if (Math.abs(mob) >= 6) {
    const side: Color = mob > 0 ? "w" : "b";
    const a = f[side].mobility, b = f[other(side)].mobility;
    reasons.push({ key: "activity", favours: side, weight: Math.abs(mob) * 4,
      text: `${SIDE[side]}'s pieces are more active (about ${a} useful squares against ${b})` });
  }

  for (const c of ["w", "b"] as Color[]) {
    const bp = f[c].pawns.bestPassed;
    if (bp && bp.rank >= 4) {
      const w = (bp.rank - 2) ** 2 * 6 * (1.6 - f.phase);
      reasons.push({ key: "passer", favours: c, weight: w,
        text: `${SIDE[c]} has a ${bp.rank >= 6 ? "dangerous, far-advanced" : "strong"} passed pawn on ${bp.square}` });
    }
  }

  const weak = (c: Color) => f[c].pawns.isolated.length * 12 + f[c].pawns.doubled.length * 10;
  const wd = weak("w") - weak("b");
  if (Math.abs(wd) >= 20) {
    const bad: Color = wd > 0 ? "w" : "b";
    const p = f[bad].pawns;
    const bits = [
      p.isolated.length ? `isolated pawn${p.isolated.length > 1 ? "s" : ""} on ${p.isolated.join(", ")}` : "",
      p.doubled.length ? `doubled pawn${p.doubled.length > 1 ? "s" : ""} on ${p.doubled.join(", ")}` : "",
    ].filter(Boolean);
    reasons.push({ key: "structure", favours: other(bad), weight: Math.abs(wd), text: `${SIDE[bad]} has weak pawns (${bits.join(" and ")})` });
  }

  if (f.w.bishopPair !== f.b.bishopPair) {
    const c: Color = f.w.bishopPair ? "w" : "b";
    reasons.push({ key: "bishops", favours: c, weight: 30, text: `${SIDE[c]} has the bishop pair` });
  }

  if (f.phaseName === "opening") {
    const dev = (c: Color) => f[c].undevelopedMinors + (f[c].king.castled ? 0 : 1);
    const dd = dev("b") - dev("w");
    if (Math.abs(dd) >= 2) {
      const c: Color = dd > 0 ? "w" : "b";
      reasons.push({ key: "development", favours: c, weight: Math.abs(dd) * 25, text: `${SIDE[c]} is ahead in development` });
    }
    const cc = f.w.centerControl - f.b.centerControl;
    if (Math.abs(cc) >= 3) {
      const c: Color = cc > 0 ? "w" : "b";
      reasons.push({ key: "center", favours: c, weight: Math.abs(cc) * 8, text: `${SIDE[c]} controls more of the center` });
    }
  }

  // Loose pieces of the side NOT to move are targets right now.
  const victim = other(f.turn);
  for (const lp of f[victim].loosePieces) {
    if (lp.piece === "p") continue;
    reasons.push({ key: "loose", favours: f.turn, weight: PIECE_VALUE[lp.piece] * 25,
      text: `${SIDE[victim]}'s ${PIECE_NAME[lp.piece]} on ${lp.square} is ${lp.defended ? "attacked by a cheaper piece" : "hanging"}` });
  }

  return reasons.sort((a, b) => b.weight - a.weight);
}

// ---------------------------------------------------------------- threats

export interface Threat {
  san: string;
  mate: boolean;
  /** e.g. "the knight on f6", when the threat wins material. */
  wins?: string;
}

/**
 * What would the opponent do if it were their move? (A "null move" check.)
 * Returns a mate threat, or the most valuable piece they could win.
 * With `opponentToMove`, `fen` already has the opponent to move.
 */
export function findThreat(fen: string, opponentToMove = false): Threat | undefined {
  let board: Chess;
  if (opponentToMove) {
    board = new Chess(fen);
  } else {
    const now = new Chess(fen);
    if (now.inCheck()) return undefined;
    const parts = fen.split(" ");
    parts[1] = parts[1] === "w" ? "b" : "w";
    parts[3] = "-";
    try { board = new Chess(parts.join(" ")); } catch { return undefined; }
  }
  if (board.inCheck() && !opponentToMove) return undefined;
  const attacker = board.turn();
  let bestCapture: { t: Threat; gain: number } | undefined;
  for (const m of board.moves({ verbose: true })) {
    board.move(m);
    const mate = board.isCheckmate();
    let gain = 0;
    if (!mate && m.captured) {
      const defended = board.attackers(m.to, other(attacker)).length > 0;
      gain = defended ? PIECE_VALUE[m.captured] - PIECE_VALUE[m.piece] : PIECE_VALUE[m.captured];
    }
    board.undo();
    if (mate) return { san: m.san, mate: true };
    if (gain >= 2 && (!bestCapture || gain > bestCapture.gain)) {
      bestCapture = { t: { san: m.san, mate: false, wins: `the ${PIECE_NAME[m.captured!]} on ${m.to}` }, gain };
    }
  }
  return bestCapture?.t;
}

// ---------------------------------------------------------------- full explanation

export interface Explanation {
  fen: string;
  facts: {
    verdict: Verdict;
    sideToMove: Color;
    phase: PositionFeatures["phaseName"];
    reasons: Reason[];
    counterpoints: Reason[];
    bestMove?: { san: string; label: string; idea: string; line: string; score: string };
    alternatives: { san: string; score: string; line: string }[];
    onlyMove: boolean;
    threat?: Threat;
  };
  /** One-line summary, good for an eval bar tooltip or a `!eval` chat reply. */
  short: string;
  /** A short paragraph a club player can follow. */
  text: string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const join = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function explainPosition(fen: string, lines: ExplainLine[]): Explanation {
  const chess = new Chess(fen);
  const f = extractFeatures(fen);

  if (chess.isGameOver()) {
    const v: Verdict = chess.isCheckmate()
      ? { side: other(chess.turn()), level: "mate", score: chess.turn() === "w" ? "#-0" : "#0", whiteWinPct: chess.turn() === "w" ? 0 : 100, text: `${SIDE[other(chess.turn())]} has delivered checkmate.`, short: "Checkmate" }
      : { side: null, level: "equal", score: "0.0", whiteWinPct: 50, text: "The game is drawn.", short: "Drawn" };
    return { fen, facts: { verdict: v, sideToMove: f.turn, phase: f.phaseName, reasons: [], counterpoints: [], alternatives: [], onlyMove: false }, short: v.text, text: v.text };
  }

  const best = lines[0];
  const v = verdict(best.score);
  const all = findReasons(f, best);
  const reasons = v.side ? all.filter((r) => r.favours === v.side && r.weight > 0).slice(0, 3) : all.slice(0, 2);
  const counterpoints = v.side && !["winning", "mate"].includes(v.level) ? all.filter((r) => r.favours !== v.side && r.weight >= 40).slice(0, 1) : [];

  const bm = describeMove(fen, best.pv[0], f.phaseName);
  const bestMove = { san: bm.san, label: moveLabel(fen, bm.san), idea: bm.idea, line: sanLine(fen, best.pv, 7), score: v.score };

  const alternatives = lines.slice(1).map((l) => {
    const { moves } = playUci(fen, l.pv, 1);
    return { san: moves[0]?.san ?? l.pv[0], score: formatScore(l.score), line: sanLine(fen, l.pv, 5) };
  });

  // How much worse is the second-best move, from the mover's point of view?
  const mover = f.turn;
  const pov = (s: EngineScore) => (mover === "w" ? winPercent(s) : 100 - winPercent(s));
  const onlyMove = lines.length > 1 && pov(best.score) - pov(lines[1].score) >= 15;

  const threat = findThreat(fen);
  let bestStopsThreat = false;
  if (threat) {
    const afterBest = playUci(fen, best.pv, 1).chess;
    const still = findThreat(afterBest.fen(), true);
    bestStopsThreat = !still || still.san !== threat.san;
  }

  // ---- words
  const sentences: string[] = [v.text];
  if (reasons.length && v.side) {
    sentences.push(`The main reasons: ${join(reasons.map((r) => r.text))}.`);
  } else if (reasons.length) {
    const top = reasons.filter((r) => r.favours === reasons[0].favours && r.weight >= 40);
    if (top.length) sentences.push(`${cap(join(top.map((r) => r.text)))}, but that is not enough for a real advantage here.`);
  } else if (v.side) {
    sentences.push(`There is no single obvious factor; ${SIDE[v.side]}'s edge comes from small things the engine sees deeper in the position.`);
  }
  if (counterpoints.length) sentences.push(`On the other hand, ${counterpoints[0].text}.`);
  if (threat) sentences.push(`${SIDE[other(f.turn)]} is threatening ${threat.san}${threat.mate ? " (checkmate)" : `, winning ${threat.wins}`}, so ${SIDE[f.turn]} has to deal with that first.`);

  const mateLine = best.score.mate !== undefined;
  sentences.push(`${mateLine ? "The mating line starts with" : "Best move:"} ${bestMove.label}${bm.idea ? `, which ${bm.idea}` : ""}${bestStopsThreat ? ", and stops the threat" : ""}.`);
  if (onlyMove) {
    sentences.push(mateLine
      ? `Anything else lets the win slip; the next best, ${alternatives[0].san}, is only ${alternatives[0].score}.`
      : `It is the only good move here; the next best, ${alternatives[0].san} (${alternatives[0].score}), throws much of that away.`);
  } else if (alternatives.length && Math.abs(pov(best.score) - pov(lines[1].score)) <= 4) {
    sentences.push(`${alternatives[0].san} (${alternatives[0].score}) is about as good.`);
  }
  sentences.push(`Main line: ${bestMove.line}.`);

  const shortReason = v.side && reasons[0] ? ` ${cap(reasons[0].text)}.` : "";
  const short = `${v.score}: ${v.short}.${shortReason}${threat ? ` Watch out for ${threat.san}.` : ""} Best is ${bm.san}.`;

  return {
    fen,
    facts: { verdict: v, sideToMove: f.turn, phase: f.phaseName, reasons, counterpoints, bestMove, alternatives, onlyMove, threat },
    short,
    text: sentences.join(" "),
  };
}

// ---------------------------------------------------------------- judging a played move

export type MoveClass = "best" | "good" | "inaccuracy" | "mistake" | "blunder";

export interface MoveJudgement {
  played: string;
  classification: MoveClass;
  /** Mover's winning chance before (with best play) and after the move, 0..100. */
  winBefore: number;
  winAfter: number;
  scoreBefore: string;
  scoreAfter: string;
  bestSan: string;
  text: string;
}

/**
 * Judge a move that was actually played, from Stockfish's evals before and after it.
 * `before`: lines for the position before the move (line 1 = the best move).
 * `after`: lines for the position after it. With `live`, the text names no move for the
 * side now to move (only the move played and what was better instead).
 */
export function judgeMove(
  fenBefore: string,
  playedUci: string,
  before: ExplainLine[],
  after: ExplainLine[],
  opts: { live?: boolean } = {},
): MoveJudgement {
  const mover = new Chess(fenBefore).turn();
  const pov = (s: EngineScore) => (mover === "w" ? winPercent(s) : 100 - winPercent(s));
  const phase = extractFeatures(fenBefore).phaseName;
  const played = describeMove(fenBefore, playedUci, phase);
  const best = describeMove(fenBefore, before[0].pv[0], phase);
  const fenAfter = playUci(fenBefore, [playedUci], 1).chess.fen();
  const afterScore: EngineScore = after[0]?.score ?? before[0].score;
  const winBefore = pov(before[0].score);
  const winAfter = new Chess(fenAfter).isCheckmate() ? 100 : pov(afterScore);
  const drop = winBefore - winAfter;
  const classification: MoveClass = playedUci === before[0].pv[0] || drop < 2 ? "best"
    : drop < 5 ? "good" : drop < 10 ? "inaccuracy" : drop < 15 ? "mistake" : "blunder";

  const label = moveLabel(fenBefore, played.san);
  const vBefore = verdict(before[0].score), vAfter = verdict(afterScore);
  let text: string;
  if (classification === "best") text = `${label} is the best move${played.idea ? `: it ${played.idea}` : ""}.`;
  else if (classification === "good") text = `${label} is a good move, close to the engine's ${best.san}.`;
  else {
    const word = { inaccuracy: "an inaccuracy", mistake: "a mistake", blunder: "a blunder" }[classification];
    const stillWinning = vAfter.side === mover && ["winning", "big", "mate"].includes(vAfter.level);
    text = `${label} is ${word}${stillWinning ? `, though ${SIDE[mover]} is still winning` : ""}. It changes the evaluation from ${vBefore.score} to ${vAfter.score}`
      + ` (${SIDE[mover]}'s winning chance goes from about ${Math.round(winBefore)}% to ${Math.round(winAfter)}%).`;
    // Live: the next move is the side to move's business, so the reply is never named.
    if (!opts.live && after[0]?.pv.length) {
      const reply = describeMove(fenAfter, after[0].pv[0], phase);
      const afterReply = playUci(fenAfter, [after[0].pv[0]], 1).chess;
      const next = afterReply.isGameOver() ? undefined : findThreat(afterReply.fen());
      const follow = next ? `, threatening ${next.san}${next.mate ? " (checkmate)" : ` to win ${next.wins}`}` : "";
      text += ` Now ${SIDE[other(mover)]} can play ${moveLabel(fenAfter, reply.san)}, which ${reply.idea}${follow}.`;
    }
    text += ` Better was ${moveLabel(fenBefore, best.san)}${best.idea ? `, which ${best.idea}` : ""}.`;
  }
  return { played: played.san, classification, winBefore: Math.round(winBefore), winAfter: Math.round(winAfter),
    scoreBefore: vBefore.score, scoreAfter: vAfter.score, bestSan: best.san, text };
}

// ---------------------------------------------------------------- !eval in a live game

/** Reasons that point at a concrete move or target: left out while the game is on. */
const LIVE_HIDDEN: Reason["key"][] = ["tactic", "loose"];

/**
 * The chat answer to !eval during a game: who is better, by how much, and the
 * positional reasons (material, king safety, activity, pawns). Never a move, a threat, a
 * hanging piece or "there is a tactic", so it can't help the player on move. Fits YouTube's
 * 200-character chat limit.
 */
export function liveEvalText(fen: string, best: ExplainLine, maxLength = 200): string {
  const v = verdict(best.score);
  const head = v.level === "mate"
    ? `Stockfish: ${v.side ? SIDE[v.side] : "someone"} has a forced mate.`
    : `Stockfish: ${v.score}. ${v.short}.`;
  if (v.level === "mate") return head;
  const all = findReasons(extractFeatures(fen)).filter((r) => !LIVE_HIDDEN.includes(r.key));
  const reasons = v.side ? all.filter((r) => r.favours === v.side && r.weight > 0) : all.filter((r) => r.weight >= 40);
  let text = head;
  for (let n = Math.min(3, reasons.length); n > 0; n--) {
    const why = v.side ? ` ${cap(join(reasons.slice(0, n).map((r) => r.text)))}.` : ` ${cap(join(reasons.slice(0, n).map((r) => r.text)))}, but it balances out.`;
    if ((head + why).length <= maxLength) {
      text = head + why;
      break;
    }
  }
  return text.slice(0, maxLength);
}
