---
name: estimate
description: Estimate what a CRAFT script will cost to produce from its length — runtime, TTS cost, AI pipeline budget, marketplace gig fees, storage. Use when the user asks what a script/episode will cost, how long it will run, budget planning, or comparing voice services.
---

# CRAFT Estimate — cost from script length

Prefer the `estimate_cost` MCP tool (it uses the deployment's live constants).
The model below is the same math, for when the connector is unavailable —
always label offline numbers as estimates.

## The model

**Runtime.** CRAFT prices reading time at 150 spoken words per minute
(the same constant its pacing UI uses):

```
runtime_minutes = spoken_words / 150
tts_characters ≈ spoken_words × 6
```

Spoken words exclude [stage directions], **Speaker:** prefixes, headers, and
`---` dividers.

**TTS narration** (per 1,000 characters, defaults — deployment may override):

| Service | $/1k chars | Notes |
|---|---|---|
| `edge` | 0 | Free, default |
| `openedai`, `qwen` | 0 | Self-hosted (GPU time, no per-use fee) |
| `openai` | 0.015 | Metered |
| `elevenlabs` | 0.150 | Metered, plan-dependent |

Background music (MusicGen) is self-hosted: no per-use fee.

**AI pipeline.** Budgets are enforced **per iteration**, not per stage: the
orchestrator cuts off a single agent invocation at its budget, and a stage may
run several iterations, each followed by a $0.50 producer-review pass.

| Stage | Budget/iteration | Max iterations | Worst case |
|---|---|---|---|
| research | $2.00 | 2 | $5.00 |
| script | $3.00 | 3 | $10.50 |
| storyboard | $2.00 | 2 | $5.00 |
| assets | $3.00 | 1 | $3.50 |
| compositing | $3.00 | 1 | $3.50 |
| review | $1.00 | 1 | $1.00 |
| **full pipeline** | — | — | **≈ $16.50 typical / $28.50 worst case** |

The audio auto-continuation (storyboard + assets after TTS) is ≈ $6.00 typical
/ $8.50 worst case — quote that whenever the user starts audio.

Fact-check and humanize are **not** dispatched by plugin submissions (they run
in Studio's YOLO flow or from the Studio UI), and they carry no enforced budget;
when run, typical spend is well under $1. Actuals: the `episode_cost` tool.

**Marketplace gigs** (hiring humans for the episode): all prices are flat,
in integer cents. The seller's quote is what the seller receives; the **buyer
pays quote × 1.15** (15% platform fee, buyer-side). No per-word or per-minute
rates exist — sellers quote flat. When suggesting a gig budget from script
length, derive it transparently, e.g. voice-over: runtime × the seller's
hourly rate ÷ working speed, then add 15%.

**Storage** pass-through: $0.015 per GB-month; rendered video ≈ 0.08 GB per
runtime minute as a rough planning figure.

## Worked example

2,400-word long-form script, ElevenLabs voice, full pipeline:

- Runtime: 2400 ÷ 150 = **16 min**
- TTS: 2400 × 6 = 14,400 chars → 14.4 × $0.15 = **$2.16**
- AI pipeline: **≈ $16.50 typical, $28.50 worst case**
- Storage: 16 × 0.08 = 1.3 GB → **$0.02/month**
- Total: **≈ $19 typical, ≤ $31 worst case**; with `edge` voice: **≈ $16.50 / ≤ $28.50**

## Rules

- Length is never a reason to reject a script — cost scales linearly and the
  user decides. Present the numbers, including the cheap paths (edge voice,
  audio-only mode).
- Distinguish **budgets** (per-iteration AI caps — give typical *and* worst
  case, never a single number) from **metered** costs (TTS) from **quotes**
  (gigs). Don't present a budget as a price.
- After production, reconcile with `episode_cost` actuals when asked.
