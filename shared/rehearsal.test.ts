import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRehearsalReport, pickRehearsalClip } from "./rehearsal";
import type { ServiceName, ServiceStatus, StreamState } from "./types";
import { IMPORTED_MODEL, type VoiceClip } from "./voice";

function makeClip(over: Partial<VoiceClip> = {}): VoiceClip {
  return {
    id: "clip-1",
    text: "Hello chess friends!",
    script: "[happy] Hello chess friends!",
    emotion: "happy",
    voiceId: "v1",
    modelId: "eleven_v4",
    chars: 20,
    durationMs: 1500,
    size: 12000,
    createdAt: 1,
    replays: 0,
    ...over,
  };
}

function makeState(over: Partial<StreamState> = {}): StreamState {
  const services: Record<ServiceName, ServiceStatus> = {
    lichess: { state: "ok" },
    engine: { state: "ok" },
    stockfish: { state: "off", detail: "Optional" },
    youtube: { state: "ready" },
    twitch: { state: "off" },
    gemini: { state: "off", detail: "Optional" },
    elevenlabs: { state: "ready" },
  };
  return {
    services,
    overlays: 1,
    game: null,
    review: null,
    bot: {
      account: "Trixie_Tal",
      mode: "off",
      settings: {} as StreamState["bot"]["settings"],
      pending: [],
      recent: [],
      thinking: false,
      lobby: { kind: "waiting" },
    },
    twitch: { channel: "trixie_tal", canConnect: false, redirectUri: "", subscriptions: [] },
    youtube: {
      canConnect: true,
      redirectUri: "",
      channel: { id: "ch1", title: "Trixie Plays Chess" },
      quotaUsed: 100,
      quotaDaily: 10000,
      pollSec: 6,
    },
    viewerQueue: {
      entries: [],
      settings: { auto: false, open: true, limitSec: 180, incrementSec: 2, rated: false, waitSec: 60 },
      current: null,
    },
    record: { wins: 0, losses: 0, draws: 0 },
    session: [],
    chat: [],
    mood: "neutral",
    moodAuto: true,
    speaking: null,
    queue: [],
    autoApprove: false,
    music: { on: true, volume: 35, pick: "auto", now: "lobby", sfx: 60 },
    speechOutput: { talk: "voice", chat: "voice" },
    announcement: { text: "", on: false },
    moveComments: "every",
    musings: "sometimes",
    noSpend: true,
    spendLock: null,
    supporters: [],
    goal: { on: false, target: 100, label: "Follower goal" },
    followers: {},
    gameTalk: {} as StreamState["gameTalk"],
    explain: {} as StreamState["explain"],
    voice: {
      modelId: "eleven_v4",
      voiceId: "v1",
      tags: true,
      charsUsed: 0,
      creditsUsed: 0,
      spends: [],
      budget: 20000,
      account: null,
      generating: false,
    },
    brain: {
      settings: {} as StreamState["brain"]["settings"],
      model: "gemini-2.5-flash",
      provider: "Gemini",
      calls: 0,
      tokensIn: 0,
      tokensOut: 0,
      dropped: 0,
      thinking: false,
    },
    logs: [],
    ...over,
  };
}

test("healthy rehearsal state with optional services off yields ready and marks optional items off", () => {
  const report = buildRehearsalReport(makeState(), [makeClip({ id: "c1", lineId: "intro_001" })], 12345);
  assert.equal(report.verdict, "ready");
  assert.equal(report.checkedAt, 12345);
  assert.equal(report.cachedClip?.id, "c1");
  for (const id of ["stockfish", "brain", "twitch"]) {
    const item = report.items.find((i) => i.id === id);
    assert.equal(item?.status, "off", id);
    assert.equal(item?.required, false, id);
  }
});

test("Twitch alone can pass without YouTube, but both selected require both", () => {
  const state = makeState();
  state.services.youtube = { state: "off" };
  state.services.twitch = { state: "ok" };
  state.twitch.login = "trixie_tal";
  state.twitch.subscriptions = [{ type: "channel.chat.message", ok: true }];
  const report = buildRehearsalReport(state, [makeClip()]);
  assert.equal(report.verdict, "ready");
  assert.equal(report.items.find((i) => i.id === "twitch")?.required, true);
  assert.equal(buildRehearsalReport(state, [makeClip()], 1, "both").verdict, "blocked");
  state.services.youtube = { state: "error" };
  assert.equal(buildRehearsalReport(state, [makeClip()], 1, "twitch").verdict, "ready");
  assert.equal(buildRehearsalReport(state, [makeClip()]).verdict, "blocked");
});

test("Twitch readiness requires a current chat subscription and reports partial event failures", () => {
  const state = makeState();
  const check = () => buildRehearsalReport(state, [makeClip()], 1, "twitch").verdict;
  assert.equal(check(), "blocked");
  state.services.twitch = { state: "ready" };
  assert.equal(check(), "attention");
  state.services.twitch = { state: "connecting" };
  assert.equal(check(), "attention");
  state.services.twitch = { state: "ok" };
  state.twitch.login = "trixie_tal";
  assert.equal(check(), "blocked");
  state.twitch.subscriptions = [{ type: "channel.chat.message", ok: false }];
  assert.equal(check(), "blocked");
  state.twitch.subscriptions[0].ok = true;
  state.twitch.subscriptions.push({ type: "channel.follow", ok: false });
  assert.equal(check(), "attention");
  state.services.twitch = { state: "error" };
  assert.equal(check(), "blocked");
  assert.equal(buildRehearsalReport(state, [makeClip()], 1, "youtube").verdict, "ready");
});

test("real failures on optional services block rehearsal while off does not", () => {
  const base = makeState();
  const sfErr = buildRehearsalReport(
    { ...base, services: { ...base.services, stockfish: { state: "error", detail: "crashed" } } },
    [makeClip()],
  );
  assert.equal(sfErr.verdict, "blocked");
  assert.equal(sfErr.items.find((i) => i.id === "stockfish")?.status, "fail");

  const gemErr = buildRehearsalReport(
    { ...base, services: { ...base.services, gemini: { state: "error", detail: "bad key" } } },
    [makeClip()],
  );
  assert.equal(gemErr.verdict, "blocked");
  assert.equal(gemErr.items.find((i) => i.id === "brain")?.status, "fail");
});

test("missing overlay, paid calls enabled, and Gemini daily cap produce warnings", () => {
  const base = makeState({
    overlays: 0,
    noSpend: false,
    services: { ...makeState().services, gemini: { state: "ready" } },
    brain: {
      ...makeState().brain,
      geminiUsage: {
        requestsMinute: 0,
        tokensMinute: 0,
        requestsToday: 20,
        tokensToday: 140000,
        limits: { rpm: 10, tpm: 250000, rpd: 20 },
        day: "2026-12-14",
      },
    },
  });
  const report = buildRehearsalReport(base, [makeClip()]);
  assert.equal(report.verdict, "attention");
  assert.equal(report.items.find((i) => i.id === "overlay")?.status, "warn");
  assert.equal(report.items.find((i) => i.id === "spend")?.status, "warn");
  const brain = report.items.find((i) => i.id === "brain");
  assert.equal(brain?.status, "warn");
  assert.match(brain?.summary ?? "", /20\/20/);
});

test("pickRehearsalClip skips stale Trixlings/darlings clips and prefers clean intro/funny or imported clips", () => {
  const clips: VoiceClip[] = [
    makeClip({ id: "bad1", lineId: "intro_006", text: "Hello Little Trixlings!", script: "[warm] Hello Little Trixlings!" }),
    makeClip({ id: "bad2", lineId: "intro_001", text: "Welcome my darlings!", script: "[cheerful] Welcome my darlings!" }),
    makeClip({ id: "other", voiceId: "other-voice", lineId: "intro_002" }),
    makeClip({ id: "good-imp", voiceId: "", modelId: IMPORTED_MODEL, lineId: "funny_001", text: "Imported chess joke!" }),
  ];
  const picked = pickRehearsalClip(clips, "v1");
  assert.deepEqual(picked, { id: "good-imp", text: "Imported chess joke!" });
});
