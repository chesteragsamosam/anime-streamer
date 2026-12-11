/**
 * Makes the game's sound effects with ElevenLabs (text to sound effects) and saves them as MP3s in
 * public/sounds/chess, where the overlay plays them (components/overlay/GameSounds.tsx). Files that
 * are there already are skipped, so running it again only makes what's missing (delete a file to
 * make it again).
 *
 *   pnpm sfx            make the missing ones (costs credits: about 12 per second of sound with v3)
 *   pnpm sfx --list     what it would make, and the cost, without spending anything
 *
 * Costs ElevenLabs credits: run it yourself at a terminal, or add --spend.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { config } from "../server/config";
import { allowScript, spendGuard } from "../server/spend-guard";
import { creditsCharged } from "../server/tts/elevenlabs";
import { SFX, SFX_DIR } from "../shared/game-sounds";

const MODEL = "eleven_text_to_sound_v3";
// What eleven_text_to_sound_v3 actually charged (the first run: 138 credits for 12.2 s), not the 40 the help page says.
const CREDITS_PER_SECOND = 12;
const DIR = resolve(process.cwd(), "public", ...SFX_DIR.split("/").filter(Boolean));

const { values } = parseArgs({ options: { list: { type: "boolean" }, spend: { type: "boolean" } } });

const missing = SFX.filter((s) => !existsSync(join(DIR, s.file)));
const seconds = missing.reduce((n, s) => n + s.seconds, 0);
console.log(`${missing.length} of ${SFX.length} sound effects to make (${seconds.toFixed(1)} s, about ${Math.round(seconds * CREDITS_PER_SECOND)} credits), model ${MODEL}.`);
for (const s of missing) console.log(`  ${s.file}  ${s.seconds}s`);
if (values.list || !missing.length) process.exit(0);
if (!config.ELEVENLABS_API_KEY) {
  console.error("Add ELEVENLABS_API_KEY to .env first.");
  process.exit(1);
}

allowScript("pnpm sfx", { elevenlabs: missing.length });
const paidFetch = spendGuard.fetch("elevenlabs");
mkdirSync(DIR, { recursive: true });

let spent = 0;
let failed = 0;
for (const s of missing) {
  try {
    const res = await paidFetch("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128", {
      method: "POST",
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text: s.prompt, model_id: MODEL, duration_seconds: s.seconds, prompt_influence: 0.7 }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const audio = Buffer.from(await res.arrayBuffer());
    writeFileSync(join(DIR, s.file), audio);
    const cost = creditsCharged(res.headers);
    if (cost !== null) spent += cost;
    console.log(`Saved ${s.file} (${(audio.length / 1024).toFixed(1)} KB${cost !== null ? `, ${cost} credits` : ""})`);
  } catch (err) {
    failed++;
    console.error(`${s.file}: ${err instanceof Error ? err.message : String(err)}`);
    // Out of credits or a bad key won't get better on the next one.
    if (/40[12]/.test(String(err))) break;
  }
}
console.log(`Done: ${missing.length - failed} saved${failed ? `, ${failed} failed` : ""}${spent ? `, ${spent} credits charged` : ""}. Files: ${DIR}`);
process.exit(failed ? 1 : 0);
