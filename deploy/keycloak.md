# Keycloak setup for the CRAFT connector

The connector authenticates users against the existing CRAFT realm. One new
**public** OAuth client is needed, plus one env change on the studio BFF.

## 1. Create the `craft-mcp` client (realm `mossworks`)

Admin console → Clients → Create:

| Setting | Value |
|---|---|
| Client ID | `craft-mcp` |
| Client authentication | **Off** (public client — PKCE instead of a secret) |
| Standard flow | On |
| Direct access grants | Off |
| Valid redirect URIs | `https://claude.ai/api/mcp/auth_callback`, `http://localhost/callback`, `http://127.0.0.1/callback` |
| Advanced → PKCE Code Challenge Method | `S256` |

The two loopback URIs cover Claude Code's local OAuth flow (it uses an
ephemeral port; Keycloak matches loopback redirect URIs port-agnostically).

Equivalent `kcadm` one-liner:

```bash
kcadm.sh create clients -r mossworks \
  -s clientId=craft-mcp -s publicClient=true -s standardFlowEnabled=true \
  -s directAccessGrantsEnabled=false \
  -s 'redirectUris=["https://claude.ai/api/mcp/auth_callback","http://localhost/callback","http://127.0.0.1/callback"]' \
  -s 'attributes={"pkce.code.challenge.method":"S256"}'
```

For the Pulumi-managed preprod realm (`infra/sso`), add the client to the realm
program instead so it survives reconciliation.

## 2. Allow craft-mcp tokens at the studio BFF

The studio BFF's Bearer path checks the token's `azp`/`aud` against
`KEYCLOAK_ALLOWED_CLIENTS` (default `studio,marketplace,mobile`). Extend it:

```bash
kubectl -n mossworks set env deploy/craft-studio \
  KEYCLOAK_ALLOWED_CLIENTS=studio,marketplace,mobile,craft-mcp
```

(Or set it via helm values so it survives redeploys.)

> Note: verify the deployment's Keycloak issuer matches this server's
> `KEYCLOAK_ISSUER_URL` — the BFF verifies tokens against the same realm JWKS.

## 3. Optional: audience mapper

Strict deployments can set `MCP_ALLOWED_AUDIENCES=craft-mcp` (the default) and
add a client scope with an **Audience** mapper (included client audience:
`craft-mcp`) as a default scope of the `craft-mcp` client, so tokens carry
`aud=craft-mcp` explicitly. Without the mapper, validation falls back to
`azp=craft-mcp`, which Keycloak sets automatically.

## Alternative: Dynamic Client Registration

claude.ai can also register its own client automatically if the realm enables
anonymous DCR (Realm settings → Client registration). That avoids step 1 but
means every connected user creates a Keycloak client, and the studio BFF's
azp allow-list won't match those generated client ids — you would need the
audience-mapper approach applied realm-wide. The static `craft-mcp` client is
simpler and is the supported path: users paste the client ID under
**Advanced settings** when adding the connector only if claude.ai does not
discover it automatically.
