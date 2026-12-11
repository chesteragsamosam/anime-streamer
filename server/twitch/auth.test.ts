import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TWITCH_SCOPES, TwitchAuth, loadTokens, missingScopes, saveTokens } from "./auth";

const tmp = () => join(mkdtempSync(join(tmpdir(), "trixie-twitch-")), "twitch-token.json");

test("tokens round-trip; broken files count as signed out", () => {
  const path = tmp();
  assert.equal(loadTokens(path), null);
  saveTokens({ accessToken: "a", refreshToken: "r" }, path);
  assert.deepEqual(loadTokens(path), { accessToken: "a", refreshToken: "r" });
  writeFileSync(path, "{not json");
  assert.equal(loadTokens(path), null);
  writeFileSync(path, JSON.stringify({ accessToken: "a" }));
  assert.equal(loadTokens(path), null);
});

test("saved login wins over .env; sign out deletes it", () => {
  const path = tmp();
  saveTokens({ accessToken: "saved", refreshToken: "r" }, path);
  const auth = new TwitchAuth("id", "secret", "http://localhost:3000/twitch/callback", { accessToken: "env", refreshToken: "r2" }, path);
  assert.equal(auth.accessToken, "saved");
  auth.signOut();
  assert.equal(auth.signedIn, false);
  assert.equal(existsSync(path), false);
  assert.throws(() => auth.accessToken, /Not signed in/);
});

test("authorize URL carries the scopes, and each state works once", () => {
  const auth = new TwitchAuth("cid", "secret", "http://localhost:3000/twitch/callback", null, tmp());
  const url = new URL(auth.authorizeUrl());
  assert.equal(url.origin + url.pathname, "https://id.twitch.tv/oauth2/authorize");
  assert.equal(url.searchParams.get("client_id"), "cid");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:3000/twitch/callback");
  assert.deepEqual(url.searchParams.get("scope")?.split(" "), [...TWITCH_SCOPES]);
  const state = url.searchParams.get("state")!;
  assert.equal(auth.takeState(state), true);
  assert.equal(auth.takeState(state), false);
  assert.equal(auth.takeState("made-up"), false);
});

test("missing scopes", () => {
  assert.deepEqual(missingScopes([...TWITCH_SCOPES]), []);
  assert.deepEqual(missingScopes(["user:read:chat"]), TWITCH_SCOPES.filter((s) => s !== "user:read:chat"));
});
