/**
 * The quick buttons on the Live tab: what you need in one click while she's live. Every button
 * but "reply" and "talk" says a fresh line from the library (shared/dialogue.ts groups), so a line
 * you've already voiced plays at once and costs nothing. "reply" answers chat (server/brain/brain.ts);
 * "talk" has her brain say something of her own (server/brain/rewrite.ts freestyle).
 * A quick line jumps the queue: it plays as soon as she finishes the line she's saying.
 */
export const QUICK_ACTION_IDS = ["reply", "talk", "laugh", "follow", "challenge", "intro", "ask", "goodbye"] as const;
export type QuickAction = (typeof QUICK_ACTION_IDS)[number];

export interface QuickButton {
  id: QuickAction;
  label: string;
  /** What it does, for the button's tooltip. */
  hint: string;
  /** The library groups it picks a line from (none for "reply" and "talk"). */
  groups: readonly string[];
}

export const QUICK_ACTIONS: readonly QuickButton[] = [
  { id: "reply", label: "Reply to chat", hint: "Answers the best message she hasn't answered yet: mentions and questions first, newest first", groups: [] },
  {
    id: "talk",
    label: "Say something",
    hint: "Her brain picks a topic from her persona (her dream, coffee, chess books, famous games, Caïssa, the fish, the Turk…) or from recent chat, and talks about it",
    groups: [],
  },
  { id: "laugh", label: "Laugh", hint: "A short laugh or giggle", groups: ["laugh_short", "laugh_medium", "laugh_cute"] },
  { id: "follow", label: "Remind to follow", hint: "Asks viewers to follow or subscribe", groups: ["promo"] },
  { id: "challenge", label: "Ask for challengers", hint: "Tells viewers to type !challenge and their Lichess username", groups: ["challenge_me"] },
  { id: "intro", label: "Introduce herself", hint: "Who she is, for the new faces", groups: ["intro"] },
  { id: "ask", label: "Ask chat a question", hint: "A question to get chat talking", groups: ["audience"] },
  { id: "goodbye", label: "Say goodbye", hint: "End of stream: thanks for watching, see you next time", groups: ["outro"] },
];

export const isQuickAction = (v: unknown): v is QuickAction => (QUICK_ACTION_IDS as readonly unknown[]).includes(v);

/** The answer to a quick button: what she'll say (or who she's answering), or why she can't. */
export type QuickResult =
  | { ok: true; text: string; writer: "scripted" | "brain"; to?: string; /** "Say something": the topic she picked. */ about?: string }
  | { ok: false; error: string };
