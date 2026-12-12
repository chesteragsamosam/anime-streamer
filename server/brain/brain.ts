import { pawnieWords } from "../../shared/pawnie";
import type { BrainView, ChatMessage, Emotion, ServiceStatus, Speech, StreamState } from "../../shared/types";
import { GeminiError, type Gemini } from "./gemini";
import { brainErrorText, providerName } from "./llm";
import { classify, ReplyGate, wantsReply, type MessageKind } from "./chat-filter";
import { chatPrompt } from "./context";
import { withKnowledge } from "./knowledge";
import { gameTexts, type CultureAsk } from "./culture";
import { checkLine } from "./moderate";
import { fairPlayCheck } from "../explain/fair-play";

/** A reply that arrives this long after the message is old news: dropped. */
const MAX_AGE_MS = 30_000;
/**
 * A message that came in while she was talking (or writing a line) waits, the best one only, and
 * gets its answer once she's done: at most this old (a long story can take a couple of minutes).
 */
export const HELD_MAX_MS = 3 * 60_000;
/** After Gemini says "too many requests", it isn't asked again for this long (the hard-coded replies answer). */
export const REST_MS = 60_000;
/** Message ids she started answering, remembered for the "never twice" check. */
const MAX_REPLIED = 1000;
/** The quick "Reply to chat" button answers messages up to this old (like "unread" in knowledge.ts). */
const WAITING_MS = 5 * 60_000;
/** Who the quick button answers first. */
const KIND_RANK: Record<MessageKind, number> = { newcomer: 0, mention: 1, question: 2, chatter: 3 };

/** Gemini refused because of what was said: no hard-coded reply goes out in its place either. */
export const refusedForContent = (reason: string) => /blocked|SAFETY|PROHIBITED|BLOCKLIST|SPII/i.test(reason);

export interface BrainDeps {
  gemini: Pick<Gemini, "line" | "model"> | null;
  /** Why paid calls are off right now (spend-guard.ts), or null: then replies are hard-coded, no Gemini. */
  paidOff?: () => string | null;
  /** The system prompt (persona.ts). */
  system: string;
  state(): StreamState;
  /** What chat calls her, lowercase: "trixie", her Twitch login… */
  names(): string[];
  /**
   * She's talking (a line playing, being voiced or ready to play), a line is being written for her,
   * or a chat reply is already waiting: no new reply is started until she's done.
   */
  chatBusy(): boolean;
  /** `first`: from the quick "Reply to chat" button, so it plays next (speech-queue.ts). */
  say(line: { text: string; emotion: Emotion; replyTo: NonNullable<Speech["replyTo"]>; first?: boolean }): void;
  /** Chat replies in "scripted" mode: a hard-coded answer (server/chat-replies.ts), said straight away. */
  scripted?(message: ChatMessage, kind: MessageKind, first?: boolean, callback?: string): void;
  callback?(message: ChatMessage): string | undefined;
  patch(p: Partial<Omit<BrainView, "settings">>): void;
  service(status: ServiceStatus): void;
  log: { info(msg: string): void; warn(msg: string): void };
  now?: () => number;
  rnd?: () => number;
  /** Everything she knows (knowledge.ts), added to the system prompt. */
  knowledge?: () => string;
  /** The chess culture that fits a line (culture.ts), added to the request. */
  culture?: (ask: CultureAsk) => string;
  /** She already answered this message (her memory of the stream, which survives a restart). */
  answered?(id: string): boolean;
  /** It's this viewer's first message ever (memory.ts isNewcomer). */
  newcomer?(message: ChatMessage): boolean;
  /** Gemini wrote a line she'll use, from chat as it was at `at`: everything up to then is read. */
  read?(at: number): void;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Trixie's Gemini brain. For now: answering chat. A message that's worth it (it names her,
 * asks something, or gets lucky) and passes the cooldowns goes to Gemini with a snapshot of the
 * stream; the line that comes back is checked (moderate.ts) and joins the speech queue as a
 * "chat" line, which waits for your approval unless auto-approve is on.
 */
export class Brain {
  private readonly gate = new ReplyGate();
  private busy = false;
  /** Messages she has started answering (Gemini or hard-coded): never a second reply. */
  private readonly replied = new Set<string>();
  /** Gemini rate-limited us: until then the hard-coded replies answer. */
  private restUntil = 0;
  /** The best message that came in while she was talking: answered when she's done (`tick`). */
  private held: { message: ChatMessage; kind: MessageKind } | null = null;
  private readonly now: () => number;
  private readonly rnd: () => number;

  constructor(private readonly deps: BrainDeps) {
    this.now = deps.now ?? Date.now;
    this.rnd = deps.rnd ?? Math.random;
  }

  /**
   * A chat message that isn't a !command, from someone other than Trixie. Who answers depends on
   * the chat-reply mode: nobody, the hard-coded replies, or Gemini. The same filter and cooldowns
   * decide whether she answers at all.
   */
  onChat(message: ChatMessage): void {
    const { settings } = this.deps.state().brain;
    const mode = settings.chatReplies;
    if (mode === "off" || (mode === "brain" && !this.deps.gemini) || (mode === "scripted" && !this.deps.scripted)) return;
    // Never two answers to one message (a chat service may hand it over again, say after a restart).
    if (this.replied.has(message.id) || this.deps.answered?.(message.id)) return;
    // Their first message ever: a welcome they won't miss (the reply gap doesn't hold it back).
    const newcomer = settings.welcomeNewcomers && (this.deps.newcomer?.(message) ?? false);
    const classified = classify(message.text, message.user, this.deps.names(), newcomer);
    const why = wantsReply(classified, settings, this.rnd);
    if (why || "skip" in classified) return;
    // Never a new line while she's still talking: the best message waits for her to finish.
    if (this.busy || this.deps.chatBusy()) return this.hold(message, classified.kind);
    this.answer(message, classified.kind, message.ts);
  }

  /** Keeps the best message (newcomer, mention, question, chatter; newest within each) for later. */
  private hold(message: ChatMessage, kind: MessageKind) {
    if (!this.held || KIND_RANK[kind] <= KIND_RANK[this.held.kind]) this.held = { message, kind };
  }

  /**
   * Every second (server/index.ts): once she's done talking, the message that waited gets its answer,
   * through the same cooldowns. `since`: when it could be answered, for the "too late" check.
   */
  tick(): void {
    const held = this.held;
    if (!held) return;
    const { chatReplies } = this.deps.state().brain.settings;
    if (chatReplies === "off" || this.now() - held.message.ts > HELD_MAX_MS || this.replied.has(held.message.id)) {
      this.held = null;
      return;
    }
    if (this.busy || this.deps.chatBusy()) return;
    this.held = null;
    this.answer(held.message, held.kind, this.now());
  }

  /** Answers now, if the cooldowns allow. `since`: the answer is stale MAX_AGE_MS after this. */
  private answer(message: ChatMessage, kind: MessageKind, since: number) {
    const settings = this.deps.state().brain.settings;
    const mode = settings.chatReplies;
    if (mode === "off" || (mode === "brain" && !this.deps.gemini) || (mode === "scripted" && !this.deps.scripted)) return;
    if (this.gate.take(message.user, settings, this.now(), kind === "newcomer")) return;
    this.started(message.id);
    // Only after the filters, reply settings and cooldowns have accepted this message.
    const callback = this.deps.callback?.(message);
    if (callback && this.deps.scripted) return this.deps.scripted(message, kind, false, callback);
    if (mode === "scripted") return this.deps.scripted!(message, kind);
    if (this.now() < this.restUntil || this.deps.paidOff?.()) {
      if (this.deps.scripted) this.deps.scripted(message, kind);
      return;
    }
    void this.reply(message, false, kind, false, since);
  }

  private started(id: string) {
    this.replied.add(id);
    if (this.replied.size > MAX_REPLIED) this.replied.delete(this.replied.values().next().value!);
  }

  /**
   * Gemini couldn't answer: the hard-coded reply goes out instead, while the message is still fresh
   * (or, from the quick button, whatever the mode and however old: you asked for an answer).
   */
  private fallback(message: ChatMessage, kind: MessageKind | undefined, why: string, manual = false, since = message.ts) {
    if (!kind || !this.deps.scripted || refusedForContent(why)) return;
    if (!manual && (this.deps.state().brain.settings.chatReplies !== "brain" || this.now() - since > MAX_AGE_MS)) return;
    this.deps.log.info(`${this.deps.gemini ? providerName(this.deps.gemini.model) : "The brain"} couldn't answer ${message.displayName} (${why}): hard-coded reply instead`);
    this.deps.scripted(message, kind, manual);
  }

  /** Dashboard test: answer this message now, skipping the filter and cooldowns. */
  test(message: ChatMessage): string | null {
    if (!this.deps.gemini) return "Her brain isn't set up: add GEMINI_API_KEY or OPENAI_API_KEY to .env and restart";
    const off = this.deps.paidOff?.();
    if (off) return `${providerName(this.deps.gemini.model)} is off: ${off}`;
    if (this.busy) return `${providerName(this.deps.gemini.model)} is already answering someone`;
    void this.reply(message, true);
    return null;
  }

  /**
   * Recent messages she hasn't answered and could (filtered like any reply: no !commands, links,
   * rude or empty ones), best first: a newcomer's first message, then mentions of her, questions,
   * the rest; newest first within each.
   */
  private candidates(): { message: ChatMessage; kind: MessageKind }[] {
    const now = this.now();
    const names = this.deps.names();
    const welcome = this.deps.state().brain.settings.welcomeNewcomers;
    const out: { message: ChatMessage; kind: MessageKind }[] = [];
    for (const m of this.deps.state().chat) {
      if (now - m.ts > WAITING_MS || names.includes(m.user.toLowerCase())) continue;
      if (this.replied.has(m.id) || this.deps.answered?.(m.id)) continue;
      const c = classify(m.text, m.user, names, welcome && (this.deps.newcomer?.(m) ?? false));
      if ("kind" in c) out.push({ message: m, kind: c.kind });
    }
    return out.sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || b.message.ts - a.message.ts);
  }

  /** Messages waiting for an answer, best first (the quick "Reply to chat" button's count). */
  waiting(): ChatMessage[] {
    return this.candidates().map((c) => c.message);
  }

  /**
   * The quick "Reply to chat" button: answers the best waiting message now, past the chance and
   * the cooldowns (never one she already answered), and the answer plays next. Gemini writes it
   * unless chat replies are on "hard-coded" or Gemini isn't there or is resting after a 429; then
   * the hard-coded reply. A Gemini answer still waits for your approval unless auto-approve is on.
   */
  replyNow(): { ok: true; to: string; text: string; writer: "brain" | "scripted" } | { ok: false; error: string } {
    const best = this.candidates()[0];
    if (!best) return { ok: false, error: "Nothing to answer: every recent message is answered" };
    const { message, kind } = best;
    const useGemini = this.deps.state().brain.settings.chatReplies !== "scripted" && Boolean(this.deps.gemini) && this.now() >= this.restUntil && !this.deps.paidOff?.();
    if (useGemini && this.busy) return { ok: false, error: "She's still writing her last reply" };
    if (!useGemini && !this.deps.scripted) return { ok: false, error: "Her brain isn't set up: add GEMINI_API_KEY or OPENAI_API_KEY to .env and restart" };
    this.started(message.id);
    if (!useGemini) {
      this.deps.scripted!(message, kind, true);
      return { ok: true, to: message.displayName, text: message.text, writer: "scripted" };
    }
    void this.reply(message, false, kind, true);
    return { ok: true, to: message.displayName, text: message.text, writer: "brain" };
  }

  /** `kind` is left out by the dashboard test, which never falls back. */
  /** `manual`: the quick "Reply to chat" button, which you pressed: never dropped as late or switched off. */
  /** `since`: when it could first be answered (a message that waited for her to finish talking: when she did). */
  private async reply(message: ChatMessage, test: boolean, kind?: MessageKind, manual = false, since = message.ts) {
    const gemini = this.deps.gemini!;
    this.busy = true;
    this.deps.patch({ thinking: true });
    const asked = this.now();
    try {
      const state = this.deps.state();
      const culture = this.deps.culture?.({ texts: [message.text, ...gameTexts(state)] }) ?? "";
      const result = await gemini.line(withKnowledge(this.deps.system, this.deps.knowledge?.()), chatPrompt(state, message, asked, kind === "newcomer", culture));
      const view = this.deps.state().brain;
      this.deps.patch({ calls: view.calls + 1, tokensIn: view.tokensIn + result.usage.tokensIn, tokensOut: view.tokensOut + result.usage.tokensOut });
      this.deps.service({ state: "ok", detail: `${gemini.model} · answered in ${((this.now() - asked) / 1000).toFixed(1)} s` });

      const moderated = result.ok ? checkLine(result.line, message.text) : { ok: false as const, reason: result.reason };
      // Fair play: during a game, no move nobody played, no advice (the opponent may be watching).
      const unfair = moderated.ok ? fairPlayCheck(this.deps.state().game, moderated.text) : null;
      const checked = unfair ? { ok: false as const, reason: `fair play: ${unfair}` } : moderated;
      if (!checked.ok) {
        this.deps.patch({ dropped: view.dropped + 1 });
        this.deps.log.info(`No reply to ${message.displayName}: ${checked.reason}`);
        return this.fallback(message, kind, checked.reason, manual, since);
      }
      if (!test && !manual && this.deps.state().brain.settings.chatReplies !== "brain") return; // switched off while Gemini was writing
      if (!test && !manual && this.now() - since > MAX_AGE_MS) {
        this.deps.log.info(`Reply to ${message.displayName} came too late; dropped`);
        return;
      }
      this.deps.read?.(asked);
      this.deps.say({ text: pawnieWords(checked.text, state, message.displayName), emotion: checked.emotion, replyTo: { id: message.id, displayName: message.displayName, text: message.text }, ...(manual ? { first: true } : {}) });
    } catch (err) {
      const detail = err instanceof GeminiError || (err instanceof Error && err.name === "TimeoutError") ? brainErrorText(err, providerName(gemini.model)) : errText(err);
      this.deps.service({ state: "error", detail });
      this.deps.log.warn(detail);
      if (err instanceof GeminiError && err.status === 429) this.restUntil = this.now() + REST_MS;
      this.fallback(message, kind, detail, manual, since);
    } finally {
      this.busy = false;
      this.deps.patch({ thinking: false });
    }
  }
}
