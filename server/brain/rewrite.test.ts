import { test } from "node:test";
import assert from "node:assert/strict";
import type { BrainView, ServiceStatus, StreamState } from "../../shared/types";
import { defaultBrainSettings } from "../../shared/brain";
import { GeminiError, type GeminiResult } from "./gemini";
import { FREESTYLE_TOPICS, LENGTHS, MOODS, Rewriter, freestylePrompt, rewritePrompt, rewriteSystem, tidyDraft } from "./rewrite";

const PERSONA = "# Trixie: persona\n\nnotes for humans\n\n## Who she is\n- **Trixie**, loves sacrifices.\n\n## Hard rules\n- No slurs.";

function state(): StreamState {
  return {
    game: null,
    chat: [],
    record: { wins: 2, losses: 1, draws: 0 },
    bot: { lobby: { kind: "waiting" } },
    viewerQueue: { entries: [] },
    brain: { settings: defaultBrainSettings(), model: "gemini-2.5-flash", calls: 0, tokensIn: 0, tokensOut: 0, dropped: 0, thinking: false },
  } as unknown as StreamState;
}

test("the system prompt is her persona plus the rules for saying your notes", () => {
  const system = rewriteSystem(PERSONA);
  assert.ok(system.includes("## Who she is") && system.includes("loves sacrifices") && system.includes("No slurs"));
  assert.ok(!system.includes("notes for humans"), "only from 'Who she is' on");
  assert.match(system, /Fix grammar and spelling/);
  assert.match(system, /You don't have to follow the wording/);
  assert.match(system, /Facts come only from the note or from "What you know right now"/);
  assert.match(system, /"I", "me", "my"\s+in the note are YOU, Trixie/, "you write as her, in first person");
  assert.match(system, /never speak of someone asking you, a streamer, a note/);
  assert.ok(!system.includes("Answering chat"), "not the chat-reply rules");
});

test("the prompt carries your note as quoted data; the stream is left to what she knows", () => {
  const p = rewritePrompt('  tell chat\n thanks for the "raid" ');
  assert.ok(p.includes(JSON.stringify('tell chat thanks for the "raid"')));
  assert.doesNotMatch(p, /STREAM RIGHT NOW|Between games/);
  assert.match(p, /WHAT YOU WANT TO SAY \(your own words, rough: "I" is you\)/);
  assert.match(p, /as yourself, in first person/);
});

test("a mood you pick goes in the prompt and sets her face; none leaves both to her", async () => {
  assert.doesNotMatch(rewritePrompt("hi"), /MOOD/);
  const p = rewritePrompt("hi", "short", "smug");
  assert.ok(p.includes(`MOOD: smug: sound ${MOODS.smug}`));
  assert.match(p, /set "emotion" to "smug"/);

  const prompts: string[] = [];
  const r = new Rewriter({
    gemini: {
      model: "gemini-2.5-flash",
      line: async (_system: string, prompt: string) => {
        prompts.push(prompt);
        return { ok: true, line: { text: "Hi chat!", emotion: "happy" }, usage };
      },
    },
    system: "PERSONA",
    state,
    patch: () => {},
    service: () => {},
    log: { info: () => {}, warn: () => {} },
  });
  assert.deepEqual(await r.rewrite("say hi", "short", [], "sad"), { ok: true, text: "Hi chat!", emotion: "sad" }, "your mood wins over the brain's pick");
  assert.deepEqual(await r.rewrite("say hi", "short", []), { ok: true, text: "Hi chat!", emotion: "happy" });
  assert.match(prompts[0], /MOOD: sad/);
  assert.doesNotMatch(prompts[1], /MOOD/);
});

test("what you tick goes in the system prompt; ticking nothing adds nothing", async () => {
  const systems: string[] = [];
  const asked: (readonly string[])[] = [];
  const r = new Rewriter({
    gemini: {
      model: "gemini-2.5-flash",
      line: async (system: string) => {
        systems.push(system);
        return { ok: true, line: { text: "Hi chat!", emotion: "happy" }, usage };
      },
    },
    system: "PERSONA",
    state,
    patch: () => {},
    service: () => {},
    log: { info: () => {}, warn: () => {} },
    knowledge: (keys) => {
      asked.push(keys);
      return `KNOWS ${keys.join("+")}`;
    },
  });
  await r.rewrite("say hi", "short", ["ratings", "memory"]);
  await r.rewrite("say hi", "short");
  await r.rewrite("say hi", "short", []);
  assert.deepEqual(asked, [["ratings", "memory"], ["stream", "game"]]);
  assert.deepEqual(systems, ["PERSONA\n\nKNOWS ratings+memory", "PERSONA\n\nKNOWS stream+game", "PERSONA"]);
});

test("drafts are tidied for speech but never shortened", () => {
  assert.equal(tidyDraft("**Thank** you *giggles* so much 🎉!  [excited] Yay"), "Thank you so much ! [excited] Yay");
  // Names keep their parts; markdown underscores still go.
  assert.equal(tidyDraft("GG bishop_pair and magnus__fan, that was _wild_"), "GG bishop pair and magnus fan, that was wild");
  const long = "Thanks so much for the raid, everyone. ".repeat(80).trim();
  assert.equal(tidyDraft(long), long);
});

function setup(answer: () => Promise<GeminiResult>) {
  const s = state();
  const statuses: ServiceStatus[] = [];
  const r = new Rewriter({
    gemini: { model: "gemini-2.5-flash", line: () => answer() },
    system: rewriteSystem(PERSONA),
    state: () => s,
    patch: (p: Partial<BrainView>) => Object.assign(s.brain, p),
    service: (st) => statuses.push(st),
    log: { info: () => {}, warn: () => {} },
  });
  return { r, s, statuses };
}

const usage = { tokensIn: 300, tokensOut: 40 };
const errorOf = (res: unknown) => (res as { error: string }).error;

test("a note comes back as her draft (with audio tags and a face), and the tokens are counted", async () => {
  const { r, s, statuses } = setup(async () => ({ ok: true, line: { text: "[excited] Thank you for the raid, Magnus! Sac sac sac!", emotion: "happy" }, usage }));
  const res = await r.rewrite("tell chat thanks for the raid magnus");
  assert.deepEqual(res, { ok: true, text: "[excited] Thank you for the raid, Magnus! Sac sac sac!", emotion: "happy" });
  assert.equal(s.brain.calls, 1);
  assert.equal(s.brain.tokensIn, 300);
  assert.equal(statuses.at(-1)?.state, "ok");
});

test("nothing usable, no Gemini, an empty note or a failure: an error for the panel, nothing said", async () => {
  const blocked = setup(async () => ({ ok: false, reason: "blocked (SAFETY)", usage }));
  assert.match(errorOf(await blocked.r.rewrite("something")), /SAFETY/);

  const onlyTags = setup(async () => ({ ok: true, line: { text: "[laughs]", emotion: "happy" }, usage }));
  assert.equal((await onlyTags.r.rewrite("hi")).ok, false, "only audio tags, no words");

  const none = new Rewriter({ gemini: null, system: "", state, patch: () => {}, service: () => {}, log: { info: () => {}, warn: () => {} } });
  assert.match(errorOf(await none.rewrite("hi")), /GEMINI_API_KEY/);

  const ok = setup(async () => ({ ok: true, line: { text: "Hi!", emotion: "happy" }, usage }));
  assert.match(errorOf(await ok.r.rewrite("   ")), /Type what she should say/);

  const limited = setup(async () => {
    throw new GeminiError(429, "quota");
  });
  assert.match(errorOf(await limited.r.rewrite("hi")), /Rate limited/);
  assert.equal(limited.statuses.at(-1)?.state, "error");
});

test("one draft at a time", async () => {
  let release: (() => void) | null = null;
  const { r } = setup(() =>
    release === null
      ? new Promise((done) => {
          release = () => done({ ok: true, line: { text: "Hi chat!", emotion: "happy" }, usage });
        })
      : Promise.resolve({ ok: true, line: { text: "Hi again!", emotion: "happy" }, usage }),
  );
  const first = r.rewrite("say hi");
  assert.match(errorOf(await r.rewrite("say hi again")), /still writing/);
  release!();
  assert.equal((await first).ok, true);
  assert.equal((await r.rewrite("and again")).ok, true, "free again once the first is done");
});

// ── How long ──────────────────────────────────────────────

test("the prompt asks for the length you picked (medium when unsaid)", () => {
  assert.ok(rewritePrompt("say hi", "short").includes(`LENGTH: ${LENGTHS.short.rule}`));
  assert.ok(rewritePrompt("say hi", "long").includes(`LENGTH: ${LENGTHS.long.rule}`));
  assert.ok(rewritePrompt("say hi").includes(`LENGTH: ${LENGTHS.medium.rule}`));
  assert.match(LENGTHS.short.rule, /ONE sentence/);
  assert.match(LENGTHS.long.rule, /paragraph/);
  assert.ok(rewritePrompt("say hi", "story").includes(`LENGTH: ${LENGTHS.story.rule}`));
  assert.match(LENGTHS.story.rule, /150 to 250 words/);
  assert.doesNotMatch(rewriteSystem(PERSONA), /Never more than about 70 words/);
});

test("rewrite asks Gemini for the length, then keeps her answer whole even when it runs longer", async () => {
  let asked = "";
  const r = new Rewriter({
    gemini: {
      model: "gemini-2.5-flash",
      line: async (_system: string, prompt: string) => {
        asked = prompt;
        return { ok: true, line: { text: "[excited] Welcome in, raiders! Sac sac sac! Grab a seat.", emotion: "happy" }, usage };
      },
    },
    system: rewriteSystem(PERSONA),
    state,
    patch: () => {},
    service: () => {},
    log: { info: () => {}, warn: () => {} },
  });
  const res = await r.rewrite("welcome the raiders", "short");
  assert.ok(asked.includes(LENGTHS.short.rule));
  // Three sentences for "short": kept as she wrote it.
  assert.deepEqual(res, { ok: true, text: "[excited] Welcome in, raiders! Sac sac sac! Grab a seat.", emotion: "happy" });
});

test("Say something: she picks a topic from her persona, knows the chat, and doesn't repeat herself", async () => {
  const prompts: string[] = [];
  const knew: (readonly string[])[] = [];
  let chat: unknown[] = [];
  const r = new Rewriter({
    gemini: {
      model: "gemini-2.5-flash",
      line: async (_system: string, prompt: string) => {
        prompts.push(prompt);
        return { ok: true, line: { text: "Coffee time, chat!", emotion: "happy" }, usage };
      },
    },
    system: "PERSONA",
    state: () => ({ ...state(), chat }) as StreamState,
    patch: () => {},
    service: () => {},
    log: { info: () => {}, warn: () => {} },
    knowledge: (keys) => (knew.push(keys), ""),
    random: () => 0,
  });
  const first = await r.freestyle("short", ["stream"], "smug");
  assert.ok(first.ok);
  // No chat and no game: those two topics are skipped, so the first pick is her dream.
  assert.equal(first.ok && first.idea, "Her own idea: her dream");
  assert.equal(first.ok && first.emotion, "smug");
  assert.match(prompts[0], /^SAY SOMETHING TO CHAT, ON YOUR OWN/);
  assert.match(prompts[0], /TOPIC: Talk about your dream/);
  assert.match(prompts[0], /MOOD: smug/);
  assert.deepEqual(knew[0], ["stream", "chat"], "always knows the chat");

  const second = await r.freestyle("short", []);
  assert.equal(second.ok && second.idea, "Her own idea: her coffee", "not the same topic twice in a row");

  chat = [{ id: "1", user: "magnus", displayName: "Magnus", text: "play the bongcloud", badges: [], ts: 1 }];
  const third = await r.freestyle("short", []);
  assert.equal(third.ok && third.idea, "Her own idea: something from chat", "chat counts once someone has said something");
});

test("Say something's prompt: the topic, honesty, the length; every topic has words", () => {
  for (const t of FREESTYLE_TOPICS) assert.ok(t.ask.length > 30 && t.label, t.key);
  const p = freestylePrompt(FREESTYLE_TOPICS.find((t) => t.key === "book")!, "long");
  assert.match(p, /TOPIC: Bring up a chess book/);
  assert.match(p, /no invented events, people, quotes/);
  assert.ok(p.includes(`LENGTH: ${LENGTHS.long.rule}`));
  assert.doesNotMatch(p, /MOOD/);
});
