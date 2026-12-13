/**
 * One-click pre-stream rehearsal check: builds a read-only readiness summary from
 * existing status indicators, cached voice clips, and spend guard without going live
 * or making paid API calls.
 */

import type { StreamState } from "./types";
import { IMPORTED_MODEL, type VoiceClip } from "./voice";

export type CheckStatus = "pass" | "warn" | "fail" | "off";

export interface RehearsalItem {
  id: string;
  label: string;
  required: boolean;
  status: CheckStatus;
  summary: string;
  detail?: string;
}

export interface RehearsalReport {
  verdict: "ready" | "attention" | "blocked";
  summary: string;
  checkedAt: number;
  items: RehearsalItem[];
  cachedClip?: { id: string; text: string };
}

const STALE_NICKNAME = /\b(darlings?|trixlings?)\b/i;

/** Cached clips that match the current voice (or are imported) and do not carry retired nicknames. */
function usableClips(clips: readonly VoiceClip[], voiceId: string): VoiceClip[] {
  return clips.filter((c) => {
    if (STALE_NICKNAME.test(c.script) || STALE_NICKNAME.test(c.text)) return false;
    return !voiceId || c.voiceId === voiceId || c.modelId === IMPORTED_MODEL;
  });
}

/** Pick one clean cached audio clip for a free local voice test (no ElevenLabs spend). */
export function pickRehearsalClip(clips: readonly VoiceClip[], voiceId: string): { id: string; text: string } | undefined {
  const usable = usableClips(clips, voiceId);
  const preferred = usable.find((c) => c.lineId?.startsWith("intro_") || c.lineId?.startsWith("funny_")) ?? usable[0];
  return preferred ? { id: preferred.id, text: preferred.text } : undefined;
}

/** Build a read-only rehearsal readiness report from current stream state and voice library. */
export function buildRehearsalReport(state: StreamState, clips: readonly VoiceClip[], now = Date.now()): RehearsalReport {
  const { services } = state;
  const cachedClip = pickRehearsalClip(clips, state.voice.voiceId);
  const usableCount = usableClips(clips, state.voice.voiceId).length;

  const items: RehearsalItem[] = [];

  // 1. Patricia engine (core)
  {
    const s = services.engine;
    const status: CheckStatus =
      s.state === "ok" || s.state === "ready" ? "pass" : s.state === "connecting" ? "warn" : "fail";
    const summary =
      status === "pass"
        ? "Patricia engine configured"
        : status === "warn"
          ? "Patricia engine starting"
          : "Patricia engine missing or failed";
    items.push({ id: "engine", label: "Patricia engine", required: true, status, summary, detail: s.detail });
  }

  // 2. Lichess bot (core)
  {
    const s = services.lichess;
    const status: CheckStatus = s.state === "ok" ? "pass" : s.state === "connecting" || s.state === "ready" ? "warn" : "fail";
    const summary =
      status === "pass"
        ? `Connected${state.bot.account ? ` as @${state.bot.account}` : ""}`
        : status === "warn"
          ? "Lichess not connected yet"
          : "Lichess unavailable";
    const detail =
      status === "pass"
        ? `Challenges: ${state.bot.mode}${s.detail ? ` · ${s.detail}` : ""}`
        : s.detail;
    items.push({ id: "lichess", label: "Lichess bot", required: true, status, summary, detail });
  }

  // 3. YouTube chat (core)
  {
    const s = services.youtube;
    const quotaFull = state.youtube.quotaDaily > 0 && state.youtube.quotaUsed >= state.youtube.quotaDaily;
    let status: CheckStatus;
    let summary: string;
    let detail: string | undefined = s.detail;

    if (s.state === "error" || s.state === "off") {
      status = "fail";
      summary = s.state === "off" ? "YouTube not configured" : "YouTube error";
    } else if (quotaFull) {
      status = "warn";
      summary = "Daily YouTube API quota reached";
      detail = `${state.youtube.quotaUsed.toLocaleString("en-US")} / ${state.youtube.quotaDaily.toLocaleString("en-US")} units`;
    } else if (s.state === "ok") {
      status = "pass";
      summary = "Live chat connected";
      detail = state.youtube.broadcast?.title ?? s.detail;
    } else if (s.state === "ready" && state.youtube.channel) {
      status = "pass";
      summary = `Signed in as ${state.youtube.channel.title} · waiting for broadcast (not live)`;
    } else {
      status = "warn";
      summary = s.state === "connecting" ? "Connecting to YouTube" : "Configured, not signed in yet";
    }
    items.push({ id: "youtube", label: "YouTube chat", required: true, status, summary, detail });
  }

  // 4. Overlay / OBS (core)
  {
    const count = state.overlays ?? 0;
    const status: CheckStatus = count > 0 ? "pass" : "warn";
    const summary =
      count > 0
        ? `${count} live overlay${count === 1 ? "" : "s"} connected`
        : "No live overlay connected — open OBS or /overlay";
    items.push({ id: "overlay", label: "OBS / overlay", required: true, status, summary });
  }

  // 5. Voice & cached audio (core)
  {
    const s = services.elevenlabs;
    let status: CheckStatus;
    let summary: string;
    if (s.state === "error") {
      status = "fail";
      summary = "ElevenLabs error";
    } else if (usableCount > 0 && (s.state === "ok" || s.state === "ready")) {
      status = "pass";
      summary = `${usableCount} cached clips ready · ElevenLabs ${s.state}`;
    } else if (usableCount > 0) {
      status = "warn";
      summary = `${usableCount} cached clips ready · ElevenLabs off (cached playback only)`;
    } else if (s.state === "off") {
      status = "fail";
      summary = "No cached audio and ElevenLabs is off";
    } else {
      status = "warn";
      summary = "ElevenLabs ready, but 0 cached clips saved";
    }
    items.push({ id: "voice", label: "Voice & cached audio", required: true, status, summary, detail: s.detail });
  }

  // 6. Paid-call guard (core)
  {
    let status: CheckStatus;
    let summary: string;
    let detail: string | undefined;
    if (state.spendLock) {
      status = "pass";
      summary = "Spend lock active — safe to rehearse";
      detail = state.spendLock;
    } else if (state.noSpend) {
      status = "pass";
      summary = "No paid calls is ON — safe to rehearse (turn off before going live)";
    } else {
      status = "warn";
      summary = "Paid calls are ON — turn on No paid calls to rehearse free";
    }
    items.push({ id: "spend", label: "Paid-call guard", required: true, status, summary, detail });
  }

  // 7. Stockfish explainer (optional)
  {
    const s = services.stockfish;
    const status: CheckStatus =
      s.state === "error" ? "fail" : s.state === "off" ? "off" : s.state === "connecting" ? "warn" : "pass";
    const summary =
      status === "off"
        ? "Optional · disabled"
        : status === "fail"
          ? "Stockfish error"
          : status === "warn"
            ? "Stockfish starting"
            : "Stockfish explainer ready";
    items.push({ id: "stockfish", label: "Stockfish explainer", required: false, status, summary, detail: s.detail });
  }

  // 8. AI brain (optional)
  {
    const s = services.gemini;
    const usage = state.brain.geminiUsage;
    const capped =
      usage && usage.limits.rpd > 0 && usage.requestsToday >= usage.limits.rpd;
    let status: CheckStatus;
    let summary: string;
    let detail: string | undefined = s.detail;
    if (s.state === "error") {
      status = "fail";
      summary = "AI brain error";
    } else if (s.state === "off") {
      status = "off";
      summary = "Optional · scripted fallback";
    } else if (capped) {
      status = "warn";
      summary = `Daily Gemini cap reached (${usage.requestsToday}/${usage.limits.rpd}) — falls back to scripted`;
    } else {
      status = "pass";
      summary = `${state.brain.provider ?? "Brain"} · ${state.brain.model}`;
    }
    items.push({ id: "brain", label: "AI brain", required: false, status, summary, detail });
  }

  // 9. Twitch (optional, on hold)
  {
    const s = services.twitch;
    const status: CheckStatus =
      s.state === "error" ? "fail" : s.state === "off" ? "off" : s.state === "ok" ? "pass" : "warn";
    const summary =
      status === "off"
        ? "Optional · on hold"
        : status === "fail"
          ? "Twitch error"
          : status === "pass"
            ? `Connected${state.twitch.login ? ` as ${state.twitch.login}` : ""}`
            : "Twitch configured, not connected";
    items.push({ id: "twitch", label: "Twitch", required: false, status, summary, detail: s.detail });
  }

  const fails = items.filter((i) => i.status === "fail").length;
  const warns = items.filter((i) => i.status === "warn").length;
  const verdict: RehearsalReport["verdict"] = fails > 0 ? "blocked" : warns > 0 ? "attention" : "ready";
  const summary =
    fails > 0
      ? `${fails} check${fails === 1 ? "" : "s"} failed${warns > 0 ? `, ${warns} warning${warns === 1 ? "" : "s"}` : ""}.`
      : warns > 0
        ? `No failures; ${warns} check${warns === 1 ? "" : "s"} need attention.`
        : "All core checks passed; safe to rehearse.";

  return { verdict, summary, checkedAt: now, items, cachedClip };
}
