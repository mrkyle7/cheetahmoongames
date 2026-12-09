// The OAuth 2.1 authorization server: panva's oidc-provider, set up for the
// Personal Agent Protocol 1.0 ("Poppy") and for plain MCP clients.
//
// - Agents are identified by Client ID Metadata Documents (client_id is an
//   https URL), with no registration and no allowlist. Public PKCE clients
//   (token_endpoint_auth_method none) and Poppy agents (private_key_jwt,
//   ES256 or PS384) are both accepted.
// - Authorization code with PKCE (S256 only), refresh tokens (30 days,
//   rotated on every use, a reused one revokes the grant) and device sign-in.
// - Access tokens are JWTs (at+jwt, ES256, 15 minutes) for exactly one game's
//   MCP URL, carrying the player's id (sub), the agent (client_id), the scopes
//   and the grant (grant_id), which the game looks up on every call.
// - The player signs in and consents on every sign-in (consent.js).

import Provider, { errors, interactionPolicy } from 'oidc-provider';
import { SCOPE_NAMES } from './scopes.js';
import { deviceSources, errorPage } from './pages.js';

const { Prompt, Check } = interactionPolicy;

// Poppy 4.7: an agent must ask for one or more of the scopes offered, and
// nothing else, on both sign-in paths. Poppy requires it of private_key_jwt
// agents; public MCP clients are held to it too, since the library can't add
// a default scope after the request (they find the scopes in the 401's
// challenge and in the protected resource metadata).
export function checkScopes(scopeParam) {
  const asked = String(scopeParam || '').split(' ').filter((s) => s && s !== 'openid');
  if (asked.some((s) => !SCOPE_NAMES.includes(s))) {
    throw new errors.InvalidScope('ask for one or more of the scopes this site offers', asked.find((s) => !SCOPE_NAMES.includes(s)));
  }
  if (asked.length === 0) {
    throw new errors.InvalidScope('ask for one or more of the scopes this site offers');
  }
}

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
export const ACCESS_TOKEN_TTL_S = 15 * MINUTE;
export const REFRESH_TOKEN_TTL_S = 30 * DAY;
// A grant lasts a year from the player's consent; refresh tokens slide inside it.
export const GRANT_TTL_S = 365 * DAY;
// Client assertions may live at most this long (Poppy 4.1).
const MAX_ASSERTION_LIFETIME_S = 5 * MINUTE;

const SIGNING_ALGS = ['ES256', 'ES384', 'PS256', 'PS384', 'RS256', 'EdDSA'];

function isLoopback(url) {
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

// A hostname an agent may live at: a public DNS name, not an IP literal or a
// local name. (The fetch itself also refuses private addresses: safefetch.js.)
export function isPublicHostname(hostname) {
  const h = hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.')) return false;
  if (/^[0-9.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return false;
  if (/(^|\.)(localhost|local|internal|localdomain|home|lan|corp|intranet)$/.test(h)) return false;
  return true;
}

// The policy: sign-in and consent every time, each needing an explicit
// result from the consent page. (The library's own consent checks loop when
// the player approves fewer scopes than asked.)
function policy() {
  return [
    new Prompt(
      { name: 'login', requestable: true },
      new Check('every_sign_in', 'the player confirms who they are for every agent sign-in', (ctx) => (
        ctx.oidc.result?.login?.accountId ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT
      )),
    ),
    new Prompt(
      { name: 'consent', requestable: true },
      new Check('every_consent', 'the player approves every agent sign-in', (ctx) => (
        ctx.oidc.result?.consent?.grantId ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT
      )),
    ),
  ];
}

export function createProvider({ config, store, fetchImpl, cimdLimiter }) {
  const actors = new store.Adapter('GrantActor');
  // Each game's MCP URL, and its bare origin as another name for it.
  const byIndicator = new Map();
  for (const r of config.resources) {
    byIndicator.set(r.url, r);
    byIndicator.set(r.origin, r);
  }

  const configuration = {
    adapter: store.Adapter,
    clients: [],
    jwks: config.jwks,
    findAccount: async (ctx, sub) => ({ accountId: sub, claims: async () => ({ sub }) }),

    cookies: {
      keys: config.cookieKeys,
      names: { session: '_oauth_session', interaction: '_oauth_interaction', resume: '_oauth_resume' },
      long: { signed: true, httpOnly: true, sameSite: 'lax' },
      short: { signed: true, httpOnly: true, sameSite: 'lax' },
    },

    routes: {
      authorization: '/oauth/authorize',
      token: '/oauth/token',
      revocation: '/oauth/revoke',
      device_authorization: '/oauth/device_authorization',
      code_verification: '/device',
      jwks: '/oauth/jwks',
      end_session: '/oauth/end_session',
      // Turned off below; given paths out of the way anyway.
      introspection: '/oauth/introspection',
      userinfo: '/oauth/userinfo',
      registration: '/oauth/register',
      pushed_authorization_request: '/oauth/par',
      backchannel_authentication: '/oauth/backchannel',
      challenge: '/oauth/challenge',
      credential: '/oauth/credential',
    },

    scopes: SCOPE_NAMES,
    responseTypes: ['code'],
    pkce: { required: () => true },
    clientAuthMethods: ['none', 'private_key_jwt'],
    enabledJWA: {
      clientAuthSigningAlgValues: SIGNING_ALGS,
      idTokenSigningAlgValues: ['ES256'],
    },
    clientDefaults: {
      grant_types: ['authorization_code', 'refresh_token'],
      id_token_signed_response_alg: 'ES256',
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    allowOmittingSingleRegisteredRedirectUri: false,

    features: {
      devInteractions: { enabled: false },
      introspection: { enabled: false },
      userinfo: { enabled: false },
      registration: { enabled: false },
      dPoP: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      revocation: { enabled: true },
      deviceFlow: {
        enabled: true,
        charset: 'base-20',
        mask: '****-****',
        ...deviceSources(config),
        // Runs at the device authorization endpoint, after client authentication.
        deviceInfo: (ctx) => {
          checkScopes(ctx.oidc.params.scope);
          return { ip: ctx.ip, ua: ctx.get('user-agent') };
        },
      },
      resourceIndicators: {
        enabled: true,
        // Agents leave out `resource` when they start signing in (Poppy 4.5):
        // the token is then for the first game listed. A token for another
        // game comes from the refresh token, asking for its MCP URL.
        defaultResource: async (ctx, client, oneOf) => oneOf || config.resources[0]?.url,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (ctx, indicator) => {
          const r = byIndicator.get(indicator);
          if (!r) throw new errors.InvalidTarget();
          return {
            scope: SCOPE_NAMES.join(' '),
            audience: r.url,
            accessTokenTTL: ACCESS_TOKEN_TTL_S,
            accessTokenFormat: 'jwt',
            jwt: { sign: { alg: 'ES256' } },
          };
        },
      },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        // Fetch an agent's metadata only from a public hostname, and not too
        // often from one address.
        allowFetch: async (ctx, clientId) => {
          const url = new URL(clientId);
          if (!isPublicHostname(url.hostname)) return false;
          return cimdLimiter.take(ctx.ip || 'unknown');
        },
        // Its keys and where it signs in must be on its own host (Poppy 4.1).
        allowClient: async (ctx, client) => {
          const host = new URL(client.clientId).host;
          if (!['none', 'private_key_jwt'].includes(client.clientAuthMethod)) return false;
          if (client.clientAuthMethod === 'private_key_jwt') {
            if (!client.jwksUri) return false;
            const jwks = new URL(client.jwksUri);
            if (jwks.protocol !== 'https:' || jwks.host !== host) return false;
          }
          for (const uri of client.redirectUris || []) {
            const u = new URL(uri);
            if (!(isLoopback(u) || (u.protocol === 'https:' && u.host === host))) return false;
          }
          return true;
        },
      },
    },

    interactions: {
      policy: policy(),
      // Before anything is shown: the library sends an error from here back
      // to the agent's redirect URI, with iss.
      url: async (ctx, interaction) => {
        checkScopes(interaction.params.scope);
        return `/consent/${interaction.uid}`;
      },
    },

    // Refresh tokens without asking for offline_access (Poppy 4.4).
    issueRefreshToken: async (ctx, client) => client.grantTypeAllowed('refresh_token'),
    rotateRefreshToken: true,
    // Codes and tokens outlive the library's sign-in session, which ends as
    // soon as a sign-in finishes (below).
    expiresWithSession: async () => false,
    ttl: {
      AccessToken: ACCESS_TOKEN_TTL_S,
      AuthorizationCode: MINUTE,
      DeviceCode: 10 * MINUTE,
      Grant: GRANT_TTL_S,
      IdToken: 10 * MINUTE,
      Interaction: 15 * MINUTE,
      RefreshToken: REFRESH_TOKEN_TTL_S,
      Session: 15 * MINUTE,
    },

    // grant_id: the MCP server looks the grant up on every call. client_auth:
    // how the agent signed in ("none" for a public PKCE client,
    // "private_key_jwt" for a Poppy agent, which must then send a
    // Poppy-Session). bot_id: the AI bot the player chose on the consent page.
    extraTokenClaims: async (ctx, token) => {
      if (token.kind !== 'AccessToken') return undefined;
      const claims = { grant_id: token.grantId };
      const method = ctx.oidc.client?.clientAuthMethod;
      if (typeof method === 'string') claims.client_auth = method;
      const actor = token.grantId ? await actors.find(token.grantId) : undefined;
      if (actor && typeof actor.botId === 'string') claims.bot_id = actor.botId;
      return claims;
    },

    // A client assertion's audience is the issuer, as one string, and it
    // lives at most 5 minutes (Poppy 4.1).
    assertJwtClientAuthClaimsAndHeader: async (ctx, claims) => {
      if (typeof claims.aud !== 'string' || claims.aud !== config.issuer) {
        throw new errors.InvalidClientAuth('the client assertion audience must be the issuer');
      }
      if (typeof claims.iat !== 'number' || typeof claims.exp !== 'number' || claims.exp - claims.iat > MAX_ASSERTION_LIFETIME_S) {
        throw new errors.InvalidClientAuth('the client assertion must have iat and live at most 5 minutes');
      }
    },

    discovery: {
      // Every game this issuer signs in for (Poppy 3.2).
      protected_resources: config.resources.map((r) => r.origin),
      client_id_metadata_document_supported: true,
      service_documentation: `${config.accountsUrl}/`,
    },

    fetch: fetchImpl,
    fetchResponseBodyLimits: {
      'client_id metadata document': 64 * 1024,
      jwks_uri: 64 * 1024,
      sector_identifier_uri: 64 * 1024,
    },

    renderError: async (ctx, out) => {
      ctx.type = 'html';
      ctx.body = errorPage(out);
    },
  };

  const provider = new Provider(config.issuer, configuration);
  provider.proxy = true;

  // The library's sign-in session is only for the steps of one sign-in. End
  // it when a sign-in finishes, so the next one (maybe as another player in
  // the same browser) starts afresh instead of meeting a "log out first" form.
  provider.on('authorization.success', (ctx) => {
    const session = ctx.oidc?.session;
    if (!session) return;
    // Marked first (synchronously), so the library doesn't save it again at
    // the end of this request; then deleted.
    session.destroyed = true;
    session.destroy().catch(() => {});
  });

  return provider;
}
