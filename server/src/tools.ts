import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from './config.js';
import { CraftClient, ID_PATTERN, UpstreamError, path, spokenWordCount } from './craft-client.js';
import { estimateCost } from './estimate.js';

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

/** Ids land in URL paths — keep them opaque-id shaped. */
const Id = z.string().regex(ID_PATTERN, 'must be an opaque id (letters, digits, _ . : -)');
const ScriptText = z.string().min(1).max(config.maxScriptChars);

function ok(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string, extra?: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message, ...extra }, null, 2) }],
    isError: true,
  };
}

/** Upstream URLs name internal cluster services — never echo them. */
function asFail(err: unknown, context: string, extra?: Record<string, unknown>): ToolResult {
  if (err instanceof UpstreamError) {
    return fail(`${context}: upstream ${err.status}`, {
      status: err.status,
      body: err.body.slice(0, 1000),
      ...extra,
    });
  }
  return fail(`${context}: ${err instanceof Error ? err.message : String(err)}`, extra);
}

/** Build a per-request MCP server whose tools act as the authenticated user. */
export function buildServer(token: string): McpServer {
  const craft = new CraftClient(token);
  const server = new McpServer({ name: 'craft-mcp', version: '0.1.0' });

  server.registerTool(
    'whoami',
    {
      title: 'Who am I',
      description:
        'Verify the CRAFT connection and return the authenticated user profile (username, roles).',
      inputSchema: {},
    },
    async () => {
      try {
        return ok(await craft.studio('/me'));
      } catch (err) {
        return asFail(err, 'whoami');
      }
    },
  );

  server.registerTool(
    'list_channels',
    {
      title: 'List channels',
      description:
        "List the user's CRAFT channels (id, name, niche tags). Channel id is required by every other studio tool.",
      inputSchema: {},
    },
    async () => {
      try {
        return ok(await craft.studio('/channels'));
      } catch (err) {
        return asFail(err, 'list_channels');
      }
    },
  );

  server.registerTool(
    'list_scripts',
    {
      title: 'List scripts',
      description: 'List scripts in a channel (metadata only, no content).',
      inputSchema: { channelId: Id },
    },
    async ({ channelId }) => {
      try {
        return ok(await craft.studio(path`/channels/${channelId}/scripts`));
      } catch (err) {
        return asFail(err, 'list_scripts');
      }
    },
  );

  server.registerTool(
    'get_script',
    {
      title: 'Get script',
      description: 'Fetch one script including full content, status, and polish results.',
      inputSchema: { channelId: Id, scriptId: Id },
    },
    async ({ channelId, scriptId }) => {
      try {
        return ok(await craft.studio(path`/channels/${channelId}/scripts/${scriptId}`));
      } catch (err) {
        return asFail(err, 'get_script');
      }
    },
  );

  server.registerTool(
    'submit_to_studio',
    {
      title: 'Submit idea + script to CRAFT',
      description:
        'Push a finished concept into CRAFT Studio in one call: creates the idea, the script (full content, no length limit), links them, and creates the episode on the kanban. Marks the script pipeline stage complete so downstream automation does not rewrite the submitted draft. Returns ideaId/scriptId/episodeId — quote these back to the user for tracking. On partial failure it reports which step failed and which IDs already exist; retry only the failed step, never the whole call.',
      inputSchema: {
        channelId: Id,
        title: z.string().min(1).max(300),
        type: z.enum(['short', 'long']).default('long'),
        scriptContent: ScriptText.describe('Full script markdown in CRAFT format'),
        hook: z.string().max(2000).optional(),
        angle: z.string().max(5000).optional(),
        tags: z.array(z.string().max(60)).max(5).optional(),
        sourceUrl: z.string().url().optional().describe('URL of the inspiring video/article, if any'),
        targetDuration: z.string().max(20).optional().describe('e.g. "5:00"'),
        locale: z.string().max(16).optional(),
        createEpisode: z.boolean().default(true),
      },
    },
    async (input) => {
      const done: Record<string, string> = {};
      const wordCount = spokenWordCount(input.scriptContent);
      try {
        const idea = await craft.studio<{ id: string }>(path`/channels/${input.channelId}/ideas`, {
          method: 'POST',
          body: {
            title: input.title,
            hook: input.hook ?? '',
            angle: input.angle ?? '',
            type: input.type,
            tags: input.tags ?? [],
            source: input.sourceUrl ? 'discover' : 'ai',
            generatedByModel: 'claude',
          },
        });
        done.ideaId = idea.id;

        const script = await craft.studio<{ id: string }>(
          path`/channels/${input.channelId}/scripts`,
          {
            method: 'POST',
            body: {
              title: input.title,
              type: input.type,
              tags: input.tags ?? [],
              content: input.scriptContent,
              ...(input.locale ? { locale: input.locale } : {}),
            },
          },
        );
        done.scriptId = script.id;

        // PATCH merges the whole body, so sourceUrl persists here — the ideas
        // POST handler drops fields outside its destructure list.
        await craft.studio(path`/channels/${input.channelId}/ideas/${idea.id}`, {
          method: 'PATCH',
          body: {
            convertedToScript: script.id,
            ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
          },
        });

        if (input.createEpisode) {
          // No slug: episode slug is the primary key and the server appends a
          // uniqueness suffix of its own. Sending our own would 23505 on a
          // repeated title.
          const created = await craft.studio<{ episode: { id: string } }>(
            path`/channels/${input.channelId}/episodes`,
            {
              method: 'POST',
              body: {
                title: input.title,
                scriptId: script.id,
                ...(input.targetDuration ? { targetDuration: input.targetDuration } : {}),
              },
            },
          );
          done.episodeId = created.episode?.id;

          // The submitted script IS the finished draft. Left not_started, the
          // script stage invites the writer agent to overwrite it during any
          // later pipeline run.
          if (done.episodeId) {
            try {
              await craft.studio(
                path`/channels/${input.channelId}/episodes/${done.episodeId}/pipeline/script/status`,
                { method: 'PATCH', body: { status: 'complete' } },
              );
            } catch (err) {
              done.scriptStageWarning =
                'Episode created, but marking the script stage complete failed. A later full-pipeline run may re-run the writer agent and overwrite this draft.';
            }
          }
        }

        return ok({
          ...done,
          wordCount,
          runtimeMinutesEstimate: Math.round((wordCount / config.wordsPerMinute) * 10) / 10,
          next: 'Use start_production to kick off audio or the pipeline, episode_status to track.',
        });
      } catch (err) {
        return asFail(err, 'submit_to_studio (partial failure — do NOT retry the whole call)', {
          completedSteps: done,
          wordCount,
        });
      }
    },
  );

  server.registerTool(
    'update_script',
    {
      title: 'Update script',
      description:
        'Merge-update an existing script: pass only the fields to change. Use this for revisions instead of submitting a new script (avoids kanban duplicates). Set status to "review" to promote a draft.',
      inputSchema: {
        channelId: Id,
        scriptId: Id,
        content: ScriptText.optional(),
        title: z.string().min(1).max(300).optional(),
        status: z.enum(['draft', 'review', 'final']).optional(),
        type: z.enum(['short', 'long']).optional(),
        tags: z.array(z.string().max(60)).max(20).optional(),
      },
    },
    async ({ channelId, scriptId, ...patch }) => {
      try {
        const body = Object.fromEntries(
          Object.entries(patch).filter(([, v]) => v !== undefined),
        );
        const result = await craft.studio(path`/channels/${channelId}/scripts/${scriptId}`, {
          method: 'PUT',
          body,
        });
        return ok(result);
      } catch (err) {
        return asFail(err, 'update_script');
      }
    },
  );

  server.registerTool(
    'fact_check_script',
    {
      title: 'Fact-check a script',
      description:
        "Run CRAFT's fact-checker over a script: extracts factual claims and rates each verified/unverified/disputed/opinion with confidence, source and explanation. The result is cached on the script row, so the Studio editor's Facts tab shows exactly what you get back. Pass channelId + scriptId and the content is fetched server-side. Disputed claims are the actionable output — surface them to the user before production.",
      inputSchema: {
        channelId: Id,
        scriptId: Id,
        modelId: z.string().max(80).optional().describe('Defaults to the channel/stage model'),
        scriptContent: ScriptText.optional().describe('Overrides the stored script content'),
      },
    },
    async ({ channelId, scriptId, modelId, scriptContent }) => {
      try {
        let content = scriptContent;
        if (!content) {
          const script = await craft.studio<{ content?: string }>(
            path`/channels/${channelId}/scripts/${scriptId}`,
          );
          content = script.content ?? '';
        }
        if (!content.trim()) return fail('Script has no content to fact-check');
        const result = await craft.studio<{ claims?: Array<{ status?: string }> }>(
          '/ai/fact-check',
          { method: 'POST', body: { scriptContent: content, modelId, scriptId, channelId } },
        );
        const disputed = (result.claims ?? []).filter((c) => c.status === 'disputed').length;
        return ok({ ...result, disputedCount: disputed });
      } catch (err) {
        return asFail(err, 'fact_check_script');
      }
    },
  );

  server.registerTool(
    'humanize_script',
    {
      title: 'Humanize a script',
      description:
        "Run CRAFT's humanize pass: finds AI-sounding passages and rewrites them, returning each passage (original, rewritten, reason, status) plus a full rewrittenScript. The analysis is cached on the script row. By default this does NOT change the script — review the passages with the user, then either call again with apply=true or use update_script. Set apply=true only with explicit consent; it overwrites the script content with rewrittenScript.",
      inputSchema: {
        channelId: Id,
        scriptId: Id,
        modelId: z.string().max(80).optional().describe('Defaults to the channel/stage model'),
        apply: z
          .boolean()
          .default(false)
          .describe('Write the rewritten script back to CRAFT (destructive — ask first)'),
      },
    },
    async ({ channelId, scriptId, modelId, apply }) => {
      try {
        const script = await craft.studio<{ content?: string }>(
          path`/channels/${channelId}/scripts/${scriptId}`,
        );
        const content = script.content ?? '';
        if (!content.trim()) return fail('Script has no content to humanize');
        const result = await craft.studio<{
          passages?: Array<{ status?: string }>;
          rewrittenScript?: string;
          summary?: string;
        }>('/ai/humanize', {
          method: 'POST',
          body: { scriptContent: content, modelId, scriptId, channelId },
        });
        const fixed = (result.passages ?? []).filter((p) => p.status === 'fixed').length;
        const flagged = (result.passages ?? []).filter((p) => p.status === 'flagged').length;
        let applied = false;
        if (apply && result.rewrittenScript && result.rewrittenScript !== content) {
          await craft.studio(path`/channels/${channelId}/scripts/${scriptId}`, {
            method: 'PUT',
            body: { content: result.rewrittenScript },
          });
          applied = true;
        }
        return ok({
          ...result,
          fixedCount: fixed,
          flaggedCount: flagged,
          applied,
          note: applied
            ? 'Script content replaced with the humanized rewrite.'
            : 'Script unchanged — the rewrite is a proposal. Call again with apply=true (or use update_script) to commit it.',
        });
      } catch (err) {
        return asFail(err, 'humanize_script');
      }
    },
  );

  server.registerTool(
    'translate_script',
    {
      title: 'Translate a script',
      description:
        'Queue a bulk translation of a script into another locale, producing a new linked script. Returns { jobId } — poll with get_job. Fails fast with 503 if no bulk translation provider is configured for that locale.',
      inputSchema: {
        channelId: Id,
        scriptId: Id,
        targetLocale: z.string().min(2).max(16).describe('e.g. "es", "fr", "de"'),
      },
    },
    async ({ channelId, scriptId, targetLocale }) => {
      try {
        return ok(
          await craft.studio(path`/channels/${channelId}/scripts/${scriptId}/translate`, {
            method: 'POST',
            body: { targetLocale },
          }),
        );
      } catch (err) {
        return asFail(err, 'translate_script');
      }
    },
  );

  server.registerTool(
    'list_models',
    {
      title: 'List available AI models',
      description:
        "Models this user can actually use, with a disabledReason for the rest (CRAFT live-probes each provider's key). Use before passing modelId to another tool, and to explain why a model is unavailable.",
      inputSchema: { channelId: Id.optional() },
    },
    async ({ channelId }) => {
      try {
        return ok(await craft.studio('/ai/models', { query: { channelId } }));
      } catch (err) {
        return asFail(err, 'list_models');
      }
    },
  );

  server.registerTool(
    'start_production',
    {
      title: 'Start production',
      description:
        'Kick off production for an episode. mode "audio" = TTS narration (auto-promotes the script draft→review first); NOTE: when the audio job finishes the platform automatically continues into storyboard + assets and parks compositing for human review — that continuation spends AI budget, so get the user\'s consent for it, not just for the audio. mode "pipeline" = full 8-stage run (halts for human review at the review stage). mode "stage" = one named stage. Returns a jobId — track with get_job / episode_status. Confirm cost with the user first (estimate_cost).',
      inputSchema: {
        channelId: Id,
        episodeId: Id,
        mode: z.enum(['audio', 'pipeline', 'stage']),
        stage: z
          .enum([
            'research',
            'script',
            'storyboard',
            'assets',
            'compositing',
            'export',
            'review',
            'publish',
          ])
          .optional()
          .describe('Required when mode is "stage"'),
        voiceService: z.enum(['edge', 'openai', 'elevenlabs', 'openedai', 'qwen']).optional(),
        voiceId: z.string().max(120).optional(),
        voiceName: z.string().max(120).optional(),
        withBackgroundMusic: z.boolean().optional(),
      },
    },
    async (input) => {
      const { channelId, episodeId } = input;
      try {
        if (input.mode === 'stage') {
          if (!input.stage) return fail('stage is required when mode is "stage"');
          return ok(
            await craft.studio(
              path`/channels/${channelId}/episodes/${episodeId}/pipeline/${input.stage}/run`,
              { method: 'POST', body: {} },
            ),
          );
        }
        if (input.mode === 'pipeline') {
          return ok(
            await craft.studio(
              path`/channels/${channelId}/episodes/${episodeId}/pipeline/run`,
              { method: 'POST', body: {} },
            ),
          );
        }
        // mode === 'audio': TTS requires the script in review/final status.
        const detail = await craft.studio<{ episode?: { scriptId?: string } }>(
          path`/channels/${channelId}/episodes/${episodeId}`,
        );
        const scriptId = detail.episode?.scriptId;
        if (scriptId) {
          const script = await craft.studio<{ status?: string }>(
            path`/channels/${channelId}/scripts/${scriptId}`,
          );
          if (script.status === 'draft') {
            await craft.studio(path`/channels/${channelId}/scripts/${scriptId}`, {
              method: 'PUT',
              body: { status: 'review' },
            });
          }
        }
        const body: Record<string, unknown> = {};
        if (input.voiceService) body.voiceService = input.voiceService;
        if (input.voiceId) body.voiceId = input.voiceId;
        if (input.voiceName) body.voiceName = input.voiceName;
        if (input.withBackgroundMusic !== undefined)
          body.withBackgroundMusic = input.withBackgroundMusic;
        const result = await craft.studio(
          path`/channels/${channelId}/episodes/${episodeId}/audio-generate`,
          { method: 'POST', body },
        );
        return ok({
          ...(result as object),
          note: 'When this audio job completes, storyboard and assets run automatically and compositing is parked at needs_human for your edit. That continuation consumes AI budget.',
        });
      } catch (err) {
        return asFail(err, `start_production (${input.mode})`);
      }
    },
  );

  server.registerTool(
    'list_episodes',
    {
      title: 'List episodes',
      description: 'List episodes in a channel with their pipeline state.',
      inputSchema: { channelId: Id },
    },
    async ({ channelId }) => {
      try {
        return ok(await craft.studio(path`/channels/${channelId}/episodes`));
      } catch (err) {
        return asFail(err, 'list_episodes');
      }
    },
  );

  server.registerTool(
    'episode_status',
    {
      title: 'Episode status',
      description:
        'One episode: stage board (8 stages with statuses) plus polish slots. needs_human on compositing after an audio run is the designed halt for your edit. Note fact-check/humanize show as "pending" unless they were actually run (Studio YOLO flow or the Studio UI) — plugin submissions do not trigger them.',
      inputSchema: { channelId: Id, episodeId: Id },
    },
    async ({ channelId, episodeId }) => {
      try {
        const [episode, polish] = await Promise.allSettled([
          craft.studio(path`/channels/${channelId}/episodes/${episodeId}`),
          craft.studio(path`/channels/${channelId}/episodes/${episodeId}/polish`),
        ]);
        if (episode.status === 'rejected') throw episode.reason;
        return ok({
          episode: episode.value,
          polish:
            polish.status === 'fulfilled'
              ? polish.value
              : {
                  unavailable: true,
                  status:
                    polish.reason instanceof UpstreamError ? polish.reason.status : undefined,
                },
        });
      } catch (err) {
        return asFail(err, 'episode_status');
      }
    },
  );

  server.registerTool(
    'get_job',
    {
      title: 'Get job',
      description: 'Check a dispatched job by jobId (returned by production kickoffs).',
      inputSchema: { jobId: Id },
    },
    async ({ jobId }) => {
      try {
        return ok(await craft.studio(path`/jobs/${jobId}`));
      } catch (err) {
        return asFail(err, 'get_job');
      }
    },
  );

  server.registerTool(
    'episode_cost',
    {
      title: 'Episode cost (actuals)',
      description:
        'Actual metered AI spend for an episode, broken down by feature. Amounts are already in USD in the costUsd fields (items[].costUsd and total.costUsd) — do not convert. Use to reconcile against estimate_cost.',
      inputSchema: { channelId: Id, episodeId: Id },
    },
    async ({ channelId, episodeId }) => {
      try {
        return ok(
          await craft.studio(path`/channels/${channelId}/episodes/${episodeId}/cost`),
        );
      } catch (err) {
        return asFail(err, 'episode_cost');
      }
    },
  );

  server.registerTool(
    'estimate_cost',
    {
      title: 'Estimate cost from script length',
      description:
        'Estimate runtime and production cost from script length: TTS by voice service, AI budget ranges (audio-only vs full pipeline), storage, and marketplace buyer totals for gig quotes. Pass wordCount or full scriptContent (spoken-word count excludes stage directions/speaker prefixes).',
      inputSchema: {
        wordCount: z.number().int().positive().max(10_000_000).optional(),
        scriptContent: ScriptText.optional(),
        voiceService: z.string().max(40).optional().describe('edge|openai|elevenlabs|openedai|qwen'),
        mode: z.enum(['audio', 'pipeline']).default('audio'),
        withBackgroundMusic: z.boolean().optional(),
        marketplaceQuotesCents: z
          .array(z.number().int().positive())
          .max(20)
          .optional()
          .describe('Flat seller quotes in cents to compute buyer totals (quote + 15% fee)'),
      },
    },
    async (input) => {
      try {
        return ok(estimateCost(input));
      } catch (err) {
        return asFail(err, 'estimate_cost');
      }
    },
  );

  server.registerTool(
    'marketplace_episode_status',
    {
      title: 'Marketplace status for episode (experimental)',
      description:
        'Gigs and contracts anchored to a studio episode (hiring editors/voice-actors/animators). EXPERIMENTAL: the marketplace API is session-cookie-only today; until connector support lands this may return 401 — report that gracefully, do not retry.',
      inputSchema: { episodeId: Id },
    },
    async ({ episodeId }) => {
      try {
        return ok(
          await craft.marketplace('/studio-status', { query: { episode_id: episodeId } }),
        );
      } catch (err) {
        if (err instanceof UpstreamError && (err.status === 401 || err.status === 403)) {
          return fail(
            'Marketplace connector access is not enabled yet on this deployment (the marketplace API accepts browser sessions only). Gig status is available in the marketplace app Hub.',
            { status: err.status },
          );
        }
        return asFail(err, 'marketplace_episode_status');
      }
    },
  );

  return server;
}
