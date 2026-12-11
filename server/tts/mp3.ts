/**
 * Length of an MP3 in ms, by walking its frames (works for constant and variable bitrate).
 * Used for clips imported from files, which come without ElevenLabs timing.
 */

const BITRATES: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const SAMPLE_RATES: Record<number, number[]> = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000] };

interface Frame {
  length: number;
  samples: number;
  sampleRate: number;
}

/** Reads the 4-byte frame header at `i`, or null if there isn't a valid one. */
export function readFrame(b: Uint8Array, i: number): Frame | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const versionBits = (b[i + 1] >> 3) & 3; // 0 = 2.5, 2 = 2, 3 = 1
  const layerBits = (b[i + 1] >> 1) & 3; // 1 = III, 2 = II, 3 = I
  if (versionBits === 1 || layerBits === 0) return null;
  const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 25;
  const layer = 4 - layerBits;
  const brIndex = b[i + 2] >> 4;
  const srIndex = (b[i + 2] >> 2) & 3;
  if (brIndex === 0 || brIndex === 15 || srIndex === 3) return null;
  const bitrate = BITRATES[`${version === 1 ? 1 : 2}-${layer}`][brIndex] * 1000;
  const sampleRate = SAMPLE_RATES[version][srIndex];
  const padding = (b[i + 2] >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 2 || version === 1 ? 1152 : 576;
  const length = layer === 1 ? (Math.floor((12 * bitrate) / sampleRate) + padding) * 4 : Math.floor(((samples / 8) * bitrate) / sampleRate) + padding;
  return length > 4 ? { length, samples, sampleRate } : null;
}

export function mp3DurationMs(b: Uint8Array): number {
  let i = 0;
  // Skip an ID3v2 tag at the start.
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33 && b.length >= 10) {
    i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) + (b[5] & 0x10 ? 10 : 0);
  }
  let seconds = 0;
  let misses = 0;
  while (i < b.length - 4) {
    const f = readFrame(b, i);
    if (!f) {
      // Junk between frames: look a little further, then give up (e.g. an ID3v1 tag at the end).
      if (++misses > 4096) break;
      i++;
      continue;
    }
    misses = 0;
    seconds += f.samples / f.sampleRate;
    i += f.length;
  }
  return Math.round(seconds * 1000);
}
