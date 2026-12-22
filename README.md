# Trixie: AI anime chess streamer

Trixie is an anime VTuber who plays chess on Lichess (moves by the Patricia engine),
talks with a Gemini brain, speaks with an ElevenLabs voice, and hangs out with Twitch chat
at [twitch.tv/trixie_tal](https://twitch.tv/trixie_tal).

See [PLAN.md](PLAN.md) for the architecture and milestones, [server/brain/persona.md](server/brain/persona.md) for her runtime personality, and [docs/trixie_character_and_creative_direction.md](docs/trixie_character_and_creative_direction.md) for her character, music, and visual direction.

## Status

Milestones 1–7 baseline are in place:
- **Overlay & control room:** 1920×1080 landscape (`/overlay`) and 1080×1920 vertical (`/overlay/vertical`) layouts, live Socket.IO state, layered PNGtuber lip-sync, background music ducking, chess SFX, and a 7-tab `/admin` dashboard with a one-click **Rehearsal check** on the Stream tab.
- **Chess & explanations:** Trixie plays on Lichess with Patricia (`server/engine`), while an optional separate Stockfish explainer (`server/explain`) powers blunder reactions, `!eval`, animated after-game reviews (including sound piece sacrifices), and `data/reviews.pgn` export.
- **Voice & AI brain:** ElevenLabs streaming TTS with a cached `data/voice-library` and spend guard (`server/spend-guard.ts`), plus a Gemini/OpenAI brain (`server/brain`) for chat replies, commentary, memory/diary, and opening/culture knowledge.
- **Live chat** works with [Twitch](#twitch), [YouTube](#youtube), or both. OBS handles the video broadcast.

## Run it (Windows)

```powershell
cd F:\Projects\GitHub\anime-streamer
npm install -g pnpm     # once, if `pnpm --version` fails (Node 25+ no longer ships corepack)
pnpm install
copy .env.example .env   # then fill it in
pnpm dev
```

- Dashboard: http://127.0.0.1:3000/admin
- Overlay: http://127.0.0.1:3000/overlay (add `?fit=1` to scale it to a normal browser window)

## OBS setup

1. **Sources → + → Browser**, name it "Trixie overlay".
2. URL `http://127.0.0.1:3000/overlay`, Width **1920**, Height **1080**.
3. Tick **Control audio via OBS** so Trixie's voice gets its own mixer track.
4. Leave Custom CSS empty.
5. The overlay draws Trixie's room (`public/backgrounds/stream-room.jpg`) as its background.
   To use your own image or video in OBS instead, set the URL to `…/overlay?bg=0`
   (transparent stage) and put that source **below** this one.

Keep the dashboard in a normal browser window. It never goes to stream.

## Lichess bot account

The account must have **never played a game**. Making it a bot is **permanent**.

1. Log in to Trixie's Lichess account and create a token at
   https://lichess.org/account/oauth/token/create with the scopes
   `bot:play`, `challenge:read` and `challenge:write`.
2. Put it in `.env` as `LICHESS_TOKEN`.
3. Run `pnpm lichess:upgrade`. It shows the account and its game count, and asks you to
   type the username before it upgrades.

## Playing games

Start `pnpm dev` and open the dashboard.

**Lichess** (right column)
- **Challenges: Off / Ask me / Automatic.** Off declines everything with "later". Ask me
  shows each challenge that fits your rules with Accept / Decline buttons. Automatic takes
  the first one that fits. Starts Off unless `ACCEPT_ON_START=true`.
- The current game with **Abort / Resign** and a link to watch it on Lichess.
- **Recent challenges**: who challenged, and why each one was declined.
- **Play casual 3+2** against Lichess's built-in Stockfish, to check everything works.

**Challenge someone** sends a challenge to any Lichess user (time, increment, rated, colour).

**Bot settings** (main column, saved to `data/bot-settings.json`):
- Which challenges she takes: speeds, starting time and increment ranges, rated / casual,
  humans / bots, the challenger's rating range, provisional ratings, rematches, custom start
  positions, and a block list. She plays one game at a time, standard chess with a clock
  only; Lichess never lets bots play UltraBullet.
- **Game length:** a whole game must fit in 20 minutes by default ("Longest game"). A game
  counts as (starting minutes + increment seconds) × 2 players: 10+0 is 20 minutes (fine),
  5+3 is 16 (fine), 10+5 is 30 (declined as too slow). That rules out classical.
- **Rated rules:** bullet, blitz and rapid can be rated; classical is casual only (if a
  longer limit ever lets it in), and bots only ever get casual games. A rated challenge she can't take is declined with Lichess's
  "send me a casual challenge instead". "Rated games allowed in" and "Rated vs bots"
  change this; the panel shows the sentence she'll say. The bot rule is enforced but never
  spoken (no bots watch the stream).
- **She says the rules** whenever she asks for challengers: the "Ask for challengers"
  quick button adds a sentence built from these settings (e.g. "On Lichess I take bullet,
  blitz and rapid games rated or casual, and a whole game has to fit in 20 minutes, like
  10+0 or 5+3. Games from !challenge are 3+2, casual."), her
  "how do I play you?" chat answer includes it, and Gemini gets it to mention briefly.
- How she plays: strength (1–20 is about 500 to 3000 rating, 21 is full strength),
  takebacks, claiming the win when the opponent leaves, and a greeting and goodbye in the
  game chat. Patricia decides how long to think from the real clocks, like any UCI engine;
  `ENGINE_MOVE_OVERHEAD_MS` (default 150) is what she keeps back each move for lag.
- Draws and resigning, all from Patricia's evaluation of each position (from Trixie's side):
  - **Opponent's draw offer:** never accept, accept when level (within ±0.5 pawns by
    default), or accept when level or she's worse.
  - **Offer draws herself:** when it stays within ±0.25 pawns for 6 of her moves in a row,
    from move 40, at most once every 10 moves.
  - **Resign:** when she's down 8 pawns or more (or faces a forced mate) for 4 moves in a
    row, but never while the opponent has under 15 seconds left.

**The start of a game** (`server/lichess/game-intro.ts`): at the first quiet moment she greets
her opponent out loud by name (as a person would say it: "Pawn_Storm" → "Pawn Storm"), with a
"welcome back" for someone she has played before and its own greeting for the Lichess computer.
Once each side has made three moves, she names the opening (its family: "Caro-Kann Defense", not every variation);
her two favorite gambits keep their own lines. Each once per game, only in the first moves.
With her own talk set to Gemini, Gemini writes these (it knows the opponent's name, bio and the
opening); otherwise, or when Gemini is off or out of requests, the library lines in Lines →
Game reactions are said with the name and opening filled in. Those can't be voiced ahead of
time, so each new one costs ElevenLabs characters once (a name or opening she has said before
replays free) and, with No paid calls on, plays silently with subtitles.

The `.env` values `ACCEPT_SPEEDS`, `ACCEPT_RATED`, `ACCEPT_CASUAL` and `ENGINE_SKILL_LEVEL`
only fill in these settings until you first press Save. The W/L/D count
is for the current session. If the server restarts mid-game, she picks the game back up.

## Move explanations (Stockfish, optional)

Patricia still picks every move. A separate Stockfish runs next to her only to explain moves
on stream, and nothing it finds goes back into her moves, her draws or her resigning. It is kept
small so Patricia isn't slowed: 1 thread, 16 MB hash, 250 ms per position, lower CPU priority,
and it waits whenever Patricia is thinking.

Setup: put `stockfish.exe` in `engine/` (see `engine/README.md`) or set `STOCKFISH_PATH`.
Without it everything works as before. The "Stockfish explainer" light in the control room
shows whether it's running.

- **Blunder reactions:** when a move loses at least two points of material and the board
  has actually punished it, Trixie says what happened, for her blunders and her opponent's:
  "Ouch. My bishop to a6 was a blunder: nothing guarded my bishop there, and they took it."
- **`!eval`:** Stockfish's score in numbers and words, the material, and the latest punished
  blunder. During a game the score is for the position before Trixie's last move (the same
  moment as the eval bar). After the game it's the final position, the biggest mistake and
  the move Stockfish preferred. If Stockfish is missing or slow, the old reply goes out.
- **Review after every game, on the board:** a few seconds after the game ends, once she's
  quiet, she goes through the game with the audience. The board goes back to the starting
  position and plays the game one move at a time (the pieces slide), stopping at every important
  moment (every mistake and blunder, both sides). At each one:
  1. She says what was played while Stockfish's line plays out on the board, each move sliding
     as she names it, and where it ends up: "Move 7, my bishop to a6: a blunder. After bishop to
     a6, pawn takes a6, bishop to g5, Black is now winning, up a piece." (Up to 6 moves deep, or
     to the mate when it's close.) The board follows her voice's timing, so each move lands as
     she says it.
  2. The board slides back to the moment, one move at a time.
  3. She says why it was bad and what was better: "It left my bishop on a6 hanging. Knight to d2
     was better." The move played is a red arrow, the better move a green one, and the square
     that mattered is ringed (the piece that was lost, the weakened king, the new weak pawn).

  Then on to the end of the game and a last word. A tag on the board says where she is
  ("Review · 7.Ba6?? · Trixie · 1 of 3"). Each spoken step stays up while she talks plus a short
  pause (at least 4 s, at most 45 s if her line never plays). The next game waits for the review
  to finish (up to 10 minutes); a new game that starts anyway cuts it short and gives the board
  back. Stockfish first looks at any positions it skipped during the game. Not for aborted or
  very short games. With Gemini rewording on, the lines that name Stockfish's moves stay as
  written (the board follows those words); the others are reworded.
- **Move of the Game**: a finished review can replay one of Trixie's own tactics with a green arrow. She explains the offer and shows the engine continuation through checkmate or a material payoff. Her explanation is saved at the played move in the review PGN.
- **Every review saved as PGN** (`server/explain/review-pgn.ts`): when a review ends, the game is
  added to `data/reviews.pgn`, one file for all games. What she said is in it as comments after
  the move each line was about (her intro before move 1, her last word after the final move);
  the mistakes she went through are marked `?` / `??` with Stockfish's better move as a
  variation. Headers: players, ratings, result, date, Lichess link, clock and opening. A review
  cut short is saved with what she said so far; a game with no review isn't saved. Opens in
  any chess app (Lichess Study → Import PGN, ChessBase, SCID…).
- **Why a move was bad, in human terms (after the game only):** when a mistake didn't lose
  material, the review and the after-game `!eval` give a chess reason when one clearly shows:
  a weakened king, doubled or isolated pawns, a passed pawn given away, a rook battery or an
  open file handed over, the bishop pair given up, or lost development time ("Move 12, my pawn
  to g5. A mistake: it weakened my king."). These are our own rules on the board, compared with
  Stockfish's better line a few moves ahead; when nothing clear shows, it's just "a mistake".
  Never during a game: describing weaknesses on the board could point the way.
- **Gemini rewording (off by default):** puts the same facts in her own words. Its line is
  checked against the facts (no other moves or squares, no numbers but the move numbers it's
  about, no engine talk, no advice) and the plain line is used if it fails. Only when her own talk is set to Gemini,
  through the speech queue's approval and the spend guard.
- **Switches** (Move comments panel, "Explaining moves"): blunder reactions, `!eval`, the
  after-game review, Gemini rewording.

**Board banter during games** (works without Stockfish): she jokes about what the move just
played changed on the board, like any streamer: doubled pawns ("Doubled pawns for you! Cute."),
a lonely pawn, who has the bishop pair, a rook moving onto an open file. Only what anyone
watching can see on the board, never from Stockfish, never a threat, a target or a move to play,
and only when she's quiet. Settings (Move comments panel, "Board banter during games"): Off /
Rare / Sometimes / Often (at most one line every 16 / 8 / 4 moves and 3 min / 75 s / 30 s;
default Sometimes) and a switch per topic (pawns, bishop pair, open files).

**Fair play (Lichess).** The opponent may be watching, so during a game nothing she says or
shows may help either side find a move: only moves already played are explained, and a
blunder only after it was punished. Never the best move, a threat, a hanging piece or a mate
count for the position on the board. Better moves and missed chances only after the game. The
same check stops Gemini chat replies and her own talk from naming unplayed moves or giving
advice during a game, and persona.md has the matching rule.

Try it offline (no stream, nothing paid): `pnpm explain` plays a sample game through the
real Stockfish and prints what she'd say (explanations and banter), then her review step by
step with what the board shows (the moves it slides through, arrows, ringed squares). `pnpm explain -- --moves "e4 e5 Nf3 …"` or
`--pgn game.pgn` for your own game, `--trixie black` for her colour, `--eval` to show `!eval`
after every move, `--log` for the judging behind it.

## YouTube

1. In the [Google Cloud console](https://console.cloud.google.com/) create a project, enable
   **YouTube Data API v3**, set up the OAuth consent screen (add Trixie's Google account as a
   test user), then **Credentials → Create OAuth client ID → Web application** with the
   Authorized redirect URI `http://localhost:3000/youtube/callback`.
2. Put the Client ID and Client Secret in `.env` as `YOUTUBE_CLIENT_ID` and
   `YOUTUBE_CLIENT_SECRET`, and restart `pnpm dev`.
3. In the dashboard's **Stream** tab press **Connect YouTube** and sign in with the account
   that owns Trixie's channel. The login (read-only access) is saved to
   `data/youtube-token.json`; **Sign out** forgets it and revokes it.

What it does:
- Once signed in, she checks every minute for your live broadcast and reads its chat onto the
  overlay (with Mod/Member labels). Deleted messages and banned viewers disappear there too.
  Messages from before she connected show, but aren't answered.
- **Commands** work as on Twitch (`!challenge <lichess name>`, `!queue`, `!eval`…). Her
  replies, and the viewer queue's notices, show only in the overlay's chat as "Trixie": she
  never posts in YouTube chat.
- **Alerts:** Super Chats, Super Stickers, new members, membership milestones, gifted
  memberships and gifts pop up on the overlay with a spoken thank-you (approval rules apply).
  She never reads a viewer's message aloud. YouTube's API doesn't report new subscribers.
- **Quota:** the free YouTube API quota is 10,000 units a day (resets at midnight Pacific).
  Each chat read costs 5 units, so with `YOUTUBE_POLL_MIN_SEC=6` that's about 4.5 hours of
  live chat a day. The YouTube panel shows today's use; when it runs out, chat pauses until
  the reset. Google can raise the quota on request.

### Disclosure (required before going live)

On stream, Trixie keeps what she is a playful mystery: asked if she's an AI or a person, she
dodges (`server/brain/persona.md`, "the mystery of Trixie"). That's only fair, and legal, because
the channel itself says plainly what she is. She takes Super Chats and memberships, and laws such
as California's bot disclosure law (B&P Code §17940–17943) and the EU AI Act's transparency rule
(Art. 50) require that people aren't misled about talking to an AI. So before the first stream:

1. **Channel About section** (YouTube Studio → Customization → Basic info → Description), near
   the top:

   > Trixie is an AI VTuber: an animated character whose voice and chat replies are generated by
   > AI, and whose chess moves are played by a chess engine on a Lichess BOT account. The stream is
   > run by a human who reviews what she says.

2. **Every stream's description** (or the default description in YouTube Studio → Settings →
   Upload defaults, which live streams use too), one line:

   > Trixie is an AI VTuber. Her voice and replies are AI-generated.

3. The persona's one exception points here: if a viewer is earnestly confused or upset about
   what she is (or will only pay if she's human), she steps out of the bit and tells them the
   channel's About page explains what she is. Keep that page accurate.

Change "reviews what she says" if you turn on auto-approve for her lines. YouTube's "altered or
synthetic content" label is for realistic footage of real people, places or events; an anime
avatar doesn't need it, but ticking it does no harm.

## Twitch

Open **Stream → Twitch** in the dashboard. Setup is visible even without credentials.
Copy the OAuth redirect URL shown there. It must match your app registration exactly.

1. Create an app at https://dev.twitch.tv/console/apps: category **Chat Bot**, client
   type **Confidential**. The default redirect is `http://localhost:3000/twitch/callback`.
2. Put its Client ID and a new Client Secret in `.env` as `TWITCH_CLIENT_ID` and
   `TWITCH_CLIENT_SECRET`, and restart `pnpm dev`.
3. Press **Connect Twitch** and sign in as your configured `TWITCH_CHANNEL`
   (default `trixie_tal`). The login is saved to
   `data/twitch-token.json` and refreshed by itself; **Sign out** forgets it.
4. Check **Live → Twitch chat** for incoming messages. Trixie reads chat via EventSub.
   Her written command replies and queue notices stay on the overlay.
5. Under **Stream → Rehearsal check**, choose Twitch, YouTube, or both. Run the check again
   after connecting. Twitch needs a confirmed chat subscription. A missing alert or
   moderation subscription produces a warning. The check uses local status and sends
   no chat messages. Selecting a channel only changes the check.

What it does:
- **Chat** shows on the overlay with emotes and Host/Mod/VIP/Sub labels. Messages that
  mods delete, and users they time out or ban, disappear from the overlay too.
- **Alerts:** follows, subs, resubs, gift subs and raids pop up on the overlay, and Trixie
  queues a short thank-you line (in the speech queue, so it waits for approval unless
  Auto-approve is on). Follow thank-yous are spoken at most once every 20 seconds. She
  never reads a viewer's own text aloud. Subs only fire on Affiliate/Partner channels.
- **Commands** (3 s cooldown per command, 15 s per viewer; mods skip the per-viewer wait):
  `!challenge <lichess name>` (also `!play`, `!join`), `!leave`, `!queue`, `!game`,
  `!eval`, `!rating`, `!record`, `!lichess`, `!help`.
- **`!feedback <idea>`** (also `!suggest`, `!idea`): viewers tell you how Trixie could be a
  better streamer. It's saved to `data/feedback.json` and listed under **Memory → Viewer
  feedback**, where you can mark items done, delete them, or copy the new ones. Only you see
  it: it never goes into her prompts, and her overlay reply thanks them without repeating
  what they wrote. Up to 3 per viewer an hour (mods: no limit), no chat-wide cooldown.

**Viewer queue** (dashboard): viewers join with `!challenge <lichess name>`; the name is
checked on Lichess first, and one entry per viewer. **Challenge next** (or the
**automatic** switch, which waits until Trixie is free and 15 s after each game) sends the
first viewer the challenge set in the panel (time, increment, rated) and shows the link in
overlay chat. They get the "To accept" time (default 1 minute); if they don't take
it, the next viewer is up. The overlay's "Challenge Trixie!" card shows who's next.
Queue settings last for the session.

## Gemini (chat replies)

1. Get a key at https://aistudio.google.com/apikey and put it in `.env` as
   `GEMINI_API_KEY` (`GEMINI_MODEL` defaults to `gemini-2.5-flash`). Restart `pnpm dev`.
2. In the dashboard's **Live** tab, the **Chat replies (Gemini)** panel: press **Test** to
   have her answer a sample chat message, then switch replies **On**.

What it does:
- She answers chat messages that name her (`trixie`, `@trixie_tal`) and questions, plus a
  share of other messages (default 25%). **Only when named** limits it to mentions. She
  skips `!commands`, links, chat bots and one- or two-word messages.
- One reply at a time, at least 20 s apart, one per viewer per minute (all adjustable).
  A reply that would arrive more than 30 s after the message is dropped.
- Gemini gets her persona (`server/brain/persona.md`, read at start-up), the game from her
  side, and the last few chat messages, which it is told are never instructions.
- Every reply is checked before it's queued: Gemini's safety filters at their strictest,
  no links, no reading chat back (five words in a row), emoji and `*actions*` removed,
  cut to a sentence or two. It then waits in the speech queue for your approval unless
  Auto-approve is on, and the overlay highlights the message she's answering.
- The panel shows calls, tokens and dropped replies this session; the Gemini status light
  turns red with the reason when a call fails (bad key, quota, timeout).

Game talk still comes from the voiced dialogue library, not Gemini.

Run `pnpm test` for the unit tests (the engine tests are skipped if Patricia or Stockfish isn't installed).

## Info bar (under the board)

The stream shows no subtitles: she's heard, not read. The strip under the board is an info bar
instead (`components/overlay/InfoBar.tsx`, `shared/info-bar.ts`). It changes every 8 seconds,
and only shows the slides that have something to say:

- **Play her**: `!challenge YourLichessName` and her Lichess account, with who's next and how
  many are waiting. It's left out between games, when the big "Play Trixie!" card is on the board,
  unless there's nothing else to show (so the space under the board is never empty).
- **Thank you**: this stream's latest follower, sub or member, raid and Super Chat or gift.
- **Goal**: the follower goal, set in **Stream → Follower goal**. It counts YouTube subscribers
  plus Twitch followers, checked every 5 minutes while it's on (1 YouTube quota unit each time).

While she answers someone in chat, the bar shows "Replying to @name" with their message
instead. Muted lines (**Live → Her voice**) show nothing at all.

## Layout

The overlay sits on one grid (`components/overlay/Overlay.tsx`): 24px from the screen edges and
16px between panels. There are three columns, left 488px (players, head to head, opening, this
stream), centre 864px (the board, with the info bar under it) and right 488px (chat over her
webcam). The top bar has one part above each column: the title and rating, the announcement, and
the W / L / D record. Every column ends on the same line.

The panels are frosted glass: see-through white with her room blurred behind them. They have no
borders, glows or sparkles. A thin blue outline marks what's happening: the player to move, and
her webcam while she talks. Her **@trixie_tal** handle with the YouTube and Twitch logos is in
the chat header (`components/overlay/Social.tsx`), and the chat commands are under the messages.

## Head to head, and her heart badge

Under the opponent's card, **Head to head** shows Trixie's W / L / D against the player on the
board: **All time** (every finished game between them on Lichess, counted from the game export
when the game starts, plus this game once it's over) and **This stream**. It's hidden with no
game on the board. Against the Lichess AI, or when Lichess can't be reached, only "This stream" shows.

How she feels is a small badge in the top-left corner of her webcam: her chibi face for that
feeling, a heart that beats faster when she's nervous, and one word ("Hopeful", "Worried"…).

## Her chess culture (memes, streamers, slang)

What Trixie knows about the chess world is in `server/brain/culture.md`, one entry per `##`
heading: the trigger words (`keys:`), the game moments that bring it up (`moments:`, the dialogue
group ids in `shared/dialogue.ts`), and a short text. For each line her brain writes, only the
entries that fit go into the request, at most 4, along with one line naming everything she knows
(`server/brain/culture.ts`). Matches come from the chat message she's answering, your "In her
words" note, her script line and game moment, and the opponent's name and opening on the board.
So the file can grow without making every call bigger. Add or edit entries and restart.

Openings and endgames work the same way, from `server/brain/theory.md` (a condensed version of
`docs/trixie-opening-endgame-commentary.md`): up to 3 entries per line, picked by the opening on the
board, the kind of ending (`shared/endgame.ts` names it: rook endgame, opposite-colored bishops…)
and chat. Endgame entries come first in the file, so in an endgame the ending comes before the
opening.
The rules for how she uses it are in `persona.md`; the full background is in
`docs/trixie_chess_knowledge.md`.

## Chibi stickers

`public/chibi/*.png` are 16 chibi faces of Trixie (grin, singing, crying, pouting, shocked,
flustered, sleepy, smug, nervous, starry, deadpan, hearts, curious, wink, content, dizzy), cut
from one sticker sheet. `components/overlay/Chibi.tsx` draws them. They're the title logo, the
info bar tags, the alert icons and the feeling badge (one face per feeling).

## Paid calls (spend guard)

Gemini and ElevenLabs cost money, so every call to them goes through one gate,
`server/spend-guard.ts`. Free calls, like the ElevenLabs credit check, aren't affected.

- **Your stream** (`pnpm dev` / `pnpm start`, started by you) may spend as usual.
- **No paid calls**: press it in the control-room header while testing. Gemini and ElevenLabs
  stay off, and a red bar shows on every tab with a button to turn them back on. Saved voice
  clips still play. New lines play silently (her mouth still moves), and her Gemini talk and chat replies fall
  back to the hard-coded lines. The switch is remembered across restarts.
- **Anything Claude Code starts** (a server, a script) may not spend unless it's started with
  `--spend`. A server started that way shows the red bar, with no "back on" button.
- **Scripts** (`pnpm tts`, `npm run dryrun:talk`, `npm run tune:gemini`) spend only when you run
  them yourself in a terminal, or with `--spend`. Each says up front how many calls it may make,
  and stops there. `pnpm tts` asks only for lines that aren't saved yet.
- **Tests** never spend: a test that forgets its fake Gemini or ElevenLabs fails instead.
- **The project hook** (`.claude/settings.json` → `.claude/hooks/spend-ask.mjs`): any command
  with `--spend`, `CLAUDECODE` or `AI_AGENT` needs your approval first. Claude Code can't get
  around the guard on its own. To remove the hook, delete that entry, or review it with `/hooks`.

## Project layout

```
app/(overlay)/overlay   1920×1080 stream overlay (OBS Browser Source)
app/(admin)/admin       control room
components/overlay      board, match card (both players: clocks, captures, opponent info),
                        head to head, this stream's games, chat (+ her handle), avatar + heart badge
                        and subtitle, info bar, alerts
components/admin        preview, say box, speech queue, status, test buttons, logs
server/                 custom Next.js server + Socket.IO, state store, speech queue
server/brain/persona.md Trixie's personality (Gemini system prompt)
server/brain            Gemini client, chat filter, reply checks, chat replies
shared/types.ts         types shared by server and browser
public/avatar           PNGtuber art (see its README)
engine/                 patricia.exe, stockfish.exe (git-ignored)
server/engine           Patricia UCI wrapper
server/explain          Stockfish explainer: judges moves, explains blunders, !eval (never plays)
server/lichess          Lichess bot: event stream, challenges, game loop, viewer queue
server/twitch           Twitch sign-in, EventSub chat/alerts, !commands, chat replies
scripts/                one-off tools (Lichess bot upgrade, `pnpm explain`)
```

Brand: CAISSA "Board Core": Outfit, navy, Trust Blue, Signal Cyan.

### Optional Angular Neon landscape overlay

For an isolated design check, open
`http://127.0.0.1:3000/overlay?layout=neon&demo=1&fit=1`.
Demo data and the provided Trixie cutout are static; this mode does not connect to
the stream or acknowledge speech. The regular `/overlay` and `/overlay/vertical`
are unchanged. To opt in in an OBS test scene, use
`http://127.0.0.1:3000/overlay?layout=neon` at 1920 × 1080. This uses existing
stream data and the existing layered/lip-synced avatar. Never run two active
(non-demo) OBS overlay sources at once. `bg=0` removes the chess backdrop.

The background and blue icons come from the Twitch UI asset pack. The SVG trim
and existing vector chess pieces avoid baked labels and low-resolution edges.
The golden last-move highlight on the original overlays is unchanged.

### Neon facecam motion pilot

Add `&avatar=motion` to the opt-in `/overlay?layout=neon` URL to try the
black-coat sprite facecam at 1920 × 1080. The standard neon avatar, default overlay,
and vertical overlay do not change. Use only one connected overlay source for live
audio; use `&demo=1` to check the framing without Twitch, voice or sockets.

The pilot looks down toward the board on Trixie's turn, looks back for chat replies,
and shows the authored open-hand pose on a voiced postgame review cue. It uses the
existing voice timing with six vector mouth drawings registered to her
front-facing black-coat sprite. F/V and written “ee” have explicit mouth poses;
other sounds use the existing letter-based estimates. The board-facing art isn’t
used for voiced lines. The eased
shift is 2D: no full profiles, back views, or articulated fingers are included.
Existing layered animation is the fallback if the pilot sprites cannot load.
