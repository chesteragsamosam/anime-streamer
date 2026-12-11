import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { GeminiLimits, GeminiUsage } from "../../shared/types";
import { pacificDay } from "../youtube/quota";
import type { BrainModel, BrainTask, LineResult } from "./llm";

/** Today's Gemini requests and tokens, kept across restarts. Git-ignored, like all of data/. */
export const GEMINI_USAGE_PATH = resolve(process.cwd(), "data/gemini-usage.json");

const MINUTE = 60_000;

/** A call that would pass a limit you set: not sent, so Google never answers 429. */
export class UsageLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageLimitError";
  }
}

/**
 * Counts Gemini use the way Google limits it: requests per minute, tokens per minute and requests per
 * day (the day resets at midnight Pacific). An estimate from this server's own calls: another app on
 * the same Google project isn't counted, and AI Studio has the real numbers.
 */
export class RateMeter {
  private minute: { at: number; tokens: number }[] = [];
  private day: string;
  private requests = 0;
  private tokens = 0;
  private limitedAt: number | null = null;

  constructor(
    private readonly path = GEMINI_USAGE_PATH,
    private readonly now: () => number = Date.now,
  ) {
    this.day = pacificDay(now());
    try {
      if (existsSync(path)) {
        const raw = JSON.parse(readFileSync(path, "utf8")) as { day?: unknown; requests?: unknown; tokens?: unknown };
        if (raw.day === this.day) {
          if (typeof raw.requests === "number" && raw.requests >= 0) this.requests = raw.requests;
          if (typeof raw.tokens === "number" && raw.tokens >= 0) this.tokens = raw.tokens;
        }
      }
    } catch {
      // A broken file just starts the count again.
    }
  }

  /** Why a call can't go out now, or null when it can. 0 = no limit. */
  blocked(limits: GeminiLimits): string | null {
    const u = this.view(limits);
    if (limits.rpd > 0 && u.requestsToday >= limits.rpd)
      return `Gemini daily limit reached (${u.requestsToday}/${limits.rpd} requests): it resets at midnight Pacific time`;
    if (limits.rpm > 0 && u.requestsMinute >= limits.rpm) return `Gemini per-minute limit reached (${u.requestsMinute}/${limits.rpm} requests): wait a moment`;
    if (limits.tpm > 0 && u.tokensMinute >= limits.tpm)
      return `Gemini token limit reached (${u.tokensMinute.toLocaleString("en-US")}/${limits.tpm.toLocaleString("en-US")} tokens a minute): wait a moment`;
    return null;
  }

  /** A request is going out: it counts from now, its tokens once it answers. */
  start(): { done(tokens: number): void } {
    this.roll();
    const entry = { at: this.now(), tokens: 0 };
    this.minute.push(entry);
    this.requests++;
    this.save();
    return {
      done: (tokens: number) => {
        entry.tokens = tokens;
        this.roll();
        this.tokens += tokens;
        this.save();
      },
    };
  }

  /** Google said 429 anyway (another app on the project, or a lower limit than you set). */
  limited() {
    this.limitedAt = this.now();
  }

  view(limits: GeminiLimits): GeminiUsage {
    this.roll();
    const since = this.now() - MINUTE;
    this.minute = this.minute.filter((m) => m.at > since);
    return {
      requestsMinute: this.minute.length,
      tokensMinute: this.minute.reduce((s, m) => s + m.tokens, 0),
      requestsToday: this.requests,
      tokensToday: this.tokens,
      limits,
      day: this.day,
      ...(this.limitedAt !== null ? { limitedAt: this.limitedAt } : {}),
    };
  }

  private roll() {
    const today = pacificDay(this.now());
    if (today !== this.day) {
      this.day = today;
      this.requests = 0;
      this.tokens = 0;
      this.limitedAt = null;
    }
  }

  private save() {
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ day: this.day, requests: this.requests, tokens: this.tokens })}\n`);
      renameSync(tmp, this.path);
    } catch {
      // Counting matters more than saving.
    }
  }
}

/**
 * Her brain with the meter in front: Gemini calls are counted and stopped before they'd pass a limit.
 * OpenAI calls pass straight through (its limits are counted by OpenAI).
 */
export class MeteredBrain implements BrainModel {
  constructor(
    private readonly brain: BrainModel,
    private readonly meter: RateMeter,
    private readonly deps: { limits(): GeminiLimits; isGemini(): boolean; changed(): void },
  ) {}

  get model() {
    return this.brain.model;
  }

  async line(system: string, prompt: string, task?: BrainTask): Promise<LineResult> {
    if (!this.deps.isGemini()) return this.brain.line(system, prompt, task);
    const why = this.meter.blocked(this.deps.limits());
    if (why) throw new UsageLimitError(why);
    const call = this.meter.start();
    this.deps.changed();
    try {
      const result = await this.brain.line(system, prompt, task);
      call.done(result.usage.tokensIn + result.usage.tokensOut);
      return result;
    } catch (err) {
      call.done(0);
      if ((err as { status?: number })?.status === 429) this.meter.limited();
      throw err;
    } finally {
      this.deps.changed();
    }
  }
}
