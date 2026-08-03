/** craft-mcp — remote MCP server (streamable HTTP, stateless).
 *
 * Claude (claude.ai custom connector or Claude Code) speaks MCP to this
 * server; this server speaks REST to the CRAFT studio BFF with the user's own
 * Keycloak Bearer token. Auth discovery follows the MCP spec: 401 +
 * WWW-Authenticate → RFC 9728 resource metadata → Keycloak (PKCE).
 */
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from './config.js';
import { protectedResourceMetadata, requireAuth } from './auth.js';
import { buildServer } from './tools.js';

const app = express();
app.disable('x-powered-by');
// Body parsing runs only on the authenticated MCP routes — an anonymous
// caller must never be able to make us buffer and parse a large body.
const jsonBody = express.json({ limit: config.maxBodySize });

app.get('/health', (_req, res) => {
  res.json({ ok: true, name: 'craft-mcp', version: '0.1.0' });
});

// RFC 9728 protected-resource metadata. Served on every path suffix so it
// works at the apex root, behind a stripped /api/mcp prefix, and at the
// path-derived well-known location — whichever the client computes.
app.get(/^\/\.well-known\/oauth-protected-resource(\/.*)?$/, (_req, res) => {
  res.json(protectedResourceMetadata());
});

// Stateless streamable HTTP: one server+transport pair per request, bound to
// the caller's token. No sessions to expire, safe behind multiple replicas.
// Registered at /mcp and at / — behind a StripPrefix ingress route the apex
// URL https://host/api/mcp arrives here as "/".
const handleMcp: express.RequestHandler = async (req, res) => {
  const server = buildServer(req.craftAuth!.token);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
        id: null,
      });
    }
  }
};

app.post('/mcp', requireAuth, jsonBody, handleMcp);
app.post('/', requireAuth, jsonBody, handleMcp);

// Stateless mode has no server-initiated streams or sessions to manage.
for (const path of ['/mcp', '/'] as const) {
  app.get(path, (_req, res) => res.status(405).json({ error: 'Method not allowed' }));
  app.delete(path, (_req, res) => res.status(405).json({ error: 'Method not allowed' }));
}

app.listen(config.port, () => {
  console.log(
    JSON.stringify({
      msg: 'craft-mcp listening',
      port: config.port,
      publicBaseUrl: config.publicBaseUrl,
      issuer: config.keycloakIssuerUrl,
      studio: config.studioBaseUrl,
    }),
  );
});
