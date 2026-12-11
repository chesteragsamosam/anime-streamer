# Agent instructions

These instructions apply to every AI agent, coding agent, and automation working in this repository.

## Memory and project context

**Notion is Chester's long-term memory bank across agents and projects.** Before doing work that depends on previous decisions, preferences, project status, or historical context:

1. Search the relevant Notion memories and project pages first, if the Notion connection is available.
2. Read the relevant repository documentation and verify implementation details in code before making changes.
3. When a durable decision, preference, requirement, or important status change is made, update the existing relevant Notion page or memory. Search first; avoid duplicate pages.
4. Keep project-specific context in the Trixie project pages. Keep durable cross-project working preferences in Notion Memories.

Primary Notion references:
- Agent Operating Guide: https://app.notion.com/p/433866047f4781bc98c5e3b919c81bab
- Trixie VTuber Overview: https://app.notion.com/p/433866047f478118ad19eb23582205fe
- Memories database: https://app.notion.com/p/433866047f4781619e90d42ceb1729bb

### If Notion is unavailable

Some agents may not have a Notion connector or workspace permission. In that case:

- Use this repository's documentation as the portable project context.
- Start with [README.md](README.md), [the Trixie character and creative direction brief](docs/trixie_character_and_creative_direction.md), [the runtime persona](server/brain/persona.md), and the task-specific docs.
- Do not claim that Notion was read or updated.
- If the work creates an important durable decision or change, clearly report that its Notion sync is pending so an agent with Notion access can record it.

## Source-of-truth boundaries

- **GitHub is the source of truth for code, configuration, assets, tests, and executable implementation.**
- **Notion is the long-term memory and documentation layer** for decisions, project context, preferences, plans, and history.
- Repository documentation is the portable fallback for agents without Notion access.
- Verify current code and assets before describing a feature as implemented. Clearly label proposals and assumptions.
- When a durable decision changes, update the relevant repository documentation and Notion project page so they do not drift.

## Safety and privacy

- Never put API keys, passwords, OAuth tokens, private credentials, or other secrets in Notion, Markdown documentation, commits, or agent memory.
- Do not save temporary chat transcripts or transient debugging output as durable memory.
- Keep private project context private. Do not publish or move it into shared/team spaces without Chester's explicit approval.
- Preserve unrelated content when editing documentation. Search for an existing page or file before creating a duplicate.

## Trixie creative canon

Read [docs/trixie_character_and_creative_direction.md](docs/trixie_character_and_creative_direction.md) and [server/brain/persona.md](server/brain/persona.md) before changing Trixie's dialogue, music, visuals, or stream presentation. Keep established decisions distinct from open creative questions.
