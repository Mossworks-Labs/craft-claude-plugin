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
  excluded from the word count. Put all visual/editing instructions there.
- `**Name:**` at line start = speaker prefix. Excluded from word count.
- `---` on its own line = section divider. Sections become TTS/caption units.
- Sentences longer than ~200 characters get auto-split for caption alignment;
  write shorter sentences so the splits land where you want them.
- Markdown headers are structural, not spoken.

## Length

- **There is no hard length limit.** Write to the content's natural length.
  Transport accepts scripts up to ~10 MB (over a million words).
- Targets shown in the Studio UI are guidance only: `short` ≈ 150 spoken words,
  `long` ≈ 1200–2000 spoken words. Exceeding them is fine when the material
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

- Every factual claim you include will be machine fact-checked downstream
  (disputed claims pause the pipeline for human review). Write checkable,
  sourced claims; when uncertain, attribute ("according to …").
- The humanize pass rewrites AI-sounding passages. Pre-empt it: vary sentence
  rhythm, use concrete specifics, cut filler transitions.
- Revisions: prefer updating the existing script (`update_script` tool) over
  submitting a new one — duplicate scripts pile up on the user's kanban.
