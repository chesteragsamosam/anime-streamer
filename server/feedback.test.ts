import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FeedbackBox, feedbackReply } from "./feedback";
import type { Chatter } from "./twitch/commands";

const viewer: Chatter = { id: "1", login: "pawnstorm", displayName: "PawnStorm", privileged: false, platform: "twitch" };
const mod: Chatter = { id: "2", login: "modder", displayName: "Modder", privileged: true };
const yt: Chatter = { id: "UC1", login: "UC1", displayName: "Tuber", privileged: false, platform: "youtube" };

function withBox(fn: (box: FeedbackBox, path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "trixie-feedback-"));
  try {
    const path = join(dir, "feedback.json");
    fn(new FeedbackBox(path), path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("feedback is saved, newest first, and survives a restart", () => {
  withBox((box, path) => {
    let changes = 0;
    box.on("change", () => changes++);
    assert.equal(box.add(viewer, "  talk   more about your openings ", 1_000), "saved");
    assert.equal(box.add(yt, "louder voice please", 2_000), "saved");
    assert.equal(changes, 2);
    const list = box.list();
    assert.deepEqual(
      list.map((e) => [e.name, e.platform, e.text]),
      [
        ["Tuber", "youtube", "louder voice please"],
        ["PawnStorm", "twitch", "talk more about your openings"],
      ],
    );
    assert.equal(new FeedbackBox(path).list().length, 2);
    assert.match(readFileSync(path, "utf8"), /louder voice/);
  });
});

test("empty and too-short feedback isn't saved", () => {
  withBox((box) => {
    assert.equal(box.add(viewer, "   "), "empty");
    assert.equal(box.add(viewer, "hi"), "short");
    assert.equal(box.list().length, 0);
  });
});

test("each viewer leaves at most 3 an hour; mods have no limit; long text is cut", () => {
  withBox((box) => {
    for (let i = 0; i < 3; i++) assert.equal(box.add(viewer, `idea number ${i}`, i), "saved");
    assert.equal(box.add(viewer, "one more idea", 10), "tooMany");
    assert.equal(box.add(yt, "a different viewer", 10), "saved");
    assert.equal(box.add(viewer, "an hour later", 60 * 60_000 + 5), "saved");
    for (let i = 0; i < 5; i++) assert.equal(box.add(mod, `mod note ${i}`, i), "saved");
    box.add(yt, "x".repeat(1000), 20);
    assert.equal(box.list().find((e) => e.text.startsWith("xxx"))!.text.length, 400);
  });
});

test("mark done, undo, delete, clear done", () => {
  withBox((box) => {
    box.add(viewer, "first idea here");
    box.add(yt, "second idea here");
    const [second, first] = box.list();
    box.edit({ type: "done", id: first.id, done: true });
    assert.equal(box.list().find((e) => e.id === first.id)!.done, true);
    box.edit({ type: "done", id: first.id, done: false });
    assert.equal(box.list().find((e) => e.id === first.id)!.done, undefined);
    box.edit({ type: "done", id: first.id, done: true });
    box.edit({ type: "clearDone" });
    assert.deepEqual(box.list().map((e) => e.id), [second.id]);
    box.edit({ type: "delete", id: second.id });
    assert.equal(box.list().length, 0);
  });
});

test("a broken file starts empty instead of crashing", () => {
  withBox((_box, path) => {
    writeFileSync(path, "{not json");
    assert.equal(new FeedbackBox(path).list().length, 0);
  });
});

test("her replies never repeat what they wrote", () => {
  assert.match(feedbackReply("saved", "PawnStorm"), /Thank you PawnStorm/);
  assert.match(feedbackReply("empty", "PawnStorm"), /!feedback <your idea>/);
  assert.match(feedbackReply("tooMany", "PawnStorm"), /later/);
});
