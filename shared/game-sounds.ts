import type { GameView } from "./types";

/**
 * The game's sound effects, like a chess site's: a move, a capture, check, castling, a promotion,
 * the game starting, her clock running low, and the result from her side.
 */
export type GameSound = "move" | "capture" | "check" | "castle" | "promote" | "start" | "lowTime" | "win" | "loss" | "draw";

/** Her clock under this: one warning per game, like Lichess's low-time sound. */
export const LOW_TIME_MS = 10_000;

const live = (g: GameView | null | undefined) => g?.status === "created" || g?.status === "started";

/** The sound for one move in SAN: mate and check first, then promotion, castling, capture. */
export function moveSound(san: string): GameSound {
  if (/[+#]$/.test(san)) return "check";
  if (san.includes("=")) return "promote";
  if (san.startsWith("O-O")) return "castle";
  if (san.includes("x")) return "capture";
  return "move";
}

/**
 * What to play when the game goes from `prev` to `next`, or nothing. A jump of several moves (a
 * reconnect, a game loaded mid-way) plays just the last one; a game that's already over when it
 * first shows up plays nothing.
 */
export function gameSounds(prev: GameView | null | undefined, next: GameView | null | undefined): GameSound[] {
  if (!next) return [];
  const out: GameSound[] = [];
  if (!prev || prev.id !== next.id) {
    if (live(next) && next.moves.length === 0) out.push("start");
    return out;
  }
  if (next.moves.length > prev.moves.length) out.push(moveSound(next.moves[next.moves.length - 1]));
  if (live(prev) && !live(next)) {
    if (next.status === "aborted" || next.status === "noStart") return out;
    out.push(!next.winner ? "draw" : next.winner === next.trixieColor ? "win" : "loss");
  }
  return out;
}

/** Her clock just dropped under LOW_TIME_MS (once: it was above before). */
export function lowTime(prev: GameView | null | undefined, next: GameView | null | undefined): boolean {
  if (!next || !live(next) || prev?.id !== next.id) return false;
  const mine = (g: GameView) => g[g.trixieColor].clockMs;
  const before = mine(prev);
  const now = mine(next);
  return before !== undefined && now !== undefined && before >= LOW_TIME_MS && now < LOW_TIME_MS && now > 0;
}

/** Every prompt ends with this, so the whole set sounds like one board in one room. */
const SET = "Recorded close-up on a solid wooden chessboard, dry room with no reverb, no music, no voice, immediate attack with no silence before the sound.";

/** One sound-effect file: made once with ElevenLabs (`pnpm sfx`), then played from public/sounds/chess. */
export interface SfxFile {
  sound: GameSound;
  /** File name in public/sounds/chess. */
  file: string;
  prompt: string;
  seconds: number;
}

const take = (sound: GameSound, n: number, prompt: string, seconds: number): SfxFile[] =>
  Array.from({ length: n }, (_, i) => ({ sound, file: n > 1 ? `${sound}-${i + 1}.mp3` : `${sound}.mp3`, prompt: `${prompt} ${SET}`, seconds }));

/** The set: a few takes of the common sounds, so moves don't all sound the same. */
export const SFX: readonly SfxFile[] = [
  ...take("move", 3, "A single weighted wooden chess piece placed firmly on a wooden chessboard: one short, warm, hollow tock, the felt base softening the attack.", 0.5),
  ...take("capture", 3, "A wooden chess piece knocked aside and another set down hard in its place: two quick overlapping wooden clacks, sharper and louder than a normal move.", 0.6),
  ...take("castle", 1, "Two wooden chess pieces placed one right after the other on a wooden board, king then rook: two soft tocks about 0.1 seconds apart.", 0.7),
  ...take("check", 1, "A wooden chess piece placed with emphasis on a wooden board, followed by a single soft, bright wooden-block tick.", 0.8),
  ...take("promote", 1, "A wooden pawn lifted and a heavier wooden queen set down firmly, with a light, magical rising shimmer at the end.", 1.0),
  ...take("start", 1, "A wooden chess clock button pressed with a clean mechanical click, followed by a soft two-note wooden marimba chime.", 1.2),
  ...take("lowTime", 1, "A wooden chess clock ticking quickly, three tense ticks, slightly urgent.", 1.0),
  ...take("win", 1, "A short, happy rising marimba arpeggio of four notes, warm wooden tone, celebratory but gentle, ending on a bright note.", 1.5),
  ...take("loss", 1, "A short, soft falling marimba phrase of three notes, warm wooden tone, a little sad but cute, not dramatic.", 1.5),
  ...take("draw", 1, "Two calm, equal wooden marimba notes, neutral and gentle, like a polite handshake.", 1.2),
];

export const SFX_DIR = "/sounds/chess";
