import { dialogueFace, dialogueScript, type DialogueLine } from "../shared/dialogue";
import { fillerKind, routineTalk, timeTrouble } from "../shared/game-talk";
import type { TalkWriter } from "../shared/types";
import type { OwnSource } from "./brain/talk";
import { speechQueue } from "./speech-queue";
import { store } from "./store";

/** How one line goes out. */
export interface SayOptions {
  /**
   * Said exactly as written, even when Gemini writes her own talk: an explanation of a move from
   * the Stockfish explainer (server/explain), already worded and checked there. Not a library line.
   */
  asWritten?: boolean;
  /** Gemini reworded it (the explainer's Gemini hook): it waits for approval like her other Gemini lines. */
  brainWritten?: boolean;
  /** Her after-game review: the board step that moves along with this line (Speech.boardKey). */
  boardKey?: string;
}

export interface OwnTalkDeps {
  mode(): TalkWriter;
  /** Says a library line as it is (or, with `asWritten`, any line as given). */
  scripted(line: DialogueLine, source: OwnSource, opts?: SayOptions): void;
  /** She's talking (a line playing, being voiced or ready to play) or a chat reply is being written. */
  talking(): boolean;
  /** Lines at least this important (a blunder, the game's end) wait for her to finish instead of being dropped. */
  urgentPriority(): number;
  underPressure?(): boolean;
  now?(): number;
}

/** How long a big moment waits for her to finish talking: the game's result keeps longest. */
export const holdMs = (line: DialogueLine) => (line.group.startsWith("end_") ? 120_000 : 20_000);

/**
 * Everything she says on her own (game comments, thinking out loud, how she feels, end-of-game
 * lines, breaking the silence) comes through here. The rules that pick a library line stay the
 * same; the "her own talk" mode decides what happens to it: nothing (off), the line as written
 * (scripted), or a fresh line Gemini writes for the same moment (brain).
 */
export class OwnTalk {
  private writer: { write(line: DialogueLine, source: OwnSource): boolean; readonly writing: boolean } | null = null;
  /** The big moment that came while she was talking: said when she's done (`tick`). */
  private held: { line: DialogueLine; source: OwnSource; at: number; opts?: SayOptions } | null = null;

  constructor(private readonly deps: OwnTalkDeps) {}

  /** Gemini, for brain mode (server/brain/talk.ts). */
  useBrain(writer: { write(line: DialogueLine, source: OwnSource): boolean; readonly writing: boolean } | null) {
    this.writer = writer;
  }

  /** Gemini is writing one of her lines right now. */
  writing(): boolean {
    return this.writer?.writing ?? false;
  }

  mode(): TalkWriter {
    return this.deps.mode();
  }

  /** The library line as it is, whatever the mode: when Gemini can't write one (brain/talk.ts). */
  scripted(line: DialogueLine, source: OwnSource) {
    if (!this.suppress(line)) this.deps.scripted(line, source);
  }

  private suppress(line: DialogueLine) {
    return this.deps.underPressure?.() && routineTalk(line, this.deps.urgentPriority());
  }

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  /** She's talking, or a line (hers or a chat reply) is being written: nothing new starts. */
  busy(): boolean {
    return this.deps.talking() || this.writing();
  }

  /**
   * True when something will be said (now, once Gemini has written it, or once she's done talking).
   * Never a new line while she's still talking: a small moment is let go, a big one (a blunder,
   * the game's end) waits for her to finish, the most important one only.
   */
  say(line: DialogueLine, source: OwnSource, opts?: SayOptions): boolean {
    if (this.deps.mode() === "off" || this.suppress(line)) return false;
    if (!this.busy()) return this.sayNow(line, source, opts);
    if (line.priority < this.deps.urgentPriority()) return false;
    if (this.held && this.held.line.priority > line.priority && this.now() - this.held.at <= holdMs(this.held.line)) return false;
    this.held = { line, source, at: this.now(), opts };
    return true;
  }

  /** Every second (server/index.ts): the big moment that waited is said once she's done, while it's still news. */
  tick(): void {
    const held = this.held;
    if (!held) return;
    if (this.deps.mode() === "off" || this.now() - held.at > holdMs(held.line)) {
      this.held = null;
      return;
    }
    if (this.busy()) return;
    this.held = null;
    this.sayNow(held.line, held.source, held.opts);
  }

  private sayNow(line: DialogueLine, source: OwnSource, opts?: SayOptions): boolean {
    const mode = this.deps.mode();
    if (mode !== "off" && opts?.asWritten) {
      this.deps.scripted(line, source, opts);
      return true;
    }
    switch (mode) {
      case "off":
        return false;
      case "scripted":
        this.deps.scripted(line, source);
        return true;
      case "brain":
        return this.writer?.write(line, source) ?? false;
    }
  }
}

export const ownTalk = new OwnTalk({
  mode: () => store.state.brain.settings.ownTalk,
  // A chat reply being written counts too (brain.ts sets "thinking" while it writes).
  talking: () => speechQueue.isTalking() || store.state.brain.thinking,
  underPressure: () => timeTrouble(store.state.game, Date.now()),
  urgentPriority: () => store.state.gameTalk?.urgentPriority ?? 75,
  scripted: (line, source, opts) =>
    speechQueue.enqueue({
      text: dialogueScript(line),
      emotion: dialogueFace(line),
      // A line Gemini reworded waits for approval, like all her Gemini talk.
      source: opts?.brainWritten ? "brain" : source,
      ...(opts?.brainWritten ? { writer: "brain" as const } : {}),
      // A line written on the spot has no library line (and no saved clip) behind it.
      ...(opts?.asWritten ? {} : { lineId: line.id }),
      routine: routineTalk(line, store.state.gameTalk.urgentPriority),
      filler: fillerKind(line.id, source),
      ...(opts?.boardKey ? { boardKey: opts.boardKey } : {}),
    }),
});
