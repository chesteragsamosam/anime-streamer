import type { Emotion } from "../../shared/types";

/** What Trixie wants to say, as her brain wrote it (not checked yet: see moderate.ts). */
export interface BrainLine {
  text: string;
  emotion: Emotion;
}

export interface Usage {
  tokensIn: number;
  tokensOut: number;
}

export type LineResult =
  | { ok: true; line: BrainLine; usage: Usage }
  /** The model answered, but with nothing usable: blocked by its safety filters, cut off, or not the JSON asked for. */
  | { ok: false; reason: string; usage: Usage };

/**
 * What a call is for, which sets how the model is asked:
 * - `roleplay`: her chat replies and her own talk. Short lines in character, said live.
 * - `rewrite`: your note in her words. Her voice, but your meaning comes first.
 * - `diary`: her diary and story after the stream. Nobody is waiting, so she may think longer.
 */
export type BrainTask = "roleplay" | "rewrite" | "diary";

/** An HTTP error from the brain's API. `provider` names it in the control room ("Gemini", "OpenAI"). */
export class BrainError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly provider: string = "Gemini",
  ) {
    super(message);
  }
}

/** Her brain: one call that asks for `{ text, emotion }`. Gemini (gemini.ts) or OpenAI GPT (openai.ts). */
export interface BrainModel {
  readonly model: string;
  line(system: string, prompt: string, task?: BrainTask): Promise<LineResult>;
}

/** "Gemini" or "OpenAI", from the model name. */
export const providerName = (model: string) => (/^(models\/)?gemini/i.test(model) ? "Gemini" : "OpenAI");

/** A brain failure in words for the control room. */
export function brainErrorText(err: unknown, provider = "The brain"): string {
  if (err instanceof BrainError) return err.status === 429 ? `Rate limited by ${err.provider} (429): too many requests or out of quota` : err.message;
  if (err instanceof Error && err.name === "TimeoutError") return `${provider} took too long to answer`;
  return err instanceof Error ? err.message : String(err);
}

/** The API's error body says what went wrong ("Incorrect API key…"); keep it short. Both providers use `{ error: { message } }`. */
export function errorDetail(status: number, body: string): string {
  try {
    const msg = (JSON.parse(body) as { error?: { message?: string } }).error?.message;
    if (msg) return `${status}: ${msg.split("\n")[0].slice(0, 200)}`;
  } catch {
    // not JSON
  }
  return `${status}: ${body.slice(0, 200) || "no details"}`;
}

export type Provider = "gemini" | "openai";

/** What the control room picked (brain settings), with .env as the default. */
export interface BrainPick {
  provider?: Provider;
  geminiModel?: string;
  openaiModel?: string;
}

/**
 * Her brain as picked in the control room: Gemini or OpenAI, any model, switched without a restart
 * (the next line uses it). A provider without a key in .env can't be picked: the other one answers.
 */
export class BrainSwitch implements BrainModel {
  private cached: { provider: Provider; model: string; brain: BrainModel } | null = null;

  constructor(
    /** Makes a client for a provider, or null when .env has no key for it. */
    private readonly make: Record<Provider, ((model: string) => BrainModel) | null>,
    /** The .env defaults: provider (BRAIN_PROVIDER) and each provider's model. */
    private readonly defaults: { provider: Provider; gemini: string; openai: string },
    /** The current pick (brain settings). */
    private readonly pick: () => BrainPick,
  ) {}

  /** Who answers now: the pick if it has a key, else the provider that has one. */
  get provider(): Provider {
    const wanted = this.pick().provider ?? this.defaults.provider;
    if (this.make[wanted]) return wanted;
    return wanted === "gemini" ? "openai" : "gemini";
  }

  get model(): string {
    const p = this.provider;
    const picked = p === "gemini" ? this.pick().geminiModel : this.pick().openaiModel;
    return picked?.trim() || this.defaults[p];
  }

  get name(): string {
    return this.provider === "openai" ? "OpenAI" : "Gemini";
  }

  line(system: string, prompt: string, task?: BrainTask): Promise<LineResult> {
    return this.current().line(system, prompt, task);
  }

  private current(): BrainModel {
    const provider = this.provider;
    const model = this.model;
    if (this.cached?.provider !== provider || this.cached.model !== model) {
      const make = this.make[provider];
      if (!make) throw new Error("Her brain isn't set up: add GEMINI_API_KEY or OPENAI_API_KEY to .env and restart");
      this.cached = { provider, model, brain: make(model) };
    }
    return this.cached.brain;
  }
}
