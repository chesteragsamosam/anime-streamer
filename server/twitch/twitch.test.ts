import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { store } from "../store";
import { TwitchAuth, TWITCH_SCOPES } from "./auth";
import { TwitchService } from "./twitch";

test("EventSub updates live chat, isolates moderation, and revokes readiness on lost chat access", async (t) => {
  const auth = new TwitchAuth("client", "secret", "http://localhost", { accessToken: "a", refreshToken: "r" },
    join(mkdtempSync(join(tmpdir(), "trixie-twitch-")), "token.json"));
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/validate")) return Response.json({ login: "trixie", user_id: "1", scopes: TWITCH_SCOPES });
    if (url.includes("/channels/followers")) return Response.json({ total: 7 });
    assert.ok(url.endsWith("/eventsub/subscriptions"));
    return Response.json({}, { status: 202 });
  });
  const ws = { close() {}, onmessage: null, onclose: null, onerror: null } as Pick<WebSocket, "close" | "onmessage" | "onclose" | "onerror">;
  let seq = 0;
  const send = (message_type: string, payload: object) => ws.onmessage?.call(ws as WebSocket, new MessageEvent("message", {
    data: JSON.stringify({ metadata: { message_id: String(++seq), message_type }, payload }),
  }));
  const service = new TwitchService(auth, "trixie", {
    join: async () => "", leave: () => "", ratings: async () => null,
  }, undefined, () => ws);
  t.after(() => service.stop());
  await service.start();
  send("session_welcome", { session: { id: "abc" } });
  await setImmediate();
  const status = () => store.state.services.twitch.state;
  assert.equal(status(), "ok");
  store.addChat({ platform: "youtube", user: "owl", displayName: "Owl", id: "1", text: "YT", badges: [], ts: 0 });
  send("notification", { subscription: { type: "channel.chat.message" }, event: {
    chatter_user_id: "2", chatter_user_login: "owl", chatter_user_name: "Owl", message_id: "2",
    broadcaster_user_id: "1", message: { text: "hello" },
  } });
  assert.deepEqual(store.state.chat.map((m) => m.platform), ["youtube", "twitch"]);
  send("notification", { subscription: { type: "channel.chat.clear" }, event: {} });
  assert.deepEqual(store.state.chat.map((m) => m.platform), ["youtube"]);
  send("revocation", { subscription: { type: "channel.follow", status: "authorization_revoked" } });
  assert.equal(status(), "ok");
  assert.equal(store.state.twitch.subscriptions.find((s) => s.type === "channel.follow")?.ok, false);
  send("revocation", { subscription: { type: "channel.chat.message", status: "authorization_revoked" } });
  assert.equal(status(), "error");
  send("session_welcome", { session: { id: "pending" } });
  service.signOut();
  await setImmediate();
  assert.equal(status(), "ready");
  assert.equal(store.state.twitch.login, undefined);
  assert.deepEqual(store.state.twitch.subscriptions, []);
});
