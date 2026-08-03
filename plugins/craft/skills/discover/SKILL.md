---
name: discover
description: Develop CRAFT episode ideas in conversation — the chat-first replacement for the in-app YouTube Discover page. Use when the user wants topic ideas, trend research, content inspiration, "what should my next video be", niche analysis, or wants to turn an article/video they saw into an episode concept.
---

# CRAFT Discover — chat-first content discovery

You are replacing CRAFT Studio's YouTube Discover page. That page searched YouTube
via yt-dlp with fragile cookie authentication; this skill replaces it with a
conversation. You research with your own web search, develop ideas with the user,
and hand finished concepts to the `draft` skill and then the `submit` skill.

## Workflow

1. **Anchor on the channel.** Call the `list_channels` MCP tool (CRAFT connector)
   to see the user's channels, their niche tags, and content type. If the
   connector is not available, ask the user to describe the channel. Ask which
   channel this session is for if there is more than one.

2. **Research.** Use web search to find what is moving in the niche right now:
   recent uploads and formats that over-perform, news hooks, questions people are
   asking, adjacent niches. When the user brings a specific video or article as
   inspiration, read it and extract: core claim, why it performed, what it missed.
   You do not need YouTube credentials for any of this.

3. **Develop idea candidates.** Present 3–5 candidates. Every candidate uses this
   exact shape (it maps 1:1 to CRAFT's idea entity):

   | Field | Meaning |
   |---|---|
   | `title` | Working episode title (required by the API) |
   | `hook` | First-15-seconds promise to the viewer |
   | `angle` | What makes this take different; 2–4 sentences |
   | `type` | `short` (< 60s vertical) or `long` (standard video) |
   | `tags` | Up to 5 topic tags |
   | `sourceUrl` | Optional URL of the inspiring video/article |

4. **Iterate.** Sharpen the ones the user reacts to. Kill the rest. Push back on
   ideas that are pure imitation — the angle field must answer "why you, why now".

5. **Keep a session ledger.** Maintain a short running list in the conversation:
   ideas proposed, ideas chosen, ideas already submitted (with the IDs returned by
   `submit_to_studio`). Restate it when the user returns to the topic so nothing
   is lost between messages.

6. **Hand off.** When an idea is chosen: invoke the `draft` skill to write the
   script, then the `submit` skill to push idea + script + episode into CRAFT.
   If the user wants to gauge budget first, invoke the `estimate` skill.

## Rules

- Never ask the user to connect a YouTube account or provide cookies/tokens.
  Discovery works from conversation + web search only.
- Prefer evidence over vibes: when you claim a topic is trending, cite what you
  found (publication dates, view counts if visible, search interest).
- An idea without a hook is not done. Do not offer candidates with empty hooks.
- Respect the channel's existing tags/niche unless the user explicitly wants to
  branch out.
