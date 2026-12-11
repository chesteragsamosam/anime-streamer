import { test } from "node:test";
import assert from "node:assert/strict";
import { creditsCharged, ElevenLabsClient, ElevenLabsError, isMissingPermission } from "./elevenlabs";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("sends the script with timestamps and turns the answer into audio + ms timing", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const fake = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return json(200, {
      audio_base64: Buffer.from("mp3-bytes").toString("base64"),
      alignment: { characters: ["H", "i"], character_start_times_seconds: [0, 0.25], character_end_times_seconds: [0.25, 0.6] },
    });
  }) as unknown as typeof fetch;

  const out = await new ElevenLabsClient("key-123", fake).synthesize({ script: "[excited] Hi", voiceId: "voice/1", modelId: "eleven_v4" });
  assert.equal(out.audio.toString(), "mp3-bytes");
  assert.deepEqual(out.alignment, { chars: ["H", "i"], startsMs: [0, 250], endsMs: [250, 600] });
  assert.equal(out.durationMs, 600);

  assert.ok(seen);
  const { url, init } = seen as { url: string; init: RequestInit };
  assert.equal(url, "https://api.elevenlabs.io/v1/text-to-speech/voice%2F1/with-timestamps?output_format=mp3_44100_128");
  assert.equal((init.headers as Record<string, string>)["xi-api-key"], "key-123");
  assert.deepEqual(JSON.parse(String(init.body)), { text: "[excited] Hi", model_id: "eleven_v4" });
});

test("errors say what went wrong", async () => {
  const fake = (async () => json(401, { detail: { status: "invalid_api_key", message: "Invalid API key" } })) as unknown as typeof fetch;
  await assert.rejects(new ElevenLabsClient("bad", fake).synthesize({ script: "x", voiceId: "v", modelId: "m" }), /ElevenLabs 401: Invalid API key/);

  const quota = (async () => new Response("nope", { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(new ElevenLabsClient("k", quota).synthesize({ script: "x", voiceId: "v", modelId: "m" }), /429: too many requests/);

  const offline = (async () => {
    throw new Error("ECONNREFUSED");
  }) as unknown as typeof fetch;
  await assert.rejects(new ElevenLabsClient("k", offline).synthesize({ script: "x", voiceId: "v", modelId: "m" }), /Couldn't reach ElevenLabs: ECONNREFUSED/);
});

test("the cost of a line comes from the response headers", () => {
  assert.equal(creditsCharged(new Headers({ "character-cost": "87" })), 87);
  assert.equal(creditsCharged(new Headers({ "x-character-count": "12" })), 12);
  assert.equal(creditsCharged(new Headers()), null);
  assert.equal(creditsCharged(new Headers({ "character-cost": "" })), null);
});

test("reads the credit balance, and tells a missing permission from a bad key", async () => {
  let url = "";
  const fake = (async (u: string) => {
    url = u;
    return json(200, { tier: "creator", character_count: 1200, character_limit: 100000, next_character_count_reset_unix: 1800000000 });
  }) as unknown as typeof fetch;
  assert.deepEqual(await new ElevenLabsClient("k", fake).account(), { tier: "creator", used: 1200, limit: 100000, resetsAt: 1800000000000 });
  assert.equal(url, "https://api.elevenlabs.io/v1/user/subscription");

  // What ElevenLabs really answers for a key without User → Read.
  const noRead = (async () =>
    json(401, { detail: { status: "missing_permissions", message: "The API key you used is missing the permission user_read to execute this operation." } })) as unknown as typeof fetch;
  const err = await new ElevenLabsClient("k", noRead).account().catch((e: unknown) => e);
  assert.ok(err instanceof ElevenLabsError);
  assert.equal(isMissingPermission(err), true);
  assert.equal(isMissingPermission(new ElevenLabsError("ElevenLabs 401: Invalid API key", 401)), false);
});
