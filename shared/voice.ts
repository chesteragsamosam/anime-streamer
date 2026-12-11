/**
 * Trixie's voice: ElevenLabs audio tags and the saved clip library.
 *
 * Emotion per word comes from ElevenLabs audio tags: a short direction in square
 * brackets placed right where the delivery should change, e.g.
 *   "[excited] All hail Trixie! [whispers] he didn't even see it [laughs]"
 * Only Eleven v4, v4 Turbo and v3 understand tags; other models would read them out,
 * so they are stripped before sending to those.
 */

import type { Emotion } from "./types";
import { charWeight, spreadAlignment, type SpeechAlignment } from "./lipsync";

/** Models that act on [audio tags] instead of reading them aloud. */
export function supportsAudioTags(modelId: string): boolean {
  return /^eleven_v[34]/.test(modelId);
}

/** The tag a line starts with when it doesn't open with one of its own. Neutral adds none. */
export const EMOTION_TAG: Record<Emotion, string | null> = {
  neutral: null,
  happy: "[cheerfully]",
  smug: "[mischievously]",
  thinking: "[thoughtful]",
  shocked: "[surprised]",
  sad: "[sad]",
  angry: "[annoyed]",
  scared: "[nervous]",
};

/**
 * Which of her 8 faces each emotion word shows. Covers ElevenLabs' tags and every emotion
 * in docs/trixie_dialogue_and_behavior_spec.md, so a line or tag can always pick a picture.
 * Words left out ([whispers], [pause], [fast]…) only change her voice; the face stays as it is.
 */
const FACE_WORDS: Record<Emotion, string[]> = {
  // Soft smile: composed, explaining, telling a story.
  neutral: [
    "neutral", "calm", "instructive", "storytelling", "sleepy", "tired", "exhausted", "weak", "yawning",
    "conversational", "gentle", "softly", "respectful", "reflective", "analytical",
  ],
  // Blushing smile: cheerful, warm, having fun.
  happy: [
    "happy", "cheerful", "cheerfully", "excited", "energetic", "amused", "playful", "playfully",
    "friendly", "warm", "encouraging", "innocent",
    "cute", "adorable", "sweet", "delighted", "lighthearted", "shy", "bashful", "relieved",
    "admiring", "daydreaming", "inviting", "triumphant",
    "laughs", "laughing", "chuckles", "giggles",
  ],
  // Half-lidded smirk: cocky, teasing, knowing.
  smug: [
    "smug", "confident", "proud", "teasing", "sarcastic", "mischievously", "challenging",
    "mysterious", "suspicious", "sweetly threatening",
    "evil", "sinister", "villainous", "villain", "menacing", "dark", "theatrical",
    "mocking", "dry", "ironic", "fake", "disbelieving", "satisfied",
    // A mock sigh ("How thoughtful of it."), not a sad one.
    "dramatic sigh",
  ],
  // Focused, slightly frowning: working something out or being serious.
  thinking: ["thinking", "thoughtful", "curious", "confused", "serious", "determined", "warning", "whispering"],
  // Wide eyes, mouth open.
  shocked: ["shocked", "surprised", "astonished", "dramatic", "gasp", "gasps", "impressed"],
  // Down-turned mouth: let down, gentle, pouting.
  sad: ["sad", "disappointed", "sympathetic", "whining", "crying", "sobbing", "sighs", "sigh"],
  // Pout with an anger mark.
  angry: ["angry", "annoyed", "frustrated", "shouts"],
  // Blushing grimace: nervous, flustered, in a hurry.
  scared: ["scared", "nervous", "worried", "anxious", "panicked", "rushed", "embarrassed", "awkward", "uncomfortable", "forced", "panic"],
};

const TAG_EMOTION: Record<string, Emotion> = Object.fromEntries(
  (Object.entries(FACE_WORDS) as [Emotion, string[]][]).flatMap(([face, words]) => words.map((w) => [w, face])),
);

/** Laugh sounds ("giggle", "chuckles", "laughter"): her happy face, unless a mood word says otherwise. */
const LAUGH_WORD = /^(laugh|giggl|chuckl|snicker|cackl|teehee)/;
/** Words that only say how big the moment is. A laugh beats them: "surprised laugh" → happy. */
const LOOSE_WORDS = new Set(["surprised", "dramatic", "astonished", "shocked", "gasp", "gasps", "whispering"]);

/**
 * The face for a tag. A known tag maps directly ("amused" → happy). A longer one is read
 * word by word: the first mood word wins ("dramatic evil laugh" → smug, "nervous laugh
 * turning into panic" → scared), then a laugh ("tiny giggle" → happy), then a loose word
 * ("surprised" → shocked). Null for tags that only shape the voice ("whispers", "pause").
 */
export function faceFor(tag: string): Emotion | null {
  const t = tag.trim().toLowerCase();
  if (TAG_EMOTION[t]) return TAG_EMOTION[t];
  // A pause is timing, not a feeling: "[dramatic pause]" keeps whatever face she has.
  if (/\bpause\b/.test(t)) return null;
  let laugh = false;
  let loose: Emotion | null = null;
  for (const word of t.split(/[^a-z']+/)) {
    const face = TAG_EMOTION[word];
    if (face && !LOOSE_WORDS.has(word)) return face;
    if (LAUGH_WORD.test(word)) laugh = true;
    else if (face) loose ??= face;
  }
  return laugh ? "happy" : loose;
}

/** "[excited] All hail Trixie!" → happy. Null when the line has no tag that names a feeling. */
export function emotionFromTags(script: string): Emotion | null {
  for (const m of script.matchAll(/\[([^\[\]\n]{1,60})\]/g)) {
    const e = faceFor(m[1]);
    if (e) return e;
  }
  return null;
}

/** Ready-made tags for the dashboard's quick-insert buttons, grouped the way ElevenLabs describes them. */
export const TAG_PALETTE: { group: string; tags: string[] }[] = [
  { group: "Emotion", tags: ["excited", "cheerfully", "mischievously", "sarcastic", "curious", "surprised", "annoyed", "sad", "nervous", "crying"] },
  { group: "Delivery", tags: ["whispers", "shouts", "sings", "fast", "slowly", "dramatically", "playfully"] },
  { group: "Reactions", tags: ["laughs", "giggles", "evil laugh", "nervous laugh", "sighs", "gasps", "clears throat", "pause"] },
];

/** One tag: [ then 1–60 characters that aren't brackets or line breaks, then ]. */
const TAG = /\[[^\[\]\n]{1,60}\]/g;

export const hasTags = (text: string) => new RegExp(TAG.source).test(text);

/** The line without its tags, for subtitles and the chat: "[laughs] Got you!" → "Got you!" */
export function stripTags(text: string): string {
  return text
    .replace(TAG, " ")
    // "Hi [laughs] !" → "Hi!", but a chat command keeps its space: "type !challenge".
    .replace(/\s+([,.?…;:]|!(?![\p{L}\p{N}]))/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The exact text sent to ElevenLabs. With a tag-aware model, a line that doesn't
 * open with a tag gets its emotion's tag in front; other models get no tags at all.
 */
export function voiceScript(text: string, emotion: Emotion, modelId: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!supportsAudioTags(modelId)) return stripTags(clean);
  const opensWithTag = /^\[[^\[\]\n]{1,60}\]/.test(clean);
  const tag = EMOTION_TAG[emotion];
  return opensWithTag || !tag ? clean : `${tag} ${clean}`;
}

/** A tag's place in the audio: ElevenLabs times tag characters too (a [laughs] lasts as long as the laugh). */
export interface TagSpan {
  word: string;
  startMs: number;
  endMs: number;
}

/** Splits a timed line (tags included, as ElevenLabs returns it) into its tags, in order. */
export function tagSpans(a: SpeechAlignment): TagSpan[] {
  const spans: TagSpan[] = [];
  let open = -1;
  let word = "";
  for (let i = 0; i < a.chars.length; i++) {
    const c = a.chars[i];
    if (c === "[") {
      open = i;
      word = "";
    } else if (c === "]" && open >= 0) {
      spans.push({ word: word.trim().toLowerCase(), startMs: a.startsMs[open], endMs: a.endsMs[i] });
      open = -1;
    } else if (open >= 0) word += c;
  }
  return spans;
}

/**
 * Sounds she makes without words, and how the mouth moves through them:
 * the shapes repeat every `stepMs` for as long as the sound lasts.
 */
const REACTIONS: { match: RegExp; chars: string[]; stepMs: number }[] = [
  { match: /^(laugh|chuckl|cackl)/, chars: ["a", " "], stepMs: 120 },
  { match: /^giggl/, chars: ["e", " "], stepMs: 90 },
  { match: /^(cr(y|ies|ying)|sob)/, chars: ["o", " "], stepMs: 200 },
  { match: /^(cough|clears? (her |my )?throat)/, chars: ["o", " "], stepMs: 140 },
  { match: /^gasp/, chars: ["o"], stepMs: 10_000 },
  { match: /^(sigh|exhal|inhal|breath)/, chars: ["e"], stepMs: 10_000 },
  { match: /^(hum|mm)/, chars: ["m"], stepMs: 10_000 },
];

const reactionOf = (word: string) => REACTIONS.find((r) => r.match.test(word));
export const isReactionTag = (word: string) => Boolean(reactionOf(word.trim().toLowerCase()));

/**
 * The timing the mouth follows: the spoken letters, plus a moving mouth through
 * laughs, gasps and sighs. Direction tags ([excited], [whispers]) make no sound and are dropped.
 */
export function lipSyncAlignment(a: SpeechAlignment): SpeechAlignment {
  const out: SpeechAlignment = { chars: [], startsMs: [], endsMs: [] };
  const push = (c: string, s: number, e: number) => {
    out.chars.push(c);
    out.startsMs.push(s);
    out.endsMs.push(e);
  };
  let open = -1;
  let word = "";
  for (let i = 0; i < a.chars.length; i++) {
    const c = a.chars[i];
    if (c === "[") {
      open = i;
      word = "";
      continue;
    }
    if (open >= 0) {
      if (c !== "]") {
        word += c;
        continue;
      }
      const reaction = reactionOf(word.trim().toLowerCase());
      const start = a.startsMs[open];
      const end = a.endsMs[i];
      open = -1;
      if (!reaction) continue;
      for (let t = start, k = 0; t < end; t += reaction.stepMs, k++) {
        push(reaction.chars[k % reaction.chars.length], t, Math.min(end, t + reaction.stepMs));
      }
      push(" ", end, end); // close the mouth when the sound ends
      continue;
    }
    push(c, a.startsMs[i], a.endsMs[i]);
  }
  return out;
}

export interface EmotionFrame {
  atMs: number;
  emotion: Emotion;
}

/**
 * Her face through the line: the line's emotion from the start, then each tag that
 * names a feeling takes over from the moment it's spoken. [whispers] and other
 * delivery tags leave the face as it is.
 */
export function emotionTimeline(a: SpeechAlignment, base: Emotion): EmotionFrame[] {
  const frames: EmotionFrame[] = [{ atMs: 0, emotion: base }];
  for (const span of tagSpans(a)) {
    const emotion = faceFor(span.word);
    if (!emotion) continue;
    if (span.startMs < 150) frames[0] = { atMs: 0, emotion }; // a tag at the very start sets the opening face
    else if (frames.at(-1)!.emotion !== emotion) frames.push({ atMs: span.startMs, emotion });
  }
  return frames;
}

/** The emotion at `tMs` into the line. */
export function emotionAt(frames: EmotionFrame[], tMs: number): Emotion {
  let found = frames[0]?.emotion ?? "neutral";
  for (const f of frames) {
    if (f.atMs > tMs) break;
    found = f.emotion;
  }
  return found;
}

/**
 * A believable timing for a line with tags when there's no real timing (clips imported from
 * a file, or no voice): direction tags take no time, each sound like [laughs] about 0.6 s worth.
 */
export function estimateScriptAlignment(script: string, durationMs: number): SpeechAlignment {
  const chars = Array.from(script);
  const weights = chars.map(charWeight);
  let open = -1;
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === "[") open = i;
    else if (chars[i] === "]" && open >= 0) {
      const word = chars.slice(open + 1, i).join("");
      const share = isReactionTag(word) ? 8 / (i - open + 1) : 0;
      for (let k = open; k <= i; k++) weights[k] = share;
      open = -1;
    }
  }
  return spreadAlignment(chars, weights, durationMs);
}

/** A line's full timing, tags included: ElevenLabs' when there is one, otherwise estimated. */
export function lineTiming(line: { text: string; script?: string; alignment?: SpeechAlignment; durationMs?: number }): SpeechAlignment {
  return line.alignment ?? estimateScriptAlignment(line.script ?? line.text, line.durationMs ?? 3_000);
}

/** One screen of subtitle, shown from startMs (into the line) until the next one starts. */
export interface SubtitlePage {
  startMs: number;
  text: string;
}

/** Lines up to this long fit the subtitle's two lines and show whole, as always. */
export const SUBTITLE_WHOLE_MAX = 130;
/** A page ends at a sentence once it holds this much, and never runs past the max. */
const PAGE_MIN = 45;
const PAGE_MAX = 110;

/**
 * A long line (a story) as subtitle pages: a sentence or two each, ending at sentence
 * ends where possible, each starting when its first word is spoken. `timing` is the
 * line's timing over the same tagged script (lineTiming); tags never show.
 */
export function subtitlePages(script: string, timing: SpeechAlignment): SubtitlePage[] {
  const whole = stripTags(script);
  if (whole.length <= SUBTITLE_WHOLE_MAX) return [{ startMs: 0, text: whole }];
  // Timing indexes the script ElevenLabs got; if that differs a little (an added opening tag), scale.
  const scale = timing.chars.length / Math.max(1, script.length);
  const timeAt = (i: number) => {
    const j = Math.min(timing.startsMs.length - 1, Math.max(0, Math.round(i * scale)));
    return timing.startsMs[j] ?? 0;
  };
  const pages: SubtitlePage[] = [];
  let words: string[] = [];
  let len = 0;
  let startMs = 0;
  let sentenceEnded = false;
  const flush = () => {
    if (words.length > 0) pages.push({ startMs, text: words.join(" ") });
    words = [];
    len = 0;
  };
  for (const m of script.matchAll(/\[[^\[\]\n]{1,60}\]|[^\s[]+/g)) {
    const word = m[0];
    if (word.startsWith("[")) continue;
    if (len > 0 && (len + 1 + word.length > PAGE_MAX || (sentenceEnded && len >= PAGE_MIN))) flush();
    if (words.length === 0) startMs = timeAt(m.index ?? 0);
    words.push(word);
    len += (len > 0 ? 1 : 0) + word.length;
    sentenceEnded = /[.!?…]["”'’)]*$/.test(word);
  }
  flush();
  if (pages.length > 0) pages[0].startMs = 0;
  return pages;
}

/** A spoken word and when it starts, for captions that light up as she says them. */
export interface CaptionWord {
  text: string;
  startMs: number;
}

/** One caption screen: its words, from the first word's start to the end of the last word's sound. */
export interface CaptionPage {
  startMs: number;
  endMs: number;
  words: CaptionWord[];
}

/**
 * The line as caption screens of whole words, each word timed to when she starts saying it (the
 * same timing her mouth follows). Screens end at sentence ends once they hold `minChars`, and
 * never pass `maxChars`. Tags never show. `timing` is lineTiming over the same tagged script.
 */
export function captionPages(script: string, timing: SpeechAlignment, maxChars = 80, minChars = 36): CaptionPage[] {
  const scale = timing.chars.length / Math.max(1, script.length);
  const at = (i: number) => Math.min(timing.startsMs.length - 1, Math.max(0, Math.round(i * scale)));
  const timeAt = (i: number) => timing.startsMs[at(i)] ?? 0;
  const pages: CaptionPage[] = [];
  let words: CaptionWord[] = [];
  let len = 0;
  let ended = false;
  let endMs = 0;
  const flush = () => {
    if (words.length) pages.push({ startMs: words[0].startMs, endMs, words });
    words = [];
    len = 0;
  };
  for (const m of script.matchAll(/\[[^\[\]\n]{1,60}\]|[^\s[]+/g)) {
    const text = m[0];
    if (text.startsWith("[")) continue;
    if (len > 0 && (len + 1 + text.length > maxChars || (ended && len >= minChars))) flush();
    words.push({ text, startMs: timeAt(m.index ?? 0) });
    endMs = Math.max(endMs, timing.endsMs[at((m.index ?? 0) + text.length - 1)] ?? 0);
    len += (len > 0 ? 1 : 0) + text.length;
    ended = /[.!?…]["”'’)]*$/.test(text);
  }
  flush();
  return pages;
}

/**
 * Caption timing, the way subtitlers do it: each screen (and each word) shows a moment before she
 * says it, so the eye is there in time; it stays up a little after she finishes so the last words
 * can be read; it's never up for less than a second and a bit; and when she pauses between screens
 * there's a short blank so the two read as separate beats.
 */
export const CAPTION_LEAD_MS = 150;
export const CAPTION_HANG_MS = 700;
export const CAPTION_MIN_MS = 1_200;
export const CAPTION_GAP_MS = 150;

/**
 * What's on screen at `ms` into the line: the screen, and how many of its words are up (only words
 * she has started, never a preview). Null when nothing shows: before the first word, in a pause
 * between screens, and after the last screen's hang time.
 */
export function captionAt(pages: CaptionPage[], ms: number): { page: number; spoken: number } | null {
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const showAt = p.startMs - CAPTION_LEAD_MS;
    if (ms < showAt) return null;
    let hideAt = Math.max(p.endMs + CAPTION_HANG_MS, showAt + CAPTION_MIN_MS);
    const next = pages[i + 1];
    if (next) {
      const nextAt = next.startMs - CAPTION_LEAD_MS;
      // Speech runs straight on: swap screens. A pause: blank for a beat before the next one.
      hideAt = nextAt - p.endMs < 2 * CAPTION_GAP_MS ? Math.min(hideAt, nextAt) : Math.min(hideAt, nextAt - CAPTION_GAP_MS);
    }
    if (ms < hideAt) return { page: i, spoken: p.words.filter((w) => w.startMs - CAPTION_LEAD_MS <= ms).length };
  }
  return null;
}

/** The caption screen up at `ms` into the line (-1 before she starts the first word). */
export function captionPageAt(pages: CaptionPage[], ms: number): number {
  if (!pages.length || ms < pages[0].startMs) return -1;
  let i = 0;
  while (i + 1 < pages.length && pages[i + 1].startMs <= ms) i++;
  return i;
}

/** Which page is up at `ms` into the line. */
export function pageAt(pages: SubtitlePage[], ms: number): number {
  let i = 0;
  while (i + 1 < pages.length && pages[i + 1].startMs <= ms) i++;
  return i;
}

/** A line ElevenLabs voiced, saved under data/voice-library so it can be downloaded or played again for free. */
export interface VoiceClip {
  id: string;
  /** What she says, without tags (subtitle text). */
  text: string;
  /** Exactly what was sent to ElevenLabs, tags included. */
  script: string;
  emotion: Emotion;
  voiceId: string;
  modelId: string;
  /** Characters sent to ElevenLabs for this clip (0 for imports). */
  chars: number;
  /**
   * Credits ElevenLabs charged for it, from the response's character-cost header.
   * Missing on imports and on clips made before costs were recorded.
   */
  credits?: number;
  durationMs: number;
  /** Bytes of the MP3. */
  size: number;
  createdAt: number;
  /** Times it was played on stream after the first. */
  replays: number;
  /** The dialogue-library line it voices (shared/dialogue.ts), if any. */
  lineId?: string;
}

/** modelId of clips that came from a file (e.g. made on the ElevenLabs website) instead of the API. */
export const IMPORTED_MODEL = "imported";

/** The ElevenLabs account's credit balance (GET /v1/user/subscription), or why it can't be read. */
export type VoiceAccount =
  | { ok: true; tier: string; used: number; limit: number; resetsAt: number | null; checkedAt: number }
  | { ok: false; error: string; needsPermission: boolean; checkedAt: number };

/** What a clip cost: credits when ElevenLabs said, otherwise the characters sent. */
export function clipCost(clip: Pick<VoiceClip, "credits" | "chars" | "modelId">): string {
  if (clip.modelId === IMPORTED_MODEL) return "imported, free";
  if (clip.credits !== undefined) return `${clip.credits.toLocaleString()} credit${clip.credits === 1 ? "" : "s"}`;
  return `${clip.chars.toLocaleString()} chars`;
}

/** One line ElevenLabs voiced (and charged for) during this run of the server: the credits bar's orange slices. */
export interface VoiceSpend {
  at: number;
  credits: number;
  /** ElevenLabs didn't say what it cost, so this is the characters sent (about the same on v3/v4). */
  estimated?: boolean;
  /** What she said, without tags (shortened), for the slice's tooltip. */
  text: string;
}

/** The most spends kept for the bar (older ones still count in creditsUsed). */
export const MAX_SPENDS = 300;

/** Character use for this run of the server, against ELEVENLABS_SESSION_CHAR_BUDGET (0 = no limit). */
export interface VoiceUsage {
  modelId: string;
  /** The ElevenLabs voice new lines are made with. */
  voiceId: string;
  /** The model acts on [audio tags]. */
  tags: boolean;
  charsUsed: number;
  /** Credits ElevenLabs charged during this run of the server. */
  creditsUsed: number;
  /** Each paid line this run, oldest first (at most MAX_SPENDS). */
  spends: VoiceSpend[];
  budget: number;
  /** The account's balance; null until it has been checked. */
  account: VoiceAccount | null;
  /** A line is being voiced right now. */
  generating: boolean;
}

/** Where a clip's audio is served; add ?download=1 to save it as a file. */
export const clipUrl = (id: string) => `/voice/${id}.mp3`;
export const clipDownloadUrl = (id: string) => `/voice/${id}.mp3?download=1`;

/** A readable file name: trixie_2026-12-10_sac-sac-sac.mp3 */
export function clipFileName(clip: Pick<VoiceClip, "text" | "createdAt" | "id">): string {
  const d = new Date(clip.createdAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const slug =
    clip.text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || clip.id.slice(0, 8);
  return `trixie_${day}_${slug}.mp3`;
}

// ── Saying names ───────────────────────────────────────────────

/** For a name nobody could read aloud: a fun nickname from its first letter ("Agent K"). */
const NICKNAMES = [
  (i: string) => `Agent ${i}`,
  (i: string) => `Captain ${i}`,
  (i: string) => `Professor ${i}`,
  (i: string) => `Detective ${i}`,
  (i: string) => `Commander ${i}`,
];
/** No letter to go by (all digits or symbols). */
const NO_LETTER_NICKNAMES = ["Secret Agent", "Mystery Guest", "Captain Keyboard Smash", "Agent Password"];

/** The same name always gets the same nickname. */
function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return h;
}

/** A word she couldn't say without spelling it out: "k7v9q", "xqzrtpl", "83920571". */
function unsayable(word: string): boolean {
  if (/^\d+$/.test(word)) return word.length > 4;
  // Letters and digits shuffled together: k7v9q, a1b2c.
  if (/\d/.test(word) && (word.match(/\d+|\D+/g)?.length ?? 0) >= 4) return true;
  // Other scripts (Japanese, Cyrillic…): the voice reads those fine.
  if (!/^[a-z\d']+$/i.test(word)) return false;
  const letters = word.replace(/[\d']/g, "");
  // An acronym (GM, XKCD) is spelled out naturally.
  if (letters.length <= 5 && letters === letters.toUpperCase()) return false;
  if (letters.length >= 4 && !/[aeiouy]/i.test(letters)) return true;
  if (/[^aeiouy]{6,}/i.test(letters)) return true;
  const vowels = letters.match(/[aeiouy]/gi)?.length ?? 0;
  return letters.length >= 8 && vowels / letters.length < 0.15;
}

/**
 * A chat name as she says it out loud: the way a person would read it, never "underscore".
 * "Ana_Plays" → "Ana Plays", "xX_Slayer_Xx" → "Slayer", "Magnus1990" → "Magnus". A name nobody could read ("k7v9qzx", "user-8f3k2j9") gets a fun
 * nickname instead ("Agent K"), the same one every time.
 */
export function spokenName(raw: string): string {
  const name = raw.trim().replace(/^@+/, "");
  const cleaned = name
    .replace(/[^\p{L}\p{N}_.\-' ]/gu, " ")
    .replace(/^(?:x+X+|X+x+)(?=[A-Z_.\- ])/, "")
    .replace(/(?<=[a-z_.\- ])(?:X+x+|x+X+)$/, "")
    .replace(/[_.\-]+/g, " ")
    // "Magnus1990" → "Magnus": a long number tacked on isn't part of how you'd say it.
    .replace(/(\p{L}{3,})\d{3,}\b/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean);
  const sayable = words.filter((w) => !unsayable(w));
  // A readable part is enough ("Magnus k7v9q" → "Magnus"), but "user" alone isn't a name.
  if (sayable.length && sayable.length === words.length) return sayable.join(" ");
  if (sayable.some((w) => w.length >= 3 && !/^user$/i.test(w))) return sayable.filter((w) => !/^user$/i.test(w)).join(" ");
  const initial = name.match(/\p{L}/u)?.[0]?.toUpperCase();
  const h = hash(name.toLowerCase());
  return initial ? NICKNAMES[h % NICKNAMES.length](initial) : NO_LETTER_NICKNAMES[h % NO_LETTER_NICKNAMES.length];
}

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * A name for a Gemini prompt, with how to say it when that's more than leaving out the symbols:
 * `k7v9qzx (say: "Agent K")`, `xX_Slayer_Xx (say: "Slayer")`, but just `Ana_Plays`.
 */
export function nameWithSay(raw: string): string {
  const said = spokenName(raw);
  return bare(said) === bare(raw) ? raw : `${raw} (say: "${said}")`;
}

/** One orange slice of the credits bar: a paid line, or several older ones grouped. */
export interface CreditSlice {
  credits: number;
  /** Of the plan's credits this period. */
  pct: number;
  /** The line (or "12 earlier lines"). */
  label: string;
  at: number;
  estimated: boolean;
}

/**
 * The credits bar on the Live page: what's left (blue), what this run's lines cost (orange, one
 * slice per line, newest next to the blue), what was used before (grey). The balance from ElevenLabs
 * can lag a line behind, so "left" never counts a line twice or misses one.
 */
export function creditsBar(limit: number, used: number, spends: readonly VoiceSpend[], maxSlices = 40) {
  const total = Math.max(1, limit);
  const session = spends.reduce((s, x) => s + x.credits, 0);
  const spent = Math.max(used, session);
  const left = Math.max(0, limit - spent);
  const before = Math.max(0, spent - session);
  const pct = (n: number) => (n / total) * 100;
  // Newest first; past maxSlices, the older ones are one slice.
  const newest = [...spends].reverse();
  const shown = newest.slice(0, maxSlices - 1);
  const rest = newest.slice(maxSlices - 1);
  const slices: CreditSlice[] = shown.map((s) => ({ credits: s.credits, pct: pct(s.credits), label: s.text, at: s.at, estimated: Boolean(s.estimated) }));
  if (rest.length) {
    const credits = rest.reduce((s, x) => s + x.credits, 0);
    slices.push({ credits, pct: pct(credits), label: `${rest.length} earlier lines`, at: rest[0].at, estimated: rest.some((x) => x.estimated) });
  }
  return { left, leftPct: pct(left), before, beforePct: pct(before), session, sessionPct: pct(session), slices, last: slices[0] ?? null };
}

/** "0.31%", "2.3%", "87%": enough digits to see a single line. */
export function fmtPct(p: number): string {
  if (p === 0) return "0%";
  if (p < 0.01) return "<0.01%";
  return `${p < 1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : Math.round(p)}%`;
}
