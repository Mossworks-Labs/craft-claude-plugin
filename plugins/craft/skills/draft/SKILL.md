---
name: draft
description: Write or revise a CRAFT episode script in the exact markdown format CRAFT's TTS and pipeline expect. Use when the user wants a video script written, expanded, restructured, or adapted from a chosen idea — including scripts of any length; there is no length cap.
---

# CRAFT Draft — script writing in CRAFT's format

CRAFT parses script markdown for TTS narration, captions, and the production
pipeline. Follow the format exactly so downstream stages parse cleanly.

## Script format

```markdown
# Episode Title

**Hook:** one-sentence viewer promise

**Angle:** the distinctive take

**Source:** https://... (only if the idea had a source)

---

## Section heading

[stage direction: b-roll of X, on-screen text "Y"]

**Narrator:** Spoken narration text. Keep individual sentences comfortably
under 200 characters so caption chunking stays clean.

**Guest:** Dialogue lines take a bold speaker prefix like this.

---

## Next section
...
```

Format rules (these come from CRAFT's parser, not style preference):

- `[square brackets]` = stage directions. They are stripped before TTS and
  excluded from the editor's spoken-word counter. Put all visual/editing
  instructions there.
- `**Name:**` at line start = speaker prefix. Also excluded from the spoken
  count. (The raw `word_count` stored on the script row counts every token,
  directions included, so expect it to read higher than the spoken count.)
- `---` on its own line = section divider. Sections become TTS/caption units.
- Sentences longer than ~200 characters get auto-split for caption alignment;
  write shorter sentences so the splits land where you want them.
- Markdown headers are structural, not spoken.

## Length

- **There is no hard length limit.** Write to the content's natural length.
  Transport accepts scripts up to ~10 MB (over a million words).
- Targets shown in the Studio UI are guidance only: the editor's progress meter
  aims at 150 spoken words for `short` and 1,500 for `long` (its AI write
  prompts ask for 1200–2000). Exceeding them is fine when the material
  justifies it — say so explicitly to the user when you do.
- Pacing math CRAFT uses everywhere: **150 spoken words ≈ 1 minute** of runtime.
  Quote the estimated runtime (`spoken words ÷ 150`) whenever you deliver a draft.
- One caveat for very long scripts: server-side AI polish (fact-check/humanize)
  currently tops out around a ~1 MB request body (~150k words). Scripts beyond
  that submit fine but may need polish run in parts.

## Shorts structure

For `type: short` use loop structure: cold-open hook in the first line, one
single idea, and a final line that hands back to the opening so replays feel
seamless. No intro, no outro, no channel plugs.

## Quality bar

- Scripts submitted through this plugin are not fact-checked automatically, but
  you can run CRAFT's fact-checker on demand once the script exists
  (`fact_check_script` — see the `polish` skill). Write checkable, sourced
  claims and attribute when uncertain ("according to …"), then offer to run it
  on claim-heavy scripts.
- CRAFT's humanize pass rewrites AI-sounding passages (`humanize_script`).
  Pre-empt it: vary sentence rhythm, use concrete specifics, cut filler
  transitions — a draft that survives humanize unchanged is the goal.
- Revisions: prefer updating the existing script (`update_script` tool) over
  submitting a new one — duplicate scripts pile up on the user's kanban.
