import { spendGuard } from "../spend-guard";
import { EMOTIONS, type Emotion } from "../../shared/types";
import { BrainError, errorDetail, type BrainModel, type BrainTask, type LineResult, type Usage } from "./llm";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 15_000;
/** "High demand" (503): asked once more after this long. */
const BUSY_RETRY_MS = 1_500;

export type { BrainLine, Usage } from "./llm";
/** Older names, kept: every brain (Gemini or OpenAI) shares these. */
export { BrainError as GeminiError } from "./llm";
export type GeminiResult = LineResult;
export type GeminiTask = BrainTask;

/** Gemini blocks these at "low" and above: she's on a live stream, and chat writes half her prompt. */
const SAFETY = ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"].map(
  (category) => ({ category, threshold: "BLOCK_LOW_AND_ABOVE" }),
);

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    text: { type: "STRING" },
    emotion: { type: "STRING", enum: [...EMOTIONS] },
  },
  required: ["text", "emotion"],
};

const isGemini3 = (model: string) => /^gemini-3/.test(model);

/**
 * Thinking for each task. Gemini 3 takes a level (and its Flash-Lite thinks "minimal" when not
 * told); 2.5 Flash a token budget, 0 = off; other models (2.5 Pro can't switch it off) keep their default.
 */
export function thinkingFor(model: string, task: GeminiTask = "roleplay"): Record<string, unknown> | undefined {
  if (isGemini3(model)) return { thinkingLevel: task === "diary" ? "medium" : "low" };
  if (/^gemini-2\.5-flash/.test(model)) return task === "diary" ? undefined : { thinkingBudget: 0 };
  return undefined;
}

/**
 * Sampling and length for each task.
 * - Temperature: Gemini 3 is tuned for its defaults (temperature 1, top-P, top-K), and Google
 *   strongly advises against changing them (lower values can make it loop), so nothing is sent.
 *   Older models get 1 for her role-play (lively, never the same line twice) and 0.7 for your
 *   rewrites and her diary (faithful to what happened).
 * - maxOutputTokens counts thinking too (up to ~600 tokens at "low" for one line). 2048 is room enough and stops
 *   a runaway answer early (cut off = her script line takes over); diary entries get more room.
 */
export function generationFor(model: string, task: GeminiTask = "roleplay") {
  const thinking = thinkingFor(model, task);
  return {
    ...(isGemini3(model) ? {} : { temperature: task === "roleplay" ? 1 : 0.7 }),
    maxOutputTokens: task === "diary" ? 8192 : 2048,
    ...(thinking ? { thinkingConfig: thinking } : {}),
  };
}

export function requestBody(system: string, prompt: string, model: string, task: GeminiTask = "roleplay") {
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    safetySettings: SAFETY,
    generationConfig: {
      ...generationFor(model, task),
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
    },
  };
}

interface Candidate {
  content?: { parts?: { text?: string; thought?: boolean }[] };
  finishReason?: string;
}

interface GenerateResponse {
  candidates?: Candidate[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

const isEmotion = (v: unknown): v is Emotion => typeof v === "string" && (EMOTIONS as readonly string[]).includes(v);

/** Reads Gemini's answer. Never throws: anything unusable becomes `{ ok: false }`. */
export function parseResponse(body: unknown): GeminiResult {
  const r = (body ?? {}) as GenerateResponse;
  const u = r.usageMetadata ?? {};
  const usage: Usage = { tokensIn: u.promptTokenCount ?? 0, tokensOut: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };

  if (r.promptFeedback?.blockReason) return { ok: false, reason: `prompt blocked (${r.promptFeedback.blockReason})`, usage };
  const cand = r.candidates?.[0];
  if (!cand) return { ok: false, reason: "no answer", usage };
  if (cand.finishReason && cand.finishReason !== "STOP") return { ok: false, reason: `stopped: ${cand.finishReason}`, usage };

  const raw = (cand.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "answer wasn't JSON", usage };
  }
  const obj = (json ?? {}) as Record<string, unknown>;
  if (typeof obj.text !== "string" || !obj.text.trim()) return { ok: false, reason: "empty line", usage };
  return { ok: true, line: { text: obj.text, emotion: isEmotion(obj.emotion) ? obj.emotion : "neutral" }, usage };
}

/** One call to Gemini's generateContent, asking for `{ text, emotion }`. */
export class Gemini implements BrainModel {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    /** Real calls go through the spend guard (spend-guard.ts); tests pass a fake. */
    private readonly fetcher: typeof fetch = spendGuard.fetch("gemini"),
    /** Wait before asking again after "high demand" (503). */
    private readonly busyRetryMs = BUSY_RETRY_MS,
  ) {}

  /**
   * "High demand" (503) is Gemini's side and usually gone a moment later, so it's asked once more
   * after a short wait (it answers a 503 in about a second, so her line is still on time). Any other
   * error, a 429 included (asking again only makes that worse), is thrown straight away.
   */
  async line(system: string, prompt: string, task: GeminiTask = "roleplay"): Promise<GeminiResult> {
    const body = JSON.stringify(requestBody(system, prompt, this.model, task));
    let res = await this.post(body);
    if (res.status === 503) {
      await res.text().catch(() => "");
      await new Promise((r) => setTimeout(r, this.busyRetryMs));
      res = await this.post(body);
    }
    if (!res.ok) throw new BrainError(res.status, errorDetail(res.status, await res.text().catch(() => "")));
    return parseResponse(await res.json());
  }

  private post(body: string) {
    return this.fetcher(`${BASE}/${encodeURIComponent(this.model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}
