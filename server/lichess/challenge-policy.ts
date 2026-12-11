import { gameMinutes } from "../../shared/challenge-terms";
import type { ChallengeSettings } from "../../shared/types";
import type { Challenge, DeclineReason, Speed } from "./types";

/** Slowest last; used to pick "too fast" vs "too slow" when declining. */
const SPEED_ORDER: Speed[] = ["ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence"];

export interface ChallengeContext {
  /** False when accepting is switched off in the dashboard. */
  open: boolean;
  /** A game is running or one was just accepted. Trixie plays one game at a time. */
  busy: boolean;
  /** The engine is up; without it she can't play. */
  engineReady: boolean;
}

/** `onlyBusy`: fine in every way except she's in a game, so it can wait in line instead. */
export type ChallengeDecision = { accept: true } | { accept: false; reason: DeclineReason; why: string; onlyBusy?: true };

const no = (reason: DeclineReason, why: string): ChallengeDecision => ({ accept: false, reason, why });

const isBot = (c: Challenge) => c.challenger.title === "BOT";

/**
 * Decides what to do with an incoming challenge. Pure, so it is easy to test.
 * The decline reason is what Lichess shows the challenger (translated), so it
 * is the most helpful one available; `why` is the plain-words version for the log.
 */
export function decideChallenge(c: Challenge, s: ChallengeSettings, ctx: ChallengeContext): ChallengeDecision {
  const name = c.challenger.id.toLowerCase();
  if (s.blocked.includes(name)) return no("generic", "on the block list");

  if (!ctx.open) return no("later", "not accepting challenges right now");
  if (!ctx.engineReady) return no("later", "engine is not ready");

  // Who
  if (isBot(c) && !s.bots) return no("noBot", "bots are off");
  if (!isBot(c) && !s.humans) return no("onlyBot", "humans are off");

  // What
  const variant = c.variant.key;
  if (variant === "fromPosition") {
    if (!s.fromPosition) return no("standard", "custom start positions are off");
  } else if (variant !== "standard") {
    return no(s.fromPosition ? "variant" : "standard", `variant ${variant}`);
  }

  // Time control
  if (c.timeControl.type !== "clock") return no("timeControl", `${c.timeControl.type} games aren't supported`);
  // Lichess doesn't let bots play UltraBullet at all.
  if (c.speed === "ultraBullet") return no("tooFast", "UltraBullet (not allowed for bots)");
  if (!(s.speeds as readonly string[]).includes(c.speed)) {
    const allowed = s.speeds.map((sp) => SPEED_ORDER.indexOf(sp));
    const at = SPEED_ORDER.indexOf(c.speed);
    const tooFast = allowed.length > 0 && at < Math.min(...allowed);
    return no(tooFast ? "tooFast" : "tooSlow", `${c.speed} is off`);
  }
  const { limit, increment } = c.timeControl;
  if (limit < s.minInitialSec) return no("tooFast", `starting time ${limit}s is under ${s.minInitialSec}s`);
  if (limit > s.maxInitialSec) return no("tooSlow", `starting time ${limit}s is over ${s.maxInitialSec}s`);
  if (increment < s.minIncrementSec || increment > s.maxIncrementSec) {
    return no("timeControl", `increment ${increment}s is outside ${s.minIncrementSec}–${s.maxIncrementSec}s`);
  }
  const minutes = gameMinutes(limit, increment);
  if (s.maxGameMin > 0 && minutes > s.maxGameMin) return no("tooSlow", `a ${minutes}-minute game is over the ${s.maxGameMin}-minute limit`);

  // Rated / casual. "rated" = "send me a rated challenge instead", and vice versa.
  if (c.rated && !s.rated) return no("casual", "rated games are off");
  if (c.rated && !(s.ratedSpeeds as readonly string[]).includes(c.speed)) return no("casual", `${c.speed} is casual only`);
  if (c.rated && isBot(c) && !s.ratedBots) return no("casual", "no rated games against bots");
  if (!c.rated && !s.casual) return no("rated", "casual games are off");

  // Rating
  const rating = c.challenger.rating;
  if (c.challenger.provisional && !s.provisional) return no("generic", "provisional rating");
  if (rating !== undefined && (rating < s.minRating || rating > s.maxRating)) {
    return no("generic", `rating ${rating} is outside ${s.minRating}–${s.maxRating}`);
  }

  if (c.rematchOf && !s.rematches) return no("generic", "rematches are off");

  // Last, so a challenge she'd never take is declined with its real reason, not "later".
  if (ctx.busy) return { accept: false, reason: "later", why: "already playing a game", onlyBusy: true };
  return { accept: true };
}

/** "3+2", "½+0", "1½+1". `limitSec` and `incrementSec` in seconds. */
export function formatClock(limitSec: number, incrementSec: number): string {
  const minutes = limitSec / 60;
  const fractions: Record<number, string> = { 0.25: "¼", 0.5: "½", 0.75: "¾", 1.5: "1½" };
  const m = Number.isInteger(minutes) ? String(minutes) : (fractions[minutes] ?? minutes.toFixed(1));
  return `${m}+${incrementSec}`;
}

/** "rated blitz 3+2" */
export function describeChallenge(c: Challenge): string {
  const tc = c.timeControl.type === "clock" ? formatClock(c.timeControl.limit, c.timeControl.increment) : c.timeControl.type;
  const variant = c.variant.key === "standard" ? "" : ` ${c.variant.name ?? c.variant.key}`;
  return `${c.rated ? "rated" : "casual"} ${c.speed}${variant} ${tc}`;
}

/**
 * Starting times Lichess accepts when sending a challenge, in seconds:
 * 0, 15, 30, 45, 60, 90, then any multiple of 60 up to 10800.
 */
export function isValidChallengeLimit(sec: number): boolean {
  if (!Number.isInteger(sec) || sec < 0 || sec > 10_800) return false;
  return [0, 15, 30, 45, 90].includes(sec) || sec % 60 === 0;
}

/**
 * One game at a time: what to do when Lichess says a game started. "known": already playing it
 * (a repeat, or resumed after a reconnect). "refuse": another game is still on, so this one gets
 * aborted (it slipped past the busy check). "play": a new game, and she's free.
 */
export function admitGame(id: string, games: readonly { id: string; finished: boolean }[]): "known" | "play" | "refuse" {
  if (games.some((g) => g.id === id)) return "known";
  return games.some((g) => !g.finished) ? "refuse" : "play";
}
