/** Cost model — the same math documented in plugins/craft/skills/estimate/SKILL.md.
 * Constants come from config so a deployment can tune rates without a rebuild. */
import { config } from './config.js';
import { spokenWordCount } from './craft-client.js';

export interface EstimateInput {
  wordCount?: number;
  scriptContent?: string;
  voiceService?: string;
  mode?: 'audio' | 'pipeline';
  withBackgroundMusic?: boolean;
  marketplaceQuotesCents?: number[];
}

export function estimateCost(input: EstimateInput) {
  const words =
    input.wordCount ??
    (input.scriptContent !== undefined ? spokenWordCount(input.scriptContent) : undefined);
  if (words === undefined) {
    throw new Error('Provide wordCount or scriptContent');
  }

  const runtimeMinutes = words / config.wordsPerMinute;
  const ttsChars = words * config.charsPerWord;
  const voice = (input.voiceService ?? 'edge').toLowerCase();
  const ttsRate = config.ttsUsdPer1kChars[voice];
  const ttsCostUsd = ttsRate !== undefined ? (ttsChars / 1000) * ttsRate : null;

  const mode = input.mode ?? 'audio';
  const pipelineCeilingUsd = Object.values(config.stageBudgetsUsd).reduce((a, b) => a + b, 0);
  const aiCeilingUsd =
    mode === 'pipeline'
      ? pipelineCeilingUsd + config.polishBudgetUsd
      : config.polishBudgetUsd;

  const storageGb = runtimeMinutes * config.videoGbPerMinute;
  const storageUsdPerMonth = storageGb * config.storageUsdPerGbMonth;

  const feeBps = config.platformFeeBps;
  const marketplace = (input.marketplaceQuotesCents ?? []).map((quote) => {
    const fee = Math.round((quote * feeBps) / 10000);
    return { quoteCents: quote, platformFeeCents: fee, buyerTotalCents: quote + fee };
  });

  const notes: string[] = [
    `Runtime assumes ${config.wordsPerMinute} spoken words/minute (CRAFT's pacing constant).`,
    'AI figures are budget CEILINGS enforced by the orchestrator, not prices; actual spend is usually lower — reconcile with the episode_cost tool after production.',
  ];
  if (ttsRate === undefined) {
    notes.push(
      `Unknown voice service "${voice}" — no TTS rate on file. Known: ${Object.keys(config.ttsUsdPer1kChars).join(', ')}.`,
    );
  }
  if (input.withBackgroundMusic) {
    notes.push('Background music (MusicGen) is self-hosted: no per-use fee.');
  }
  if (marketplace.length > 0) {
    notes.push(
      `Marketplace fee is buyer-side: buyer pays quote + ${feeBps / 100}%; the seller receives the full quote.`,
    );
  }

  return {
    spokenWords: words,
    runtimeMinutes: Math.round(runtimeMinutes * 10) / 10,
    tts: { service: voice, characters: ttsChars, costUsd: ttsCostUsd },
    ai: {
      mode,
      ceilingUsd: aiCeilingUsd,
      stageBudgetsUsd: mode === 'pipeline' ? config.stageBudgetsUsd : undefined,
      polishBudgetUsd: config.polishBudgetUsd,
    },
    storage: {
      estimatedGb: Math.round(storageGb * 100) / 100,
      usdPerMonth: Math.round(storageUsdPerMonth * 1000) / 1000,
    },
    marketplace,
    notes,
  };
}
