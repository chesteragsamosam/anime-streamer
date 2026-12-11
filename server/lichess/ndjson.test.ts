import { test } from "node:test";
import assert from "node:assert/strict";
import { LineSplitter, readNdjson, StreamIdleError } from "./ndjson";

const enc = new TextEncoder();

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

test("LineSplitter joins lines split across chunks", () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('{"a":'), []);
  assert.deepEqual(s.push('1}\r\n\n{"b"'), ['{"a":1}', ""]);
  assert.deepEqual(s.push(":2}"), []);
  assert.deepEqual(s.flush(), ['{"b":2}']);
});

test("readNdjson parses messages, skips keep-alives and bad lines", async () => {
  const got: unknown[] = [];
  const bad: string[] = [];
  await readNdjson(streamOf(['{"type":"a"}\n\n', "\n{oops}\n", '{"type":', '"b"}']), (m) => got.push(m), {
    onBadLine: (l) => bad.push(l),
  });
  assert.deepEqual(got, [{ type: "a" }, { type: "b" }]);
  assert.deepEqual(bad, ["{oops}"]);
});

test("readNdjson gives up on a silent stream", async () => {
  const silent = new ReadableStream<Uint8Array>({ start() {} });
  await assert.rejects(readNdjson(silent, () => {}, { idleMs: 50 }), StreamIdleError);
});
