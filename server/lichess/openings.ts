import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import type { OpeningView } from "../../shared/types";

/**
 * The name of a game's opening, the way lichess.org names it: from Lichess's official list
 * (https://github.com/lichess-org/chess-openings, built into opening-book.json by
 * `npm run openings`). Each opening is keyed by the position it reaches, so a transposition
 * still gets its name, and the game keeps the name of the last named position it went
 * through (it stays after the game leaves the book).
 */

interface OpeningBook {
  source: string;
  maxPly: number;
  positions: Record<string, [eco: string, name: string]>;
}

export const OPENINGS_PATH = resolve(process.cwd(), "server/lichess/opening-book.json");

let book: OpeningBook | null | undefined;

/** Loaded on first use; null (and no names) if the file is missing. */
function loadBook(): OpeningBook | null {
  if (book !== undefined) return book;
  try {
    book = JSON.parse(readFileSync(OPENINGS_PATH, "utf8")) as OpeningBook;
  } catch {
    book = null;
  }
  return book;
}

/** A position's key: the FEN without the move counters, as in the opening list. */
export const epd = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

const START = epd(new Chess().fen());

/** The game starts from the normal position (not Chess960 or a set-up position). */
export const isStandardStart = (initialFen?: string) => !initialFen || initialFen === "startpos" || epd(initialFen) === START;

/**
 * The opening of a game from the normal start (no names for Chess960 or a set-up position).
 * `moves` are SAN; only the first moves that the list goes up to are looked at.
 */
export function openingFor(moves: readonly string[], initialFen?: string): OpeningView | undefined {
  if (!isStandardStart(initialFen)) return undefined;
  const b = loadBook();
  if (!b) return undefined;
  const chess = new Chess();
  let found: OpeningView | undefined;
  for (const san of moves.slice(0, b.maxPly)) {
    try {
      chess.move(san);
    } catch {
      break;
    }
    const hit = b.positions[epd(chess.fen())];
    if (hit) found = { eco: hit[0], name: hit[1] };
  }
  return found;
}
