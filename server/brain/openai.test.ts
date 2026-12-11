import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenAIBrain, generationFor, isReasoning, parseResponse, requestBody } from "./openai";
import { BrainError, brainErrorText } from "./llm";
import { GeminiError } from "./gemini";
import { SpendBlocked, SpendGuard } from "../spend-guard";

/** A Responses API answer with `text` as the model's output. */
const answer = (text: string, extra: Record<string, unknown> = {}) => ({
  status: "completed",
  output: [
    { type: "reasoning", summary: [] },
    { type: "message", content: [{ type: "output_text", text }] },
  ],
  usage: { input_tokens: 120, output_tokens: 30 },
  ...extra,
});

test("openai: reasoning models get an effort and no temperature; others a temperature", () => {
  assert.ok(isReasoning("gpt-5.4-mini"));
  assert.ok(isReasoning("o4-mini"));
  assert.ok(!isReasoning("gpt-4.1-mini"));
  assert.deepEqual(generationFor("gpt-5.4-mini"), { max_output_tokens: 2048, reasoning: { effort: "low" } });
  assert.deepEqual(generationFor("gpt-5.4-mini", "diary"), { max_output_tokens: 8192, reasoning: { effort: "medium" } });
  assert.deepEqual(generationFor("gpt-4.1-mini"), { max_output_tokens: 2048, temperature: 1 });
  assert.deepEqual(generationFor("gpt-4.1-mini", "rewrite"), { max_output_tokens: 2048, temperature: 0.7 });
});

test("openai: the request asks for strict { text, emotion } JSON, with the persona as instructions, not stored", () => {
  const body = requestBody("persona", "chat says hi", "gpt-5.4-mini");
  assert.equal(body.instructions, "persona");
  assert.equal(body.input, "chat says hi");
  assert.equal(body.store, false);
  assert.equal(body.text.format.type, "json_schema");
  assert.equal(body.text.format.strict, true);
  assert.deepEqual(body.text.format.schema.required, ["text", "emotion"]);
});

test("openai: parses a line and its usage; anything unusable is { ok: false }", () => {
  const ok = parseResponse(answer('{"text":"Sac sac sac!","emotion":"happy"}'));
  assert.deepEqual(ok, { ok: true, line: { text: "Sac sac sac!", emotion: "happy" }, usage: { tokensIn: 120, tokensOut: 30 } });
  const odd = parseResponse(answer('{"text":"Hm.","emotion":"furious-ish"}'));
  assert.equal(odd.ok && odd.line.emotion, "neutral");

  const cut = parseResponse({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] });
  assert.equal(cut.ok ? null : cut.reason, "stopped: max_output_tokens");
  const refused = parseResponse({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] });
  assert.equal(refused.ok ? null : refused.reason, "refused");
  assert.equal((parseResponse(answer("not json")) as { reason: string }).reason, "answer wasn't JSON");
  assert.equal((parseResponse(answer('{"text":"  ","emotion":"happy"}')) as { reason: string }).reason, "empty line");
  assert.equal((parseResponse({}) as { reason: string }).reason, "no answer");
});

test("OpenAIBrain.line: posts to the Responses API with a bearer key; an HTTP error throws its message", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const ok = new OpenAIBrain("KEY", "gpt-5.4-mini", (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify(answer('{"text":"Yo!","emotion":"happy"}')));
  }) as unknown as typeof fetch);
  const r = await ok.line("s", "p");
  assert.equal(r.ok && r.line.text, "Yo!");
  assert.equal(seen!.url, "https://api.openai.com/v1/responses");
  assert.equal((seen!.init.headers as Record<string, string>).Authorization, "Bearer KEY");
  assert.equal(JSON.parse(String(seen!.init.body)).model, "gpt-5.4-mini");

  const bad = new OpenAIBrain("KEY", "m", (async () => new Response(JSON.stringify({ error: { message: "Incorrect API key provided." } }), { status: 401 })) as typeof fetch);
  await assert.rejects(bad.line("s", "p"), (e: unknown) => e instanceof BrainError && e.status === 401 && e.provider === "OpenAI" && /Incorrect API key/.test(e.message));
});

test("OpenAIBrain: asks once more after a 503, never after a 429; errors name OpenAI", async () => {
  let n = 0;
  const busyOnce = new OpenAIBrain("KEY", "m", (async () => (++n === 1 ? new Response("{}", { status: 503 }) : new Response(JSON.stringify(answer('{"text":"Yo!","emotion":"happy"}'))))) as typeof fetch, 0);
  assert.equal((await busyOnce.line("s", "p")).ok, true);
  assert.equal(n, 2);

  let k = 0;
  const limited = new OpenAIBrain("KEY", "m", (async () => (k++, new Response("{}", { status: 429 }))) as typeof fetch, 0);
  const err = await limited.line("s", "p").catch((e: unknown) => e);
  assert.equal(k, 1);
  assert.ok(err instanceof GeminiError, "the brain code catches one error class for both providers");
  assert.match(brainErrorText(err), /Rate limited by OpenAI \(429\)/);
});

test("spend guard: an OpenAI call is paid, and blocked until allowed", async () => {
  const guard = new SpendGuard(false);
  const sent: string[] = [];
  const f = guard.fetch("openai", (async (input: Parameters<typeof fetch>[0]) => (sent.push(String(input)), new Response(JSON.stringify(answer('{"text":"Hi","emotion":"happy"}'))))) as typeof fetch);
  const brain = new OpenAIBrain("KEY", "gpt-5.4-mini", f, 0);
  await assert.rejects(brain.line("s", "p"), SpendBlocked);
  assert.deepEqual(sent, []);
  guard.allow({ openai: 1 });
  assert.equal((await brain.line("s", "p")).ok, true);
  await assert.rejects(brain.line("s", "p"), /limit of 1 paid calls/);
  assert.equal(guard.calls("openai"), 1);
});

// ── Switching brains from the control room ─────────────────

import { BrainSwitch, type BrainModel, type BrainPick } from "./llm";
import { defaultBrainSettings, mergeBrainSettings } from "../../shared/brain";

/** A fake client per provider that says who it is. */
const fake = (provider: string) => (model: string): BrainModel => ({
  model,
  line: async () => ({ ok: true, line: { text: `${provider}:${model}`, emotion: "happy" }, usage: { tokensIn: 0, tokensOut: 0 } }),
});
const said = async (b: BrainModel) => {
  const r = await b.line("s", "p");
  return r.ok ? r.line.text : null;
};

test("BrainSwitch: follows the control room's pick live, with .env as the default", async () => {
  let pick: BrainPick = {};
  const made: string[] = [];
  const make = (p: string) => (m: string) => (made.push(`${p}:${m}`), fake(p)(m));
  const sw = new BrainSwitch({ gemini: make("gemini"), openai: make("openai") }, { provider: "gemini", gemini: "gemini-2.5-flash", openai: "gpt-5.4-mini" }, () => pick);

  assert.equal(await said(sw), "gemini:gemini-2.5-flash");
  assert.equal(sw.name, "Gemini");
  pick = { provider: "openai" };
  assert.equal(await said(sw), "openai:gpt-5.4-mini");
  assert.equal(sw.name, "OpenAI");
  pick = { provider: "openai", openaiModel: "gpt-5.4-nano", geminiModel: "gemini-3-flash" };
  assert.equal(sw.model, "gpt-5.4-nano");
  assert.equal(await said(sw), "openai:gpt-5.4-nano");
  await said(sw);
  assert.equal(made.length, 3, "a client is made once per pick, not per line");
  pick = { ...pick, provider: "gemini" };
  assert.equal(await said(sw), "gemini:gemini-3-flash");
});

test("BrainSwitch: a provider without a key can't answer: the one with a key does", async () => {
  const sw = new BrainSwitch({ gemini: null, openai: fake("openai") }, { provider: "gemini", gemini: "gemini-2.5-flash", openai: "gpt-5.4-mini" }, () => ({ provider: "gemini" }));
  assert.equal(sw.provider, "openai");
  assert.equal(await said(sw), "openai:gpt-5.4-mini");
});

test("brain settings: provider and model are kept when valid; empty goes back to .env", () => {
  const base = defaultBrainSettings();
  const m = mergeBrainSettings(base, { provider: "openai", openaiModel: "  gpt-5.4-nano ", geminiModel: "bad model; rm -rf" });
  assert.equal(m.provider, "openai");
  assert.equal(m.openaiModel, "gpt-5.4-nano");
  assert.equal(m.geminiModel, undefined, "junk isn't a model name");
  assert.equal(mergeBrainSettings(m, { provider: "claude" }).provider, "openai", "unknown providers are ignored");
  assert.equal("openaiModel" in mergeBrainSettings(m, { openaiModel: "" }), false, "empty: back to OPENAI_MODEL");
  assert.equal(mergeBrainSettings(m, {}).openaiModel, "gpt-5.4-nano");
});
