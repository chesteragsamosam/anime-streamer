import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANNOUNCEMENT_MAX, outputKind } from "../shared/types";
import { defaultGameTalk } from "../shared/game-talk";
import { defaultExplain, defaultGoal, defaultStreamSettings, loadStreamSettings, mergeAnnouncement, mergeExplain, mergeGoal, mergeSpeechOutput, saveStreamSettings } from "./stream-settings";

test("speech output keeps valid choices and ignores anything else", () => {
  const base = { talk: "voice", chat: "voice" } as const;
  assert.deepEqual(mergeSpeechOutput(base, { chat: "text" }), { talk: "voice", chat: "text" });
  assert.deepEqual(mergeSpeechOutput(base, { talk: "text", chat: "loud" }), { talk: "text", chat: "voice" });
  assert.deepEqual(mergeSpeechOutput(base, null), base);
  // Subtitles are gone: an old "voice + subtitle" setting loads as her voice.
  assert.deepEqual(mergeSpeechOutput(base, { talk: "both", chat: "both" }), base);
});

test("the follower goal: a whole number from 1 up, a short one-line label, on or off", () => {
  const base = defaultGoal();
  assert.deepEqual(base, { on: false, target: 100, label: "Follower goal" });
  assert.deepEqual(mergeGoal(base, { on: true, target: 49.6, label: "  Road   to\n50 " }), { on: true, target: 50, label: "Road to 50" });
  assert.deepEqual(mergeGoal(base, { target: -3 }).target, 1);
  assert.deepEqual(mergeGoal(base, { target: 1e12 }).target, 10_000_000);
  assert.deepEqual(mergeGoal(base, { label: "   " }).label, "Follower goal", "an empty label goes back to the default");
  assert.equal(mergeGoal(base, { label: "x".repeat(80) }).label.length, 32);
  assert.deepEqual(mergeGoal(base, { on: "yes", target: "many", label: 5 }), base);
});

test("chat replies follow the chat setting; everything else follows talking", () => {
  assert.equal(outputKind("chat"), "chat");
  assert.equal(outputKind("admin"), "talk");
  assert.equal(outputKind("brain"), "talk");
  assert.equal(outputKind("alert"), "talk");
});

test("announcement text becomes one tidy line that fits the bar", () => {
  const base = { text: "old", on: true };
  assert.deepEqual(mergeAnnouncement(base, { text: "  Big\\n news   tonight " }), { text: "Big\\n news tonight", on: true });
  assert.deepEqual(mergeAnnouncement(base, { text: "a\n\nb" }), { text: "a b", on: true });
  assert.equal(mergeAnnouncement(base, { text: "x".repeat(500) }).text.length, ANNOUNCEMENT_MAX);
  assert.deepEqual(mergeAnnouncement(base, { on: false }), { text: "old", on: false });
  assert.deepEqual(mergeAnnouncement(base, { on: "yes", text: 5 }), base);
});

test("settings survive a restart, and a broken file falls back to defaults", () => {
  const dir = mkdtempSync(join(tmpdir(), "stream-settings-"));
  const path = join(dir, "stream-settings.json");
  assert.deepEqual(loadStreamSettings(path), defaultStreamSettings());
  const saved = { speechOutput: { talk: "text", chat: "voice" }, announcement: { text: "Hi", on: true }, moveComments: "special", musings: "often", gameTalk: { longGameMin: 10, lowClockMin: 2, moveGapSec: 20, urgentPriority: 80, feelingGapSec: 8, maxSilenceSec: 45 }, brain: { ownTalk: "scripted", ownTalkGapSec: 30, chatReplies: "brain", mentionsOnly: true, replyGapSec: 30, userGapSec: 90, chancePct: 10, welcomeNewcomers: false, subscribeAfterWin: false, memberInviteMin: 30, chatQuietMin: 0, talkLength: "story", geminiRpm: 15, geminiTpm: 1_000_000, geminiRpd: 1500 }, noSpend: true, goal: { on: true, target: 50, label: "Road to 50" }, explain: { reactions: false, evalCommand: true, rephrase: true, review: false, banter: "often", banterPawns: true, banterBishops: false, banterRooks: true } } as const;
  saveStreamSettings(saved, path);
  assert.deepEqual(loadStreamSettings(path), saved);
  // A file from before move comments and musings (or with bad values) gets the defaults.
  writeFileSync(path, JSON.stringify({ speechOutput: saved.speechOutput, announcement: saved.announcement, moveComments: "sometimes" }));
  assert.equal(loadStreamSettings(path).moveComments, "every");
  assert.equal(loadStreamSettings(path).musings, "sometimes");
  assert.equal(loadStreamSettings(path).noSpend, false, "paid calls are on unless you switched them off");
  assert.deepEqual(loadStreamSettings(path).gameTalk, defaultGameTalk());
  assert.deepEqual(loadStreamSettings(path).explain, defaultExplain(), "a file from before the explainer gets its defaults");
  // Out-of-range numbers are kept in range, junk is ignored.
  writeFileSync(path, JSON.stringify({ gameTalk: { moveGapSec: -5, feelingGapSec: "soon", longGameMin: 999 } }));
  const talk = loadStreamSettings(path).gameTalk;
  assert.equal(talk.moveGapSec, 0);
  assert.equal(talk.feelingGapSec, 5);
  assert.equal(talk.longGameMin, 180);
  writeFileSync(path, "{ nope");
  assert.deepEqual(loadStreamSettings(path), defaultStreamSettings());
});

test("the explainer's switches: explanations, !eval and the review on, Gemini rewording off; junk is ignored", () => {
  const d = defaultExplain();
  assert.deepEqual(d, { reactions: true, evalCommand: true, rephrase: false, review: true, banter: "sometimes", banterPawns: true, banterBishops: true, banterRooks: true });
  assert.deepEqual(mergeExplain(d, { review: false }), { ...d, review: false });
  assert.deepEqual(mergeExplain(d, { banter: "rare", banterRooks: false }), { ...d, banter: "rare", banterRooks: false });
  assert.deepEqual(mergeExplain(d, { banter: "always" }), d, "an unknown banter mode is ignored");
  assert.deepEqual(mergeExplain(d, { rephrase: true }), { ...d, rephrase: true });
  assert.deepEqual(mergeExplain(d, { reactions: "no", evalCommand: 0, extra: true }), d);
  assert.deepEqual(mergeExplain(d, null), d);
});
