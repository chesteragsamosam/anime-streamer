import { pawnieWords } from "../../shared/pawnie";
import { readFileSync } from "node:fs";
import type { Emotion } from "../../shared/types";
import { BrainError, brainErrorText, providerName, type BrainModel, type Usage } from "../brain/llm";
import { PERSONA_PATH, personaBody } from "../brain/persona";
import { tidyDraft } from "../brain/rewrite";
import type { Spoken } from "./explain";
import { rephraseProblem } from "./fair-play";

/**
 * The optional Gemini hook: it only puts the explainer's facts in Trixie's voice. Gemini gets the
 * checked facts and the plain line, nothing else from the engine, and its answer is checked
 * against those facts (fair-play.ts rephraseProblem): any other move, square or number, any engine
 * talk or advice, and the plain line is said instead.
 */

const RULES = `
## Explaining a move in your own words
- You get facts about moves already played in your game (one move, or a short review once the game
  is over), and a plain line saying them. Say the same thing your own way, in character: as short
  as the plain line. Preserve the result and reason. Never turn a loss into a sacrifice.
- Only these facts. Name no other move, square or number, never say what anyone should play next,
  and never what is threatened or hanging on the board now: your opponent may be watching (fair play).
- No scores, no percentages, no "best move", no "engine" or "evaluation". Moves are said in words
  ("knight takes f3") or exactly as written in the facts.
- No links, no emoji, no hashtags, no *actions in asterisks*. Plain spoken words (plus audio tags).
`;

export function rephraseSystem(markdown: string): string {
  return `You are Trixie, an anime VTuber who plays chess live on Lichess and streams on Twitch and YouTube.\n\n${personaBody(markdown)}\n${RULES}`;
}

/** Read once at start-up, like the other prompts. */
export function loadRephraseSystem(path = PERSONA_PATH): string {
  try {
    return rephraseSystem(readFileSync(path, "utf8"));
  } catch {
    return rephraseSystem("");
  }
}

export function rephrasePrompt(spoken: Spoken): string {
  return [
    "FACTS (all true, all already played on the board):",
    ...spoken.facts.map((f) => `- ${f}`),
    "",
    "PLAIN LINE:",
    JSON.stringify(spoken.text),
    "",
    `Say it your way, as short as the plain line, usually without an audio tag. The only moves and squares you may name: ${[...spoken.allow.san, ...spoken.allow.squares].join(", ")}. JSON only.`,
  ].join("\n");
}

// Verified highlights are scripted. The only move sent here is a punished mistake.
// Err on the side of playing the original when a rewrite sounds like an excuse or a quip.
function lossProblem(text: string, spoken: Spoken): string | null {
  if (/\b(?:sac(?:s|ked|king)?|sacrific\w*|brillian\w*|on purpose|intentional\w*)\b/i.test(text)) {
    return "unsupported sacrifice or intent";
  }
  if (!spoken.allow.san.length) return null;
  const consequence = /\b(?:lost|loses?|cost|hang\w*|hung|took|ate|captur\w*|gone|dropped|unguarded|undefended)\b/i;
  return consequence.test(text) ? null : "missing consequence";
}

export interface RephraseDeps {
  brain: Pick<BrainModel, "line" | "model"> | null;
  /** Why paid calls are off right now (spend-guard.ts), or null. */
  paidOff(): string | null;
  system: string;
  /** Counts a call's tokens in the control room. */
  usage(u: Usage): void;
  log: { info(msg: string): void; warn(msg: string): void };
  /** A game moment is old news after this long (ms). */
  timeoutMs?: number;
  now?: () => number;
}

/** After a 429, the plain lines go out for this long. */
const REST_MS = 60_000;

export class Rephraser {
  private busy = false;
  private restUntil = 0;

  constructor(private readonly deps: RephraseDeps) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  /** Can it ask Gemini right now? */
  ready(): boolean {
    return Boolean(this.deps.brain) && !this.busy && this.now() >= this.restUntil && !this.deps.paidOff();
  }

  /** Her version of the line, checked against its facts; null: say the plain line. */
  async rephrase(spoken: Spoken): Promise<{ text: string; emotion: Emotion } | null> {
    const brain = this.deps.brain;
    if (!brain || !this.ready()) return null;
    this.busy = true;
    const ask = brain.line(this.deps.system, rephrasePrompt(spoken), "rewrite");
    // Counted whenever it answers, even after we stopped waiting.
    ask.then((r) => this.deps.usage(r.usage)).catch(() => {});
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        ask,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), this.deps.timeoutMs ?? 8_000);
        }),
      ]);
      if (!result) {
        this.deps.log.info(`${providerName(brain.model)} took too long to reword the explanation: plain line instead`);
        return null;
      }
      if (!result.ok) {
        this.deps.log.info(`No reworded explanation (${result.reason}): plain line instead`);
        return null;
      }
      const text = tidyDraft(result.line.text);
      const why = rephraseProblem(text, spoken.allow) ?? lossProblem(text, spoken);
      if (why) {
        this.deps.log.info(`Reworded explanation refused (${why}): “${text}”`);
        return null;
      }
      return { text: pawnieWords(text), emotion: result.line.emotion };
    } catch (err) {
      if (err instanceof BrainError && err.status === 429) this.restUntil = this.now() + REST_MS;
      this.deps.log.warn(`Rewording the explanation failed: ${brainErrorText(err, providerName(brain.model))}`);
      return null;
    } finally {
      clearTimeout(timer);
      this.busy = false;
    }
  }
}
