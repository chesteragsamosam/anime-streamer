/**
 * The one gate in front of everything that costs money: Gemini or OpenAI (writing a line) and ElevenLabs
 * (voicing one). Free calls (ElevenLabs' credits check) aren't stopped. A paid call goes out only if
 * this process was allowed to spend:
 * - the server (your stream) is, unless it was started from an AI assistant's shell (Claude Code
 *   testing something) without --spend, and as long as "No paid calls" is off in the control room;
 * - a script (dry run, Gemini bench, `pnpm tts`) is when you run it at a terminal, or with --spend,
 *   and then only for the number of calls it planned;
 * - tests never are: a test that forgets its fake Gemini or ElevenLabs fails instead of spending.
 */
export type PaidService = "gemini" | "openai" | "elevenlabs";
export type SpendLimits = Partial<Record<PaidService, number>>;

export class SpendBlocked extends Error {
  constructor(
    readonly service: PaidService,
    message: string,
  ) {
    super(message);
    this.name = "SpendBlocked";
  }
}

/** The endpoints that cost money. */
const PAID: Record<PaidService, RegExp> = {
  gemini: /generativelanguage\.googleapis\.com\/.*:(stream)?generateContent/i,
  openai: /api\.openai\.com\/v1\/(responses|chat\/completions)/i,
  elevenlabs: /api\.elevenlabs\.io\/v\d+\/(text-to-speech|speech-to-speech|sound-generation|text-to-dialogue)/i,
};

export const SERVICE_NAME: Record<PaidService, string> = { gemini: "Gemini", openai: "OpenAI", elevenlabs: "ElevenLabs" };

const urlOf = (input: Parameters<typeof fetch>[0]) => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

export class SpendGuard {
  private locked: string | null = "nothing allowed this program to spend";
  private paused = false;
  private max: SpendLimits = {};
  private readonly used: Record<PaidService, number> = { gemini: 0, openai: 0, elevenlabs: 0 };

  constructor(private readonly inTest = Boolean(process.env.NODE_TEST_CONTEXT)) {}

  /** This process may spend, up to `max` calls per service (no limit when left out). */
  allow(max: SpendLimits = {}) {
    this.locked = null;
    this.max = max;
  }

  /** It may not, for the whole run (the control room can't lift this one). */
  lock(reason: string) {
    this.locked = reason;
  }

  /** "No paid calls" in the control room: nothing paid goes out until it's off again. */
  pause(on: boolean) {
    this.paused = on;
  }

  /** Why a paid call would be stopped right now, or null when it would go out. */
  blockedBecause(service?: PaidService): string | null {
    if (this.inTest) return "tests never make paid calls (give it a fake fetch)";
    if (this.locked) return this.locked;
    if (this.paused) return `"No paid calls" is on in the control room`;
    const max = service && this.max[service];
    if (max !== undefined && this.used[service!] >= max) return `this run's limit of ${max} paid calls is used up`;
    return null;
  }

  /** Paid calls made so far by this process. */
  calls(service: PaidService): number {
    return this.used[service];
  }

  /** Before each paid call: throws SpendBlocked when it may not go out, counts it when it may. */
  check(service: PaidService) {
    const why = this.blockedBecause(service);
    if (why) throw new SpendBlocked(service, `${SERVICE_NAME[service]} is off: ${why}`);
    this.used[service] += 1;
  }

  /** `fetch` with the guard in front of the service's paid endpoints (its free ones go straight out). */
  fetch(service: PaidService, base: typeof fetch = fetch): typeof fetch {
    return async (input, init) => {
      if (PAID[service].test(urlOf(input))) this.check(service);
      return base(input, init);
    };
  }
}

export const spendGuard = new SpendGuard();

export interface SpendContext {
  argv: readonly string[];
  env: Record<string, string | undefined>;
  /** Run by a person at a terminal (not a pipe, a scheduler or an assistant's shell). */
  tty: boolean;
}

const here = (): SpendContext => ({ argv: process.argv, env: process.env, tty: Boolean(process.stdin.isTTY && process.stdout.isTTY) });

/** Claude Code sets CLAUDECODE=1 in every shell it runs; other assistants set AI_AGENT. */
export const fromAssistant = (env: SpendContext["env"]) => Boolean(env.CLAUDECODE || env.AI_AGENT);

/** Why this program may not spend, or null when it may. --spend always allows it. */
export function spendBlock(kind: "server" | "script", ctx: SpendContext = here()): string | null {
  if (ctx.argv.includes("--spend")) return null;
  if (fromAssistant(ctx.env)) return "it was started from Claude Code's shell (an assistant testing), without --spend";
  if (kind === "script" && !ctx.tty) return "it isn't running in a terminal; run it yourself, or add --spend";
  return null;
}

const describe = (max: SpendLimits) =>
  (Object.entries(max) as [PaidService, number][]).map(([s, n]) => `${n} ${SERVICE_NAME[s]} call${n === 1 ? "" : "s"}`).join(" and ");

/** A script that spends, before it does anything at all: exits, saying why, if it may not. */
export function refuseUnlessAllowed(what: string, max?: SpendLimits, ctx: SpendContext = here()) {
  const why = spendBlock("script", ctx);
  if (!why) return;
  console.error(`${what} makes ${max ? `up to ${describe(max)}` : "Gemini or ElevenLabs calls"}, which cost money, so it didn't run: ${why}.`);
  process.exit(2);
}

/**
 * A script that spends calls this with what it plans to use. Allowed: the guard lets that many
 * calls out. Not allowed: says why and exits before anything is spent.
 */
export function allowScript(what: string, max: SpendLimits, ctx: SpendContext = here()) {
  refuseUnlessAllowed(what, max, ctx);
  spendGuard.allow(max);
  console.log(`${what}: up to ${describe(max)}.`);
}
