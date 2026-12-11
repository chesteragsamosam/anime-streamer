/**
 * Voice lines with ElevenLabs from the terminal. Every clip goes into data/voice-library,
 * the same library the control room shows, so you can play it on stream or download it later.
 *
 *   pnpm tts "[excited] All hail Trixie! [whispers] he didn't see it coming [laughs]"
 *   pnpm tts --emotion smug "Is that your best move?"
 *   pnpm tts --file lines.txt          one clip per non-empty line ("smug: text" sets that line's emotion)
 *   pnpm tts "Hello chat" --out hello.mp3   also copy the MP3 to a file of your choice
 *   pnpm tts --list                    what's in the library
 *   pnpm tts --import "[excited] All hail Trixie!.mp3"   add an MP3 made elsewhere (e.g. the ElevenLabs
 *                                      website); the file name is the line unless you pass --text
 */
import { copyFileSync, readFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { config, dashboardBase } from "../server/config";
import { ElevenLabsClient } from "../server/tts/elevenlabs";
import { clipKey, VoiceLibrary } from "../server/tts/library";
import { allowScript } from "../server/spend-guard";
import { Voice, type VoiceDeps } from "../server/tts/voice";
import { EMOTIONS, type Emotion } from "../shared/types";
import { clipDownloadUrl, emotionFromTags, supportsAudioTags, voiceScript } from "../shared/voice";

const HELP = `Usage:
  pnpm tts "<line with optional [audio tags]>" [--emotion <emotion>] [--out file.mp3]
  pnpm tts --file lines.txt [--emotion <emotion>]
  pnpm tts --list
  pnpm tts --import <file.mp3> [more.mp3 ...] [--text "<line>"] [--emotion <emotion>]
      Adds MP3s made elsewhere (like the ElevenLabs website) to the library. No API key
      needed. The file name is taken as the line, so name it after what she says.

Voicing a new line costs ElevenLabs credits: run it yourself at a terminal, or add --spend
(Claude Code testing never can without it). Lines already saved replay for free.

Emotions: ${EMOTIONS.join(", ")} (default neutral). The emotion only sets the opening tone
when a line doesn't start with its own [tag]. Tags change her delivery from that word on:
  [excited] [whispers] [shouts] [sarcastic] [mischievously] [sad] [laughs] [sighs] [gasps] ...`;

const isEmotion = (v: string): v is Emotion => (EMOTIONS as readonly string[]).includes(v);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    emotion: { type: "string", short: "e" },
    file: { type: "string", short: "f" },
    out: { type: "string", short: "o" },
    list: { type: "boolean", short: "l" },
    import: { type: "boolean", short: "i" },
    text: { type: "string", short: "t" },
    help: { type: "boolean", short: "h" },
    spend: { type: "boolean" },
  },
});

const library = new VoiceLibrary();

if (values.help || (!values.list && !values.file && positionals.length === 0)) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}

if (values.list) {
  const clips = library.list();
  if (!clips.length) console.log("The voice library is empty.");
  for (const c of clips) {
    console.log(`${new Date(c.createdAt).toLocaleString()}  ${c.emotion.padEnd(8)} ${(c.durationMs / 1000).toFixed(1).padStart(5)}s  ${c.script}`);
    console.log(`  ${library.audioPath(c.id)}`);
  }
  process.exit(0);
}

if (values.emotion !== undefined && !isEmotion(values.emotion)) {
  console.error(`Unknown emotion "${values.emotion}". Pick one of: ${EMOTIONS.join(", ")}`);
  process.exit(1);
}

const quietDeps = {
  library,
  budget: 0,
  onUsage: () => {},
  onStatus: () => {},
  onLibrary: () => {},
  log: (level, message) => (level === "info" ? console.log(message) : console.warn(message)),
} satisfies Partial<VoiceDeps>;

if (values.import) {
  if (!positionals.length) {
    console.error("Give the MP3 file(s) to import.");
    process.exit(1);
  }
  if (values.text && positionals.length > 1) {
    console.error("--text works with a single file; with several, each file name is its line.");
    process.exit(1);
  }
  const importer = new Voice({ ...quietDeps, client: null, voiceId: undefined, modelId: config.ELEVENLABS_MODEL_ID });
  let failed = 0;
  for (const file of positionals) {
    const script = values.text ?? basename(file, extname(file));
    const emotion = (values.emotion as Emotion | undefined) ?? emotionFromTags(script) ?? "neutral";
    try {
      const { clip, reused } = importer.import(readFileSync(resolve(file)), script, emotion);
      console.log(`${reused ? "Already in the library" : "Imported"}: ${clip.script}  (${clip.emotion}, ${(clip.durationMs / 1000).toFixed(1)}s)`);
      console.log(`  file:     ${library.audioPath(clip.id)}`);
      console.log(`  download: ${dashboardBase}${clipDownloadUrl(clip.id)}  (while the server runs)`);
    } catch (err) {
      failed++;
      console.error(`Failed: ${file}\n  ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (!config.ELEVENLABS_API_KEY || !config.ELEVENLABS_VOICE_ID) {
  console.error("Add ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID to .env first.");
  process.exit(1);
}
if (!supportsAudioTags(config.ELEVENLABS_MODEL_ID)) {
  console.warn(`Note: ${config.ELEVENLABS_MODEL_ID} doesn't understand [audio tags]; they'll be removed. Use eleven_v4 for emotions.`);
}

/** "smug: Is that your best move?" → smug + the line. Anything else uses --emotion. */
function lineEmotion(raw: string): { text: string; emotion: Emotion } {
  const m = /^(\w+)\s*:\s*(.+)$/.exec(raw);
  if (m && isEmotion(m[1].toLowerCase())) return { emotion: m[1].toLowerCase() as Emotion, text: m[2] };
  return { emotion: (values.emotion as Emotion | undefined) ?? emotionFromTags(raw) ?? "neutral", text: raw };
}

const lines = values.file
  ? readFileSync(resolve(values.file), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
      .map(lineEmotion)
  : [{ text: positionals.join(" "), emotion: (values.emotion as Emotion | undefined) ?? emotionFromTags(positionals.join(" ")) ?? "neutral" }];

if (values.out && lines.length > 1) {
  console.error("--out works with a single line; with --file every clip is in the library already.");
  process.exit(1);
}

// Only lines not saved yet cost anything (server/spend-guard.ts): run it yourself, or add --spend.
const newLines = lines.filter(({ text, emotion }) => !library.findByKey(clipKey(config.ELEVENLABS_MODEL_ID, config.ELEVENLABS_VOICE_ID!, voiceScript(text, emotion, config.ELEVENLABS_MODEL_ID))));
if (newLines.length) allowScript("pnpm tts", { elevenlabs: newLines.length });

const voice = new Voice({
  ...quietDeps,
  client: new ElevenLabsClient(config.ELEVENLABS_API_KEY),
  voiceId: config.ELEVENLABS_VOICE_ID,
  modelId: config.ELEVENLABS_MODEL_ID,
});

let failed = 0;
let chars = 0;
for (const { text, emotion } of lines) {
  try {
    const { clip, reused } = await voice.generate(text, emotion);
    if (!reused) chars += clip.chars;
    console.log(`${reused ? "Already saved" : "Saved"}: ${clip.script}  (${(clip.durationMs / 1000).toFixed(1)}s, ${reused ? "0" : clip.chars} characters)`);
    console.log(`  file:     ${library.audioPath(clip.id)}`);
    console.log(`  download: ${dashboardBase}${clipDownloadUrl(clip.id)}  (while the server runs)`);
    if (values.out) {
      const out = resolve(values.out.endsWith(".mp3") ? values.out : `${values.out}.mp3`);
      copyFileSync(library.audioPath(clip.id), out);
      console.log(`  copied:   ${out}`);
    }
  } catch (err) {
    failed++;
    console.error(`Failed: ${text}\n  ${err instanceof Error ? err.message : String(err)}`);
  }
}
if (lines.length > 1) console.log(`\n${lines.length - failed}/${lines.length} clips ready, ${chars} characters used.`);
process.exit(failed ? 1 : 0);
