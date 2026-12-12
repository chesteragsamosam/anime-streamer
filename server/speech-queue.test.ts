import assert from "node:assert/strict";
import { test } from "node:test";
import { speechQueue } from "./speech-queue";
import { store } from "./store";

test("time pressure clears stale routine approvals while leaving the review queued", () => {
  speechQueue.gate(() => false);
  store.state.autoApprove = false;
  const base = { emotion: "happy", text: "Coffee?", routine: true } as const;
  speechQueue.enqueue({ ...base, source: "brain" });
  speechQueue.enqueue({ ...base, source: "idle" });
  speechQueue.enqueue({ source: "game", emotion: "happy", text: "She sacrificed the roooookkk!", boardKey: "review" });
  assert.equal(store.state.queue.length, 3);
  store.state.game = { id: "game", status: "started", turn: "black", trixieColor: "black",
    white: { name: "Opponent" }, black: { name: "Trixie", clockMs: 12_000 }, clockAt: Date.now(), moves: [], fen: "startpos" };
  speechQueue.tick();
  assert.deepEqual(store.state.queue.map(s => s.boardKey), ["review"]);
});
