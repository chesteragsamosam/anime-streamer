import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  ANNOUNCEMENT_MAX,
  BANTER_MODES,
  GOAL_LABEL_MAX,
  GOAL_TARGET_MAX,
  MOVE_COMMENT_MODES,
  MUSING_MODES,
  SPEECH_OUTPUTS,
  type Announcement,
  type BanterMode,
  type ExplainSettings,
  type FollowerGoal,
  type BrainSettings,
  type GameTalk,
  type MoveCommentMode,
  type MusingMode,
  type SpeechOutput,
  type SpeechOutputs,
} from "../shared/types";
import { defaultGameTalk, mergeGameTalk } from "../shared/game-talk";
import { defaultBrainSettings, mergeBrainSettings } from "../shared/brain";

/** Where the dashboard's stream settings (speech output, announcement, move comments) live. Git-ignored. */
export const STREAM_SETTINGS_PATH = resolve(process.cwd(), "data/stream-settings.json");

export interface StreamSettings {
  speechOutput: SpeechOutputs;
  announcement: Announcement;
  moveComments: MoveCommentMode;
  musings: MusingMode;
  gameTalk: GameTalk;
  brain: BrainSettings;
  /** The follower goal in the overlay's info bar. */
  goal: FollowerGoal;
  /** "No paid calls": Gemini and ElevenLabs stay off (for testing without spending). See spend-guard.ts. */
  noSpend: boolean;
  /** The Stockfish explainer (server/explain). */
  explain: ExplainSettings;
}

export const defaultStreamSettings = (): StreamSettings => ({
  speechOutput: { talk: "voice", chat: "voice" },
  goal: defaultGoal(),
  announcement: { text: "", on: false },
  moveComments: "every",
  musings: "sometimes",
  gameTalk: defaultGameTalk(),
  brain: defaultBrainSettings(),
  noSpend: false,
  explain: defaultExplain(),
});

/** Explanations, the Stockfish !eval, the review and some board banter on; Gemini rewording off until you switch it on. */
export const defaultExplain = (): ExplainSettings => ({
  reactions: true,
  evalCommand: true,
  rephrase: false,
  review: true,
  banter: "sometimes",
  banterPawns: true,
  banterBishops: true,
  banterRooks: true,
});

/** The explainer's switches with the valid parts of `patch`. */
export function mergeExplain(base: ExplainSettings, patch: unknown): ExplainSettings {
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const pick = (k: Exclude<keyof ExplainSettings, "banter">) => (typeof p[k] === "boolean" ? (p[k] as boolean) : base[k]);
  return {
    reactions: pick("reactions"),
    evalCommand: pick("evalCommand"),
    rephrase: pick("rephrase"),
    review: pick("review"),
    banter: (BANTER_MODES as readonly unknown[]).includes(p.banter) ? (p.banter as BanterMode) : base.banter,
    banterPawns: pick("banterPawns"),
    banterBishops: pick("banterBishops"),
    banterRooks: pick("banterRooks"),
  };
}

export const isMoveCommentMode = (v: unknown): v is MoveCommentMode => (MOVE_COMMENT_MODES as readonly unknown[]).includes(v);
export const isMusingMode = (v: unknown): v is MusingMode => (MUSING_MODES as readonly unknown[]).includes(v);

const isOutput = (v: unknown): v is SpeechOutput => (SPEECH_OUTPUTS as readonly unknown[]).includes(v);

/** One line, trimmed and cut to fit the bar. */
export const cleanAnnouncement = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, ANNOUNCEMENT_MAX);

/** Keeps the valid parts of `patch` on top of `base`; anything malformed is ignored. */
export function mergeSpeechOutput(base: SpeechOutputs, patch: unknown): SpeechOutputs {
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  return { talk: isOutput(p.talk) ? p.talk : base.talk, chat: isOutput(p.chat) ? p.chat : base.chat };
}

export function mergeAnnouncement(base: Announcement, patch: unknown): Announcement {
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  return {
    text: typeof p.text === "string" ? cleanAnnouncement(p.text) : base.text,
    on: typeof p.on === "boolean" ? p.on : base.on,
  };
}

export const DEFAULT_GOAL_LABEL = "Follower goal";

export function defaultGoal(): FollowerGoal {
  return { on: false, target: 100, label: DEFAULT_GOAL_LABEL };
}

/** The goal with the valid parts of `patch`: a whole number from 1 up, a short one-line label. */
export function mergeGoal(base: FollowerGoal, patch: unknown): FollowerGoal {
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const target = typeof p.target === "number" && Number.isFinite(p.target) ? Math.min(GOAL_TARGET_MAX, Math.max(1, Math.round(p.target))) : base.target;
  const label = typeof p.label === "string" ? p.label.replace(/\s+/g, " ").trim().slice(0, GOAL_LABEL_MAX) || DEFAULT_GOAL_LABEL : base.label;
  return { on: typeof p.on === "boolean" ? p.on : base.on, target, label };
}

export function loadStreamSettings(path = STREAM_SETTINGS_PATH): StreamSettings {
  const d = defaultStreamSettings();
  if (!existsSync(path)) return d;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<StreamSettings>;
    return {
      speechOutput: mergeSpeechOutput(d.speechOutput, raw.speechOutput),
      announcement: mergeAnnouncement(d.announcement, raw.announcement),
      moveComments: isMoveCommentMode(raw.moveComments) ? raw.moveComments : d.moveComments,
      musings: isMusingMode(raw.musings) ? raw.musings : d.musings,
      gameTalk: mergeGameTalk(d.gameTalk, raw.gameTalk),
      brain: mergeBrainSettings(d.brain, raw.brain),
      goal: mergeGoal(d.goal, raw.goal),
      noSpend: typeof raw.noSpend === "boolean" ? raw.noSpend : d.noSpend,
      explain: mergeExplain(d.explain, raw.explain),
    };
  } catch {
    return d;
  }
}

export function saveStreamSettings(settings: StreamSettings, path = STREAM_SETTINGS_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(tmp, path);
}
