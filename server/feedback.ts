import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { MAX_FEEDBACK_TEXT, type FeedbackEdit, type FeedbackEntry } from "../shared/feedback";
import type { Chatter } from "./twitch/commands";

export const FEEDBACK_PATH = resolve(process.cwd(), "data/feedback.json");

/** Oldest entries fall off past this many. */
const MAX_ENTRIES = 1000;
/** Each viewer may leave this many per window (mods: no limit). */
const PER_VIEWER = 3;
const WINDOW_MS = 60 * 60_000;
/** Shorter than this isn't feedback ("!feedback hi"). */
const MIN_CHARS = 5;

export type FeedbackResult = "saved" | "empty" | "short" | "tooMany";

/**
 * Viewers' !feedback, kept in data/feedback.json for you to read in the dashboard's Feedback tab.
 * Only you see it: it never goes into her prompts. Emits "change" after every edit.
 */
export class FeedbackBox extends EventEmitter {
  private entries: FeedbackEntry[];

  constructor(private readonly path = FEEDBACK_PATH) {
    super();
    this.entries = read(path);
  }

  /** Newest first. */
  list(): FeedbackEntry[] {
    return [...this.entries].reverse();
  }

  add(chatter: Chatter, raw: string, now = Date.now()): FeedbackResult {
    const text = raw.replace(/\s+/g, " ").trim().slice(0, MAX_FEEDBACK_TEXT);
    if (!text) return "empty";
    if (text.length < MIN_CHARS) return "short";
    const platform = chatter.platform ?? "twitch";
    if (!chatter.privileged) {
      const recent = this.entries.filter((e) => e.platform === platform && e.login === chatter.login && now - e.at < WINDOW_MS);
      if (recent.length >= PER_VIEWER) return "tooMany";
    }
    this.entries.push({ id: randomUUID(), at: now, name: chatter.displayName, login: chatter.login, platform, text });
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    this.save();
    return "saved";
  }

  edit(edit: FeedbackEdit) {
    if (edit.type === "clearDone") this.entries = this.entries.filter((e) => !e.done);
    else if (edit.type === "delete") this.entries = this.entries.filter((e) => e.id !== edit.id);
    else {
      const e = this.entries.find((x) => x.id === edit.id);
      if (!e) return;
      if (edit.done) e.done = true;
      else delete e.done;
    }
    this.save();
  }

  private save() {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, entries: this.entries }, null, 2)}\n`);
    renameSync(tmp, this.path);
    this.emit("change");
  }
}

function read(path: string): FeedbackEntry[] {
  try {
    if (!existsSync(path)) return [];
    const raw = JSON.parse(readFileSync(path, "utf8")) as { entries?: unknown };
    return Array.isArray(raw.entries) ? raw.entries.filter(isEntry) : [];
  } catch {
    return [];
  }
}

const isEntry = (v: unknown): v is FeedbackEntry => {
  const e = v as Partial<FeedbackEntry> | null;
  return Boolean(e && typeof e.id === "string" && typeof e.at === "number" && typeof e.text === "string" && typeof e.name === "string");
};

/** Her overlay reply to !feedback. Never repeats what they wrote. */
export function feedbackReply(result: FeedbackResult, name: string): string {
  switch (result) {
    case "saved":
      return `Thank you ${name}! I wrote that down, I really want to get better at this 💜`;
    case "empty":
      return "Tell me how I can be a better streamer: !feedback <your idea>";
    case "short":
      return `Tell me a bit more, ${name}? !feedback <your idea>`;
    case "tooMany":
      return `Got all your notes, ${name}, thank you! Save the rest for a bit later.`;
  }
}
