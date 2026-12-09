# auth.cheetahmoongames.com: agent sign-in

Lets AI agents (Meta's Muse, Claude, any MCP client) sign a player in and use
the games' MCP servers without a hand-made token. One OAuth 2.1 issuer,
`https://auth.cheetahmoongames.com`, for every game, following the
[Personal Agent Protocol 1.0](https://personalagentprotocol.org/docs/1.0/spec)
("Poppy"). Games' personal access tokens keep working as before.

**It is dark.** Everything switches on with one Terraform variable,
`poppy_enabled` in `terraform/auth.tf`: this service's discovery documents
(404 until then), and Bartenders' `/mcp` OAuth path and its discovery
documents (`OAUTH_ENABLED` and `POPPY_ENABLED`, set in `terraform/bartenders.tf`).
A game takes these tokens only once it's listed in `oauth_resources`
(Bartenders is).

```sh
cd auth
npm ci
npm test                         # the real provider end to end, in memory
OAUTH_MEMORY_STORE=true npm start   # answers 503 without keys: see "Settings"
```

## How it fits together

| Part | Where |
| --- | --- |
| Authorization server: panva's [`oidc-provider`](https://github.com/panva/node-oidc-provider) in Express | `src/provider.js`, `src/app.js` |
| Consent page and its API, Connected agents API | `public/consent.html`, `src/consent.js` |
| Device sign-in pages, error page | `src/pages.js` |
| Who's signing in: the shared `userjwt` login cookie, then Bartenders' `/userDetails` | `src/accounts.js` |
| Storage: `oauth.artifacts` in Bartenders' database, as role `oauth_server` | `src/store.js`; the table: bartenders-of-corfu `supabase/migrations/20261210000001_oauth_storage.sql` |
| Scopes and their Poppy hints | `src/scopes.js` |
| Connected agents on the account page | `site/public/profile.html` |
| Cloud Run service, domain, secrets | `terraform/auth.tf` |

- **Agents** are identified by Client ID Metadata Documents (`client_id` is
  an https URL): no registration, no allowlist. Public PKCE clients
  (`token_endpoint_auth_method: none`) and Poppy agents (`private_key_jwt`,
  ES256 or PS384, `aud` exactly the issuer, at most 5 minutes) both work. An
  agent's keys and redirect URIs must be on its own host. Its metadata is
  fetched only from public hostnames, https, no redirects, 64 KB, 5 s, never
  from a private address, and at most 30 fetches a minute per address.
  `oauth_verified_agents` gives a Verified badge and logo, never a gate.
- **Sign-in**: authorization code with PKCE (S256 only), or device sign-in
  (`/device`, for agents like Muse where a browser redirect is clumsy;
  opening the link approves nothing). The redirect carries `iss`.
- **Consent every time.** The player is the shared login cookie's; Bartenders
  confirms they may connect (not signed out, blocked, deleted, or a child
  account). The page shows the agent's host first, then what it calls itself.
  The player may approve fewer scopes. The server takes only a non-empty
  subset of what was asked, from this service's own Origin, with the
  library's interaction cookie. A new consent replaces the player's old grant
  to that agent: one grant per player and agent.
- **Tokens**: access tokens are JWTs (`typ: at+jwt`, ES256, 15 minutes) for
  exactly one game's MCP URL (`aud`), with `sub` (the player's account id),
  `client_id`, `scope` and `grant_id`. A game checks them with the issuer's
  keys (`/oauth/jwks`) and looks the grant up on every call, so Disconnect is
  instant. Refresh tokens last 30 days, rotate on every use, and a reused one
  revokes the whole grant. A grant lasts a year from consent. No DPoP.
- **Resources**: agents leave out `resource` at sign-in, and get a token for
  the first game listed. Each game's MCP URL, or its bare origin, can then be
  asked for at the token endpoint; anything else is `invalid_target`.
- **Turned off**: introspection, userinfo, dynamic registration, PAR,
  logout, dev interactions, DPoP.
- **Rate limits** here are per address. Per grant, agent, Poppy session and
  player limits are each game's MCP server's.

## Endpoints

| Path | What |
| --- | --- |
| `/.well-known/oauth-authorization-server` (and `/openid-configuration`) | The issuer's metadata (RFC 8414), with `protected_resources`. 404 while `POPPY_ENABLED` is off. CORS `*`. |
| `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, `/oauth/device_authorization`, `/oauth/jwks` | OAuth |
| `/device` | Type the code an agent shows |
| `/consent/<uid>` | The consent page; `/details`, `/approve`, `/deny` under it |
| `/api/account/agents`, `/api/account/agents/<grant id>` | Connected agents (GET, DELETE), for `cheetahmoongames.com/profile` (CORS with credentials from there only) |
| `/health` | Always 200 |

## Settings

Plain settings come from `terraform/auth.tf`. Secrets are Secret Manager
secrets made by Terraform as `not-set`; until every one is filled in the
service answers 503 everywhere but `/health`, and keeps running.

| Variable | What |
| --- | --- |
| `ISSUER`, `ACCOUNTS_URL`, `BARTENDERS_URL` | The issuer, the home page, Bartenders |
| `KEYS_SUPABASE_URL`, `KEYS_SUPABASE_KEY` | Read login keys from Bartenders' `public_keys` (not secret) |
| `POPPY_ENABLED` | `true` turns the discovery documents on |
| `OAUTH_RESOURCES` | JSON list of `{url, name}`: each game's MCP URL |
| `OAUTH_VERIFIED_AGENTS` | JSON map of host to `{name, logo}` |
| `OAUTH_JWKS` (secret) | Private ES256 key(s) that sign access tokens |
| `OAUTH_COOKIE_KEYS` (secret) | Keys that sign this service's own cookies |
| `OAUTH_DATABASE_URL` (secret) | Postgres connection string for role `oauth_server` |
| `OAUTH_DATABASE_CA` (secret) | Supabase's CA certificate, to check the database's certificate |

Nothing logs a setting's value; a bad one is reported by name only.

## Owner steps

Once, after the Bartenders migration has run and this service is deployed:

1. **Database role.** In the Bartenders Supabase project's SQL editor:
   `ALTER ROLE oauth_server PASSWORD '<a long random password>';`
2. **Connection string.** Project Settings, Database, Connection string,
   the pooler in **Session** mode, with user `oauth_server.<project ref>`
   and that password. Leave `sslmode` out of it (the service sets TLS
   itself). Then:
   `printf '%s' '<connection string>' | gcloud secrets versions add auth-oauth-database-url --data-file=- --project bartenders-464918`
3. **CA certificate.** Project Settings, Database, SSL Configuration,
   Download certificate, then:
   `gcloud secrets versions add auth-oauth-database-ca --data-file=prod-ca-2021.crt --project bartenders-464918`
4. **Keys**, straight from the script into Secret Manager (never to disk):

   ```sh
   cd auth
   node scripts/make-keys.js jwks | gcloud secrets versions add auth-oauth-jwks --data-file=- --project bartenders-464918
   node scripts/make-keys.js cookies | gcloud secrets versions add auth-oauth-cookie-keys --data-file=- --project bartenders-464918
   ```

5. **Restart** the service so it reads them: re-run this repo's latest
   Deploy on master, or
   `gcloud run services update auth --region us-east1 --project bartenders-464918 --update-labels=secrets=$(date +%s)`.
   `https://auth.cheetahmoongames.com/oauth/jwks` then answers with a key.

6. **Switch on**, last: change `poppy_enabled`'s default to `true` in
   `terraform/auth.tf` and merge. Terraform sets the flags on both services. To switch off, set it
   back.

## Scopes an agent must ask for

Poppy 4.7: an agent asks for one or more of `games:read` and `games:play`,
and nothing else, or gets `invalid_scope`. Direct sign-in checks it before
any page (`interactions.url`, so the error goes back to the agent's redirect
URI with `iss`); device sign-in checks it at the device authorization
endpoint, after client authentication (`deviceFlow.deviceInfo`). Poppy only
requires this of `private_key_jwt` agents; public MCP clients are held to it
too, because the library can't add a default scope after the request, and
they can read the scopes from the game's 401 challenge and its protected
resource metadata.

## Playing as an AI bot

A resource with `bots: true` in `oauth_resources` (Bartenders) never lets an
agent play as the player: the consent page lists the player's own active AI
bots (asked of Bartenders' `/v1/ai-bots` with their login cookie, ids and
names only), the player picks one, approve asks Bartenders again and refuses
any other id, and the choice is kept beside the grant (a `GrantActor` row,
deleted with it). Access tokens then carry `bot_id`, plus `client_auth`
(`none` or `private_key_jwt`: Bartenders asks a `private_key_jwt` agent for a
Poppy-Session). Bartenders checks the bot is still the player's on every call.
A player with no bots is sent to make one first.

## Memory

About 80 MB at start and 90 MB after a burst of sign-ins (measured with
`process.memoryUsage().rss`, including the test client). The service has the
games' default 512Mi.
