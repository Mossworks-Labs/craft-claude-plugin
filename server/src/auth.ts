/** OAuth resource-server gate.
 *
 * Validates Keycloak access tokens (signature via realm JWKS, issuer, expiry,
 * audience/azp allow-list) and stashes the raw token so tools can forward it
 * to the CRAFT BFFs — the server never holds credentials of its own.
 *
 * 401s carry the RFC 9728 `resource_metadata` pointer so MCP clients
 * (claude.ai custom connectors, Claude Code) can discover the authorization
 * server and run the PKCE flow unaided.
 */
import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from './config.js';

export interface CraftAuth {
  token: string;
  claims: JWTPayload & { azp?: string; typ?: string; preferred_username?: string };
}

declare module 'express-serve-static-core' {
  interface Request {
    craftAuth?: CraftAuth;
  }
}

const jwks = createRemoteJWKSet(
  new URL(`${config.keycloakIssuerUrl}/protocol/openid-connect/certs`),
);

function challenge(res: Response, error: string, description: string): void {
  res
    .status(401)
    .set(
      'WWW-Authenticate',
      `Bearer resource_metadata="${config.publicBaseUrl}/.well-known/oauth-protected-resource", ` +
        `error="${error}", error_description="${description}"`,
    )
    .json({ error, error_description: description });
}

function audienceOk(claims: CraftAuth['claims']): boolean {
  if (config.allowedAudiences.includes('*')) return true;
  const aud = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
  const candidates = new Set([...aud, ...(claims.azp ? [claims.azp] : [])]);
  // Exactly the configured allow-list — config appends the resource
  // identifier itself only when MCP_ACCEPT_RESOURCE_AUDIENCE is set.
  return config.allowedAudiences.some((a) => candidates.has(a));
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    challenge(res, 'invalid_request', 'Missing Bearer token');
    return;
  }
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: config.keycloakIssuerUrl,
      algorithms: ['RS256', 'ES256'],
    });
    const claims = payload as CraftAuth['claims'];
    // Keycloak stamps typ=Bearer on access tokens; refuse ID tokens, which
    // are not API credentials even though they verify against the same JWKS.
    if (claims.typ !== undefined && claims.typ !== 'Bearer') {
      challenge(res, 'invalid_token', `Expected an access token (typ=Bearer), got typ=${String(claims.typ)}`);
      return;
    }
    if (!audienceOk(claims)) {
      challenge(
        res,
        'invalid_token',
        `Token audience/azp not in allow-list (${config.allowedAudiences.join(', ')})`,
      );
      return;
    }
    req.craftAuth = { token, claims };
    next();
  } catch (err) {
    challenge(res, 'invalid_token', err instanceof Error ? err.message : String(err));
  }
}

/** RFC 9728 protected-resource metadata document. */
export function protectedResourceMetadata(): Record<string, unknown> {
  return {
    resource: config.publicBaseUrl,
    authorization_servers: [config.keycloakIssuerUrl],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'profile', 'email'],
    resource_name: 'CRAFT Studio MCP',
    resource_documentation: 'https://github.com/Mossworks-Labs/craft-claude-plugin',
  };
}
