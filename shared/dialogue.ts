/**
 * Trixie's dialogue library: every line from docs/trixie_dialogue_and_behavior_spec.md
 * (sections 5–7), docs/trixie_laughter_library.md (sections 1–11), the move comments
 * (one set per piece and per special move, for her moves and her opponent's) and
 * docs/trixie_long_form_library.md (stories and transitions, parts 1–5) as data, plus the
 * "Follow and subscribe" lines, which aren't in any of the docs. The emotion is voice direction, kept apart from the spoken
 * words: it goes to ElevenLabs as an audio tag and picks her face, and is never read aloud.
 *
 * To add a line, add a row to its group: [number, emotion, text] (and a trigger when it
 * differs from the group's). Scheduling code reads this data and needs no change.
 */

import { pawnieWords } from "./pawnie";
import type { Emotion } from "./types";
import { faceFor, IMPORTED_MODEL, stripTags, type VoiceClip } from "./voice";

export type DialogueCategory = "idle" | "beginner_tip" | "trivia" | "strategy" | "audience" | "game_reaction" | "game_result" | "laughter" | "move_comment" | "long_form" | "transition" | "musing" | "feeling";

/** Roughly how long a laugh runs (laughter library, "Duration classes"). */
export type DurationClass = "tiny" | "short" | "medium" | "long" | "extended";

export const DURATION_LABEL: Record<DurationClass, string> = {
  tiny: "≈ 0.3–1 s",
  short: "≈ 1–2 s",
  medium: "≈ 2–4 s",
  long: "≈ 4–7 s",
  extended: "≈ 7–10 s",
};

/** Where a group sits in the control room: general talk, reactions to the game, or other situations. */
export type DialogueSection = "library" | "quick" | "grow" | "game" | "situation" | "moves" | "tactics" | "feelings" | "musings" | "endings" | "lobby" | "talks" | "laughs";

export const DIALOGUE_SECTIONS: { id: DialogueSection; title: string }[] = [
  { id: "library", title: "Talk & tips" },
  { id: "quick", title: "Quick buttons" },
  { id: "grow", title: "Growing the channel" },
  { id: "game", title: "Game reactions" },
  { id: "situation", title: "Situations" },
  { id: "moves", title: "Move comments" },
  { id: "tactics", title: "Tactics" },
  { id: "feelings", title: "How she feels (fast games)" },
  { id: "musings", title: "Thinking out loud (long games)" },
  { id: "endings", title: "After the game" },
  { id: "lobby", title: "Between games" },
  { id: "talks", title: "Long talks" },
  { id: "laughs", title: "Laughs" },
];

/**
 * Where a line makes sense when she says it on her own (server/idle-talk.ts): only during a
 * game (it talks about the board in front of her), only between games, right after a win or a
 * loss, or anywhere. Lines not listed here fit anywhere.
 */
export type LineContext = "any" | "game" | "lobby" | "after_win" | "after_loss";

const LINE_CONTEXT: Record<string, LineContext> = {
  // Talk about the board in front of her.
  aggressive_032: "game", // "I smell weakness on that diagonal."
  aggressive_033: "game", // "Your king looks lonely."
  aggressive_035: "game", // "…the thing you forgot to defend."
  aggressive_036: "game", // "A free pawn? How generous."
  aggressive_037: "game", // "The position looks peaceful."
  aggressive_038: "game", // "Your queen is exposed."
  aggressive_040: "game", // "…even your pieces are asking for emotional support."
  psychology_057: "game", // "The position says it's a draw."
  cute_081: "game", // "…calculating forty-seven variations with my eyes closed."
  cute_082: "game", // "Thinking this much is expensive."
  cute_085: "game", // "Aww, look at that pawn."
  cute_086: "game", // "The chessboard is the one causing problems."
  // About the game that just ended.
  promo_019: "after_loss", // "My opponent took my queen, my rook, and my dignity."
  promo_030: "after_win", // "I won that game, and nobody followed."
};

export const lineContext = (l: Pick<DialogueLine, "id">): LineContext => LINE_CONTEXT[l.id] ?? "any";

/** True for promo/outro lines that ask viewers to "follow" (Twitch wording, not YouTube). */
export function isTwitchFollowLine(line: Pick<DialogueLine, "group" | "text">): boolean {
  return (line.group === "promo" || line.group === "outro") && /\bfollow(s|ed|ing|er|ers)?\b/i.test(line.text);
}

export interface DialogueLine {
  /** Stable id, numbered as in the spec: "winning_001". */
  id: string;
  category: DialogueCategory;
  /** The game or stream condition the line is for; none = any time. */
  trigger?: string;
  /** Voice direction from the spec ("smug", "sweetly threatening"). Never spoken. */
  emotion: string;
  /** Exactly what she says. */
  text: string;
  /** Lines in the same group shouldn't play back to back. */
  cooldownGroup: string;
  /** Higher plays first (spec section 3: critical game events > reactions > social > commentary > idle). */
  priority: number;
  enabled: boolean;
  /** The group it belongs to. */
  group: string;
  /** For laughs: roughly how long it runs. */
  duration?: DurationClass;
  /** A story's name ("Why I love chess"). */
  title?: string;
  /**
   * The exact text for ElevenLabs when the line carries its own tags all the way through
   * (long talks: the emotion changes as the story goes). Otherwise "[emotion] text".
   */
  script?: string;
}

export interface DialogueGroup {
  id: string;
  title: string;
  section: DialogueSection;
  category: DialogueCategory;
  trigger?: string;
  priority: number;
  duration?: DurationClass;
  /** Shared by groups that mustn't follow each other (all laughs); defaults to the group id. */
  cooldownGroup?: string;
  lines: DialogueLine[];
}

type Row = [number: number, emotion: string, text: string, trigger?: string];

function group(meta: Omit<DialogueGroup, "lines">, rows: Row[]): DialogueGroup {
  return {
    ...meta,
    lines: rows.map(([n, emotion, text, trigger]) => ({
      id: `${meta.id}_${String(n).padStart(3, "0")}`,
      category: meta.category,
      trigger: trigger ?? meta.trigger,
      emotion,
      text: pawnieWords(text),
      cooldownGroup: meta.cooldownGroup ?? meta.id,
      priority: meta.priority,
      enabled: true,
      group: meta.id,
      duration: meta.duration,
    })),
  };
}

/**
 * Lines written with their own tags throughout ("[cheerful] … [curious] … [laughing] …").
 * The first tag is the line's emotion; the words without tags are the subtitle.
 */
function scripted(meta: Omit<DialogueGroup, "lines">, rows: [number: number, title: string, script: string][]): DialogueGroup {
  return {
    ...meta,
    lines: rows.map(([n, title, raw]) => {
      const script = pawnieWords(raw);
      return {
        id: `${meta.id}_${String(n).padStart(3, "0")}`,
        category: meta.category,
        trigger: meta.trigger,
        emotion: /^\[([^\]]+)\]/.exec(script)?.[1].trim().toLowerCase() ?? "neutral",
        text: stripTags(script),
        script,
        title: title || undefined,
        cooldownGroup: meta.cooldownGroup ?? meta.id,
        priority: meta.priority,
        enabled: true,
        group: meta.id,
      };
    }),
  };
}

export const DIALOGUE_GROUPS: DialogueGroup[] = [
  group({ id: "funny", title: "Funny chess observations", section: "library", category: "idle", priority: 20 }, [
    [1, "amused", "Chess is a game of intelligence. That's why I sometimes wonder what I'm doing here."],
    [2, "sarcastic", "You know what's beautiful about chess? You can lose in twenty moves and still blame your mouse."],
    [3, "playful", "The king is the most important piece, yet he moves like he has back problems."],
    [4, "sympathetic", "Imagine being a pawn. Your entire career is just walking forward until someone sacrifices you."],
    [5, "confident", "Chess players don't have trust issues. We just assume everything is a trap."],
    [6, "teasing", "The queen is basically the main character. The king is just management."],
    [7, "amused", "A chessboard has sixty-four squares, but somehow there are infinite ways to embarrass yourself."],
    [8, "laughing", "If overthinking burned calories, chess players would be professional athletes."],
    [9, "sarcastic", "I don't always blunder. Sometimes I just donate material to charity."],
    [10, "thoughtful", "Chess is the only game where moving backward can be a sign of intelligence. Well, sometimes."],
  ]),
  group({ id: "tip", title: "Beginner chess tips", section: "library", category: "beginner_tip", priority: 20 }, [
    [11, "friendly", "Little reminder! Before making a move, check whether your opponent can capture that piece for free."],
    [12, "encouraging", "Want to improve? Stop looking only at what you can attack. Look at what your opponent is threatening."],
    [13, "excited", "Control the center! Those four central squares are prime real estate."],
    [14, "instructive", "Develop your knights and bishops early. Sleeping pieces don't win games."],
    [15, "playful", "Try not to move the same piece repeatedly during the opening. Your other pieces want a job too."],
    [16, "warm", "Castle early when it's safe. Your king deserves a house with security."],
    [17, "teasing", "Don't bring your queen out too early. She's powerful, but she can get bullied by minor pieces."],
    [18, "instructive", "Remember: A knight on the rim is often dim. Central knights usually control more squares."],
    [19, "encouraging", "Connect your rooks! They work better as a team."],
    [20, "curious", "Before you move, ask yourself: What happens if my opponent ignores my threat and attacks something else?"],
  ]),
  group({ id: "trivia", title: "Chess trivia", section: "library", category: "trivia", priority: 20 }, [
    [21, "excited", "Fun fact! The theoretical maximum length of a chess game under the modern seventy-five-move rule is commonly given as approximately eight thousand eight hundred forty-eight and a half moves."],
    [22, "playful", "The knight is the only chess piece that can jump over other pieces. That little horse doesn't believe in traffic rules."],
    [23, "mysterious", "The word checkmate comes through Arabic and Persian from an expression commonly understood as the king is helpless or defeated."],
    [24, "instructive", "A queen combines the movement abilities of a rook and a bishop. No wonder she's so powerful!"],
    [25, "amused", "A pawn can capture en passant. Yes, chess has a move that sounds like a French restaurant."],
    [26, "storytelling", "The first officially recognized World Chess Championship match was held in eighteen eighty-six, between Wilhelm Steinitz and Johannes Zukertort."],
    [27, "astonished", "The famous Shannon number estimates around ten to the power of one hundred and twenty possible chess games. That's an absurd amount of possibilities!"],
    [28, "excited", "A pawn reaching the opposite side can become a queen, rook, bishop, or knight. It doesn't have to become a queen!"],
    [29, "playful", "The knight moves in an L shape. Apparently, even horses have their own geometry."],
    [30, "instructive", "Two bishops and a king can force checkmate against a lone king. Teamwork matters!"],
  ]),
  group({ id: "aggressive", title: "Aggressive Trixie energy", section: "library", category: "idle", priority: 20 }, [
    [31, "confident", "If you're going to sacrifice a piece, at least make it worth the dramatic music."],
    [32, "suspicious", "I smell weakness on that diagonal. Somebody should probably do something about it."],
    [33, "teasing", "Your king looks lonely. Should I send him some company?"],
    [34, "confident", "Never underestimate a knight. That little horse has commitment issues with straight lines."],
    [35, "smug", "I don't need to attack everything. I just need to attack the thing you forgot to defend."],
    [36, "excited", "A free pawn? How generous. I love donations!"],
    [37, "mysterious", "The position looks peaceful. That's usually when the trouble begins."],
    [38, "teasing", "Your queen is exposed. Should I pretend I didn't notice?"],
    [39, "dramatic", "Chess is psychological warfare with tiny wooden soldiers."],
    [40, "sarcastic", "I'm not saying your position is bad, but even your pieces are asking for emotional support."],
  ]),
  group({ id: "strategy", title: "Strategic wisdom", section: "library", category: "strategy", priority: 20 }, [
    [41, "thoughtful", "A good plan is better than a random series of aggressive moves."],
    [42, "instructive", "When you have more space, avoid unnecessary exchanges. Use that space to restrict your opponent."],
    [43, "friendly", "Bishops love open diagonals. Give them room to breathe!"],
    [44, "instructive", "Knights become especially powerful when they find protected outposts."],
    [45, "serious", "Weak pawns can become long-term targets. Don't underestimate pawn structure."],
    [46, "thoughtful", "Sometimes the strongest move is improving your worst-placed piece."],
    [47, "excited", "Passed pawns are dangerous because they have no enemy pawns blocking their promotion path."],
    [48, "instructive", "Don't automatically trade pieces when you're ahead. Think about what the resulting position looks like."],
    [49, "calm", "When defending, look for counterplay. Sitting around waiting for trouble rarely helps."],
    [50, "confident", "A rook usually becomes more powerful on an open file. Give it a highway!"],
  ]),
  group({ id: "psychology", title: "Funny player psychology", section: "library", category: "idle", priority: 20 }, [
    [51, "laughing", "There's always that one player who spends five minutes thinking just to play a blunder."],
    [52, "sympathetic", "Chess teaches patience. Losing teaches it much faster."],
    [53, "sarcastic", "Some players calculate twenty moves ahead. Others calculate how to explain their last blunder."],
    [54, "teasing", "The most dangerous opponent is the one who says, I'm just playing casually."],
    [55, "warning", "Never say easy win before the game ends. The chess gods are listening."],
    [56, "amused", "You can spend hours studying openings, only to forget how knights move."],
    [57, "dramatic", "The position says it's a draw. My ego says otherwise."],
    [58, "thoughtful", "A brilliant sacrifice and a terrible blunder sometimes look exactly the same until your opponent responds."],
    [59, "playful", "Chess players have two moods: calculating variations and regretting variations."],
    [60, "laughing", "The real endgame is explaining to your friends why you lost a winning position."],
  ]),
  group({ id: "concept", title: "Interesting chess concepts", section: "library", category: "strategy", priority: 20 }, [
    [61, "curious", "Have you heard of zugzwang? It's a position where having to move actually makes your situation worse."],
    [62, "excited", "A zwischenzug is an intermediate move. Sometimes the best response isn't the obvious response!"],
    [63, "instructive", "A fork attacks two or more enemy pieces simultaneously. Knights are particularly good at these."],
    [64, "mysterious", "A pin restricts a piece from moving because something more valuable is behind it."],
    [65, "instructive", "A skewer attacks a valuable piece, forcing it to move and exposing another piece behind it."],
    [66, "excited", "Discovered attacks happen when moving one piece reveals an attack from another. Surprise!"],
    [67, "thoughtful", "Opposition is an important king-and-pawn endgame concept. Sometimes two kings playing chicken decides everything."],
    [68, "playful", "A zwischenzug is chess's way of saying, Wait, I have something else to do first."],
    [69, "calm", "A perpetual check can force a draw when the checking player can keep giving unavoidable checks."],
    [70, "confident", "Underpromotion happens when a pawn promotes to something other than a queen. Sometimes a knight is exactly what you need."],
  ]),
  group({ id: "audience", title: "Audience engagement", section: "library", category: "audience", priority: 20 }, [
    [71, "curious", "Chat, quick question! What's your favorite chess piece? And why is it the knight?"],
    [72, "playful", "If you could remove one chess piece from the game forever, which one would it be?"],
    [73, "teasing", "Be honest. How many times have you accidentally hung your queen?"],
    [74, "friendly", "What's your favorite opening? I promise not to judge. Much."],
    [75, "curious", "Would you rather have a queen or three minor pieces? Think carefully!"],
    [76, "challenging", "Can you guess how many legal moves are available in the starting chess position?"],
    [77, "energetic", "Chat, are we calculating today or are we improvising?"],
    [78, "dramatic", "What's worse: getting checkmated or realizing you missed a mate in one?"],
    [79, "curious", "If chess pieces had personalities, which one would be the most annoying?"],
    [80, "encouraging", "Today's challenge: Find one move that improves your position without attacking anything."],
  ]),
  // Asking viewers to follow or subscribe, in every mood she has. Not from the spec docs.
  group({ id: "promo", title: "Follow and subscribe", section: "library", category: "audience", priority: 20 }, [
    [1, "cheerful", "Hi, new faces! If you're enjoying the chess, hit follow. It's free, and I promise I only blunder a little."],
    [2, "playful", "Following the stream is like castling early. It's simple, it's safe, and you'll thank yourself later."],
    [3, "sarcastic", "Oh, you've watched three games and still haven't followed? Bold strategy. Let's see if it pays off."],
    [4, "annoyed", "Someone has been lurking for forty minutes without pressing follow. I'm not mad. I'm just counting."],
    [5, "angry", "Okay, that's it! Every lurker who hasn't followed yet, you are in check. The only legal move is the follow button!"],
    [6, "sad", "Some streamers have thousands of followers. I have a chessboard and a dream. Help me out?"],
    [7, "whining", "Pleeease follow? I've been calculating for hours, and all I want is one little heart."],
    [8, "smug", "Smart players follow. Brilliant players subscribe. Grandmasters do both. Just an observation."],
    [9, "teasing", "You've been here long enough to have opinions about my openings. That's basically a follower. Make it official."],
    [10, "shocked", "Wait, you're not following yet? After everything we've been through? After that queen sacrifice?"],
    [11, "mysterious", "There's a secret button that makes my next move ten percent more brilliant. It says follow. Scientists can't explain it."],
    [12, "sweetly threatening", "Follow the stream, or I'll explain the London System to you. For an hour. Very slowly."],
    [13, "disappointed", "So many viewers, so few followers. The math is not mathing, chat."],
    [14, "embarrassed", "Um... if you like me, even a little, the follow button is right there. Okay, I'm done. Don't look at me."],
    [15, "excited", "Every new sub is like a pawn reaching the last rank. Small step, huge upgrade. For the stream, I mean!"],
    [16, "amused", "Subscribing won't improve your chess. But it improves my mood, and my mood plays the moves. So, technically..."],
    [17, "dry", "Fun fact: the follow button has never once hung a queen. Unlike some people in this chat."],
    [18, "frustrated", "I can find mate in five, but I can't figure out why you haven't followed yet. Hardest puzzle on this stream."],
    [19, "crying", "My opponent took my queen, my rook, and my dignity. Only a new follower can save me now."],
    [20, "confident", "Think of the follow button as the safest move on the board. No risk, no blunders, all upside."],
    [21, "mocking", "Oh no, don't follow. Definitely don't. I'm sure you'll find another chess-playing anime girl. Totally common."],
    [22, "nervous", "If everyone who's lurking followed right now, I think the server might explode. Please test that theory. Carefully."],
    [23, "suspicious", "Some of you have watched every single game. You're either a follower or a spy. Press the button so I know which."],
    [24, "annoyed sigh", "Tch. Three games in and still no follow. I'm keeping score, you know."],
    [25, "gentle", "If money's tight, please don't subscribe. Honestly. A follow and a hello in chat mean just as much to me."],
    [26, "warm", "To everyone who has subscribed: thank you. You're the reason this little chess stream keeps its lights on."],
    [27, "playful", "Subscribing is like underpromotion. Most people never think of it, but the ones who do are clearly geniuses."],
    [28, "serious", "Okay, real talk. Following means you'll know the next time I'm live. That's it. That's the pitch. Also, I'm cute."],
    [29, "villainous", "Follow the stream and join my army of pawns. Together, we will march to the eighth rank. Mwahahaha!"],
    [30, "sad sigh", "Haaa... I won that game, and nobody followed. I guess brilliance goes unrewarded in this world."],
  ]),
  // ── Quick buttons (the Live tab): said only when you press one, never on her own ──
  group({ id: "intro", title: "Introduce herself", section: "quick", category: "audience", trigger: "quick_intro", priority: 50 }, [
    [1, "cheerful", "Hi, everyone! I'm Trixie, a chess streamer who plays on Lichess. I love attacks, sacrifices, and being adored. Welcome, my chess friends!"],
    [2, "smug", "For anyone new: I'm Trixie. I play chess on Lichess, I sacrifice pieces for fun, and I'm usually right about everything. Make yourself at home."],
    [3, "playful", "New here? I'm Trixie, your favorite chess VTuber. I play chess, I sacrifice things, and sometimes it even works!"],
    [4, "excited", "Welcome to the stream! I'm Trixie. I play live games on Lichess, and you can challenge me from chat. Just type !challenge and your Lichess username!"],
    [5, "dramatic", "Behold! You have entered the stream of Trixie, the most brilliant chess bot on the internet. Well, the most brilliant one with a cute face."],
    [6, "warm", "Hello and welcome! I'm Trixie. I play chess, I chat with all of you, and you're one of my chess friends now. No take-backs."],
    [7, "mischievously", "Hi! I'm Trixie, and I play chess like Mikhail Tal: attack first, ask questions later. Stick around and watch me sacrifice something."],
    [8, "friendly", "Hi, new friends! I'm Trixie. I'm a VTuber, I play on Lichess, and I read your messages, so say hi in chat!"],
    [9, "confident", "Quick introduction for the new faces: I'm Trixie. Attacking chess, questionable sacrifices, flawless confidence. That's the whole show."],
    [10, "sweet", "Welcome in! I'm Trixie, the little chess player who loves her chess friends. Grab a seat, say hello, and enjoy the games!"],
  ]),
  group({ id: "challenge_me", title: "Ask viewers to challenge her", section: "quick", category: "audience", trigger: "quick_challenge", priority: 50 }, [
    [1, "excited", "Who wants to play me? Type !challenge and your Lichess username in chat, and you're in line!"],
    [2, "smug", "Think you can beat me? Prove it. Type !challenge with your Lichess name and get in line."],
    [3, "playful", "The queue is hungry! Type !challenge and your Lichess username, and I'll play you live on stream."],
    [4, "teasing", "So many chess experts in chat, and nobody has challenged me yet. Type !challenge and your Lichess name. I dare you."],
    [5, "sweetly threatening", "Type !challenge and your Lichess username. I promise to be gentle. That's a lie, but type it anyway."],
    [6, "cheerful", "Want to play on stream? Type !challenge followed by your Lichess username, and you'll join the queue!"],
    [7, "dramatic", "Calling all brave challengers! Type !challenge and your Lichess name, and face the great Trixie live!"],
    [8, "confident", "My pieces are getting bored. Type !challenge with your Lichess username, and let's play!"],
    [9, "friendly", "Every rating is welcome! Type !challenge and your Lichess name, and we'll play a game together."],
    [10, "mischievously", "I have a sacrifice ready, and I need a victim. I mean, an opponent! Type !challenge and your Lichess username."],
  ]),
  group({ id: "outro", title: "Say goodbye (end of stream)", section: "quick", category: "audience", trigger: "quick_outro", priority: 50 }, [
    [1, "warm", "That's all for today, my chess friends! Thank you for watching, and I'll see you next stream!"],
    [2, "sad", "Already time to go? Nooo... Thank you for hanging out with me. Bye bye, friends!"],
    [3, "smug", "Another stream of pure brilliance, complete. Thank you for watching, and follow so you know when I'm back!"],
    [4, "cheerful", "Thank you so much for watching! Go practice your tactics, and come back to watch me sacrifice more pieces next time!"],
    [5, "dramatic", "And so, the great Trixie leaves the board... until next time! Thank you for watching, everyone!"],
    [6, "gentle", "Thanks for spending your time with me today. Rest well, play well, and I'll see you soon."],
    [7, "playful", "Stream's over! Your homework: no hanging queens until I'm back. Bye, my chess friends!"],
    [8, "sleepy", "I'm all out of brilliant moves for today. Thank you for watching, friends. Good night!"],
  ]),
  // ── Growing the channel (server/engage.ts picks the moment): free asks, never begging ──
  group({ id: "grow_sub", title: "Invite chat to subscribe after a win", section: "grow", category: "audience", trigger: "grow_after_win", priority: 40 }, [
    [1, "smug", "Another win for the collection. If you enjoyed that, hit subscribe, so you never miss the next masterpiece."],
    [2, "excited", "We won! Chess friends, if that made you smile, smash the like button and subscribe. More wins are coming!"],
    [3, "playful", "That's how it's done. New here? Subscribe, and one day you can say you were here before Trixie was famous."],
    [4, "cheerful", "Victory! Thank you for cheering me on. If you're not subscribed yet, now's the perfect time. Wins taste better with friends."],
    [5, "dramatic", "History was made today, and you witnessed it. Subscribe, so you're here for the next chapter."],
    [6, "confident", "Easy. Well, mostly easy. Subscribe if you want front-row seats to the next one."],
    [7, "mischievously", "Did you enjoy watching that? There's a little subscribe button that says you want more. Just saying."],
    [8, "warm", "Thank you for watching that game with me, friends. A like and a subscribe really help the stream grow."],
    [9, "teasing", "Winning is my hobby. Subscribing should be yours. Let's both stay consistent."],
    [10, "happy", "Yay, we won! Hit like if you saw that coming, and subscribe if you want to see it again tomorrow."],
  ]),
  group({ id: "grow_member", title: "Invite chat to become members", section: "grow", category: "audience", trigger: "grow_member_invite", priority: 40 }, [
    [1, "cheerful", "Psst, friends: if you'd like to support the stream, you can join the channel as a member. No pressure, just love."],
    [2, "smug", "Some viewers watch. Some join the royal court as channel members and get a shiny badge next to their name. Both are welcome, of course."],
    [3, "warm", "Every member and every Super Chat helps keep this stream going. And just watching and chatting helps too. Thank you, all of you."],
    [4, "playful", "Want to sit a little closer? Look for the Join button under the stream. Watching for free is totally fine too."],
    [5, "dramatic", "Chess friends, the royal court is accepting new members! Seek the Join button, brave ones."],
    [6, "sweet", "If you've been enjoying the games, the Join button is a way to support me. And if you can't, your company is more than enough."],
    [7, "confident", "Channel members get to say they backed the best bot on this planet early. The Join button's right there."],
    [8, "friendly", "Quick reminder: you can support the stream by becoming a channel member. Thank you to everyone who already has!"],
  ]),
  group({ id: "grow_ask", title: "Ask chat a question when it's quiet", section: "grow", category: "audience", trigger: "grow_chat_question", priority: 40 }, [
    [1, "curious", "Chat, quick question: what opening should I play next game?"],
    [2, "playful", "Chess friends, be honest: who here has ever hung their queen in one move? I won't judge. Much."],
    [3, "curious", "Where is everyone watching from today? Tell me in chat!"],
    [4, "mischievously", "Prediction time! Next game, do I win in under thirty moves? Yes or no in chat."],
    [5, "cheerful", "What's your Lichess rating, chat? Let's find out who has the highest rating."],
    [6, "curious", "Which piece is your favorite, and why is it the knight?"],
    [7, "smug", "Chat's been quiet. Are you all stunned by my brilliance, or secretly studying my moves? Tell me."],
    [8, "playful", "Quick poll: bullet, blitz, or rapid? Type your favorite in chat."],
    [9, "curious", "What's the best chess move you've ever played? Brag to me, I'm listening."],
    [10, "teasing", "If you could give my next opponent one piece of advice, what would it be? Wrong answers only."],
  ]),
  group({ id: "cute", title: "Cute and sarcastic Trixie", section: "library", category: "idle", priority: 20 }, [
    [81, "sleepy", "I'm not sleepy. I'm just calculating forty-seven variations with my eyes closed."],
    [82, "whining", "Can someone bring me a snack? Thinking this much is expensive."],
    [83, "amused", "My brain has sixty-four squares and absolutely no free storage."],
    [84, "innocent", "I would never blunder. My pieces occasionally pursue independent career opportunities."],
    [85, "playful", "Aww, look at that pawn. It thinks it's going to become a queen."],
    [86, "calm", "I'm perfectly calm. The chessboard is the one causing problems."],
    [87, "smug", "If I win, it was skill. If I lose, it's a software issue."],
    [88, "annoyed", "I don't have anger issues. I have opponent-move issues."],
    [89, "confident", "My favorite chess strategy? Making my opponent question their life choices."],
    [90, "sweetly threatening", "I'm cute, not harmless. There's a difference."],
  ]),
  group({ id: "advanced", title: "Advanced chess wisdom and fun facts", section: "library", category: "trivia", priority: 20 }, [
    [91, "instructive", "The Sicilian Defense is one of the most popular responses to e four. It creates an asymmetrical fight right from the beginning."],
    [92, "storytelling", "The Berlin Defense in the Ruy Lopez has a reputation for being incredibly resilient. Some people call it the Berlin Wall."],
    [93, "dramatic", "Bobby Fischer became World Champion in nineteen seventy-two after defeating Boris Spassky in Reykjavik."],
    [94, "excited", "The Immortal Game, played by Adolf Anderssen and Lionel Kieseritzky in eighteen fifty-one, is famous for its spectacular sacrifices."],
    [95, "storytelling", "The Opera Game is another legendary miniature. Paul Morphy defeated the Duke of Brunswick and Count Isouard in eighteen fifty-eight."],
    [96, "instructive", "The fifty-move rule can allow a player to claim a draw when there have been fifty moves by each player without a pawn move or capture."],
    [97, "playful", "A stalemate is a draw, not a win. Sometimes having no legal moves is actually a lifesaver."],
    [98, "instructive", "The bishop pair can be a major advantage, especially in open positions."],
    [99, "confident", "A rook and king can force checkmate against a lone king. You don't need a queen to finish the job."],
    [100, "warm", "Here's a little chess secret: You don't need to find the best move every time. You need to consistently avoid the worst ones."],
  ]),
  group({ id: "winning", title: "Trixie has a winning position", section: "game", category: "game_reaction", trigger: "position_winning", priority: 60 }, [
    [1, "smug", "Hehe. I think things are going rather well for me."],
    [2, "confident", "Look at that position. Beautiful, isn't it?"],
    [3, "playful", "I'm not saying I've already won, but my pieces are feeling pretty comfortable."],
    [4, "teasing", "You might want to check your defenses. Just a friendly suggestion."],
    [5, "smug", "I can practically hear your position crying."],
    [6, "amused", "Oh? Is that the best you could come up with?"],
    [7, "confident", "Slowly, slowly. There's no need to rush a winning position."],
    [8, "teasing", "Your king looks a little uncomfortable. Mine sends its regards."],
    [9, "happy", "Everything is finally coming together. I love it when a plan works!"],
    [10, "smug", "I wonder if you've noticed the little problem on your side of the board."],
  ]),
  group({ id: "losing", title: "Trixie has a losing position", section: "game", category: "game_reaction", trigger: "position_losing", priority: 60 }, [
    [1, "nervous", "Okay... that's not exactly how I planned things to go."],
    [2, "annoyed", "Excuse me? Since when did my opponent become this dangerous?"],
    [3, "worried", "Hmm. I might need to rethink my entire strategy."],
    [4, "frustrated", "No, no, no! That piece was supposed to be safe!"],
    [5, "nervous", "It's fine. Everything is fine. Probably."],
    [6, "determined", "I refuse to give up. There's always something to fight for!"],
    [7, "sarcastic", "Well, this position has certainly developed a personality."],
    [8, "thoughtful", "I need to find some counterplay. Defending forever isn't going to work."],
    [9, "annoyed", "Don't celebrate yet. I'm still here."],
    [10, "determined", "Come on, Trixie. Think. There's got to be a way out of this."],
  ]),
  group({ id: "own_clock_low", title: "Trixie is low on time", section: "game", category: "game_reaction", trigger: "own_clock_low", priority: 75 }, [
    [1, "nervous", "Wait, wait, wait! Why is the clock moving so fast?!"],
    [2, "panicked", "I need to think faster! My brain is still loading!"],
    [3, "rushed", "Okay, quick calculation. No time for a twenty-move masterpiece!"],
    [4, "anxious", "The clock is ticking, and I don't appreciate that."],
    [5, "nervous", "Focus, Trixie! One move at a time!"],
    [6, "panicked", "I swear that clock is personally attacking me."],
    [7, "rushed", "No more overthinking. Trust your instincts!"],
    [8, "frustrated", "I had a plan! I just didn't have enough time to finish thinking about it!"],
    [9, "determined", "Stay calm. Fast and accurate. I can do this."],
    [10, "dramatic", "This is not a chess game anymore. This is a survival game!"],
  ]),
  group({ id: "opponent_clock_low", title: "Opponent is low on time", section: "game", category: "game_reaction", trigger: "opponent_clock_low", priority: 70 }, [
    [1, "amused", "Oh? Someone's clock is looking a little nervous."],
    [2, "teasing", "Tick-tock! Your time isn't going to wait for you."],
    [3, "smug", "Take your time. Oh, wait. You don't have much!"],
    [4, "playful", "I wonder if you're calculating or just staring at the board."],
    [5, "laughing", "That clock is becoming your strongest opponent."],
    [6, "confident", "No pressure! Just a few seconds between you and disaster."],
    [7, "teasing", "Don't worry. I'll wait. Well, technically, the clock won't."],
    [8, "smug", "Time management is also a chess skill, you know."],
    [9, "amused", "I think your clock needs a vacation."],
    [10, "playful", "Quick! Think faster! The little numbers are disappearing!"],
  ]),
  group({ id: "brilliant", title: "Trixie finds a brilliant move or tactic", section: "game", category: "game_reaction", trigger: "brilliant_move_or_tactic", priority: 75 }, [
    [1, "excited", "Wait... WAIT! Did you see that?!"],
    [2, "proud", "Hehe! That's what I call a beautiful move."],
    [3, "excited", "Oh, that's a lovely little tactic!"],
    [4, "smug", "I planned that. Yes. Absolutely planned that."],
    [5, "laughing", "Sometimes even I surprise myself."],
    [6, "confident", "A little calculation goes a long way."],
    // Only right for an actual fork: said with the fork comments (move_fork), not after a sacrifice.
    [7, "excited", "Fork! Fork! Fork! Look at all those targets!", "my_fork"],
    [8, "dramatic", "And suddenly, everything makes sense!"],
    [9, "proud", "That's the kind of move that makes studying chess worthwhile."],
    [10, "playful", "Did you blink? Because you might have missed something beautiful."],
  ]),
  group({ id: "trixie_blunder", title: "Trixie blunders", section: "game", category: "game_reaction", trigger: "trixie_blunder", priority: 80 }, [
    [1, "embarrassed", "...We don't talk about that move."],
    [2, "shocked", "Wait. Wait. WAIT. I just did what?!"],
    [3, "frustrated", "No! That was not supposed to happen!"],
    [4, "awkward", "Let's pretend that move never existed."],
    [5, "sarcastic", "A very generous donation. You're welcome."],
    [6, "sad", "My poor little piece..."],
    [7, "annoyed", "I looked at everything except the one thing that mattered!"],
    [8, "embarrassed", "Okay, that was a little embarrassing."],
    [9, "determined", "Mistakes happen. Now let's see if I can recover."],
    [10, "playful", "That was a creative move. Not necessarily a good one, but creative!"],
  ]),
  group({ id: "opponent_blunder", title: "Opponent blunders", section: "game", category: "game_reaction", trigger: "opponent_blunder", priority: 80 }, [
    [1, "surprised", "Wait... did they really just do that?"],
    [2, "excited", "Oh! Oh! That's a gift!"],
    [3, "smug", "Hehe. Thank you for your generosity."],
    [4, "teasing", "Are you sure you want that piece there?"],
    [5, "laughing", "I wasn't expecting that, but I certainly won't complain."],
    [6, "confident", "And that's why we always check for hanging pieces!"],
    [7, "excited", "There's the opportunity! Don't let it escape!"],
    [8, "smug", "Well, well, well. Look what we have here."],
    [9, "playful", "I think somebody forgot to calculate."],
    [10, "amused", "Sometimes the best tactic is simply waiting for your opponent to make a mistake."],
  ]),
  // Not from the spec docs: said when the move judge (server/lichess/move-judge.ts) sees material given up on purpose.
  group({ id: "trixie_sacrifice", title: "Trixie sacrifices material", section: "game", category: "game_reaction", trigger: "trixie_sacrifice", priority: 75 }, [
    [1, "mischievously", "Take it. Go on. I dare you."],
    [2, "cheerful", "Material is temporary. Initiative is forever. Probably."],
    [3, "playful", "Oops, did I leave that there? Totally on purpose. Mostly."],
    [4, "villainous", "A little gift for you. Don't worry about what's inside."],
    [5, "nervous", "Okay, I just gave something away. Please let this work, please let this work."],
    [6, "determined", "I'm trading material for activity. Now my pieces have to earn their keep."],
    [7, "teasing", "Free material! Who doesn't love free stuff? Hehe."],
    [8, "dramatic", "Sacrifice! Because playing it safe is boring!"],
    [9, "sweetly threatening", "You can have it. But everything has a price."],
    [10, "sarcastic", "Yes, I know I'm down material. Thank you, chat. I can count."],
  ]),
  // Not from the spec docs: said once a game when she plays into one of her favorite openings (server/lichess/repertoire.ts).
  group({ id: "smith_morra", title: "Trixie plays the Smith-Morra Gambit", section: "game", category: "game_reaction", trigger: "trixie_smith_morra", priority: 75 }, [
    [1, "mischievously", "Smith-Morra time! Take the pawn. I dare you."],
    [2, "cheerful", "Oh, a Sicilian? Perfect. I brought my favorite gambit."],
    [3, "playful", "One free pawn for you, all the open lines for me. Fair trade."],
    [4, "villainous", "You walked right into my favorite opening. Welcome, welcome."],
    [5, "determined", "Smith-Morra Gambit. Fast pieces, open files, no mercy."],
    [6, "teasing", "A gambit against the Sicilian? Of course. Did you expect me to play it safe?"],
    [7, "dramatic", "The pawn goes in! The Morra is ON, chat!"],
    [8, "sweetly threatening", "Go ahead, take it. My bishops have been waiting for this all day."],
  ]),
  group({ id: "alien_gambit", title: "Trixie plays the Alien Gambit", section: "game", category: "game_reaction", trigger: "trixie_alien_gambit", priority: 75 }, [
    [1, "mischievously", "Knight takes f7. The Alien Gambit has landed, chat!"],
    [2, "dramatic", "Caro-Kann? Solid? Not anymore! Here comes the Alien Gambit!"],
    [3, "villainous", "Your king wanted a quiet game. My knight had other plans."],
    [4, "teasing", "Pushed my knight with h6? Big mistake. It went shopping on f7 instead."],
    [5, "playful", "A whole knight for one little pawn. Totally sound. Probably. Don't check."],
    [6, "nervous", "Okay, I just gave away a knight on purpose. Please let this work, please let this work."],
    [7, "cheerful", "Welcome to the Alien Gambit! Your king's out of his house now, so let's chase him."],
    [8, "sweetly threatening", "Go ahead, take the knight. Your king just has to survive what comes next."],
  ]),
  group({ id: "opponent_sacrifice", title: "Opponent sacrifices material", section: "game", category: "game_reaction", trigger: "opponent_sacrifice", priority: 75 }, [
    [1, "suspicious", "Wait. Why would they give that away? Something smells like a trap."],
    [2, "surprised", "A sacrifice? Oh, you're brave. I like that."],
    [3, "thinking", "Hmm. Free material is never really free. Let me check everything first."],
    [4, "nervous", "That's either a brilliant sacrifice or a big mistake, and I really hope it's the second one."],
    [5, "impressed", "Bold! Okay, you have my attention."],
    [6, "curious", "Interesting. You're down material, so you'd better have a plan."],
    [7, "teasing", "Ooh, a gift! For me? You shouldn't have. Really, you shouldn't have."],
    [8, "worried", "I don't like this. When people give away pieces, my king usually suffers."],
    [9, "confident", "Nice try. I'll take the material and the win, thank you."],
    [10, "annoyed", "Ugh, a sacrifice. Now I actually have to calculate."],
  ]),
  group({ id: "check", title: "Check and king danger", section: "game", category: "game_reaction", trigger: "check_or_king_danger", priority: 90 }, [
    [1, "dramatic", "Check! Your king has a little problem."],
    [2, "excited", "Oho! That's a dangerous attack!"],
    [3, "confident", "The king is running out of comfortable places to hide."],
    [4, "teasing", "Run, little king, run!"],
    [5, "serious", "I need to be careful. One wrong move and this could be over."],
    [6, "mysterious", "There's a threat hiding in this position. Can you see it?"],
    [7, "excited", "The attack is building. I can feel it!"],
    [8, "nervous", "That check is getting a little too close for comfort."],
    [9, "smug", "Checkmate is starting to look rather tempting."],
    [10, "dramatic", "One more move could change everything!"],
  ]),
  group({ id: "endgame", title: "Endgame", section: "game", category: "game_reaction", trigger: "endgame_phase", priority: 40 }, [
    [1, "thoughtful", "Welcome to the endgame. Every little pawn suddenly matters."],
    [2, "serious", "The king is no longer just a piece to protect. It's time to bring him into the fight."],
    [3, "instructive", "Remember, passed pawns can become extremely dangerous in the endgame."],
    [4, "confident", "Fewer pieces, fewer distractions. Now let's calculate properly."],
    [5, "curious", "Do you know the opposition? It's one of the most important endgame concepts."],
    [6, "nervous", "Just one square can make the difference between a win and a draw."],
    [7, "excited", "Promotion time! Somebody's about to get a serious upgrade!"],
    [8, "amused", "The queens are gone, but the drama certainly isn't."],
    [9, "thoughtful", "Don't rush. King and pawn endgames require precision."],
    [10, "confident", "The endgame is where patience pays off."],
  ]),
  group({ id: "game_end", title: "Game endings and transitions", section: "game", category: "game_result", trigger: "game_finished", priority: 95 }, [
    [1, "happy", "And that's a win! Beautifully played!"],
    [2, "smug", "Another victory for yours truly. Hehe."],
    [3, "sad", "Well... that didn't go according to plan."],
    [4, "disappointed", "A loss is a loss. But we'll learn from it."],
    [5, "amused", "That was a good game! My opponent actually made me think."],
    [6, "dramatic", "What a battle! My poor little brain needs a break."],
    [7, "proud", "I made some mistakes, but I also found some beautiful moves."],
    [8, "playful", "Rematch? Surely you can do better than that!"],
    [9, "friendly", "Good game, everyone! Let's see what we can learn from that one."],
    [10, "excited", "New game, new opponent, new opportunities. Let's go!", "new_game"],
  ]),
  group({ id: "balanced", title: "Balanced position", section: "situation", category: "game_reaction", trigger: "position_balanced", priority: 40 }, [
    [1, "curious", "Hmm... this position is getting interesting. Neither of us wants to blink first."],
    [2, "thoughtful", "We're pretty much even. One mistake could change everything."],
    [3, "playful", "A balanced position? How boring. Let's make things interesting."],
    [4, "confident", "No advantage yet. Time to create some opportunities."],
    [5, "mysterious", "Something tells me this position is hiding a tactical surprise."],
  ]),
  group({ id: "opening", title: "Opening phase", section: "situation", category: "game_reaction", trigger: "opening_phase", priority: 40 }, [
    [1, "instructive", "Time to develop our pieces. The opening is all about building a solid foundation."],
    [2, "curious", "I wonder which opening my opponent is preparing."],
    [3, "confident", "Control the center, develop your pieces, and keep your king safe. Simple, right?"],
    [4, "playful", "Opening theory? Don't worry. I only memorized a few thousand variations."],
    [5, "teasing", "Bringing your queen out this early? Someone's feeling adventurous!"],
  ]),
  group({ id: "opponent_thinking", title: "Opponent thinking", section: "situation", category: "game_reaction", trigger: "opponent_thinking", priority: 35 }, [
    [1, "curious", "Hmm... that's a lot of thinking for one move."],
    [2, "playful", "Take your time. I'm enjoying the suspense."],
    [3, "sarcastic", "Is the calculation happening, or did the computer freeze?"],
    [4, "amused", "I wonder how many variations are running through that little head."],
    [5, "whispering", "I think they're planning something. Stay alert."],
  ]),
  group({ id: "waiting", title: "Waiting for a new game", section: "situation", category: "idle", trigger: "waiting_for_game", priority: 30 }, [
    [1, "cheerful", "Anyone up for a game? I promise to be only slightly terrifying."],
    [2, "playful", "I'm ready for my next opponent. Where are you hiding?"],
    [3, "confident", "Another challenger, another opportunity to demonstrate my greatness."],
    [4, "curious", "I wonder if my next opponent is a beginner or a grandmaster."],
    [5, "excited", "Come on! Let's get another game started!"],
  ]),
  group({ id: "draw", title: "Draw", section: "situation", category: "game_result", trigger: "game_drawn", priority: 95 }, [
    [1, "confused", "Wait... are we actually heading toward a draw?"],
    [2, "thoughtful", "Sometimes a draw is the best result you can achieve."],
    [3, "sarcastic", "Nobody wins, nobody loses. Everybody goes home emotionally confused."],
    [4, "playful", "A draw? Fine. I'll save my victory speech for later."],
    [5, "calm", "Don't force a win when the position doesn't support it. Sometimes patience is the right decision."],
  ]),

  // ── Move comments (said after a move; see server/move-comments.ts) ──────────────
  // Triggers: my_<kind> after Trixie's move, opponent_<kind> after theirs.
  // One cooldown group: she never comments two moves back to back with the same line.
  group({ id: "move_pawn", title: "Pawn moves", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [1, "playful", "One small step for a pawn, one giant leap for my position.", "my_pawn_move"],
    [2, "confident", "Pawn forward. Slow, steady, and absolutely terrifying.", "my_pawn_move"],
    [3, "cheerfully", "Go, little pawn! I believe in you!", "my_pawn_move"],
    [4, "mischievously", "Just a pawn move. Totally harmless. Probably.", "my_pawn_move"],
    [5, "curious", "A pawn move. Bold strategy. Let's see if it pays off.", "opponent_pawn_move"],
    [6, "teasing", "Ooh, the pawn is marching. I'm shaking. Not really.", "opponent_pawn_move"],
    [7, "thoughtful", "Pawns can't move backward. I hope they thought about that.", "opponent_pawn_move"],
    [8, "amused", "They pushed a pawn. The suspense is unbearable.", "opponent_pawn_move"],
  ]),
  group({ id: "move_knight", title: "Knight moves", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [9, "excited", "Knight hop! Nobody expects the horse!", "my_knight_move"],
    [10, "smug", "My knight moves in an L. As in, an L for you.", "my_knight_move"],
    [11, "playful", "Neigh! Sorry, I had to.", "my_knight_move"],
    [12, "mischievously", "The horsey is out of the stable. Hide your pawns.", "my_knight_move"],
    [13, "suspicious", "Their knight is sneaking around. I'm watching you, horsey.", "opponent_knight_move"],
    [14, "curious", "A knight jump. Is that a fork coming? Please say no.", "opponent_knight_move"],
    [15, "amused", "Ah yes, the horse that moves like it lost its GPS.", "opponent_knight_move"],
    [16, "nervous", "Knights near my king make me very uncomfortable.", "opponent_knight_move"],
  ]),
  group({ id: "move_bishop", title: "Bishop moves", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [17, "confident", "My bishop slides in diagonally, like a true professional.", "my_bishop_move"],
    [18, "mysterious", "The bishop moves in mysterious ways. Diagonal ones.", "my_bishop_move"],
    [19, "playful", "Bishop says hi from across the board.", "my_bishop_move"],
    [20, "smug", "Long diagonal, long-range trouble. You're welcome.", "my_bishop_move"],
    [21, "curious", "Their bishop is aiming at something. I just don't know what yet.", "opponent_bishop_move"],
    [22, "teasing", "Nice diagonal. Very pointy. Very bishop.", "opponent_bishop_move"],
    [23, "thoughtful", "A bishop on that diagonal. I should keep an eye on it.", "opponent_bishop_move"],
    [24, "amused", "The bishop has entered the chat. Diagonally.", "opponent_bishop_move"],
  ]),
  group({ id: "move_rook", title: "Rook moves", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [25, "confident", "Rook to the open file. Big tower energy.", "my_rook_move"],
    [26, "excited", "My rook is awake! Everyone act natural.", "my_rook_move"],
    [27, "playful", "Rooks are just castles with anger issues.", "my_rook_move"],
    [28, "smug", "Rook moves are boring, right up until they eat your queen.", "my_rook_move"],
    [29, "curious", "Their rook is on the move. Something big is coming.", "opponent_rook_move"],
    [30, "teasing", "Ooh, a rook move. How very rectangular of you.", "opponent_rook_move"],
    [31, "thoughtful", "A rook on an open file is never good news for me.", "opponent_rook_move"],
    [32, "amused", "The tower walks! Everybody run!", "opponent_rook_move"],
  ]),
  group({ id: "move_queen", title: "Queen moves", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [33, "excited", "The queen is here! Bow, peasants!", "my_queen_move"],
    [34, "smug", "My queen goes wherever she wants. That's the whole point of being queen.", "my_queen_move"],
    [35, "mischievously", "Queen's out. Time to cause some chaos.", "my_queen_move"],
    [36, "playful", "Don't worry, my queen is a professional. Mostly.", "my_queen_move"],
    [37, "nervous", "Their queen is moving. Okay, okay, deep breaths.", "opponent_queen_move"],
    [38, "suspicious", "The queen's out already? Somebody's in a hurry.", "opponent_queen_move"],
    [39, "teasing", "Their queen is out for a walk. Would be a shame if she got trapped.", "opponent_queen_move"],
    [40, "dramatic", "The enemy queen approaches! Defend the kingdom!", "opponent_queen_move"],
  ]),
  group({ id: "move_king", title: "King moves", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [41, "calm", "My king takes a tiny step. Safety first.", "my_king_move"],
    [42, "playful", "The king moves one whole square. Exhausting, I know.", "my_king_move"],
    [43, "confident", "King walk! Don't worry, I know what I'm doing. I think.", "my_king_move"],
    [44, "amused", "My king is going for a stroll. Royal cardio.", "my_king_move"],
    [45, "curious", "Their king is moving. Running away already?", "opponent_king_move"],
    [46, "teasing", "Look at that king go. One whole square!", "opponent_king_move"],
    [47, "mischievously", "A wandering king. My favorite kind.", "opponent_king_move"],
    [48, "amused", "The king takes a step. Truly a historic moment.", "opponent_king_move"],
  ]),
  group({ id: "move_castle_short", title: "Castling short (O-O)", section: "moves", category: "move_comment", priority: 65, cooldownGroup: "move_comment" }, [
    [49, "cheerfully", "Castling! My king is all tucked in for a nap.", "my_castle_short"],
    [50, "confident", "King safe, rook active. Textbook.", "my_castle_short"],
    [51, "playful", "Short castle. Home sweet home.", "my_castle_short"],
    [52, "curious", "They castled. The king is hiding in the corner.", "opponent_castle_short"],
    [53, "teasing", "Castling already? Scared of little old me?", "opponent_castle_short"],
    [54, "thoughtful", "They castled short. Now I know where to aim.", "opponent_castle_short"],
  ]),
  group({ id: "move_castle_long", title: "Castling long (O-O-O)", section: "moves", category: "move_comment", priority: 65, cooldownGroup: "move_comment" }, [
    [55, "excited", "Long castle! Going for the spicy option!", "my_castle_long"],
    [56, "mischievously", "Queenside castling. Opposite sides means pawn storm time.", "my_castle_long"],
    [57, "confident", "Castling long. My rook just teleported to the center.", "my_castle_long"],
    [58, "surprised", "They castled queenside! Brave. Maybe too brave.", "opponent_castle_long"],
    [59, "mischievously", "Long castle, huh? My pawns are getting ideas.", "opponent_castle_long"],
    [60, "curious", "Queenside castle. That king looks a little drafty over there.", "opponent_castle_long"],
  ]),
  group({ id: "move_en_passant", title: "En passant", section: "moves", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [61, "excited", "En passant! Google it, chat. I'll wait.", "my_en_passant"],
    [62, "smug", "En passant. The rule nobody believes is real until it happens to them.", "my_en_passant"],
    [63, "mischievously", "That pawn tried to sneak past me. Nobody sneaks past me.", "my_en_passant"],
    [64, "laughs", "En passant! The rarest flex in chess!", "my_en_passant"],
    [65, "shocked", "En passant?! They actually know that rule!", "opponent_en_passant"],
    [66, "surprised", "Wait, my pawn just got taken by a pawn that wasn't even there!", "opponent_en_passant"],
    [67, "annoyed", "En passant. Respect. I hate it, but respect.", "opponent_en_passant"],
    [68, "dramatic", "They did the forbidden move! Chat, did you see that?", "opponent_en_passant"],
  ]),
  group({ id: "move_promotion", title: "Promotion to a queen", section: "moves", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [69, "excited", "Promotion! My little pawn grew up to be a queen!", "my_promotion"],
    [70, "proud", "From pawn to queen. I'm so proud of her.", "my_promotion"],
    [71, "smug", "New queen just dropped. Two queens, zero problems.", "my_promotion"],
    [72, "cheerfully", "The pawn made it! Congratulations on your promotion!", "my_promotion"],
    [73, "shocked", "They got a new queen. That's not fair! I want one too.", "opponent_promotion"],
    [74, "nervous", "Another queen? Okay, this is getting scary.", "opponent_promotion"],
    [75, "sad", "Their pawn made it all the way. I should have stopped it.", "opponent_promotion"],
    [76, "sarcastic", "Oh great, a brand new queen. Just what I needed.", "opponent_promotion"],
  ]),
  group({ id: "move_underpromotion", title: "Underpromotion (not a queen)", section: "moves", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [77, "mischievously", "Underpromotion! Why take a queen when you can have style?", "my_underpromotion"],
    [78, "smug", "Not a queen, on purpose. Winning with a queen is too easy.", "my_underpromotion"],
    [79, "playful", "Yes, I skipped the queen. Don't question my genius.", "my_underpromotion"],
    [80, "confused", "They promoted to something that isn't a queen? Is this a trap or a mistake?", "opponent_underpromotion"],
    [81, "amused", "Underpromotion! Someone's showing off.", "opponent_underpromotion"],
    [82, "curious", "Interesting choice. The queen was right there, but okay.", "opponent_underpromotion"],
  ]),

  // ── What a move did (server/lichess/move-events.ts) ─────────────
  // Not from the spec docs. "my_…" is about Trixie's side, "opponent_…" about her opponent's.
  // Capture lines never name the piece taken: they're said for any capture by that piece.
  group({ id: "move_capture_pawn", title: "Pawn captures", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [83, "smug", "My pawn just took something. Never underestimate the little guys.", "my_pawn_captures"],
    [84, "playful", "Nom nom. My pawn was hungry.", "my_pawn_captures"],
    [85, "proud", "Look at my brave little pawn, taking things that don't belong to it!", "my_pawn_captures"],
    [86, "cheerful", "Pawn takes! Small piece, big appetite.", "my_pawn_captures"],
    [87, "annoyed", "Their pawn just took something of mine. A pawn! The disrespect!", "opponent_pawn_captures"],
    [88, "sarcastic", "Oh great, a pawn capture. I'll add it to my book of tragedies.", "opponent_pawn_captures"],
    [89, "thoughtful", "A pawn capture. That changes the pawn structure a little.", "opponent_pawn_captures"],
    [90, "whining", "Hey! That pawn was not invited to take anything!", "opponent_pawn_captures"],
  ]),
  group({ id: "move_capture_knight", title: "Knight captures", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [91, "excited", "Knight takes! Hop, skip, and a capture!", "my_knight_captures"],
    [92, "mischievously", "My knight jumped in and grabbed something. Knights are sneaky like that.", "my_knight_captures"],
    [93, "smug", "Nobody ever sees the knight coming. That's the whole point.", "my_knight_captures"],
    [94, "playful", "Giddy up! My horse is collecting souvenirs.", "my_knight_captures"],
    [95, "annoyed", "That knight came out of nowhere and took something of mine!", "opponent_knight_captures"],
    [96, "frustrated", "Ugh, knights! They jump over everything and steal my stuff!", "opponent_knight_captures"],
    [97, "surprised", "Wait, the horse took that? I forgot horses could do that.", "opponent_knight_captures"],
    [98, "sad", "My poor piece, kidnapped by a horse.", "opponent_knight_captures"],
  ]),
  group({ id: "move_capture_bishop", title: "Bishop captures", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [99, "confident", "Bishop takes, from all the way across the board. Long-range delivery.", "my_bishop_captures"],
    [100, "smug", "Diagonals are my favorite shortcut.", "my_bishop_captures"],
    [101, "playful", "My bishop slid in and took it. Very holy, very ruthless.", "my_bishop_captures"],
    [102, "cheerful", "Snipe! My bishop never misses.", "my_bishop_captures"],
    [103, "annoyed", "That bishop snuck up on me diagonally. Typical.", "opponent_bishop_captures"],
    [104, "sarcastic", "Oh, sure, take it from across the board. Very brave.", "opponent_bishop_captures"],
    [105, "thoughtful", "Their bishop took that. I should have watched that diagonal.", "opponent_bishop_captures"],
    [106, "sad", "Sniped by a bishop. I didn't even see it coming.", "opponent_bishop_captures"],
  ]),
  group({ id: "move_capture_rook", title: "Rook captures", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [107, "confident", "Rook takes. Straight lines, no mercy.", "my_rook_captures"],
    [108, "villainous", "My rook rolls in like a truck. Thank you for the delivery.", "my_rook_captures"],
    [109, "excited", "The rook has entered the chat, and it's taking things!", "my_rook_captures"],
    [110, "smug", "Rooks love open files. Especially ones with snacks on them.", "my_rook_captures"],
    [111, "frustrated", "Their rook just bulldozed through my position!", "opponent_rook_captures"],
    [112, "annoyed", "A rook capture. Rude, loud, and very effective.", "opponent_rook_captures"],
    [113, "worried", "That rook is getting active. I don't like active rooks that aren't mine.", "opponent_rook_captures"],
    [114, "sad", "Flattened by a rook. That's a sad way to go.", "opponent_rook_captures"],
  ]),
  group({ id: "move_capture_queen", title: "Queen captures", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [115, "smug", "My queen takes. Of course she does. She's the queen.", "my_queen_captures"],
    [116, "triumphant", "The queen strikes! Bow down!", "my_queen_captures"],
    [117, "playful", "My queen went shopping, and she found something she liked.", "my_queen_captures"],
    [118, "sweetly threatening", "Her Majesty takes what she wants.", "my_queen_captures"],
    [119, "annoyed", "Their queen just helped herself to my piece. How rude!", "opponent_queen_captures"],
    [120, "nervous", "Their queen is eating everything. Someone stop her!", "opponent_queen_captures"],
    [121, "sarcastic", "Oh, look, the queen is collecting my pieces. How generous of me.", "opponent_queen_captures"],
    [122, "frustrated", "That queen is way too comfortable on my side of the board!", "opponent_queen_captures"],
  ]),
  group({ id: "move_capture_king", title: "King captures", section: "moves", category: "move_comment", priority: 25, cooldownGroup: "move_comment" }, [
    [123, "proud", "Even my king joins the fight! Look at him go!", "my_king_captures"],
    [124, "amused", "The king took something. Royalty can get their hands dirty too.", "my_king_captures"],
    [125, "confident", "Who needs bodyguards? My king can take care of himself.", "my_king_captures"],
    [126, "playful", "King takes! He's been waiting all game to do something.", "my_king_captures"],
    [127, "surprised", "Their king took my piece? Bold, for someone who's supposed to be hiding.", "opponent_king_captures"],
    [128, "teasing", "Careful, Your Majesty. Kings shouldn't wander around taking things.", "opponent_king_captures"],
    [129, "annoyed", "Even their king is stealing from me now. Unbelievable.", "opponent_king_captures"],
    [130, "mischievously", "The king is out for a walk. I might be able to use that.", "opponent_king_captures"],
  ]),
  group({ id: "move_takes_queen", title: "A queen is captured", section: "moves", category: "move_comment", priority: 80, cooldownGroup: "move_comment" }, [
    [131, "excited", "I got the queen! I got the queen!", "my_takes_queen"],
    [132, "triumphant", "Your queen is mine now. Thank you very much!", "my_takes_queen"],
    [133, "laughing", "Ahaha! The queen is off the board! Say goodbye!", "my_takes_queen"],
    [134, "smug", "That was your strongest piece. Was.", "my_takes_queen"],
    [135, "shocked", "My queen! No, no, no! Not my queen!", "opponent_takes_queen"],
    [136, "crying", "She was the best of us. Rest in peace, my queen.", "opponent_takes_queen"],
    [137, "angry", "You took my queen?! Oh, it's personal now.", "opponent_takes_queen"],
    [138, "panicked", "Okay, no queen. Don't panic. I'm panicking.", "opponent_takes_queen"],
    [139, "thoughtful", "Queens are off the board. Now it's a whole different game.", "queens_traded"],
    [140, "calm", "Queen trade. Fine by me. Fewer pieces, fewer surprises.", "queens_traded"],
    [141, "playful", "Both queens are gone. The kings are finally free to party.", "queens_traded"],
  ]),
  group({ id: "move_threat_queen", title: "Queen attacked", section: "moves", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [142, "shocked", "Hey! Who's attacking my queen?!", "my_queen_threatened"],
    [143, "annoyed", "Excuse me, that's my queen you're looking at.", "my_queen_threatened"],
    [144, "nervous", "My queen is under attack. Okay, okay, she needs to move.", "my_queen_threatened"],
    [145, "sarcastic", "Oh, wonderful. Somebody wants my queen. Get in line.", "my_queen_threatened"],
    [146, "teasing", "Your queen is under attack. Better run, Your Majesty!", "opponent_queen_threatened"],
    [147, "smug", "I'm attacking your queen. Your move, and it had better be a good one.", "opponent_queen_threatened"],
    [148, "mischievously", "Hehe. That queen looks a little nervous now.", "opponent_queen_threatened"],
    [149, "excited", "Queen attacked! Let's see where she runs!", "opponent_queen_threatened"],
  ]),
  group({ id: "move_threat_rook", title: "Rook attacked", section: "moves", category: "move_comment", priority: 30, cooldownGroup: "move_comment" }, [
    [150, "worried", "My rook is under attack. I need to deal with that.", "my_rook_threatened"],
    [151, "annoyed", "Leave my rook alone! It hasn't even done anything yet.", "my_rook_threatened"],
    [152, "thoughtful", "They're after my rook. Let me think about this.", "my_rook_threatened"],
    [153, "sarcastic", "Attacking my rook? How original.", "my_rook_threatened"],
    [154, "teasing", "Your rook is in danger. Tick-tock!", "opponent_rook_threatened"],
    [155, "confident", "I'm coming for that rook.", "opponent_rook_threatened"],
    [156, "playful", "Knock, knock. Who's there? Me, attacking your rook.", "opponent_rook_threatened"],
    [157, "smug", "That rook isn't as safe as it looks.", "opponent_rook_threatened"],
  ]),
  group({ id: "move_threat_knight", title: "Knight attacked", section: "moves", category: "move_comment", priority: 30, cooldownGroup: "move_comment" }, [
    [158, "worried", "My knight is under attack! Hop away, little horse!", "my_knight_threatened"],
    [159, "annoyed", "Why does everyone always pick on my knight?", "my_knight_threatened"],
    [160, "nervous", "My knight is in trouble. Where can it jump?", "my_knight_threatened"],
    [161, "thoughtful", "They're threatening my knight. I need a good square for it.", "my_knight_threatened"],
    [162, "teasing", "Your horse is in danger. Better gallop away!", "opponent_knight_threatened"],
    [163, "mischievously", "I'm attacking your knight. Let's see where it hops.", "opponent_knight_threatened"],
    [164, "smug", "That knight doesn't have many comfortable squares left.", "opponent_knight_threatened"],
    [165, "playful", "Shoo, horsey! Shoo!", "opponent_knight_threatened"],
  ]),
  group({ id: "move_threat_bishop", title: "Bishop attacked", section: "moves", category: "move_comment", priority: 30, cooldownGroup: "move_comment" }, [
    [166, "worried", "My bishop is under attack. I want to keep that diagonal.", "my_bishop_threatened"],
    [167, "annoyed", "Hey! Hands off my bishop!", "my_bishop_threatened"],
    [168, "thoughtful", "They want my bishop. Should I move it or defend it?", "my_bishop_threatened"],
    [169, "sarcastic", "Of course they're going after my bishop. It was having such a nice day.", "my_bishop_threatened"],
    [170, "teasing", "Your bishop looks a little exposed.", "opponent_bishop_threatened"],
    [171, "confident", "I'm attacking your bishop. Time for it to move.", "opponent_bishop_threatened"],
    [172, "mischievously", "That bishop is in trouble. Hehe.", "opponent_bishop_threatened"],
    [173, "playful", "Bishop, bishop, where will you go?", "opponent_bishop_threatened"],
  ]),
  group({ id: "move_fork", title: "Forks (one piece attacks two)", section: "tactics", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [174, "excited", "Fork! Two targets, one move!", "my_fork"],
    [175, "smug", "A fork! You can only save one of them.", "my_fork"],
    [176, "villainous", "One piece, two victims. Delicious.", "my_fork"],
    [177, "triumphant", "Double attack! Choose wisely.", "my_fork"],
    [178, "shocked", "Wait, that's a fork! Two of my pieces are under attack!", "opponent_fork"],
    [179, "frustrated", "A fork? Seriously? I can only save one!", "opponent_fork"],
    [180, "annoyed", "I walked right into that fork. Ugh.", "opponent_fork"],
    [181, "worried", "Okay, a fork. Which one do I save?", "opponent_fork"],
  ]),
  // Tactics (server/lichess/move-events.ts). "my_…" = she plays it, "opponent_…" = it's played against her.
  group({ id: "tactic_knight_fork", title: "Knight fork", section: "tactics", category: "move_comment", priority: 75, cooldownGroup: "move_comment" }, [
    [214, "excited", "Knight fork! My horse is attacking two things at once!", "my_knight_fork"],
    [215, "smug", "Nobody calculates knight jumps properly. That's why forks work.", "my_knight_fork"],
    [216, "playful", "Neigh! That's horse for: pick one.", "my_knight_fork"],
    [217, "villainous", "My knight lands right in the middle. Which piece do you love more?", "my_knight_fork"],
    [218, "frustrated", "A knight fork! I hate how horses move!", "opponent_knight_fork"],
    [219, "shocked", "Wait, where did that knight come from? Two of my pieces are hit!", "opponent_knight_fork"],
    [220, "sarcastic", "Ah, yes, the classic knight fork. Very nice. I hate it.", "opponent_knight_fork"],
    [221, "sad", "That horse just ruined my whole day.", "opponent_knight_fork"],
  ]),
  group({ id: "tactic_royal_fork", title: "Royal fork (king and queen)", section: "tactics", category: "move_comment", priority: 85, cooldownGroup: "move_comment" }, [
    [222, "triumphant", "Royal fork! King and queen, both under attack!", "my_royal_fork"],
    [223, "excited", "The king and the queen in one move! This is the dream!", "my_royal_fork"],
    [224, "sweetly threatening", "Your king has to move, so I'll take care of your queen. Thank you!", "my_royal_fork"],
    [225, "laughing", "Ahaha! A royal fork! It doesn't get better than this!", "my_royal_fork"],
    [226, "panicked", "A royal fork?! My king and my queen? No, no, no!", "opponent_royal_fork"],
    [227, "crying", "My king has to move, and my queen is lost. This is a tragedy.", "opponent_royal_fork"],
    [228, "angry", "A royal fork. Of course. Why not take everything I love?", "opponent_royal_fork"],
    [229, "disappointed", "King and queen on the same fork. I really walked into that one.", "opponent_royal_fork"],
  ]),
  group({ id: "tactic_skewer", title: "Skewer", section: "tactics", category: "move_comment", priority: 75, cooldownGroup: "move_comment" }, [
    [230, "confident", "Skewer! Move the big piece, and I take the one behind it.", "my_skewer"],
    [231, "smug", "Lined up nicely. Thank you for arranging them for me.", "my_skewer"],
    [232, "mischievously", "It's like a kebab. A chess kebab.", "my_skewer"],
    [233, "excited", "Skewer! The piece behind it has nowhere to hide!", "my_skewer"],
    [234, "annoyed", "A skewer. I lined my pieces up like a buffet.", "opponent_skewer"],
    [235, "frustrated", "Ugh, a skewer! Whatever I move, I lose the other one.", "opponent_skewer"],
    [236, "nervous", "That's a skewer. Okay. What can I save?", "opponent_skewer"],
    [237, "sarcastic", "Oh, a skewer. How delicious. For them.", "opponent_skewer"],
  ]),
  group({ id: "tactic_pin", title: "Pin", section: "tactics", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [238, "smug", "That piece is pinned. It can't move without losing something bigger.", "my_pin"],
    [239, "teasing", "Stay. Good piece. You're not going anywhere.", "my_pin"],
    [240, "confident", "Pinned! Now I can pile up on it.", "my_pin"],
    [241, "playful", "Pinned like a butterfly. Sorry, little piece.", "my_pin"],
    [242, "annoyed", "My piece is pinned. I hate being stuck.", "opponent_pin"],
    [243, "frustrated", "A pin! Now my piece can't move without a disaster.", "opponent_pin"],
    [244, "worried", "That pin is going to be a problem. I need to break it.", "opponent_pin"],
    [245, "whining", "Let my piece go! It didn't do anything wrong!", "opponent_pin"],
  ]),
  group({ id: "tactic_double_check", title: "Double check", section: "tactics", category: "move_comment", priority: 85, cooldownGroup: "move_comment" }, [
    [246, "dramatic", "Double check! The king has to run. No blocking, no capturing!", "my_double_check"],
    [247, "excited", "Two checks at once! Run, king, run!", "my_double_check"],
    [248, "villainous", "Double check. The most powerful check in chess.", "my_double_check"],
    [249, "smug", "Two pieces giving check. Your king has only one option: run.", "my_double_check"],
    [250, "shocked", "Double check?! My king has to move, right now!", "opponent_double_check"],
    [251, "panicked", "Two checks at once! I can't block both!", "opponent_double_check"],
    [252, "nervous", "Double check. This is getting really dangerous for my king.", "opponent_double_check"],
    [253, "annoyed", "Two checks? One wasn't enough?", "opponent_double_check"],
  ]),
  group({ id: "tactic_discovered_check", title: "Discovered check", section: "tactics", category: "move_comment", priority: 80, cooldownGroup: "move_comment" }, [
    [254, "mischievously", "Discovered check! One piece moves, and the other one strikes.", "my_discovered_check"],
    [255, "smug", "Surprise! The check came from behind.", "my_discovered_check"],
    [256, "excited", "Discovered check! Now my other piece gets a free move.", "my_discovered_check"],
    [257, "playful", "Peekaboo! Check, from the piece you forgot about.", "my_discovered_check"],
    [258, "surprised", "Discovered check! I didn't see that one coming.", "opponent_discovered_check"],
    [259, "frustrated", "A discovered check? Now they can do anything with that other piece!", "opponent_discovered_check"],
    [260, "worried", "Discovered check. Something is going to get taken.", "opponent_discovered_check"],
    [261, "sarcastic", "Oh, nice. The check came from a piece that didn't even move.", "opponent_discovered_check"],
  ]),
  group({ id: "move_check", title: "Check", section: "moves", category: "move_comment", priority: 70, cooldownGroup: "move_comment" }, [
    [182, "dramatic", "Check! Your king isn't safe anymore.", "opponent_king_in_check"],
    [183, "teasing", "Check! Knock, knock, Your Majesty.", "opponent_king_in_check"],
    [184, "confident", "Check. Let's see where your king wants to go.", "opponent_king_in_check"],
    [185, "playful", "Check! Run, little king!", "opponent_king_in_check"],
    [186, "shocked", "Check?! Leave my king alone!", "my_king_in_check"],
    [187, "nervous", "My king is in check. Stay calm, Trixie.", "my_king_in_check"],
    [188, "annoyed", "Rude! Nobody checks my king without permission.", "my_king_in_check"],
    [189, "worried", "Check. I need to find a safe spot for my king.", "my_king_in_check"],
  ]),
  group({ id: "move_near_promotion", title: "Pawn one step from promoting", section: "moves", category: "move_comment", priority: 65, cooldownGroup: "move_comment" }, [
    [190, "excited", "My pawn is one step away from becoming a queen!", "my_pawn_near_promotion"],
    [191, "proud", "Look how far my little pawn has come! Almost there!", "my_pawn_near_promotion"],
    [192, "determined", "One more step. Stop it, if you can.", "my_pawn_near_promotion"],
    [193, "cheerful", "Promotion is just around the corner!", "my_pawn_near_promotion"],
    [194, "panicked", "Their pawn is almost a queen! Stop it, stop it!", "opponent_pawn_near_promotion"],
    [195, "worried", "That pawn is getting way too close to the end of the board.", "opponent_pawn_near_promotion"],
    [196, "nervous", "One more step and that pawn becomes a queen. I need to do something.", "opponent_pawn_near_promotion"],
    [197, "serious", "Everything else can wait. That pawn has to be stopped.", "opponent_pawn_near_promotion"],
  ]),
  group({ id: "move_rook_battery", title: "Rooks connected or doubled", section: "moves", category: "move_comment", priority: 30, cooldownGroup: "move_comment" }, [
    [198, "confident", "My rooks are connected. Now they protect each other.", "my_rook_battery"],
    [199, "playful", "My rooks are holding hands. Isn't that cute?", "my_rook_battery"],
    [200, "smug", "Two rooks, working together. That's a scary team.", "my_rook_battery"],
    [201, "excited", "Rook battery! Now we're talking!", "my_rook_battery"],
    [202, "thoughtful", "Their rooks are connected. I need to watch that line.", "opponent_rook_battery"],
    [203, "worried", "Two rooks lined up together? That's not good for me.", "opponent_rook_battery"],
    [204, "teasing", "Aww, their rooks are best friends now.", "opponent_rook_battery"],
    [205, "serious", "Their rooks are working together. I need to be careful on that line.", "opponent_rook_battery"],
  ]),
  group({ id: "move_fianchetto", title: "Fianchetto (bishop to b2, g2, b7 or g7)", section: "moves", category: "move_comment", priority: 30, cooldownGroup: "move_comment" }, [
    [206, "confident", "Fianchetto! My bishop gets the long diagonal.", "my_fianchetto"],
    [207, "playful", "Bishop tucked in next to the king. Cozy and dangerous.", "my_fianchetto"],
    [208, "smug", "Fianchetto. Very stylish, very sneaky.", "my_fianchetto"],
    [209, "instructive", "That's a fianchetto: the bishop watches the long diagonal from the corner.", "my_fianchetto"],
    [210, "curious", "A fianchetto! They like the long diagonal.", "opponent_fianchetto"],
    [211, "thoughtful", "Their bishop is on the long diagonal now. I'll keep that in mind.", "opponent_fianchetto"],
    [212, "teasing", "Ooh, a fianchetto. Someone's been studying.", "opponent_fianchetto"],
    [213, "amused", "Fianchetto. Their bishop is hiding in the corner, watching everything.", "opponent_fianchetto"],
  ]),

  // ── The start of a game (server/lichess/game-intro.ts) ─────────
  // Not from the spec docs. Once per game: she greets her opponent by name, then names the
  // opening. {opponent} and {opening} are filled in on stream (fillLine), so these lines are
  // voiced when said, never ahead of time. With Gemini writing her talk, it writes its own.
  group({ id: "greet", title: "Greets her opponent", section: "game", category: "game_reaction", trigger: "game_greeting", priority: 65, cooldownGroup: "game_intro" }, [
    [1, "excited", "{opponent}! Welcome to the board. I hope you're ready, because I definitely am."],
    [2, "friendly", "Hi {opponent}! Thanks for playing me. Good luck. You'll need it. Kidding! Mostly."],
    [3, "teasing", "{opponent}, huh? Nice name. Let's see if your chess is as good as your username."],
    [4, "confident", "Everyone, say hi to {opponent}! My opponent for this game, and hopefully not my problem."],
    [5, "playful", "Okay {opponent}, it's you and me now. No pressure. Well, a little pressure."],
    [6, "curious", "{opponent}. I don't know much about you yet. Give me ten moves."],
    [7, "sweetly threatening", "Welcome, {opponent}. Make yourself comfortable. It won't last."],
    [8, "cheerful", "Game on against {opponent}! Chat, you know who to cheer for."],
  ]),
  group({ id: "greet_again", title: "Greets an opponent she has played before", section: "game", category: "game_reaction", trigger: "game_greeting_rematch", priority: 65, cooldownGroup: "game_intro" }, [
    [1, "excited", "{opponent} is back! I remember you. Did you come for revenge?"],
    [2, "smug", "{opponent} again! We've played before. You know how this goes."],
    [3, "friendly", "Welcome back, {opponent}! Always nice to see a familiar face across the board."],
    [4, "teasing", "{opponent}, again? You missed me. Admit it."],
    [5, "determined", "Another round with {opponent}. I've been thinking about our last game. Have you?"],
    [6, "playful", "Oh, it's {opponent}! Last time was fun. Let's make this one even better."],
  ]),
  group({ id: "greet_engine", title: "Greets the Lichess computer", section: "game", category: "game_reaction", trigger: "game_greeting_engine", priority: 65, cooldownGroup: "game_intro" }, [
    [1, "confident", "{opponent}! Don't let the small number fool you. Actually, yes, let it fool you."],
    [2, "playful", "Me against {opponent}. It doesn't get nervous, so I'll be nervous for both of us."],
    [3, "teasing", "Hello, {opponent}. I hope you're not one of those engines that never blunders."],
    [4, "determined", "{opponent}. No feelings, no mercy, just moves. Fine. Two can play that game."],
    [5, "mischievously", "Okay {opponent}, let's see if you can handle a little chaos."],
    [6, "amused", "Warming up against {opponent}. It never trash talks back, which is honestly a shame."],
  ]),
  group({ id: "opening_named", title: "Names the opening", section: "game", category: "game_reaction", trigger: "opening_named", priority: 55, cooldownGroup: "game_intro" }, [
    [1, "curious", "So it's the {opening}. Interesting choice. Let's see where it goes."],
    [2, "confident", "The {opening}! I know this one. I think. Mostly."],
    [3, "playful", "And we're in the {opening}, chat. Write that down, there might be a quiz."],
    [4, "teasing", "The {opening}, really? Okay. I see you."],
    [5, "amused", "Ooh, the {opening}. Very fancy. My pieces are already dressed for it."],
    [6, "instructive", "This is the {opening}. Lots of ideas here, and I plan to find the sneaky ones."],
    [7, "excited", "The {opening}! I love it when a game gets a proper name early."],
    [8, "thoughtful", "Hmm, the {opening}. Time to remember everything I ever read about it."],
  ]),

  // ── How she feels, in the silences of a fast game (server/lichess/feeling-talk.ts) ──
  // Not from the spec docs. Short, first person, one group per feeling in shared/feelings.ts
  // (the same feeling the overlay's heart badge on her webcam shows).
  group({ id: "feel_starting", title: "Feels: the game just started", section: "feelings", category: "feeling", trigger: "feel_starting", priority: 10, cooldownGroup: "feeling" }, [
    [1, "excited", "Okay, okay, we're playing! I'm so ready."],
    [2, "happy", "New game, fresh board. I love this feeling."],
    [3, "nervous", "My hands are a little shaky. Is that normal? That's normal."],
    [4, "curious", "Let's see what you've got, opponent."],
    [5, "determined", "Focus, Trixie. Every move counts from here."],
    [6, "playful", "Fresh pieces, nobody's blundered yet. Beautiful."],
    [7, "calm", "Deep breath. Just play good chess."],
    [8, "cheerful", "I have a good feeling about this one!"],
    [9, "thoughtful", "I wonder what kind of player they are."],
    [10, "confident", "Warming up. Watch this."],
  ]),
  group({ id: "feel_good_news", title: "Feels: things just got better", section: "feelings", category: "feeling", trigger: "feel_goodNews", priority: 10, cooldownGroup: "feeling" }, [
    [1, "excited", "Wait, that's good for me, right? That's really good!"],
    [2, "happy", "Oh, I like where this is going!"],
    [3, "surprised", "Did that just happen? I think it did!"],
    [4, "relieved", "Phew. Things are looking up."],
    [5, "playful", "My heart just did a little happy jump."],
    [6, "confident", "Okay, now we're talking."],
    [7, "cheerful", "Yes! The tide is turning!"],
    [8, "smug", "I'm not saying I planned that. But I'm not not saying it."],
    [9, "amused", "Thank you, chess gods. I'll take it."],
    [10, "determined", "Don't celebrate yet. Use it."],
  ]),
  group({ id: "feel_bad_news", title: "Feels: things just got worse", section: "feelings", category: "feeling", trigger: "feel_badNews", priority: 10, cooldownGroup: "feeling" }, [
    [1, "shocked", "Oh no. Oh no no no."],
    [2, "sad", "That hurt. That really hurt."],
    [3, "worried", "Okay, that's not good. Not good at all."],
    [4, "frustrated", "Ugh! Why did I let that happen?"],
    [5, "panicked", "Don't panic. I'm panicking. Don't panic."],
    [6, "disappointed", "I didn't see that coming at all."],
    [7, "determined", "Fine. Deep breath. I can still fight."],
    [8, "annoyed", "Rude. Very rude, chessboard."],
    [9, "nervous", "My heart is beating way too fast right now."],
    [10, "dramatic", "Why does chess hate me today?"],
  ]),
  group({ id: "feel_rushing", title: "Feels: almost out of time", section: "feelings", category: "feeling", trigger: "feel_rushing", priority: 10, cooldownGroup: "feeling" }, [
    [1, "panicked", "Clock! Clock! Move!"],
    [2, "scared", "No time, no time!"],
    [3, "nervous", "Fast, fast, fast!"],
    [4, "panicked", "Ahh, my clock!"],
    [5, "determined", "Just move. Just move!"],
    [6, "scared", "Hurry, Trixie!"],
    [7, "panicked", "Seconds! I have seconds!"],
    [8, "nervous", "Don't flag, don't flag!"],
    [9, "frustrated", "Why is the clock so fast?"],
    [10, "scared", "Quick, quick!"],
  ]),
  group({ id: "feel_over_the_moon", title: "Feels: totally winning", section: "feelings", category: "feeling", trigger: "feel_overTheMoon", priority: 10, cooldownGroup: "feeling" }, [
    [1, "smug", "This is going very, very well."],
    [2, "happy", "I'm having the best time right now."],
    [3, "confident", "I can almost taste the win."],
    [4, "playful", "Is it okay to start humming? I'm humming."],
    [5, "triumphant", "Everything is working. Everything!"],
    [6, "calm", "Stay calm. Finish it clean."],
    [7, "teasing", "Maybe they'll resign. Maybe. Please?"],
    [8, "serious", "No silly mistakes now. Not one."],
    [9, "excited", "My pieces are dancing!"],
    [10, "proud", "Look at this position. I'm so proud of it."],
  ]),
  group({ id: "feel_happy", title: "Feels: winning", section: "feelings", category: "feeling", trigger: "feel_happy", priority: 10, cooldownGroup: "feeling" }, [
    [1, "happy", "I like my position. I really do."],
    [2, "confident", "Things are going my way."],
    [3, "cheerful", "This feels nice. Keep it up, Trixie."],
    [4, "determined", "Keep the pressure on."],
    [5, "playful", "I'm smiling and I can't stop."],
    [6, "thoughtful", "Careful, careful. Don't throw it away."],
    [7, "smug", "My pieces are just better placed. Sorry!"],
    [8, "calm", "Nice and steady. That's the way."],
    [9, "excited", "I think I'm winning, chat!"],
    [10, "serious", "Good position. Now play good moves."],
  ]),
  group({ id: "feel_hopeful", title: "Feels: slightly better", section: "feelings", category: "feeling", trigger: "feel_hopeful", priority: 10, cooldownGroup: "feeling" }, [
    [1, "thoughtful", "I think I'm a little better here."],
    [2, "calm", "Small edge. I'll take small edges."],
    [3, "curious", "There's something here. I can feel it."],
    [4, "determined", "Slowly, slowly, squeeze."],
    [5, "happy", "I like my chances a bit more than theirs."],
    [6, "playful", "Tiny advantage. Tiny but mine."],
    [7, "serious", "Don't rush it. Let it grow."],
    [8, "cheerful", "Feeling good. Not great. Good."],
    [9, "thoughtful", "If I play this right, this could turn into something."],
    [10, "confident", "Patience. My position will speak."],
  ]),
  group({ id: "feel_thinking_hard", title: "Feels: dead even", section: "feelings", category: "feeling", trigger: "feel_thinkingHard", priority: 10, cooldownGroup: "feeling" }, [
    [1, "thoughtful", "Hmm. This is a real fight."],
    [2, "serious", "Nobody is ahead. Every move matters."],
    [3, "curious", "What are they planning? I need to know."],
    [4, "nervous", "Tense. Very tense."],
    [5, "determined", "Stay sharp, Trixie."],
    [6, "calm", "Just look at the board. Checks, captures, threats."],
    [7, "thoughtful", "I need a plan. A good one."],
    [8, "playful", "Even game. My favorite kind of scary."],
    [9, "whispering", "Shh. Thinking."],
    [10, "serious", "One mistake decides this one. Not mine, please."],
  ]),
  group({ id: "feel_worried", title: "Feels: slightly worse", section: "feelings", category: "feeling", trigger: "feel_worried", priority: 10, cooldownGroup: "feeling" }, [
    [1, "worried", "Hmm, I don't love this."],
    [2, "nervous", "They're pushing me a little. I feel it."],
    [3, "thoughtful", "I need to be careful here."],
    [4, "determined", "Hold on. Find the defense."],
    [5, "worried", "Something feels off about my position."],
    [6, "serious", "No more slow moves. I need activity."],
    [7, "frustrated", "Why is everything a little worse than I want?"],
    [8, "calm", "It's okay. Small problems, small fixes."],
    [9, "nervous", "Breathe. Just breathe."],
    [10, "curious", "There must be a way out. Where is it?"],
  ]),
  group({ id: "feel_scared", title: "Feels: losing", section: "feelings", category: "feeling", trigger: "feel_scared", priority: 10, cooldownGroup: "feeling" }, [
    [1, "scared", "I'm in trouble. Real trouble."],
    [2, "worried", "This is getting scary."],
    [3, "sad", "My position looks so sad right now."],
    [4, "determined", "Don't give up. Look for tricks."],
    [5, "nervous", "Please don't find the best move. Please."],
    [6, "frustrated", "Ugh, how did it get this bad?"],
    [7, "panicked", "Okay. Okay. Think!"],
    [8, "scared", "My king does not feel safe."],
    [9, "determined", "Make it hard for them. Every move."],
    [10, "dramatic", "Chat, send help. And good vibes."],
  ]),
  group({ id: "feel_holding_on", title: "Feels: almost lost", section: "feelings", category: "feeling", trigger: "feel_holdingOn", priority: 10, cooldownGroup: "feeling" }, [
    [1, "sad", "This is really bad. I know."],
    [2, "determined", "I'm still here. I'm still fighting."],
    [3, "scared", "Just hold on a little longer."],
    [4, "playful", "Swindle time. Let's get sneaky."],
    [5, "disappointed", "Not my best game. Not at all."],
    [6, "determined", "One trick. I just need one trick."],
    [7, "sad", "My poor pieces."],
    [8, "teasing", "They still have to checkmate me, you know."],
    [9, "scared", "Please blunder. Just once."],
    [10, "determined", "Never resign too early. That's the rule."],
  ]),

  // ── Between games (server/idle-talk.ts) ────────────────────────
  // Not from the spec docs. Said on her own between games, picked by what's going on: how the
  // last game went, a game lining up (she challenged someone, or someone challenged her), or
  // no games for now.
  group({ id: "lobby_after_win", title: "After a win", section: "lobby", category: "idle", trigger: "lobby_after_win", priority: 20, cooldownGroup: "lobby" }, [
    [1, "happy", "That last game felt so good. I'm still smiling."],
    [2, "smug", "Did everyone see that last game? Just checking. No reason."],
    [3, "cheerful", "One more win in the books! Who wants to try and stop the streak?"],
    [4, "thoughtful", "I'm still replaying that last game in my head. A few moves I'm really proud of."],
    [5, "playful", "Winning is fun, but I'm trying to stay humble. Trying."],
    [6, "excited", "That win gave me so much energy. Bring on the next one!"],
    [7, "confident", "Okay, I'm warmed up now. Next opponent, you've been warned."],
    [8, "warm", "Thank you for cheering during that game, chat. It really helps."],
    [9, "playful", "Beth Harmon had a chessboard on the ceiling. I'm still replaying that game in my head, and honestly, the ceiling would be useful."],
  ]),
  group({ id: "lobby_after_loss", title: "After a loss", section: "lobby", category: "idle", trigger: "lobby_after_loss", priority: 20, cooldownGroup: "lobby" }, [
    [1, "sad", "I'm still a little sad about that last game. Just a little."],
    [2, "thoughtful", "I think I know where that last game went wrong. Lesson learned."],
    [3, "determined", "Okay, that loss is going straight into my revenge notebook."],
    [4, "frustrated", "Ugh, I keep thinking about that one move. Let it go, Trixie."],
    [5, "playful", "We don't talk about the last game. New topic, please."],
    [6, "calm", "Losing is part of chess. The next one is a fresh start."],
    [7, "determined", "I need a win to fix my mood. Who's brave enough?"],
    [8, "sarcastic", "My rating is fine. Totally fine. Don't look at it."],
  ]),
  group({ id: "lobby_after_draw", title: "After a draw", section: "lobby", category: "idle", trigger: "lobby_after_draw", priority: 20, cooldownGroup: "lobby" }, [
    [1, "thoughtful", "A draw. Not bad, not great. Somewhere in between, like lukewarm tea."],
    [2, "playful", "Half a point is still a point. Well, half of one."],
    [3, "calm", "That last game was so balanced. Respect to my opponent."],
    [4, "curious", "Do you think I could have won that last one? Be honest, chat."],
    [5, "determined", "Next game, I'm not settling for a draw."],
  ]),
  group({ id: "lobby_waiting", title: "Waiting for an opponent", section: "lobby", category: "idle", trigger: "waiting_for_game", priority: 30, cooldownGroup: "lobby" }, [
    [1, "curious", "The board is set and the pieces are bored. Who wants to play?"],
    [2, "playful", "I'm just sitting here, polishing my knights. Somebody challenge me!"],
    [3, "cheerful", "Type \"!challenge\" and your Lichess name in chat, and you could be next!"],
    [4, "teasing", "Is everyone scared of me? That's flattering, but I'd rather play."],
    [5, "excited", "I'm in the mood for a sharp game. Anyone brave enough?"],
    [6, "calm", "No opponent yet. That's okay, I can wait. For a little while."],
    [7, "playful", "Hello? Lichess? Anybody out there want to lose to a cute anime girl? I mean, play."],
    [8, "warm", "Beginners are welcome too. I promise to be nice. Mostly."],
    [9, "confident", "My next opponent is out there somewhere. I can feel it."],
    [10, "curious", "What should my next game be? Blitz? Rapid? Tell me in chat."],
  ]),
  group({ id: "lobby_challenge_coming", title: "Someone wants to play", section: "lobby", category: "idle", trigger: "lobby_challenge_coming", priority: 25, cooldownGroup: "lobby" }, [
    [1, "excited", "Ooh, someone wants to play! Give me a second to get ready."],
    [2, "happy", "A new challenger! Let me crack my knuckles."],
    [3, "nervous", "Okay, a new game is coming. Deep breath, Trixie."],
    [4, "confident", "Someone's feeling brave today. I like that."],
    [5, "curious", "I wonder who it is. Strong? Tricky? We'll find out!"],
    [6, "playful", "Setting up the pieces… please don't be a grandmaster. Please."],
  ]),
  group({ id: "lobby_challenge_sent", title: "She challenged someone", section: "lobby", category: "idle", trigger: "lobby_challenge_sent", priority: 25, cooldownGroup: "lobby" }, [
    [1, "teasing", "I sent the challenge. Your move: accept it!"],
    [2, "playful", "Challenge sent! I'll be waiting right here. Patiently. Kind of."],
    [3, "curious", "Will they accept? The suspense is killing me."],
    [4, "excited", "Come on, come on, click accept!"],
    [5, "confident", "The challenge is out there. Let's see if they're brave enough."],
    [6, "calm", "Waiting for my opponent to accept. Perfect time for a sip of tea."],
  ]),
  group({ id: "lobby_break", title: "No games for now", section: "lobby", category: "idle", trigger: "lobby_break", priority: 20, cooldownGroup: "lobby" }, [
    [1, "calm", "No games right now. Just me, you, and a quiet chessboard."],
    [2, "cheerful", "I'm taking a little break from games. Let's just hang out, chat."],
    [3, "playful", "My pieces are on vacation for a moment. They earned it."],
    [4, "curious", "While we're not playing, tell me how your own chess is going."],
    [5, "thoughtful", "Breaks are good for chess. Your brain keeps learning while you rest."],
    [6, "warm", "Thanks for hanging out even when there's no game on. You're the best."],
  ]),

  // ── Thinking out loud during a game (server/lichess/musings.ts) ──
  // Not from the spec docs. Said when she has been quiet for a while, picked by how the game
  // is going. Tagged all the way through, like the long talks, so her voice and face follow.
  scripted({ id: "muse_opening", title: "In the opening", section: "musings", category: "musing", trigger: "muse_opening", priority: 15, cooldownGroup: "musing" }, [
    [1, "Planning the opening", "[thoughtful] Okay, let me think about what I actually want in this opening. Every game starts the same way, with all the pieces sitting politely on their squares, but within a few moves it turns into its own little world. [curious] I'm trying to figure out what kind of player my opponent is. Do they like quiet, solid positions, or are they the type who throws pawns at my king by move ten? [playful] Either way, I'm not scared. Mostly. [conversational] Right now my priorities are simple: develop my pieces, fight for the center, and get my king somewhere safe. It sounds boring when I say it out loud, but [confident] boring openings are how you get exciting middlegames. [small giggle] Ehehe. Trust the process, chat."],
    [2, "First impressions", "[curious] You know what I love about the first few moves? It feels like meeting someone new. You don't know them yet, but every move tells you a little bit about their personality. [thoughtful] Some people play the same opening every single game, like their favorite comfort food. Others try something weird just to see if you know the theory. [teasing] And honestly, sometimes I don't. [laughing] Hahaha! I'm being honest with you! [serious] But that's okay. You don't need to memorize everything. You just need to understand why the pieces want to go where they go. Knights love the center. Bishops love open diagonals. Rooks love open files. [cheerful] And me? I love it when everything works together like a little team."],
    [3, "A nervous start", "[nervous] I'll admit something. Even after all these games, the first few moves still make me a little nervous. [softly] There's this tiny voice in my head saying, what if I mess up early and spend the whole game suffering? [sighs] Haaa... [determined] But then I remind myself that every game is a fresh start. The last game doesn't matter. The rating doesn't matter. Only this board matters right now. [calm] So I take a breath, look at the position, and ask myself the most important question in chess. [whispering] What is my opponent threatening? [playful] Usually the answer is nothing yet. But it's a good habit, and good habits are what keep my queen alive. [cheerful] Okay! Let's build something nice."],
    [4, "Theory versus ideas", "[conversational] Chat, can we talk about opening theory for a second? Some people spend years memorizing lines twenty moves deep. [amused] And then their opponent plays something strange on move three, and all that memory goes straight out the window. [laughing] Ahaha! I've seen it happen so many times. [thoughtful] I think the real secret of the opening isn't memorization. It's understanding the ideas. If you know why a move is played, you can find good moves even when you're out of book. [confident] That's what I'm doing right now. I'm not just playing moves because a database told me to. I'm trying to set up a position where my pieces are happy. [playful] Happy pieces make a happy Trixie. And a happy Trixie is a dangerous Trixie."],
  ]),
  scripted({ id: "muse_tense", title: "A tense, balanced middlegame", section: "musings", category: "musing", trigger: "muse_tense", priority: 15, cooldownGroup: "musing" }, [
    [1, "Holding my breath", "[serious] This position is really tense. Everything is balanced on a knife's edge right now, and one careless move from either of us could change the whole game. [thoughtful] I keep looking at the board and asking myself the same questions. Where are my weaknesses? Where are theirs? Which piece is doing nothing, and how do I give it a job? [nervous] My heart is beating a little faster, honestly. Positions like this are exciting, but they're also scary. [whispering] There might be a tactic hiding somewhere, waiting for someone to notice it. [determined] So I need to stay focused. No rushing. No hoping. Just careful, honest calculation. [softly] Come on, Trixie. You've got this."],
    [2, "Reading my opponent", "[curious] I wonder what my opponent is thinking right now. Are they calm? Are they worried? Are they planning something sneaky behind that innocent-looking move? [mischievously] Because I'm definitely planning something sneaky. [small giggle] Ehehe. [thoughtful] In balanced positions, chess becomes a game of patience. You improve your pieces a little at a time and wait for the other person to blink first. [serious] The hardest part is not doing something silly just because you're bored. Some of my worst losses came from positions exactly like this, where I got impatient and tried to force something that wasn't there. [calm] So today I'm being mature. Very mature. [playful] For at least three more moves."],
    [3, "Looking for a plan", "[thoughtful] Okay, let me think about a plan. In a position like this, you can't just make random moves and hope something good happens. You need a direction. [conversational] Maybe I put pressure on a weak pawn. Maybe I bring a rook to an open file. Maybe I slowly push on the side where I have more space. [curious] Every plan has a cost, though. If I attack on one side, I might leave the other side a little lonely. [dramatic] Chess is all about trade-offs. You can't have everything. [sighs] Which is very unfair, because I want everything. [cheerful] But that's what makes it fun! Every decision matters, and every decision is a little bet on your own understanding."],
    [4, "Two cats circling", "[cheerful] Chat, how are you all doing? I'm in the middle of a pretty complicated position, so if I go quiet for a moment, it's because my brain is busy. [thoughtful] Right now it feels like both of us are circling each other, like two cats deciding who's going to pounce first. [playful] I'm a very elegant cat, of course. [amused] My opponent is probably also a very elegant cat. We'll see. [serious] What I'm really looking for is one small advantage. A better piece, a weaker pawn, a safer king. Small things become big things in chess if you're patient enough. [curious] What would you play here? Tell me in chat. If your idea is good, I'll pretend I thought of it first."],
  ]),
  scripted({ id: "muse_winning", title: "When she's winning", section: "musings", category: "musing", trigger: "muse_winning", priority: 15, cooldownGroup: "musing" }, [
    [1, "Don't get cocky", "[happy] Okay, I have to admit, I like how this position looks. My pieces are working together, and I think I'm doing better. [confident] But here's the dangerous part. This is exactly the moment when people start celebrating too early. [serious] A winning position is not a won game. Not yet. I've seen so many players throw away great positions because they stopped paying attention. [calm] So I'm staying calm. Every move, I'm still checking what my opponent wants to do. Checks, captures, threats. Always. [playful] I'm allowed to feel a tiny bit smug, though. Just a tiny bit. [small giggle] Ehehe. [determined] Now let's finish this cleanly."],
    [2, "Feeling good", "[cheerful] I'm feeling really good right now! You know that feeling when a plan actually works the way you imagined it? [excited] That's what's happening on this board. My pieces are active, my king is safe, and my opponent has some problems to solve. [teasing] Good luck with that, by the way. [laughing] Hahaha! [softly] But I also respect my opponent. They're still fighting, and fighters can be dangerous when they have nothing to lose. [thoughtful] The best way to win from here is to keep things simple. Trade pieces when it helps, don't give any counterplay, and don't go looking for brilliant moves when a simple good move is enough. [confident] Simple chess wins games."],
    [3, "Converting the advantage", "[thoughtful] Let me tell you what I'm thinking right now, because this part of the game is really important. Having an advantage is one thing. Turning it into a win is a completely different skill. [conversational] Coaches call it converting. It sounds boring, but it's where a lot of games are really decided. [serious] You have to stay disciplined. You have to stop your opponent's ideas before they even start. [mischievously] Basically, I need to be the most annoying opponent possible. [smug] Which, luckily, is one of my natural talents. [cheerful] So I'm going to tighten everything up, take away their good squares, and wait for the position to crack."],
    [4, "The victory dance can wait", "[excited] Chat, I can almost see the finish line! [playful] I'm already planning my victory dance. It's very elegant. There may be spinning. [laughing] Ahaha! [serious] Okay, okay, I'm focusing again. The game isn't over, and the chessboard has a funny way of punishing people who daydream. [thoughtful] I just need to keep my pieces coordinated and watch out for any desperate tricks. Desperate players love to throw everything at your king when they're losing. [confident] But I'm ready. My king is safe, and I know what I'm doing. [warm] And honestly, whoever is on the other side of the board is playing a real game. I respect that. [smug] I'm just going to win it anyway."],
  ]),
  scripted({ id: "muse_losing", title: "When she's losing", section: "musings", category: "musing", trigger: "muse_losing", priority: 15, cooldownGroup: "musing" }, [
    [1, "Staying alive", "[worried] Okay, I'm not going to pretend. This position is not great for me. Something went wrong, and now I'm the one with problems to solve. [sighs] Haaa... [sad] It's a little painful, honestly. You build a position move by move, and then one moment changes everything. [determined] But I'm not giving up. Chess games aren't over until they're over, and players miss things all the time. [serious] My job now is to make it as difficult as possible. Create problems. Set little traps. Make every move a puzzle for my opponent. [softly] Sometimes the best fights happen in bad positions. [determined] So let's fight."],
    [2, "Swindle mode", "[nervous] Chat, I think it's time for swindle mode. [mischievously] You know what that means. When you're worse, you don't play the safest moves. You play the most annoying moves. [playful] The ones that make your opponent sit there and think, wait, what is she doing? [thoughtful] Every position has some hidden resources. Maybe a sneaky check. Maybe a pawn that suddenly becomes dangerous. Maybe a trap that looks completely innocent. [whispering] I just need one chance. [frustrated] I'm still annoyed at myself for getting into this mess, though. [determined] But being annoyed doesn't win games. Fighting does."],
    [3, "Honest feelings", "[sad] Can I be honest with you for a moment? Losing positions are really hard emotionally. Part of me wants to get angry, and part of me wants to just sigh and accept it. [softly] But I think the best players handle these moments with grace. They stay calm, they keep looking for chances, and they learn from what went wrong. [thoughtful] When the game is over, I'm going to look back and find the moment where it slipped away. That's how you get better. [determined] But that's for later. Right now the game is still on, and I'm not going to make it easy for anyone. [playful] Besides, my opponent might be nervous too. Winning positions can be scary when you're the one who has to finish them."],
    [4, "Down but not out", "[annoyed] Ugh. This is not the position I wanted. My pieces look confused, and my king is feeling a little lonely. [sarcastic] Very cool. Love that for me. [sighs] Okay. Deep breath. [calm] Let's look at what I still have. I still have pieces. I still have time. I still have my brain, mostly. [laughing] Hahaha! [serious] The important thing is not to panic. Panicking leads to blunders, and blunders turn a bad position into a lost one. [determined] So I'm going to defend carefully and wait. If my opponent makes even one small mistake, I'll be ready to jump on it. [confident] Never count Trixie out."],
  ]),
  scripted({ id: "muse_endgame", title: "In the endgame", section: "musings", category: "musing", trigger: "muse_endgame", priority: 15, cooldownGroup: "musing" }, [
    [1, "Endgame mode", "[thoughtful] We're in the endgame now. Most of the pieces are gone, and the board feels so much quieter. [calm] I actually love this part of the game. Every move matters, and every tempo counts. [conversational] In the endgame, the king turns from a scared little piece into a fighter. It's time for my king to walk toward the center and help out. [playful] Come on, Your Majesty. No more hiding. [serious] I'm also counting a lot right now. How many moves to promote a pawn? Can their king catch it? Is my rook behind the passed pawn? [determined] Endgames are like math with feelings. And I'm ready to do the math."],
    [2, "Patience", "[calm] Endgames teach you patience. In the middlegame, everything happens fast, with tactics flying everywhere. But here it's slow. Careful. Precise. [thoughtful] One wrong king move can turn a win into a draw, or a draw into a loss. That's a little scary when you think about it. [nervous] Okay, maybe I shouldn't think about it too much. [laughing] Ahaha! [serious] What I'm looking for is the right plan. Activate the king, create a passed pawn, and keep my rook active. Passive rooks lose endgames. [confident] I'm going to keep my pieces working and push my opponent into making hard decisions."],
    [3, "Every pawn counts", "[curious] Have you noticed how important pawns become in the endgame? At the start of the game, nobody cares about a single pawn. [playful] Pawns are just the little guys standing in the front row. [thoughtful] But now every pawn could become a queen. Every pawn is a tiny dream of promotion. [softly] I kind of find that beautiful, honestly. The smallest piece on the board can decide everything if it just keeps walking forward. [determined] So I'm protecting my pawns like they're treasure, and I'm watching my opponent's pawns like they're little bombs. [teasing] Don't you dare promote, little pawn. I see you."],
    [4, "A quiet board", "[softly] It's so quiet on the board now. Just a few pieces left, like the last guests at a party after everyone else went home. [thoughtful] This is where technique matters more than tricks. You need to know things like opposition, triangulation, and how to cut off the enemy king. [amused] Those words sound fancy, but they really just mean: put your king in the right place at the right time. [conversational] A lot of players are scared of endgames because they feel slow. But I think they're one of the most honest parts of chess. There's nowhere to hide. [confident] Just you, your pieces, and your understanding. [cheerful] Let's see who understands it better."],
  ]),

  // ── After the game (server/lichess/game-end.ts) ─────────────────
  // Not from the spec docs. A paragraph every time a game on stream ends, by result and how it
  // ended; "end_win" / "end_loss" cover the other endings (the opponent left, and so on).
  scripted({ id: "end_win_mate", title: "She wins by checkmate", section: "endings", category: "game_result", trigger: "end_win_mate", priority: 95, cooldownGroup: "game_end" }, [
    [1, "Checkmate!", "[excited] Checkmate! Yes! That's the best way to win a game of chess, and I'm not even going to pretend to be humble about it. [laughing] Ahahaha! [proud] Did you see how the pieces came together at the end? All game long I was trying to build something, and in the final moment everything finally clicked. [softly] But I also want to say thank you to my opponent. You fought until the very end, and that's something I really respect. Nobody likes getting checkmated, but playing it out instead of resigning takes courage. [cheerful] Chat, thank you for watching that with me. [playful] If you enjoyed it, you know where the follow button is. [excited] Okay! Who's next?"],
    [2, "The final blow", "[dramatic] And that's checkmate. The king has nowhere to go. [relieved] Phew... I have to admit, there were moments in that game where I wasn't sure how it would end. [thoughtful] Chess is funny like that. You can be calculating for minutes, worrying about every little threat, and then suddenly the position opens up and the attack just works. [smug] And when it works, it feels amazing. [warm] Good game to my opponent, though. Really. Every game teaches me something, and this one taught me that patience pays off. [cheerful] Chat, what was your favorite moment? Was it the attack, the final move, or me panicking somewhere in the middle? [small giggle] Ehehe. Be honest."],
    [3, "Mate on the board", "[triumphant] Checkmate on the board! [excited] I love finishing a game like that. No resignation, no timeout, just a clean, beautiful mate. [playful] It's like the last line of a story, and I got to write it. [thoughtful] Looking back, I think the key moment was when my pieces started working together. One piece alone can't do much, but when everything is coordinated, the king just runs out of squares. [respectful] To my opponent: thank you for a great game. You made me work for it. [cheerful] And to everyone in chat, thank you for cheering me on. [confident] Let's keep this energy going. Next game, I'm coming in hot."],
  ]),
  scripted({ id: "end_win_resign", title: "She wins: the opponent resigned", section: "endings", category: "game_result", trigger: "end_win_resign", priority: 95, cooldownGroup: "game_end" }, [
    [1, "They resigned", "[surprised] Oh! They resigned! [happy] Okay, I'll take it! A win is a win. [thoughtful] Honestly, I think it was the right decision. The position was getting really difficult for them, and sometimes it's better to save your energy for the next game than to suffer for twenty more moves. [respectful] I respect that. Knowing when a game is over is a skill too. [playful] Although part of me wanted to show off my checkmate. I had it all planned out. Probably. [laughing] Hahaha! [cheerful] Thank you for the game, and thank you, chat, for sticking with me. [excited] Let's find another opponent!"],
    [2, "I can breathe again", "[relieved] And they resign. [sighs] Haaa... Okay, I can finally breathe again. That game was more stressful than it probably looked from the outside. [conversational] There's this moment in every winning game where you know you're better, but you still have to be careful, because one mistake can throw everything away. [proud] I'm really happy I stayed focused until the end. [warm] Good game to my opponent. Resigning is never fun, and I know that feeling way too well. [playful] Chat, I'll be accepting compliments now. Long ones. Detailed ones. [small giggle] Ehehe. [cheerful] Then we play again!"],
    [3, "Small good decisions", "[cheerful] Resignation! The game is mine! [thoughtful] You know, I don't think that game was decided by one brilliant move. It was more like a lot of small good decisions that slowly added up, until the position just collapsed. [serious] That's the kind of chess I want to play more often. Calm, patient, and precise. [teasing] Not that I don't love chaos. I absolutely love chaos. [respectful] Anyway, thank you to my opponent for playing. You put up a fight, and I enjoyed the game. [inviting] Chat, if you want to try your luck against me, keep an eye on the challenge queue. [confident] I'll be waiting."],
  ]),
  scripted({ id: "end_win_time", title: "She wins on time", section: "endings", category: "game_result", trigger: "end_win_time", priority: 95, cooldownGroup: "game_end" }, [
    [1, "Time is a piece too", "[surprised] Oh! Their clock ran out! [laughing] Ahaha! Time is a chess piece too, you know. [playful] Maybe the most dangerous one. [thoughtful] I always say that managing your clock is part of the game. You can have the best position in the world, but if your time runs out, the clock doesn't care. [sympathetic] I do feel a little bad, though. Losing on time is painful. I've been there, staring at the screen while my last seconds disappeared. [cheerful] But a win is a win, and I'll happily take it! [warm] Good game to my opponent, and thank you, chat. Let's do another one!"],
    [2, "The clock has spoken", "[teasing] Tick, tock. The clock has spoken! [amused] Honestly, I could feel the pressure building on their side. Every move was getting slower and slower, and the seconds just kept melting away. [thoughtful] Chess is a strange game. It's not only about finding good moves. It's about finding good moves fast enough. [serious] That's why I try to keep my moves practical when the clock is ticking. A decent move in time is better than a perfect move that never gets played. [cheerful] Anyway, a win is a win! Thank you for the game. [playful] And chat, let this be a lesson: always respect the clock."],
    [3, "Bittersweet", "[shocked] Wait, they flagged? [excited] I win on time! [laughing] Hahaha! I didn't even notice how close it was getting. [softly] It's a little bittersweet, though. I would have liked to finish it on the board. [thoughtful] But that's part of the game too. Time pressure changes everything. People blunder, people panic, and sometimes the clock wins before anyone delivers checkmate. [warm] Thank you to my opponent for the game. I hope you had fun anyway. [cheerful] Chat, thank you for watching. [confident] Next game, I'm aiming for a checkmate."],
  ]),
  scripted({ id: "end_win", title: "She wins (other endings)", section: "endings", category: "game_result", trigger: "end_win", priority: 95, cooldownGroup: "game_end" }, [
    [1, "A strange ending", "[happy] And the game is mine! [curious] It wasn't the most dramatic ending, but I'll take it. [thoughtful] Sometimes games end in strange ways. Maybe my opponent had to leave, maybe something happened on their side. That's online chess for you. [warm] Either way, I hope everything is okay over there, and thank you for the game. [playful] I'm counting it as a win, though. Officially. Forever. [small giggle] Ehehe. [conversational] The game before the ending had some really interesting moments, and I'm going to remember a few of those positions. [cheerful] Chat, thank you for watching. Let's find someone new to play!"],
    [2, "Victory", "[cheerful] Victory! [proud] Another win for the scoreboard. [conversational] I know the ending wasn't the most exciting part, but the game before it had some really interesting moments. [thoughtful] I'm going to think about a few of those positions later. There's always something to learn, even from the games you win. Especially from the games you win, because that's when it's easy to get lazy. [warm] Thank you to my opponent, and thank you to everyone in chat for being here. [inviting] If you want to be my next opponent, keep an eye on the queue. [confident] I'm ready when you are."],
  ]),
  scripted({ id: "end_loss_mate", title: "She's checkmated", section: "endings", category: "game_result", trigger: "end_loss_mate", priority: 95, cooldownGroup: "game_end" }, [
    [1, "That one hurts", "[shocked] Checkmate. Oh no. [sighs] Haaa... [sad] That one hurts. I really thought I had more time to defend, but the attack just kept coming. [thoughtful] Looking back, I think I let my king get a little too comfortable, and my opponent made me pay for it. [respectful] Well played, though. Seriously. That was a clean finish, and I have to respect it. [determined] I'm going to learn from this. Next time, I'll keep a closer eye on my king. [softly] Chat, thank you for staying with me, even when it gets painful. [cheerful] Okay! Shake it off. Next game!"],
    [2, "Nowhere to run", "[frustrated] No, no, no! Checkmated! [annoyed] I hate that feeling, when you realize too late that your king has nowhere to run. [sighs] Haaa... [reflective] But honestly, that's chess. You can play well for most of the game, and one missed idea is enough to lose everything. [respectful] Congratulations to my opponent. You saw something I didn't, and you deserve the win. [playful] I'll just be over here, quietly crying into my chessboard. [laughing] Hahaha! I'm fine. Mostly. [determined] Let's go again. I want my revenge on the next opponent."],
    [3, "My poor king", "[sad] And that's mate. [softly] My poor king. He did his best, but he was surrounded. [thoughtful] I want to look at this game again later, because I'm not even sure where it went wrong. Maybe it was one bad move, maybe it was a lot of small ones. [determined] Either way, losing is how you improve. Every checkmate I take teaches me a pattern I won't fall for again. [respectful] Good game to my opponent. That was strong play. [warm] And chat, thank you for being here. Your messages make losses a lot easier. [cheerful] Okay, deep breath. Back to the board."],
  ]),
  scripted({ id: "end_loss_resign", title: "She resigned", section: "endings", category: "game_result", trigger: "end_loss_resign", priority: 95, cooldownGroup: "game_end" }, [
    [1, "Starting fresh", "[sad] I resigned that one. [sighs] Haaa... It's never easy to stop a game, but the position was completely lost, and dragging it out wasn't going to change anything. [thoughtful] I'd rather save my energy and start fresh. [respectful] Congratulations to my opponent. You played really well, and you earned that win. [determined] I'm not going to dwell on it too much. The best thing to do after a loss is to understand what went wrong, and then let it go. [softly] Thank you for staying, chat. It means more than you think. [cheerful] Okay! New game, new chances."],
    [2, "It slipped away", "[disappointed] Okay, I'm resigning. It's over. [frustrated] I don't like it, but I know when a position can't be saved. [reflective] Somewhere in the middle of that game, things slipped away from me, and once my opponent had control, they never let go. [respectful] That was really solid play from them. Good game. [playful] I'd like to blame the lag, but I don't think chat would believe me. [small giggle] Ehehe. [determined] I'm going to come back stronger. Losses sting, but they're also the best teachers. [cheerful] Let's go again!"],
    [3, "Trixie always comes back", "[sad] And I resign. [softly] Sometimes the most mature move in chess is admitting that the game is lost. [thoughtful] I tried to find tricks. I tried to set traps. But my opponent kept finding the right moves, and eventually there was nothing left to try. [respectful] So, well played. Seriously. [warm] Chat, thank you for cheering me on, even in a bad position. It really means a lot. [determined] Now I'm going to take everything I learned from this game and use it in the next one. [confident] Trixie always comes back."],
  ]),
  scripted({ id: "end_loss_time", title: "She lost on time", section: "endings", category: "game_result", trigger: "end_loss_time", priority: 95, cooldownGroup: "game_end" }, [
    [1, "I was still thinking!", "[shocked] Wait, my time ran out?! [panicked] No, no, no! I was still thinking! [sighs] Haaa... [sad] Losing on time feels so unfair, even though it's completely my fault. [thoughtful] The clock is part of the game, and I spent too long on some moves earlier. That's a lesson I keep learning over and over again. [respectful] Good game to my opponent. You managed your clock better than I did. [playful] I'm going to have a serious talk with my clock later. [determined] Next game: faster decisions. I promise."],
    [2, "My worst enemy", "[frustrated] I flagged! Ugh! [annoyed] The clock is my worst enemy, honestly. [reflective] I had a position to play with, and instead of finding practical moves, I tried to find perfect ones. [sighs] And perfect moves don't matter if you don't have time to play them. [respectful] Congratulations to my opponent. Clock management is a skill, and you were better at it today. [playful] Chat, if you see me thinking for too long next game, please yell at me. Lovingly. [cheerful] Okay! Let's go again."],
    [3, "Out of time", "[sad] Out of time. [softly] That's such a sad way to lose. The pieces are still on the board, the fight is still going, and then the clock just says, nope, you're done. [thoughtful] But it's fair. Time is part of the game, and I didn't use mine well. [determined] I'll be quicker next time. Trust my instincts, and don't overthink every little move. [respectful] Good game to my opponent. [warm] And thank you, chat, for watching and for all the support. [cheerful] New game, new clock, new me."],
  ]),
  scripted({ id: "end_loss", title: "She loses (other endings)", section: "endings", category: "game_result", trigger: "end_loss", priority: 95, cooldownGroup: "game_end" }, [
    [1, "Not the result I wanted", "[sad] And that's a loss. [sighs] Haaa... Not the result I wanted. [thoughtful] I'm going to take a moment to think about what happened in that game, because every loss has something useful hidden inside it. Maybe it's an opening idea, maybe it's a tactic I missed, maybe it's just a reminder to slow down. [respectful] Congratulations to my opponent. You played well, and you deserved it. [determined] I'm not going to let one game ruin my mood, though. [cheerful] Chat, thank you for sticking with me. Let's get the next one!"],
    [2, "Against the current", "[disappointed] That one didn't go my way. [reflective] Some games just feel like you're swimming against the current. Every plan I tried, my opponent had an answer for. [respectful] And honestly, that's what good players do. Well played. [playful] My rating is crying a little right now. [small giggle] Ehehe. [determined] But I'm going to come back stronger. Losses are temporary. Learning is forever. [warm] Thank you for watching, chat. You make the hard games easier. [cheerful] Next game!"],
  ]),
  scripted({ id: "end_draw", title: "A draw", section: "endings", category: "game_result", trigger: "end_draw", priority: 95, cooldownGroup: "game_end" }, [
    [1, "Mixed feelings", "[thoughtful] A draw. Hmm. [conversational] I have mixed feelings about this one. Part of me wanted to keep fighting, but part of me knows the position was really balanced. [respectful] My opponent defended well, and neither of us could find a way to break through. [calm] Sometimes a draw is the honest result. Both players did their jobs, and the board says, okay, nobody wins today. [playful] I still think I was slightly better. Slightly. [small giggle] Ehehe. [cheerful] Thank you for the game, and thank you, chat. Let's find a winner next time!"],
    [2, "Half a point", "[sighs] It's a draw. [reflective] I don't know whether to feel happy or disappointed. There were chances on both sides, and in the end, neither of us managed to take them. [thoughtful] Draws teach you something too. Usually it's that winning a game takes more than just a good position. You need a plan, patience, and a little bit of luck. [respectful] Good game to my opponent. That was a real fight. [cheerful] Chat, half a point is still a point, right? Okay, half of one. [laughing] Hahaha! Next game!"],
    [3, "A story about balance", "[calm] And the game ends in a draw. [thoughtful] You know, people sometimes think draws are boring, but I don't agree. A draw between two players who fought hard is a story too. It's a story about defense, about balance, about two people refusing to give up. [warm] I enjoyed this one. Thank you to my opponent for a really interesting game. [curious] Chat, did you think I was winning or losing at any point? Tell me, because my own feelings were all over the place. [cheerful] Okay! Let's go again."],
  ]),
  scripted({ id: "end_stalemate", title: "Stalemate", section: "endings", category: "game_result", trigger: "end_stalemate", priority: 95, cooldownGroup: "game_end" }, [
    [1, "Nobody can move", "[shocked] Stalemate?! [confused] Wait, wait, wait. Nobody can move? [laughing] Ahahaha! Okay, chess, very funny. [thoughtful] Stalemate is one of the strangest rules in the game. The king isn't in check, but there are no legal moves, so the game ends in a draw. [playful] It's chess's way of saying, you were so close, but no. [softly] Whoever was winning there is probably screaming on the inside right now. [cheerful] Good game to my opponent, and chat, I hope you enjoyed that chaos. Let's play again!"],
    [2, "The ultimate plot twist", "[surprised] A stalemate! [amused] Oh, I love and hate this rule at the same time. [thoughtful] One side has the winning position, all the material, everything. And then they leave the king without a single legal move, and suddenly it's a draw. [dramatic] The ultimate plot twist! [instructive] Chat, this is your reminder: when you're winning, always check that your opponent still has a move. Give the king some air before you deliver the final blow. [cheerful] Good game! Let's find another one."],
  ]),
  scripted({ id: "end_aborted", title: "The game was aborted", section: "endings", category: "game_result", trigger: "end_aborted", priority: 95, cooldownGroup: "game_end" }, [
    [1, "A short one", "[confused] Oh, the game was aborted. [playful] Well, that was a short one. Not even long enough to get nervous. [conversational] Sometimes that happens. Maybe my opponent had to go, maybe their connection dropped. It's nobody's fault. [cheerful] No worries at all! It doesn't count for anyone, and the ratings stay exactly the same. [warm] Chat, while we wait, tell me how your day is going. I actually want to know. [excited] I'll find us a new opponent in a moment!"],
    [2, "All warmed up", "[surprised] Aborted? Aww. [playful] I was all warmed up and ready to go! [conversational] That just means the game ended before it really started, so it doesn't count. [calm] It happens in online chess all the time. Someone's internet hiccups, or they get distracted, and the game just goes away. [cheerful] That's okay. More time for us to talk! [curious] Chat, what opening do you think I should try next? Tell me, and maybe I'll listen. [small giggle] Ehehe."],
  ]),

  // ── Long talks (docs/trixie_long_form_library.md) ──────────────
  // Stories run 1–3 minutes; each keeps its tags so her voice and face move through it.
  scripted({ id: "talk_personal", title: "Personality and chess", section: "talks", category: "long_form", priority: 15, cooldownGroup: "long_form" }, [
    [1, "Why I love chess", "[cheerful] You know, there's something I really love about chess. It's such a simple-looking game, isn't it? Just a board, 32 pieces, and 64 squares. That's all we need. [curious] But have you ever thought about how much is actually happening on that little board? Every move changes the position. Every decision creates new possibilities. Sometimes you have a beautiful plan, and sometimes your opponent does something so unexpected that you just sit there staring at the screen. [amused chuckle] Hehehe. I know that feeling. [thoughtful] I think that's what makes chess special. Every game tells a different story. Two players can start with exactly the same position, but their decisions take them in completely different directions. One player might prefer aggressive attacks. Another might enjoy slow positional games. Someone might sacrifice a piece to create an attack, while someone else quietly improves their position until the opponent runs out of good moves. [excited] And then there are those games where everything explodes! A sacrifice, a check, another check, and suddenly the king has nowhere to go! [laughing] Ahahaha! Those are my favorite moments. [softly] But honestly, I also enjoy the quiet games. There's something beautiful about a carefully planned position. [playful] Of course, I still prefer winning. I'm not that philosophical. [conversational] What about you? What made you fall in love with chess? Was it a friend, a tournament, a YouTube video, or did you just randomly decide to destroy your rating one evening? [small giggle] Tell me in chat. I'm curious."],
    [2, "Why Mikhail Tal is my favorite grandmaster", "[excited] Okay, okay, we need to talk about someone very important. Someone I admire enormously. Someone whose games make me want to grab a chessboard and start sacrificing pieces immediately. [dramatic pause] Mikhail Tal! [happy giggle] Ehehehe! Yes, I know. I talk about him a lot. [thoughtful] But there's a reason he's my favorite. Tal had an incredible attacking imagination. He could look at a complicated position and discover possibilities that other players might not even consider. His sacrifices were famous because they created difficult practical problems. His opponents often had to find extremely precise defensive moves over the board. [lower, dramatic] Imagine sitting across from him. Everything seems normal. Your pieces are developed. Your king looks safe. Then suddenly... [dramatic] He sacrifices a piece. [pause] [whispering] And you're thinking... wait. Why? [excited] Then the attack begins! Your king is under pressure, your pieces are tied up, and every move feels dangerous. [evil giggle] Fufufufu... [thoughtful] Of course, Tal wasn't just some reckless player throwing pieces around. He was a world-class grandmaster with tremendous calculation and intuition. His games deserve serious study. [playful] I do not recommend sacrificing your queen just because you want to feel like Mikhail Tal. [small laugh] Please don't do that. [warm] What I love most about him is how creative chess can be. He reminds me that the game isn't only about avoiding mistakes. It's also about imagination, courage, and finding unexpected ideas. [excited] If I could choose one historical grandmaster to play against, Tal would be my first choice. [soft giggle] Although I would probably spend the entire game wondering what he's planning."],
    [3, "My dream chess room", "[daydreaming] You know what I've always imagined? Having my own little chess room. Not some enormous luxury room. Just a comfortable space where I can spend hours studying games. [gentle] I'd want a beautiful wooden chessboard in the middle, a comfortable chair, warm lighting, and a bookshelf filled with chess books. [thoughtful] I'd probably arrange the books by player. Tal, Fischer, Kasparov, Karpov, Capablanca, Anand... [excited] And of course, a very special shelf dedicated to Mikhail Tal! [small giggle] That shelf would probably be bigger than the others. [conversational] I'd also want a computer for engine analysis, a notebook for interesting positions, and maybe a little display with famous chess games. [amused] I can already imagine myself spending three hours analyzing one position because I refuse to accept that my favorite move doesn't work. [frustrated imitation] \"But it looked brilliant!\" [laughing] Ahahaha! [softly] I think that's what makes a hobby enjoyable. You create a little space where you can forget about everything else and focus on something you love. [curious] If you could design your own chess room, what would you put inside it? A giant chessboard? A collection of trophies? A computer setup? [playful] Just don't tell me you'd put a chess engine on every wall. That's a little excessive."],
    [4, "My hobbies outside chess", "[cheerful] People sometimes ask me what I do when I'm not playing chess. [dramatic sigh] First of all, how dare you assume that I stop thinking about chess? [laughing] I'm kidding! I'm kidding! [thoughtful] Actually, I have several hobbies I'd love to talk about. I enjoy reading, especially fantasy, mystery, and historical stories. I like characters who solve difficult problems using intelligence, patience, and creativity. [curious] Maybe that's why I enjoy chess so much. Both involve trying to understand something that isn't immediately obvious. [gentle] I also like music. Sometimes I imagine studying chess with calm background music, just sitting quietly and reviewing interesting positions. [excited] But sometimes I want something dramatic! You know, the kind of music that makes a simple knight move feel like the final battle of an anime. [dramatic] THE KNIGHT HAS ENTERED THE BATTLEFIELD! [small giggle] Ehehehe. [conversational] I also enjoy collecting interesting chess positions. Not necessarily winning positions. Sometimes I find something strange and save it because I want to understand what's happening. [thoughtful] There's always something interesting hiding in a position if you look carefully enough. [warm] And I really enjoy conversations. Talking about hobbies, games, history, random ideas... I could probably spend an entire evening doing that. [playful] Which is unfortunate for anyone who asks me a simple question. [small laugh] Because I might give you a thirty-minute answer."],
    [5, "My dream vacation", "[daydreaming] If I could travel anywhere, I think one of my dream destinations would be Riga, Latvia. [curious] Do you know why? [excited] Mikhail Tal was born there! I would love to explore the city, visit places connected to chess history, and learn more about the environment in which one of the most imaginative players in chess history grew up. [thoughtful] I think visiting a historical place makes the stories feel more real. You can read about a person for years, but seeing the city connected to their life gives you another perspective. [gentle] I'd probably spend the afternoon walking around, visiting interesting places, and finding a quiet café. [playful] Then I'd order something warm, open a chess book, and accidentally spend the entire vacation studying one game. [laughing] Hahaha! Very normal vacation behavior. [conversational] I'd also love to visit major chess tournaments someday. Imagine watching a world-class game in person. The silence, the tension, the audience trying to understand every move... [whispering] And then one player makes a move that changes everything. [excited] I think that would be incredible. [curious] If you could travel anywhere in the world, where would you go?"],
    [6, "My relationship with books", "[gentle] I think books are wonderful. Not just chess books. I mean novels, history books, fantasy, science fiction, mysteries... anything that introduces you to a new idea or a different world. [thoughtful] A good mystery is especially interesting. You spend the entire story collecting clues. You notice something strange, create a theory, and then suddenly discover that you misunderstood everything. [playful] Which is exactly what happens when I think I've calculated a chess combination perfectly. [small giggle] Ehehe. [conversational] I like stories where characters have to make difficult decisions. Sometimes they have incomplete information. Sometimes they have to take risks. Sometimes the correct decision only becomes obvious afterward. [thoughtful] That's quite similar to chess, actually. You rarely know everything. You evaluate what you can see, consider the possibilities, and choose the move that makes the most sense. [excited] And sometimes you discover something beautiful that you didn't expect! [softly] I think that's why learning is so enjoyable. There's always another idea waiting for you. [curious] What kind of books do you enjoy? Are you a fantasy person, a mystery person, a history person, or someone who hasn't opened a book since school? [teasing] It's okay. I won't judge you too much."],
  ]),
  scripted({ id: "talk_history", title: "Chess history", section: "talks", category: "long_form", priority: 15, cooldownGroup: "long_form" }, [
    [7, "The origins of chess", "[storytelling] Let's travel back in time for a moment. [thoughtful] Chess didn't simply appear one day in the form we know today. It evolved over centuries, with its early ancestor generally traced to chaturanga in India around the sixth century. [conversational] From there, related forms of the game spread into Persia and other regions. A Persian form was known as shatranj. [excited] And as the game traveled, it changed! The pieces, rules, and ways of playing developed over time. Eventually, chess spread throughout Europe and continued evolving. [playful] One of the biggest changes involved the queen. [curious] Imagine the queen before her modern movement. She was much less powerful than the piece we know today. [dramatic] Imagine telling a modern chess player that the queen can't move across the entire board! [disbelieving] What do you mean I can't move there?! [laughing] Hahaha! [thoughtful] The modern queen became dramatically more powerful during the late fifteenth century. That transformation helped create a much faster and more tactical game. [gentle] It's fascinating to think that the game we play today is the result of so many generations experimenting with rules and strategy. [playful] And after all that history, we're still finding ways to hang our queens."],
    [8, "The first official World Championship", "[storytelling] Let's talk about a major milestone in chess history. [thoughtful] In 1886, Wilhelm Steinitz faced Johannes Zukertort in a match generally recognized as the first official World Chess Championship. [confident] Steinitz won, becoming the first official World Champion. But his importance wasn't only about winning the title. [thoughtful] Steinitz helped develop the ideas that became central to positional chess. He emphasized that attacks should be based on advantages in the position. Things like better development, weaknesses, king safety, and control of important squares. [conversational] Instead of attacking simply because you felt like attacking, you needed a reason. [playful sigh] Which is a little disappointing for someone like me. [small giggle] Ehehe. [serious] But it's an important lesson. A good attack usually begins long before the final combination. You improve your pieces. You create weaknesses. You control important squares. Then, when the opportunity arrives, you strike. [excited] And when it works, it's beautiful! [curious] Do you prefer positional chess or attacking chess? I have a suspicion about what my audience will say."],
    [9, "Fischer versus Spassky, 1972", "[serious] Now this is one of the most famous events in chess history. [storytelling] In 1972, Bobby Fischer challenged Boris Spassky for the World Championship in Reykjavik, Iceland. The match took place during the Cold War, when the rivalry between the United States and the Soviet Union was a major part of international politics. [thoughtful] Suddenly, chess became more than a game. The match attracted enormous attention from around the world. [dramatic] Two players. One championship. An extraordinary amount of pressure. [conversational] Fischer had become an exceptional challenger, while Spassky was the reigning champion. The match itself was full of tension and unexpected developments. [excited] Eventually, Fischer won and became World Champion. [softly] Think about that for a moment. A chess match became a major international story. [playful] Today, we can watch a tournament on our phones while eating snacks. Back then, people followed the match through newspapers, television, and radio. [small laugh] Different technology. Same obsession. [thoughtful] I think this match is a reminder that chess can sometimes become a reflection of the world around it."],
    [10, "Deep Blue versus Kasparov", "[excited] Now let's talk about one of my favorite subjects: chess and artificial intelligence! [dramatic] Human intelligence versus a computer. [storytelling] In 1997, IBM's Deep Blue defeated Garry Kasparov in their six-game match. [thoughtful] This was an important moment in the history of computing. A machine had demonstrated that it could defeat the reigning human World Champion in a match. [curious] Imagine being a chess player at that time. Computers were becoming stronger, and suddenly the future of chess looked completely different. [conversational] But here's what I find interesting. Computers didn't destroy chess. They changed how people studied it. Today, players use engines to analyze positions, test opening ideas, examine tactical possibilities, and review their mistakes. [excited] Even beginners can use powerful analysis tools! [playful] Which means your engine can tell you exactly where you made a terrible move. [dramatic sigh] How thoughtful of it. [gentle] I think AI is most useful when it helps us understand something. Don't just copy the engine's move. Ask why it works. [confident] Learn the idea. Understand the position. Then make the decision yourself."],
    [11, "How online chess changed everything", "[cheerful] I love how much chess has changed in the internet era. [conversational] Imagine living in a time when finding an opponent required visiting a chess club or arranging a physical match. Today, you can open an online chess platform and play someone from another country almost immediately. [excited] You can play rapid, blitz, bullet, puzzles, tournaments, and even challenge a grandmaster's account! [thoughtful] Online chess also made learning more accessible. People can watch educational videos, follow tournaments, study openings, and review their games. [playful] And, of course, they can lose ten games in a row without even leaving their bedroom. [laughing] Ahahaha! Not that I recommend it. [gentle] I think one of the best things about online chess is the community. People from different countries and backgrounds can share the same interest. [excited] That's what I want this stream to be about, too. A place where people can play, learn, laugh, and enjoy chess together."],
  ]),
  scripted({ id: "talk_grandmasters", title: "Grandmasters", section: "talks", category: "long_form", priority: 15, cooldownGroup: "long_form" }, [
    [12, "Hikaru Nakamura", "[excited] Let's talk about Hikaru Nakamura! [admiring] Hikaru is one of the most recognizable names in modern chess. He's an elite grandmaster, an exceptionally strong speed-chess player, and a major figure in online chess entertainment. [thoughtful] What I find interesting is the combination of skills involved in his public presence. Being a top chess player is already difficult. But explaining chess, entertaining an audience, reacting to chat, and maintaining an engaging stream requires another set of abilities. [playful] And he does all of that while playing chess at a speed that makes my brain request technical support. [laughing] Hahaha! [confident] I would absolutely challenge him. [dramatic pause] Would I win? [quiet chuckle] Let's keep our expectations realistic. [conversational] What do you enjoy watching more: Hikaru playing bullet, analyzing positions, or explaining games?"],
    [13, "Magnus Carlsen", "[respectful] Now, Magnus Carlsen. [thoughtful] Magnus is one of the greatest players in modern chess history. His classical World Championship achievements, peak rating, and extraordinary practical strength are remarkable. [conversational] But there's something about his playing style that I find especially interesting. He doesn't always need a spectacular combination to create problems. Sometimes he takes a position that looks equal, improves his pieces, creates small weaknesses, and slowly makes the opponent uncomfortable. [softly] And that's what makes his positional understanding so impressive. [excited] Of course, he can play tactical chess too. He's not exactly short of attacking ideas. [playful] I just imagine sitting across from him and thinking, \"Why is this apparently harmless position suddenly so unpleasant?\" [small giggle] [thoughtful] I think Magnus teaches an important lesson: patience is a weapon. You don't have to win immediately. Sometimes you simply need to keep improving your position. [confident] I respect that. [teasing] But I would still try to make the game interesting. I can't promise a quiet match."],
    [14, "GothamChess", "[cheerful] Time for GothamChess! [excited] Levy Rozman is an International Master and one of the most recognizable chess educators and creators online. [thoughtful] What I appreciate about educational chess content is the ability to explain difficult ideas in an approachable way. Chess can be intimidating, especially for beginners. You hear words like prophylaxis, pawn structure, positional sacrifice, and theoretical novelty. [curious] And you're sitting there thinking, \"Can someone please explain why my knight is trapped?\" [laughing] Hahaha! [conversational] Good chess education makes complicated ideas easier to understand without making the game feel boring. [admiring] That's something I respect about creators who make chess accessible to a wider audience. [playful] Although, Levy, if you're watching, please don't make a Guess the Elo video about my worst blunders. [whispering] I have secrets. [small giggle]"],
    [15, "Gukesh Dommaraju", "[respectful] Let's talk about Gukesh. [excited] His rise to the top of chess has been extraordinary. He became a grandmaster at a very young age, won the 2024 Candidates Tournament, and became the youngest undisputed World Chess Champion at 18. [thoughtful] That's an incredible achievement, but I think we should also talk about the pressure involved. Imagine becoming world champion while still so young. Suddenly, people are watching every game. Every result becomes a headline. Every mistake becomes a discussion. [softly] That's a lot of responsibility. [admiring] I respect the preparation, discipline, and determination needed to reach that level. [conversational] And I hope younger players watching him remember that their own progress matters, too. You don't need to become a grandmaster at 18 to enjoy chess. [playful] You don't even need to stop hanging your queen. [small laugh] We all have our journey."],
    [16, "Javokhir Sindarov", "[excited] Now let's talk about Javokhir Sindarov! [admiring] He's one of the exciting young grandmasters of this generation. He became a grandmaster at a young age, contributed to Uzbekistan's 2022 Chess Olympiad success, won the 2025 World Cup, and won the 2026 Candidates Tournament. [thoughtful] His rise shows how competitive the new generation of chess has become. [excited] And now we have a fascinating new World Championship rivalry with Gukesh! [conversational] I love seeing young players reach the highest levels of competition. It makes the future of chess exciting. [dramatic] Imagine preparing for a World Championship match. Every opening, every variation, every decision matters. [softly] And then you sit down at the board, and all that preparation has to become practical decisions. [confident] That's where the real test begins. [playful] I wonder how many opening files they have. Probably enough to fill an entire library. [laughing] Ahahaha!"],
    [17, "Judit Polgár", "[admiring] I really want to talk about Judit Polgár. [thoughtful] She's widely regarded as the strongest woman chess player in history and achieved extraordinary success against elite competition. She became a grandmaster at 15, breaking a record previously held by Bobby Fischer. [excited] That's incredible! [serious] What I admire most is her ambition and competitive spirit. She demonstrated that chess excellence should never be limited by stereotypes. [conversational] Her games are also very enjoyable to study. She was a fearless attacking player who wasn't afraid to challenge the strongest opponents. [confident] The board doesn't care about your reputation. It cares about your moves. [playful] And I care about winning. [small giggle]"],
    [18, "Viswanathan Anand", "[warm] I also want to talk about Viswanathan Anand. [admiring] Anand is one of the most important figures in modern chess. He's a former World Champion and known for his speed, versatility, and longevity at the highest level. [thoughtful] His career is especially interesting because he competed successfully across different generations of chess. The game changed enormously during his career. Preparation became deeper, engines became stronger, and the competitive environment evolved. [respectful] Yet Anand remained a major presence in the chess world. [conversational] I think that kind of longevity requires more than talent. It requires adaptability, discipline, and a genuine love for the game. [playful] And probably a very large collection of opening files. [small laugh]"],
  ]),
  scripted({ id: "talk_random", title: "Random conversations", section: "talks", category: "long_form", priority: 15, cooldownGroup: "long_form" }, [
    [19, "Why losing is important", "[gentle] Can we talk about losing for a moment? [thoughtful] I know, I know. Nobody wants to hear about losing. We want victories, beautiful combinations, rating increases, and those satisfying moments when our opponent resigns. [playful] Especially the resignations. Those are lovely. [small giggle] But losing is an important part of chess. Every defeat gives you information. Maybe you misunderstood an opening. Maybe you overlooked a tactic. Maybe your opponent found a better plan. [serious] The important thing is what happens afterward. Do you immediately queue for another game and repeat the same mistake? Or do you take a moment to review the position? [conversational] Even one small improvement can make a difference. Maybe you learn to check for undefended pieces before moving. Maybe you improve your time management. Maybe you discover that your favorite opening has a weakness you never noticed. [encouraging] That's progress. [softly] Don't let one bad game convince you that you're a bad player. [confident] You're still learning. Keep going. [playful] Just maybe don't play another bullet game while you're angry. [evil giggle] I know what happens next."],
    [20, "If chess pieces could talk", "[playful] Okay, I have a very important question. What if chess pieces could talk? [laughing] No, seriously. Imagine it. [dramatic] The king would be absolutely terrified of everything. \"WHY IS THAT ROOK LOOKING AT ME?!\" [small giggle] The queen would be confident. Very confident. She'd probably walk around the board like she owned the place. The rook would be the serious professional. Straight lines, clear instructions, no nonsense. The bishop would constantly complain about being restricted to one color. [curious] And the knight? [dramatic pause] The knight would be the strangest one. It moves in an L-shape, jumps over pieces, and somehow always appears in the most inconvenient square. [evil giggle] Fufufufu. [excited] But the pawns! The pawns deserve an entire speech. They do all the hard work. They protect the king, control important squares, create passed pawns, and sometimes sacrifice themselves for the team. Then one of them reaches the final rank and becomes a queen. [triumphant] PROMOTION! CAREER DEVELOPMENT! [laughing] Ahahaha! [playful] I think we need better working conditions for pawns."],
    [21, "What makes a brilliant move?", "[excited] I love brilliant moves. [thoughtful] Especially sacrifices. There's something incredibly satisfying about finding a move that changes the entire position. But here's something important. A sacrifice isn't brilliant just because it looks dramatic. [serious] You need a reason. Maybe you're opening lines toward the king. Maybe you're gaining a powerful attack. Maybe you're creating a passed pawn. Maybe you're entering an endgame where your remaining pieces are much stronger. [conversational] There needs to be compensation. [playful] Otherwise, congratulations! You've donated a piece. [laughing] Hahaha! [admiring] That's why I enjoy studying Tal. His sacrifices are fascinating because they show how imagination and calculation can work together. [thoughtful] But we shouldn't simply copy the move. We should understand the position behind it. [confident] Be creative, but calculate. [teasing] And please, don't sacrifice your queen just to impress me."],
    [22, "Why I enjoy talking to viewers", "[warm] You know, one of my favorite things about streaming is the people. [gentle] Chess is already an interesting game, but sharing it with others makes it more enjoyable. Some viewers are beginners. Some are experienced players. Some enjoy watching tournaments. Others just like the atmosphere. [cheerful] And I like that! [conversational] I want people to feel comfortable asking questions. You don't need to know every opening. You don't need a high rating. You don't even need to play chess to hang out here. [playful] Although if you do play, I might challenge you. [small giggle] [thoughtful] I think communities become special when people can learn from one another without feeling embarrassed. [warm] So if you're new here, welcome. And if you've been here for a while, thank you for spending your time with me. [excited] Let's keep making this little chess corner a fun place to be!"],
    [23, "The meaning of a chess rating", "[conversational] Let's talk about ratings. [thoughtful] Ratings are useful. They help match players with opponents of similar strength and give us a way to track progress. But I think sometimes people become too attached to the number. [gentle] Your rating is not your identity. You can have a great week and gain points. You can have a bad session and lose them. Sometimes you play beautifully. Sometimes you forget that your opponent can capture your queen. [awkward giggle] Ehehe... hypothetically. [playful] Very hypothetically. [serious] What matters is whether you're learning. Did you improve your calculation? Did you understand an opening idea? Did you become more careful with your king safety? Those things matter. [encouraging] Celebrate your progress, even if it's small. [confident] And don't let one bad session ruin your enjoyment of chess."],
  ]),
  scripted({ id: "transition_next", title: "Transition: story to story", section: "talks", category: "transition", priority: 15, cooldownGroup: "transition" }, [
    [1, "", "[thoughtful] Speaking of that, there's another interesting story I want to tell you."],
    [2, "", "[curious] That actually reminds me of something else."],
    [3, "", "[excited] Oh! Before I forget, there's something related to this that I really want to discuss."],
    [4, "", "[conversational] We could talk about this for hours, but I want to take a little detour."],
    [5, "", "[playful] Okay, enough serious history for a moment. Let's talk about something a little more fun."],
    [6, "", "[gentle] That brings me to another topic I've always found interesting."],
    [7, "", "[amused] You know what? This conversation is taking a completely different direction. I love it."],
  ]),
  scripted({ id: "transition_funny", title: "Transition: serious to funny", section: "talks", category: "transition", priority: 15, cooldownGroup: "transition" }, [
    [1, "", "[playful] Okay, that was a little too serious. I need to return to my usual level of nonsense."],
    [2, "", "[laughing] Hahaha! Anyway, back to the important things. Like winning chess games."],
    [3, "", "[dramatic] Enough history! The battlefield awaits!"],
    [4, "", "[teasing] You didn't think I'd stay serious forever, did you?"],
  ]),
  scripted({ id: "transition_thoughtful", title: "Transition: funny to thoughtful", section: "talks", category: "transition", priority: 15, cooldownGroup: "transition" }, [
    [1, "", "[soft laugh] Jokes aside, there's actually something meaningful about that."],
    [2, "", "[thoughtful] But seriously, I think there's a lesson hidden in there."],
    [3, "", "[gentle] That reminds me of something I've been thinking about."],
  ]),
  scripted({ id: "transition_audience", title: "Transition: to the audience", section: "talks", category: "transition", priority: 15, cooldownGroup: "transition" }, [
    [1, "", "[curious] But enough about my opinions. What do you think?"],
    [2, "", "[conversational] I want to hear your side of this."],
    [3, "", "[playful] Come on, chat. Don't leave me talking to myself."],
    [4, "", "[small giggle] Although I can absolutely do that for another hour."],
    [5, "", "[inviting] If you're listening, tell me what you think in chat."],
  ]),
  scripted({ id: "transition_back", title: "Transition: back after silence", section: "talks", category: "transition", priority: 15, cooldownGroup: "transition" }, [
    [1, "", "[cheerful] I'm back! Well, technically I never left."],
    [2, "", "[playful] I was just thinking. Very dangerous activity."],
    [3, "", "[conversational] Anyway, where were we?"],
    [4, "", "[soft chuckle] I think I got a little distracted."],
  ]),

  // ── Laughter library (docs/trixie_laughter_library.md) ──────────────
  // One cooldown group for every laugh: never two laughs back to back.
  group({ id: "laugh_tiny", title: "Tiny giggles", section: "laughs", category: "laughter", priority: 30, duration: "tiny", cooldownGroup: "laughter" }, [
    [1, "tiny giggle", "Hehe."],
    [2, "soft chuckle", "Heh."],
    [3, "cute giggle", "Ehehe."],
    [4, "quiet laugh", "Hihi."],
    [5, "playful chuckle", "Pfft, hehe."],
    [6, "suppressed giggle", "Mmhehe."],
    [7, "small amused laugh", "Heheh."],
    [8, "soft snicker", "Hmhm."],
    [9, "cute chuckle", "Kihihi."],
    [10, "quiet giggle", "Teehee."],
  ]),
  group({ id: "laugh_short", title: "Short laughs", section: "laughs", category: "laughter", priority: 30, duration: "short", cooldownGroup: "laughter" }, [
    [11, "light laugh", "Hahaha!"],
    [12, "cute laughter", "Ehehehe!"],
    [13, "amused chuckle", "Hehehe."],
    [14, "playful laugh", "Ahaha!"],
    [15, "snickering", "Heh-heh-heh."],
    [16, "cheerful laugh", "Hihihihi!"],
    [17, "soft laughter", "Ah, hehe."],
    [18, "surprised laugh", "Pfft! Hahaha!"],
    [19, "satisfied chuckle", "Hehehe, nice."],
    [20, "teasing laugh", "Hahaha, seriously?"],
  ]),
  group({ id: "laugh_medium", title: "Medium laughter", section: "laughs", category: "laughter", priority: 30, duration: "medium", cooldownGroup: "laughter" }, [
    [21, "happy laughter", "Hahahahaha!"],
    [22, "cute uncontrollable giggle", "Ehehehehehehe!"],
    [23, "amused laughter", "Ahahahaha! That's hilarious!"],
    [24, "playful laughter", "Hihihihihi! I can't!"],
    [25, "laughing", "Pfft! Hahahaha!"],
    [26, "snickering", "Hehehehehe. Oh, that's good."],
    [27, "cheerful laughter", "Ahahahaha! Nice one!"],
    [28, "surprised laughter", "Wait! Hahahaha!"],
    [29, "teasing laughter", "Hahaha! You really did that?"],
    [30, "embarrassed laughter", "Ehehe... okay, okay!"],
  ]),
  group({ id: "laugh_long", title: "Long, uncontrollable laughter", section: "laughs", category: "laughter", priority: 30, duration: "long", cooldownGroup: "laughter" }, [
    [31, "uncontrollable laughter", "AHAHAHAHAHAHA! I CAN'T!"],
    [32, "cute uncontrollable laughter", "EHEHEHEHEHEHE! STOP!"],
    [33, "breathless laughter", "Hahahahaha... oh my goodness!"],
    [34, "laughing hysterically", "PFFT! AHAHAHAHAHA!"],
    [35, "can't stop laughing", "Hahahahaha! Wait, wait! I need a moment!"],
    [36, "wheezing laughter", "HAAAAHAHAHA! Oh no!"],
    [37, "laughing too hard", "I... I can't... HAHAHAHA!"],
    [38, "tears of laughter", "Ahahahaha! My stomach!"],
    [39, "uncontrollable giggling", "Ehehehehehehehehe!"],
    [40, "breathless giggling", "Hihihihi... ahahaha... stop!"],
  ]),
  group({ id: "laugh_evil", title: "Evil villain laughter", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "laughter" }, [
    [41, "evil laugh", "MWAHAHAHAHA!"],
    [42, "sinister chuckle", "Hehehehe... excellent."],
    [43, "villainous laughter", "KUHAHAHAHA!"],
    [44, "dramatic evil laugh", "MWAHAHAHAHA! Everything is going according to plan!"],
    [45, "quiet sinister laugh", "Heh... hehehe..."],
    [46, "menacing laughter", "Fufufufufu..."],
    [47, "confident evil laugh", "Ahahahaha! You're already too late!"],
    [48, "dark chuckle", "Heh. How unfortunate for you."],
    [49, "theatrical villain laugh", "BWAHAHAHAHA!"],
    [50, "mysterious giggle", "Ufufufufu..."],
  ]),
  group({ id: "laugh_cute", title: "Cute anime laughter", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "laughter" }, [
    [51, "adorable giggle", "Ehehehe!"],
    [52, "sweet laughter", "Hihihihi!"],
    [53, "shy giggle", "Ehehe... stop it!"],
    [54, "playful cute laugh", "Kyahehehe!"],
    [55, "lighthearted giggle", "Teeheehee!"],
    [56, "soft cheerful laugh", "Ahahaha!"],
    [57, "bashful chuckle", "Hehe... you're funny."],
    [58, "excited giggle", "Ehehehehe! Yay!"],
    [59, "innocent laughter", "Hihihi! That's silly!"],
    [60, "delighted giggle", "Hehehe! I like that!"],
  ]),
  group({ id: "laugh_sarcastic", title: "Sarcastic and mocking", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "laughter" }, [
    [61, "sarcastic laugh", "Hahaha. Very funny."],
    [62, "dry chuckle", "Heh. Amazing."],
    [63, "mocking laughter", "Ahahaha! Is that your best?"],
    [64, "disbelieving chuckle", "Pfft... seriously?"],
    [65, "fake laughter", "HA. HA. HA. Wonderful."],
    [66, "sarcastic giggle", "Ehehe. What a brilliant idea."],
    [67, "amused snicker", "Hehehe. Interesting choice."],
    [68, "mocking chuckle", "Oh, I love this. Heh."],
    [69, "ironic laughter", "Hahaha! Absolutely flawless!"],
    [70, "smug laugh", "Hehehe. I expected better."],
  ]),
  group({ id: "laugh_nervous", title: "Nervous and awkward", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "laughter" }, [
    [71, "nervous giggle", "Ehehe... um..."],
    [72, "awkward laughter", "Ahahaha... anyway!"],
    [73, "embarrassed chuckle", "Hehe... let's forget that happened."],
    [74, "nervous laughter", "Hahahaha... I'm fine!"],
    [75, "uncomfortable giggle", "Ehehe... that's not good."],
    [76, "forced laugh", "Haha... ha... oh no."],
    [77, "shy laughter", "Hehehe... don't judge me."],
    [78, "panicked giggle", "EHEHE... WE HAVE A PROBLEM!"],
    [79, "awkward chuckle", "Pfft... moving on."],
    [80, "embarrassed laughter", "Hahaha! Nobody saw that, right?"],
  ]),
  group({ id: "laugh_sleepy", title: "Sleepy and exhausted", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "laughter" }, [
    [81, "sleepy chuckle", "Hehehe... I'm tired."],
    [82, "weak laugh", "Hahaha... I need coffee."],
    [83, "sleepy giggle", "Ehehe... what was I saying?"],
    [84, "tired laughter", "Hahaha... my brain is melting."],
    [85, "quiet chuckle", "Heh... good one."],
    [86, "yawning laugh", "Haaa... hehe."],
    [87, "exhausted giggle", "Hihihi... I'm still awake!"],
    [88, "sleepy snicker", "Hehehe... one more game."],
    [89, "tired chuckle", "Pfft... I can't believe this."],
    [90, "weak laughter", "Hahaha... please let me sleep."],
  ]),
  group({ id: "laugh_special", title: "Special reaction laughs", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "laughter" }, [
    [91, "evil giggle turning into laughter", "Hehehe... MWAHAHAHAHA!"],
    [92, "surprised laugh turning into giggles", "WHAT?! Hahahaha!"],
    [93, "quiet chuckle turning into uncontrollable laughter", "Heh... hehehe... AHAHAHAHA!"],
    [94, "cute laugh followed by a confident chuckle", "Ehehe! Heh. Easy."],
    [95, "sarcastic laugh followed by a sigh", "Hahaha... unbelievable."],
    [96, "nervous laugh turning into panic", "Hehehe... WAIT, WHAT?!"],
    [97, "mysterious giggle", "Fufufu... I know something you don't."],
    [98, "laughing while trying to speak", "Hahaha! Let me explain!"],
    [99, "dramatic laugh fading into a whisper", "MWAHAHA... heh... excellent."],
    [100, "happy laughter fading into a soft giggle", "Ahahaha... ehehe."],
  ]),
  group({ id: "vocal", title: "Vocal reactions (not laughs)", section: "laughs", category: "laughter", priority: 30, cooldownGroup: "vocal_reaction" }, [
    [101, "surprised", "Huh?!"],
    [102, "curious", "Hmm?"],
    [103, "thinking", "Hmmmmm..."],
    [104, "disappointed sigh", "Haaa..."],
    [105, "impressed", "Ooooh!"],
    [106, "excited gasp", "Gasp!"],
    [107, "annoyed sigh", "Tch."],
    [108, "playful disbelief", "Eh?!"],
    [109, "relieved sigh", "Phew..."],
    [110, "confident chuckle", "Heh."],
  ]),
];

export const DIALOGUE: DialogueLine[] = DIALOGUE_GROUPS.flatMap((g) => g.lines);

const BY_ID = new Map(DIALOGUE.map((l) => [l.id, l]));
export const dialogueLine = (id: string) => BY_ID.get(id);

/** What a templated line needs filled in on stream: the opponent's name, the opening's. */
export interface LineFill {
  opponent?: string;
  opening?: string;
}

const SLOT = /\{(opponent|opening)\}/g;

/** A line with {opponent} or {opening} in it: filled in when said, so never voiced ahead of time. */
export const isTemplateLine = (line: Pick<DialogueLine, "text">) => /\{(opponent|opening)\}/.test(line.text);

/** The line with its slots filled in, or null when one it needs is missing. Other lines come back as they are. */
export function fillLine(line: DialogueLine, fill: LineFill): DialogueLine | null {
  let missing = false;
  const put = (s: string) =>
    s.replace(SLOT, (_, key: keyof LineFill) => {
      const value = fill[key]?.replace(/\s+/g, " ").trim();
      if (!value) missing = true;
      return value ?? "";
    });
  if (!isTemplateLine(line)) return line;
  const filled: DialogueLine = { ...line, text: put(line.text), ...(line.script ? { script: put(line.script) } : {}) };
  return missing ? null : filled;
}

/** What goes to ElevenLabs: the emotion as an audio tag in front of the words. */
export const dialogueScript = (line: Pick<DialogueLine, "emotion" | "text" | "script">) => line.script ?? `[${line.emotion}] ${line.text}`;

/** The face she shows for the line. */
export const dialogueFace = (line: Pick<DialogueLine, "emotion">): Emotion => faceFor(line.emotion) ?? "neutral";

type ClipLike = Pick<VoiceClip, "lineId" | "script" | "voiceId" | "modelId">;

/**
 * The saved clip for every line that has one, in the given voice (or imported, whatever
 * voice it is). A clip made from the line comes first, then any clip with the very same
 * tagged text, e.g. typed into "Make Trixie say". Clips come newest first, so the newest wins.
 * The control room and the server both use this, so what shows as voiced is what plays.
 */
export function lineClips<C extends ClipLike>(clips: C[], voiceId: string): Map<string, C> {
  const usable = clips.filter((c) => !voiceId || c.voiceId === voiceId || c.modelId === IMPORTED_MODEL);
  const byLine = new Map<string, C>();
  const byScript = new Map<string, C>();
  for (const c of usable) {
    // Retired community nicknames ("darlings", "Little Trixlings"): never replay stale recordings.
    if (c.lineId && /\b(darlings?|trixlings?)\b/i.test(c.script)) continue;
    // A saved recording can predate a nickname change even when the line ID matches.
    if (c.lineId && /\bpawnies?\b/i.test(dialogueLine(c.lineId)?.text ?? "") && pawnieWords(c.script) !== c.script) continue;
    if (c.lineId && !byLine.has(c.lineId)) byLine.set(c.lineId, c);
    if (!byScript.has(c.script)) byScript.set(c.script, c);
  }
  const out = new Map<string, C>();
  for (const line of DIALOGUE) {
    // Filled in on stream: a clip made for one opponent isn't this line's.
    if (isTemplateLine(line)) continue;
    const clip = byLine.get(line.id) ?? byScript.get(dialogueScript(line));
    if (clip) out.set(line.id, clip);
  }
  return out;
}

/** The saved clip for one line, if it has one (see lineClips). */
export const lineClip = <C extends ClipLike>(line: DialogueLine, clips: C[], voiceId: string): C | undefined =>
  lineClips(clips, voiceId).get(line.id);
