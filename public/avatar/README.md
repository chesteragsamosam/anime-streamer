# Trixie avatar art

The overlay builds Trixie from layers that stack exactly on top of each other:

| File | What it is |
|------|------------|
| `trixie_<emotion>_base.png` | Her picture with the mouth closed and eyes open |
| `trixie_<emotion>_mouth_small.png` | Mouth slightly open ("eh"), only the mouth area |
| `trixie_<emotion>_mouth_wide.png` | Mouth wide open ("ah") |
| `trixie_<emotion>_mouth_round.png` | Round mouth ("oo") |
| `trixie_<emotion>_eyes_closed.png` | Closed eyes, for blinking |
| `manifest.json` | Which of the above exist; the overlay reads it |

Emotions: `neutral`, `happy`, `smug` (winning, trash talk), `thinking`, `shocked` (blunders, sacs),
`sad` (lost), `angry`, `scared` (losing badly, low on time). Only `neutral` is required; an emotion without its own `base` uses the neutral
set. Without any art the overlay shows `webcam.jpg`, then `placeholder.svg`.

## Making the layers

Don't draw these by hand. Generate green-screen pictures and let the script cut them:

1. Make a master picture (half body, facing the viewer, plain `#00FF00` background, 2:3 portrait).
2. With the image tool's edit feature, make five versions of it per emotion, changing only the face:
   `<emotion>_closed`, `<emotion>_small`, `<emotion>_wide`, `<emotion>_round`, `<emotion>_blink`.
   Keep everything else identical (pose, framing, size), or the layers won't line up.
3. Put them in one folder (PNG or JPEG, any 2:3 size) and run:

   ```
   powershell -ExecutionPolicy Bypass -File scripts/avatar/cutout.ps1 -Source C:\path\to\pictures
   ```

   It removes the green, finds the mouth and eyes by comparing each picture with `<emotion>_closed`,
   writes the layers here, and updates `manifest.json`. Add `-Emotions happy,sad` to do only some.

## Movement (done in code)

- Lip sync: each letter of the line picks a mouth (`shared/lipsync.ts`). Timing comes from ElevenLabs'
  character timestamps once the voice is built, and is estimated from the text until then.
- Blinking every few seconds, slow breathing, and a little reaction when her emotion changes.

## Which face she shows

Her face follows the game by itself (`server/mood.ts`), using the same reading as the
"How Trixie feels" card (`shared/feelings.ts`), so the two always agree:

| Game | Face |
| --- | --- |
| No game | neutral |
| A new game starts, she won, or a big swing her way | happy |
| Winning by a lot | smug |
| Slightly ahead, or a draw | neutral |
| Close game, falling a bit behind, or the game was called off | thinking |
| A big swing against her | shocked |
| Losing badly, or under 15 s on her clock | scared |
| She lost | sad |

While she says a line, that line's emotion shows instead. Her face changes at most once every
2.5 seconds, so it doesn't flicker in fast games. On the admin page, picking a mood holds that face
until you pick "Follow the game" again. `angry` is only used when you or a line picks it.

## Room

`room.jpg` is the room behind her (gaming chair, posters, fairy lights). It's framed so the chair's
headrest sits behind her head; to reframe it, change `backgroundSize` / `backgroundPosition` on the
room layer in `components/overlay/Avatar.tsx`. A soft glow in her mood's colour sits between the room and her.

## Webcam still

`webcam.jpg` is a 16:9 picture of Trixie at her desk, shown like a camera feed when there is no cut-out art.
To reframe it, change `objectPosition` / `transformOrigin` on the camera `<img>` in `components/overlay/Avatar.tsx`.
