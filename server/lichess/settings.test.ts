import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSettings, loadSettings, parseSettings, saveSettings } from "./settings";

test("defaults are valid", () => {
  assert.ok(parseSettings(defaultSettings()).ok);
});

test("rejects inverted ranges and out-of-range values", () => {
  const d = defaultSettings();
  assert.equal(parseSettings({ ...d, challenge: { ...d.challenge, minRating: 2000, maxRating: 1000 } }).ok, false);
  assert.equal(parseSettings({ ...d, challenge: { ...d.challenge, minInitialSec: 600, maxInitialSec: 60 } }).ok, false);
  assert.equal(parseSettings({ ...d, play: { ...d.play, skillLevel: 22 } }).ok, false);
  assert.equal(parseSettings({ ...d, play: { ...d.play, openingChance: 101 } }).ok, false);
  assert.equal(parseSettings({ ...d, play: { ...d.play, openingChance: -1 } }).ok, false);
  assert.equal(parseSettings({ ...d, challenge: { ...d.challenge, speeds: ["ultraBullet"] } }).ok, false);
});

test("cleans the block list", () => {
  const d = defaultSettings();
  const r = parseSettings({ ...d, challenge: { ...d.challenge, blocked: [" @Troll ", "troll", "not a name!", ""] } });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.settings.challenge.blocked, ["troll"]);
});

test("save and load round-trip; old files get new fields from defaults", () => {
  const dir = mkdtempSync(join(tmpdir(), "trixie-settings-"));
  const path = join(dir, "bot-settings.json");
  const s = defaultSettings();
  s.challenge.speeds = ["bullet"];
  s.play.greeting = "hey";
  saveSettings(s, path);
  assert.deepEqual(loadSettings(path).settings, s);

  const old = JSON.parse(readFileSync(path, "utf8"));
  delete old.play.takebacks;
  writeFileSync(path, JSON.stringify(old));
  const loaded = loadSettings(path);
  assert.equal(loaded.warning, undefined);
  assert.equal(loaded.settings.play.takebacks, defaultSettings().play.takebacks);
  assert.deepEqual(loaded.settings.challenge.speeds, ["bullet"]);
});

test("a broken file falls back to defaults with a warning", () => {
  const dir = mkdtempSync(join(tmpdir(), "trixie-settings-"));
  const path = join(dir, "bot-settings.json");
  writeFileSync(path, "{ nope");
  const loaded = loadSettings(path);
  assert.ok(loaded.warning);
  assert.deepEqual(loaded.settings, defaultSettings());
});
