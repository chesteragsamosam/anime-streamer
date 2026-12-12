import { timeTrouble } from "../shared/game-talk";
import { randomUUID } from "node:crypto";
import { outputKind, type Emotion, type Speech, type SpeechSource, type SpeechWriter } from "../shared/types";
import { stripTags } from "../shared/voice";
import { store } from "./store";
import { log } from "./log";
import { voice } from "./tts";
import { placeLine } from "./quick-lines";

/** Rough speaking time for lines without real audio (muted, or no ElevenLabs). */
function estimateMs(text: string) {
  // No upper limit: a long line without audio still takes as long as saying it would.
  return Math.max(1_500, text.length * 65);
}

/**
 * Lines Trixie wants to say. Lines from the brain or chat wait for approval
 * unless auto-approve is on; admin lines go straight in. One line plays at a time.
 * A line with voice is sent to ElevenLabs just before it plays (so skipped lines cost nothing),
 * and every voiced line is saved to the clip library.
 */
class SpeechQueue {
  private approved: Speech[] = [];
  private pending: Speech[] = [];
  private timer: NodeJS.Timeout | null = null;
  /** The line being voiced by ElevenLabs right now, before it starts playing. */
  private preparing: string | null = null;
  /** Safety margin after the estimate before we give up waiting for the overlay. */
  private readonly graceMs = 4_000;
  /** Where the line being readied came from. */
  private preparingSource: SpeechSource | null = null;

  /** Lines from a quick button (shared/quick.ts): they play before everything else that's waiting. */
  private readonly first = new Set<string>();

  /** Which lines may be said right now; the others wait their turn (server/review-focus.ts). */
  private mayPlay: (line: Speech) => boolean = () => true;

  /**
   * Sets which lines may be said right now (her after-game review first: server/review-focus.ts).
   * A line that may not play yet stays in the queue, in its place, until it may.
   */
  gate(mayPlay: (line: Speech) => boolean) {
    this.mayPlay = mayPlay;
  }

  /** Every second (server/index.ts): a line that had to wait goes as soon as it may. */
  tick() {
    this.pump();
  }

  /** `text` may carry [audio tags]; they shape the voice and are hidden from the subtitle. */
  /** `approved`: a pre-written line (hard-coded chat replies) that goes straight out whatever its source. */
  /** `first`: plays next, as soon as the current line ends (after other `first` lines, in order). */
  enqueue(input: {
    text: string;
    emotion: Emotion;
    source: SpeechSource;
    replyTo?: Speech["replyTo"];
    clipId?: string;
    lineId?: string;
    approved?: boolean;
    routine?: boolean;
    filler?: Speech["filler"];
    writer?: SpeechWriter;
    first?: boolean;
    /** Her after-game review: the board step that moves along with this line. */
    boardKey?: string;
  }) {
    const script = input.text.replace(/\s+/g, " ").trim();
    const text = stripTags(script);
    if (!text) return;
    const speech: Speech = {
      id: randomUUID(),
      text,
      script: script !== text ? script : undefined,
      clipId: input.clipId,
      lineId: input.lineId,
      routine: input.routine,
      filler: input.filler,
      // Gemini's own talk is "brain"; your typed lines have no library line behind them.
      writer: input.writer ?? (input.source === "brain" ? "brain" : input.source === "admin" && !input.lineId ? "you" : "scripted"),
      emotion: input.emotion,
      source: input.source,
      replyTo: input.replyTo,
      ...(input.boardKey ? { boardKey: input.boardKey } : {}),
      durationMs: estimateMs(text),
      createdAt: Date.now(),
    };
    // Your lines and the pre-written lines (game comments, idle talk) go straight out; generated talk waits for approval.
    const needsApproval =
      !input.approved && input.source !== "admin" && input.source !== "game" && input.source !== "idle" && !store.state.autoApprove;
    if (input.first) this.first.add(speech.id);
    if (needsApproval) this.place(this.pending, { ...speech, awaitingApproval: true });
    else this.place(this.approved, speech);
    this.publish();
    this.pump();
  }

  /** At the back, or a quick line behind the other quick lines, ahead of everything else. */
  private place(list: Speech[], speech: Speech) {
    placeLine(list, speech, (id) => this.first.has(id));
  }

  approve(id: string) {
    const idx = this.pending.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const [speech] = this.pending.splice(idx, 1);
    this.place(this.approved, { ...speech, awaitingApproval: false });
    this.publish();
    this.pump();
  }

  skip(id: string) {
    this.first.delete(id);
    this.pending = this.pending.filter((s) => s.id !== id);
    this.approved = this.approved.filter((s) => s.id !== id);
    if (store.state.speaking?.id === id) this.finish(id);
    if (this.preparing === id) {
      this.preparing = null;
      setTimeout(() => this.pump(), 0);
    }
    this.publish();
  }

  /** Approving everything waiting when auto-approve is switched on. */
  setAutoApprove(on: boolean) {
    store.setAutoApprove(on);
    if (on && this.pending.length) {
      this.approved.push(...this.pending.map((s) => ({ ...s, awaitingApproval: false })));
      this.pending = [];
      this.publish();
      this.pump();
    }
  }

  /**
   * She's saying something, readying a line, or has one ready to go. Lines awaiting approval don't
   * count, nor do lines that have to wait (so her review isn't held up by what waits for it).
   */
  isTalking(): boolean {
    return Boolean(store.state.speaking || this.preparing || this.approved.some((s) => this.mayPlay(s)));
  }

  /** Something from `source` is being said, readied (its voice being made) or waiting to be said. */
  isBusyWith(source: SpeechSource): boolean {
    if (store.state.speaking?.source === source) return true;
    if (this.preparing && this.preparingSource === source) return true;
    return [...this.pending, ...this.approved].some((s) => s.source === source);
  }

  stop() {
    const current = store.state.speaking;
    if (current) this.finish(current.id);
  }

  /**
   * The overlay started playing the line's audio, with `remainingMs` of it left. The safety timer
   * restarts from now, so a slow start (the file loading, the browser waiting) never ends the line
   * while she's still talking; the overlay's "done" ends it as usual.
   */
  playing(id: string, remainingMs: number) {
    if (store.state.speaking?.id !== id) return;
    const ms = Math.min(Math.max(0, remainingMs), 30 * 60_000);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.finish(id), ms + this.graceMs);
  }

  /** Called when the overlay reports the audio ended, or when the timer fires. */
  finish(id: string) {
    if (store.state.speaking?.id !== id) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    store.setSpeaking(null);
    setTimeout(() => this.pump(), 350);
  }

  private pump() {
    // A line waiting for approval or another speaker can go stale before playback.
    if (timeTrouble(store.state.game, Date.now()) && (this.approved.some(s => s.routine) || this.pending.some(s => s.routine))) {
      this.approved = this.approved.filter(s => !s.routine);
      this.pending = this.pending.filter(s => !s.routine);
      this.publish();
    }
    if (store.state.speaking || this.preparing) return;
    // The first line that may play now; the ones that have to wait keep their place.
    const at = this.approved.findIndex((s) => this.mayPlay(s));
    if (at === -1) return;
    const [next] = this.approved.splice(at, 1);
    this.first.delete(next.id);
    this.publish();
    // The dashboard setting at the moment she starts the line decides: her voice, or muted.
    const line: Speech = { ...next, output: store.state.speechOutput[outputKind(next.source)] };
    if (line.output === "text") return this.start(line);

    this.preparing = line.id;
    this.preparingSource = line.source;
    void voice.prepare(line).then((audio) => {
      if (this.preparing !== line.id) return; // skipped while ElevenLabs was working
      this.preparing = null;
      this.preparingSource = null;
      if (line.routine && timeTrouble(store.state.game, Date.now())) return this.pump();
      this.start(audio ? { ...line, ...audio } : line);
    });
  }

  private start(line: Speech) {
    store.setSpeaking(line);
    log.info("speech", `“${line.script ?? line.text}” (${line.emotion}${line.audioUrl ? "" : ", no audio"})`);
    this.timer = setTimeout(() => this.finish(line.id), (line.durationMs ?? 3_000) + this.graceMs);
  }

  private publish() {
    // Pending first (they need the admin's attention), then approved in play order.
    store.setQueue([...this.pending, ...this.approved]);
  }
}

export const speechQueue = new SpeechQueue();
