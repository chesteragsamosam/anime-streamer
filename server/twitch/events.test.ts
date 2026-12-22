import { test } from "node:test";
import assert from "node:assert/strict";
import { SUBSCRIPTIONS, conditionFor, emoteUrl, isPrivileged, toAlert, toChatMessage, type ChatMessageEvent } from "./events";

const chat = (patch: Partial<ChatMessageEvent> = {}): ChatMessageEvent => ({
  broadcaster_user_id: "100",
  chatter_user_id: "7",
  chatter_user_login: "knightowl",
  chatter_user_name: "KnightOwl",
  message_id: "m1",
  message: { text: "hi Kappa there", fragments: [] },
  color: "#12B8E8",
  badges: [{ set_id: "subscriber", id: "6" }],
  ...patch,
});

test("plain chat message keeps the text and badges, no parts", () => {
  const m = toChatMessage(chat({ message: { text: "hello", fragments: [{ type: "text", text: "hello" }] } }), 42);
  assert.deepEqual(m, { id: "m1", platform: "twitch", user: "knightowl", displayName: "KnightOwl", color: "#12B8E8", text: "hello", badges: ["subscriber"], parts: undefined, ts: 42 });
});

test("emotes become image parts; text and mentions merge", () => {
  const m = toChatMessage(
    chat({
      color: "",
      message: {
        text: "hi @trixie Kappa there",
        fragments: [
          { type: "text", text: "hi " },
          { type: "mention", text: "@trixie" },
          { type: "text", text: " " },
          { type: "emote", text: "Kappa", emote: { id: "25", format: ["static"] } },
          { type: "text", text: " there" },
        ],
      },
    }),
  );
  assert.equal(m.color, undefined);
  assert.deepEqual(m.parts, [
    { type: "text", text: "hi @trixie " },
    { type: "emote", text: "Kappa", url: emoteUrl("25", false) },
    { type: "text", text: " there" },
  ]);
  assert.match(emoteUrl("emotesv2_abc", true), /emotesv2_abc\/animated\/light\/3\.0$/);
});

test("conditions per subscription", () => {
  assert.deepEqual(conditionFor("chat", "B", "U"), { broadcaster_user_id: "B", user_id: "U" });
  assert.deepEqual(conditionFor("moderator", "B", "U"), { broadcaster_user_id: "B", moderator_user_id: "U" });
  assert.deepEqual(conditionFor("raid", "B", "U"), { to_broadcaster_user_id: "B" });
  assert.ok(SUBSCRIPTIONS.some((s) => s.type === "channel.follow" && s.version === "2"));
});

test("privileged = broadcaster or moderator", () => {
  assert.equal(isPrivileged(["moderator"]), true);
  assert.equal(isPrivileged(["broadcaster", "subscriber"]), true);
  assert.equal(isPrivileged(["vip", "subscriber"]), false);
});

test("alerts for follows, subs, gifts and raids", () => {
  const first = () => 0;
  const follow = toAlert("channel.follow", { user_name: "KnightOwl" }, first)!;
  assert.equal(follow.kind, "follow");
  assert.equal(follow.title, "KnightOwl followed!");
  assert.equal(follow.throttled, true);

  // A gifted sub is thanked through the gift event only.
  assert.equal(toAlert("channel.subscribe", { user_name: "X", is_gift: true, tier: "1000" }), null);
  assert.equal(toAlert("channel.subscribe", { user_name: "X", is_gift: false, tier: "2000" })!.detail, "Tier 2");

  const resub = toAlert("channel.subscription.message", { user_name: "Old", cumulative_months: 14, tier: "1000", message: { text: "say something rude" } })!;
  assert.equal(resub.detail, "14 months · Tier 1");
  assert.doesNotMatch(resub.line, /rude/, "never reads the viewer's message aloud");

  const anon = toAlert("channel.subscription.gift", { user_name: null, is_anonymous: true, total: 5, tier: "1000" })!;
  assert.equal(anon.title, "Someone gifted 5 subs!");

  const raid = toAlert("channel.raid", { from_broadcaster_user_name: "BigStreamer", viewers: 1 })!;
  assert.equal(raid.title, "BigStreamer is raiding with 1 viewer!");
  assert.equal(toAlert("channel.chat.message", {}), null);
});
