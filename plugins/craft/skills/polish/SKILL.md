---
name: polish
description: Run CRAFT's script quality passes — fact-check, humanize, and translation — on a script already in Studio. Use when the user asks to fact-check, verify claims, make a script sound less AI-written, humanize, or translate/localize an episode.
---

# CRAFT Polish — fact-check, humanize, translate

These run CRAFT's own passes against a script already in Studio, so the results
land in the Studio editor's tabs exactly as if the user had clicked the buttons
there. All three need `channelId` + `scriptId` (from `submit_to_studio` or
`list_scripts`).

## Fact-check

`fact_check_script` extracts factual claims and rates each one:

| status | meaning |
|---|---|
| `verified` | clearly correct, well-established |
| `unverified` | plausible but not confirmable |
| `disputed` | contradicted or wrong — **the actionable one** |
| `opinion` | subjective/humour, correctly not treated as a claim |

Each claim carries a confidence (0–1), source, and explanation. The run is
cached on the script row and populates the editor's Facts tab.

How to report: lead with the disputed count. Quote each disputed claim with its
explanation and propose a concrete fix, then offer to apply the fixes with
`update_script`. Don't dump the full claim list unless asked — verified claims
are noise. Note that CRAFT's checker works from model knowledge, so for
fast-moving or obscure facts, corroborate with web search before telling the
user something is wrong.

## Humanize

`humanize_script` finds AI-sounding passages and rewrites them, returning each
passage as `{original, rewritten, reason, status}` where status is `fixed` (a
rewrite is offered) or `flagged` (identified, no rewrite).

**It does not change the script by default.** Show the user what would change —
the count plus a few representative rewrites — and only then either:

- call `humanize_script` again with `apply: true` (replaces the script content
  with the full rewritten version), or
- apply selected passages yourself with `update_script` (better when the user
  wants only some of them).

Never pass `apply: true` on the first call. Overwriting someone's script
without showing the diff is the one thing this tool must not do silently.

## Translate

`translate_script` queues a bulk translation into another locale and returns
`{ jobId }` — poll with `get_job`. It creates a **new linked script**, leaving
the original untouched. A 503 means no bulk provider is configured for that
locale (CRAFT prefers NLLB); report that plainly rather than retrying.

## Sequencing

Fact-check before humanize: humanize rewrites sentences, which can move the text
a disputed claim lives in. If both are wanted, run fact-check, apply factual
fixes, then humanize.

Both passes cost model tokens on every run (results are cached, so re-reading is
free — re-*running* is not). Say so before running either on a long script, and
use `list_models` if the user wants a cheaper model than the channel default.
