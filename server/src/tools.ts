import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { CraftClient, UpstreamError, slugify, spokenWordCount } from './craft-client.js';
import { estimateCost } from './estimate.js';

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

function ok(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string, extra?: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message, ...extra }, null, 2) }],
    isError: true,
  };
}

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
      inputSchema: { channelId: z.string() },
    },
    async ({ channelId }) => {
      try {
        return ok(await craft.studio(`/channels/${channelId}/scripts`));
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
      inputSchema: { channelId: z.string(), scriptId: z.string() },
    },
    async ({ channelId, scriptId }) => {
      try {
        return ok(await craft.studio(`/channels/${channelId}/scripts/${scriptId}`));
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
        'Push a finished concept into CRAFT Studio in one call: creates the idea, the script (full content, no length limit), links them, and creates the episode on the kanban. Returns ideaId/scriptId/episodeId — quote these back to the user for tracking. On partial failure it reports which step failed and which IDs already exist; retry only the failed step, never the whole call.',
      inputSchema: {
        channelId: z.string(),
        title: z.string().min(1),
        type: z.enum(['short', 'long']).default('long'),
        scriptContent: z.string().min(1).describe('Full script markdown in CRAFT format'),
        hook: z.string().optional(),
        angle: z.string().optional(),
        tags: z.array(z.string()).max(5).optional(),
        sourceUrl: z.string().optional().describe('URL of the inspiring video/article, if any'),
        targetDuration: z.string().optional().describe('e.g. "5:00"'),
        locale: z.string().optional(),
        createEpisode: z.boolean().default(true),
      },
    },
    async (input) => {
      const done: Record<string, string> = {};
      const wordCount = spokenWordCount(input.scriptContent);
      try {
        const idea = await craft.studio<{ id: string }>(`/channels/${input.channelId}/ideas`, {
          method: 'POST',
          body: {
            title: input.title,
            hook: input.hook ?? '',
            angle: input.angle ?? '',
            type: input.type,
            tags: input.tags ?? [],
            source: input.sourceUrl ? 'discover' : 'ai',
            sourceUrl: input.sourceUrl,
            generatedByModel: 'claude',
          },
        });
        done.ideaId = idea.id;

        const script = await craft.studio<{ id: string }>(
          `/channels/${input.channelId}/scripts`,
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

        await craft.studio(`/channels/${input.channelId}/ideas/${idea.id}`, {
          method: 'PATCH',
          body: { convertedToScript: script.id },
        });

        if (input.createEpisode) {
          const episode = await craft.studio<{ id: string }>(
            `/channels/${input.channelId}/episodes`,
            {
              method: 'POST',
              body: {
                title: input.title,
                slug: slugify(input.title),
                scriptId: script.id,
                ...(input.targetDuration ? { targetDuration: input.targetDuration } : {}),
              },
            },
          );
          done.episodeId = episode.id;
        }

        return ok({
          ...done,
          wordCount,
          runtimeMinutesEstimate: Math.round((wordCount / 150) * 10) / 10,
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
        channelId: z.string(),
        scriptId: z.string(),
        content: z.string().optional(),
        title: z.string().optional(),
        status: z.enum(['draft', 'review', 'final']).optional(),
        type: z.enum(['short', 'long']).optional(),
        tags: z.array(z.string()).optional(),
      },
    },
    async ({ channelId, scriptId, ...patch }) => {
      try {
        const body = Object.fromEntries(
          Object.entries(patch).filter(([, v]) => v !== undefined),
        );
        const result = await craft.studio(`/channels/${channelId}/scripts/${scriptId}`, {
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
    'start_production',
    {
      title: 'Start production',
      description:
        'Kick off production for an episode. mode "audio" = TTS narration (auto-promotes the script draft→review first); mode "pipeline" = full 8-stage pipeline (research→…→publish, AI budget ceiling ≈ $14); mode "stage" = one named stage. Returns a jobId where applicable — track with get_job / episode_status. Confirm cost with the user before calling (estimate_cost).',
      inputSchema: {
        channelId: z.string(),
        episodeId: z.string(),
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
        voiceId: z.string().optional(),
        voiceName: z.string().optional(),
        withBackgroundMusic: z.boolean().optional(),
      },
    },
    async (input) => {
      const base = `/channels/${input.channelId}/episodes/${input.episodeId}`;
      try {
        if (input.mode === 'stage') {
          if (!input.stage) return fail('stage is required when mode is "stage"');
          return ok(await craft.studio(`${base}/pipeline/${input.stage}/run`, {
            method: 'POST',
            body: {},
          }));
        }
        if (input.mode === 'pipeline') {
          return ok(await craft.studio(`${base}/pipeline/run`, { method: 'POST', body: {} }));
        }
        // mode === 'audio': TTS requires the script to be in review/final status.
        const episode = await craft.studio<Record<string, unknown>>(base);
        const scriptId = (episode.scriptId ?? episode.script_id) as string | undefined;
        if (scriptId) {
          const script = await craft.studio<Record<string, unknown>>(
            `/channels/${input.channelId}/scripts/${scriptId}`,
          );
          if (script.status === 'draft') {
            await craft.studio(`/channels/${input.channelId}/scripts/${scriptId}`, {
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
        return ok(await craft.studio(`${base}/audio-generate`, { method: 'POST', body }));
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
      inputSchema: { channelId: z.string() },
    },
    async ({ channelId }) => {
      try {
        return ok(await craft.studio(`/channels/${channelId}/episodes`));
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
        'One episode: stage board (8 stages with statuses) plus polish gates (fact-check/humanize/audio). needs_human on compositing is normal (designed halt). Disputed fact-check claims pause audio until resumed from the Studio UI.',
      inputSchema: { channelId: z.string(), episodeId: z.string() },
    },
    async ({ channelId, episodeId }) => {
      const base = `/channels/${channelId}/episodes/${episodeId}`;
      try {
        const [episode, polish] = await Promise.allSettled([
          craft.studio(base),
          craft.studio(`${base}/polish`),
        ]);
        if (episode.status === 'rejected') throw episode.reason;
        return ok({
          episode: episode.value,
          polish:
            polish.status === 'fulfilled'
              ? polish.value
              : { unavailable: String(polish.reason) },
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
      inputSchema: { jobId: z.string() },
    },
    async ({ jobId }) => {
      try {
        return ok(await craft.studio(`/jobs/${jobId}`));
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
        'Actual metered AI spend for an episode. Values in micros (divide by 1,000,000 for USD). Use to reconcile against estimate_cost.',
      inputSchema: { channelId: z.string(), episodeId: z.string() },
    },
    async ({ channelId, episodeId }) => {
      try {
        return ok(await craft.studio(`/channels/${channelId}/episodes/${episodeId}/cost`));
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
        'Estimate runtime and production cost from script length: TTS by voice service, AI budget ceilings (audio-only vs full pipeline), storage, and marketplace buyer totals for gig quotes. Pass wordCount or full scriptContent (spoken-word count excludes stage directions/speaker prefixes).',
      inputSchema: {
        wordCount: z.number().int().positive().optional(),
        scriptContent: z.string().optional(),
        voiceService: z.string().optional().describe('edge|openai|elevenlabs|openedai|qwen'),
        mode: z.enum(['audio', 'pipeline']).default('audio'),
        withBackgroundMusic: z.boolean().optional(),
        marketplaceQuotesCents: z
          .array(z.number().int().positive())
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
      inputSchema: { episodeId: z.string() },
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
