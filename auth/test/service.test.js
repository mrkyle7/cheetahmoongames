// Settings, discovery and the store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as h from './helpers.js';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createMemoryStore, createPgStore } from '../src/store.js';
import { createSafeFetch } from '../src/safefetch.js';
import { isPublicHostname } from '../src/provider.js';
import { createLimiter } from '../src/limits.js';

const SECRET_JWKS = '{"keys":[{"kty":"EC","crv":"P-256","d":"SECRET-PART","x":"a","y":"b"}'; // broken JSON

test('a missing or broken key: 503 everywhere but /health, and the problem never quotes the secret', async () => {
  const config = loadConfig({ OAUTH_JWKS: SECRET_JWKS, OAUTH_COOKIE_KEYS: 'short', OAUTH_DATABASE_URL: 'postgres://u:pw@db/x' });
  assert.ok(config.problems.length >= 2);
  assert.ok(config.problems.every((p) => !p.includes('SECRET-PART') && !p.includes('short') && !p.includes('pw@')), config.problems.join('; '));
  const app = createApp({ config, store: createMemoryStore(), accounts: {} });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const b = new h.Browser(server.address().port);
    assert.equal((await b.get('/health')).status, 200);
    for (const path of ['/oauth/token', '/.well-known/oauth-authorization-server', '/consent/abcdefghijkl', '/api/account/agents']) {
      assert.equal((await b.get(path)).status, 503, path);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Terraform\'s not-set placeholder counts as missing', () => {
  const config = loadConfig({ OAUTH_JWKS: 'not-set', OAUTH_COOKIE_KEYS: 'not-set', OAUTH_DATABASE_URL: 'not-set' });
  assert.deepEqual(config.problems.map((p) => p.split(':')[0]).sort(), ['OAUTH_COOKIE_KEYS', 'OAUTH_DATABASE_URL', 'OAUTH_JWKS']);
});

test('resources must be https MCP URLs with a path', () => {
  assert.ok(loadConfig({ OAUTH_RESOURCES: 'http://x.example/mcp' }).problems.some((p) => p.startsWith('OAUTH_RESOURCES')));
  assert.ok(loadConfig({ OAUTH_RESOURCES: 'https://x.example' }).problems.some((p) => p.startsWith('OAUTH_RESOURCES')));
  assert.deepEqual(loadConfig({ OAUTH_RESOURCES: 'https://x.example/mcp' }).resources, [{ url: 'https://x.example/mcp', origin: 'https://x.example', name: 'x.example', bots: false }]);
  assert.equal(loadConfig({ OAUTH_RESOURCES: JSON.stringify([{ url: 'https://x.example/mcp', bots: true }]) }).resources[0].bots, true);
});

test('discovery is 404 while POPPY_ENABLED is off', async () => {
  const svc = await h.startService({ env: { POPPY_ENABLED: 'false' } });
  try {
    const b = svc.browser();
    for (const p of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
      assert.equal((await b.get(p)).status, 404, p);
    }
  } finally {
    await svc.close();
  }
});

test("the issuer's metadata has what Poppy needs (3.2), with CORS *", async () => {
  const svc = await h.startService();
  try {
    const r = await svc.browser().get('/.well-known/oauth-authorization-server');
    assert.equal(r.status, 200);
    assert.equal(r.headers['access-control-allow-origin'], '*');
    const m = r.json;
    assert.equal(m.issuer, h.ISSUER);
    assert.deepEqual(m.protected_resources, [h.BARTENDERS]);
    assert.equal(m.client_id_metadata_document_supported, true);
    assert.equal(m.token_endpoint, `${h.ISSUER}/oauth/token`);
    assert.equal(m.authorization_endpoint, `${h.ISSUER}/oauth/authorize`);
    assert.equal(m.revocation_endpoint, `${h.ISSUER}/oauth/revoke`);
    assert.equal(m.device_authorization_endpoint, `${h.ISSUER}/oauth/device_authorization`);
    assert.equal(m.authorization_response_iss_parameter_supported, true);
    assert.deepEqual(m.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(m.response_types_supported, ['code']);
    assert.deepEqual(m.token_endpoint_auth_methods_supported, ['none', 'private_key_jwt']);
    for (const alg of ['ES256', 'PS384']) assert.ok(m.token_endpoint_auth_signing_alg_values_supported.includes(alg), alg);
    for (const g of ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code']) assert.ok(m.grant_types_supported.includes(g), g);
    // Turned off.
    for (const k of ['introspection_endpoint', 'userinfo_endpoint', 'registration_endpoint', 'pushed_authorization_request_endpoint', 'dpop_signing_alg_values_supported', 'end_session_endpoint']) {
      assert.equal(m[k], undefined, k);
    }
    const jwks = await svc.browser().get('/oauth/jwks');
    assert.equal(jwks.json.keys[0].kty, 'EC');
    assert.equal(jwks.json.keys[0].d, undefined);
  } finally {
    await svc.close();
  }
});

test('public hostnames only', () => {
  for (const host of ['agent.example', 'muse.meta.com']) assert.ok(isPublicHostname(host), host);
  for (const host of ['localhost', '127.0.0.1', '10.1.2.3', '[::1]', 'metadata.google.internal', 'printer.local', 'intranet', 'x.example.']) {
    assert.ok(!isPublicHostname(host), host);
  }
});

test('the safe fetch refuses http, credentials in URLs, private hosts and redirects', async () => {
  const calls = [];
  const inner = async (url, opts) => { calls.push([url, opts.redirect]); return new Response('', { status: url.includes('redir') ? 302 : 200 }); };
  const f = createSafeFetch(inner);
  for (const url of ['http://agent.example/c.json', 'https://u:p@agent.example/c.json', 'https://127.0.0.1/c.json', 'https://localhost/c.json']) {
    await assert.rejects(f(url), url);
  }
  await assert.rejects(f('https://redir.example/c.json'));
  assert.equal((await f('https://agent.example/c.json')).status, 200);
  assert.ok(calls.every(([, redirect]) => redirect === 'manual'));
});

test('rate limits', () => {
  let t = 0;
  const l = createLimiter({ limit: 2, windowMs: 1000, now: () => t });
  assert.ok(l.take('a') && l.take('a'));
  assert.ok(!l.take('a'));
  assert.ok(l.take('b'));
  assert.equal(l.retryAfter('a'), 1);
  t = 1000;
  assert.ok(l.take('a'));
});

// The memory store and the Postgres one behave the same. The Postgres one runs
// when OAUTH_TEST_DATABASE_URL points at a database with Bartenders'
// oauth.artifacts migration applied, as the oauth_server role.
const stores = [['memory', async () => createMemoryStore()]];
if (process.env.OAUTH_TEST_DATABASE_URL) {
  stores.push(['postgres', async () => {
    const pg = (await import('pg')).default;
    const pool = new pg.Pool({ connectionString: process.env.OAUTH_TEST_DATABASE_URL });
    await pool.query('DELETE FROM oauth.artifacts');
    const store = createPgStore(pool);
    store.end = () => pool.end();
    return store;
  }]);
}

for (const [name, make] of stores) {
  test(`${name} store: find, consume, expiry, grants, revoke`, async () => {
    const store = await make();
    try {
      const Session = new store.Adapter('Session');
      const Code = new store.Adapter('AuthorizationCode');
      const Grant = new store.Adapter('Grant');
      const Device = new store.Adapter('DeviceCode');
      const account = h.PLAYER.id;
      await Grant.upsert('grant-1', { accountId: account, clientId: 'https://a.example/c', resources: { x: 'games:read' } }, 3600);
      await Code.upsert('code-1', { grantId: 'grant-1', accountId: account }, 60);
      await Session.upsert('sess-1', { uid: 'uid-1', accountId: account }, 600);
      await Device.upsert('dev-1', { userCode: 'ABCD-EFGH', grantId: 'grant-1' }, 600);
      await Code.upsert('code-old', { grantId: 'grant-1' }, -1); // expiresIn ≤ 0: default TTL
      await new Code.constructor('AuthorizationCode').upsert('code-expired', { grantId: 'g' }, 0.001);
      await new Promise((r) => setTimeout(r, 20));

      assert.equal((await Code.find('code-1')).grantId, 'grant-1');
      assert.equal(await Code.find('code-expired'), undefined, 'expired rows count as missing');
      assert.equal((await Session.findByUid('uid-1')).accountId, account);
      assert.equal((await Device.findByUserCode('ABCD-EFGH')).grantId, 'grant-1');
      await Code.consume('code-1');
      assert.equal(typeof (await Code.find('code-1')).consumed, 'number');

      const grants = await store.grantsFor(account);
      assert.deepEqual(grants.map((g) => g.id), ['grant-1']);
      assert.deepEqual(await store.grantIdsFor(account, 'https://a.example/c'), ['grant-1']);
      assert.deepEqual(await store.grantIdsFor(account, 'https://b.example/c'), []);

      await Session.destroy('sess-1');
      assert.equal(await Session.findByUid('uid-1'), undefined);
      await Code.revokeByGrantId('grant-1');
      assert.equal(await Code.find('code-1'), undefined);
      assert.equal(await Device.find('dev-1'), undefined);
      assert.equal(await Grant.find('grant-1'), undefined);
      assert.deepEqual(await store.grantsFor(account), []);
    } finally {
      await store.end?.();
    }
  });
}
