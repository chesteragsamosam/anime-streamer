import type { SpeechAlignment } from "../../shared/lipsync";
import { mp3DurationMs } from "./mp3";
import { SpendBlocked, spendGuard } from "../spend-guard";

const API = "https://api.elevenlabs.io/v1";

export interface SynthesisRequest {
  /** Text with any [audio tags], sent as is. */
  script: string;
  voiceId: string;
  modelId: string;
}

export interface Synthesis {
  audio: Buffer;
  /** When each character is spoken, in ms (tag characters may still be in it). */
  alignment: SpeechAlignment | null;
  durationMs: number;
  /** Credits charged, from the response headers; null if ElevenLabs didn't say. */
  credits: number | null;
}

/** The account's credits this billing period (GET /v1/user/subscription). */
export interface AccountCredits {
  tier: string;
  used: number;
  limit: number;
  /** When the count goes back to 0 (ms since epoch). */
  resetsAt: number | null;
}

/** The JSON body of POST /v1/text-to-speech/{voice_id}/with-timestamps. */
interface TimestampsResponse {
  audio_base64?: string;
  alignment?: {
    characters: string[];
    character_start_times_seconds: number[];
    character_end_times_seconds: number[];
  } | null;
}

export class ElevenLabsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * Talks to ElevenLabs' text-to-speech. Uses the with-timestamps endpoint so every line
 * comes back with per-character timing for the lip sync.
 */
export class ElevenLabsClient {
  constructor(
    private readonly apiKey: string,
    /** Real calls go through the spend guard (spend-guard.ts); tests pass a fake. */
    private readonly fetchImpl: typeof fetch = spendGuard.fetch("elevenlabs"),
  ) {}

  async synthesize(req: SynthesisRequest, signal?: AbortSignal): Promise<Synthesis> {
    const url = `${API}/text-to-speech/${encodeURIComponent(req.voiceId)}/with-timestamps?output_format=mp3_44100_128`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "xi-api-key": this.apiKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ text: req.script, model_id: req.modelId }),
        // A minute, plus time for long scripts: a two-minute story takes a while to voice.
        signal: signal ?? AbortSignal.timeout(60_000 + req.script.length * 60),
      });
    } catch (err) {
      if (err instanceof SpendBlocked) throw err; // the voice code tells "switched off" from "failed"
      throw new ElevenLabsError(`Couldn't reach ElevenLabs: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new ElevenLabsError(await describeError(res), res.status);

    const body = (await res.json()) as TimestampsResponse;
    if (!body.audio_base64) throw new ElevenLabsError("ElevenLabs answered without audio");
    const audio = Buffer.from(body.audio_base64, "base64");
    const alignment = toAlignment(body.alignment);
    // The last character's end is the length of the speech; without timing, measure the MP3.
    const durationMs = alignment?.endsMs.at(-1) ?? mp3DurationMs(audio);
    return { audio, alignment, durationMs: Math.round(durationMs), credits: creditsCharged(res.headers) };
  }

  /** The credit balance. Needs the key's User → Read permission (user_read). Free. */
  async account(signal?: AbortSignal): Promise<AccountCredits> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${API}/user/subscription`, {
        headers: { "xi-api-key": this.apiKey, Accept: "application/json" },
        signal: signal ?? AbortSignal.timeout(15_000),
      });
    } catch (err) {
      if (err instanceof SpendBlocked) throw err; // the voice code tells "switched off" from "failed"
      throw new ElevenLabsError(`Couldn't reach ElevenLabs: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!res.ok) throw new ElevenLabsError(await describeError(res), res.status);
    const b = (await res.json()) as {
      tier?: string;
      character_count?: number;
      character_limit?: number;
      next_character_count_reset_unix?: number | null;
    };
    return {
      tier: b.tier ?? "",
      used: b.character_count ?? 0,
      limit: b.character_limit ?? 0,
      resetsAt: typeof b.next_character_count_reset_unix === "number" ? b.next_character_count_reset_unix * 1000 : null,
    };
  }
}

/** ElevenLabs reports what a request cost in a header (named differently across its docs). */
export function creditsCharged(headers: Headers): number | null {
  for (const name of ["character-cost", "x-character-count"]) {
    const v = headers.get(name);
    if (v !== null && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

/** A 401 that only means the key may not read the account (not that it's wrong). */
export const isMissingPermission = (err: unknown) =>
  err instanceof ElevenLabsError && err.status === 401 && /user_read|missing.?permission/i.test(err.message);

function toAlignment(a: TimestampsResponse["alignment"]): SpeechAlignment | null {
  if (!a?.characters?.length) return null;
  const n = Math.min(a.characters.length, a.character_start_times_seconds.length, a.character_end_times_seconds.length);
  return {
    chars: a.characters.slice(0, n),
    startsMs: a.character_start_times_seconds.slice(0, n).map((s) => s * 1000),
    endsMs: a.character_end_times_seconds.slice(0, n).map((s) => s * 1000),
  };
}

/** ElevenLabs errors come as { detail: { status, message } } or { detail: [{ msg }] }. */
async function describeError(res: Response): Promise<string> {
  let detail = "";
  try {
    const body = (await res.json()) as { detail?: unknown };
    const d = body.detail;
    if (typeof d === "string") detail = d;
    else if (Array.isArray(d)) detail = d.map((x) => (x as { msg?: string }).msg ?? "").filter(Boolean).join("; ");
    else if (d && typeof d === "object") detail = String((d as { message?: string }).message ?? (d as { status?: string }).status ?? "");
  } catch {
    // Not JSON: the status says enough.
  }
  const hint: Record<number, string> = {
    401: "the API key was refused",
    402: "the ElevenLabs plan is out of credits",
    404: "the voice id wasn't found",
    422: "ElevenLabs didn't accept the request",
    429: "too many requests or out of quota",
  };
  return `ElevenLabs ${res.status}: ${detail || hint[res.status] || res.statusText}`;
}
