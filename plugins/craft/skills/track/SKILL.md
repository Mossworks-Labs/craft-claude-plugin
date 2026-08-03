---
name: track
description: Track CRAFT episodes, pipeline stages, jobs, actual AI spend, and linked marketplace gigs/contracts across the session. Use when the user asks about status, progress, "where is my episode", what's blocked, what something cost, or gig/contract state for an episode.
---

# CRAFT Track — status, spend, and gigs

## Tools

| Tool | Returns |
|---|---|
| `list_episodes` | Episodes for a channel |
| `episode_status` | One episode: stage board + polish gates, combined |
| `get_job` | A dispatched job by `jobId` (translate, production kickoffs) |
| `episode_cost` | **Actual** AI spend for an episode (usage-metered) |
| `marketplace_episode_status` | Gigs/contracts anchored to an episode (experimental — see below) |

## Session ledger

Maintain a compact ledger in the conversation for everything submitted or
tracked this session: `title — episodeId — last known state — next action`.
Update it after every status check. When the user returns after a gap, refresh
with `episode_status` before answering — never report stale state as current.

## Reading the stage board

Eight stages per episode: research, script, storyboard, assets, compositing,
export, review, publish. Stage statuses: `not_started`, `in_progress`,
`complete`, `review`, `changes_requested`, `approved`, `error`, `needs_human`.

Interpretation rules:

- `needs_human` on compositing after an **audio** run is **normal** — the
  auto-continuation stops there for the user's edit. Tell the user to finish in
  Studio, not that it failed. (In a full `pipeline` run, compositing executes
  as an AI stage instead and the guaranteed halt is the `review` stage.)
- Polish slots: for episodes submitted through this plugin, fact-check and
  humanize sit at `pending` because nothing dispatched them — that is not a
  blockage. Report it as "not run", and offer Studio's fact-check button.
  (In Studio's YOLO flow, disputed fact-check claims genuinely do pause audio
  until resumed from the UI.)
- `error` states: report the stage and the error verbatim, then suggest
  `start_production` mode `stage` to rerun just that stage.

## Spend

`episode_cost` returns per-feature items and a total whose `costUsd` fields are
**already in USD** — no conversion. Compare against the pre-submit estimate when
the user asks "what did it actually cost" and say which stages drove it. The
budget model is in the `estimate` skill.

## Gigs and contracts

Episodes can anchor marketplace gigs (hiring an editor/voice-actor/animator for
that episode) and contracts. `marketplace_episode_status` returns gigs (with
applicant counts) and contracts (with status and seller) anchored to the episode.

**Experimental:** the marketplace API currently authenticates browser sessions
only; until connector support lands server-side this tool may return a
"not yet available" error. When it does, point the user to the Hub in the
marketplace app and keep gig state in the session ledger from what they tell you.

Contract money math, when discussing gig costs: the seller's quote is what the
seller receives; the buyer pays quote + 15% platform fee. Details and the
calculator live in the `estimate` skill.
