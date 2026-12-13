import { DIALOGUE, isTwitchFollowLine, lineContext, type DialogueLine, type LineContext } from "../shared/dialogue";
import type { TalkStyle } from "../shared/game-talk";
import { winChance } from "../shared/material";
import type { GameView, LobbyView, SessionGame } from "../shared/types";
import { pieceMaterial } from "./lichess/musings";

/**
 * She's never quiet for long: after `maxSilenceSec` without a word (from anyone: game talk,
 * chat replies, your own lines), she says something that fits what's going on on stream:
 * - In a game: how she feels, the moment on the board (whose turn, the clocks, the opening or
 *   endgame, winning or losing) or in-game banter; in a long game a musing first, if one is due.
 * - Right after a game: a word about how it went, once she's done talking about it. While she
 *   still is (her ending, or her review of the game on the board) she adds nothing, and above
 *   all doesn't ask for the next opponent yet.
 * - A game lining up: she challenged someone, or someone challenged her.
 * - Waiting for an opponent: jokes, tips, trivia, "anyone up for a game?", chat, a story.
 * - No games for now (Lichess off, or not taking games): the same, minus the board talk and
 *   the calls for an opponent, plus a word about the break.
 */

/** What's going on on stream, as far as her talk is concerned. */
export type StreamSituation =
  | { kind: "game"; view: GameView; style: TalkStyle }
  | { kind: "liningUp"; sent: boolean }
  /** The game is over and she's still talking about it (her ending, or her review on the board). */
  | { kind: "wrappingUp" }
  | { kind: "waiting" }
  | { kind: "break" };

export function readSituation(input: {
  /** The game on stream, still going. */
  game: { view: GameView; style: TalkStyle } | null;
  lobby: LobbyView;
  /** Lichess is connected and she takes games (challenges on Lichess, or the viewer queue). */
  takingGames: boolean;
}): StreamSituation {
  if (input.game) return { kind: "game", ...input.game };
  if (input.lobby.kind === "liningUp") return { kind: "liningUp", sent: Boolean(input.lobby.sent) };
  // A game just started and isn't on the overlay yet.
  if (input.lobby.kind === "playing") return { kind: "liningUp", sent: false };
  // The bot holds the next game until she's done with this one; so does her talk.
  if (input.lobby.kind === "wrappingUp") return { kind: "wrappingUp" };
  return input.takingGames ? { kind: "waiting" } : { kind: "break" };
}

export type IdleKind =
  /** In a game. */
  | "feeling"
  | "moment"
  | "banter"
  /** Between games. */
  | "after"
  | "short"
  | "waiting"
  | "audience"
  | "story"
  | "liningUp"
  | "break";

/** The order she goes through in each situation; a kind with nothing to say is skipped. */
export const ROTATION: Record<StreamSituation["kind"], readonly IdleKind[]> = {
  game: ["feeling", "moment", "banter", "moment"],
  liningUp: ["liningUp", "short"],
  /** Nothing of her own: her review and her ending are the talk, and no call for an opponent. */
  wrappingUp: [],
  waiting: ["short", "waiting", "short", "audience", "short", "story"],
  break: ["short", "break", "audience", "short", "story"],
};

/** A game that ended this recently gets a word about how it went, once. */
export const AFTER_GAME_MS = 10 * 60_000;
/** Under this on a clock, the clock is the moment. */
const LOW_CLOCK_MS = 30_000;
/** The opening: the first moves. The endgame: this many points of pieces or fewer, both sides. */
const OPENING_PLIES = 16;
const ENDGAME_PIECES = 13;

const SHORT_CATEGORIES = new Set(["idle", "beginner_tip", "trivia", "strategy"]);

/** Time on a side's clock at `nowMs`; a clock only runs on its side's turn. */
function clockOf(view: GameView, color: "white" | "black", nowMs: number): number | undefined {
  const ms = view[color].clockMs;
  if (ms === undefined) return undefined;
  const ticking = view.status === "started" && view.clockRunning !== false && view.turn === color;
  return ticking ? ms - Math.max(0, nowMs - view.clockAt) : ms;
}

/** The game-situation lines that fit the board right now, most pressing first. */
export function gameMoments(view: GameView, nowMs: number): string[] {
  const mine = view.trixieColor;
  const theirs = mine === "white" ? "black" : "white";
  const out: string[] = [];
  const theirClock = clockOf(view, theirs, nowMs);
  const myClock = clockOf(view, mine, nowMs);
  if (theirClock !== undefined && theirClock < LOW_CLOCK_MS) out.push("opponent_clock_low");
  if (myClock !== undefined && myClock < LOW_CLOCK_MS) out.push("own_clock_low");
  if (view.moves.length < OPENING_PLIES) out.push("opening_phase");
  else if (pieceMaterial(view.fen) <= ENDGAME_PIECES) out.push("endgame_phase");
  const last = view.evalHistory?.at(-1);
  if (last) {
    const chance = winChance(last.cp, mine);
    out.push(chance >= 0.75 ? "position_winning" : chance <= 0.25 ? "position_losing" : "position_balanced");
  }
  if (view.turn === theirs) out.push("opponent_thinking");
  return out;
}

/** Lines said lately are skipped while there's another one that fits. */
const RECENT = 120;

export interface IdleTalkDeps {
  /** Seconds of silence she allows; 0 = she may stay quiet. */
  maxSilenceSec: () => number;
  /** Nothing is being said or about to be. */
  quiet: () => boolean;
  situation: () => StreamSituation;
  /** The newest finished game this stream. */
  lastGame?: () => SessionGame | undefined;
  /** In a long game, a musing if one is due (said by the bot). */
  forceMusing?: (view: GameView) => DialogueLine | null;
  /** How she feels right now (said by the bot); null when that's switched off. */
  forceFeeling?: (view: GameView) => DialogueLine | null;
  /** False when the line won't be said after all. */
  say: (line: DialogueLine) => unknown;
  /** True when Twitch is active so "follow" promos/outros are relevant; defaults to true. */
  twitchActive?: () => boolean;
  now?: () => number;
  random?: () => number;
  lines?: DialogueLine[];
}

export class IdleTalk {
  private quietSince: number | null = null;
  private turns: Record<StreamSituation["kind"], number> = { game: 0, liningUp: 0, wrappingUp: 0, waiting: 0, break: 0 };
  private recent: string[] = [];
  /** The last game she already talked about. */
  private talkedAbout: string | null = null;

  constructor(private readonly deps: IdleTalkDeps) {}

  private get lines() {
    return this.deps.lines ?? DIALOGUE;
  }

  private allowPlatform(line: DialogueLine): boolean {
    return (this.deps.twitchActive?.() ?? true) || !isTwitchFollowLine(line);
  }

  /** Called every second. Returns what she starts saying, if anything. */
  tick(): DialogueLine | null {
    const now = (this.deps.now ?? Date.now)();
    const max = this.deps.maxSilenceSec() * 1000;
    if (max <= 0 || !this.deps.quiet()) {
      this.quietSince = now;
      return null;
    }
    this.quietSince ??= now;
    if (now - this.quietSince < max) return null;
    this.quietSince = now;

    const situation = this.deps.situation();
    // Still on the last game: the word about how it went waits until she's done too.
    if (situation.kind === "wrappingUp") return null;
    if (situation.kind === "game") {
      const musing = situation.style === "think" ? this.deps.forceMusing?.(situation.view) : null;
      if (musing) return musing;
    } else {
      const last = this.deps.lastGame?.();
      if (last && last.id !== this.talkedAbout && now - last.at < AFTER_GAME_MS) {
        this.talkedAbout = last.id;
        const line = this.sayFrom(this.pool("after", situation, now));
        if (line) return line;
      }
    }

    const rotation = ROTATION[situation.kind];
    for (let i = 0; i < rotation.length; i++) {
      const kind = rotation[this.turns[situation.kind]++ % rotation.length];
      const line =
        kind === "feeling" && situation.kind === "game"
          ? (this.deps.forceFeeling?.(situation.view) ?? null)
          : kind === "moment" && situation.kind === "game"
            ? this.sayMoment(situation.view, now)
            : this.sayFrom(this.pool(kind, situation, now));
      if (line) return line;
    }
    return null;
  }

  /** The lines for one kind of talk in this situation. */
  pool(kind: IdleKind, situation: StreamSituation, now: number): DialogueLine[] {
    const fits = (allowed: LineContext[]) => (l: DialogueLine) => allowed.includes(lineContext(l));
    const library = (l: DialogueLine) => l.enabled && !l.trigger;
    const lobby = fits(["any", "lobby"]);
    switch (kind) {
      case "banter":
        return this.lines.filter((l) => library(l) && SHORT_CATEGORIES.has(l.category) && fits(["any", "game"])(l));
      case "short":
        return this.lines.filter((l) => library(l) && SHORT_CATEGORIES.has(l.category) && lobby(l));
      case "audience":
        return this.lines.filter((l) => library(l) && l.category === "audience" && lobby(l) && this.allowPlatform(l));
      case "story":
        return this.lines.filter((l) => library(l) && l.category === "long_form");
      case "waiting":
        return this.lines.filter((l) => l.enabled && l.trigger === "waiting_for_game");
      case "liningUp": {
        const trigger = situation.kind === "liningUp" && situation.sent ? "lobby_challenge_sent" : "lobby_challenge_coming";
        return this.lines.filter((l) => l.enabled && l.trigger === trigger);
      }
      case "break":
        return this.lines.filter((l) => l.enabled && l.trigger === "lobby_break");
      case "after": {
        const result = this.deps.lastGame?.()?.result;
        if (!result) return [];
        return this.lines.filter(
          (l) => l.enabled && (l.trigger === `lobby_after_${result}` || (!l.trigger && lineContext(l) === `after_${result}`)) && this.allowPlatform(l),
        );
      }
      default:
        return [];
    }
  }

  /** A line for the moment on the board: the most pressing kind that still has something new. */
  private sayMoment(view: GameView, now: number): DialogueLine | null {
    const pools = gameMoments(view, now)
      .map((trigger) => this.lines.filter((l) => l.enabled && l.trigger === trigger))
      .filter((p) => p.length > 0);
    const fresh = pools.find((p) => p.some((l) => !this.recent.includes(l.id)));
    return this.sayFrom(fresh ?? pools[0] ?? []);
  }

  private sayFrom(pool: DialogueLine[]): DialogueLine | null {
    if (pool.length === 0) return null;
    const fresh = pool.filter((l) => !this.recent.includes(l.id));
    const line =
      fresh.length > 0
        ? (fresh[Math.floor((this.deps.random ?? Math.random)() * fresh.length)] ?? fresh[0])
        : pool.reduce((a, b) => (this.recent.indexOf(b.id) > this.recent.indexOf(a.id) ? b : a));
    if (this.deps.say(line) === false) return null;
    this.recent = [line.id, ...this.recent.filter((id) => id !== line.id)].slice(0, RECENT);
    return line;
  }
}
