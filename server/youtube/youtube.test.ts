import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleAuth, loadTokens, saveTokens, YOUTUBE_SCOPE } from "./auth";
import { COST, YouTubeApi, YouTubeApiError, type LiveChatItem } from "./api";
import { readItem } from "./events";
import { pacificDay, QuotaMeter } from "./quota";

const tmp = () => mkdtempSync(join(tmpdir(), "youtube-"));
const first = () => 0;

function item(type: string, snippet: Partial<LiveChatItem["snippet"]> = {}, author: Partial<NonNullable<LiveChatItem["authorDetails"]>> = {}): LiveChatItem {
  return {
    id: `id-${type}`,
    snippet: { type, publishedAt: "2026-12-10T12:00:00Z", ...snippet },
    authorDetails: { channelId: "UC123", displayName: "@PawnStorm", ...author },
  };
}

// ── Chat items ────────────────────────────────────────────

test("a text message becomes a chat line with YouTube roles", () => {
  const e = readItem(item("textMessageEvent", { textMessageDetails: { messageText: "hi trixie" } }, { isChatModerator: true, isChatSponsor: true }));
  assert.deepEqual(e.chat, {
    id: "id-textMessageEvent",
    user: "UC123",
    displayName: "@PawnStorm",
    text: "hi trixie",
    badges: ["moderator", "member"],
    platform: "youtube",
    ts: Date.parse("2026-12-10T12:00:00Z"),
  });
  assert.equal(e.alert, undefined);
});

test("a Super Chat: an alert with the amount, the comment in chat, never read aloud", () => {
  const e = readItem(item("superChatEvent", { superChatDetails: { amountDisplayString: "$5.00", userComment: "please say something rude" } }), 0, first);
  assert.equal(e.alert?.kind, "superchat");
  assert.equal(e.alert?.title, "@PawnStorm sent a Super Chat!");
  assert.equal(e.alert?.detail, "$5.00");
  assert.equal(e.chat?.text, "please say something rude");
  assert.doesNotMatch(e.alert!.line, /rude/);
  // She says the name without the "@".
  assert.match(e.alert!.line, /PawnStorm/);
  assert.doesNotMatch(e.alert!.line, /@/);
  // No comment: alert only.
  assert.equal(readItem(item("superChatEvent", { superChatDetails: { amountDisplayString: "$2" } })).chat, undefined);
});

test("memberships, milestones and gifts become alerts", () => {
  const joined = readItem(item("newSponsorEvent", { newSponsorDetails: { memberLevelName: "Pawn" } }), 0, first);
  assert.equal(joined.alert?.kind, "member");
  assert.equal(joined.alert?.title, "@PawnStorm became a member!");
  assert.equal(readItem(item("newSponsorEvent", { newSponsorDetails: { isUpgrade: true } })).alert?.title, "@PawnStorm upgraded their membership!");

  const milestone = readItem(item("memberMilestoneChatEvent", { memberMilestoneChatDetails: { memberMonth: 6, userComment: "half a year!" } }));
  assert.equal(milestone.alert?.title, "@PawnStorm: 6 months as a member!");
  assert.equal(milestone.chat?.text, "half a year!");

  const gifted = readItem(item("membershipGiftingEvent", { membershipGiftingDetails: { giftMembershipsCount: 5 } }));
  assert.equal(gifted.alert?.kind, "gift");
  assert.equal(gifted.alert?.title, "@PawnStorm gifted 5 memberships!");
  assert.equal(readItem(item("membershipGiftingEvent", { membershipGiftingDetails: { giftMembershipsCount: 1 } })).alert?.title, "@PawnStorm gifted 1 membership!");

  const gift = readItem(item("giftEvent", { giftDetails: { giftName: "a rose", comboCount: 3 } }));
  assert.equal(gift.alert?.title, "@PawnStorm sent a rose!");
  assert.equal(gift.alert?.detail, "×3");
  assert.equal(gift.alert?.throttled, true);
});

test("deleted messages and banned viewers are removed; other events are ignored", () => {
  assert.deepEqual(readItem(item("tombstone")), { removeId: "id-tombstone" });
  assert.deepEqual(readItem(item("userBannedEvent", { userBannedDetails: { bannedUserDetails: { channelId: "UCbad" } } })), { removeUser: "UCbad" });
  assert.deepEqual(readItem(item("giftMembershipReceivedEvent")), {});
  assert.deepEqual(readItem(item("pollEvent")), {});
  assert.equal(readItem(item("textMessageEvent", { textMessageDetails: { messageText: "  " } })).chat, undefined);
});

// ── Sign-in ───────────────────────────────────────────────

test("the sign-in link asks for read-only YouTube access with offline refresh; state is single use", () => {
  const auth = new GoogleAuth("client", "secret", "http://localhost:3000/youtube/callback", join(tmp(), "t.json"));
  const url = new URL(auth.authorizeUrl());
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("scope"), YOUTUBE_SCOPE);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:3000/youtube/callback");
  const state = url.searchParams.get("state")!;
  assert.equal(auth.takeState(state), true);
  assert.equal(auth.takeState(state), false);
  assert.equal(auth.takeState("made-up"), false);
  assert.equal(auth.signedIn, false);
});

test("tokens survive a restart; a fresh access token is used without refreshing", async () => {
  const path = join(tmp(), "t.json");
  saveTokens({ refreshToken: "r", accessToken: "a", expiresAt: 10 * 60_000 }, path);
  assert.deepEqual(loadTokens(path), { refreshToken: "r", accessToken: "a", expiresAt: 10 * 60_000 });
  const auth = new GoogleAuth("c", "s", "u", path, () => 0);
  assert.equal(auth.signedIn, true);
  assert.equal(await auth.accessToken(), "a");
  writeFileSync(path, "not json");
  assert.equal(loadTokens(path), null);
});

// ── Quota ─────────────────────────────────────────────────

test("quota: counted per Pacific day, saved, and reset the next day", () => {
  const path = join(tmp(), "q.json");
  // 2026-12-10 07:59 UTC is still Dec 9 in California.
  let now = Date.parse("2026-12-10T07:59:00Z");
  assert.equal(pacificDay(now), "2026-12-09");
  const q = new QuotaMeter(path, () => now);
  q.spend(5);
  q.spend(1);
  assert.equal(q.used, 6);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { day: "2026-12-09", used: 6 });
  assert.equal(new QuotaMeter(path, () => now).used, 6);
  now = Date.parse("2026-12-10T08:01:00Z");
  assert.equal(q.used, 0);
  assert.equal(new QuotaMeter(path, () => now).used, 0);
});

// ── API ───────────────────────────────────────────────────

function fakeAuth() {
  let token = "old";
  let refreshes = 0;
  return {
    auth: { accessToken: async () => token, refresh: async () => ((token = "new"), refreshes++, token) },
    refreshes: () => refreshes,
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("api: finds the live broadcast's chat and counts quota", async () => {
  let spent = 0;
  const urls: string[] = [];
  const { auth } = fakeAuth();
  const api = new YouTubeApi(auth, (u) => (spent += u), (async (url: string) => {
    urls.push(url);
    if (url.includes("/liveBroadcasts")) return json({ items: [{ id: "v1", snippet: { title: "Sac sac sac!", liveChatId: "chat1" } }] });
    return json({ items: [], nextPageToken: "p2", pollingIntervalMillis: 3000 });
  }) as typeof fetch);
  assert.deepEqual(await api.liveBroadcast(), { id: "v1", title: "Sac sac sac!", liveChatId: "chat1" });
  assert.match(urls[0], /broadcastStatus=active/);
  assert.match(urls[0], /broadcastType=all/);
  const page = await api.messages("chat1", "p1");
  assert.equal(page.nextPageToken, "p2");
  assert.match(urls[1], /liveChat\/messages\?liveChatId=chat1&part=snippet%2CauthorDetails&maxResults=200&pageToken=p1/);
  assert.equal(spent, COST.broadcasts + COST.messages);
});

test("api: a 401 refreshes the token and retries once", async () => {
  const { auth, refreshes } = fakeAuth();
  const seen: string[] = [];
  const api = new YouTubeApi(auth, () => {}, (async (_url: string, init: RequestInit) => {
    const bearer = (init.headers as Record<string, string>).Authorization;
    seen.push(bearer);
    return bearer === "Bearer old" ? json({}, 401) : json({ items: [{ id: "UC1", snippet: { title: "Trixie", customUrl: "@trixietal" } }] });
  }) as typeof fetch);
  assert.deepEqual(await api.channel(), { id: "UC1", title: "Trixie", handle: "@trixietal" });
  assert.deepEqual(seen, ["Bearer old", "Bearer new"]);
  assert.equal(refreshes(), 1);
});

test("api: errors carry Google's reason (quota, chat ended)", async () => {
  const { auth } = fakeAuth();
  const failing = (reason: string, status = 403) =>
    new YouTubeApi(auth, () => {}, (async () => json({ error: { message: "nope", errors: [{ reason }] } }, status)) as typeof fetch);
  await assert.rejects(failing("quotaExceeded").messages("c"), (e: unknown) => e instanceof YouTubeApiError && e.quotaExceeded && !e.chatGone);
  await assert.rejects(failing("liveChatEnded").messages("c"), (e: unknown) => e instanceof YouTubeApiError && e.chatGone);
  await assert.rejects(failing("liveChatNotFound", 404).messages("c"), (e: unknown) => e instanceof YouTubeApiError && e.chatGone && e.status === 404);
});

test("api: the channel comes with its subscriber count (none when she hides it), for the same 1 unit", async () => {
  const { auth } = fakeAuth();
  let spent = 0;
  const urls: string[] = [];
  const reply = (statistics: Record<string, unknown>) =>
    new YouTubeApi(auth, (n) => (spent += n), (async (url: string) => {
      urls.push(url);
      return json({ items: [{ id: "UC1", snippet: { title: "Trixie", customUrl: "@trixietal" }, statistics }] });
    }) as typeof fetch);
  assert.deepEqual(await reply({ subscriberCount: "37", hiddenSubscriberCount: false }).channel(), { id: "UC1", title: "Trixie", handle: "@trixietal", subscribers: 37 });
  assert.deepEqual(await reply({ subscriberCount: "0", hiddenSubscriberCount: true }).channel(), { id: "UC1", title: "Trixie", handle: "@trixietal" });
  assert.match(urls[0], /part=snippet%2Cstatistics/);
  assert.equal(spent, 2);
});
