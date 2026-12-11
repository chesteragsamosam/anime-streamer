import { challengeTerms } from "../shared/challenge-terms";
import { spokenName } from "../shared/voice";
import { readFeeling } from "../shared/feelings";
import type { ChatMessage, ClockSpeed, Emotion, StreamState } from "../shared/types";
import type { MessageKind } from "./brain/chat-filter";

/**
 * Chat replies in "scripted" mode: no Gemini, a hard-coded algorithm. The message is matched
 * against keyword rules (a greeting, "how do I play you?", "what's your rating?"…) in order; the
 * first that fits picks one of its pre-written answers, filled in with the chatter's name and
 * true facts from the stream. Nothing fits: a short answer for a mention, a question or chatter.
 * Whether she answers at all (and how often) is decided before this (server/brain/chat-filter.ts).
 */

interface Ctx {
  name: string;
  state: StreamState;
  now: number;
}

type Reply = [Emotion, (c: Ctx) => string];

interface Rule {
  id: string;
  match: RegExp;
  replies: Reply[];
}

const SPEEDS = ["bullet", "blitz", "rapid", "classical", "correspondence"] as ClockSpeed[];

/** Names read aloud: "Pawn_Storm99" → "Pawn Storm99". */
const spoken = spokenName;

/** How a viewer can play her right now, in one sentence. */
function howToPlay(s: StreamState): string {
  const lichessOpen = s.bot.mode !== "off" && Boolean(s.bot.account);
  const terms = challengeTerms(s.bot.settings?.challenge, lichessOpen, s.viewerQueue.settings);
  if (s.viewerQueue.settings?.open) return `Type "!challenge" and your Lichess name in chat, and you'll join the queue! ${terms ?? ""}`.trim();
  if (lichessOpen) return `Challenge ${spoken(s.bot.account!)} on Lichess and I'll see you on the board! ${terms ?? ""}`.trim();
  return "I'm not taking challenges right now, but stick around, that will change!";
}

function ratingLine(s: StreamState): string | null {
  const ratings = s.bot.ratings ?? {};
  const speed = (s.game?.speed as ClockSpeed | undefined) ?? SPEEDS.find((sp) => ratings[sp]);
  const r = speed ? ratings[speed] : undefined;
  return r && speed ? `My ${speed} rating is ${r.rating}${r.prov ? ", but it's still provisional" : ""}.` : null;
}

function recordLine(s: StreamState): string {
  const { wins, losses, draws } = s.record;
  if (!wins && !losses && !draws) return "No games finished yet this stream. Fresh start!";
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return `This stream I'm at ${n(wins, "win", "wins")}, ${n(losses, "loss", "losses")} and ${n(draws, "draw", "draws")}.`;
}

const inGame = (s: StreamState) => Boolean(s.game && s.game.status === "started");

/** Checked in this order; the first rule that matches answers. */
export const RULES: Rule[] = [
  {
    id: "play",
    match: /\b(how (do|can) i (play|challenge)|can i (play|challenge)|(play|challenge|game) (with |against |vs )?(you|u|trixie)|play me)\b/,
    replies: [
      ["happy", (c) => `[excited] You want to play me, ${c.name}? ${howToPlay(c.state)}`],
      ["smug", (c) => `[mischievously] Brave, ${c.name}. I like it. ${howToPlay(c.state)}`],
      ["happy", (c) => `[cheerful] Yes please, ${c.name}! ${howToPlay(c.state)}`],
    ],
  },
  {
    id: "rating",
    match: /\b(rating|elo)\b/,
    replies: [
      ["thinking", (c) => `[curious] ${ratingLine(c.state) ?? "I don't have a rating yet. Every game counts!"} Thanks for asking, ${c.name}!`],
      ["smug", (c) => `[confident] ${ratingLine(c.state) ?? "No rating yet, but it's coming!"} And it's only going up, ${c.name}.`],
    ],
  },
  {
    id: "record",
    match: /\b(record|score|how many (wins|games)|winning streak|losing streak)\b/,
    replies: [
      ["happy", (c) => `[cheerful] ${recordLine(c.state)} Thanks for keeping count, ${c.name}!`],
      ["thinking", (c) => `[thoughtful] Let me check, ${c.name}. ${recordLine(c.state)}`],
    ],
  },
  {
    id: "opening",
    match: /\bopening\b/,
    replies: [
      [
        "thinking",
        (c) =>
          c.state.game?.opening && inGame(c.state)
            ? `[curious] We're in the ${c.state.game.opening.name}, ${c.name}!`
            : `[playful] No game on right now, ${c.name}, so no opening yet!`,
      ],
    ],
  },
  {
    id: "engine",
    match: /\b(engine|stockfish|patricia|computer|cheat|cheating)\b/,
    replies: [
      ["smug", (c) => `[playful] My moves come from my chess engine, ${c.name}. The cute commentary is all me, though.`],
      ["happy", (c) => `[cheerful] Yep, an engine picks my moves, ${c.name}! I'm the one who gets nervous about them.`],
    ],
  },
  {
    id: "identity",
    match: /\b(are (you|u) (a |an )?(bot|ai|robot|real|human|person|program|machine|a guy|a man|a girl)|who are (you|u)|what are (you|u)|who voices|what (model|llm)|(chat ?gpt|gemini|llm)\b)/,
    replies: [
      ["smug", (c) => `[mischievously] What am I? I'm Trixie, ${c.name}. The rest is classified.`],
      ["thinking", (c) => `[curious] Hmm, ${c.name}, what makes you so sure YOU'RE human? Think about it.`],
      ["smug", (c) => `[playful] A lady never reveals her secrets, ${c.name}. Keep guessing, it's cute.`],
      ["happy", (c) => `[giggles] Real enough to beat you at chess, ${c.name}. Isn't that what matters?`],
      ["thinking", (c) => `[whispers] Maybe I'm a chess queen trapped in a computer, ${c.name}. Or a computer dreaming it's a chess queen.`],
    ],
  },
  {
    id: "howAreYou",
    match: /\b(how (are|r) (you|u)|how'?s it going|how you doing|you ok|you okay)\b/,
    replies: [
      [
        "happy",
        (c) => {
          const f: string = readFeeling(c.state.game, c.now).key;
          if (["overTheMoon", "happy", "goodNews", "won"].includes(f)) return `[smug] Doing great, ${c.name}! Can't you tell from the board?`;
          if (["scared", "holdingOn", "badNews", "worried", "lost"].includes(f)) return `[sad] Honestly, ${c.name}? The board is being mean to me. But I'll be okay!`;
          return `[cheerful] I'm good, ${c.name}! Thanks for asking. How are you?`;
        },
      ],
    ],
  },
  {
    id: "gg",
    match: /\b(gg|ggs|good game|well played|wp)\b/,
    replies: [
      ["happy", (c) => `[warmly] Thank you, ${c.name}! Good game indeed.`],
      ["smug", (c) => `[playful] GG, ${c.name}! That one was fun.`],
    ],
  },
  {
    id: "bye",
    match: /\b(bye|goodbye|good ?night|gn|cya|see ya|see you|gotta go)\b/,
    replies: [
      ["happy", (c) => `[warmly] Bye ${c.name}! Thanks for hanging out with me.`],
      ["sad", (c) => `[sad] Leaving already, ${c.name}? Okay, see you next time!`],
      ["happy", (c) => `[cheerful] Good night, ${c.name}! Dream about sacrifices.`],
    ],
  },
  {
    id: "greet",
    match: /\b(hi|hello|hey|heya|hiya|yo|sup|howdy|hola|good morning|good afternoon|good evening)\b/,
    replies: [
      ["happy", (c) => `[excited] Hi ${c.name}! Welcome in!`],
      ["happy", (c) => `[cheerful] Hey ${c.name}! Glad you're here.`],
      ["smug", (c) => `[playful] Oh, ${c.name} is here! Now the stream can really start.`],
      ["happy", (c) => `[warmly] Hello ${c.name}! Grab a seat, we're playing chess.`],
    ],
  },
  {
    id: "sac",
    match: /\b(sac|sacs|sacrifice|sacrifices)\b/,
    replies: [
      ["smug", (c) => `[excited] Sacrifices are Trixie's specialty, ${c.name}. You get me.`],
      ["happy", (c) => `[mischievously] Don't tempt me, ${c.name}. I'll sacrifice everything.`],
    ],
  },
  {
    id: "blunder",
    match: /\b(blunder|blundered|mistake|hung|hanging|oops)\b/,
    replies: [
      ["sad", (c) => `[pouting] It wasn't a blunder, ${c.name}. It was a creative decision.`],
      ["shocked", (c) => `[gasps] Shh, ${c.name}! Don't let my opponent hear you.`],
    ],
  },
  {
    id: "compliment",
    match: /\b(cute|adorable|pretty|love you|love u|love trixie|best|amazing|awesome|goat|genius|great)\b/,
    replies: [
      ["happy", (c) => `[giggles] Aww, thank you ${c.name}! You're making me blush.`],
      ["smug", (c) => `[smug] I know, ${c.name}. But it's nice to hear.`],
      ["happy", (c) => `[warmly] That's so sweet, ${c.name}. Thank you!`],
    ],
  },
  {
    id: "laugh",
    match: /\b(lol|lmao|lmfao|haha+|hehe+|rofl|xd)\b/,
    replies: [
      ["happy", (c) => `[laughs] Glad you're having fun, ${c.name}!`],
      ["smug", (c) => `[giggles] I'm funny and good at chess, ${c.name}. Rare combo.`],
    ],
  },
];

/** Nothing matched: a short answer by kind of message. */
const FALLBACK: Record<MessageKind, Reply[]> = {
  newcomer: [
    ["happy", (c) => `[excited] Oh, a new face! Welcome to the stream, ${c.name}! Make yourself at home with the Little Trixlings.`],
    ["smug", (c) => `[playful] Welcome, ${c.name}! You found the best chess stream on the internet. Stick around, it only gets better.`],
    ["happy", (c) => `[warmly] Hi ${c.name}, first time here? Welcome in! Subscribe so you catch the next game.`],
    ["happy", (c) => `[cheerful] A new Little Trixling! Welcome, ${c.name}. Grab a seat, we're playing chess.`],
  ],
  mention: [
    ["happy", (c) => `[cheerful] I see you, ${c.name}! Thanks for being here.`],
    ["thinking", (c) => `[curious] Hmm? You called, ${c.name}?`],
    ["happy", (c) => `[playful] ${c.name}, you have my full attention. Well, most of it. There's a chess game too.`],
  ],
  question: [
    ["thinking", (c) => `[thoughtful] Ooh, good question, ${c.name}. Let me think about that one.`],
    ["thinking", (c) => `[curious] That's a tricky one, ${c.name}! What do you think?`],
    ["smug", (c) => `[playful] Great question, ${c.name}. I'll answer it right after I win this game.`],
  ],
  chatter: [
    ["happy", (c) => `[cheerful] I hear you, ${c.name}!`],
    ["thinking", (c) => `[curious] Interesting, ${c.name}. Tell me more!`],
    ["happy", (c) => `[warmly] Thanks for chatting with me, ${c.name}.`],
  ],
};

/** Answers kept from repeating until the others in their rule were used. */
const RECENT = 40;

export class ScriptedChat {
  private recent: string[] = [];

  constructor(private readonly rnd: () => number = Math.random) {}

  /** The rule that answers this message, if any. */
  static ruleFor(text: string): string | null {
    const t = text.toLowerCase();
    return RULES.find((r) => r.match.test(t))?.id ?? null;
  }

  reply(message: Pick<ChatMessage, "displayName" | "text">, kind: MessageKind, state: StreamState, now = Date.now()): { text: string; emotion: Emotion; rule: string } {
    const ruleId = ScriptedChat.ruleFor(message.text);
    const rule = RULES.find((r) => r.id === ruleId);
    // A newcomer gets a welcome, unless they asked something a rule answers (beyond hello).
    const welcome = kind === "newcomer" && (!rule || rule.id === "greet");
    const pool = rule && !welcome ? rule.replies : FALLBACK[kind];
    const id = rule && !welcome ? rule.id : `fallback_${kind}`;
    const keyed = pool.map((_, i) => [`${id}:${i}`, i] as const);
    const fresh = keyed.filter(([k]) => !this.recent.includes(k));
    const choices = fresh.length ? fresh : keyed;
    const [key, index] = choices[Math.min(choices.length - 1, Math.floor(this.rnd() * choices.length))];
    this.recent = [key, ...this.recent.filter((k) => k !== key)].slice(0, RECENT);
    const [emotion, write] = pool[index];
    return { text: write({ name: spoken(message.displayName), state, now }), emotion, rule: id };
  }
}
