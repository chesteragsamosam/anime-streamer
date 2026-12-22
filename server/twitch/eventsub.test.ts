import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { EventSubSocket, SeenIds, type EventSubHandlers } from "./eventsub";

class FakeSocket {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {}
  close() {
    this.closed = true;
  }
  send(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) } as MessageEvent);
  }
  drop(code = 1006) {
    this.onclose?.({ code, reason: "" } as CloseEvent);
  }
}

let n = 0;
const welcome = (id: string, keepalive = 10) => ({
  metadata: { message_id: `w${n++}`, message_type: "session_welcome", message_timestamp: "" },
  payload: { session: { id, keepalive_timeout_seconds: keepalive, reconnect_url: null } },
});
const note = (id: string, type = "channel.follow") => ({
  metadata: { message_id: id, message_type: "notification", message_timestamp: "", subscription_type: type },
  payload: { subscription: { type, status: "enabled" }, event: { user_name: "X" } },
});

function setup() {
  const sockets: FakeSocket[] = [];
  const calls: string[] = [];
  const handlers: EventSubHandlers = {
    onSession: (id) => void calls.push(`session ${id}`),
    onNotification: (type) => void calls.push(`note ${type}`),
    onRevocation: (type, status) => void calls.push(`revoked ${type} ${status}`),
    onDown: () => void calls.push("down"),
  };
  const es = new EventSubSocket(handlers, (url) => {
    const s = new FakeSocket(url);
    sockets.push(s);
    return s as unknown as WebSocket;
  }, "wss://test");
  return { es, sockets, calls };
}

test("SeenIds forgets the oldest past its size", () => {
  const seen = new SeenIds(2);
  assert.equal(seen.add("a"), true);
  assert.equal(seen.add("a"), false);
  seen.add("b");
  seen.add("c");
  assert.equal(seen.add("a"), true);
});

test("welcome starts a session; duplicate notifications are dropped", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { es, sockets, calls } = setup();
    es.start();
    sockets[0].send(welcome("s1"));
    sockets[0].send(note("n1"));
    sockets[0].send(note("n1"));
    sockets[0].send({ metadata: { message_id: "r", message_type: "revocation" }, payload: { subscription: { type: "channel.follow", status: "authorization_revoked" } } });
    assert.deepEqual(calls, ["session s1", "note channel.follow", "revoked channel.follow authorization_revoked"]);
    es.stop();
  } finally {
    mock.timers.reset();
  }
});

test("session_reconnect moves to the new socket without subscribing again", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { es, sockets, calls } = setup();
    es.start();
    sockets[0].send(welcome("s1"));
    sockets[0].send({ metadata: { message_id: "x", message_type: "session_reconnect" }, payload: { session: { id: "s1", reconnect_url: "wss://new", keepalive_timeout_seconds: null } } });
    assert.equal(sockets[1].url, "wss://new");
    sockets[1].send(welcome("s1"));
    assert.equal(sockets[0].closed, true);
    sockets[0].send(note("late"));
    sockets[0].drop(); // the old one closing is not an outage
    sockets[1].send(note("n2"));
    es.stop();
    sockets[1].send(note("after-stop"));
    assert.deepEqual(calls, ["session s1", "note channel.follow"]);
    es.stop();
  } finally {
    mock.timers.reset();
  }
});

test("a dropped connection or a silent one reconnects fresh", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { es, sockets, calls } = setup();
    es.start();
    sockets[0].send(welcome("s1", 10));
    sockets[0].drop();
    assert.deepEqual(calls, ["session s1", "down"]);
    mock.timers.tick(1_000);
    assert.equal(sockets.length, 2);
    sockets[1].send(welcome("s2", 10));
    // Nothing for keep-alive (10 s) + margin: treated as dead.
    mock.timers.tick(15_001);
    assert.equal(sockets[1].closed, true);
    assert.deepEqual(calls, ["session s1", "down", "session s2", "down"]);
    mock.timers.tick(1_000);
    assert.equal(sockets.length, 3);
    es.stop();
    assert.equal(sockets[2].closed, true);
  } finally {
    mock.timers.reset();
  }
});
