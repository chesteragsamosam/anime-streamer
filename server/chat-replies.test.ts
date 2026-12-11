import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView, StreamState } from "../shared/types";
import { ScriptedChat } from "./chat-replies";

function state(patch: Record<string, unknown> = {}): StreamState {
  return {
    game: null,
    record: { wins: 3, losses: 1, draws: 1 },
    bot: { mode: "auto", account: "trixie_tal", ratings: { blitz: { rating: 1720 } }, lobby: { kind: "waiting" } },
    viewerQueue: { entries: [], settings: { open: false } },
    ...patch,
  } as unknown as StreamState;
}

const msg = (text: string) => ({ displayName: "Pawn_Storm", text });

test("keyword rules pick the answer, most specific first", () => {
  const cases: [string, string | null][] = [
    ["hi trixie!", "greet"],
    ["how can i play you?", "play"],
    ["hey what's your rating?", "rating"],
    ["what opening is this", "opening"],
    ["gg trixie, well played", "gg"],
    ["good night everyone", "bye"],
    ["are you a bot?", "identity"],
    ["SAC THE QUEEN", "sac"],
    ["how are you trixie", "howAreYou"],
    ["you're so cute", "compliment"],
    ["the weather is nice today", null],
  ];
  for (const [text, rule] of cases) assert.equal(ScriptedChat.ruleFor(text), rule, text);
});

test("answers use the chatter's name and true facts from the stream", () => {
  const chat = new ScriptedChat(() => 0);
  const greet = chat.reply(msg("hello trixie"), "mention", state());
  assert.match(greet.text, /Pawn Storm/, "underscores read as spaces");
  assert.equal(greet.rule, "greet");

  assert.match(chat.reply(msg("what's your elo"), "question", state()).text, /blitz rating is 1720/);
  assert.match(chat.reply(msg("whats your record today"), "question", state()).text, /3 wins, 1 loss and 1 draw/);
  assert.match(chat.reply(msg("can i play you"), "question", state()).text, /Challenge trixie tal on Lichess/);
  assert.match(
    chat.reply(msg("can i play you"), "question", state({ viewerQueue: { entries: [], settings: { open: true } } })).text,
    /"!challenge"/,
    "the viewer queue comes first when it's open",
  );
  assert.match(chat.reply(msg("can i play you"), "question", state({ bot: { mode: "off", lobby: { kind: "waiting" } } })).text, /not taking challenges/);

  const game = { status: "started", opening: { eco: "B20", name: "Sicilian Defense" }, moves: [], trixieColor: "white" } as unknown as GameView;
  assert.match(chat.reply(msg("what opening is this?"), "question", state({ game })).text, /Sicilian Defense/);
  assert.match(chat.reply(msg("what opening is this?"), "question", state()).text, /No game on/);
});

test("nothing matched: an answer for the kind of message; answers don't repeat until the rest are used", () => {
  const chat = new ScriptedChat(() => 0);
  const seen = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const r = chat.reply(msg("the weather is nice today trixie"), "mention", state());
    assert.equal(r.rule, "fallback_mention");
    seen.add(r.text);
  }
  assert.equal(seen.size, 3);
  assert.equal(chat.reply(msg("is the weather nice where you are?"), "question", state()).rule, "fallback_question");
  // Every answer carries an audio tag for ElevenLabs.
  assert.match(chat.reply(msg("hi"), "mention", state()).text, /^\[[a-z ]+\] /);
});

test("rude messages and names never get an answer (from either writer)", async () => {
  const { classify } = await import("./brain/chat-filter");
  const names = ["trixie"];
  assert.deepEqual(classify("trixie you are the best... at being stupid", "x", names), { skip: "rude" });
  assert.deepEqual(classify("hi trixie", "kys_bot", names), { skip: "rude" });
  assert.deepEqual(classify("hi trixie, great game", "pawnstorm", names), { kind: "mention" });
});

test("a newcomer gets a welcome, unless a rule answers their question", () => {
  const sc = new ScriptedChat(() => 0);
  const hello = sc.reply(msg("hi everyone"), "newcomer", state());
  assert.equal(hello.rule, "fallback_newcomer");
  assert.match(hello.text, /Pawn Storm|Pawn_Storm/);
  assert.equal(sc.reply(msg("what's your rating?"), "newcomer", state()).rule, "rating");
});

test("asked what she is, she keeps the mystery: never AI, never human, never a model name", () => {
  for (const q of ["are you an AI?", "are u a real person", "what model are you", "is this chatgpt", "who voices you?", "are you a guy irl"])
    assert.equal(ScriptedChat.ruleFor(q), "identity", q);
  const sc = new ScriptedChat();
  for (let i = 0; i < 20; i++) {
    const r = sc.reply(msg("are you a bot?"), "question", state());
    assert.doesNotMatch(r.text, /\b(I'm|I am) (an? |just )?(AI|bot|robot|program|human|person|real)\b|\b(Gemini|GPT|model|AI)\b/i, r.text);
  }
});
