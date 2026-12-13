# Trixie — AI Anime Chess Streamer

A web app that runs an anime VTuber ("Trixie") who plays chess live on Lichess and talks with YouTube Live chat (Twitch on hold).

## Decisions

| Area | Choice |
|---|---|
| Stack | Next.js (React, TypeScript) + Node custom server with WebSockets, single repo |
| Runs on | Your Windows PC, same machine as OBS |
| Chess moves | [Patricia](https://github.com/Adam-Kulju/Patricia) UCI engine (local binary), strength adjustable |
| Chess platform | Lichess **Bot account** via Bot API |
| Brain | Google Gemini (commentary, chat replies, mood); never picks moves |
| Voice | ElevenLabs streaming TTS |
| Avatar | PNGtuber: one image per emotion, mouth open/closed synced to audio volume |
| Language | English |
| Persona | Teenage vibe, mocks opponents' moves, self-centered (loves saying her own name), catchphrase "All Hail Trixie, the best bot in this planet!", calls her fans "chess friends". Trash talk gets heavier when winning; she turns into a cute little kid when losing. Full spec in `server/brain/persona.md` |
| Platform | **YouTube Live** (Twitch on hold). Read-only Google sign-in; her written replies show only on the overlay, never in YouTube chat (quota) |
| Time controls | Blitz and rapid (`ACCEPT_SPEEDS`) |
| Branding | CAISSA "Board Core": Outfit font, navy panels, Trust Blue `#1662F0`, Signal Cyan `#12B8E8` as the only signal accent |
| Opponents | Viewers challenge her, auto-challenge online bots, admin picks manually |
| Chat | Voice replies to chatters, `!commands`, voice alerts for Super Chats, memberships and gifts |

## Screens

### `/overlay`: exactly 1920×1080, transparent, OBS Browser Source
```
┌──────────────────────────────────────────────────────────────┐
│ [Title / game status bar]                          [W-L-D]   │
│ ┌───────────────┐  ┌──────────────────────┐  ┌────────────┐  │
│ │  Opponent +   │  │                      │  │            │  │
│ │  clock        │E │                      │  │  Twitch    │  │
│ │               │v │     CHESSBOARD       │  │  chat      │  │
│ │  Move list    │a │     (~860px)         │  │  feed      │  │
│ │               │l │                      │  │            │  │
│ │  Trixie +     │  │                      │  │            │  │
│ │  clock        │  └──────────────────────┘  ├────────────┤  │
│ └───────────────┘   [ subtitle / speech bubble]│  TRIXIE    │  │
│ [alerts pop here]                              │  portrait  │  │
│                                                └────────────┘  │
└──────────────────────────────────────────────────────────────┘
```
- Board: chessground (Lichess's own board UI). Shows last-move highlight, check, and move animation.
- Eval bar from Patricia's latest search score.
- Portrait: idle blink, emotions (happy, thinking, smug, shocked, sad, angry), and a talking mouth driven by audio volume.
- Subtitles stay in sync with the voice. A chat message Trixie is answering gets highlighted.
- Alert toasts for follows, subs and raids, plus "Challenge accepted: <user>".

### `/admin`: control room, never captured
- Overlay preview: the real `/overlay` in a scaled iframe, so you see exactly what OBS sees.
- Status lights: Lichess stream, YouTube chat, Gemini, ElevenLabs, Patricia (Twitch once set up).
- Speech queue: pending lines with approve, edit, skip and mute-all. Has an auto-approve toggle.
- "Say this" box, a mood override, and a persona/system prompt editor.
- Game panel: challenge queue (viewers), auto-seek on/off plus time controls, engine strength, accept/decline, resign, offer draw, abort.
- Chat moderation: ignore a user, blocklist words, cooldowns.
- Logs, plus ElevenLabs characters used and Gemini tokens used for the session.

## Architecture

```
Lichess Bot API ──(NDJSON streams)──┐
Twitch EventSub WS (chat, follows,  │
  subs, raids) ─────────────────────┤
                                    ▼
                         ┌────────────────────┐      Patricia (UCI child process)
                         │  Node event bus    │◄────► position → bestmove + eval
                         │  (server/)         │
                         │  • GameManager     │      Gemini
                         │  • ChatManager     │◄────► "what does Trixie say/feel?"
                         │  • Brain/Director  │
                         │  • SpeechQueue     │◄────► ElevenLabs → audio (mp3)
                         └────────┬───────────┘
                    Socket.IO     │
              ┌───────────────────┴──────────────┐
              ▼                                  ▼
         /overlay (OBS)                     /admin (you)
```

### Key flows
1. **Game:** Lichess `stream/event` → challenge arrives → filters (variant, time control, queue) → accept → `stream/game/{id}` → on Trixie's turn, send the position to Patricia → `POST move`. Every move is broadcast to the overlay.
2. **Commentary:** game events (opening, blunder from eval swing, capture, check, mate threat, win/loss) and chat messages feed a priority queue. The Director rate-limits, so Trixie isn't talking nonstop. Gemini returns JSON `{text, emotion}`, which goes to the SpeechQueue → ElevenLabs → overlay plays the audio and animates the mouth.
3. **Chat:** `!challenge` (adds a viewer's Lichess name to the queue), `!eval`, `!rating`, `!record`, `!queue`, `!help`. Normal messages go to a reply-worthiness filter, then Gemini.
4. **Alerts:** EventSub follow/sub/raid → overlay toast plus a short voiced thank-you.

### Repo layout (planned)
```
anime-streamer/
  app/overlay/        app/admin/        app/api/
  components/overlay/ components/admin/
  server/
    index.ts          # custom Next server + Socket.IO
    lichess/          # bot API client, game manager, challenge queue
    engine/           # Patricia UCI wrapper
    twitch/           # EventSub + chat send
    brain/            # Gemini prompts, director, persona
    tts/              # ElevenLabs client, speech queue
  public/avatar/      # trixie_<emotion>_<open|closed>.png
  engine/             # patricia.exe (gitignored)
  .env.example
```

## Build milestones
1. ✅ **Skeleton:** Next + custom server + Socket.IO, `/overlay` (1920×1080) and `/admin`, `.env` config, speech queue with approvals, layout test buttons, Lichess bot upgrade script.
2. ✅ **Chess:** Patricia UCI wrapper, Lichess bot client, accept challenges, play a full game, board + clocks on the overlay.
3. ✅ **Twitch:** chat feed on the overlay, `!commands`, EventSub alerts, viewer challenge queue. (On hold.)
3b. ✅ **YouTube:** Google sign-in, live chat on the overlay, `!commands`, Super Chat / membership / gift alerts, quota meter.
4. ✅ **Voice + avatar:** ElevenLabs speech queue, cached voice library, PNGtuber with audio-synced lip-sync and emotions.
5. ✅ **Brain:** Gemini/OpenAI persona, rate-limited director, commentary, chat replies, memory/diary, and optional Stockfish move explanations + after-game review.
6. ✅ **Admin polish:** approvals, moderation, logs, cost/spend meters, and one-click rehearsal check (auto-seek remains an optional follow-up).
7. ✅ **Stream test (baseline):** OBS setup guide, Windows soak/reconnect rehearsal, and PGN review output verified (vertical Move of the Game pilots remain open).

## Risks and notes
- Bot upgrade: run `pnpm lichess:upgrade` (shows the game count, asks for confirmation, permanent).
- A Lichess bot account has to be a **fresh account with no games played**, upgraded through the API. Bots can't use the lobby seek. "Auto-seek" means challenging online bots through the API.
- Patricia must be compiled for Windows (`patricia.exe`). A strength limit through UCI options or a node/time cap is needed to keep games fun.
- Twitch follow events need a moderator-scoped token. Chat replies are sent as the bot or broadcaster account.
- ElevenLabs cost scales with characters. Short lines, rate limits and a session budget cap are needed.
- Gemini output gets moderated before TTS. Trixie must never read raw chat text verbatim without filtering.
- OBS Browser Source: enable "Control audio via OBS" so Trixie's voice lands in its own audio track.
