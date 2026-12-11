import { test } from "node:test";
import assert from "node:assert/strict";
import { mp3DurationMs, readFrame } from "./mp3";

/** n MPEG-1 Layer III frames at 128 kbps / 44.1 kHz (417 bytes each, 1152 samples). */
function frames(n: number, padded = false): Buffer {
  const len = 417 + (padded ? 1 : 0);
  const out = Buffer.alloc(len * n);
  for (let k = 0; k < n; k++) {
    out[k * len] = 0xff;
    out[k * len + 1] = 0xfb;
    out[k * len + 2] = 0x90 | (padded ? 0x02 : 0);
    out[k * len + 3] = 0x64;
  }
  return out;
}

test("reads an MPEG-1 Layer III frame header", () => {
  assert.deepEqual(readFrame(frames(1), 0), { length: 417, samples: 1152, sampleRate: 44100 });
  assert.equal(readFrame(Buffer.from([0, 1, 2, 3]), 0), null);
});

test("adds up frames, skipping an ID3 tag in front and junk at the end", () => {
  const id3 = Buffer.alloc(10 + 20);
  id3.write("ID3", 0, "latin1");
  id3[3] = 4;
  id3[9] = 20; // tag body size (syncsafe)
  const mp3 = Buffer.concat([id3, frames(100), Buffer.from("TAG" + "x".repeat(125), "latin1")]);
  // 100 × 1152 / 44100 s = 2612 ms
  assert.equal(mp3DurationMs(mp3), 2612);
  assert.equal(mp3DurationMs(frames(50, true)), 1306);
});

test("not an MP3: zero", () => {
  assert.equal(mp3DurationMs(Buffer.from("hello world, definitely not audio")), 0);
});
