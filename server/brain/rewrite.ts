import { pawnieWords } from "../../shared/pawnie";
import { readFileSync } from "node:fs";
import { stripTags } from "../../shared/voice";
import type { BrainView, Emotion, RewriteResult, ServiceStatus, SpeechLength, StreamState } from "../../shared/types";
import type { Gemini } from "./gemini";
import { brainErrorText, providerName } from "./llm";
import { PERSONA_PATH, personaBody } from "./persona";
import { withKnowledge } from "./knowledge";
import { gameTexts, type CultureAsk } from "./culture";
import { DEFAULT_KNOWLEDGE, type KnowledgeKey } from "../../shared/memory";

/**
 * What each length asks of Gemini. Guidance only: her answer is kept whole, even if it runs
 * shorter or longer than asked.
 */
export const LENGTHS: Record<SpeechLength, { rule: string }> = {
  short: { rule: "ONE sentence, under about 25 words, that still carries every fact in the note (join them with \"and\" or a dash). Quick and punchy." },
  medium: { rule: "Two or three sentences, about 25 to 50 words." },
  long: {
    rule: "A full paragraph: four to seven sentences, about 70 to 120 words, flowing like a streamer talking to chat, with your reactions along the way.",
  },
  story: {
    rule: "About 150 to 250 words of conversational rambling: turn the note into something chat wants to hear to the end, the way a streamer gets going on a topic. No introduction and no storyteller voice (never \"gather around\", \"story time\", \"let me tell you\", \"once upon a time\"), and don't open by addressing the audience: start right in the topic. Build it up with details and your reactions and land it with a twist or a punchline. Every fact in the note stays; anything you add is your feelings and flair, never new facts.",
  },
};
/**
 * The mood you can ask for: how she should sound, for the words and the audio tags. Her face
 * ("emotion") is set to the same mood.
 */
export const MOODS: Record<Emotion, string> = {
  neutral: "calm and natural, just talking",
  happy: "cheerful, warm and excited",
  smug: "cocky and teasing, full of herself",
  thinking: "thoughtful and curious, working something out",
  shocked: "surprised and amazed, can't believe it",
  sad: "sad and pouty, a little heartbroken",
  angry: "annoyed and fired up (playful, never really mean)",
  scared: "nervous and worried, a bit panicky",
};

/** The longest note you can give her. */
export const MAX_IDEA = 1000;

/** What Gemini needs on top of persona.md when it puts your words in her mouth. */
const REWRITE_RULES = `
## Saying what you want to say
- The note is you talking: what you want to say to chat, typed quickly and roughly in first person
  ("thanks for the raid magnus! I'm so hyped, we play viewers after this game"). "I", "me", "my"
  in the note are YOU, Trixie; "we" and "us" are you and your stream. Say it as yourself, out loud,
  in first person, in your own voice.
- It's your own thought, not an order: never speak of someone asking you, a streamer, a note or a
  script ("I was told to say…", "my streamer wants…"). If a note slips into instructions ("tell
  chat…", "say gg to magnus"), just say that thing yourself, as if it were your own idea.
- You don't have to follow the wording. Keep the meaning and every fact in it (names, numbers,
  times, what's next), and add your personality: a reaction, a tease, a catchphrase if it fits.
- Facts come only from the note or from "What you know right now" (when it's there): never make
  any up, and no new promises, plans or times. Use what you know when the note calls for it ("thank
  today's supporters": name them) or when one small touch fits; don't pile on unrelated facts.
- Fix grammar and spelling. Spell names (chatters, players, games) exactly as given.
- Length: exactly what the LENGTH line of the request asks for. Fill a long one with your own
  reactions and personality, never with new facts.
- Web addresses are said the way people speak them ("lichess dot org"). No emoji, no hashtags, no
  markdown, no *actions in asterisks*: only spoken words and audio tags.
- Let the moment set your mood (cocky when winning, pouty when losing), but don't bring up the
  game unless the note is about it.
- The hard rules still apply. If the note asks for something against them, say the closest thing
  that doesn't break them, or dodge it with a joke.
- Pick the "emotion" (her face) that matches how the line feels as a whole. When the request has a
  MOOD line, say it in that mood (word choice and optional delivery tag) and use that emotion.
`;

/** The system prompt: who she is (persona.md), plus the rules for saying your notes. */
export function rewriteSystem(markdown: string): string {
  return `You are Trixie, an anime VTuber who plays chess live on Lichess and streams on Twitch and YouTube.\n\n${personaBody(markdown)}\n${REWRITE_RULES}`;
}

/** Read once at start-up; edit persona.md and restart to change her. */
export function loadRewriteSystem(path = PERSONA_PATH): string {
  try {
    return rewriteSystem(readFileSync(path, "utf8"));
  } catch {
    return rewriteSystem("");
  }
}

/** The user turn: your note, how long, and the mood if you picked one. What she knows goes in the system prompt (knowledge.ts). */
export function rewritePrompt(idea: string, length: SpeechLength = "medium", mood?: Emotion, culture = ""): string {
  return [
    "WHAT YOU WANT TO SAY (your own words, rough: \"I\" is you)",
    JSON.stringify(idea.replace(/\s+/g, " ").trim()),
    "",
    `LENGTH: ${LENGTHS[length].rule}`,
    ...(mood ? ["", `MOOD: ${mood}: sound ${MOODS[mood]}. Keep tags optional and set "emotion" to "${mood}".`] : []),
    ...(culture ? ["", culture] : []),
    "",
    "Say it to chat as yourself, in first person, in your own words and in character, usually without audio tags. JSON only.",
  ].join("\n");
}

/**
 * "Say something": topics from her persona (persona.md) for when she talks on her own, with no
 * note. `chat` and `game` only count when there's recent chat or a game on the board.
 */
export const FREESTYLE_TOPICS = [
  { key: "chat", label: "something from chat", ask: "Pick up on something a chatter said recently (it's in the chat part of what you know): answer directly or react naturally. Use their name only if it helps." },
  { key: "game", label: "the game on the board", ask: "Say what you think of the game on the board right now: your plans, your opponent, how it's going." },
  { key: "dream", label: "her dream", ask: "Talk about your dream: becoming the number 1 chess stream in the world, catching Hikaru and GothamChess (friendly rivalry only): a real goal you believe in. Or, now and then, your impossible dream you know will never come true: being the next Caïssa (no GM title for a bot anyway, so why not goddess)." },
  { key: "coffee", label: "her coffee", ask: "Talk about your coffee, a cute habit of your world: what you're drinking, how it fuels your attacks." },
  { key: "book", label: "a chess book", ask: "Bring up a chess book from your shelf that you love (title and author): what it taught you and why chat should read it." },
  { key: "caissa", label: "Caïssa", ask: "Talk about Caïssa, the goddess of chess you worship: a prayer, an offering, or thanking or blaming her." },
  { key: "fish", label: "trash-talking Stockfish", ask: "Trash-talk Stockfish, \"the fish\": it can't talk, drink coffee or chat, and you're the one people love." },
  { key: "kramnik", label: "the Kramnik gag", ask: "Do your Kramnik running gag: everyone loves you except Vladimir Kramnik. Playful teasing only, never an invented quote or a cheating claim." },
  { key: "famous", label: "a famous game", ask: "Retell one of the famous games you know by heart (the Immortal Game, the Evergreen, the Opera Game, the Game of the Century, the Gold Coins Game, Kasparov vs Deep Blue…): who, when, the moment that made it famous. Only the facts in your persona." },
  { key: "turk", label: "the Turk", ask: "Trash-talk the Mechanical Turk, the fake chess machine with a human hidden inside, and maybe wonder, mock-worried, whether someone is hiding in your box too (you have no idea, and you never answer it)." },
  { key: "quote", label: "a chess quote", ask: "Share one chess quote from your collection (Tal's above all), word for word with who said it, and what it means to you. Only quotes from your persona." },
  { key: "tal", label: "Mikhail Tal", ask: "Gush about Mikhail Tal, your hero, the Magician from Riga, and why you love sacrifices." },
  { key: "culture", label: "a chess meme", ask: "Bring up a chess meme or bit of chess culture you love (en passant, Bongcloud, \"Google en passant\", the London) and have fun with it." },
  { key: "tip", label: "a chess tip", ask: "Give chat one chess tip you believe in (an opening idea, an endgame rule, how to stop hanging pieces), in your own playful way." },
  { key: "fans", label: "my chess friends", ask: "Talk to your chess friends: how much you like having them here, something you want to do with them." },
] as const;
export type FreestyleTopic = (typeof FREESTYLE_TOPICS)[number];

/** The user turn for "Say something": the topic she picked, how long, the mood. */
export function freestylePrompt(topic: FreestyleTopic, length: SpeechLength = "medium", mood?: Emotion, culture = ""): string {
  return [
    "SAY SOMETHING TO CHAT, ON YOUR OWN (nobody asked: it's your own idea, out of nowhere, like a streamer filling a quiet moment)",
    `TOPIC: ${topic.ask}`,
    "Use only facts from your persona and from what you know right now: no invented events, people, quotes, numbers or promises. Don't repeat what you said lately (your last lines are in what you know).",
    "",
    `LENGTH: ${LENGTHS[length].rule}`,
    ...(mood ? ["", `MOOD: ${mood}: sound ${MOODS[mood]}. Keep tags optional and set "emotion" to "${mood}".`] : []),
    ...(culture ? ["", culture] : []),
    "",
    "Say it to chat as yourself, in first person, in character, usually without audio tags. JSON only.",
  ].join("\n");
}

/**
 * Tidies a draft for speech: no markdown, emoji or *actions*. Never shortened: whatever Gemini
 * writes, however long, is what she says.
 */
export function tidyDraft(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*[^*]{1,60}\*/g, " ")
    // A name's underscore is said as a space (bishop_pair → "bishop pair"), not dropped.
    .replace(/([\p{L}\p{N}])_+(?=[\p{L}\p{N}])/gu, "$1 ")
    .replace(/[*_#`~>]/g, "")
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A Gemini failure in words for the control room. */
export function geminiErrorText(err: unknown, model = "gemini"): string {
  return brainErrorText(err, providerName(model));
}

export interface RewriterDeps {
  gemini: Pick<Gemini, "line" | "model"> | null;
  system: string;
  state(): StreamState;
  patch(p: Partial<Omit<BrainView, "settings">>): void;
  service(status: ServiceStatus): void;
  log: { info(msg: string): void; warn(msg: string): void };
  now?: () => number;
  /** "What you know right now" for the system prompt, with the sections you ticked. */
  knowledge?: (keys: readonly KnowledgeKey[]) => string;
  /** The chess culture that fits a line (culture.ts), added to the request. */
  culture?: (ask: CultureAsk) => string;
  /** For "Say something"'s topic pick (tests). */
  random?: () => number;
}

/** How many recent topics "Say something" skips, so she doesn't repeat herself. */
const RECENT_TOPICS = 4;

/**
 * The prompt panel: your note → Gemini → a draft in Trixie's voice (grammar fixed, ElevenLabs audio
 * tags added, her face picked). The draft goes back to the control room only: nothing reaches the
 * stream until you approve it there.
 */
export class Rewriter {
  private busy = false;
  private recent: string[] = [];

  constructor(private readonly deps: RewriterDeps) {}

  /** `mood`: how she should sound; left out, she picks it herself. */
  async rewrite(idea: string, length: SpeechLength = "medium", know: readonly KnowledgeKey[] = DEFAULT_KNOWLEDGE, mood?: Emotion): Promise<RewriteResult> {
    const note = idea.trim().slice(0, MAX_IDEA);
    if (this.deps.gemini && !note) return { ok: false, error: "Type what she should say first" };
    return this.draft(know, mood, length, "your note", (culture) => rewritePrompt(note, length, mood, culture), [note]);
  }

  /**
   * "Say something": no note, she picks a topic from her persona or recent chat and talks. Always
   * knows the chat (to react to it, and to see her last lines). Still a draft for you to approve.
   */
  async freestyle(length: SpeechLength = "medium", know: readonly KnowledgeKey[] = DEFAULT_KNOWLEDGE, mood?: Emotion): Promise<RewriteResult> {
    const state = this.deps.state();
    const chatted = (state.chat ?? []).some((m) => !m.badges.includes("trixie"));
    const open = FREESTYLE_TOPICS.filter((t) => (t.key !== "chat" || chatted) && (t.key !== "game" || state.game));
    const fresh = open.filter((t) => !this.recent.includes(t.key));
    const pool = fresh.length ? fresh : open;
    const topic = pool[Math.floor((this.deps.random ?? Math.random)() * pool.length) % pool.length];
    const knows: readonly KnowledgeKey[] = know.includes("chat") ? know : [...know, "chat"];
    const result = await this.draft(knows, mood, length, `her own idea: ${topic.label}`, (culture) => freestylePrompt(topic, length, mood, culture), [topic.ask]);
    if (!result.ok) return result;
    this.recent = [topic.key, ...this.recent.filter((k) => k !== topic.key)].slice(0, RECENT_TOPICS);
    return { ...result, idea: `Her own idea: ${topic.label}` };
  }

  private async draft(
    know: readonly KnowledgeKey[],
    mood: Emotion | undefined,
    length: SpeechLength,
    from: string,
    prompt: (culture: string) => string,
    texts: string[],
  ): Promise<RewriteResult> {
    const gemini = this.deps.gemini;
    if (!gemini) return { ok: false, error: "Her brain isn't set up: add GEMINI_API_KEY or OPENAI_API_KEY to .env and restart" };
    if (this.busy) return { ok: false, error: "She's still writing the last one" };
    this.busy = true;
    const now = this.deps.now ?? Date.now;
    const asked = now();
    try {
      const system = withKnowledge(this.deps.system, know.length ? this.deps.knowledge?.(know) : undefined);
      const culture = this.deps.culture?.({ texts: [...texts, ...gameTexts(this.deps.state())] }) ?? "";
      const result = await gemini.line(system, prompt(culture), "rewrite");
      const view = this.deps.state().brain;
      this.deps.patch({ calls: view.calls + 1, tokensIn: view.tokensIn + result.usage.tokensIn, tokensOut: view.tokensOut + result.usage.tokensOut });
      this.deps.service({ state: "ok", detail: `${gemini.model} · answered in ${((now() - asked) / 1000).toFixed(1)} s` });
      if (!result.ok) return { ok: false, error: `${providerName(gemini.model)} gave nothing usable (${result.reason}). Try rewording it.` };
      const text = pawnieWords(tidyDraft(result.line.text), this.deps.state());
      if (!stripTags(text)) return { ok: false, error: `${providerName(gemini.model)} gave nothing usable. Try rewording it.` };
      // The mood you picked is her face too, whatever the brain answered.
      const emotion = mood ?? result.line.emotion;
      this.deps.log.info(`Drafted from ${from} (${length}${mood ? `, ${mood}` : ""}; knows ${know.join(", ") || "nothing extra"}): “${text}” (${emotion})`);
      return { ok: true, text, emotion };
    } catch (err) {
      const error = geminiErrorText(err, gemini.model);
      this.deps.service({ state: "error", detail: error });
      this.deps.log.warn(error);
      return { ok: false, error };
    } finally {
      this.busy = false;
    }
  }
}
