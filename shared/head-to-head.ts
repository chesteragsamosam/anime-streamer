import type { GameView, HeadToHeadScore, SessionGame } from "./types";

export interface HeadToHead {
  opponent: string;
  /** Every finished game between them, this one included once it's over. Missing: not known. */
  lifetime?: HeadToHeadScore;
  /** Their games on this stream. */
  stream: HeadToHeadScore;
}

export const gamesIn = (s: HeadToHeadScore) => s.wins + s.draws + s.losses;

function add(s: HeadToHeadScore, result: SessionGame["result"]): HeadToHeadScore {
  return {
    wins: s.wins + (result === "win" ? 1 : 0),
    draws: s.draws + (result === "draw" ? 1 : 0),
    losses: s.losses + (result === "loss" ? 1 : 0),
  };
}

/**
 * Trixie's record against the opponent on the board, all time and on this stream. Lichess
 * counted the earlier games when this one started (`opponentInfo.vsTrixie`); this game joins
 * the lifetime count once it's in the stream's results. Null with no game, or an anonymous opponent.
 */
export function headToHead(game: GameView | null, session: readonly SessionGame[]): HeadToHead | null {
  if (!game) return null;
  const name = game[game.trixieColor === "white" ? "black" : "white"].name;
  if (!name || name === "Anonymous") return null;
  const key = name.toLowerCase();
  const theirs = session.filter((g) => g.opponent.toLowerCase() === key);
  const stream = theirs.reduce((s, g) => add(s, g.result), { wins: 0, draws: 0, losses: 0 });
  const past = game.opponentInfo?.vsTrixie;
  const done = theirs.find((g) => g.id === game.id);
  const lifetime = past && (done ? add(past, done.result) : past);
  return { opponent: name, ...(lifetime ? { lifetime } : {}), stream };
}
