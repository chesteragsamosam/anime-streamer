import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

loadEnv({ path: [".env.local", ".env"], quiet: true });

/** Empty strings in .env count as "not set". */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? fallback : ["1", "true", "yes", "on"].includes(v.trim().toLowerCase())));

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("127.0.0.1"),
  ADMIN_TOKEN: optional,

  LICHESS_TOKEN: optional,
  ACCEPT_SPEEDS: z.string().default("bullet,blitz,rapid,classical"),
  ACCEPT_RATED: bool(true),
  ACCEPT_CASUAL: bool(true),
  /** Accept challenges as soon as the server starts. Off = turn it on from the dashboard. */
  ACCEPT_ON_START: bool(false),

  PATRICIA_PATH: z.string().default("./engine/patricia.exe"),
  ENGINE_THREADS: z.coerce.number().int().min(1).default(1),
  ENGINE_HASH_MB: z.coerce.number().int().min(1).default(64),
  /** Time Patricia keeps back per move for network lag to Lichess (UCI Move_Overhead). */
  ENGINE_MOVE_OVERHEAD_MS: z.coerce.number().int().min(0).max(5000).default(150),
  /** Patricia Skill_Level: 1–20 play like a human of a set rating (see SKILL_ELO), 21 = full strength. */
  ENGINE_SKILL_LEVEL: z.coerce.number().int().min(1).max(21).default(12),

  /** Stockfish, only to explain moves (server/explain); never picks hers. Optional. */
  STOCKFISH_PATH: z.string().default("./engine/stockfish.exe"),
  /** How long Stockfish looks at each position (ms): short, so Patricia isn't slowed. */
  EXPLAINER_MOVETIME_MS: z.coerce.number().int().min(50).max(2000).default(250),
  /** Stockfish's threads: keep it low so Patricia keeps the CPU. */
  EXPLAINER_THREADS: z.coerce.number().int().min(1).max(4).default(1),
  EXPLAINER_HASH_MB: z.coerce.number().int().min(1).max(256).default(16),

  /** Google OAuth client (Web application) for reading Trixie's YouTube live chat. */
  YOUTUBE_CLIENT_ID: optional,
  YOUTUBE_CLIENT_SECRET: optional,
  /** Must match one of the client's Authorized redirect URIs. Default: http://localhost:<PORT>/youtube/callback */
  YOUTUBE_REDIRECT_URI: optional,
  /** Read chat at most this often (seconds). Each read costs 5 quota units. */
  YOUTUBE_POLL_MIN_SEC: z.coerce.number().min(1).max(60).default(6),
  /** The Google Cloud project's daily YouTube API quota (10,000 unless Google raised it). */
  YOUTUBE_DAILY_QUOTA: z.coerce.number().int().min(1).default(10_000),

  TWITCH_CHANNEL: z.string().default("trixie_tal"),
  TWITCH_CLIENT_ID: optional,
  TWITCH_CLIENT_SECRET: optional,
  TWITCH_ACCESS_TOKEN: optional,
  TWITCH_REFRESH_TOKEN: optional,
  /** Must match one of the app's OAuth Redirect URLs. Default: http://localhost:<PORT>/twitch/callback */
  TWITCH_REDIRECT_URI: optional,

  /** Who writes her lines: gemini, openai, or auto (Gemini if its key is set, else OpenAI). */
  BRAIN_PROVIDER: z.enum(["auto", "gemini", "openai"]).default("auto"),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  OPENAI_API_KEY: optional,
  OPENAI_MODEL: z.string().default("gpt-5.4-mini"),

  ELEVENLABS_API_KEY: optional,
  ELEVENLABS_VOICE_ID: optional,
  /** eleven_v4 / eleven_v4_turbo / eleven_v3 act on [audio tags]; flash and multilingual models don't. */
  ELEVENLABS_MODEL_ID: z.string().default("eleven_v4"),
  /** Characters per server run; 0 = no limit. Replaying saved clips costs nothing. */
  ELEVENLABS_SESSION_CHAR_BUDGET: z.coerce.number().int().min(0).default(20000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid .env:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;

export const acceptSpeeds = config.ACCEPT_SPEEDS.split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

/** Approximate rating Patricia aims for at each Skill_Level (from Patricia's uci.h). 21 = full strength. */
export const SKILL_ELO = [500, 800, 1000, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2100, 2200, 2300, 2400, 2500, 2650, 2800, 3000];
export const skillLabel = (level: number) => (level >= 21 ? "full strength" : `~${SKILL_ELO[level - 1]} rating`);

export const enginePath = resolve(process.cwd(), config.PATRICIA_PATH);
export const engineInstalled = existsSync(enginePath);

export const stockfishPath = resolve(process.cwd(), config.STOCKFISH_PATH);
export const stockfishInstalled = existsSync(stockfishPath);

export const twitchChannel = config.TWITCH_CHANNEL.trim().replace(/^[@#]/, "").toLowerCase();
export const youtubeRedirectUri = config.YOUTUBE_REDIRECT_URI ?? `http://localhost:${config.PORT}/youtube/callback`;
export const twitchRedirectUri = config.TWITCH_REDIRECT_URI ?? `http://localhost:${config.PORT}/twitch/callback`;
/** Where the dashboard lives, for links back to it. 0.0.0.0 isn't a browsable address. */
export const dashboardBase = `http://${config.HOST === "0.0.0.0" || config.HOST === "::" ? "127.0.0.1" : config.HOST}:${config.PORT}`;

/** Her brain: which provider writes her lines, its model, and its key (null: not set up). */
export const brainChoice = (() => {
  const provider: "gemini" | "openai" =
    config.BRAIN_PROVIDER === "auto" ? (config.GEMINI_API_KEY || !config.OPENAI_API_KEY ? "gemini" : "openai") : config.BRAIN_PROVIDER;
  return provider === "openai"
    ? { provider, name: "OpenAI", model: config.OPENAI_MODEL, key: config.OPENAI_API_KEY ?? null, keyVar: "OPENAI_API_KEY" }
    : { provider, name: "Gemini", model: config.GEMINI_MODEL, key: config.GEMINI_API_KEY ?? null, keyVar: "GEMINI_API_KEY" };
})();

export const isConfigured = {
  lichess: Boolean(config.LICHESS_TOKEN),
  engine: engineInstalled,
  /** Optional: the explainer (server/explain). */
  stockfish: stockfishInstalled,
  /** The app's id and secret are enough: Trixie signs in from the dashboard. */
  youtube: Boolean(config.YOUTUBE_CLIENT_ID && config.YOUTUBE_CLIENT_SECRET),
  twitch: Boolean(config.TWITCH_CLIENT_ID && config.TWITCH_CLIENT_SECRET),
  /** The brain (Gemini or OpenAI): the service keeps the id "gemini". */
  gemini: Boolean(config.GEMINI_API_KEY || config.OPENAI_API_KEY),
  elevenlabs: Boolean(config.ELEVENLABS_API_KEY && config.ELEVENLABS_VOICE_ID),
};
