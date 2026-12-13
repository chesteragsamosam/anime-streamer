import type {
  AcceptMode,
  BotSettings,
  ChallengeLogEntry,
  ChallengeSummary,
  ChallengeUserRequest,
  LobbyView,
  EvalSample,
  GameView,
  OpponentInfo,
  Ratings,
} from "../../shared/types";
import { CLOCK_SPEEDS } from "../../shared/types";
import { skillLabel } from "../config";
import { log } from "../log";
import { store } from "../store";
import type { PatriciaEngine, SearchResult } from "../engine/patricia";
import { toWhitePov, type UciScore } from "../engine/uci";
import { LichessHttpError, type Account, type LichessApi, type PerfStat } from "./api";
import { admitGame, decideChallenge, describeChallenge, formatClock, isValidChallengeLimit } from "./challenge-policy";
import { botColor, buildGameView, lastRematchMoment, recordVs, replayMoves, resultFor, type ReplayedGame } from "./game-state";
import { openingFor } from "./openings";
import { repertoireMove, signatureOf } from "./repertoire";
import { judgeOpponentMove, judgeOwnMove, pickReaction, type Judgement } from "./move-judge";
import { compensation, type Compensation } from "./compensation";
import { pushEval, shouldAcceptDraw, shouldOfferDraw, shouldResign, toScore, type EvalPoint } from "./eval-policy";
import { readNdjson } from "./ndjson";
import { MoveCommentator } from "./move-comments";
import { moveEvents } from "./move-events";
import { Musings } from "./musings";
import { FeelingTalk } from "./feeling-talk";
import { GameIntro } from "./game-intro";
import { talkStyle, type TalkStyle } from "../../shared/game-talk";
import { EndLines } from "./game-end";
import { speechQueue } from "../speech-queue";
import { ownTalk } from "../own-talk";
import type { DialogueLine } from "../../shared/dialogue";
import type { ChallengeOutcome, LookupResult } from "./viewer-queue";
import { loadSettings, parseSettings, saveSettings } from "./settings";
import {
  isOngoing,
  type BotEvent,
  type Challenge,
  type Color,
  type GameFull,
  type GamePlayer,
  type GameState,
  type GameStreamMessage,
} from "./types";

/** The most of an opponent's Lichess bio she keeps (Lichess allows 400 characters). */
const BIO_MAX = 400;

/** Lichess sends a keep-alive every 7 s; this long without one means the connection is dead. */
const EVENT_IDLE_MS = 30_000;
/** The game stream's keep-alive rate isn't documented; reconnecting is harmless (gameFull is resent). */
const GAME_IDLE_MS = 60_000;
/** A realtime challenge expires after 20 s, so an accepted / sent one that never starts is forgotten after this. */
const ACCEPT_HOLD_MS = 30_000;
/** After a game she finishes talking before the next one; but never waits longer than this. */
const WRAP_UP_MAX_MS = 120_000;
/** The longest the next game waits for her after-game review on the board (every important moment). */
const REVIEW_WAIT_MAX_MS = 600_000;
/** How often to check whether she's done talking. */
const WRAP_UP_POLL_MS = 500;
const MOVE_RETRIES = 4;
/** How long a gameFinish event waits for the game stream's final position. */
const FINISH_GRACE_MS = 2_500;
const RECENT_MAX = 15;
const PENDING_MAX = 10;
/** After offering a draw, she waits this many of her moves before offering again. */
const DRAW_OFFER_COOLDOWN_MOVES = 10;
/** How long the admin's own challenges stay open on Lichess. */
const ADMIN_CHALLENGE_WAIT_MS = 60_000;
/** Trixie's ratings are fetched at most this often (refreshed after each game). */
const RATINGS_TTL_MS = 5 * 60_000;
/** How often to check whether she's been quiet long enough to think out loud or say how she feels. */
const TALK_TICK_MS = 1_000;
/** Lichess updates ratings a moment after a game ends. */
const RATINGS_AFTER_GAME_MS = 5_000;
const LICHESS_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

function summarize(c: Challenge, user = c.challenger): ChallengeSummary {
  return {
    id: c.id,
    user: user.name,
    title: user.title ?? undefined,
    rating: user.rating,
    provisional: user.provisional,
    label: describeChallenge(c),
    at: Date.now(),
  };
}

interface Game {
  id: string;
  full: GameFull | null;
  state: GameState | null;
  replay: ReplayedGame | null;
  color: Color | null;
  opponent: string;
  engineEval: { evalCp?: number; mate?: number };
  /** Her evaluations from White's side, for the overlay's mood graph. */
  history: EvalSample[];
  opponentInfo?: OpponentInfo;
  /** Her evaluations, from her side, one per position she searched. Drives draws and resigning. */
  evals: EvalPoint[];
  /** Ply at which she last offered a draw. */
  lastDrawOfferPly: number | null;
  /** She has resigned; don't move or resign again while Lichess confirms. */
  resigning: boolean;
  /** Ply number Trixie is currently searching, so one position is never searched twice. */
  searchingPly: number;
  /** Ply at which the opponent's draw / takeback offer was answered. */
  drawAnsweredPly: number;
  takebackAnsweredPly: number;
  moveFailures: number;
  /** Ply last looked at for a move comment; null until the first position arrives. */
  commentedPly: number | null;
  /** The score of the line she last played (her side), for judging the opponent's reply. */
  lastChosen?: { ply: number; score: UciScore };
  /** Her move at this ply got a reaction (sacrifice, blunder…), so no ordinary move comment. */
  reactedPly: number;
  /** She plays her favorite openings this game (rolled once, from play.openingChance). */
  book: boolean;
  /** She already said her favorite-opening line this game. */
  favoriteSaid: boolean;
  /** The material situation she last said she's down in but better ("my rook for their bishop"). */
  compensationSaid?: string;
  finished: boolean;
  abort: AbortController;
}

/**
 * Trixie on Lichess: listens for challenges, takes the ones that fit the
 * dashboard's rules (or asks the admin), and plays each game with Patricia.
 * One game at a time is offered; any game Lichess says is running is played.
 */
/** The viewer queue, as the bot sees it. */
export interface ChallengeLine {
  /** The line moves by itself (the viewer queue's auto switch), so a Lichess challenger won't be stuck. */
  moving(): boolean;
  /** People waiting in line. */
  waiting(): number;
  /** Puts a Lichess challenger in line; false when it's full. */
  add(c: { id: string; userId: string; name: string }): boolean;
  /** Their challenge was withdrawn. */
  remove(challengeId: string): boolean;
}

export class LichessBot {
  private account: Account | null = null;
  private games = new Map<string, Game>();
  /** The game the overlay shows. */
  private featuredId: string | null = null;
  private acceptedHold: NodeJS.Timeout | null = null;
  /** A challenge Trixie sent that is still open; aborting it withdraws the challenge. */
  private outgoing: AbortController | null = null;
  /** Who the challenge out is to (for the overlay). */
  private outgoingTo: string | null = null;
  /** A challenge she'll accept, or a user she'll challenge, once she's done talking about the last game. */
  private afterTalk: { id: string; user: string; sent: boolean } | null = null;
  private lastGameEnd = 0;
  private ratingsCache: { at: number; perfs: Partial<Record<string, PerfStat>> } | null = null;
  /** Challenges waiting for the admin in "ask" mode. */
  private pending = new Map<string, Challenge>();
  /** Challenges sent on Lichess that wait in the viewer queue for their turn (auto mode). */
  private queued = new Map<string, Challenge>();
  private line: ChallengeLine | null = null;

  /** Connects the viewer queue, so challenges that arrive while she's busy wait in line. */
  useQueue(line: ChallengeLine) {
    this.line = line;
  }

  /** The Stockfish explainer (server/explain), when it's on: it says blunders once they're punished. */
  private explainer: { ownsBlunders(): boolean; reviewing?(): boolean } | null = null;

  useExplainer(explainer: { ownsBlunders(): boolean; reviewing?(): boolean } | null) {
    this.explainer = explainer;
  }
  private searches = 0;
  private engineReady = false;
  private readonly stopper = new AbortController();
  /** A funny line after moves in the game on stream. */
  private readonly commentator = new MoveCommentator({
    mode: () => store.state.moveComments,
    style: () => this.talkNow()?.style ?? "moves",
    talk: () => store.state.gameTalk,
    // Saying how she feels (or idle talk) doesn't count as talking: a move comment cuts it short.
    quiet: () => {
      const { speaking, queue } = store.state;
      return queue.length === 0 && (!speaking || speaking.filler === "idle" || speaking.filler === "feeling");
    },
    queueEmpty: () => store.state.queue.length === 0,
    say: (line) => {
      const filler = this.speakingFiller();
      const said = ownTalk.say(line, "game");
      // The board comes first: a comment cuts filler talk (a musing only for urgent moves, see quiet) short.
      if (said && filler) speechQueue.stop();
      return said;
    },
  });
  /** At the start of the game on stream: she greets her opponent by name, then names the opening. */
  private readonly intro = new GameIntro({
    // Filler talk (idle talk, how she feels) doesn't hold it up: the game starting cuts it short.
    quiet: () => {
      const { speaking, queue } = store.state;
      return queue.length === 0 && !ownTalk.writing() && (!speaking || speaking.filler === "idle" || speaking.filler === "feeling");
    },
    say: (line, verifiedRematch) => {
      const filler = this.speakingFiller();
      const said = ownTalk.say(line, "game", verifiedRematch ? { asWritten: true } : undefined);
      if (said && filler) speechQueue.stop();
      if (said) log.info("lichess", `Game start (${line.trigger}): “${line.text}”`);
      return said;
    },
  });
  /** In the silences of a fast game, how she feels right now. */
  private readonly feelings = new FeelingTalk({
    gapSec: () => store.state.gameTalk.feelingGapSec,
    quiet: () => !store.state.speaking && store.state.queue.length === 0,
    say: (line) => ownTalk.say(line, "game"),
  });
  /** Her paragraph when the game on stream ends. */
  private readonly endLines = new EndLines();
  /** Thinking out loud in quiet stretches of the game on stream. */
  private readonly musings = new Musings({
    mode: () => store.state.musings,
    quiet: () => !store.state.speaking && store.state.queue.length === 0,
    say: (line) => {
      const said = ownTalk.say(line, "game");
      if (said) log.info("lichess", `Thinking out loud (${line.trigger}): “${line.title ?? line.id}”`);
      return said;
    },
  });

  constructor(
    private readonly api: LichessApi,
    private readonly engine: PatriciaEngine | null,
  ) {
    const { settings, warning } = loadSettings();
    if (warning) log.warn("lichess", warning);
    store.setBot({ settings });
    this.engine?.setSkill(settings.play.skillLevel);
  }

  private get settings(): BotSettings {
    return store.state.bot.settings;
  }

  async start() {
    await this.startEngine();

    store.setService("lichess", { state: "connecting", detail: "Checking the account" });
    try {
      this.account = await this.api.account();
    } catch (err) {
      const bad = err instanceof LichessHttpError && err.status === 401;
      const detail = bad ? "Token rejected (401). Check LICHESS_TOKEN and its bot:play scope." : errText(err);
      store.setService("lichess", { state: "error", detail });
      log.error("lichess", detail);
      return;
    }
    if (this.account.title !== "BOT") {
      const detail = `${this.account.username} is not a BOT account. Run \`pnpm lichess:upgrade\` (irreversible).`;
      store.setService("lichess", { state: "error", detail });
      log.error("lichess", detail);
      return;
    }
    store.setBot({ account: this.account.username });
    log.info("lichess", `Signed in as ${this.account.username}`);
    void this.ratings();
    // Keeps the overlay's ratings current even between games (the cache limits real requests).
    const refresh = setInterval(() => void this.ratings(), RATINGS_TTL_MS);
    refresh.unref();
    this.stopper.signal.addEventListener("abort", () => clearInterval(refresh));
    const talk = setInterval(() => this.talkTick(), TALK_TICK_MS);
    talk.unref();
    this.stopper.signal.addEventListener("abort", () => clearInterval(talk));
    void this.eventLoop();
  }

  /** The real game on stream, still going, and how she talks in it right now. */
  private talkNow(): { view: GameView; style: TalkStyle } | null {
    const g = this.featuredId ? this.games.get(this.featuredId) : undefined;
    const view = store.state.game;
    if (!g || g.finished || view?.id !== g.id) return null;
    return { view, style: talkStyle(view, Date.now(), store.state.gameTalk) };
  }

  /** She's saying filler talk (thinking out loud, how she feels, idle talk), which the game may cut short. */
  private speakingFiller() {
    const s = store.state.speaking;
    return Boolean(s?.filler);
  }

  /** The game on stream, still going, and how she talks in it (for her idle talk: server/idle-talk.ts). */
  gameOnStream(): { view: GameView; style: TalkStyle } | null {
    return this.talkNow();
  }

  /** She has been quiet too long in a long game: a musing, if one is due. */
  forceMusing(view: GameView): DialogueLine | null {
    return this.musings.force(view);
  }

  /** She has been quiet too long in a game: how she feels (null when that's switched off). */
  forceFeeling(view: GameView): DialogueLine | null {
    return this.feelings.force(view);
  }

  /**
   * In a quiet stretch of the game on stream: a long game gets her thinking out loud; a fast
   * one (or her clock is low) gets short lines about how she feels.
   */
  private talkTick() {
    this.publishLobby();
    const now = this.talkNow();
    // The greeting and the opening come first; how she feels can wait for the next quiet moment.
    if (this.intro.tick(now?.view ?? null)) return;
    this.musings.tick(now?.style === "think" ? now.view : null);
    this.feelings.tick(now?.style === "moves" ? now.view : null);
  }

  async stop() {
    this.stopper.abort();
    for (const g of this.games.values()) g.abort.abort();
    await this.engine?.quit();
  }

  // ── Engine ──────────────────────────────────────────────

  private async startEngine() {
    if (!this.engine) return;
    store.setService("engine", { state: "connecting", detail: "Starting Patricia" });
    try {
      await this.engine.start();
      this.engineReady = true;
      this.showEngine();
      log.info("engine", `${this.engine.name} ready, skill ${this.engine.skill} (${skillLabel(this.engine.skill)})`);
    } catch (err) {
      store.setService("engine", { state: "error", detail: errText(err) });
      log.error("engine", errText(err));
    }
  }

  private showEngine() {
    if (!this.engine) return;
    store.setService("engine", {
      state: "ok",
      detail: `${this.engine.name} · skill ${this.engine.skill} (${skillLabel(this.engine.skill)})`,
    });
  }

  /** Called by the engine when its process dies; it restarts on the next search. */
  onEngineExit(code: number | null) {
    store.setService("engine", { state: "error", detail: `Crashed (code ${code ?? "?"}); restarts on the next move` });
    log.error("engine", `Patricia exited (code ${code ?? "?"})`);
  }

  // ── Event stream ────────────────────────────────────────

  private async eventLoop() {
    const signal = this.stopper.signal;
    let backoff = 2_000;
    while (!signal.aborted) {
      try {
        store.setService("lichess", { state: "connecting", detail: "Opening the event stream" });
        const body = await this.api.stream("/api/stream/event", signal);
        // Pick up any game already in progress before reading events, so she counts as busy
        // before the stream's open challenges arrive (Lichess doesn't promise gameStart comes first).
        await this.resumeGames();
        store.setService("lichess", { state: "ok", detail: `Online as ${this.account?.username}` });
        backoff = 2_000;
        await readNdjson(body, (m) => this.onEvent(m as BotEvent), {
          idleMs: EVENT_IDLE_MS,
          onBadLine: (l) => log.warn("lichess", `Unreadable event: ${l.slice(0, 120)}`),
        });
        if (!signal.aborted) log.warn("lichess", "Event stream closed, reconnecting");
      } catch (err) {
        if (signal.aborted) break;
        if (err instanceof LichessHttpError && err.status === 401) {
          store.setService("lichess", { state: "error", detail: "Token rejected (401)" });
          log.error("lichess", "Token rejected (401); stopped");
          return;
        }
        log.warn("lichess", `Event stream: ${errText(err)}`);
      }
      if (signal.aborted) break;
      const wait = Math.max(backoff, this.api.rateLimitedForMs);
      store.setService("lichess", { state: "error", detail: `Disconnected, retrying in ${Math.round(wait / 1000)}s` });
      await sleep(wait, signal);
      backoff = Math.min(backoff * 2, 60_000);
    }
  }

  private onEvent(ev: BotEvent) {
    switch (ev.type) {
      case "challenge":
        void this.onChallenge(ev.challenge);
        break;
      case "challengeCanceled":
        // Withdrawn while she was finishing her talk: nothing to accept any more.
        if (this.afterTalk?.id === ev.challenge.id) {
          this.afterTalk = null;
          this.addRecent({ ...summarize(ev.challenge), outcome: "canceled", reason: "they withdrew it" });
        }
        if (this.queued.delete(ev.challenge.id) && this.line?.remove(ev.challenge.id)) {
          this.addRecent({ ...summarize(ev.challenge), outcome: "canceled", reason: "they withdrew it" });
        }
        if (this.pending.delete(ev.challenge.id)) {
          this.publishPending();
          this.addRecent({ ...summarize(ev.challenge), outcome: "canceled", reason: "they withdrew it" });
        }
        break;
      case "challengeDeclined":
        if (ev.challenge.direction === "out" || ev.challenge.challenger.id.toLowerCase() === this.account?.id.toLowerCase()) {
          this.clearAcceptHold();
          const to = ev.challenge.destUser ?? ev.challenge.challenger;
          this.addRecent({ ...summarize(ev.challenge, to), outcome: "they declined", reason: ev.challenge.declineReasonKey });
          log.info("lichess", `${to.name} declined Trixie's challenge${ev.challenge.declineReasonKey ? ` (${ev.challenge.declineReasonKey})` : ""}`);
        }
        break;
      case "gameStart": {
        // One game at a time: a game that slipped past the busy check is aborted, not played.
        const admit = admitGame(ev.game.gameId, [...this.games.values()]);
        if (admit === "refuse") {
          void this.refuseSecondGame(ev.game.gameId);
          break;
        }
        this.clearAcceptHold();
        this.startGame(ev.game.gameId);
        // She's busy now: anyone still waiting is told to try later.
        void this.declineAllPending("a game started");
        break;
      }
      case "gameFinish": {
        // This often arrives before the game stream's last gameState (the one with the
        // final move). Give the stream a moment to deliver it; only then finish from here.
        const g = this.games.get(ev.game.gameId);
        const status = ev.game.status?.name;
        if (g && status) setTimeout(() => this.finish(g, status, ev.game.winner), FINISH_GRACE_MS);
        break;
      }
    }
  }

  /** Starts following the games the account is already in (after a restart or a reconnect). */
  private async resumeGames() {
    try {
      const { nowPlaying = [] } = await this.api.playing();
      for (const p of nowPlaying) {
        if (!this.games.has(p.gameId)) log.info("lichess", `Picking up game ${p.gameId}, already in progress`);
        this.startGame(p.gameId);
      }
    } catch (err) {
      log.warn("lichess", `Couldn't check for games in progress: ${errText(err)}`);
    }
  }

  /** A second game started while one is still on: abort it (Lichess allows that before both have moved). */
  private async refuseSecondGame(id: string) {
    try {
      await this.api.abort(id);
      log.warn("lichess", `Aborted game ${id}: Trixie plays one game at a time`);
    } catch (err) {
      // Too late to abort (moves made): play it out rather than lose it on time.
      log.warn("lichess", `Couldn't abort second game ${id} (${errText(err)}); playing it out`);
      this.startGame(id);
    }
  }

  private get busy() {
    return (
      this.acceptedHold !== null || this.outgoing !== null || this.afterTalk !== null || [...this.games.values()].some((g) => !g.finished)
    );
  }

  /** Connected, no game, no challenge out, nothing waiting for the admin, done talking: free to challenge someone. */
  get idle() {
    return this.account !== null && store.state.services.lichess.state === "ok" && !this.busy && this.pending.size === 0 && !this.wrappingUp;
  }

  /**
   * A game just ended and she's still talking about it (her paragraph about the result, a last
   * comment): the next game waits until she's done (at most WRAP_UP_MAX_MS after the game).
   */
  private get wrappingUp() {
    if (!this.lastGameEnd) return false;
    const since = Date.now() - this.lastGameEnd;
    // Her review of the game on the board (server/explain) goes to the end first, within reason.
    if (since <= REVIEW_WAIT_MAX_MS && (this.explainer?.reviewing?.() ?? false)) return true;
    if (since > WRAP_UP_MAX_MS) return false;
    // Her ending, library or Gemini-written (being written, waiting or being said).
    return speechQueue.isBusyWith("game") || speechQueue.isBusyWith("brain") || ownTalk.writing();
  }

  /** Waits until she's done talking about the last game, or `stillWanted` turns false. */
  private async untilDoneTalking(stillWanted: () => boolean) {
    while (this.wrappingUp && stillWanted() && !this.stopper.signal.aborted) {
      await new Promise((r) => setTimeout(r, WRAP_UP_POLL_MS));
    }
  }

  /** What the overlay's "next game" card should say. Published when it changes. */
  private publishLobby() {
    const lobby: LobbyView = [...this.games.values()].some((g) => !g.finished)
      ? { kind: "playing" }
      : this.wrappingUp
        ? { kind: "wrappingUp" }
        : this.afterTalk
          ? { kind: "liningUp", opponent: this.afterTalk.user, sent: this.afterTalk.sent }
          : this.outgoing
            ? { kind: "liningUp", opponent: this.outgoingTo ?? undefined, sent: true }
            : this.acceptedHold
              ? { kind: "liningUp" }
              : this.pending.size > 0
                ? { kind: "liningUp", opponent: this.pending.values().next().value?.challenger.name }
                : { kind: "waiting" };
    if (JSON.stringify(lobby) !== JSON.stringify(store.state.bot.lobby)) store.setBot({ lobby });
  }

  /** Epoch ms the last game ended (0 = none this session). */
  get lastGameEndedAt() {
    return this.lastGameEnd;
  }

  private isMine(c: Challenge) {
    return c.direction === "out" || c.challenger.id.toLowerCase() === this.account?.id.toLowerCase();
  }

  private async onChallenge(c: Challenge) {
    if (this.isMine(c) || this.pending.has(c.id)) return;
    const mode = store.state.bot.mode;
    const decision = decideChallenge(c, this.settings.challenge, {
      open: mode !== "off",
      busy: this.busy,
      engineReady: this.engineReady,
    });
    const who = summarize(c);

    // Auto mode: busy, or others are already waiting → get in line (first come, first served).
    const wait = mode === "auto" && this.line?.moving() && (decision.accept ? this.line.waiting() > 0 : decision.onlyBusy);
    if (wait) {
      if (this.line!.add({ id: c.id, userId: c.challenger.id.toLowerCase(), name: c.challenger.name ?? c.challenger.id })) {
        this.queued.set(c.id, c);
        this.addRecent({ ...who, outcome: "queued" });
        log.info("lichess", `${who.user} wants a ${who.label}: in line for after this game`);
        return;
      }
      await this.decline(c, "later", "the line is full");
      return;
    }

    if (!decision.accept) {
      this.addRecent({ ...who, outcome: "declined", reason: decision.why });
      try {
        await this.api.declineChallenge(c.id, decision.reason);
        log.info("lichess", `Declined ${who.label} from ${who.user}: ${decision.why}`);
      } catch (err) {
        log.warn("lichess", `Could not decline ${who.user}: ${errText(err)}`);
      }
      return;
    }

    if (mode === "ask") {
      if (this.pending.size >= PENDING_MAX) {
        await this.decline(c, "later", "too many waiting");
        return;
      }
      this.pending.set(c.id, c);
      this.publishPending();
      log.info("lichess", `${who.user} wants a ${who.label}. Waiting for you in the dashboard.`);
      store.alert({ kind: "challenge", title: `${who.user} wants to play!`, detail: who.label });
      return;
    }

    await this.accept(c);
  }

  /** The viewer queue says it's this Lichess challenger's turn: accept their open challenge. */
  async acceptIncoming(id: string): Promise<{ outcome: "accepted" } | { outcome: "error"; reason: string }> {
    const c = this.queued.get(id);
    this.queued.delete(id);
    if (!c) return { outcome: "error", reason: "the challenge is gone" };
    if (this.busy) return { outcome: "error", reason: "already playing a game" };
    const who = summarize(c);
    this.acceptedHold = setTimeout(() => (this.acceptedHold = null), ACCEPT_HOLD_MS);
    try {
      await this.api.acceptChallenge(id);
      this.addRecent({ ...who, outcome: "accepted" });
      log.info("lichess", `Accepted ${who.label} from ${who.user} (their turn in line)`);
      return { outcome: "accepted" };
    } catch (err) {
      this.clearAcceptHold();
      return { outcome: "error", reason: errText(err) };
    }
  }

  private async accept(c: Challenge) {
    const who = summarize(c);
    if (this.wrappingUp) {
      // Let her finish talking about the last game first; the challenge stays open meanwhile.
      this.afterTalk = { id: c.id, user: who.user, sent: false };
      log.info("lichess", `Accepting ${who.label} from ${who.user} once Trixie finishes talking`);
      await this.untilDoneTalking(() => this.afterTalk?.id === c.id);
      const still = this.afterTalk?.id === c.id;
      this.afterTalk = null;
      if (!still || this.stopper.signal.aborted) return;
    }
    this.acceptedHold = setTimeout(() => (this.acceptedHold = null), ACCEPT_HOLD_MS);
    try {
      await this.api.acceptChallenge(c.id);
      this.addRecent({ ...who, outcome: "accepted" });
      log.info("lichess", `Accepted ${who.label} from ${who.user}`);
    } catch (err) {
      this.clearAcceptHold();
      log.warn("lichess", `Could not accept ${who.user}: ${errText(err)}`);
    }
  }

  private async decline(c: Challenge, reason: "later" | "generic", why: string) {
    const who = summarize(c);
    this.addRecent({ ...who, outcome: "declined", reason: why });
    try {
      await this.api.declineChallenge(c.id, reason);
      log.info("lichess", `Declined ${who.label} from ${who.user}: ${why}`);
    } catch (err) {
      log.warn("lichess", `Could not decline ${who.user}: ${errText(err)}`);
    }
  }

  private async declineAllPending(why: string) {
    const all = [...this.pending.values()];
    if (!all.length) return;
    this.pending.clear();
    this.publishPending();
    for (const c of all) await this.decline(c, "later", why);
  }

  private publishPending() {
    store.setBot({ pending: [...this.pending.values()].map((c) => summarize(c)) });
  }

  private addRecent(entry: ChallengeLogEntry) {
    store.setBot({ recent: [entry, ...store.state.bot.recent.filter((e) => e.id !== entry.id)].slice(0, RECENT_MAX) });
  }

  private clearAcceptHold() {
    if (this.acceptedHold) clearTimeout(this.acceptedHold);
    this.acceptedHold = null;
  }

  // ── Games ───────────────────────────────────────────────

  private startGame(id: string) {
    if (this.games.has(id)) return;
    const g: Game = {
      id,
      full: null,
      state: null,
      replay: null,
      color: null,
      opponent: "",
      engineEval: {},
      history: [],
      evals: [],
      lastDrawOfferPly: null,
      resigning: false,
      searchingPly: -1,
      drawAnsweredPly: -1,
      takebackAnsweredPly: -1,
      moveFailures: 0,
      commentedPly: null,
      reactedPly: -1,
      book: Math.random() * 100 < this.settings.play.openingChance,
      favoriteSaid: false,
      finished: false,
      abort: new AbortController(),
    };
    this.games.set(id, g);
    // Show the newest game unless another one is still being played.
    const current = this.featuredId ? this.games.get(this.featuredId) : undefined;
    if (!current || current.finished) this.featuredId = id;
    void this.gameLoop(g);
  }

  private async gameLoop(g: Game) {
    let backoff = 1_000;
    let firstOpen = true;
    while (!g.finished && !g.abort.signal.aborted && !this.stopper.signal.aborted) {
      try {
        const body = await this.api.stream(`/api/bot/game/stream/${g.id}`, g.abort.signal);
        backoff = 1_000;
        await readNdjson(body, (m) => this.onGameMessage(g, m as GameStreamMessage, firstOpen), { idleMs: GAME_IDLE_MS });
        firstOpen = false;
      } catch (err) {
        if (g.abort.signal.aborted || g.finished) break;
        if (err instanceof LichessHttpError && err.status === 404) {
          log.warn("lichess", `Game ${g.id} not found; dropping it`);
          break;
        }
        log.warn("lichess", `Game ${g.id} stream: ${errText(err)}`);
      }
      if (g.finished || g.abort.signal.aborted) break;
      await sleep(Math.max(backoff, this.api.rateLimitedForMs), g.abort.signal);
      backoff = Math.min(backoff * 2, 30_000);
    }
    if (!g.finished) this.games.delete(g.id);
  }

  private onGameMessage(g: Game, msg: GameStreamMessage, firstOpen: boolean) {
    switch (msg.type) {
      case "gameFull": {
        const isNew = g.full === null;
        g.full = msg;
        g.color = this.account ? botColor(msg, this.account.id) : null;
        if (!g.color) {
          log.warn("lichess", `Game ${g.id}: this account isn't playing; ignoring`);
          g.abort.abort();
          return;
        }
        if (msg.variant.key !== "standard" && msg.variant.key !== "fromPosition") {
          log.warn("lichess", `Game ${g.id} is ${msg.variant.key}; Trixie only plays standard chess. Resigning.`);
          void this.api.resign(g.id).catch(() => {});
          g.abort.abort();
          return;
        }
        const opp = g.color === "white" ? msg.black : msg.white;
        g.opponent = opp.aiLevel ? `Stockfish level ${opp.aiLevel}` : (opp.name ?? "Anonymous");
        if (isNew && firstOpen) this.announceStart(g, msg);
        if (isNew) void this.scout(g, opp, msg.speed);
        this.onState(g, msg.state);
        break;
      }
      case "gameState":
        this.onState(g, msg);
        break;
      case "opponentGone":
        if (msg.gone && msg.claimWinInSeconds === 0 && this.settings.play.claimVictory) {
          log.info("lichess", `Opponent left game ${g.id}; claiming the win`);
          void this.api.claimVictory(g.id).catch((err) => log.warn("lichess", `Claim victory: ${errText(err)}`));
        }
        break;
      case "chatLine":
        break;
    }
  }

  /** Looks up the opponent once per game for the overlay: flag, experience, past games with Trixie. */
  private async scout(g: Game, opp: GamePlayer, speed: string) {
    if (opp.aiLevel || !opp.id || !this.account) return;
    const info: OpponentInfo = {};
    try {
      const u = await this.api.user(opp.id);
      info.flag = u.profile?.flag ?? u.profile?.country;
      info.games = u.count?.all;
      info.speedGames = u.perfs?.[speed]?.games;
      info.createdAt = u.createdAt;
      const bio = u.profile?.bio?.trim();
      if (bio) info.bio = bio.slice(0, BIO_MAX);
    } catch (err) {
      log.warn("lichess", `Couldn't look up ${opp.name ?? opp.id}: ${errText(err)}`);
    }
    try {
      // Earlier games only: the overlay adds this one from the stream's results once it's over.
      const games = await this.api.gamesVs(this.account.id, opp.id);
      info.vsTrixie = recordVs(games, this.account.id, g.id);
      info.lastVsTrixie = lastRematchMoment(games, this.account.id, opp.id, g.id);
    } catch (err) {
      log.warn("lichess", `Couldn't get the history with ${opp.name ?? opp.id}: ${errText(err)}`);
    }
    g.opponentInfo = info;
    if (this.featuredId === g.id && !g.finished) store.patchGame({ opponentInfo: info });
  }

  private announceStart(g: Game, full: GameFull) {
    const tc = full.clock ? formatClock(full.clock.initial / 1000, full.clock.increment / 1000) : full.speed;
    log.info("lichess", `Game ${g.id} started: Trixie (${g.color}) vs ${g.opponent}, ${full.rated ? "rated" : "casual"} ${tc}`);
    if (isOngoing(full.state.status) && full.state.moves.trim() === "") {
      store.alert({ kind: "challenge", title: `${g.opponent} vs Trixie`, detail: `${full.rated ? "Rated" : "Casual"} ${tc} · game on!` });
      void this.engine?.newGame().catch((err) => log.warn("engine", errText(err)));
      this.say(g, this.settings.play.greeting);
    }
  }

  /** Writes to the game chat ({opponent} filled in). Empty text = stay quiet. */
  private say(g: Game, template: string) {
    const text = template.replaceAll("{opponent}", g.opponent).trim().slice(0, 140);
    if (!text) return;
    void this.api.chat(g.id, text).catch((err) => log.warn("lichess", `Game chat: ${errText(err)}`));
  }

  private onState(g: Game, state: GameState) {
    if (!g.full || !g.color || g.finished) return;
    g.state = state;
    try {
      const { view, replay } = buildGameView(g.full, state, g.color, Date.now(), g.engineEval);
      g.replay = replay;
      // A takeback: forget evaluations of positions that no longer happened.
      const ply = replay.uci.length;
      if (g.history.some((h) => h.ply > ply)) g.history = g.history.filter((h) => h.ply <= ply);
      if (this.featuredId === g.id) store.setGame({ ...view, evalHistory: g.history, opponentInfo: g.opponentInfo });
    } catch (err) {
      log.error("lichess", `Game ${g.id}: could not replay the moves (${errText(err)})`);
      return;
    }
    if (!isOngoing(state.status)) {
      this.finish(g, state.status, state.winner);
      return;
    }
    this.commentOnMove(g);
    this.answerOffers(g, state);
    void this.maybeMove(g);
  }

  /** One new move in the game on stream: maybe a funny line about it. Old moves (a reconnect) and takebacks get none. */
  private commentOnMove(g: Game) {
    if (!g.replay || !g.color) return;
    const ply = g.replay.uci.length;
    const prev = g.commentedPly;
    g.commentedPly = ply;
    if (prev === null || ply !== prev + 1 || this.featuredId !== g.id || !g.replay.last) return;
    // Her move already got a bigger reaction (a sacrifice, a blunder…).
    if (ply === g.reactedPly) return;
    const { last, before, previous } = g.replay;
    const events = before ? moveEvents(before, last, g.color, previous) : undefined;
    const line = this.commentator.onMove(last, g.color, events);
    if (line) log.info("lichess", `Move comment (${line.trigger}): “${line.text}”`);
  }

  /** Replies to the opponent's draw offer or takeback request, once per position. */
  private answerOffers(g: Game, state: GameState) {
    if (!g.color || !g.replay) return;
    const ply = g.replay.uci.length;
    const oppWhite = g.color === "black";

    const drawOffered = oppWhite ? state.wdraw : state.bdraw;
    if (drawOffered && g.drawAnsweredPly !== ply) {
      g.drawAnsweredPly = ply;
      const accept = shouldAcceptDraw(g.evals, this.settings.play);
      log.info("lichess", `${g.opponent} offered a draw: ${accept ? "accepting" : "declining"}`);
      void this.api.draw(g.id, accept).catch((err) => log.warn("lichess", `Draw reply: ${errText(err)}`));
    }

    const takebackAsked = oppWhite ? state.wtakeback : state.btakeback;
    if (takebackAsked && g.takebackAnsweredPly !== ply) {
      g.takebackAnsweredPly = ply;
      const accept = this.settings.play.takebacks;
      log.info("lichess", `${g.opponent} asked for a takeback: ${accept ? "accepting" : "declining"}`);
      void this.api.takeback(g.id, accept).catch((err) => log.warn("lichess", `Takeback reply: ${errText(err)}`));
    }
  }

  private async maybeMove(g: Game) {
    const { full, state, replay, color } = g;
    if (!full || !state || !replay || !color || g.finished || g.resigning || !this.engine) return;
    if (replay.turn !== color) return;
    const ply = replay.uci.length;
    if (g.searchingPly === ply) return;
    g.searchingPly = ply;

    // Patricia budgets its own time from the real clocks (Move_Overhead covers the lag).
    // Clockless games are always declined; a resumed one gets a nominal 5-minute clock.
    const clock = full.clock
      ? { wtime: state.wtime, btime: state.btime, winc: state.winc, binc: state.binc }
      : { wtime: 300_000, btime: 300_000, winc: 0, binc: 0 };

    this.setThinking(+1);
    try {
      if (await this.playBookMove(g, ply)) return;
      const result = await this.engine.search({ initialFen: full.initialFen, moves: replay.uci, clock });
      // The game may have ended or moved on (e.g. a takeback) while she thought.
      if (g.finished || g.replay?.uci.length !== ply) return;
      if (result.score) {
        const white = toWhitePov(result.score, color);
        g.engineEval = "cp" in white ? { evalCp: white.cp } : { mate: white.mate };
        const cp = "cp" in white ? white.cp : white.mate > 0 ? 10_000 : -10_000;
        g.history = [...g.history.filter((h) => h.ply !== ply), { ply, cp }];
        if (this.featuredId === g.id) store.patchGame({ evalCp: g.engineEval.evalCp, mate: g.engineEval.mate, evalHistory: g.history });
        // She is the side to move, so the engine's score is already from her side.
        g.evals = pushEval(g.evals, { ply, score: toScore(result.score) });
      }
      if (!result.move) {
        log.warn("engine", `No move in game ${g.id} (position already over?)`);
        return;
      }
      const turn = this.judgeTurn(g, ply, result);
      // Set before moving: Lichess may echo her move before the move request returns.
      if (turn.reaction) g.reactedPly = ply + 1;
      // Down material but better, worked out on the position she's moving in.
      const chosenLine = result.lines?.find((l) => l.pv[0] === result.move) ?? result.lines?.[0];
      const comp = chosenLine && color ? compensation({ fen: replay.fen, side: color, pv: chosenLine.pv, score: chosenLine.score }) : null;

      const play = this.settings.play;
      const opponentClockMs = full.clock ? (color === "white" ? state.btime : state.wtime) : undefined;
      if (shouldResign(g.evals, play, { opponentClockMs })) {
        g.resigning = true;
        log.info("lichess", `Trixie resigns game ${g.id} (lost for ${play.resignStreak} moves in a row)`);
        try {
          await this.api.resign(g.id);
          return;
        } catch (err) {
          // Couldn't resign: keep playing rather than sit on the clock.
          g.resigning = false;
          log.warn("lichess", `Resign failed, playing on: ${errText(err)}`);
        }
      }

      const offerDraw = shouldOfferDraw(g.evals, play, {
        ply,
        lastOfferPly: g.lastDrawOfferPly,
        cooldownMoves: DRAW_OFFER_COOLDOWN_MOVES,
      });
      await this.api.move(g.id, result.move, offerDraw);
      // Remembered only once the move is in, so a retried move still judges the opponent's reply.
      if (turn.chosen) g.lastChosen = { ply, score: turn.chosen };
      if (turn.reaction) this.react(g, turn.reaction);
      // A big reaction this move goes first; the material word can wait for her next move.
      else if (comp) this.sayCompensation(g, ply, comp);
      if (offerDraw) {
        g.lastDrawOfferPly = ply;
        log.info("lichess", `Trixie offers a draw in game ${g.id}`);
        if (this.featuredId === g.id) store.alert({ kind: "info", title: "Trixie offers a draw", detail: `To ${g.opponent}` });
      }
      g.moveFailures = 0;
      this.showEngine();
    } catch (err) {
      g.moveFailures++;
      log.error("lichess", `Move failed in ${g.id} (try ${g.moveFailures}): ${errText(err)}`);
      if (g.moveFailures <= MOVE_RETRIES && !g.finished) {
        // Her turn won't produce another gameState, so try again on our own.
        setTimeout(() => {
          if (g.searchingPly === ply) g.searchingPly = -1;
          void this.maybeMove(g);
        }, 1_000 * g.moveFailures);
      }
    } finally {
      this.setThinking(-1);
    }
  }

  /**
   * Plays her favorite opening's move from memory (server/lichess/repertoire.ts), no search.
   * False when she is out of book (or not playing it this game): the engine moves instead.
   * Throws like a normal move would, so maybeMove's retry handles a failed request.
   */
  private async playBookMove(g: Game, ply: number): Promise<boolean> {
    if (!g.book || !g.replay || !g.color || !g.full) return false;
    const book = repertoireMove(g.replay.uci, g.color, g.full.initialFen);
    if (!book) return false;
    const favorite =
      !g.favoriteSaid && this.featuredId === g.id ? signatureOf([...g.replay.uci, book.uci], g.full.initialFen) : null;
    // Set before moving: Lichess may echo her move before the move request returns.
    if (favorite) g.reactedPly = ply + 1;
    await this.api.move(g.id, book.uci, false);
    log.info("lichess", `Book move ${book.uci} (${book.opening}) in ${g.id}`);
    g.moveFailures = 0;
    if (favorite && !g.finished) {
      g.favoriteSaid = true;
      const line = this.commentator.react(favorite.trigger);
      log.info("lichess", line ? `Reaction (${favorite.name}): “${line.text}”` : `Reaction (${favorite.name}) not said (busy)`);
    }
    return true;
  }

  /**
   * Her move and the opponent's last one, judged from her search (server/lichess/move-judge.ts):
   * a sacrifice, a brilliant move or a blunder. Only for the game on stream.
   */
  private judgeTurn(g: Game, ply: number, result: SearchResult): { reaction: Judgement | null; chosen?: UciScore } {
    const lines = result.lines ?? [];
    const best = lines[0];
    if (!best || !g.replay || !g.full) return { reaction: null };
    // Patricia's weakened mode may play line 2–5; at full strength there is only line 1.
    const chosen = lines.find((l) => l.pv[0] === result.move) ?? best;
    if (this.featuredId !== g.id) return { reaction: null, chosen: chosen.score };

    // Fair play: her own blunder isn't announced the moment she plays it (her opponent could be
    // watching and would know to look for it). She notices it after their reply, as below.
    const ownJudged = judgeOwnMove({ fen: g.replay.fen, best, chosen });
    const own = ownJudged?.trigger === "trixie_blunder" ? null : ownJudged;
    let theirs: Judgement | null = null;
    const theirMove = g.replay.uci.at(-1);
    if (theirMove) {
      try {
        const fenBefore = replayMoves(g.full.initialFen, g.replay.uci.slice(0, -1).join(" ")).fen;
        const prevChosen = g.lastChosen?.ply === ply - 2 ? g.lastChosen.score : undefined;
        theirs = judgeOpponentMove({ fenBefore, move: theirMove, bestNow: best, prevChosen });
      } catch (err) {
        log.warn("lichess", `Could not judge ${g.opponent}'s move: ${errText(err)}`);
      }
    }
    // The explainer says blunders itself, with what happened, once the board has punished them.
    if (theirs && this.explainer?.ownsBlunders() && (theirs.trigger === "trixie_blunder" || theirs.trigger === "opponent_blunder")) theirs = null;
    return { reaction: pickReaction(own, theirs), chosen: chosen.score };
  }

  /**
   * "I'm down the exchange: my rook for their bishop, but my position is better." Once per
   * material situation per game, and only when she has room for it (it's not urgent).
   */
  private sayCompensation(g: Game, ply: number, c: Compensation) {
    if (this.featuredId !== g.id || g.finished || g.compensationSaid === c.key) return;
    if (store.state.moveComments === "off") return;
    const line: DialogueLine = {
      id: `material_${g.id}_${ply}`,
      category: "game_reaction",
      trigger: "material_compensation",
      emotion: "confident",
      text: c.text,
      cooldownGroup: "material",
      priority: 60,
      enabled: true,
      group: "material",
    };
    const filler = this.speakingFiller();
    if (!ownTalk.say(line, "game", { asWritten: true })) return;
    if (filler) speechQueue.stop();
    g.compensationSaid = c.key;
    log.info("lichess", `Material (${c.key}): “${c.text}”`);
  }

  /** Says the line for a big moment, if she has room for it. */
  private react(g: Game, j: Judgement) {
    if (this.featuredId !== g.id || g.finished) return;
    const line = this.commentator.react(j.trigger);
    log.info("lichess", line ? `Reaction (${j.trigger}), ${j.why}: “${line.text}”` : `Reaction (${j.trigger}) not said (busy), ${j.why}`);
  }

  private setThinking(delta: number) {
    this.searches = Math.max(0, this.searches + delta);
    const thinking = this.searches > 0;
    if (store.state.bot.thinking !== thinking) store.setBot({ thinking });
  }

  private finish(g: Game, status: string, winner: Color | undefined) {
    if (g.finished || !g.color) return;
    g.finished = true;
    g.abort.abort();
    this.games.delete(g.id);
    this.lastGameEnd = Date.now();
    this.ratingsCache = null;
    setTimeout(() => void this.ratings(), RATINGS_AFTER_GAME_MS).unref();
    if (this.featuredId === g.id) store.patchGame({ status, winner });

    const result = resultFor(status, winner, g.color);
    log.info("lichess", `Game ${g.id} over: ${status}${winner ? `, ${winner} wins` : ""}${result ? ` (Trixie ${result})` : ""}`);
    if (this.featuredId === g.id) this.sayEnding(status, result);
    if (!result) return;
    this.say(g, this.settings.play.goodbye);
    const full = g.full;
    const opp = full ? (g.color === "white" ? full.black : full.white) : undefined;
    store.addSessionGame({
      id: g.id,
      opponent: g.opponent,
      opponentRating: opp?.rating,
      result,
      how: describeHow(status, winner, g.color),
      timeControl: full?.clock ? formatClock(full.clock.initial / 1000, full.clock.increment / 1000) : undefined,
      speed: full?.speed,
      rated: full?.rated,
      color: g.color,
      opening: g.replay ? openingFor(g.replay.san, full?.initialFen)?.name : undefined,
      url: `https://lichess.org/${g.id}`,
      at: Date.now(),
    });
    const r = store.state.record;
    store.setRecord({
      wins: r.wins + (result === "win" ? 1 : 0),
      losses: r.losses + (result === "loss" ? 1 : 0),
      draws: r.draws + (result === "draw" ? 1 : 0),
    });
    const title = result === "win" ? "Trixie wins!" : result === "loss" ? "Trixie lost…" : "It's a draw";
    store.alert({ kind: "info", title, detail: describeEnd(status, winner) });
  }

  /** A paragraph about how the game on stream ended (it cuts filler talk short; move comments finish first). */
  private sayEnding(status: string, result: "win" | "loss" | "draw" | null) {
    const line = this.endLines.pick(status, result);
    if (!line) return;
    const filler = this.speakingFiller();
    if (!ownTalk.say(line, "game")) return;
    if (filler) speechQueue.stop();
    log.info("lichess", `After the game (${line.trigger}): “${line.title ?? line.id}”`);
  }

  // ── Admin controls ──────────────────────────────────────

  setAcceptMode(mode: AcceptMode) {
    if (mode !== "off" && mode !== "ask" && mode !== "auto") return;
    const before = store.state.bot.mode;
    store.setBot({ mode });
    log.info("lichess", { off: "Not accepting challenges", ask: "Asking you about each challenge", auto: "Accepting challenges automatically" }[mode]);
    if (before !== "ask" || mode === "ask") return;
    if (mode === "off") void this.declineAllPending("not accepting challenges right now");
    else {
      // Switching to automatic: take the one who has waited longest.
      const first = this.pending.values().next().value;
      if (first) void this.answerChallenge(first.id, true);
    }
  }

  async answerChallenge(id: string, accept: boolean) {
    const c = this.pending.get(id);
    if (!c) return;
    this.pending.delete(id);
    this.publishPending();
    if (!accept) return this.decline(c, "later", "you declined");
    if (this.busy) return this.decline(c, "later", "already playing a game");
    await this.accept(c);
  }

  /** Validates, saves and applies new settings from the dashboard. */
  updateSettings(input: unknown) {
    const parsed = parseSettings(input);
    if (!parsed.ok) {
      log.warn("lichess", `Settings not saved: ${parsed.error}`);
      store.setBot({ settings: { ...this.settings } }); // resync the dashboard with what's in effect
      return;
    }
    const before = this.settings;
    store.setBot({ settings: parsed.settings });
    try {
      saveSettings(parsed.settings);
    } catch (err) {
      log.error("lichess", `Settings applied but not saved: ${errText(err)}`);
    }
    if (before.play.skillLevel !== parsed.settings.play.skillLevel) {
      this.engine?.setSkill(parsed.settings.play.skillLevel);
      if (this.engineReady) this.showEngine();
      log.info("engine", `Skill ${parsed.settings.play.skillLevel} (${skillLabel(parsed.settings.play.skillLevel)}) from her next move`);
    } else {
      log.info("lichess", "Bot settings saved");
    }
  }

  async gameAction(action: "resign" | "abort") {
    const g = this.featuredId ? this.games.get(this.featuredId) : undefined;
    if (!g || g.finished) {
      log.warn("lichess", `Nothing to ${action}: no game in progress`);
      return;
    }
    try {
      await (action === "resign" ? this.api.resign(g.id) : this.api.abort(g.id));
      log.info("lichess", `${action === "resign" ? "Resigned" : "Aborted"} game ${g.id}`);
    } catch (err) {
      log.warn("lichess", `Could not ${action} ${g.id}: ${errText(err)}`);
    }
  }

  /**
   * Before she challenges someone: lets her finish talking about the last game. False if
   * something else (a game, another challenge) took her in the meantime.
   */
  private async waitToChallenge(user: string): Promise<boolean> {
    if (!this.wrappingUp) return true;
    const id = `talk-${Date.now()}`;
    this.afterTalk = { id, user, sent: true };
    log.info("lichess", `Challenging ${user} once Trixie finishes talking`);
    await this.untilDoneTalking(() => this.afterTalk?.id === id);
    const still = this.afterTalk?.id === id;
    if (still) this.afterTalk = null;
    return still && !this.stopper.signal.aborted && !this.busy;
  }

  async challengeAi(level: number) {
    if (!this.account) return log.warn("lichess", "Not connected to Lichess");
    if (this.busy) return log.warn("lichess", "Already playing; finish this game first");
    const lvl = Math.min(8, Math.max(1, Math.round(level)));
    if (!(await this.waitToChallenge(`Stockfish level ${lvl}`))) return;
    try {
      const { id } = await this.api.challengeAi(lvl, 180, 2);
      log.info("lichess", `Started a casual 3+2 against Stockfish level ${lvl} (game ${id})`);
    } catch (err) {
      log.warn("lichess", `Could not challenge the AI: ${errText(err)}`);
    }
  }

  /** "Challenge someone" in the dashboard. The challenge stays open for a minute. */
  async challengeUser(req: ChallengeUserRequest) {
    const username = String(req?.username ?? "").trim().replace(/^@/, "");
    const limitSec = Number(req?.limitSec);
    const incrementSec = Number(req?.incrementSec);
    const color = req?.color === "white" || req?.color === "black" ? req.color : "random";
    const r = await this.challengeAndWait(username, { limitSec, incrementSec, rated: Boolean(req?.rated), color, waitMs: ADMIN_CHALLENGE_WAIT_MS });
    if (r.outcome === "error") log.warn("lichess", `Could not challenge ${username}: ${r.reason}`);
  }

  /**
   * Challenges a user and waits until they accept, decline, or `waitMs` runs out
   * (then the challenge is withdrawn). Never throws.
   */
  async challengeAndWait(
    username: string,
    opts: { limitSec: number; incrementSec: number; rated: boolean; color?: "random" | "white" | "black"; waitMs: number },
    onCreated?: (url: string) => void,
  ): Promise<ChallengeOutcome> {
    const fail = (reason: string): ChallengeOutcome => ({ outcome: "error", reason });
    if (!this.account) return fail("not connected to Lichess");
    if (this.busy) return fail("already playing or challenging someone");
    if (!LICHESS_NAME.test(username)) return fail(`"${username}" isn't a Lichess username`);
    const { limitSec, incrementSec, rated } = opts;
    if (!isValidChallengeLimit(limitSec)) return fail(`Lichess doesn't allow a ${limitSec}s starting time`);
    if (!Number.isInteger(incrementSec) || incrementSec < 0 || incrementSec > 180) return fail("increment must be 0–180 seconds");
    if (limitSec + 40 * incrementSec < 29) return fail("that's UltraBullet, which Lichess doesn't allow for bots");
    if (!(await this.waitToChallenge(username))) return fail("something else came up while she finished talking");

    const label = `${rated ? "rated" : "casual"} ${formatClock(limitSec, incrementSec)}`;
    const ctrl = new AbortController();
    const stopAll = () => ctrl.abort();
    this.stopper.signal.addEventListener("abort", stopAll, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, opts.waitMs);
    this.outgoing = ctrl;
    this.outgoingTo = username;

    let id = `out-${Date.now()}`;
    let created = false;
    let done: string | undefined;
    try {
      const body = await this.api.challengeUserAndWait(username, { limitSec, incrementSec, rated, color: opts.color ?? "random" }, ctrl.signal);
      await readNdjson(body, (m) => {
        const msg = m as { done?: string; id?: string; challenge?: { id?: string; url?: string }; url?: string };
        if (msg.done) {
          done = msg.done;
          return;
        }
        const cid = msg.challenge?.id ?? msg.id;
        if (cid && !created) {
          created = true;
          id = cid;
          this.addRecent({ id, user: username, label, at: Date.now(), outcome: "sent" });
          log.info("lichess", `Challenged ${username} to a ${label}`);
          onCreated?.(msg.challenge?.url ?? msg.url ?? `https://lichess.org/${cid}`);
        }
      });
    } catch (err) {
      if (!ctrl.signal.aborted) {
        const reason = err instanceof LichessHttpError ? (err.detail ?? `Lichess said ${err.status}`) : errText(err);
        return fail(reason);
      }
    } finally {
      clearTimeout(timer);
      this.stopper.signal.removeEventListener("abort", stopAll);
      this.outgoing = null;
      this.outgoingTo = null;
    }

    if (done === "accepted") {
      // Stay busy until Lichess's gameStart event arrives (unless it already has).
      if (![...this.games.values()].some((g) => !g.finished)) {
        this.clearAcceptHold();
        this.acceptedHold = setTimeout(() => (this.acceptedHold = null), ACCEPT_HOLD_MS);
      }
      this.addRecent({ id, user: username, label, at: Date.now(), outcome: "accepted" });
      return { outcome: "accepted" };
    }
    if (done === "declined") {
      this.addRecent({ id, user: username, label, at: Date.now(), outcome: "they declined" });
      return { outcome: "declined" };
    }
    if (timedOut || done === "canceled" || !done) {
      if (this.stopper.signal.aborted) return fail("shutting down");
      this.addRecent({ id, user: username, label, at: Date.now(), outcome: "no answer" });
      log.info("lichess", `${username} didn't answer the challenge in ${Math.round(opts.waitMs / 1000)}s`);
      return { outcome: "no answer" };
    }
    return fail(`unexpected answer "${done}"`);
  }

  /** For the viewer queue: does this Lichess account exist and can it play? Throws if Lichess is unreachable. */
  async lookupUser(name: string): Promise<LookupResult> {
    try {
      const u = await this.api.user(name);
      if (u.disabled) return { ok: false, reason: `${u.username} is a closed Lichess account.` };
      if (u.tosViolation) return { ok: false, reason: `Trixie can't play ${u.username}.` };
      if (this.account && u.id === this.account.id) return { ok: false, reason: "nice try, that's Trixie herself!" };
      return { ok: true, name: u.username };
    } catch (err) {
      if (err instanceof LichessHttpError && err.status === 404) return { ok: false, reason: `there's no "${name}" on Lichess. Check the spelling?` };
      throw err;
    }
  }

  /** Trixie's own Lichess ratings, cached. Null when Lichess can't be reached. */
  async ratings(): Promise<Partial<Record<string, PerfStat>> | null> {
    if (!this.account) return null;
    const fresh = this.ratingsCache && Date.now() - this.ratingsCache.at < RATINGS_TTL_MS;
    // During a game, don't put an extra request in front of her moves if there's anything cached.
    if (this.ratingsCache && (fresh || this.busy)) return this.ratingsCache.perfs;
    try {
      const u = await this.api.user(this.account.username);
      this.ratingsCache = { at: Date.now(), perfs: u.perfs ?? {} };
      store.setBot({ ratings: clockRatings(this.ratingsCache.perfs) });
      return this.ratingsCache.perfs;
    } catch (err) {
      log.warn("lichess", `Ratings: ${errText(err)}`);
      return this.ratingsCache?.perfs ?? null;
    }
  }
}

/** Just her clock-game ratings (Lichess also lists puzzles, variants…). */
function clockRatings(perfs: Partial<Record<string, PerfStat>>): Ratings {
  const out: Ratings = {};
  for (const speed of CLOCK_SPEEDS) {
    const p = perfs[speed];
    if (p) out[speed] = { rating: p.rating, prov: p.prov, games: p.games };
  }
  return out;
}

/** How the game ended, from Trixie's side, in a couple of words. */
function describeHow(status: string, winner: Color | undefined, trixie: Color): string {
  const sheWon = winner === trixie;
  switch (status) {
    case "mate":
      return "Checkmate";
    case "resign":
      return sheWon ? "They resigned" : "She resigned";
    case "outoftime":
    case "timeout":
      return winner ? "On time" : "Time ran out";
    case "stalemate":
      return "Stalemate";
    case "draw":
      return "Draw";
    case "insufficientMaterialClaim":
      return "Insufficient material";
    default:
      return status;
  }
}

function describeEnd(status: string, winner: Color | undefined): string {
  const side = winner === "white" ? "White" : "Black";
  switch (status) {
    case "mate":
      return `Checkmate · ${side} wins`;
    case "resign":
      return `${winner === "white" ? "Black" : "White"} resigned`;
    case "outoftime":
    case "timeout":
      return winner ? `${side} wins on time` : "Time ran out";
    case "stalemate":
      return "Stalemate";
    case "draw":
      return "Draw agreed or by rule";
    case "insufficientMaterialClaim":
      return "Insufficient material";
    default:
      return status;
  }
}
