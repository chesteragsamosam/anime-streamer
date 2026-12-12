import type { DialogueLine } from "./dialogue";
import { LOW_TIME_MS, trixieClockMs } from "./feelings";
import type { FillerKind, GameTalk, GameView } from "./types";

/**
 * How she talks during a game, by its pace:
 * - "think": a long game with time on her clock. She thinks out loud in quiet stretches
 *   (server/lichess/musings.ts) and only the special moves get a comment.
 * - "moves": a fast game, or her clock is low. She comments on moves (the most special thing
 *   about each, at most every `moveGapSec` unless it's urgent) and, in the silences between,
 *   says how she feels (server/lichess/feeling-talk.ts).
 */
export type TalkStyle = "think" | "moves";

export const defaultGameTalk = (): GameTalk => ({
  longGameMin: 8,
  lowClockMin: 3,
  moveGapSec: 30,
  urgentPriority: 75,
  feelingGapSec: 5,
  maxSilenceSec: 30,
});

/** The range and step of each setting (the control room uses these too). */
export const GAME_TALK_LIMITS: Record<keyof GameTalk, { min: number; max: number; step: number }> = {
  longGameMin: { min: 1, max: 180, step: 1 },
  lowClockMin: { min: 0, max: 30, step: 0.5 },
  moveGapSec: { min: 0, max: 300, step: 1 },
  urgentPriority: { min: 0, max: 101, step: 1 },
  feelingGapSec: { min: 0, max: 120, step: 1 },
  maxSilenceSec: { min: 0, max: 600, step: 1 },
};

/** Keeps the valid numbers of `patch` (clamped to their range) on top of `base`. */
export function mergeGameTalk(base: GameTalk, patch: unknown): GameTalk {
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const out = { ...base };
  for (const key of Object.keys(GAME_TALK_LIMITS) as (keyof GameTalk)[]) {
    const v = p[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const { min, max } = GAME_TALK_LIMITS[key];
    out[key] = Math.min(max, Math.max(min, v));
  }
  return out;
}

/** How long Lichess reckons a game lasts, in minutes: the time plus 40 increments. */
export const estimatedMinutes = (limit: { initialMs: number; incrementMs: number }) => (limit.initialMs + 40 * limit.incrementMs) / 60_000;

/** Which way she talks in this game right now. A game without a clock counts as long. */
export function talkStyle(game: GameView, nowMs: number, talk: GameTalk): TalkStyle {
  if (game.clockLimit && estimatedMinutes(game.clockLimit) < talk.longGameMin) return "moves";
  const clock = trixieClockMs(game, nowMs);
  if (clock !== undefined && clock < talk.lowClockMin * 60_000) return "moves";
  return "think";
}

/** Filler talk (thinking out loud, saying how she feels): anything about the board cuts it short. */
export const isMusingLine = (lineId: string | undefined) => Boolean(lineId?.startsWith("muse_"));
export const isFeelingLine = (lineId: string | undefined) => Boolean(lineId?.startsWith("feel_"));
export const isFillerLine = (lineId: string | undefined) => isMusingLine(lineId) || isFeelingLine(lineId);

/** What kind of filler a line of her own talk is (none: game talk proper). */
export function fillerKind(lineId: string, source: "game" | "idle"): FillerKind | undefined {
  if (source === "idle") return "idle";
  return isFeelingLine(lineId) ? "feeling" : isMusingLine(lineId) ? "musing" : undefined;
}

/** Clock pressure only affects incidental talk, never game or review scheduling. */
export function timeTrouble(game: GameView | null, now: number): boolean {
  return game?.status === "started" && game.clockRunning !== false &&
    (trixieClockMs(game, now) ?? Infinity) < LOW_TIME_MS;
}

export function routineTalk(line: DialogueLine, urgent: number): boolean {
  return line.priority < urgent && !line.group.startsWith("end_") &&
    !["review", "explain", "feel_goodNews", "feel_badNews"].includes(line.trigger ?? "");
}
