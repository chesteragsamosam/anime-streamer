import { BRAIN_PROVIDERS, SPEECH_LENGTHS, type BrainProvider, type BrainSettings, type SpeechLength, type TalkWriter } from "./types";

export const TALK_WRITERS: readonly TalkWriter[] = ["off", "scripted", "brain"];
const isWriter = (v: unknown): v is TalkWriter => TALK_WRITERS.includes(v as TalkWriter);

/** Her own talk and chat replies: off until switched on in the control room. */
export const defaultBrainSettings = (): BrainSettings => ({
  ownTalk: "off",
  ownTalkGapSec: 20,
  chatReplies: "off",
  mentionsOnly: false,
  replyGapSec: 20,
  userGapSec: 60,
  chancePct: 25,
  welcomeNewcomers: true,
  subscribeAfterWin: true,
  memberInviteMin: 20,
  chatQuietMin: 5,
  talkLength: "medium",
  // Cautious free-tier numbers: put your project's real limits from AI Studio (Rate limits) in the Talk tab.
  geminiRpm: 10,
  geminiTpm: 250_000,
  geminiRpd: 20,
});

/** The Gemini limits from the brain settings. */
export const geminiLimits = (s: BrainSettings) => ({ rpm: s.geminiRpm, tpm: s.geminiTpm, rpd: s.geminiRpd });

/** The range and step of each number (the control room uses these too). */
export const BRAIN_LIMITS = {
  ownTalkGapSec: { min: 0, max: 600, step: 1 },
  replyGapSec: { min: 0, max: 600, step: 1 },
  userGapSec: { min: 0, max: 1800, step: 5 },
  chancePct: { min: 0, max: 100, step: 5 },
  memberInviteMin: { min: 0, max: 240, step: 1 },
  chatQuietMin: { min: 0, max: 120, step: 1 },
  geminiRpm: { min: 0, max: 100_000, step: 1 },
  geminiTpm: { min: 0, max: 100_000_000, step: 1000 },
  geminiRpd: { min: 0, max: 10_000_000, step: 1 },
} as const satisfies Partial<Record<keyof BrainSettings, { min: number; max: number; step: number }>>;

/** What a model id looks like: "gemini-2.5-flash", "gpt-5.4-mini", "models/x:latest". */
const MODEL_NAME = /^[A-Za-z0-9][\w.:\/-]{0,99}$/;

/** Suggestions for the model box (any other id the API knows works too). */
export const MODEL_SUGGESTIONS: Record<BrainProvider, readonly string[]> = {
  gemini: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro", "gemini-3-flash", "gemini-3.5-flash-lite"],
  openai: ["gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.4", "gpt-4.1-mini"],
};

/** Keeps the valid parts of `patch` (numbers clamped to their range) on top of `base`. */
export function mergeBrainSettings(base: BrainSettings, patch: unknown): BrainSettings {
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const out = { ...base };
  if (isWriter(p.ownTalk)) out.ownTalk = p.ownTalk;
  if (SPEECH_LENGTHS.includes(p.talkLength as SpeechLength)) out.talkLength = p.talkLength as SpeechLength;
  if (isWriter(p.chatReplies)) out.chatReplies = p.chatReplies;
  // Saved before the modes: on meant Gemini.
  else if (typeof p.chatReplies === "boolean") out.chatReplies = p.chatReplies ? "brain" : "off";
  if (BRAIN_PROVIDERS.includes(p.provider as BrainProvider)) out.provider = p.provider as BrainProvider;
  // A model name: kept if it looks like one; empty (or null) goes back to the one in .env.
  for (const key of ["geminiModel", "openaiModel"] as const) {
    const v = p[key];
    if (v === null || (typeof v === "string" && !v.trim())) delete out[key];
    else if (typeof v === "string" && MODEL_NAME.test(v.trim())) out[key] = v.trim();
  }
  for (const key of ["mentionsOnly", "welcomeNewcomers", "subscribeAfterWin"] as const) {
    if (typeof p[key] === "boolean") out[key] = p[key];
  }
  for (const key of Object.keys(BRAIN_LIMITS) as (keyof typeof BRAIN_LIMITS)[]) {
    const v = p[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const { min, max } = BRAIN_LIMITS[key];
    out[key] = Math.min(max, Math.max(min, v));
  }
  return out;
}
