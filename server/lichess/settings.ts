import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { CLOCK_SPEEDS, type BotSettings } from "../../shared/types";
import { config } from "../config";

/** Where the dashboard's bot settings live. Git-ignored. */
export const SETTINGS_PATH = resolve(process.cwd(), "data/bot-settings.json");

const LICHESS_NAME = /^[a-z0-9][a-z0-9_-]{0,29}$/;

const challengeSchema = z
  .object({
    speeds: z.array(z.enum(CLOCK_SPEEDS)).transform((s) => [...new Set(s)]),
    minInitialSec: z.number().int().min(0).max(10_800),
    maxInitialSec: z.number().int().min(0).max(10_800),
    minIncrementSec: z.number().int().min(0).max(180),
    maxIncrementSec: z.number().int().min(0).max(180),
    maxGameMin: z.number().int().min(0).max(720),
    rated: z.boolean(),
    casual: z.boolean(),
    ratedSpeeds: z.array(z.enum(CLOCK_SPEEDS)).transform((s) => [...new Set(s)]),
    ratedBots: z.boolean(),
    humans: z.boolean(),
    bots: z.boolean(),
    minRating: z.number().int().min(0).max(4000),
    maxRating: z.number().int().min(0).max(4000),
    provisional: z.boolean(),
    fromPosition: z.boolean(),
    rematches: z.boolean(),
    blocked: z
      .array(z.string())
      .transform((names) => [...new Set(names.map((n) => n.trim().toLowerCase().replace(/^@/, "")))].filter((n) => LICHESS_NAME.test(n)))
      .pipe(z.array(z.string()).max(500)),
  })
  .refine((c) => c.minInitialSec <= c.maxInitialSec, { message: "Starting time: min is above max" })
  .refine((c) => c.minIncrementSec <= c.maxIncrementSec, { message: "Increment: min is above max" })
  .refine((c) => c.minRating <= c.maxRating, { message: "Rating: min is above max" });

const playSchema = z.object({
  skillLevel: z.number().int().min(1).max(21),
  openingChance: z.number().int().min(0).max(100),
  draws: z.enum(["never", "level", "worse"]),
  drawAcceptCp: z.number().int().min(0).max(500),
  offerDraws: z.boolean(),
  offerDrawCp: z.number().int().min(0).max(300),
  offerDrawStreak: z.number().int().min(1).max(30),
  offerDrawAfterMove: z.number().int().min(1).max(200),
  resign: z.boolean(),
  resignCp: z.number().int().min(200).max(3000),
  resignStreak: z.number().int().min(1).max(20),
  takebacks: z.boolean(),
  claimVictory: z.boolean(),
  greeting: z.string().max(140).transform((s) => s.trim()),
  goodbye: z.string().max(140).transform((s) => s.trim()),
});

export const botSettingsSchema = z.object({ challenge: challengeSchema, play: playSchema });

/** First-run values, taken from .env so existing setups keep working. */
export function defaultSettings(): BotSettings {
  const speeds = config.ACCEPT_SPEEDS.split(",")
    .map((s) => s.trim())
    .filter((s): s is (typeof CLOCK_SPEEDS)[number] => (CLOCK_SPEEDS as readonly string[]).includes(s));
  return {
    challenge: {
      speeds: speeds.length ? speeds : ["bullet", "blitz", "rapid", "classical"],
      minInitialSec: 0,
      maxInitialSec: 10_800,
      minIncrementSec: 0,
      maxIncrementSec: 180,
      // Stream-sized games: 20 minutes for the whole game (10+0, 5+3, 3+2…).
      maxGameMin: 20,
      rated: config.ACCEPT_RATED,
      casual: config.ACCEPT_CASUAL,
      // Classical is casual only; never rated against bots.
      ratedSpeeds: ["bullet", "blitz", "rapid"],
      ratedBots: false,
      humans: true,
      bots: true,
      minRating: 0,
      maxRating: 4000,
      provisional: true,
      fromPosition: false,
      rematches: true,
      blocked: [],
    },
    play: {
      skillLevel: config.ENGINE_SKILL_LEVEL,
      openingChance: 100,
      draws: "level",
      drawAcceptCp: 50,
      offerDraws: true,
      offerDrawCp: 25,
      offerDrawStreak: 6,
      offerDrawAfterMove: 40,
      resign: true,
      resignCp: 800,
      resignStreak: 4,
      takebacks: false,
      claimVictory: true,
      greeting: "Hi {opponent}! I'm Trixie, good luck and have fun!",
      goodbye: "Thanks for the game, {opponent}!",
    },
  };
}

/** Validates settings from the dashboard. Returns an error message instead of throwing. */
export function parseSettings(input: unknown): { ok: true; settings: BotSettings } | { ok: false; error: string } {
  const r = botSettingsSchema.safeParse(input);
  if (r.success) return { ok: true, settings: r.data };
  const issue = r.error.issues[0];
  return { ok: false, error: `${issue.path.join(".") || "settings"}: ${issue.message}` };
}

/**
 * Loads saved settings. Fields missing from an older file fall back to the
 * defaults; an unreadable file is ignored (and reported) rather than fatal.
 */
export function loadSettings(path = SETTINGS_PATH): { settings: BotSettings; warning?: string } {
  const defaults = defaultSettings();
  if (!existsSync(path)) return { settings: defaults };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<BotSettings>;
    const merged = {
      challenge: { ...defaults.challenge, ...raw.challenge },
      play: { ...defaults.play, ...raw.play },
    };
    const parsed = parseSettings(merged);
    if (parsed.ok) return { settings: parsed.settings };
    return { settings: defaults, warning: `Ignored ${path} (${parsed.error}); using defaults` };
  } catch (err) {
    return { settings: defaults, warning: `Could not read ${path}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Writes atomically so a crash mid-write can't leave a broken file. */
export function saveSettings(settings: BotSettings, path = SETTINGS_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(tmp, path);
}
