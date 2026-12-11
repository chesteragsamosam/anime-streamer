/**
 * Shapes of the Lichess Bot API messages we use (OpenAPI spec, lichess-org/api).
 * Only the fields this app reads are listed.
 */

export type Color = "white" | "black";

export type Speed = "ultraBullet" | "bullet" | "blitz" | "rapid" | "classical" | "correspondence";

/** GameStatusName. `created` and `started` mean the game is still on. */
export type GameStatus =
  | "created"
  | "started"
  | "aborted"
  | "mate"
  | "resign"
  | "stalemate"
  | "timeout"
  | "draw"
  | "outoftime"
  | "cheat"
  | "noStart"
  | "unknownFinish"
  | "insufficientMaterialClaim"
  | "variantEnd";

export const isOngoing = (status: string) => status === "created" || status === "started";

export interface ChallengeUser {
  id: string;
  name: string;
  rating?: number;
  title?: string | null;
  provisional?: boolean;
}

export type TimeControl =
  | { type: "clock"; limit: number; increment: number; show?: string }
  | { type: "correspondence"; daysPerTurn?: number }
  | { type: "unlimited" };

export interface Challenge {
  id: string;
  url?: string;
  status: string;
  challenger: ChallengeUser;
  destUser: ChallengeUser | null;
  variant: { key: string; name?: string };
  rated: boolean;
  speed: Speed;
  timeControl: TimeControl;
  color: "white" | "black" | "random";
  /** "out" = a challenge this account sent. */
  direction?: "in" | "out";
  /** Set when this challenge is a rematch offer for that game. */
  rematchOf?: string;
  initialFen?: string;
}

/** Values accepted by POST /api/challenge/{id}/decline. */
export type DeclineReason =
  | "generic"
  | "later"
  | "tooFast"
  | "tooSlow"
  | "timeControl"
  | "rated"
  | "casual"
  | "standard"
  | "variant"
  | "noBot"
  | "onlyBot";

export interface GameEventInfo {
  gameId: string;
  fullId: string;
  color?: Color;
  isMyTurn?: boolean;
  opponent?: { id: string | null; username: string; rating?: number; ai?: number };
  status?: { id: number; name: GameStatus };
  winner?: Color;
  speed?: Speed;
  rated?: boolean;
}

export type BotEvent =
  | { type: "challenge"; challenge: Challenge }
  | { type: "challengeCanceled"; challenge: Challenge }
  | { type: "challengeDeclined"; challenge: Challenge & { declineReasonKey?: string } }
  | { type: "gameStart"; game: GameEventInfo }
  | { type: "gameFinish"; game: GameEventInfo };

export interface GamePlayer {
  id?: string | null;
  name?: string | null;
  title?: string | null;
  rating?: number;
  provisional?: boolean;
  /** Set for Lichess's built-in AI (Stockfish level 1–8). */
  aiLevel?: number;
}

export interface GameState {
  type: "gameState";
  /** Space-separated UCI moves from the start position. */
  moves: string;
  /** Milliseconds left. */
  wtime: number;
  btime: number;
  winc: number;
  binc: number;
  status: GameStatus;
  winner?: Color;
  wdraw?: boolean;
  bdraw?: boolean;
  wtakeback?: boolean;
  btakeback?: boolean;
}

export interface GameFull {
  type: "gameFull";
  id: string;
  variant: { key: string; name?: string };
  /** Milliseconds. Absent for correspondence / unlimited. */
  clock?: { initial: number; increment: number } | null;
  speed: Speed;
  rated: boolean;
  white: GamePlayer;
  black: GamePlayer;
  /** "startpos" or a FEN. */
  initialFen: string;
  state: GameState;
}

export type GameStreamMessage =
  | GameFull
  | GameState
  | { type: "chatLine"; room: "player" | "spectator"; username: string; text: string }
  | { type: "opponentGone"; gone: boolean; claimWinInSeconds?: number };
