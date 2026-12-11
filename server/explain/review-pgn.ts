import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { stripTags } from "../../shared/voice";
import type { Side, Verdict } from "./judge";

/**
 * Every game she reviewed after it ended, as PGN, all in one file (data/reviews.pgn, a game
 * appended after each review). What she said in the review is in it as comments, after the move
 * each line was about; the mistakes she went through are marked ? / ?? with Stockfish's better
 * move as a variation. Opens in any chess GUI (Lichess study import, ChessBase, SCID…).
 */
export const REVIEW_PGN_PATH = resolve(process.cwd(), "data/reviews.pgn");

export interface ReviewedPlayer {
  name: string;
  rating?: number;
  title?: string;
}

export interface ReviewedGame {
  id: string;
  url?: string;
  /** When the game ended (ms): the PGN's date. */
  endedAt: number;
  white: ReviewedPlayer;
  black: ReviewedPlayer;
  status: string;
  winner?: Side;
  /** The starting position (FEN). */
  start: string;
  /** Every move, in SAN. */
  san: string[];
  rated?: boolean;
  speed?: string;
  clockLimit?: { initialMs: number; incrementMs: number };
  opening?: { eco: string; name: string };
  /** The mistakes and blunders her review went through, by move (1 = the first). */
  marks: { ply: number; verdict: Verdict; better?: string }[];
  /** What she said, in order, each with the move it was about (0 = before the first move). */
  comments: { ply: number; text: string }[];
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const UNFINISHED = new Set(["created", "started", "aborted", "noStart", "unknownFinish"]);
const NAG: Partial<Record<Verdict, string>> = { inaccuracy: "$6", mistake: "$2", blunder: "$4" };

export function pgnResult(g: Pick<ReviewedGame, "status" | "winner">): string {
  if (g.winner) return g.winner === "white" ? "1-0" : "0-1";
  return UNFINISHED.has(g.status) ? "*" : "1/2-1/2";
}

const tag = (name: string, value: string) => `[${name} "${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]`;
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function pgnDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}

/** Her words for a PGN comment: no audio tags, no braces (they'd end the comment), one line. */
const commentText = (text: string) => stripTags(text).replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

/** Wraps movetext under 80 characters a line (PGN export format); a comment may break anywhere. */
function wrap(text: string, width = 79): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

/** One game, as PGN. */
export function reviewPgn(g: ReviewedGame): string {
  const result = pgnResult(g);
  const fenParts = g.start.split(" ");
  const firstBlack = fenParts[1] === "b";
  const firstNo = Number(fenParts[5]) || 1;
  const custom = g.start !== START_FEN;

  const headers = [
    tag("Event", g.speed ? `${g.rated ? "Rated" : "Casual"} ${g.speed} game` : `${g.rated ? "Rated" : "Casual"} game`),
    tag("Site", g.url ?? `https://lichess.org/${g.id}`),
    tag("Date", pgnDate(g.endedAt)),
    tag("Round", "-"),
    tag("White", g.white.name),
    tag("Black", g.black.name),
    tag("Result", result),
    ...(g.white.title ? [tag("WhiteTitle", g.white.title)] : []),
    ...(g.black.title ? [tag("BlackTitle", g.black.title)] : []),
    ...(g.white.rating ? [tag("WhiteElo", String(g.white.rating))] : []),
    ...(g.black.rating ? [tag("BlackElo", String(g.black.rating))] : []),
    ...(g.clockLimit ? [tag("TimeControl", `${Math.round(g.clockLimit.initialMs / 1000)}+${Math.round(g.clockLimit.incrementMs / 1000)}`)] : []),
    ...(g.opening ? [tag("ECO", g.opening.eco), tag("Opening", g.opening.name)] : []),
    tag("Termination", g.status === "outoftime" || g.status === "timeout" ? "Time forfeit" : capFirst(g.status)),
    tag("Annotator", "Trixie"),
    ...(custom ? [tag("SetUp", "1"), tag("FEN", g.start)] : []),
  ];

  // Her lines about one move become one comment: some readers (chess.js) refuse two in a row.
  const words = new Map<number, string[]>();
  for (const c of g.comments) {
    const text = commentText(c.text);
    if (!text) continue;
    const ply = Math.min(Math.max(0, c.ply), g.san.length);
    words.set(ply, [...(words.get(ply) ?? []), text]);
  }
  const said = (ply: number) => {
    const w = words.get(ply);
    return w?.length ? `{ ${w.join(" ")} }` : null;
  };
  const marks = new Map(g.marks.map((m) => [m.ply, m]));

  /** The move number and whose move, for ply k (1 = the first move). */
  const numberOf = (k: number) => {
    const i = k - 1 + (firstBlack ? 1 : 0);
    return { no: firstNo + Math.floor(i / 2), white: i % 2 === 0 };
  };

  const intro = said(0);
  const tokens: string[] = intro ? [intro] : [];
  // After a comment or a variation, a Black move needs its number again ("7... Nf6").
  let interrupted = tokens.length > 0;
  g.san.forEach((san, idx) => {
    const k = idx + 1;
    const { no, white } = numberOf(k);
    const num = white ? `${no}.` : idx === 0 || interrupted ? `${no}...` : "";
    tokens.push(num ? `${num} ${san}` : san);
    interrupted = false;
    const mark = marks.get(k);
    const nag = mark && NAG[mark.verdict];
    if (nag) tokens.push(nag);
    const note = said(k);
    if (note) {
      tokens.push(note);
      interrupted = true;
    }
    if (mark?.better && mark.better !== san) {
      tokens.push(`(${white ? `${no}.` : `${no}...`} ${mark.better})`);
      interrupted = true;
    }
  });
  tokens.push(result);
  return `${headers.join("\n")}\n\n${wrap(tokens.join(" "))}\n`;
}

/** Adds one game to the file (made if missing), a blank line after it. */
export function appendReviewPgn(g: ReviewedGame, path = REVIEW_PGN_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${reviewPgn(g)}\n`);
}
