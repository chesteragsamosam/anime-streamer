import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Speech } from "../../shared/types";
import type { VoiceUsage } from "../../shared/voice";
import { VoiceLibrary } from "./library";
import { Voice, type VoiceDeps } from "./voice";
import type { SynthesisRequest } from "./elevenlabs";
import { SpendBlocked } from "../spend-guard";

function setup(over: Partial<VoiceDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "voice-lib-"));
  const calls: SynthesisRequest[] = [];
  const usage: VoiceUsage[] = [];
  const logs: string[] = [];
  const client = {
    synthesize: async (req: SynthesisRequest) => {
      calls.push(req);
      const chars = Array.from(req.script);
      return {
        audio: Buffer.from(`audio:${req.script}`),
        alignment: { chars, startsMs: chars.map((_, i) => i * 50), endsMs: chars.map((_, i) => i * 50 + 50) },
        durationMs: chars.length * 50,
        // Like eleven_v4: one credit per character sent.
        credits: chars.length,
      };
    },
  };
  const voice = new Voice({
    client,
    library: new VoiceLibrary(dir),
    voiceId: "voice-1",
    modelId: "eleven_v4",
    budget: 0,
    onUsage: (u) => usage.push(u),
    onStatus: () => {},
    onLibrary: () => {},
    log: (_level, m) => logs.push(m),
    ...over,
  });
  return { dir, voice, calls, usage, logs, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const speech = (over: Partial<Speech>): Speech => ({ id: "s1", text: "Hi", emotion: "neutral", source: "admin", createdAt: 0, ...over });

test("a voiced line is saved as an MP3 + JSON with its full timing", async () => {
  const t = setup();
  try {
    const { clip, reused } = await t.voice.generate("Sac sac sac! [laughs]", "happy");
    assert.equal(reused, false);
    assert.equal(t.calls[0].script, "[cheerfully] Sac sac sac! [laughs]");
    assert.equal(clip.text, "Sac sac sac!");
    assert.equal(readFileSync(join(t.dir, `${clip.id}.mp3`), "utf8"), "audio:[cheerfully] Sac sac sac! [laughs]");
    const stored = JSON.parse(readFileSync(join(t.dir, `${clip.id}.json`), "utf8"));
    assert.equal(stored.script, "[cheerfully] Sac sac sac! [laughs]");
    // Tag times are kept: they drive the laugh animation and the face changes.
    assert.equal(stored.alignment.chars.join(""), "[cheerfully] Sac sac sac! [laughs]");
    assert.equal(t.voice.usage().charsUsed, clip.chars);
    // A fresh library (server restart) finds it again.
    assert.equal(new VoiceLibrary(t.dir).get(clip.id)?.text, "Sac sac sac!");
  } finally {
    t.cleanup();
  }
});

test("the same line is never paid for twice", async () => {
  const t = setup();
  try {
    const a = await t.voice.generate("[whispers] gg", "neutral");
    const b = await t.voice.generate("[whispers]  gg", "neutral");
    assert.equal(b.reused, true);
    assert.equal(b.clip.id, a.clip.id);
    assert.equal(t.calls.length, 1);
  } finally {
    t.cleanup();
  }
});

test("the session budget stops new lines but not saved ones", async () => {
  const t = setup({ budget: 30 });
  try {
    await t.voice.generate("[excited] twenty-ish chars", "neutral");
    await assert.rejects(t.voice.generate("one more line please", "neutral"), /budget reached/);
    assert.equal((await t.voice.generate("[excited] twenty-ish chars", "neutral")).reused, true);
  } finally {
    t.cleanup();
  }
});

test("prepare plays saved clips for free and falls back to no audio on errors", async () => {
  const t = setup();
  try {
    const { clip } = await t.voice.generate("Replay me", "smug");
    const replay = await t.voice.prepare(speech({ text: "Replay me", clipId: clip.id }));
    assert.equal(replay?.audioUrl, `/voice/${clip.id}.mp3`);
    assert.equal(t.calls.length, 1);
    assert.equal(new VoiceLibrary(t.dir).get(clip.id)?.replays, 1);

    const failing = setup({
      client: {
        synthesize: async () => {
          throw new Error("ElevenLabs 402: out of credits");
        },
      },
    });
    try {
      assert.equal(await failing.voice.prepare(speech({ text: "Hi" })), null);
      assert.match(failing.logs[0], /402/);
    } finally {
      failing.cleanup();
    }
  } finally {
    t.cleanup();
  }
});

test("no key or voice: lines play without audio, nothing is called", async () => {
  const t = setup({ client: null });
  try {
    assert.equal(await t.voice.prepare(speech({})), null);
    await assert.rejects(t.voice.generate("Hi", "neutral"), /isn't set up/);
  } finally {
    t.cleanup();
  }
});

test("deleting a clip removes both files", async () => {
  const t = setup();
  try {
    const { clip } = await t.voice.generate("bye", "sad");
    t.voice.remove(clip.id);
    assert.ok(!existsSync(join(t.dir, `${clip.id}.mp3`)));
    assert.ok(!existsSync(join(t.dir, `${clip.id}.json`)));
    assert.equal(t.voice.clips().length, 0);
  } finally {
    t.cleanup();
  }
});

test("an MP3 from elsewhere is imported once, free, with its words as the subtitle", async () => {
  const t = setup({ client: null });
  try {
    const mp3 = Buffer.alloc(417 * 40);
    for (let k = 0; k < 40; k++) mp3.set([0xff, 0xfb, 0x90, 0x64], k * 417);
    const a = t.voice.import(mp3, "[excited] Sac sac sac! [laughs]", "happy");
    assert.equal(a.reused, false);
    assert.equal(a.clip.text, "Sac sac sac!");
    assert.equal(a.clip.script, "[excited] Sac sac sac! [laughs]");
    assert.equal(a.clip.modelId, "imported");
    assert.equal(a.clip.chars, 0);
    assert.equal(a.clip.durationMs, 1045);
    assert.equal(t.voice.import(mp3, "a different name", "sad").reused, true);
    // Read back from disk (server restart): still free.
    assert.equal(new VoiceLibrary(t.dir).get(a.clip.id)?.chars, 0);
    assert.throws(() => t.voice.import(Buffer.from("not audio"), "hi", "neutral"), /MP3/);
    // Imported clips replay like any other.
    assert.equal((await t.voice.prepare(speech({ clipId: a.clip.id })))?.durationMs, 1045);
  } finally {
    t.cleanup();
  }
});

test("each clip records what it cost, and the session adds it up", async () => {
  const t = setup();
  try {
    const { clip } = await t.voice.generate("[excited] Hi!", "happy");
    assert.equal(clip.credits, "[excited] Hi!".length);
    assert.equal(new VoiceLibrary(t.dir).get(clip.id)?.credits, clip.credits, "the cost is saved with the clip");
    // A repeat is free: nothing more is spent.
    await t.voice.generate("[excited] Hi!", "happy");
    assert.equal(t.voice.usage().creditsUsed, clip.credits);
    // One orange slice for the paid line, none for the free repeat.
    assert.deepEqual(
      t.voice.usage().spends.map(({ credits, text, estimated }) => ({ credits, text, estimated })),
      [{ credits: clip.credits, text: "Hi!", estimated: undefined }],
    );
  } finally {
    t.cleanup();
  }
});

test("the credit balance shows, or says why it can't", async () => {
  const account = async () => ({ tier: "creator", used: 1200, limit: 100_000, resetsAt: 1_800_000_000_000 });
  const ok = setup({ client: { synthesize: async () => { throw new Error("unused"); }, account } });
  try {
    await ok.voice.refreshAccount();
    const a = ok.voice.usage().account;
    assert.ok(a?.ok);
    assert.equal(a.limit - a.used, 98_800);
    assert.equal(ok.usage.at(-1)?.account?.ok, true, "the dashboard hears about it");
  } finally {
    ok.cleanup();
  }

  const { ElevenLabsError } = await import("./elevenlabs");
  const denied = setup({
    client: {
      synthesize: async () => { throw new Error("unused"); },
      account: async () => {
        throw new ElevenLabsError("ElevenLabs 401: The API key you used is missing the permission user_read to execute this operation.", 401);
      },
    },
  });
  try {
    await denied.voice.refreshAccount();
    const a = denied.voice.usage().account;
    assert.ok(a && !a.ok);
    assert.equal(a.needsPermission, true);
  } finally {
    denied.cleanup();
  }
});

test("paid calls off (spend-guard.ts): saved clips still play, new lines go out as subtitles, said once", async () => {
  let off = true;
  const t = setup();
  const saved = await t.voice.generate("Saved before", "neutral");
  const real = (t.voice as unknown as { deps: VoiceDeps }).deps.client!;
  (t.voice as unknown as { deps: VoiceDeps }).deps.client = {
    synthesize: async (req, signal) => {
      if (off) throw new SpendBlocked("elevenlabs", `ElevenLabs is off: "No paid calls" is on in the control room`);
      return real.synthesize(req, signal);
    },
  };
  try {
    assert.equal((await t.voice.prepare(speech({ text: "Saved before" })))?.clipId, saved.clip.id);
    assert.equal(await t.voice.prepare(speech({ text: "Brand new" })), null);
    assert.equal(await t.voice.prepare(speech({ text: "Another new one" })), null);
    assert.equal(t.logs.filter((m) => /No paid calls/.test(m)).length, 1, "said once, not for every line");
    off = false;
    assert.ok(await t.voice.prepare(speech({ text: "Brand new" })), "back on: voiced again");
  } finally {
    t.cleanup();
  }
});
