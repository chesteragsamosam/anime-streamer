import { test } from "node:test";
import assert from "node:assert/strict";
import { followerTotal, infoSlides, latestSupporters } from "./info-bar";
import type { SupportEvent } from "./memory";
import type { StreamState } from "./types";

const ev = (e: Partial<SupportEvent> & Pick<SupportEvent, "kind" | "name">): SupportEvent => ({ platform: "twitch", at: 0, ...e });

function state(over: Partial<StreamState> = {}): StreamState {
  return {
    bot: { mode: "auto", account: "Trixie_Tal" },
    viewerQueue: { entries: [], settings: { open: true }, current: null },
    supporters: [],
    goal: { on: false, target: 100, label: "Follower goal" },
    followers: {},
    ...over,
  } as unknown as StreamState;
}

test("latest supporters: the newest of each kind, labelled for its platform", () => {
  const items = latestSupporters([
    ev({ kind: "superchat", name: "Rich", platform: "youtube", detail: "$5.00" }),
    ev({ kind: "follow", name: "NewFan" }),
    ev({ kind: "resub", name: "Loyal", amount: 12, detail: "Tier 1" }),
    ev({ kind: "follow", name: "OlderFan" }),
    ev({ kind: "raid", name: "Streamer", amount: 23 }),
    ev({ kind: "member", name: "YtMember", platform: "youtube" }),
  ]);
  assert.deepEqual(items, [
    { label: "Follower", name: "NewFan" },
    { label: "Sub", name: "Loyal", detail: "12 months" },
    { label: "Raid", name: "Streamer", detail: "23 viewers" },
    { label: "Super Chat", name: "Rich", detail: "$5.00" },
  ]);
  assert.deepEqual(latestSupporters([ev({ kind: "member", name: "Ana", platform: "youtube", detail: "Trixlings" })]), [
    { label: "Member", name: "Ana", detail: "Trixlings" },
  ]);
  assert.deepEqual(latestSupporters([ev({ kind: "giftsub", name: "Santa", amount: 5 })]), [{ label: "Sub", name: "Santa", detail: "gifted 5" }]);
  assert.deepEqual(latestSupporters([]), []);
});

test("follower total: YouTube subscribers plus Twitch followers, null when nobody reported", () => {
  assert.equal(followerTotal({}), null);
  assert.equal(followerTotal({ youtube: 37 }), 37);
  assert.equal(followerTotal({ youtube: 37, twitch: 5 }), 42);
  assert.equal(followerTotal({ twitch: 0 }), 0);
});

test("info bar: how to play her (not while the board card says it), supporters, then the goal", () => {
  const queue = {
    entries: [
      { id: "1", twitchUser: "a", twitchName: "Ana", lichessName: "ana_l", at: 0 },
      { id: "2", twitchUser: "b", twitchName: "Ben", lichessName: "ben_l", at: 0 },
    ],
    settings: { open: true },
    current: { id: "0", twitchUser: "c", twitchName: "Cy", lichessName: "cy_l", at: 0, until: 0 },
  } as unknown as StreamState["viewerQueue"];
  const s = state({
    viewerQueue: queue,
    supporters: [ev({ kind: "follow", name: "NewFan" })],
    goal: { on: true, target: 50, label: "Road to 50" },
    followers: { youtube: 37 },
  });
  assert.deepEqual(infoSlides(s, { boardCard: false }), [
    { kind: "play", chat: true, account: "Trixie_Tal", current: "cy_l", next: "Ana", nextTag: { source: undefined, role: undefined }, waiting: 2 },
    { kind: "supporters", items: [{ label: "Follower", name: "NewFan" }] },
    { kind: "goal", label: "Road to 50", current: 37, target: 50 },
  ]);
  assert.deepEqual(
    infoSlides(s, { boardCard: true }).map((x) => x.kind),
    ["supporters", "goal"],
    "between games the board card already says how to play her",
  );
  // Unless the bar would be empty: then it keeps how to play her, so there's no hole under the board.
  assert.deepEqual(
    infoSlides(state({ viewerQueue: queue }), { boardCard: true }).map((x) => x.kind),
    ["play"],
  );
});

test("info bar: only what there is to show", () => {
  // Nothing to join, no supporters yet, the goal off or with no count: an empty bar.
  const closed = state({ bot: { mode: "off" } as StreamState["bot"], viewerQueue: { entries: [], settings: { open: false }, current: null } as unknown as StreamState["viewerQueue"] });
  assert.deepEqual(infoSlides(closed, { boardCard: false }), []);
  assert.deepEqual(
    infoSlides({ ...closed, goal: { on: true, target: 50, label: "Goal" } }, { boardCard: true }),
    [],
    "goal on, but no platform count yet",
  );
  // Lichess only (queue closed): the slide says so.
  const lichessOnly = state({ viewerQueue: { entries: [], settings: { open: false }, current: null } as unknown as StreamState["viewerQueue"] });
  assert.deepEqual(infoSlides(lichessOnly, { boardCard: false }), [{ kind: "play", chat: false, account: "Trixie_Tal", waiting: 0 }]);
});
