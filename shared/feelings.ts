import type { Emotion, GameView } from "./types";
import { winChance } from "./material";

/** What Trixie is feeling about the game right now. The overlay's card words it; her face follows it. */
export type FeelingKey =
  | "waiting"
  | "starting"
  | "won"
  | "lost"
  | "tied"
  | "cancelled"
  | "goodNews"
  | "badNews"
  | "rushing"
  | "overTheMoon"
  | "happy"
  | "hopeful"
  | "thinkingHard"
  | "worried"
  | "scared"
  | "holdingOn";

export interface FeelingRead {
  key: FeelingKey;
  /** Her chance of winning (0–1) while a game is on and she has evaluated it. */
  chance?: number;
  /** Moves played, used to vary the wording. */
  turn: number;
  over: boolean;
}

/** Her face for each feeling. */
export const FEELING_EMOTION: Record<FeelingKey, Emotion> = {
  waiting: "neutral",
  starting: "happy",
  won: "happy",
  lost: "sad",
  tied: "neutral",
  cancelled: "thinking",
  goodNews: "happy",
  badNews: "shocked",
  rushing: "scared",
  overTheMoon: "smug",
  happy: "happy",
  hopeful: "neutral",
  thinkingHard: "thinking",
  worried: "thinking",
  scared: "scared",
  holdingOn: "scared",
};

/** Feelings from how likely she is to win, best first. */
const BY_CHANCE: { min: number; key: FeelingKey }[] = [
  { min: 0.9, key: "overTheMoon" },
  { min: 0.75, key: "happy" },
  { min: 0.6, key: "hopeful" },
  { min: 0.4, key: "thinkingHard" },
  { min: 0.25, key: "worried" },
  { min: 0.1, key: "scared" },
  { min: 0, key: "holdingOn" },
];

/** A jump this big in her chances from one move to the next is big news. */
export const BIG_CHANGE = 0.2;
/** Less than this on her clock and she starts to rush. */
export const LOW_TIME_MS = 15_000;

/** Time left on her clock at `nowMs`; her clock only runs on her turn. */
export function trixieClockMs(game: GameView, nowMs: number): number | undefined {
  const ms = game[game.trixieColor].clockMs;
  if (ms === undefined) return undefined;
  const ticking = game.status === "started" && game.clockRunning !== false && game.turn === game.trixieColor;
  return ticking ? ms - Math.max(0, nowMs - game.clockAt) : ms;
}

export function readFeeling(game: GameView | null, nowMs: number): FeelingRead {
  if (!game) return { key: "waiting", turn: 0, over: false };
  const turn = game.moves.length;
  const { status, winner, trixieColor } = game;

  if (status === "aborted" || status === "noStart") return { key: "cancelled", turn, over: true };
  if (status !== "created" && status !== "started") {
    return { key: !winner ? "tied" : winner === trixieColor ? "won" : "lost", turn, over: true };
  }

  const chances = (game.evalHistory ?? []).map((s) => winChance(s.cp, trixieColor));
  const chance = chances.at(-1);
  if (chance === undefined) return { key: "starting", turn, over: false };

  const clock = trixieClockMs(game, nowMs);
  if (game.clockRunning !== false && clock !== undefined && clock < LOW_TIME_MS) return { key: "rushing", chance, turn, over: false };

  const before = chances.at(-2);
  if (before !== undefined && Math.abs(chance - before) >= BIG_CHANGE) {
    return { key: chance > before ? "goodNews" : "badNews", chance, turn, over: false };
  }

  const key = (BY_CHANCE.find((m) => chance >= m.min) ?? BY_CHANCE[BY_CHANCE.length - 1]).key;
  return { key, chance, turn, over: false };
}
