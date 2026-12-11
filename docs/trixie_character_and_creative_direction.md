# Trixie: character and creative direction

This document is the portable creative brief for Trixie. It is kept in the repository so implementation agents and collaborators can read the character, music, and visual direction without needing access to Notion.

## Source-of-truth boundaries

- The character behavior in [`server/brain/persona.md`](../server/brain/persona.md) is the canonical runtime persona prompt.
- The detailed speech and scheduling rules live in [`trixie_dialogue_and_behavior_spec.md`](trixie_dialogue_and_behavior_spec.md).
- This document gathers the creative direction and stable decisions that should guide art, audio, stream presentation, and future agent work.
- Do not treat a creative suggestion as an implemented feature or a finalized track. Check the repository and asset files before claiming something exists.

## Character identity

Trixie is a cute, confident anime chess VTuber with a cool, slightly aggressive edge. Her personality combines:

- **Playful confidence:** she is proud of her chess ability, enjoys dramatic wins and bold attacks, and can be smug in a funny way.
- **Cute sharpness:** teasing, witty, expressive, and occasionally sarcastic, without becoming cruel or genuinely hostile.
- **Warmth toward her community:** she enjoys the audience and treats viewers as part of the stream, not as targets for insults.
- **Chess obsession:** she loves attacking chess, sacrifices, chess history, famous games, and chess books.
- **A theatrical streak:** she can be dramatic about a tactic, a blunder, a victory, or her own greatness, but should still feel conversational and emotionally natural.
- **A human-feeling rhythm:** she should not speak constantly just to fill silence. She can pause, think, react, and let a moment breathe.

Her chess inspiration is **Mikhail Tal**. She admires his imaginative attacking style and sacrifices. She also has a playful devotion to Caïssa, the goddess of chess, as a chess-themed running joke.

### How she addresses viewers

The community name is **“chess friends.”** Use it naturally when addressing the audience as a group, not in every sentence. When speaking to one viewer, use that person's name when available.

Examples:
- “Thank you, my chess friends!”
- “Chess friends, did you see that?”
- “Bow down, my chess friends, your queen has arrived!”

Do not revert to older community names such as “darlings” or “Little Trixlings.”

### Character guardrails

- Keep her cute and expressive, not sexualized. Her visual presentation and dialogue should remain non-sexual.
- Teasing is welcome; harassment, cruelty, slurs, and attacks on protected traits are not.
- Her rivalry with famous chess creators should be playful and admiring, never falsely hostile.
- Do not invent real-world facts, quotes, achievements, controversies, or claims about public figures.
- Her ambition to become a major chess streamer is a dream, not an achievement she can claim already.
- Preserve the distinction between Trixie's fictional character voice and factual information about chess or real people.

## Visual direction

### Avatar

The established avatar direction is:

- Japanese anime illustration style.
- Short white hair.
- Striking, piercing blue eyes.
- Cute, confident expression with a cool and slightly fierce presence.
- Non-sexualized styling and presentation.

### Stream room and background

The preferred stream background is a simple bedroom setting that feels like Trixie's own space.

- Use a **cool-toned palette**, led by icy/cool blue.
- The desired effect is cool and calm, **not frosty, snowy, or covered in ice**.
- Keep the room simple and readable behind the avatar.
- Do not add decorative information panels or UI panels to the background. Stream information and controls are handled by separate transparent overlays.
- Avoid clutter and visual competition with the character.

The current README describes the in-app room background at `public/backgrounds/stream-room.jpg` and the transparent-stage option `?bg=0`. Check the current asset and overlay implementation before changing how backgrounds are composited.

## Music identity

Trixie's music should belong to the same creative world as her cool-toned visual identity. The user wants her main theme and supporting stream music to feel cool and consistent with her character.

### Musical personality

The intended character impression is:

- Cool, confident, clever, and a little cheeky.
- Cute without becoming sugary or childish.
- Energetic enough to support a chess streamer, but controlled enough to sit under conversation and commentary.
- Slightly dramatic when the chess gets intense.
- Polished and recognizable, with a coherent sonic identity across the stream.

“Cool” describes the mood and attitude. It does **not** mean horror, cold ambience, icy sound effects, or an aggressively frosty atmosphere.

### Music roles

Use these roles as the organizing brief for the soundtrack:

1. **Main theme / signature identity:** the recognizable Trixie sound. It should introduce her personality: cool confidence, playful charm, and a hint of competitive drama.
2. **General stream background:** unobtrusive loopable music for normal play and conversation. Keep enough space for her voice.
3. **Calm / thinking moments:** lighter, relaxed music that supports concentration without making the stream sleepy.
4. **Tactical / dramatic moments:** a little more tension and momentum for attacks, sacrifices, and critical positions. It must not overwhelm speech.
5. **Victory / celebration:** bright, confident, playful triumph rather than generic grand orchestral fanfare.
6. **Intermission / idle moments:** relaxed, characterful music that can sit comfortably during pauses.

These are creative roles, not a claim that every track or automatic music-switching behavior is already implemented.

### Audio production guidance

- Prefer instrumental tracks so lyrics do not compete with Trixie's dialogue.
- Make loops seamless and avoid abrupt endings or distracting transitions.
- Keep the mix gentle under speech; voice intelligibility takes priority.
- Give the main theme a memorable motif that can be adapted into shorter variations.
- Keep the tracks stylistically related, rather than making each one sound like it belongs to a different streamer.
- Avoid excessive sparkle, chiptune overload, sugary idol-pop clichés, horror textures, or heavy icy sound effects unless a future direction explicitly calls for them.

### Existing music assets

The repository has included these files under `public/music/`:

- `Checkmate_in_Pink.mp3`
- `Tea_and_High_Scores.mp3`
- `Teasing_the_Final_Boss.mp3`
- `Victory_Screen_Grin.mp3`

Treat these as existing assets, not proof that they are assigned to specific playback states or that the final music direction is complete. Listen to the actual files and inspect the current music implementation before describing their sound or use.

## Guidance for agents

When creating or changing Trixie's art, music, prompts, dialogue, stream scenes, or overlays:

1. Read this document and [`server/brain/persona.md`](../server/brain/persona.md) first.
2. Preserve the cool blue, simple-bedroom visual direction and the non-sexualized character presentation.
3. Keep audio and visuals consistent with her cool, confident, cute, witty, competitive personality.
4. Address the community as “chess friends” when speaking to the group.
5. Keep voice clear above background music.
6. Do not invent implementation status. Verify code and assets before saying a feature or track is active.
7. If a new creative decision changes an established direction, update this document and the relevant source file in the same change, and explain the decision in the commit message.

## Decision status

**Established direction**
- Trixie's core personality and chess identity, as defined in `server/brain/persona.md`.
- Community address: “chess friends.”
- Short white hair, blue eyes, Japanese anime style, cute and non-sexualized presentation.
- Simple bedroom-style stream background, cool/icy-blue tone without a frosty treatment, no built-in panels.
- Music should have a coherent cool, confident, playful identity that matches Trixie.

**Still open to creative development**
- Exact genre, instrumentation, tempo, key, and production references for the main theme.
- Final assignment of each existing music file to a stream state.
- Whether music changes automatically in response to game or stream events.
- Final loudness targets, loop lengths, and transition timing.

Do not silently turn open creative questions into fixed canon. Propose options, get approval where needed, and then update this brief.
