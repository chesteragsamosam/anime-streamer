import { tacticalHighlight, type Highlight } from "./highlight";
import { Chess } from "chess.js";
import type { Emotion, ExplainSettings, GameView, ReviewView, ServiceStatus, StreamState } from "../../shared/types";
import type { UciScore } from "../engine/uci";
import { evalReplyText, reviewSteps, spokenStory, storyText, type Names, type ReviewInput, type ReviewMoment, type ReviewStep, type Spoken, type Story } from "./explain";
import { lossFacts, missedGain, numbered, settledAt, walk } from "./features";
import { moverOf, settledPosition } from "./fair-play";
import { positionalReason } from "./positional";
import { playbackMs } from "../../shared/review-board";
import { judgeMove, type Side } from "./judge";
import type { Analysis, AnalysisEngine } from "./stockfish";
import type { ReviewPhase } from "../review-focus";
import { imbalance, imbalanceAbout } from "../../shared/material";
import type { ReviewedGame } from "./review-pgn";

/**
 * The explainer: follows the game on stream, has Stockfish look at each new position in the
 * background, judges the moves, and turns what it finds into words. Patricia alone picks Trixie's
 * moves; nothing here reaches her or the bot's decisions (resigning, draws), and Stockfish waits
 * while Patricia is thinking. What may be told live follows fair-play.ts.
 */

/** Positions behind the newest one that are still worth a look during a game. */
const WINDOW = 6;
/** A punished blunder is told only while it's news: at most this many moves after it was punished… */
const FRESH_PLIES = 2;
/** …and this long after the punishing move (ms). */
const FRESH_MS = 20_000;
/** After a failed analysis, wait this long before the next one. */
const RETRY_MS = 5_000;
/** The after-game review: only for games of at least this many moves (plies)… */
const REVIEW_MIN_PLIES = 6;
/** …said no sooner than this after the end (her game-end line first)… */
const REVIEW_DELAY_MS = 6_000;
/** …tried again this often while she's talking… */
const REVIEW_RETRY_MS = 3_000;
/** …and given up if it can't start this long after the end (old news). */
const REVIEW_GIVE_UP_MS = 120_000;
/** Each moment of the review stays on the board at least this long… */
const STEP_MIN_MS = 4_000;
/** …and this long after she's done saying it, so the audience can look… */
const STEP_PAUSE_MS = 1_500;
/** …but no longer than this, whatever happens to her line (not said, waiting for approval). */
const STEP_MAX_MS = 45_000;
/** After the board's last move of a stretch, a moment to see where it landed. */
const WALK_SETTLE_MS = 700;

export interface SpeakRequest {
  /** Stable id for the moment: one line per punished blunder. */
  id: string;
  text: string;
  /** ElevenLabs voice direction ([tag]). */
  voice: string;
  emotion: Emotion;
  /** "brain": Gemini reworded it (waits for approval unless auto-approve is on). */
  writer: "scripted" | "brain";
  /** Her after-game review: the board step (ReviewView.speech) that moves along with this line. */
  boardKey?: string;
  /**
   * "review": the after-game review; "banter": live talk about the board (banter.ts). Both only
   * when she's quiet. Default: a blunder explanation.
   */
  kind?: "blunder" | "review" | "banter";
}

export interface ExplainerDeps {
  /** Null when Stockfish isn't installed: then nothing is explained and !eval works as before. */
  engine: AnalysisEngine | null;
  /** How long Stockfish looks at one position (ms). */
  movetimeMs: number;
  state(): StreamState;
  settings(): ExplainSettings;
  /** Patricia is choosing a move: background analysis waits for her. */
  patriciaBusy(): boolean;
  /** Says the line as written (her own talk, paced like a big game moment). False when it won't be said. */
  speak(line: SpeakRequest): boolean;
  /** She's talking (or a line of hers is being written): the review's next moment waits for her. */
  talking?: () => boolean;
  /** Puts a position from the review on the stream's board (arrows, ringed squares); null: back to the game. */
  showReview?: (view: ReviewView | null) => void;
  /** The Gemini hook (rephrase.ts): her version of the line, or null for the plain one. */
  rephrase?: (spoken: Spoken) => Promise<{ text: string; emotion: Emotion } | null>;
  /** Gemini writes her own talk right now (and may be asked). */
  canRephrase?: () => boolean;
  /** A review is over (said to the end or cut short): the game with what she said, for the PGN file (review-pgn.ts). */
  saveReview?: (game: ReviewedGame) => void;
  service(status: ServiceStatus): void;
  log: { info(msg: string): void; warn(msg: string): void };
  now?: () => number;
}

/** One game as the explainer follows it. */
interface Tracked {
  id: string;
  first: Side;
  trixie: Side;
  /** fens[i]: the position after i moves (fens[0]: the start). */
  fens: string[];
  uci: string[];
  san: string[];
  analyses: Map<number, Analysis>;
  /** Moves (1-based) already judged. */
  judged: Set<number>;
  /** Mistakes and blunders, by move. */
  stories: Map<number, Story>;
  /** Blunders waiting for the board to punish them. */
  pending: Set<number>;
  /** When each move reached us (ms), by move: a punished blunder is told only while it's news. */
  arrived: number[];
  /** Moves explained out loud. */
  told: Set<number>;
  live: boolean;
  names: Names;
  /** The game as last seen on stream: players, ratings, clock, opening (the PGN's headers). */
  view: GameView;
  /** When we saw the game end live (ms), for the after-game review; null while it's on or if we never saw it live. */
  endedAt: number | null;
  status: string;
  winner?: Side;
  review: {
    /** Over: said to the end, skipped, given up or cut short. */
    done: boolean;
    /** Gemini was asked to reword the lines. */
    asked: boolean;
    /** Every moment of the review, worded, with what the board shows meanwhile. */
    /** Every step of the review, worded; no line: the board just plays (going through the game). */
    steps?: { req?: SpeakRequest; board: ReviewView; ply?: number }[];
    /** What she said so far, with the move each line was about (the PGN's comments). */
    said: { ply: number; text: string }[];
    /** Written to the PGN file. */
    saved: boolean;
    /** The step on the board now (-1: not started). */
    at: number;
    /** When it went up; she was heard saying it; when she went quiet after. */
    shownAt: number;
    heard: boolean;
    quietAt: number | null;
    tryAt: number;
  };
}

const isLive = (g: GameView) => g.status === "started" || g.status === "created";
const START = new Chess().fen();

export class Explainer {
  private game: Tracked | null = null;
  private busy = false;
  private retryAt = 0;
  /** A position !eval is waiting for: analysed first, even while Patricia thinks. */
  private wanted: number | null = null;
  private waiters = new Map<number, ((a: Analysis | null) => void)[]>();
  private healthy = true;
  /** The review's next look (its board moves faster than the stream's tick). */
  private wake: ReturnType<typeof setTimeout> | null = null;
  /** "ok" was shown in the control room since the last error. */
  private reported = false;

  constructor(private readonly deps: ExplainerDeps) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  /** Stockfish is there and working. */
  get available(): boolean {
    return this.deps.engine !== null && this.healthy;
  }

  /**
   * The explainer takes over blunder reactions (so the bot's own, which can come before the
   * blunder is punished, stay quiet). Sacrifices and brilliant moves stay with the bot.
   */
  ownsBlunders(): boolean {
    return this.available && this.deps.settings().reactions;
  }

  /** Every state change (store "change") and every second: catch up with the game on stream. */
  sync(): void {
    const g = this.deps.state().game;
    if (!g || !this.deps.engine) {
      if (this.game) this.endReview(this.game);
      this.game = null;
      return;
    }
    const t = this.track(g);
    if (!t) return;
    this.judgeAndSettle(t);
    this.pump();
    this.maybeReview(t);
  }

  /** Follows `g`: new game, new moves, a takeback. Null if its moves can't be replayed. */
  private track(g: GameView): Tracked | null {
    let t = this.game;
    if (!t || t.id !== g.id) {
      // A new game: the last one's review (if any) is cut short.
      if (t) this.endReview(t);
      const start = g.initialFen && g.initialFen !== "startpos" ? g.initialFen : START;
      t = {
        id: g.id,
        first: start.split(" ")[1] === "b" ? "black" : "white",
        trixie: g.trixieColor,
        fens: [start],
        uci: [],
        san: [],
        analyses: new Map(),
        judged: new Set(),
        stories: new Map(),
        pending: new Set(),
        arrived: [],
        told: new Set(),
        live: isLive(g),
        names: { white: g.white.name, black: g.black.name, trixie: g.trixieColor },
        endedAt: null,
        status: g.status,
        view: g,
        review: { done: false, asked: false, at: -1, shownAt: 0, heard: false, quietAt: null, tryAt: 0, said: [], saved: false },
      };
      this.game = t;
      this.wanted = null;
    }
    // Seen ending live: time for the review (not after a restart, not for an aborted game).
    if (t.live && !isLive(g) && t.endedAt === null) t.endedAt = this.now();
    t.live = isLive(g);
    t.view = g;
    t.status = g.status;
    t.winner = g.winner;
    if (t.san.length === g.moves.length && t.san.at(-1) === g.moves.at(-1)) return t;

    // Keep what both lists share; a takeback forgets everything after it.
    let same = 0;
    while (same < t.san.length && same < g.moves.length && t.san[same] === g.moves[same]) same++;
    if (same < t.san.length) this.truncate(t, same);
    const chess = new Chess(t.fens[same]);
    for (const san of g.moves.slice(same)) {
      try {
        const m = chess.move(san);
        t.san.push(m.san);
        t.uci.push(`${m.from}${m.to}${m.promotion ?? ""}`);
        t.fens.push(chess.fen());
        t.arrived.push(this.now());
      } catch {
        this.deps.log.warn(`Couldn't follow the moves of game ${g.id} (at ${san}): no explanations for it`);
        this.endReview(t);
        this.game = null;
        return null;
      }
    }
    return t;
  }

  private truncate(t: Tracked, moves: number) {
    t.san.length = moves;
    t.uci.length = moves;
    t.fens.length = moves + 1;
    t.arrived.length = moves;
    for (const map of [t.analyses, t.stories] as Map<number, unknown>[]) {
      for (const k of [...map.keys()]) if (k > moves) map.delete(k);
    }
    for (const set of [t.judged, t.told, t.pending]) for (const k of [...set]) if (k > moves) set.delete(k);
  }

  /** Starts the next analysis, if Stockfish is free and there's something to look at. */
  private pump(): void {
    const t = this.game;
    const engine = this.deps.engine;
    if (!t || this.busy || !engine || this.now() < this.retryAt) return;
    const index = this.next(t);
    if (index === null) return;
    const fen = t.fens[index];
    const terminal = terminalAnalysis(fen);
    if (terminal) {
      this.store(t, index, terminal);
      queueMicrotask(() => this.pump());
      return;
    }
    this.busy = true;
    const gameId = t.id;
    engine
      .analyse(fen, this.deps.movetimeMs)
      .then((a) => {
        this.healthy = true;
        if (!this.reported) {
          this.reported = true;
          this.deps.service({ state: "ok", detail: `Explains only · ${this.deps.movetimeMs} ms a position` });
        }
        const now = this.game;
        if (now && now.id === gameId && now.fens[index] === fen) this.store(now, index, a);
      })
      .catch((err: unknown) => {
        this.healthy = false;
        this.reported = false;
        this.retryAt = this.now() + RETRY_MS;
        const detail = err instanceof Error ? err.message : String(err);
        this.deps.service({ state: "error", detail });
        this.deps.log.warn(`Stockfish: ${detail}`);
        this.resolve(index, null);
      })
      .finally(() => {
        this.busy = false;
        this.pump();
      });
  }

  /** Nothing to look at right now (or it waits for Patricia): for the offline script and tests. */
  idle(): boolean {
    const t = this.game;
    return !this.busy && (!t || !this.deps.engine || this.next(t) === null);
  }

  /** The position to look at next: the one !eval waits for, else the oldest missing recent one. */
  private next(t: Tracked): number | null {
    const last = t.fens.length - 1;
    if (this.wanted !== null && this.wanted <= last && !t.analyses.has(this.wanted)) return this.wanted;
    // Patricia first: nothing in the background while she thinks.
    if (t.live && this.deps.patriciaBusy()) return null;
    for (let i = Math.max(0, last - WINDOW); i <= last; i++) if (!t.analyses.has(i)) return i;
    // After the game, for the review: every position the game skipped.
    if (this.reviewPending(t)) for (let i = 0; i <= last; i++) if (!t.analyses.has(i)) return i;
    return null;
  }

  private store(t: Tracked, index: number, a: Analysis) {
    t.analyses.set(index, a);
    if (this.wanted === index) this.wanted = null;
    this.resolve(index, a);
    this.judgeAndSettle(t);
    this.maybeReview(t);
  }

  private resolve(index: number, a: Analysis | null) {
    const list = this.waiters.get(index);
    if (!list) return;
    this.waiters.delete(index);
    for (const done of list) done(a);
  }

  /** Judges the moves that now have both positions analysed, and checks waiting blunders against the board. */
  private judgeAndSettle(t: Tracked) {
    const moves = t.uci.length;
    for (let ply = 1; ply <= moves; ply++) {
      if (t.judged.has(ply)) continue;
      const before = t.analyses.get(ply - 1);
      const after = t.analyses.get(ply);
      if (!before || !after) continue;
      t.judged.add(ply);
      this.judge(t, ply, before, after);
    }
    for (const ply of t.pending) {
      const story = t.stories.get(ply);
      const facts = story?.facts;
      if (!story || !facts) {
        t.pending.delete(ply);
        continue;
      }
      const settled = settledAt(facts, t.fens[ply], t.uci.slice(ply));
      if (!settled) {
        // Not punished in time: the chance passed (or is still there, and then it stays unsaid).
        if (moves > ply + facts.victim.at + 3) t.pending.delete(ply);
        continue;
      }
      t.pending.delete(ply);
      const punish = ply + settled.capture;
      const step = walk(t.fens[punish - 1], [t.uci[punish - 1]])[0];
      story.punished = { san: t.san[punish - 1], numbered: numbered(t.fens[punish - 1], t.san[punish - 1]), by: step?.piece ?? "p", at: settled.capture };
      // Only news: punished just now.
      const known = ply + settled.settled;
      if (moves - known <= FRESH_PLIES && this.now() - (t.arrived[known - 1] ?? 0) <= FRESH_MS) this.tell(t, story);
    }
  }

  private judge(t: Tracked, ply: number, before: Analysis, after: Analysis) {
    const mover = moverOf(ply, t.first);
    const played = t.uci[ply - 1];
    const j = judgeMove(before.white, after.white, mover, played, before.pv[0]);
    if (j.verdict !== "mistake" && j.verdict !== "blunder") return;
    const fenBefore = t.fens[ply - 1];
    const bestStep = walk(fenBefore, before.pv.slice(0, 1))[0];
    const story: Story = {
      ply,
      mover,
      trixie: mover === t.trixie,
      san: t.san[ply - 1],
      numbered: numbered(fenBefore, t.san[ply - 1]),
      verdict: j.verdict,
      facts: j.allowsMate ? null : lossFacts(fenBefore, played, after.pv),
      allowsMate: j.allowsMate,
      better: bestStep && bestStep.uci !== played ? { san: bestStep.san, numbered: numbered(fenBefore, bestStep.san) } : undefined,
      missed: bestStep && bestStep.uci !== played ? (missedGain(fenBefore, before.pv, [played, ...after.pv]) ?? undefined) : undefined,
    };
    // No material story: look for a human reason (told after the game only).
    if (!story.facts && !j.allowsMate && story.better) story.positional = positionalReason(fenBefore, played, before.pv, after.pv) ?? undefined;
    t.stories.set(ply, story);
    this.deps.log.info(
      `${story.numbered} (${story.trixie ? "Trixie" : "opponent"}) judged a ${j.verdict}: winning chance ${(j.before * 100).toFixed(0)}% → ${(j.after * 100).toFixed(0)}%` +
        (story.facts ? `, loses ${story.facts.net} (${story.facts.victim.piece} on ${story.facts.victim.square})` : "") +
        (story.positional ? `, ${story.positional.kind}` : ""),
    );
    // Only blunders that lose material are said out loud, once the board has punished them; the
    // rest wait for the end of the game (!eval).
    const f = story.facts;
    if (j.verdict === "blunder" && f && f.net >= 2 && f.lost.includes(f.victim.piece)) t.pending.add(ply);
  }

  /** Says the punished blunder, if she may talk about it now. */
  private tell(t: Tracked, story: Story) {
    const s = this.deps.state();
    if (!t.live || t.told.has(story.ply) || !this.deps.settings().reactions) return;
    if (s.moveComments === "off" || s.brain.settings.ownTalk === "off") return;
    const from = t.uci[story.ply - 1].slice(0, 2);
    // The board as it is now: where the material stands after the punishment.
    const spoken = spokenStory(story, from, t.fens.at(-1));
    if (!spoken) return;
    t.told.add(story.ply);
    const id = `explain_${t.id}_${story.ply}`;
    const plain: SpeakRequest = { id, text: spoken.text, voice: spoken.voice, emotion: spoken.emotion, writer: "scripted" };
    const say = (req: SpeakRequest) => {
      const said = this.deps.speak(req);
      this.deps.log.info(said ? `Explained ${story.numbered}: “${req.text}”` : `Explanation of ${story.numbered} not said (busy)`);
    };
    if (this.deps.settings().rephrase && this.deps.rephrase && (this.deps.canRephrase?.() ?? false)) {
      const asked = this.now();
      void this.deps.rephrase(spoken).then((r) => {
        if (this.game !== t || this.now() - asked > FRESH_MS) return;
        say(r ? { ...plain, text: r.text, emotion: r.emotion, writer: "brain" } : plain);
      });
      return;
    }
    say(plain);
  }

  /** A review is still to come or under way for this game (it ended live, it's long enough, and she may talk). */
  private reviewPending(t: Tracked): boolean {
    if (t.endedAt === null || t.review.done) return false;
    const ok =
      this.deps.settings().review &&
      this.deps.state().brain.settings.ownTalk !== "off" &&
      t.uci.length >= REVIEW_MIN_PLIES &&
      t.status !== "aborted" &&
      t.status !== "noStart" &&
      // Once it's started it runs to the end; it just has to start while the game is still news.
      (t.review.at >= 0 || this.now() - t.endedAt <= REVIEW_GIVE_UP_MS);
    if (!ok) this.endReview(t);
    return ok;
  }

  /**
   * Her review of the game that just ended is still to come or under way: the bot waits for it
   * before the next game (server/lichess/bot.ts).
   */
  reviewing(): boolean {
    const t = this.game;
    return t !== null && this.reviewPending(t);
  }

  /**
   * Where her review stands: still to start, on the board, or none. While there's one, she talks
   * about nothing else (server/review-focus.ts).
   */
  reviewPhase(): ReviewPhase {
    const t = this.game;
    if (t === null || !this.reviewPending(t)) return "none";
    return t.review.at >= 0 ? "onBoard" : "coming";
  }

  /** The review is over (or cut short): the board goes back to the game. */
  private endReview(t: Tracked) {
    const r = t.review;
    const shown = r.at >= 0 && !r.done;
    r.done = true;
    if (this.wake) {
      clearTimeout(this.wake);
      this.wake = null;
    }
    if (shown) {
      this.deps.showReview?.(null);
      if (r.steps && r.at < r.steps.length - 1) this.deps.log.info(`Review of game ${t.id} cut short at ${r.at + 1} of ${r.steps.length}`);
    }
    if (r.said.length && !r.saved) {
      r.saved = true;
      this.saveReview(t);
    }
  }

  /** The reviewed game, with what she said, to the PGN file (all games in one). */
  private saveReview(t: Tracked) {
    if (!this.deps.saveReview) return;
    const v = t.view;
    const player = (p: GameView["white"]) => ({ name: p.name, ...(p.rating ? { rating: p.rating } : {}), ...(p.title ? { title: p.title } : {}) });
    try {
      this.deps.saveReview({
        id: t.id,
        url: v.url,
        endedAt: t.endedAt ?? this.now(),
        white: player(v.white),
        black: player(v.black),
        status: t.status,
        winner: t.winner,
        start: t.fens[0]!,
        san: [...t.san],
        rated: v.rated,
        speed: v.speed,
        clockLimit: v.clockLimit,
        opening: v.opening,
        marks: [...t.stories.values()].map((s) => ({ ply: s.ply, verdict: s.verdict, ...(s.better ? { better: s.better.san } : {}) })),
        comments: [...t.review.said],
      });
    } catch (err) {
      this.deps.log.warn(`Couldn't save the review of game ${t.id} as PGN: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The after-game review, on the board: once every position is analysed, a few seconds after the
   * end, when she's quiet. Every important moment from the start of the game, one after the other:
   * each goes up on the board as she starts saying it and stays until she's done.
   */
  private maybeReview(t: Tracked) {
    if (this.game !== t || !this.reviewPending(t) || t.endedAt === null) return;
    const now = this.now();
    if (now < t.endedAt + REVIEW_DELAY_MS || now < t.review.tryAt) return;
    const r = t.review;
    if (!r.steps) {
      if (r.asked) return;
      for (let i = 0; i < t.fens.length; i++) if (!t.analyses.has(i)) return;
      const steps = reviewSteps(this.reviewInput(t));
      const plain = steps.map((step, k) => {
        const id = `review_${t.id}_${k}`;
        const board: ReviewView = { id, gameId: t.id, ...step.board, ...(step.spoken ? { speech: id } : {}) };
        const req: SpeakRequest | undefined = step.spoken && {
          id,
          text: step.spoken.text,
          voice: step.spoken.voice,
          emotion: step.spoken.emotion,
          writer: "scripted",
          kind: "review",
          boardKey: id,
        };
        return { req, board, ply: step.ply };
      });
      const rephrase = this.deps.rephrase;
      if (this.deps.settings().rephrase && rephrase && (this.deps.canRephrase?.() ?? false)) {
        r.asked = true;
        // Keep analysis verbatim, including the payoff, the replay cues and why a move failed.
        // Only the opening and closing remarks are available for a stylistic rewrite.
        const wordable = (step: ReviewStep) =>
          step.spoken && !step.spoken.allow.san.length && !step.board.frames.some((f) => f.cue);
        void Promise.all(steps.map((step) => (wordable(step) ? rephrase(step.spoken!).catch(() => null) : Promise.resolve(null)))).then((worded) => {
          r.steps = plain.map((p, k) => {
            const w = worded[k];
            return w && p.req ? { ...p, req: { ...p.req, text: w.text, emotion: w.emotion, writer: "brain" as const } } : p;
          });
          this.maybeReview(t);
        });
        return;
      }
      r.steps = plain;
    }

    const steps = r.steps;
    if (r.at >= 0) {
      const step = steps[r.at]!;
      const shownFor = now - r.shownAt;
      if (step.req) {
        // A moment she talks about stays while she talks, then a short pause.
        const talking = this.deps.talking?.() ?? false;
        if (talking) {
          r.heard = true;
          r.quietAt = null;
        } else if (r.heard && r.quietAt === null) r.quietAt = now;
        // Without a way to hear her (the offline script), the shortest time on the board will do.
        const finished = !this.deps.talking || (r.heard && r.quietAt !== null && now - r.quietAt >= STEP_PAUSE_MS);
        if (shownFor < STEP_MAX_MS && !(finished && shownFor >= STEP_MIN_MS)) return this.wakeIn(t, 500);
      } else {
        // The board going through moves on its own: done when the last move is up.
        const left = playbackMs(step.board.frames, step.board.gapMs) + WALK_SETTLE_MS - shownFor;
        if (left > 0) return this.wakeIn(t, left);
      }
      if (r.at === steps.length - 1) {
        this.endReview(t);
        this.deps.log.info(`Review of game ${t.id} done (${steps.length} steps)`);
        return;
      }
    }
    const next = steps[r.at + 1]!;
    if (next.req && !this.deps.speak(next.req)) {
      r.tryAt = now + (r.at >= 0 ? 1_000 : REVIEW_RETRY_MS);
      return;
    }
    if (next.req && next.ply !== undefined) r.said.push({ ply: next.ply, text: next.req.text });
    r.at += 1;
    r.shownAt = now;
    r.quietAt = null;
    r.heard = this.deps.talking?.() ?? false;
    this.deps.log.info(
      `Review of game ${t.id}, step ${r.at + 1} of ${steps.length} (${next.board.title})` +
        (next.req ? `: “${next.req.text}”` : `: ${next.board.frames.length - 1} moves on the board`),
    );
    this.deps.showReview?.(next.board);
    if (!next.req) this.wakeIn(t, playbackMs(next.board.frames, next.board.gapMs) + WALK_SETTLE_MS);
  }

  /** Looks at the review again in `ms` (the stream's one-second tick is too slow for the board's moves). */
  private wakeIn(t: Tracked, ms: number) {
    if (this.wake) clearTimeout(this.wake);
    this.wake = setTimeout(() => {
      this.wake = null;
      if (this.game === t) this.sync();
    }, Math.max(50, ms));
    this.wake.unref?.();
  }

  /** Every mistake and blunder of the game, both sides, in order: the review's moments. */
  private reviewInput(t: Tracked): ReviewInput {
    const moments: ReviewMoment[] = [];
    for (const story of [...t.stories.values()].sort((a, b) => a.ply - b.ply)) {
      const after = t.analyses.get(story.ply);
      if (!after) continue;
      const played = t.uci[story.ply - 1];
      const best = t.analyses.get(story.ply - 1)?.pv[0];
      moments.push({ story, line: after.pv, score: after.white, better: best && best !== played ? best : undefined });
    }
    const result = !t.winner ? "draw" : t.winner === t.trixie ? "win" : "loss";
    let highlight: Highlight | undefined;
    for (let index = 0; index < t.uci.length; index++) {
      if (moverOf(index + 1, t.first) !== t.trixie) continue;
      const before = t.analyses.get(index);
      const after = t.analyses.get(index + 1);
      if (!before || !after) continue;
      const candidate = tacticalHighlight(index + 1, t.trixie, t.uci[index]!, before, after);
      if (candidate && (!highlight || candidate.priority > highlight.priority)) highlight = candidate;
    }
    return { gameId: t.id, result, highlight, moments, names: t.names, start: t.fens[0], moves: [...t.uci], seed: t.uci.length };
  }

  /** The analysis of position `index`, asked for now (ahead of the background work). */
  private analysisOf(t: Tracked, index: number, timeoutMs: number): Promise<Analysis | null> {
    const have = t.analyses.get(index);
    if (have) return Promise.resolve(have);
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), timeoutMs);
      const done = (a: Analysis | null) => {
        clearTimeout(timer);
        const list = this.waiters.get(index);
        if (list) this.waiters.set(index, list.filter((d) => d !== done));
        resolve(a);
      };
      this.waiters.set(index, [...(this.waiters.get(index) ?? []), done]);
      this.wanted = index;
      this.pump();
    });
  }

  /**
   * The !eval reply: Stockfish's view in words and a number, the material, and the last big
   * swing that may be told. Null when it can't answer (no Stockfish, switched off, no game, too
   * slow): the old reply (Patricia's number) goes out instead.
   */
  async evalReply(timeoutMs = 3_000): Promise<string | null> {
    if (!this.deps.engine || !this.deps.settings().evalCommand) return null;
    const g = this.deps.state().game;
    if (!g) return null;
    const t = this.track(g);
    if (!t) return null;
    const moves = t.uci.length;
    const live = isLive(g);
    if (!live && moves === 0) return null;

    const index = live ? settledPosition(moves, t.trixie, t.first) : moves;
    if (index === null) return "Stockfish weighs in once Trixie has made her first move.";
    const a = await this.analysisOf(t, index, timeoutMs);
    if (!a || this.game !== t) return null;
    this.judgeAndSettle(t);

    const fen = t.fens[index];
    const label = live ? `at Trixie's last turn (move ${Number(fen.split(" ")[5]) || 1})` : "on the final position";
    // The pieces, not just points: "White has a queen for a rook", "Black is up a knight".
    const materialText = imbalanceAbout(imbalance(t.fens[moves], "white"), "White", "Black");
    const story = live ? this.latestTold(t) : this.biggestSwing(t);
    return evalReplyText({
      mode: live ? "live" : "post",
      white: a.white,
      at: label,
      material: materialText,
      swing: story ? storyText(story, t.names, live ? "live" : "post") : undefined,
    });
  }

  /** Live: the newest bad move that the board has already punished (safe to talk about). */
  private latestTold(t: Tracked): Story | null {
    let best: Story | null = null;
    for (const s of t.stories.values()) if (s.punished && (!best || s.ply > best.ply)) best = s;
    return best;
  }

  /** After the game: the move that cost the most. */
  private biggestSwing(t: Tracked): Story | null {
    let best: { story: Story; drop: number } | null = null;
    for (const s of t.stories.values()) {
      const before = t.analyses.get(s.ply - 1);
      const after = t.analyses.get(s.ply);
      if (!before || !after) continue;
      const drop = judgeMove(before.white, after.white, s.mover).drop;
      if (!best || drop > best.drop) best = { story: s, drop };
    }
    return best?.story ?? null;
  }
}

/** Checkmate and stalemate are scored without the engine (it has no move to give). */
export function terminalAnalysis(fen: string): Analysis | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isCheckmate()) {
    // The side to move is mated: the other side has won.
    const winner = chess.turn() === "w" ? "black" : "white";
    const white: UciScore = { mate: winner === "white" ? 1 : -1 };
    return { fen, white, pv: [], depth: 0 };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { fen, white: { cp: 0 }, pv: [], depth: 0 };
  return null;
}

