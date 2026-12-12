import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE } from "../../shared/dialogue";
import { defaultBrainSettings } from "../../shared/brain";
import type { BrainView, Emotion, StreamState } from "../../shared/types";
import { GeminiError, type GeminiResult } from "./gemini";
import { BrainTalk, REST_MS, describeMoment, talkPrompt, talkSystem, type BrainTalkDeps } from "./talk";

const line = (id: string) => DIALOGUE.find((l) => l.id === id)!;

function state(ownTalk: "off" | "scripted" | "brain" = "brain"): StreamState {
  return {
    game: null,
    chat: [],
    record: { wins: 0, losses: 0, draws: 0 },
    bot: { lobby: { kind: "waiting" } },
    viewerQueue: { entries: [] },
    brain: { settings: { ...defaultBrainSettings(), ownTalk, ownTalkGapSec: 20 }, model: "m", calls: 0, tokensIn: 0, tokensOut: 0, dropped: 0, thinking: false },
  } as unknown as StreamState;
}

test("the prompt names the moment and shows the script line as inspiration only", () => {
  const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
  const p = talkPrompt(state(), blunder, "game", 0);
  assert.match(p, /THE MOMENT/);
  assert.ok(p.includes(JSON.stringify(blunder.text)));
  assert.match(p, /don't copy it/);
  assert.match(p, /in one or two sentences\./, "a game moment at the default length");
  assert.match(describeMoment(line("funny_001"), "idle"), /break the silence/);
  const story = DIALOGUE.find((l) => l.category === "long_form")!;
  assert.ok(!talkPrompt(state(), story, "idle", 0).includes(story.text), "a story goes by its title, not its whole text");
  assert.match(talkSystem("## Who she is\n- Trixie"), /Talking on your own/);
});

test("how long she talks: game moments stay quick, the calm moments take the full length, invites stay short", () => {
  const at = (talkLength: "short" | "medium" | "long" | "story") => {
    const s = state();
    s.brain.settings.talkLength = talkLength;
    return s;
  };
  const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
  const story = DIALOGUE.find((l) => l.category === "long_form")!;
  const musing = DIALOGUE.find((l) => l.group === "muse_tense")!;
  const invite = DIALOGUE.find((l) => l.trigger === "grow_member_invite")!;
  assert.match(talkPrompt(at("short"), story, "idle", 0), /one or two short sentences/);
  assert.match(talkPrompt(at("long"), story, "idle", 0), /full paragraph/);
  assert.match(talkPrompt(at("story"), story, "idle", 0), /150 to 250 words of conversational rambling.*No introduction.*gather around/);
  assert.match(talkPrompt(at("story"), musing, "game", 0), /150 to 250 words/, "thinking out loud is a calm moment");
  assert.match(talkPrompt(at("story"), blunder, "game", 0), /two or three sentences \(the board comes first/);
  assert.match(talkPrompt(at("story"), invite, "idle", 0), /two to four sentences/, "an invite, not a speech");
  assert.match(talkPrompt(at("short"), invite, "idle", 0), /one or two short sentences/);
  const old = state();
  delete (old.brain.settings as { talkLength?: unknown }).talkLength;
  assert.match(talkPrompt(old, story, "idle", 0), /two to four sentences/, "saved before the setting: medium");
});

function setup(answer: () => Promise<GeminiResult>, over: { busy?: boolean; ownTalk?: "off" | "scripted" | "brain"; deps?: Partial<BrainTalkDeps> } = {}) {
  let now = 100_000;
  let calls = 0;
  const s = state(over.ownTalk);
  const said: { text: string; emotion: Emotion; filler?: string }[] = [];
  const t = new BrainTalk({
    gemini: {
      model: "m",
      line: () => {
        calls++;
        return answer();
      },
    },
    system: "sys",
    state: () => s,
    busy: () => over.busy ?? false,
    say: (l) => said.push(l),
    patch: (p: Partial<BrainView>) => Object.assign(s.brain, p),
    service: () => {},
    log: { info: () => {}, warn: () => {} },
    now: () => now,
    ...over.deps,
  });
  return { t, s, said, calls: () => calls, wait: (ms: number) => (now += ms) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const usage = { tokensIn: 10, tokensOut: 5 };

test("Gemini writes the line, one at a time and at least the gap apart", async () => {
  const r = setup(async () => ({ ok: true, line: { text: "[excited] Wait, that was a gift?", emotion: "shocked" }, usage }));
  assert.equal(r.t.write(line("funny_001"), "idle"), true);
  assert.equal(r.t.write(line("funny_002"), "idle"), false, "still writing");
  await settle();
  assert.deepEqual(r.said, [{ text: "[excited] Wait, that was a gift?", emotion: "shocked", filler: "idle" }], "breaking the silence is filler");
  assert.equal(r.s.brain.calls, 1);
  assert.equal(r.t.write(line("funny_002"), "idle"), false, "within the gap");
  r.wait(20_000);
  assert.equal(r.t.write(line("funny_002"), "idle"), true);
});

test("nothing while one of her Gemini lines waits; nothing usable or switched off is dropped", async () => {
  const busy = setup(async () => ({ ok: true, line: { text: "Hi!", emotion: "happy" }, usage }), { busy: true });
  assert.equal(busy.t.write(line("funny_001"), "idle"), false);
  assert.equal(busy.calls(), 0);

  const blocked = setup(async () => ({ ok: false, reason: "blocked", usage }));
  blocked.t.write(line("funny_001"), "idle");
  await settle();
  assert.equal(blocked.said.length, 0);
  assert.equal(blocked.s.brain.dropped, 1);

  const switched = setup(async () => ({ ok: true, line: { text: "Hi!", emotion: "happy" }, usage }), { ownTalk: "scripted" });
  switched.t.write(line("funny_001"), "idle");
  await settle();
  assert.equal(switched.said.length, 0, "switched away from brain while Gemini wrote");
});

test("a game line that comes back late is dropped", async () => {
  let release!: () => void;
  const r = setup(() => new Promise((done) => (release = () => done({ ok: true, line: { text: "Nice move!", emotion: "happy" }, usage }))));
  r.t.write(DIALOGUE.find((l) => l.trigger === "trixie_blunder")!, "game");
  r.wait(16_000);
  release();
  await settle();
  assert.equal(r.said.length, 0);
});

test("a big moment doesn't wait out the gap left by small talk", async () => {
  const r = setup(async () => ({ ok: true, line: { text: "Hmm.", emotion: "thinking" }, usage }));
  const feeling = DIALOGUE.find((l) => l.trigger?.startsWith("feel_"))!;
  const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
  assert.ok(blunder.priority >= 75 && feeling.priority < 75);
  assert.equal(r.t.write(feeling, "game"), true);
  await settle();
  assert.equal(r.said[0].filler, "feeling");
  r.wait(5_000);
  assert.equal(r.t.write(feeling, "game"), false, "small talk waits out the gap");
  assert.equal(r.t.write(blunder, "game"), true, "the blunder doesn't");
  await settle();
  assert.equal(r.said[1].filler, undefined, "a game comment isn't filler");
});

test("she may name one viewer and is told not to repeat herself", () => {
  const sys = talkSystem("## Who she is\n- Trixie");
  assert.doesNotMatch(sys, /don't name a chatter/);
  assert.match(sys, /You may name one viewer/);
  assert.match(sys, /\(unread\) messages\? Answer one of them/);
  assert.match(sys, /nothing from "What you said lately" again/);
});

test("when Gemini fails the script line is said instead, while the moment is fresh", async () => {
  const fell: string[] = [];
  const read: number[] = [];
  const deps = { fallback: (l: { id: string }, src: string) => fell.push(`${l.id}|${src}`), read: (at: number) => read.push(at) };
  const failing = setup(async () => Promise.reject(new GeminiError(500, "500: oops")), { deps });
  failing.t.write(line("funny_001"), "idle");
  await settle();
  assert.deepEqual(fell, ["funny_001|idle"]);
  assert.deepEqual(read, []);

  const empty = setup(async () => ({ ok: false, reason: "empty line", usage }), { deps });
  empty.t.write(line("funny_002"), "idle");
  await settle();
  assert.deepEqual(fell.at(-1), "funny_002|idle");

  // Too late for a game moment, or switched away from Gemini: nothing.
  let release!: () => void;
  const slow = setup(() => new Promise((_, no) => (release = () => no(new GeminiError(500, "500: oops")))), { deps });
  const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
  slow.t.write(blunder, "game");
  slow.wait(16_000);
  release();
  await settle();
  assert.equal(fell.length, 2);

  const ok = setup(async () => ({ ok: true, line: { text: "Hi!", emotion: "happy" }, usage }), { deps });
  ok.t.write(line("funny_001"), "idle");
  await settle();
  assert.deepEqual(read, [100_000], "a line she'll use counts as reading chat");
});

test("after a rate limit Gemini rests a minute and the script lines play as written", async () => {
  const fell: string[] = [];
  const r = setup(async () => Promise.reject(new GeminiError(429, "429: quota")), { deps: { fallback: (l) => fell.push(l.id) } });
  r.t.write(line("funny_001"), "idle");
  await settle();
  assert.equal(r.calls(), 1);
  r.wait(20_000);
  assert.equal(r.t.write(line("funny_002"), "idle"), true);
  assert.equal(r.calls(), 1, "Gemini isn't asked while resting");
  assert.deepEqual(fell, ["funny_001", "funny_002"]);
  assert.equal(r.t.write(line("funny_003"), "idle"), false, "the gap still applies");
  r.wait(REST_MS);
  r.t.write(line("funny_003"), "idle");
  await settle();
  assert.equal(r.calls(), 2);
});

test("breaking the silence gets the news since her last line; a game moment doesn't", async () => {
  const prompts: string[] = [];
  const r = setup(async () => ({ ok: true, line: { text: "Hi!", emotion: "happy" }, usage }), {
    deps: { news: () => ['Cy said "gg", and nobody answered'] },
  });
  (r.t as unknown as { deps: BrainTalkDeps }).deps.gemini = {
    model: "m",
    line: async (_s: string, p: string) => (prompts.push(p), { ok: true, line: { text: "Hi!", emotion: "happy" }, usage }),
  };
  r.t.write(line("funny_001"), "idle");
  await settle();
  r.wait(20_000);
  r.t.write(DIALOGUE.find((l) => l.trigger === "trixie_blunder")!, "game");
  await settle();
  assert.match(prompts[0], /SINCE YOUR LAST LINE[^\n]*\n- Cy said "gg", and nobody answered\nPick one of these up/);
  assert.doesNotMatch(prompts[1], /SINCE YOUR LAST LINE/);
  assert.doesNotMatch(talkPrompt(state(), line("funny_001"), "idle", 0), /SINCE YOUR LAST LINE/);
});

test("with paid calls off (spend-guard.ts) Gemini isn't asked: the script lines play as written", async () => {
  const fell: string[] = [];
  let off: string | null = `"No paid calls" is on`;
  const r = setup(async () => ({ ok: true, line: { text: "Hi!", emotion: "happy" }, usage }), { deps: { fallback: (l) => fell.push(l.id), paidOff: () => off } });
  assert.equal(r.t.write(line("funny_001"), "idle"), true);
  await settle();
  assert.equal(r.calls(), 0);
  assert.deepEqual(fell, ["funny_001"]);
  off = null; // switched back on
  r.wait(60_000);
  r.t.write(line("funny_002"), "idle");
  await settle();
  assert.equal(r.calls(), 1);
});

test("a long talk is conversational: no storyteller intro, no calling chat over", () => {
  const s = state();
  s.brain.settings.talkLength = "story";
  const p = talkPrompt(s, DIALOGUE.find((l) => l.category === "long_form")!, "idle", 0);
  assert.match(p, /Start mid-thought, right in the topic, and open differently every time/);
  assert.match(talkSystem(""), /don't open by calling chat over/);
});

test("a game moment asks for chess culture by its group, and it goes in the request", async () => {
  const asks: { moments?: readonly string[] }[] = [];
  let prompt = "";
  const r = setup(
    async () => ({ ok: true, line: { text: "Botez Gambit, accepted. Ugh.", emotion: "sad" }, usage }),
    {
      deps: {
        culture: (ask) => {
          asks.push(ask);
          return "CHESS CULTURE (test)";
        },
      },
    },
  );
  const blunder = DIALOGUE.find((l) => l.trigger === "trixie_blunder")!;
  const gemini = r.t as unknown as { deps: { gemini: { line: (s: string, p: string) => Promise<GeminiResult> } } };
  const real = gemini.deps.gemini.line;
  gemini.deps.gemini.line = (s, p) => {
    prompt = p;
    return real(s, p);
  };
  r.t.write(blunder, "game");
  await settle();
  assert.deepEqual(asks[0].moments, [blunder.group]);
  assert.match(prompt, /CHESS CULTURE \(test\)\n\nSay something fresh/);
});

test("own talk changes only her words, preserving quotes and names", async () => {
  const text = '[happy] PawnStorm, “Pawns are the soul of chess.” My pawn agrees.';
  const r = setup(async () => ({ ok: true, line: { text, emotion: "happy" }, usage }));
  r.t.write(line("funny_001"), "idle");
  await settle();
  assert.equal(r.said[0].text, text.replace("My pawn", "My pawnie"));
});

test("a routine generated line that finishes in time trouble never reaches speech", async () => {
  const r = setup(async () => ({ ok: true, line: { text: "More coffee?", emotion: "happy" }, usage }));
  r.s.game = { id: "clock", status: "started", trixieColor: "white", turn: "black", clockAt: 0,
    moves: [], fen: "startpos", white: { name: "Trixie", clockMs: 20_000 }, black: { name: "Opp" } };
  assert.equal(r.t.write(line("funny_001"), "idle"), true);
  r.s.game.white.clockMs = 10_000;
  await settle();
  assert.deepEqual(r.said, []);
});
