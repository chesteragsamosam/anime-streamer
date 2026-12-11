import { stripTags } from "../../shared/voice";
import type { BrainLine } from "./gemini";
import { LINK } from "./chat-filter";

/** This many words in a row from the chat message = she's reading it out. */
const QUOTE_WORDS = 5;

export type Checked = { ok: true; text: string; emotion: BrainLine["emotion"] } | { ok: false; reason: string };

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** True when `reply` contains `QUOTE_WORDS` or more words in a row from `chat`. */
export function quotes(reply: string, chat: string): boolean {
  const c = words(chat);
  if (c.length < QUOTE_WORDS) return false;
  const r = ` ${words(reply).join(" ")} `;
  for (let i = 0; i + QUOTE_WORDS <= c.length; i++) {
    if (r.includes(` ${c.slice(i, i + QUOTE_WORDS).join(" ")} `)) return true;
  }
  return false;
}

/**
 * The last check before a Gemini line goes to the speech queue (and, unless auto-approve is on, to you).
 * Tidies it for speech and refuses lines with links or that read the chat message out. Never
 * shortened: however long her answer is, she says all of it.
 */
export function checkLine(line: BrainLine, chatText: string): Checked {
  const s = line.text
    .replace(/\*\*([^*]+)\*\*/g, "$1") // **bold** → bold
    .replace(/\*[^*]{1,60}\*/g, " ") // *giggles*
    .replace(/([\p{L}\p{N}])_+(?=[\p{L}\p{N}])/gu, "$1 ") // bishop_pair → "bishop pair", not "bishoppair"
    .replace(/[*_#`~>]/g, "")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (LINK.test(s)) return { ok: false, reason: "has a link" };
  if (quotes(stripTags(s), chatText)) return { ok: false, reason: "quotes the chat message" };
  if (!stripTags(s)) return { ok: false, reason: "nothing to say" };
  return { ok: true, text: s, emotion: line.emotion };
}
