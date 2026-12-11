/** What viewers told you with !feedback: how Trixie could be a better streamer. */

/** Longest feedback kept, in characters. */
export const MAX_FEEDBACK_TEXT = 400;

export interface FeedbackEntry {
  id: string;
  at: number;
  /** Their chat name when they wrote it. */
  name: string;
  /** Their login (Twitch) or channel id (YouTube). */
  login: string;
  platform: "twitch" | "youtube";
  text: string;
  /** You read it and dealt with it. */
  done?: boolean;
}

export type FeedbackEdit = { type: "done"; id: string; done: boolean } | { type: "delete"; id: string } | { type: "clearDone" };
