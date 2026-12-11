import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { EMOTIONS, type Emotion } from "../../shared/types";
import type { SpeechAlignment } from "../../shared/lipsync";
import type { VoiceClip } from "../../shared/voice";

/** Every line ElevenLabs has voiced: <id>.mp3 plus <id>.json beside it. Git-ignored. */
export const VOICE_LIBRARY_DIR = resolve(process.cwd(), "data/voice-library");

const ID = /^[0-9a-f-]{36}$/;

/** What sits in <id>.json: the clip, its timing for the lip sync, and the key used to find repeats. */
export interface StoredClip extends VoiceClip {
  /** sha256 of model + voice + script: the same line is never paid for twice. */
  key: string;
  alignment: SpeechAlignment | null;
}

export const clipKey = (modelId: string, voiceId: string, script: string) =>
  createHash("sha256").update(`${modelId}\n${voiceId}\n${script}`).digest("hex");

const isEmotion = (v: unknown): v is Emotion => typeof v === "string" && (EMOTIONS as readonly string[]).includes(v);

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function parse(raw: unknown): StoredClip | null {
  const c = raw as Partial<StoredClip> | null;
  if (!c || typeof c !== "object" || typeof c.id !== "string" || !ID.test(c.id)) return null;
  if (typeof c.text !== "string" || typeof c.script !== "string" || typeof c.key !== "string") return null;
  return {
    id: c.id,
    text: c.text,
    script: c.script,
    emotion: isEmotion(c.emotion) ? c.emotion : "neutral",
    voiceId: String(c.voiceId ?? ""),
    modelId: String(c.modelId ?? ""),
    // 0 is a real value (imported clips cost no characters), so only fall back when it's missing.
    chars: num(c.chars) ?? c.script.length,
    credits: num(c.credits),
    durationMs: num(c.durationMs) ?? 0,
    size: num(c.size) ?? 0,
    createdAt: num(c.createdAt) ?? 0,
    replays: num(c.replays) ?? 0,
    key: c.key,
    alignment: c.alignment && Array.isArray(c.alignment.chars) ? c.alignment : null,
    lineId: typeof c.lineId === "string" ? c.lineId : undefined,
  };
}

/** The clip as the dashboard sees it (no timing data). */
export function summary(c: StoredClip): VoiceClip {
  const { key: _key, alignment: _alignment, ...clip } = c;
  return clip;
}

/**
 * The saved clips, kept in memory and on disk. Reads the folder again on `reload()`,
 * so clips made with `pnpm tts` while the server runs show up too.
 */
export class VoiceLibrary {
  private clips = new Map<string, StoredClip>();

  constructor(readonly dir = VOICE_LIBRARY_DIR) {
    this.reload();
  }

  reload() {
    const next = new Map<string, StoredClip>();
    if (existsSync(this.dir)) {
      for (const name of readdirSync(this.dir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const clip = parse(JSON.parse(readFileSync(join(this.dir, name), "utf8")));
          if (clip && existsSync(this.audioPath(clip.id))) next.set(clip.id, clip);
        } catch {
          // A half-written or hand-edited file: skip it.
        }
      }
    }
    this.clips = next;
  }

  /** Newest first. */
  list(): StoredClip[] {
    return [...this.clips.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id: string): StoredClip | undefined {
    return ID.test(id) ? this.clips.get(id) : undefined;
  }

  findByKey(key: string): StoredClip | undefined {
    for (const c of this.clips.values()) if (c.key === key) return c;
    return undefined;
  }

  audioPath(id: string) {
    if (!ID.test(id)) throw new Error(`Bad clip id: ${id}`);
    return join(this.dir, `${id}.mp3`);
  }

  /** `key` defaults to model + voice + script; imported files pass a hash of their bytes. */
  save(input: Omit<StoredClip, "id" | "createdAt" | "replays" | "size" | "key"> & { audio: Buffer; key?: string }): StoredClip {
    mkdirSync(this.dir, { recursive: true });
    const { audio, key, ...rest } = input;
    const clip: StoredClip = {
      ...rest,
      id: randomUUID(),
      key: key ?? clipKey(rest.modelId, rest.voiceId, rest.script),
      size: audio.length,
      createdAt: Date.now(),
      replays: 0,
    };
    // Audio first, then the JSON: a clip only counts once both are complete.
    writeAtomic(this.audioPath(clip.id), audio);
    writeAtomic(join(this.dir, `${clip.id}.json`), JSON.stringify(clip, null, 2));
    this.clips.set(clip.id, clip);
    return clip;
  }

  /** Marks a clip as the voice of a dialogue-library line. */
  setLine(id: string, lineId: string) {
    const clip = this.clips.get(id);
    if (!clip || clip.lineId === lineId) return;
    clip.lineId = lineId;
    writeAtomic(join(this.dir, `${id}.json`), JSON.stringify(clip, null, 2));
  }

  countReplay(id: string) {
    const clip = this.clips.get(id);
    if (!clip) return;
    clip.replays++;
    try {
      writeAtomic(join(this.dir, `${id}.json`), JSON.stringify(clip, null, 2));
    } catch {
      // The count is a nicety; playing matters more.
    }
  }

  remove(id: string): boolean {
    const clip = this.get(id);
    if (!clip) return false;
    rmSync(join(this.dir, `${id}.json`), { force: true });
    rmSync(this.audioPath(id), { force: true });
    this.clips.delete(id);
    return true;
  }
}

function writeAtomic(path: string, data: string | Buffer) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
