# CRAFT for Claude

Talk to Claude to discover, draft, submit, and track CRAFT Studio episodes —
no YouTube login, no cookie refreshers, no length limits.

This repo is two things that work together:

1. **A Claude plugin** (`plugins/craft`) — six skills that teach Claude the
   CRAFT workflow: `discover` (chat-first idea development, replacing the
   in-app YouTube Discover page), `draft` (scripts in CRAFT's exact format),
   `submit` (push idea → script → episode into the pipeline), `polish`
   (fact-check, humanize, translate), `track` (stages, jobs, spend, gigs), and
   `estimate` (cost from script length).
2. **A remote MCP server** (`server/`, published as
   `ghcr.io/mossworks-labs/craft-mcp`) — the bridge that lets Claude act on
   your CRAFT account. It validates your Keycloak login (OAuth 2.0 + PKCE) and
   forwards your own token to the CRAFT API; it holds no credentials itself.

```
you ⇄ Claude (claude.ai / Claude Code)
        │ skills: discover · draft · submit · polish · track · estimate
        │ MCP over HTTPS (your OAuth token)
        ▼
   craft-mcp  ──►  CRAFT studio API  ──►  production pipeline
                                            (TTS, storyboard, assets, …)
```

## Why

CRAFT's Discover page depended on YouTube session cookies that expire, trip
bot checks, and need a refresher CronJob. Users told us they'd rather develop
ideas in a Claude conversation anyway. This plugin makes that the front door:
Claude researches with web search, develops the idea with you, writes the
script — at whatever length the content deserves — and submits it to the same
pipeline the Studio UI uses.

## Install

### claude.ai (web / desktop)

1. **Connector** — Settings → Connectors → *Add custom connector* → paste:

   ```
   https://preprod.mossworks.io/api/mcp
   ```

   Sign in with your CRAFT account when prompted (standard OAuth; if asked for
   a client ID under Advanced settings, use `craft-mcp`).

2. **Plugin** — install the `craft` plugin from this marketplace repo
   (`Mossworks-Labs/craft-claude-plugin`) via the plugins UI, or just use the
   connector alone — the skills make Claude better at the workflow, the
   connector is what makes it able to act.

### Claude Code

```
/plugin marketplace add Mossworks-Labs/craft-claude-plugin
/plugin install craft@craft
```

The plugin bundles the connector endpoint (`plugins/craft/.mcp.json`), so one
install covers both. Authentication opens in your browser on first use.

`owner/repo` shorthand clones over SSH. Without a GitHub SSH key in your
ssh-agent, use the HTTPS URL instead — `/plugin marketplace add
https://github.com/Mossworks-Labs/craft-claude-plugin` — or set
`CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`.

## What you can do

| Say | What happens |
|---|---|
| "What should my next video be?" | `discover`: web research + idea candidates with hooks/angles |
| "Write it up as a long-form script" | `draft`: CRAFT-format markdown, any length, runtime quoted |
| "Send it to my channel" | `submit_to_studio`: idea + script + episode created, IDs returned |
| "Fact-check it / make it sound less AI" | `polish`: claim-by-claim check, or humanize with a reviewable diff |
| "Start the audio with the free voice" | `start_production`: promotes the script, kicks off TTS |
| "Where are my episodes? What did that cost?" | `track`: stage board, polish gates, metered spend |
| "What would a 5k-word script cost me?" | `estimate`: runtime, TTS, AI ceilings, gig fee math |

### Tools (MCP)

`whoami` · `list_channels` · `list_scripts` · `get_script` ·
`submit_to_studio` · `update_script` · `fact_check_script` ·
`humanize_script` · `translate_script` · `list_models` · `start_production` ·
`list_episodes` · `episode_status` · `get_job` · `episode_cost` ·
`estimate_cost` · `marketplace_episode_status` *(experimental)*

## Script length

There is **no length limit** in this path. The Studio UI's word targets
(150 short / 1500 long) are pacing guidance, not caps; transport accepts
scripts up to ~10 MB. One current backend caveat: the AI polish services
(fact-check/humanize) accept ~1 MB per request (~150k words), so extremely
long scripts may need polish run in parts until that cap is lifted.

## Cost model

Runtime is priced at CRAFT's own pacing constant (150 spoken words ≈ 1 min).
TTS is metered per character (edge/self-hosted voices are free); pipeline AI
stages have per-iteration budgets (a full 8-stage run is ≈ $16.50 typical,
$28.50 worst case); marketplace gigs are flat quotes + 15% buyer fee.
`estimate_cost` returns the breakdown; `episode_cost` returns metered actuals
afterwards. Details in
[`plugins/craft/skills/estimate/SKILL.md`](plugins/craft/skills/estimate/SKILL.md).

## Self-hosting the connector

The server is a single stateless container:

```bash
docker run -p 8090:8090 \
  -e PUBLIC_BASE_URL=https://your-host/api/mcp \
  -e KEYCLOAK_ISSUER_URL=https://your-keycloak/realms/mossworks \
  -e STUDIO_BASE_URL=http://craft-studio:8080 \
  ghcr.io/mossworks-labs/craft-mcp:main
```

See [`deploy/k8s.yaml`](deploy/k8s.yaml) for the in-cluster manifest and
[`deploy/keycloak.md`](deploy/keycloak.md) for the one-time realm setup
(a public `craft-mcp` client + extending the studio BFF's client allow-list).

All configuration is env-driven (`server/src/config.ts`); the server stores
nothing and forwards only the caller's own Bearer token.

## Development

```bash
cd server && npm install && npm run build && npm start
# health:    GET  http://localhost:8090/health
# metadata:  GET  http://localhost:8090/.well-known/oauth-protected-resource
```

## License

MIT © Mossworks Labs LLC
