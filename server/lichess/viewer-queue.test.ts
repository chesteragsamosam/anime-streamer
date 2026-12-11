import { test } from "node:test";
import assert from "node:assert/strict";
import type { ViewerQueueSettings, ViewerQueueView } from "../../shared/types";
import { BREAK_MS, ViewerQueue, parseQueueSettings, type ChallengeOutcome, type ViewerQueueDeps } from "./viewer-queue";

const SETTINGS: ViewerQueueSettings = { auto: false, open: true, limitSec: 180, incrementSec: 2, rated: false, waitSec: 60 };
const who = (login: string) => ({ login, displayName: login.toUpperCase() });

function setup(over: Partial<ViewerQueueDeps> = {}, settings: Partial<ViewerQueueSettings> = {}) {
  const said: string[] = [];
  const challenged: string[] = [];
  let view: ViewerQueueView | null = null;
  let answer: ChallengeOutcome = { outcome: "accepted" };
  const deps: ViewerQueueDeps = {
    isIdle: () => true,
    lastGameEndedAt: () => 0,
    lookup: async (name) => ({ ok: true, name: name === "magnus" ? "Magnus" : name }),
    blocked: () => ["troll"],
    challenge: async (name, _opts, onCreated) => {
      challenged.push(name);
      onCreated(`https://lichess.org/c-${name}`);
      return answer;
    },
    say: (t) => void said.push(t),
    publish: (v) => void (view = v),
    log: () => {},
    now: () => 1_000_000,
    ...over,
  };
  const q = new ViewerQueue({ ...SETTINGS, ...settings }, deps);
  return { q, said, challenged, view: () => view!, answer: (a: ChallengeOutcome) => void (answer = a) };
}

test("joining: positions, canonical names, duplicates and bad names", async () => {
  const { q, view } = setup();
  assert.match(await q.join(who("a"), "magnus"), /#1 in line as Magnus/);
  assert.match(await q.join(who("b"), "MAGNUS"), /already in line/);
  assert.match(await q.join(who("a"), "Magnus"), /already #1/);
  assert.match(await q.join(who("b"), "bob"), /#2 in line as bob/);
  assert.match(await q.join(who("a"), "alice"), /updated: you're #1 in line as alice/);
  assert.match(await q.join(who("c"), "x"), /doesn't look like a Lichess username/);
  assert.match(await q.join(who("c"), "no spaces!"), /doesn't look like/);
  assert.match(await q.join(who("c"), "Troll"), /can't play that account/);
  assert.match(await q.join(who("c"), undefined), /type !challenge <your Lichess username>/);
  assert.match(await q.join(who("b"), undefined), /#2 in line as bob/);
  assert.deepEqual(view().entries.map((e) => e.lichessName), ["alice", "bob"]);
});

test("lookup failures: unknown account is refused, Lichess down takes the name as typed", async () => {
  const { q } = setup({ lookup: async (n) => (n === "ghost" ? { ok: false, reason: "no ghost" } : Promise.reject(new Error("down"))) });
  assert.match(await q.join(who("a"), "ghost"), /no ghost/);
  assert.match(await q.join(who("a"), "Real_Name"), /#1 in line as Real_Name/);
});

test("closed queue and leaving", async () => {
  const { q, view } = setup({}, { open: false });
  assert.match(await q.join(who("a"), "alice"), /closed/);
  assert.equal(q.updateSettings({ open: true }), null);
  await q.join(who("a"), "alice");
  assert.match(q.leave(who("a")), /out of the line/);
  assert.match(q.leave(who("a")), /not in line/);
  assert.equal(view().entries.length, 0);
});

test("next: challenges the first viewer and reports each outcome in chat", async () => {
  const s = setup();
  await s.q.join(who("a"), "alice");
  await s.q.join(who("b"), "bob");
  await s.q.join(who("c"), "carol");

  assert.equal(await s.q.next(), null);
  assert.deepEqual(s.challenged, ["alice"]);
  assert.match(s.said[0], /@A you're up! .*casual 3\+2.*60s: https:\/\/lichess\.org\/c-alice/);
  assert.match(s.said[1], /@A accepted/);

  s.answer({ outcome: "no answer" });
  await s.q.next();
  assert.match(s.said.at(-1)!, /@B didn't accept in time. Type !challenge bob/);

  s.answer({ outcome: "error", reason: "user doesn't accept challenges" });
  await s.q.next();
  assert.match(s.said.at(-1)!, /couldn't challenge carol: user doesn't accept/);
  assert.equal(s.view().entries.length, 0);
  assert.equal(s.view().current, null);
  assert.equal(await s.q.next(), "Nobody is in line");
});

test("next waits while Trixie is busy; the viewer being challenged can't rejoin", async () => {
  let idle = false;
  let release: (o: ChallengeOutcome) => void = () => {};
  const s = setup({ isIdle: () => idle, challenge: (_n, _o, onCreated) => (onCreated("u"), new Promise((r) => (release = r))) });
  await s.q.join(who("a"), "alice");
  assert.match((await s.q.next())!, /busy/);
  idle = true;
  const pending = s.q.next();
  assert.equal(s.view().current?.lichessName, "alice");
  assert.equal(s.view().current?.challengeUrl, "u");
  assert.match(await s.q.join(who("a"), "alice"), /you're up right now/);
  assert.match((await s.q.next())!, /Already waiting/);
  release({ outcome: "declined" });
  await pending;
  assert.match(s.said.at(-1)!, /declined/);
});

test("auto: tick challenges only when on, idle, and after the post-game break", async () => {
  let ended = 1_000_000 - BREAK_MS + 1;
  const s = setup({ lastGameEndedAt: () => ended });
  await s.q.join(who("a"), "alice");
  s.q.tick();
  assert.equal(s.challenged.length, 0, "auto is off");
  s.q.updateSettings({ auto: true });
  s.q.tick();
  assert.equal(s.challenged.length, 0, "still in the break after a game");
  ended = 0;
  s.q.tick();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.challenged, ["alice"]);
});

test("settings are validated", () => {
  assert.ok(parseQueueSettings({ limitSec: 300, incrementSec: 3 }, SETTINGS).ok);
  assert.equal(parseQueueSettings({ limitSec: 100 }, SETTINGS).ok, false);
  assert.equal(parseQueueSettings({ limitSec: 15, incrementSec: 0 }, SETTINGS).ok, false, "UltraBullet");
  assert.equal(parseQueueSettings({ waitSec: 5 }, SETTINGS).ok, false);
  assert.equal(parseQueueSettings({ auto: "yes" }, SETTINGS).ok, false);
  assert.equal(parseQueueSettings(null, SETTINGS).ok, false);
});

test("tags: chat joins carry their platform and role", async () => {
  const { q, view } = setup({ roleOf: async (w) => (w.platform === "youtube" ? "member" : "follower") });
  await q.join({ login: "a", displayName: "Ana", platform: "youtube", badges: ["member"] }, "ana_l");
  await q.join(who("b"), "bob");
  assert.deepEqual(
    view().entries.map((e) => [e.lichessName, e.source, e.role]),
    [["ana_l", "youtube", "member"], ["bob", "twitch", "follower"]],
  );
});

test("Lichess challengers wait in line as Anonymous, and are accepted on their turn", async () => {
  const accepted: string[] = [];
  const { q, view, challenged } = setup({ acceptIncoming: async (id) => (accepted.push(id), { outcome: "accepted" }) });
  await q.join(who("a"), "alice");
  assert.equal(q.addLichess({ id: "c1", userId: "knightowl", name: "KnightOwl" }), true);
  assert.deepEqual(view().entries.map((e) => [e.twitchName, e.source, e.role]), [["A", "twitch", "viewer"], ["KnightOwl", "lichess", "anonymous"]]);
  await q.next(); // alice: she sends a challenge
  await q.next(); // KnightOwl: their open challenge is accepted
  assert.deepEqual(challenged, ["alice"]);
  assert.deepEqual(accepted, ["c1"]);
});

test("a Lichess challenger who then types !challenge with that name gets their chat tags", async () => {
  const { q, view } = setup({ roleOf: async () => "sub", acceptIncoming: async () => ({ outcome: "accepted" }) });
  q.addLichess({ id: "c1", userId: "knightowl", name: "KnightOwl" });
  assert.match(await q.join(who("owl"), "knightowl"), /#1 in line as KnightOwl \(your Lichess challenge is waiting\)/);
  const [e] = view().entries;
  assert.deepEqual([e.twitchName, e.source, e.role, e.challengeId], ["OWL", "twitch", "sub", "c1"]);
  // And the other way round: in line from chat first, then the Lichess challenge links to that spot.
  await q.join(who("b"), "bob");
  q.addLichess({ id: "c2", userId: "bob", name: "Bob" });
  assert.equal(view().entries.length, 2);
  assert.equal(view().entries[1].challengeId, "c2");
});

test("withdrawn Lichess challenges: removed, or the next one is up when it's gone", async () => {
  const { q, view } = setup({ acceptIncoming: async () => ({ outcome: "error", reason: "the challenge is gone" }) });
  q.addLichess({ id: "c1", userId: "x1", name: "X1" });
  q.addLichess({ id: "c2", userId: "x2", name: "X2" });
  assert.equal(q.removeChallenge("c1"), true);
  assert.deepEqual(view().entries.map((e) => e.lichessName), ["X2"]);
  assert.equal(await q.next(), null);
  assert.equal(view().entries.length, 0);
  assert.equal(view().current, null);
});
