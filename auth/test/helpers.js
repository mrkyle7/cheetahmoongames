// A whole auth service in memory, with a fake browser (a cookie jar over
// node:http), fake agents (their client_id metadata documents and keys) and
// fake accounts (login cookies signed with a throwaway key, and Bartenders'
// /userDetails).

import crypto from 'node:crypto';
import http from 'node:http';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createApp } from '../src/app.js';
import { createAccounts } from '../src/accounts.js';
import { loadConfig } from '../src/config.js';
import { createMemoryStore, createPgStore } from '../src/store.js';

export const ISSUER = 'https://auth.cheetahmoongames.com';
export const HOST = 'auth.cheetahmoongames.com';
export const ACCOUNTS = 'https://cheetahmoongames.com';
export const BARTENDERS = 'https://bartenders.cheetahmoongames.com';
export const MCP = `${BARTENDERS}/mcp`;
export const KID = '11111111-2222-4333-8444-555555555555';

export const PLAYER = { id: '0b0b0b0b-1111-4222-8333-444444444444', name: 'Ada Lovelace' };
export const OTHER = { id: '0c0c0c0c-1111-4222-8333-444444444444', name: 'Bob' };
export const CHILD = { id: '0d0d0d0d-1111-4222-8333-444444444444', name: 'Kid' };

const loginKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

export function loginCookie(player, extra = {}) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({ id: player.id, sub: player.name, exp: Math.floor(Date.now() / 1000) + 3600, ...extra })).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claims}`), loginKeys.privateKey).toString('base64url');
  return `${header}.${claims}.${sig}`;
}

export async function signingJwks() {
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const jwk = await exportJWK(privateKey);
  return { keys: [{ ...jwk, kid: 'test-key-1' }] };
}

// An agent on the internet: its metadata document and, for a Poppy agent,
// its keys.
export async function makeAgent(host, { kind = 'poppy', name = 'Test Agent', extra = {} } = {}) {
  const clientId = `https://${host}/oauth/client.json`;
  const agent = { host, clientId, kind, name };
  const meta = {
    client_id: clientId,
    client_name: name,
    redirect_uris: [`https://${host}/callback`],
    grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    response_types: ['code'],
    token_endpoint_auth_method: kind === 'poppy' ? 'private_key_jwt' : 'none',
    ...extra,
  };
  if (kind === 'poppy') {
    const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
    agent.privateKey = privateKey;
    agent.kid = 'agent-key-1';
    agent.jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: agent.kid, alg: 'ES256', use: 'sig' }] };
    meta.jwks_uri = extra.jwks_uri ?? `https://${host}/oauth/jwks.json`;
    meta.token_endpoint_auth_signing_alg = 'ES256';
  }
  agent.meta = meta;
  agent.redirectUri = meta.redirect_uris[0];
  agent.assertion = (overrides = {}) => new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: agent.kid })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(overrides.aud ?? ISSUER)
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .setExpirationTime(overrides.exp ?? '2m')
    .sign(agent.privateKey);
  return agent;
}

export function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export async function startService({ env = {}, agents = [], users = {} } = {}) {
  const jwks = await signingJwks();
  const config = loadConfig({
    ISSUER,
    ACCOUNTS_URL: ACCOUNTS,
    BARTENDERS_URL: BARTENDERS,
    OAUTH_RESOURCES: JSON.stringify([{ url: MCP, name: 'Bartenders of Corfu' }]),
    OAUTH_JWKS: JSON.stringify(jwks),
    OAUTH_COOKIE_KEYS: JSON.stringify(['a'.repeat(40), 'b'.repeat(40)]),
    OAUTH_MEMORY_STORE: 'true',
    POPPY_ENABLED: 'true',
    ...env,
  });
  // OAUTH_TEST_DATABASE_URL: run against a real oauth.artifacts instead.
  let pool = null;
  let store = createMemoryStore();
  if (process.env.OAUTH_TEST_DATABASE_URL) {
    const pg = (await import('pg')).default;
    pool = new pg.Pool({ connectionString: process.env.OAUTH_TEST_DATABASE_URL });
    store = createPgStore(pool);
  }
  const fetches = [];

  // The internet, as the service sees it.
  async function fetchImpl(url, options = {}) {
    fetches.push(url);
    const u = new URL(url);
    for (const agent of agents) {
      if (url === agent.clientId) return jsonResponse(agent.meta);
      if (agent.meta.jwks_uri && url === agent.meta.jwks_uri) return jsonResponse(agent.jwks);
    }
    if (url === `${ACCOUNTS}/api/account/keys/${KID}`) {
      return jsonResponse({ kid: KID, alg: 'RS256', pem: loginKeys.publicKey.export({ type: 'spki', format: 'pem' }) });
    }
    if (url === `${BARTENDERS}/userDetails`) {
      const cookie = String(new Headers(options.headers).get('cookie') || '').replace(/^userjwt=/, '');
      const claims = JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url').toString());
      const user = users[claims.id];
      if (!user) return jsonResponse({ error: 'Not signed in' }, 401);
      const { bots, ...details } = user;
      return jsonResponse({ id: claims.id, username: claims.sub, ...details });
    }
    if (url === `${BARTENDERS}/v1/ai-bots`) {
      const cookie = String(new Headers(options.headers).get('cookie') || '').replace(/^userjwt=/, '');
      const claims = JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url').toString());
      const user = users[claims.id];
      if (!user) return jsonResponse({ error: 'Authentication required' }, 401);
      if (user.bots === 'down') return new Response('nope', { status: 502 });
      return jsonResponse({ bots: (user.bots || []).map((b) => ({ ...b, tokens: [{ id: 'secret-ish' }] })), scopes: {} });
    }
    return new Response('not found', { status: 404, statusText: u.pathname });
  }

  const accounts = createAccounts({ ...config, fetchImpl });
  const app = createApp({ config, store, accounts, fetchImpl });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;

  return {
    config, store, fetches, port, app,
    provider: app.locals.provider,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await pool?.end();
    },
    browser: () => new Browser(port),
  };
}

// A browser: follows nothing by itself, keeps cookies by name, and speaks to
// the service as if through Cloud Run's proxy (https, the real host).
export class Browser {
  constructor(port) {
    this.port = port;
    this.cookies = new Map();
  }

  setLogin(cookie) {
    if (cookie) this.cookies.set('userjwt', cookie);
    else this.cookies.delete('userjwt');
  }

  request(method, target, { body, headers = {}, form } = {}) {
    const url = new URL(target, ISSUER);
    let payload;
    const h = { 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, host: HOST, ...headers };
    if (form) {
      payload = new URLSearchParams(form).toString();
      h['content-type'] = 'application/x-www-form-urlencoded';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      h['content-type'] = 'application/json';
    }
    if (payload !== undefined) h['content-length'] = Buffer.byteLength(payload);
    if (this.cookies.size) h.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: this.port, method, path: url.pathname + url.search, headers: h }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          for (const c of res.headers['set-cookie'] || []) {
            const [pair, ...attrs] = c.split(';');
            const eq = pair.indexOf('=');
            const name = pair.slice(0, eq).trim();
            const value = pair.slice(eq + 1).trim();
            const expired = attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a.trim())) || value === '';
            if (expired) this.cookies.delete(name);
            else this.cookies.set(name, value);
          }
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try { json = JSON.parse(text); } catch { /* not JSON */ }
          resolve({ status: res.statusCode, headers: res.headers, text, json, location: res.headers.location });
        });
      });
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  get(target, opts) { return this.request('GET', target, opts); }

  post(target, opts) { return this.request('POST', target, opts); }
}

// An agent's token endpoint call (no browser cookies).
export async function tokenRequest(svc, agent, params, { assertion } = {}) {
  const form = { client_id: agent.clientId, ...params };
  if (agent.kind === 'poppy') {
    form.client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
    form.client_assertion = assertion ?? await agent.assertion();
  }
  return new Browser(svc.port).post('/oauth/token', { form });
}

// The sign-in up to the consent page: the agent's authorization URL opened
// in the browser. Returns the interaction uid.
export async function startSignIn(browser, agent, { scope = 'games:read games:play', challenge, extra = {} } = {}) {
  const params = new URLSearchParams({
    client_id: agent.clientId,
    response_type: 'code',
    redirect_uri: agent.redirectUri,
    scope,
    state: 'state-1',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'consent',
    ...extra,
  });
  const r = await browser.get(`/oauth/authorize?${params}`);
  return r;
}

export function uidFrom(location) {
  const m = /\/consent\/([A-Za-z0-9_-]+)$/.exec(new URL(location, ISSUER).pathname);
  return m && m[1];
}

// Approve on the consent page and follow back to the agent: the redirect.
export async function approve(browser, uid, scopes, extra = {}) {
  const r = await browser.post(`/consent/${uid}/approve`, { body: { scopes, ...extra }, headers: { origin: ISSUER } });
  if (r.status !== 200) return { approveResponse: r };
  const back = await browser.get(r.json.redirectTo);
  return { approveResponse: r, back, redirect: back.location ? new URL(back.location, ISSUER) : null };
}

export function decodeJwt(token) {
  const [h, p] = token.split('.');
  return { header: JSON.parse(Buffer.from(h, 'base64url')), claims: JSON.parse(Buffer.from(p, 'base64url')) };
}
