/** The mouth pictures Trixie has, from public/avatar/trixie_<emotion>_mouth_<shape>.png ("closed" is the base). */
export const MOUTH_SHAPES = ["closed", "small", "wide", "round"] as const;
export type MouthShape = (typeof MOUTH_SHAPES)[number];

/**
 * When each character of a line is spoken, in ms from the start of the audio.
 * Same shape as ElevenLabs' `with-timestamps` alignment (converted from seconds).
 */
export interface SpeechAlignment {
  chars: string[];
  startsMs: number[];
  endsMs: number[];
}

export interface MouthFrame<S = MouthShape> {
  atMs: number;
  shape: S;
}

/** Shortest a mouth shape stays on screen, so fast speech doesn't flicker. */
const MIN_FRAME_MS = 60;

/** Which mouth picture a spoken character looks like. */
export function mouthFor(ch: string): MouthShape {
  const c = ch.toLowerCase();
  if (c === "a") return "wide";
  if ("ouwq".includes(c)) return "round";
  if ("mbp".includes(c)) return "closed";
  if (/\p{L}|\p{N}/u.test(c)) return "small";
  return "closed"; // spaces and punctuation
}

/** How long each character takes compared with a normal letter; pauses after punctuation. */
export function charWeight(ch: string): number {
  if (ch === " ") return 0.5;
  if (",;:".includes(ch)) return 3;
  if (".!?…".includes(ch)) return 5;
  if (/\p{L}|\p{N}/u.test(ch)) return 1;
  return 0.3;
}

/** A believable timing for `text` spread over `durationMs`, for when there's no real audio timing. */
export function estimateAlignment(text: string, durationMs: number): SpeechAlignment {
  const chars = Array.from(text);
  return spreadAlignment(chars, chars.map(charWeight), durationMs);
}

/** Gives each character a share of `durationMs` in proportion to its weight. */
export function spreadAlignment(chars: string[], weights: number[], durationMs: number): SpeechAlignment {
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  const startsMs: number[] = [];
  const endsMs: number[] = [];
  let t = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const d = (weights[i] / total) * durationMs;
    startsMs.push(t);
    t += d;
    endsMs.push(t);
  }
  return { chars, startsMs, endsMs };
}

/** Mouth changes over the line: one frame per change, ending with the mouth closed. */
export function mouthTimeline(a: SpeechAlignment): MouthFrame[] {
  return timedMouthTimeline(a, (chars, i) => mouthFor(chars[i]));
}

/** Reuse the same alignment and anti-flicker behavior for a different set of drawn mouths. */
export function timedMouthTimeline<S extends string>(a: SpeechAlignment, shapeAt: (chars: string[], index: number) => S): MouthFrame<S | "closed">[] {
  const frames: MouthFrame<S | "closed">[] = [];
  for (let i = 0; i < a.chars.length; i++) {
    const shape = shapeAt(a.chars, i);
    const atMs = a.startsMs[i];
    const last = frames.at(-1);
    if (last && last.shape === shape) continue;
    // Too short to see: let this shape replace the previous one instead of flashing it.
    if (last && atMs - last.atMs < MIN_FRAME_MS) {
      last.shape = shape;
      const before = frames.at(-2);
      if (before && before.shape === shape) frames.pop();
      continue;
    }
    frames.push({ atMs, shape });
  }
  const end = a.endsMs.at(-1) ?? 0;
  if (frames.length && frames.at(-1)!.shape !== "closed") frames.push({ atMs: end, shape: "closed" });
  return frames;
}

/** The mouth shape at `tMs` into the line. */
export function mouthAt<S extends string>(frames: MouthFrame<S>[], tMs: number): S | "closed" {
  let lo = 0;
  let hi = frames.length - 1;
  let found: S | "closed" = "closed";
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].atMs <= tMs) {
      found = frames[mid].shape;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}
