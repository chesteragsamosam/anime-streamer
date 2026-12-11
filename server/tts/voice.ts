import { createHash } from "node:crypto";
import { existsSync, mkdirSync, watch, type FSWatcher } from "node:fs";
import type { Emotion, ServiceStatus, Speech } from "../../shared/types";
import { clipUrl, IMPORTED_MODEL, MAX_SPENDS, stripTags, supportsAudioTags, voiceScript, type VoiceAccount, type VoiceClip, type VoiceSpend, type VoiceUsage } from "../../shared/voice";
import type { SpeechAlignment } from "../../shared/lipsync";
import { ElevenLabsClient, isMissingPermission } from "./elevenlabs";
import { clipKey, summary, VoiceLibrary, type StoredClip } from "./library";
import { mp3DurationMs } from "./mp3";
import { SpendBlocked } from "../spend-guard";

export const IMPORTED = IMPORTED_MODEL;

/** What a line needs to play with sound. */
export interface PreparedAudio {
  clipId: string;
  audioUrl: string;
  alignment?: SpeechAlignment;
  durationMs: number;
}

export interface VoiceDeps {
  /** `account` is optional so a client that only speaks (e.g. in tests) still works. */
  client: (Pick<ElevenLabsClient, "synthesize"> & Partial<Pick<ElevenLabsClient, "account">>) | null;
  library: VoiceLibrary;
  voiceId: string | undefined;
  modelId: string;
  /** Characters allowed per server run; 0 = no limit. */
  budget: number;
  onUsage: (usage: VoiceUsage) => void;
  onStatus: (status: ServiceStatus) => void;
  onLibrary: (clips: VoiceClip[]) => void;
  log: (level: "info" | "warn" | "error", message: string) => void;
}

export class Voice {
  private charsUsed = 0;
  private creditsUsed = 0;
  private spends: VoiceSpend[] = [];
  private account: VoiceAccount | null = null;
  private checking: Promise<void> | null = null;
  private busy = 0;
  private watcher: FSWatcher | null = null;
  private reloadTimer: NodeJS.Timeout | null = null;
  private warnedNoTags = false;
  /** The last "paid calls are off" reason logged, so a line without a saved clip doesn't log it again. */
  private offSaid: string | null = null;

  constructor(private readonly deps: VoiceDeps) {}

  get ready() {
    return Boolean(this.deps.client && this.deps.voiceId);
  }

  usage(): VoiceUsage {
    return {
      modelId: this.deps.modelId,
      voiceId: this.deps.voiceId ?? "",
      tags: supportsAudioTags(this.deps.modelId),
      charsUsed: this.charsUsed,
      creditsUsed: this.creditsUsed,
      spends: this.spends,
      budget: this.deps.budget,
      account: this.account,
      generating: this.busy > 0,
    };
  }

  clips(): VoiceClip[] {
    return this.deps.library.list().map(summary);
  }

  findClip(id: string): VoiceClip | undefined {
    const clip = this.deps.library.get(id);
    return clip ? summary(clip) : undefined;
  }

  audioPath(id: string) {
    return this.deps.library.audioPath(id);
  }

  /** Watch the library folder so clips made with `pnpm tts` appear in the dashboard. */
  start() {
    this.deps.onUsage(this.usage());
    void this.refreshAccount();
    const dir = this.deps.library.dir;
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      this.watcher = watch(dir, () => {
        if (this.reloadTimer) clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => {
          this.deps.library.reload();
          this.deps.onLibrary(this.clips());
        }, 400);
      });
    } catch (err) {
      this.deps.log("warn", `Not watching ${dir}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Asks ElevenLabs for the credit balance (free). Never throws; the result lands in usage().account. */
  refreshAccount(): Promise<void> {
    const client = this.deps.client;
    if (!client?.account) return Promise.resolve();
    this.checking ??= client
      .account()
      .then(
        (a) => {
          this.account = { ok: true, ...a, checkedAt: Date.now() };
        },
        (err: unknown) => {
          const needsPermission = isMissingPermission(err);
          const error = needsPermission
            ? "This API key isn't allowed to read the account (User → Read permission is off)"
            : err instanceof Error
              ? err.message
              : String(err);
          this.account = { ok: false, error, needsPermission, checkedAt: Date.now() };
        },
      )
      .finally(() => {
        this.checking = null;
        this.deps.onUsage(this.usage());
      });
    return this.checking;
  }

  stop() {
    this.watcher?.close();
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
  }

  /**
   * Voices a line and saves it to the library. The same text, voice and model come
   * from the library for free. Throws with a readable message when it can't.
   */
  async generate(text: string, emotion: Emotion, meta: { lineId?: string } = {}): Promise<{ clip: StoredClip; reused: boolean }> {
    const { client, voiceId, modelId, budget, library } = this.deps;
    if (!client || !voiceId) throw new Error("ElevenLabs isn't set up: add ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID to .env");

    const script = voiceScript(text, emotion, modelId);
    if (!stripTags(script)) throw new Error("Nothing to say: the line only has tags");
    if (!supportsAudioTags(modelId) && /\[[^\]]+\]/.test(text) && !this.warnedNoTags) {
      this.warnedNoTags = true;
      this.deps.log("warn", `${modelId} doesn't understand [audio tags], so they were removed. Set ELEVENLABS_MODEL_ID=eleven_v4 for emotions.`);
    }

    const existing = library.findByKey(clipKey(modelId, voiceId, script));
    if (existing) {
      if (meta.lineId && !existing.lineId) {
        library.setLine(existing.id, meta.lineId);
        this.deps.onLibrary(this.clips());
      }
      return { clip: existing, reused: true };
    }

    if (budget > 0 && this.charsUsed + script.length > budget) {
      throw new Error(`Session character budget reached (${this.charsUsed}/${budget}). Raise ELEVENLABS_SESSION_CHAR_BUDGET or replay saved clips.`);
    }

    this.busy++;
    this.deps.onUsage(this.usage());
    try {
      const result = await client.synthesize({ script, voiceId, modelId });
      this.charsUsed += script.length;
      this.creditsUsed += result.credits ?? 0;
      const said = stripTags(script);
      this.spends = [
        ...this.spends,
        {
          at: Date.now(),
          credits: result.credits ?? script.length,
          ...(result.credits === null ? { estimated: true } : {}),
          text: said.length > 120 ? `${said.slice(0, 117)}…` : said,
        },
      ].slice(-MAX_SPENDS);
      let clip: StoredClip;
      try {
        clip = library.save({
          text: stripTags(script),
          script,
          emotion,
          voiceId,
          modelId,
          chars: script.length,
          credits: result.credits ?? undefined,
          durationMs: result.durationMs,
          // Tags stay in: their times say when she laughs and when her face should change.
          alignment: result.alignment,
          audio: result.audio,
          lineId: meta.lineId,
        });
      } catch (err) {
        throw new Error(`Voiced the line but couldn't save it to ${library.dir}: ${err instanceof Error ? err.message : String(err)}`);
      }
      this.deps.onStatus({ state: "ok", detail: `${modelId} · ${this.charsUsed} characters this session` });
      this.deps.onLibrary(this.clips());
      return { clip, reused: false };
    } catch (err) {
      if (err instanceof SpendBlocked) throw err; // switched off, not broken: the status stays as it was
      const message = err instanceof Error ? err.message : String(err);
      this.deps.onStatus({ state: "error", detail: message });
      throw new Error(message);
    } finally {
      this.busy--;
      this.deps.onUsage(this.usage());
      // Spent credits (or found out there are none left): show the new balance.
      void this.refreshAccount();
    }
  }

  /**
   * Sound for a line about to play: its saved clip, or a new one. Never throws:
   * returns null when there's no voice, and the line plays as subtitle + estimated lip sync.
   */
  async prepare(speech: Speech): Promise<PreparedAudio | null> {
    if (speech.clipId) {
      const clip = this.deps.library.get(speech.clipId);
      if (!clip) {
        this.deps.log("warn", "That saved clip is gone; playing the line without sound");
        return null;
      }
      this.deps.library.countReplay(clip.id);
      this.deps.onLibrary(this.clips());
      return toPrepared(clip);
    }
    if (!this.ready) return null;
    try {
      const { clip, reused } = await this.generate(speech.script ?? speech.text, speech.emotion, { lineId: speech.lineId });
      if (reused) {
        this.deps.library.countReplay(clip.id);
        this.deps.onLibrary(this.clips());
      }
      this.offSaid = null;
      return toPrepared(clip);
    } catch (err) {
      // Paid calls are off (spend-guard.ts): subtitles only, said once rather than for every line.
      if (err instanceof SpendBlocked) {
        if (this.offSaid !== err.message) this.deps.log("warn", `${err.message}: lines without a saved clip play as subtitles only`);
        this.offSaid = err.message;
        return null;
      }
      this.deps.log("error", err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  /**
   * Adds an MP3 made elsewhere (the ElevenLabs website, an older recording) to the library.
   * `script` is the line it says, tags allowed. Costs nothing; the lip sync is estimated.
   */
  import(audio: Buffer, script: string, emotion: Emotion): { clip: StoredClip; reused: boolean } {
    const clean = script.replace(/\s+/g, " ").trim();
    const text = stripTags(clean);
    if (!text) throw new Error("Give the words the clip says (tags alone aren't enough)");
    const key = `file:${createHash("sha256").update(audio).digest("hex")}`;
    const existing = this.deps.library.findByKey(key);
    if (existing) return { clip: existing, reused: true };
    const durationMs = mp3DurationMs(audio);
    if (!durationMs) throw new Error("That doesn't look like an MP3 file");
    const clip = this.deps.library.save({ text, script: clean, emotion, voiceId: "", modelId: IMPORTED, chars: 0, durationMs, alignment: null, audio, key });
    this.deps.onLibrary(this.clips());
    return { clip, reused: false };
  }

  remove(id: string) {
    if (this.deps.library.remove(id)) this.deps.onLibrary(this.clips());
  }
}

function toPrepared(clip: StoredClip): PreparedAudio {
  return { clipId: clip.id, audioUrl: clipUrl(clip.id), alignment: clip.alignment ?? undefined, durationMs: clip.durationMs };
}
