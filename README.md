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

## Setup

### The two halves, and which one is the login

The plugin and the connector do different jobs, and only one of them signs you
in:

| | What it is | What it gives you |
|---|---|---|
| **Plugin** (skills) | Instructions bundled into Claude | Claude *knows* the CRAFT workflow — script format, pacing, what a good hook looks like |
| **Connector** (MCP server) | An authenticated HTTPS endpoint | Claude can *act* on your account — read channels, submit scripts, start production |

**The connector is the login.** Adding it runs an OAuth sign-in against the
same Keycloak account you use for Studio, and the resulting token is what every
tool call carries. The plugin holds no credentials and cannot reach your
account on its own.

So: the connector alone is a working setup (Claude can do everything, it just
improvises the craft). The plugin alone is not — Claude will happily discuss
your video and then have no way to submit it. Install both; install the
connector first.

### Before you start

- A CRAFT account you can sign into at [preprod.mossworks.io](https://preprod.mossworks.io).
- The channel you want to publish to already created in Studio. The connector
  works against existing channels; it doesn't create them.

### claude.ai (web and desktop)

**1. Add the connector.**

Settings → Connectors → *Add custom connector*, and paste:

```
https://preprod.mossworks.io/api/mcp
```

Claude discovers the rest on its own — it calls the endpoint, reads the
`WWW-Authenticate` challenge that comes back, follows it to the CRAFT identity
server, and starts the sign-in. You should land on the Mossworks login page
within a second or two.

Sign in with your normal CRAFT credentials and approve the access request. If
the connector's advanced settings ask for a **client ID**, use `craft-mcp` —
most of the time you won't be asked, because the endpoint advertises it.

The connector shows as connected when it's done. Nothing is stored on our side:
the server holds no credentials of its own and forwards your token to the CRAFT
API for the life of the request.

**2. Add the plugin.**

Install the `craft` plugin from this repo (`Mossworks-Labs/craft-claude-plugin`)
through the plugins UI. This is the part that teaches Claude the workflow; it
needs no separate sign-in.

### Claude Code

```
/plugin marketplace add Mossworks-Labs/craft-claude-plugin
/plugin install craft@craft
```

One install covers both halves — the plugin bundles the connector endpoint in
[`plugins/craft/.mcp.json`](plugins/craft/.mcp.json). The browser opens for
sign-in the first time Claude actually calls a tool, not at install time, so
don't be surprised when `/plugin install` finishes without asking for anything.

`owner/repo` shorthand clones over SSH. Without a GitHub SSH key in your
ssh-agent, use the HTTPS URL instead — `/plugin marketplace add
https://github.com/Mossworks-Labs/craft-claude-plugin` — or set
`CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`.

### Check it worked

Ask Claude:

> Who am I on CRAFT, and what channels do I have?

That calls `whoami` and `list_channels`. Getting your own username and your
real channel list back means the whole chain is working — token minted, token
accepted, API reachable. If Claude answers from thin air without naming your
actual channels, the connector isn't connected.

### When sign-in doesn't work

| What you see | What it means | Fix |
|---|---|---|
| **"Client not found."** on the login page | The `craft-mcp` OAuth client is missing from the realm — nothing exists to sign you in against | Administrator: [`deploy/keycloak.md`](deploy/keycloak.md). It ships in the Pulumi realm program, so the fix is a deploy, not a console edit |
| Login succeeds, then every tool call **401s** | The token is real but the CRAFT API is rejecting its client id | Administrator: add `craft-mcp` to the studio BFF's `KEYCLOAK_ALLOWED_CLIENTS` — **append**, never replace, or you lock out the app's own users too. See [`deploy/keycloak.md`](deploy/keycloak.md) |
| Claude never reaches a login page | The endpoint URL is wrong, or the connector wasn't saved | Re-check the URL above. `curl -i https://preprod.mossworks.io/api/mcp` should return **401** with a `www-authenticate: Bearer …` header — that header is the connector working correctly, not an error |
| Tools are listed but Claude won't use them | The skills aren't loaded | Install the plugin as well, or ask for a tool by name ("use `list_channels`") |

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
