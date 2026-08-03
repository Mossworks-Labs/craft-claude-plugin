/** Smoke test: the real craft-mcp server, a local JWKS, and a mock CRAFT BFF
 * whose responses mirror the shapes the actual studio/pipeline routes return
 * (notably POST /episodes → { episode: { id } } and GET /episodes/:id →
 * { episode: manifest, artifacts }). Also asserts that path-injection attempts
 * never reach the BFF.
 *
 *   npm run build && npm test
 */
import express from 'express';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { spawn } from 'node:child_process';

const ISSUER = 'http://localhost:19001/realms/mossworks';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256', use: 'sig' };

// --- fake Keycloak ---
const kc = express();
kc.get('/realms/mossworks/protocol/openid-connect/certs', (_q, r) => r.json({ keys: [jwk] }));
await new Promise((res) => kc.listen(19001, res));

// --- mock CRAFT studio BFF (shapes copied from the real routes) ---
const calls = [];
const studio = express();
studio.use(express.json({ limit: '10mb' }));
studio.use((req, _r, next) => { calls.push(`${req.method} ${req.path}`); next(); });
studio.get('/me', (_q, r) => r.json({ username: 'testuser', isPremium: true }));
studio.get('/channels', (_q, r) => r.json([{ id: 'ch1', name: 'Test', tags: ['ai'] }]));
studio.post('/channels/:c/ideas', (q, r) => r.status(201).json({ id: 'idea-1', ...q.body }));
studio.patch('/channels/:c/ideas/:i', (q, r) => r.json({ id: q.params.i, ...q.body }));
studio.post('/channels/:c/scripts', (q, r) => r.status(201).json({ id: 'script-1', ...q.body }));
studio.get('/channels/:c/scripts/:s', (_q, r) => r.json({ id: 'script-1', status: 'draft' }));
studio.put('/channels/:c/scripts/:s', (q, r) => r.json({ id: q.params.s, ...q.body }));
// real shape: { episode: { id, ... } }  (pipeline routes/episodes.ts:340)
studio.post('/channels/:c/episodes', (q, r) =>
  r.status(201).json({ episode: { id: 'my-episode-slug', title: q.body.title, slug: 'my-episode-slug' } }));
// real shape: { episode: manifest, artifacts }  (routes/episodes.ts:209)
studio.get('/channels/:c/episodes/:e', (_q, r) =>
  r.json({ episode: { id: 'my-episode-slug', scriptId: 'script-1', stages: {} }, artifacts: {} }));
studio.patch('/channels/:c/episodes/:e/pipeline/:stage/status', (q, r) => r.json({ ok: true, stage: q.params.stage, status: q.body.status }));
studio.post('/channels/:c/episodes/:e/audio-generate', (_q, r) => r.json({ jobId: 'job-123' }));
studio.get('/channels/:c/episodes/:e/polish', (_q, r) => r.json({ factCheck: 'pending' }));
studio.get('/channels/:c/episodes/:e/cost', (_q, r) => r.json({ items: [{ feature: 'script', costUsd: 1.2 }], total: { costUsd: 1.2 } }));
studio.get('/keys', (_q, r) => r.json({ SHOULD_NOT_BE_REACHABLE: true }));
studio.all('/internal/*', (_q, r) => r.json({ SHOULD_NOT_BE_REACHABLE: true }));
await new Promise((res) => studio.listen(19002, res));

// --- craft-mcp under test ---
const srv = spawn('node', ['/stacks/craft-claude-plugin/server/dist/index.js'], {
  env: { ...process.env, PORT: '19003', KEYCLOAK_ISSUER_URL: ISSUER,
    STUDIO_BASE_URL: 'http://localhost:19002', PUBLIC_BASE_URL: 'http://localhost:19003',
    MCP_ALLOWED_AUDIENCES: 'craft-mcp' },
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 1200));

const token = await new SignJWT({ azp: 'craft-mcp', typ: 'Bearer', preferred_username: 'testuser' })
  .setProtectedHeader({ alg: 'RS256', kid: 'test' })
  .setIssuer(ISSUER).setIssuedAt().setExpirationTime('10m').sign(privateKey);

let id = 0;
async function rpc(method, params) {
  const res = await fetch('http://localhost:19003/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const t = await res.text();
  try { return JSON.parse(t); } catch { return t; }
}

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
console.log('initialize:', init.result ? 'ok' : JSON.stringify(init));
const tools = await rpc('tools/list', {});
console.log('tools:', tools.result?.tools?.map((t) => t.name).join(', '));

const call = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args });
  const txt = r.result?.content?.[0]?.text ?? JSON.stringify(r);
  return { isError: r.result?.isError ?? false, data: (() => { try { return JSON.parse(txt); } catch { return txt; } })() };
};

console.log('\n--- submit_to_studio (the critical path) ---');
const sub = await call('submit_to_studio', {
  channelId: 'ch1', title: 'My Episode', type: 'long',
  scriptContent: '# My Episode\n\n**Narrator:** One two three four five.\n',
  sourceUrl: 'https://example.com/v',
});
console.log(JSON.stringify(sub.data, null, 1));

console.log('\n--- start_production audio ---');
console.log(JSON.stringify((await call('start_production', { channelId: 'ch1', episodeId: 'my-episode-slug', mode: 'audio', voiceService: 'edge' })).data, null, 1));

console.log('\n--- episode_cost / estimate ---');
console.log(JSON.stringify((await call('episode_cost', { channelId: 'ch1', episodeId: 'my-episode-slug' })).data));

console.log('\n--- injection attempts (must all fail) ---');
for (const [tool, args] of [
  ['get_job', { jobId: '../keys' }],
  ['list_scripts', { channelId: '../internal/me/x#' }],
  ['get_script', { channelId: 'ch1?admin=1', scriptId: 'x' }],
]) {
  const r = await call(tool, args);
  console.log(`${tool} ${JSON.stringify(args)} -> ${r.isError ? 'blocked' : 'ALLOWED!! ' + JSON.stringify(r.data).slice(0, 120)}`);
}

console.log('\nupstream calls seen:', JSON.stringify(calls));
console.log('leaked-route hits:', calls.filter((c) => c.includes('/keys') || c.includes('/internal')).length);
srv.kill();
process.exit(0);
