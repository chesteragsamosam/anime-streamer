import { Chess, type Move, type Square } from "chess.js";
import type { GameView, HeadToHeadScore, PlayerView, RematchMoment } from "../../shared/types";
import { formatClock } from "./challenge-policy";
import { openingFor } from "./openings";
import type { ExportedGame } from "./api";
import type { Color, GameFull, GamePlayer, GameState } from "./types";

/** The last move, as much as the commentary needs: which piece, whose, and anything special. */
export interface LastMove {
  /** p n b r q k */
  piece: string;
  color: Color;
  san: string;
  /** chess.js flags: k / q castling, e en passant, p promotion, c capture… */
  flags: string;
  /** n b r q when a pawn promoted. */
  promotion?: string;
  /** Squares, e.g. "g1" → "f3". */
  from: string;
  to: string;
  /** p n b r q: the piece it took, if any. */
  captured?: string;
}

export interface ReplayedGame {
  fen: string;
  /** SAN, for the move list. */
  san: string[];
  /** Normalised UCI (castling as e1g1), for the engine and the board highlight. */
  uci: string[];
  turn: Color;
  last?: LastMove;
  /** The move before the last one. */
  previous?: LastMove;
  /** The position before the last move (FEN). */
  before?: string;
}

/**
 * Replays Lichess's UCI move list. Castling may arrive as king-to-rook (e1h1,
 * Chess960 style) or king-two-squares (e1g1); both are accepted, and the
 * output always uses e1g1 because Patricia runs in standard mode.
 * Throws if a move is illegal (a desync worth noticing, not hiding).
 */
export function replayMoves(initialFen: string | undefined, moves: string): ReplayedGame {
  const chess = initialFen && initialFen !== "startpos" ? new Chess(initialFen) : new Chess();
  const san: string[] = [];
  const uci: string[] = [];
  const list = moves.trim() ? moves.trim().split(/\s+/) : [];
  let last: LastMove | undefined;
  let previous: LastMove | undefined;
  let before: string | undefined;
  for (const m of list) {
    before = chess.fen();
    const played = playUci(chess, m);
    san.push(played.san);
    uci.push(`${played.from}${played.to}${played.promotion ?? ""}`);
    previous = last;
    last = {
      piece: played.piece,
      color: played.color === "w" ? "white" : "black",
      san: played.san,
      flags: played.flags,
      promotion: played.promotion,
      from: played.from,
      to: played.to,
      captured: played.captured,
    };
  }
  return { fen: chess.fen(), san, uci, turn: chess.turn() === "w" ? "white" : "black", last, previous, before };
}

function playUci(chess: Chess, m: string): Move {
  const from = m.slice(0, 2) as Square;
  const to = m.slice(2, 4) as Square;
  const promotion = m.length > 4 ? m[4] : undefined;
  const piece = chess.get(from);
  const target = chess.get(to);
  if (piece?.type === "k" && target?.type === "r" && target.color === piece.color) {
    return chess.move(to.charCodeAt(0) > from.charCodeAt(0) ? "O-O" : "O-O-O");
  }
  return chess.move({ from, to, promotion });
}

function playerView(p: GamePlayer, clockMs: number | undefined): PlayerView {
  const name = p.aiLevel ? `Stockfish level ${p.aiLevel}` : (p.name ?? p.id ?? "Anonymous");
  return {
    name,
    title: p.title ?? undefined,
    rating: p.rating,
    clockMs,
  };
}

/** Which side the bot account plays in this game, or null if it isn't in it. */
export function botColor(full: GameFull, botId: string): Color | null {
  const id = botId.toLowerCase();
  if (full.white.id?.toLowerCase() === id) return "white";
  if (full.black.id?.toLowerCase() === id) return "black";
  return null;
}

/** Builds what the overlay shows from Lichess's full game + latest state. */
export function buildGameView(
  full: GameFull,
  state: GameState,
  trixieColor: Color,
  now: number,
  engine: { evalCp?: number; mate?: number } = {},
): { view: GameView; replay: ReplayedGame } {
  const replay = replayMoves(full.initialFen, state.moves);
  const hasClock = Boolean(full.clock);
  const view: GameView = {
    id: full.id,
    url: `https://lichess.org/${full.id}`,
    fen: replay.fen,
    lastMove: replay.uci.at(-1),
    trixieColor,
    white: playerView(full.white, hasClock ? state.wtime : undefined),
    black: playerView(full.black, hasClock ? state.btime : undefined),
    turn: replay.turn,
    moves: replay.san,
    status: state.status,
    winner: state.winner,
    speed: full.speed,
    timeControl: full.clock ? formatClock(full.clock.initial / 1000, full.clock.increment / 1000) : undefined,
    clockLimit: full.clock ? { initialMs: full.clock.initial, incrementMs: full.clock.increment } : undefined,
    rated: full.rated,
    ...(full.initialFen && full.initialFen !== "startpos" ? { initialFen: full.initialFen } : {}),
    opening: openingFor(replay.san, full.initialFen),
    evalCp: engine.evalCp,
    mate: engine.mate,
    // Lichess starts the clocks once both players have made their first move.
    clockRunning: replay.san.length >= 2,
    clockAt: now,
  };
  return { view, replay };
}

/** The result from Trixie's point of view, or null while the game is on / if it was aborted. */
export function resultFor(status: string, winner: Color | undefined, trixieColor: Color): "win" | "loss" | "draw" | null {
  if (status === "created" || status === "started" || status === "aborted" || status === "noStart") return null;
  if (winner) return winner === trixieColor ? "win" : "loss";
  return "draw";
}

/**
 * Trixie's record in exported games (LichessApi.gamesVs), from her side. Aborted games don't count,
 * and neither does `skipId` (the game on now, which the overlay adds once it's over).
 */
export function recordVs(
  games: readonly { id: string; status: string; winner?: Color; players: { white: { user?: { id: string } } } }[],
  trixieId: string,
  skipId?: string,
): HeadToHeadScore {
  const score: HeadToHeadScore = { wins: 0, draws: 0, losses: 0 };
  const me = trixieId.toLowerCase();
  for (const g of games) {
    if (g.id === skipId) continue;
    const color: Color = g.players.white.user?.id?.toLowerCase() === me ? "white" : "black";
    const r = resultFor(g.status, g.winner, color);
    if (r === "win") score.wins++;
    else if (r === "loss") score.losses++;
    else if (r === "draw") score.draws++;
  }
  return score;
}

/** The export is newest first. Skip void games, but never pass off an older game as the latest. */
export function lastRematchMoment(
  games: readonly ExportedGame[],
  trixieId: string,
  opponentId: string,
  skipId: string,
): RematchMoment | undefined {
  const me = trixieId.toLowerCase();
  const them = opponentId.toLowerCase();
  for (const game of games) {
    if (game.id === skipId) continue;
    const white = game.players.white.user?.id.toLowerCase();
    const black = game.players.black.user?.id.toLowerCase();
    const color = white === me && black === them ? "white" : black === me && white === them ? "black" : null;
    if (!color) continue;
    const result = resultFor(game.status, game.winner, color);
    if (!result) continue;
    if (game.status === "stalemate" && !game.winner) return "stalemate";
    if (game.status === "draw" && !game.winner) return "draw";
    if (!game.winner) return undefined;
    if (game.status === "mate") return result === "win" ? "won_by_mate" : "lost_by_mate";
    if (game.status === "outoftime") return result === "win" ? "won_on_time" : "lost_on_time";
    return undefined;
  }
  return undefined;
}
