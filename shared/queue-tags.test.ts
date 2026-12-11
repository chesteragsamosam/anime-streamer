import { test } from "node:test";
import assert from "node:assert/strict";
import { gaveThisStream, higherRole, queueRole } from "./queue-tags";

test("queueRole: badges, then gifts, then follows", () => {
  assert.equal(queueRole({ platform: "twitch", badges: [] }), "viewer");
  assert.equal(queueRole({ platform: "twitch", badges: [], follows: true }), "follower");
  assert.equal(queueRole({ platform: "twitch", badges: [], follows: true, gifted: true }), "gifter");
  assert.equal(queueRole({ platform: "twitch", badges: ["subscriber"], gifted: true }), "sub");
  assert.equal(queueRole({ platform: "youtube", badges: ["member"] }), "member");
  // YouTube doesn't say who's subscribed, and "subscriber" is a Twitch badge.
  assert.equal(queueRole({ platform: "youtube", badges: ["subscriber"], follows: true }), "viewer");
  assert.equal(queueRole({ platform: "twitch", badges: ["moderator", "vip"] }), "viewer");
});

test("gaveThisStream: gift subs, Super Chats and gifts count; follows and raids don't", () => {
  const s = [
    { kind: "follow", platform: "twitch", name: "Fan", at: 0 },
    { kind: "superchat", platform: "youtube", name: "@Rich", at: 0 },
    { kind: "giftsub", platform: "twitch", name: "Santa", at: 0 },
  ] as never;
  assert.equal(gaveThisStream("rich", s), true);
  assert.equal(gaveThisStream("@SANTA", s), true);
  assert.equal(gaveThisStream("Fan", s), false);
});

test("higherRole", () => {
  assert.equal(higherRole("anonymous", "viewer"), "viewer");
  assert.equal(higherRole("member", "follower"), "member");
});
