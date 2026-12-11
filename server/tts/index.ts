import { config } from "../config";
import { store } from "../store";
import { log } from "../log";
import { ElevenLabsClient } from "./elevenlabs";
import { VoiceLibrary } from "./library";
import { Voice } from "./voice";

/** Trixie's voice for this server: ElevenLabs plus the saved clips in data/voice-library. */
export const voice = new Voice({
  client: config.ELEVENLABS_API_KEY ? new ElevenLabsClient(config.ELEVENLABS_API_KEY) : null,
  library: new VoiceLibrary(),
  voiceId: config.ELEVENLABS_VOICE_ID,
  modelId: config.ELEVENLABS_MODEL_ID,
  budget: config.ELEVENLABS_SESSION_CHAR_BUDGET,
  onUsage: (usage) => store.setVoice(usage),
  onStatus: (status) => store.setService("elevenlabs", status),
  onLibrary: (clips) => store.voiceLibrary(clips),
  log: (level, message) => log[level]("voice", message),
});
