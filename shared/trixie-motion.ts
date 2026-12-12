import type { Emotion, Speech } from "./types";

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
  if (!onMove) return "rest";
  return emotion === "smug" ? "tactic" : "board";
}
