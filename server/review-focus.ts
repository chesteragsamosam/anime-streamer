import type { Speech } from "../shared/types";

/**
 * Where her after-game review (server/explain) stands: none, coming (the game is over and the
 * review is still to start), or on the board (under way).
 */
export type ReviewPhase = "none" | "coming" | "onBoard";

/** Review lines carry their board step's id (explainer.ts: `review_<game>_<step>`). */
const isReviewLine = (line: Pick<Speech, "boardKey">) => Boolean(line.boardKey?.startsWith("review_"));

/**
 * May this line be said now? Her review of the game comes first, and she finishes it before
 * anything else: lines that may not play yet wait in the queue (none are dropped) and go once
 * it's over.
 * - Your own lines (the dashboard) always go: you decide.
 * - On the board: only the review's lines.
 * - Coming: her words about how the game ended still go (the review waits for them), but chat
 *   replies, alerts and silence-breaking wait, so they don't hold the review up.
 */
export function mayPlay(line: Pick<Speech, "source" | "boardKey">, phase: ReviewPhase): boolean {
  if (line.source === "admin") return true;
  switch (phase) {
    case "none":
      return true;
    case "onBoard":
      return isReviewLine(line);
    case "coming":
      return isReviewLine(line) || (line.source !== "chat" && line.source !== "alert" && line.source !== "idle");
  }
}
