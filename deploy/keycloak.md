# Keycloak setup for the CRAFT connector

The connector authenticates users against the existing CRAFT realm. One new
**public** OAuth client is needed, plus one env change on the studio BFF.

> **Neither step is optional.** Until a `craft-mcp` client exists, no client
> capable of the connector's OAuth flow is in the realm: the per-environment SPA
> client (`craft-studio-stage-us`) is confidential and its redirect URIs don't
> include `claude.ai`, so it cannot stand in. Verify with:
>
> ```bash
> curl -s -o /dev/null -w '%{http_code}\n' \
>   "https://<keycloak-host>/realms/<realm>/protocol/openid-connect/auth?client_id=craft-mcp&response_type=code&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback"
> ```
>
> `200` (the login form) means the client exists. `400` — body `Client not
> found` — means it doesn't.

## 1. Create the `craft-mcp` client (realm `mossworks`)

**The Pulumi realm program (`infra/sso/src/keycloak.ts`) creates this client**,
along with an audience mapper that stamps `aud: craft-mcp` on the access token.
For preprod and prod the step is therefore a deploy, not a console edit:

```bash
cd infra/sso && pulumi up --stack preprod
```

Do **not** create it by hand on a Pulumi-managed realm. It isn't only that
console edits get reverted — Pulumi doesn't adopt a resource it didn't create,
so a hand-made `craft-mcp` makes the next `pulumi up` fail on a client-already-
exists conflict until someone imports it.

The console and `kcadm` forms below are for realms that aren't under IaC, and
as a reference for what the program creates.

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
`KEYCLOAK_ALLOWED_CLIENTS` (application default `studio,marketplace,mobile`).
Until `craft-mcp` is in that list the BFF rejects every connector call with a
401, so this step is not optional.

> ⚠️ **Append to this list — never replace it.** It must keep whatever client
> your own SPA tokens carry, or you lock every user out of the app, not just
> the connector. On preprod that is `craft-studio-stage-us`. Read the current
> value first:
>
> ```bash
> kubectl -n mossworks get deploy craft-studio \
>   -o jsonpath='{range .spec.template.spec.containers[0].env[?(@.name=="KEYCLOAK_ALLOWED_CLIENTS")]}{.value}{end}'
> ```

Preferred — set it in the api chart's values so it survives a redeploy:

```yaml
auth:
  keycloak:
    allowedClients: [studio, marketplace, mobile, craft-studio-stage-us, craft-mcp]
```

Or imperatively, for a quick trial:

```bash
kubectl -n mossworks set env deploy/craft-studio \
  KEYCLOAK_ALLOWED_CLIENTS=studio,marketplace,mobile,craft-studio-stage-us,craft-mcp
```

> **The two forms don't compose.** The helm value renders into the `craft-config`
> ConfigMap, which reaches the pod via `envFrom`; a `kubectl set env` writes a
> container-level `env` entry, and container `env` always wins over `envFrom`.
> So if you set it imperatively first, the helm value silently does nothing
> until you clear the override:
>
> ```bash
> kubectl -n mossworks set env deploy/craft-studio KEYCLOAK_ALLOWED_CLIENTS-
> ```

> **Check what your realm actually stamps as `azp` before assuming the default
> works.** Preprod's per-environment SPA client is `craft-studio-stage-us`, and
> because the realm program adds no audience mapper, tokens minted for the app
> carry that as `azp` with `aud: account` — so they were being rejected by the
> Bearer path even before this connector existed. Whatever client ids your
> tokens actually carry have to appear in this list (and, correspondingly, in
> the server's `MCP_ALLOWED_AUDIENCES`).

> Verify the deployment's Keycloak issuer matches this server's
> `KEYCLOAK_ISSUER_URL` — the BFF verifies tokens against the same realm JWKS.

## 3. Optional: audience mapper

Strict deployments can set `MCP_ALLOWED_AUDIENCES=craft-mcp` (the default) and
add a client scope with an **Audience** mapper (included client audience:
`craft-mcp`) as a default scope of the `craft-mcp` client, so tokens carry
`aud=craft-mcp` explicitly. Without the mapper, validation falls back to
`azp=craft-mcp`, which Keycloak sets automatically.

## Why Dynamic Client Registration is not a fallback

Keycloak advertises a `registration_endpoint` in its OIDC discovery document,
which makes it look as though claude.ai could register its own client and skip
step 1 entirely. It can't, on a default realm — the built-in **Trusted Hosts**
client-registration policy rejects anonymous registration:

```console
$ curl -X POST https://login-preprod.mossworks.io/realms/mossworks/clients-registrations/openid-connect \
    -H 'content-type: application/json' -d '{"client_name":"probe", …}'
{"error":"insufficient_scope","error_description":"Policy 'Trusted Hosts' rejected request
 to client-registration service. Details: Host not trusted."}
```

Relaxing that policy would also be the wrong trade: every connected user would
mint their own Keycloak client with an unpredictable id, and the studio BFF
matches on `azp`, so the allow-list in step 2 could never be written. You would
have to push every deployment onto realm-wide audience mapping to compensate.

The static `craft-mcp` client is the supported path. Users only need to paste
the client ID under **Advanced settings** in the rare case claude.ai doesn't
pick it up from the endpoint's metadata.
