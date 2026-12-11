import { spendGuard } from "../spend-guard";
import { EMOTIONS, type Emotion } from "../../shared/types";
import { BrainError, errorDetail, type BrainModel, type BrainTask, type LineResult, type Usage } from "./llm";

const URL = "https://api.openai.com/v1/responses";
const TIMEOUT_MS = 15_000;
/** Overloaded (503) or a server hiccup (500/502): asked once more after this long. */
const BUSY_RETRY_MS = 1_500;

/** Strict structured output: the answer is always `{ text, emotion }`. */
const FORMAT = {
  type: "json_schema",
  name: "trixie_line",
  strict: true,
  schema: {
    type: "object",
    properties: {
      text: { type: "string" },
      emotion: { type: "string", enum: [...EMOTIONS] },
    },
    required: ["text", "emotion"],
    additionalProperties: false,
  },
};

/** GPT-5 and the o-series reason (they take an effort and no temperature); GPT-4.x doesn't. */
export const isReasoning = (model: string) => /^(gpt-[5-9]|o\d)/.test(model);

/**
 * Sampling, thinking and length for each task.
 * - Reasoning models: "low" effort for live lines (fast, and every model takes it), "medium" for her
 *   diary. They don't take a temperature.
 * - Others: temperature 1 for role-play, 0.7 for your rewrites and her diary (as with Gemini 2.5).
 * - max_output_tokens counts reasoning too: 2048 is room for one line, the diary gets more.
 */
export function generationFor(model: string, task: BrainTask = "roleplay") {
  return {
    max_output_tokens: task === "diary" ? 8192 : 2048,
    ...(isReasoning(model) ? { reasoning: { effort: task === "diary" ? "medium" : "low" } } : { temperature: task === "roleplay" ? 1 : 0.7 }),
  };
}

export function requestBody(system: string, prompt: string, model: string, task: BrainTask = "roleplay") {
  return {
    model,
    instructions: system,
    input: prompt,
    // Nothing kept on OpenAI's side: each line is asked fresh (her memory lives in data/).
    store: false,
    ...generationFor(model, task),
    text: { format: FORMAT },
  };
}

interface ResponsesBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

const isEmotion = (v: unknown): v is Emotion => typeof v === "string" && (EMOTIONS as readonly string[]).includes(v);

/** Reads OpenAI's answer. Never throws: anything unusable becomes `{ ok: false }`. */
export function parseResponse(body: unknown): LineResult {
  const r = (body ?? {}) as ResponsesBody;
  // output_tokens already includes the reasoning tokens.
  const usage: Usage = { tokensIn: r.usage?.input_tokens ?? 0, tokensOut: r.usage?.output_tokens ?? 0 };

  if (r.status && r.status !== "completed") return { ok: false, reason: `stopped: ${r.incomplete_details?.reason ?? r.status}`, usage };
  const parts = (r.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  if (parts.some((p) => p.type === "refusal")) return { ok: false, reason: "refused", usage };
  const raw = parts
    .filter((p) => p.type === "output_text")
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (!raw) return { ok: false, reason: "no answer", usage };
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

/** One call to OpenAI's Responses API, asking for `{ text, emotion }`. */
export class OpenAIBrain implements BrainModel {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    /** Real calls go through the spend guard (spend-guard.ts); tests pass a fake. */
    private readonly fetcher: typeof fetch = spendGuard.fetch("openai"),
    private readonly busyRetryMs = BUSY_RETRY_MS,
  ) {}

  /** A 500/502/503 is asked once more after a short wait; any other error (a 429 included) is thrown straight away. */
  async line(system: string, prompt: string, task: BrainTask = "roleplay"): Promise<LineResult> {
    const body = JSON.stringify(requestBody(system, prompt, this.model, task));
    let res = await this.post(body);
    if ([500, 502, 503].includes(res.status)) {
      await res.text().catch(() => "");
      await new Promise((r) => setTimeout(r, this.busyRetryMs));
      res = await this.post(body);
    }
    if (!res.ok) throw new BrainError(res.status, errorDetail(res.status, await res.text().catch(() => "")), "OpenAI");
    return parseResponse(await res.json());
  }

  private post(body: string) {
    return this.fetcher(URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}
