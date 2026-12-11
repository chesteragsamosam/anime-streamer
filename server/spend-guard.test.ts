import { test } from "node:test";
import assert from "node:assert/strict";
import { SpendBlocked, SpendGuard, spendBlock, type SpendContext } from "./spend-guard";
import { Gemini } from "./brain/gemini";
import { ElevenLabsClient } from "./tts/elevenlabs";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
const VOICE_URL = "https://api.elevenlabs.io/v1/text-to-speech/voice-1/with-timestamps?output_format=mp3_44100_128";
const CREDITS_URL = "https://api.elevenlabs.io/v1/user/subscription";

/** A guard as a real program has it (not in test mode), with a fake network that counts. */
function rig() {
  const guard = new SpendGuard(false);
  const sent: string[] = [];
  const base = (async (input: Parameters<typeof fetch>[0]) => {
    sent.push(String(input));
    return new Response("{}");
  }) as typeof fetch;
  return { guard, sent, gemini: guard.fetch("gemini", base), voice: guard.fetch("elevenlabs", base) };
}

test("spend guard: nothing paid goes out until the program is allowed to spend", async () => {
  const r = rig();
  await assert.rejects(r.gemini(GEMINI_URL), SpendBlocked);
  await assert.rejects(r.voice(VOICE_URL), /ElevenLabs is off: nothing allowed this program to spend/);
  assert.deepEqual(r.sent, []);
  // Free calls (the credits check) aren't stopped.
  await r.voice(CREDITS_URL);
  assert.deepEqual(r.sent, [CREDITS_URL]);

  r.guard.allow();
  await r.gemini(GEMINI_URL);
  await r.voice(VOICE_URL);
  assert.equal(r.guard.calls("gemini"), 1);
  assert.equal(r.guard.calls("elevenlabs"), 1);
});

test("spend guard: a script's planned number of calls is the most it can make", async () => {
  const r = rig();
  r.guard.allow({ gemini: 2 });
  await r.gemini(GEMINI_URL);
  await r.gemini(GEMINI_URL);
  await assert.rejects(r.gemini(GEMINI_URL), /limit of 2 paid calls is used up/);
  assert.equal(r.sent.length, 2);
  assert.equal(r.guard.calls("gemini"), 2, "a blocked call isn't counted");
});

test("spend guard: 'No paid calls' stops everything until it's off; a locked run stays locked", async () => {
  const r = rig();
  r.guard.allow();
  r.guard.pause(true);
  await assert.rejects(r.gemini(GEMINI_URL), /"No paid calls" is on/);
  await assert.rejects(r.voice(VOICE_URL), /"No paid calls" is on/);
  r.guard.pause(false);
  await r.gemini(GEMINI_URL);
  assert.equal(r.sent.length, 1);

  const locked = rig();
  locked.guard.lock("started from Claude Code's shell");
  locked.guard.pause(false);
  await assert.rejects(locked.gemini(GEMINI_URL), /started from Claude Code's shell/);
  assert.equal(locked.guard.blockedBecause(), "started from Claude Code's shell");
});

test("spend guard: tests never spend, even when allowed", async () => {
  const guard = new SpendGuard(); // node --test sets NODE_TEST_CONTEXT
  guard.allow();
  assert.match(guard.blockedBecause()!, /tests never make paid calls/);
});

test("spend guard: the real Gemini and ElevenLabs clients can't reach the network from a test", async () => {
  // No fake fetch given: the default goes through the guard, which refuses before anything is sent.
  await assert.rejects(new Gemini("key", "gemini-3.5-flash-lite").line("sys", "hi"), SpendBlocked);
  await assert.rejects(new ElevenLabsClient("key").synthesize({ script: "Hi", voiceId: "v", modelId: "eleven_v4" }), SpendBlocked);
});

test("spend guard: who may spend", () => {
  const ctx = (over: Partial<SpendContext>): SpendContext => ({ argv: ["node", "x.ts"], env: {}, tty: false, ...over });
  // Your stream, started by you (a terminal, a shortcut, a process manager): yes.
  assert.equal(spendBlock("server", ctx({})), null);
  // Started by Claude Code (or another assistant) to test something: no, unless --spend.
  assert.match(spendBlock("server", ctx({ env: { CLAUDECODE: "1" } }))!, /Claude Code/);
  assert.match(spendBlock("script", ctx({ env: { AI_AGENT: "x" }, tty: true }))!, /Claude Code/);
  assert.equal(spendBlock("server", ctx({ env: { CLAUDECODE: "1" }, argv: ["node", "x.ts", "--spend"] })), null);
  // A script: yes at your terminal, no from a pipe or a scheduler without --spend.
  assert.equal(spendBlock("script", ctx({ tty: true })), null);
  assert.match(spendBlock("script", ctx({}))!, /isn't running in a terminal/);
  assert.equal(spendBlock("script", ctx({ argv: ["node", "x.ts", "--spend"] })), null);
});
