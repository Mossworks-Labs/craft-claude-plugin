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
  // Budgets are per iteration; agent stages add a reviewer pass each round.
  const stageCost = (s: { budgetUsd: number; maxIterations: number; agent: boolean }) => ({
    typical: s.budgetUsd + (s.agent ? config.reviewerBudgetUsd : 0),
    worstCase: s.maxIterations * (s.budgetUsd + (s.agent ? config.reviewerBudgetUsd : 0)),
  });
  const stageNames =
    mode === 'pipeline'
      ? Object.keys(config.stages)
      : ['storyboard', 'assets']; // audio auto-chains into storyboard + assets
  const perStage = Object.fromEntries(
    stageNames.map((name) => [name, stageCost(config.stages[name]!)]),
  );
  const aiTypicalUsd = Object.values(perStage).reduce((a, s) => a + s.typical, 0);
  const aiWorstCaseUsd = Object.values(perStage).reduce((a, s) => a + s.worstCase, 0);

  const storageGb = runtimeMinutes * config.videoGbPerMinute;
  const storageUsdPerMonth = storageGb * config.storageUsdPerGbMonth;

  const feeBps = config.platformFeeBps;
  const marketplace = (input.marketplaceQuotesCents ?? []).map((quote) => {
    const fee = Math.round((quote * feeBps) / 10000);
    return { quoteCents: quote, platformFeeCents: fee, buyerTotalCents: quote + fee };
  });

  const notes: string[] = [
    `Runtime assumes ${config.wordsPerMinute} spoken words/minute (CRAFT's pacing constant).`,
    'AI budgets are enforced PER ITERATION, not per stage: typicalUsd assumes one pass per stage, worstCaseUsd assumes every stage exhausts its iteration limit. Neither is a price — reconcile with episode_cost after production.',
    mode === 'audio'
      ? 'Audio mode: TTS itself has no AI-stage cost, but when the audio job completes the platform auto-runs storyboard + assets — those are included above.'
      : 'Pipeline mode covers all agent stages; the run halts for human review before publish.',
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
      typicalUsd: Math.round(aiTypicalUsd * 100) / 100,
      worstCaseUsd: Math.round(aiWorstCaseUsd * 100) / 100,
      perStage,
    },
    storage: {
      estimatedGb: Math.round(storageGb * 100) / 100,
      usdPerMonth: Math.round(storageUsdPerMonth * 1000) / 1000,
    },
    marketplace,
    notes,
  };
}
