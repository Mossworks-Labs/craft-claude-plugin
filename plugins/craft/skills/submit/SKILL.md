---
name: submit
description: Submit a finished idea + script into CRAFT Studio and optionally kick off production (TTS audio, or the full pipeline). Use when the user says to send/push/submit a script to CRAFT, create the episode, start audio, or run the pipeline.
---

# CRAFT Submit — push work into the production pipeline

Submission uses the CRAFT MCP connector. One tool call replicates what the
Studio UI's "Inspire" flow did: create the idea, create the script, link them,
and create the episode on the kanban.

## Pre-flight (do not skip)

1. Confirm with the user: target **channel**, content **type** (`short`/`long`),
   and that the draft is final enough to submit. Show the word count and the
   runtime estimate (words ÷ 150 per minute).
2. If the script hasn't been through the `draft` skill's format rules, fix the
   formatting first (speaker prefixes, [stage directions], `---` sections).

## Submit

Call `submit_to_studio` with `channelId`, `title`, `type`, `scriptContent`, and
optionally `hook`, `angle`, `tags`, `sourceUrl`, `targetDuration`, `locale`.

It returns `{ ideaId, scriptId, episodeId, wordCount }`. **Immediately restate
these IDs in the conversation** — they are the tracking handles for the rest of
the session (see the `track` skill). The episode appears on the user's kanban
with the research stage pre-completed (the script exists, so research is done).

On partial failure the tool reports exactly which step failed and which IDs were
already created. Never blind-retry the whole call — that creates duplicate ideas
and scripts. Retry only the failed step, or use `update_script` for content fixes.

## Optional: start production

Ask the user before starting anything that costs money — and be specific about
what a single call sets in motion (see the warning below). Then
`start_production`:

| `mode` | What runs | Notes |
|---|---|---|
| `audio` | TTS narration (+ background music if the deployment has MusicGen) | Auto-promotes the script from `draft` to `review` first — TTS requires review/final status. **Then auto-continues into storyboard + assets.** |
| `pipeline` | Full 8-stage pipeline: research → script → storyboard → assets → compositing → export → review → publish | Halts for human review at the `review` stage. Typical ≈ $16, worst case ≈ $29 — see `estimate`. |
| `stage` | One named stage only (pass `stage`) | For reruns/fix-ups. |

Voice services for `audio`: `edge` (free, default), `openai`, `elevenlabs`
(both metered — see `estimate`), `openedai`, `qwen` (self-hosted, no per-use fee).

> **`audio` is not just audio.** When the TTS job completes, the platform
> automatically runs storyboard and assets, then parks compositing at
> `needs_human` for the user's edit. That continuation spends AI budget. Get
> consent for the whole chain, not just the narration — quote the `audio`-mode
> figure from `estimate_cost`, which includes it.

## What happens after submission

- **Fact-check and humanize do NOT run automatically on plugin submissions.**
  They run in Studio's YOLO flow or on demand from the Studio script editor.
  `episode_status` will show them as `pending` forever until someone runs them;
  say so plainly rather than reporting the episode as blocked. If the user
  wants the script checked, point them at Studio's fact-check button before
  starting production.
- The `script` pipeline stage is marked complete at submission, so a later
  full-pipeline run won't hand the draft to the writer agent to rewrite. If
  `submit_to_studio` returns `scriptStageWarning`, that safeguard failed —
  warn the user before running mode `pipeline`.
- Human halts: in the `audio` chain the run stops **before** compositing
  (`needs_human`). In mode `pipeline`, compositing runs as an AI stage and the
  guaranteed halt is the `review` stage before publish.

## Etiquette

- One submission per approved idea. Revisions go through `update_script`
  (it merges partial updates; pass just `content`, or `status` to promote).
- Long scripts are fine — do not trim content to fit a target. Note the polish
  caveat from the `draft` skill for scripts beyond ~150k words.
- If a tool call fails with 401/403, the connector needs re-authentication or
  the user lacks access to that channel — say which, don't guess.
