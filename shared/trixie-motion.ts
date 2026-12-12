import type { Emotion, Speech } from "./types";
import { mouthFor, type MouthShape } from "./lipsync";

export type MotionMouthShape = MouthShape | "teeth" | "spread";

/** Alignment is by letter, so only add predictable visual cues, not pretend it's a phoneme feed. */
export function motionMouthFor(chars: string[], i: number): MotionMouthShape {
  const letter = chars[i].toLowerCase();
  if (letter === "f" || letter === "v") return "teeth";
  if (letter === "e" && (chars[i - 1]?.toLowerCase() === "e" || chars[i + 1]?.toLowerCase() === "e")) return "spread";
  return mouthFor(letter);
}

export type Pose = "rest" | "board" | "tactic" | "explain";
type MotionCue = {
  emotion: Emotion;
  onMove: boolean;
  reviewKey?: string;
  speech: Pick<Speech, "replyTo" | "boardKey" | "output"> | null;
  elapsed: number | null;
};

/** Only observed stream state chooses the pose; no extra model calls or repeating pose script. */
export function motionPose({ emotion, onMove, reviewKey, speech, elapsed }: MotionCue): Pose {
  if (speech?.replyTo) return "rest";
  const speakingReview = speech?.output !== "text" && Boolean(reviewKey) && speech?.boardKey === reviewKey;
  if (speakingReview) return elapsed !== null && elapsed >= 160 && elapsed < 1_420 ? "explain" : "rest";
  if (speech && speech.output !== "text") return "rest"; // Use the registered speaking angle.
  if (!onMove) return "rest";
  return emotion === "smug" ? "tactic" : "board";
}
