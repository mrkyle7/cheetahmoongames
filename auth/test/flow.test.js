// The real provider, end to end: an agent's sign-in in a fake browser,
// tokens, refresh, device sign-in, consent rules, connected agents.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as h from './helpers.js';

let svc;
let poppy;
let pub;

before(async () => {
  poppy = await h.makeAgent('agent.example', { name: 'Muse' });
  pub = await h.makeAgent('public.example', { kind: 'public', name: 'Desk Client' });
  svc = await h.startService({
    agents: [poppy, pub],
    users: { [h.PLAYER.id]: {}, [h.OTHER.id]: {}, [h.CHILD.id]: { managed: true } },
  });
});

after(() => svc.close());

// Sign in all the way to the agent's redirect; returns { code, verifier, redirect }.
async function signIn(agent, { player = h.PLAYER, scope = 'games:read games:play', approveScopes = ['games:read', 'games:play'], extra } = {}) {
  const b = svc.browser();
  b.setLogin(h.loginCookie(player));
  const { verifier, challenge } = h.pkce();
  const start = await h.startSignIn(b, agent, { scope, challenge, extra });
  assert.equal(start.status, 303, start.text);
  const uid = h.uidFrom(start.location);
  assert.ok(uid, start.location);
  const { approveResponse, redirect } = await h.approve(b, uid, approveScopes);
  assert.equal(approveResponse.status, 200, approveResponse.text);
  return { code: redirect.searchParams.get('code'), verifier, redirect, browser: b };
}

async function exchange(agent, code, verifier, extra = {}) {
  return h.tokenRequest(svc, agent, { grant_type: 'authorization_code', code, redirect_uri: agent.redirectUri, code_verifier: verifier, ...extra });
}

describe('signing in', () => {
  test('a Poppy agent gets a 15-minute ES256 at+jwt for the MCP URL, and a refresh token', async () => {
    const { code, verifier, redirect } = await signIn(poppy, { approveScopes: ['games:read'] });
    assert.equal(redirect.origin + redirect.pathname, poppy.redirectUri);
    assert.equal(redirect.searchParams.get('iss'), h.ISSUER);
    assert.equal(redirect.searchParams.get('state'), 'state-1');
    const t = await exchange(poppy, code, verifier);
    assert.equal(t.status, 200, t.text);
    assert.equal(t.json.token_type, 'Bearer');
    assert.equal(t.json.scope, 'games:read');
    assert.ok(t.json.refresh_token);
    const { header, claims } = h.decodeJwt(t.json.access_token);
    assert.equal(header.alg, 'ES256');
    assert.equal(header.typ, 'at+jwt');
    assert.equal(claims.iss, h.ISSUER);
    assert.equal(claims.aud, h.MCP);
    assert.equal(claims.sub, h.PLAYER.id);
    assert.equal(claims.client_id, poppy.clientId);
    assert.equal(claims.scope, 'games:read');
    assert.equal(claims.exp - claims.iat, 900);
    assert.match(claims.grant_id, /^[A-Za-z0-9_-]{10,}$/);
    assert.equal(claims.cnf, undefined);
  });

  test('a public PKCE client signs in without a client assertion', async () => {
    const { code, verifier } = await signIn(pub);
    const t = await exchange(pub, code, verifier);
    assert.equal(t.status, 200, t.text);
    assert.equal(h.decodeJwt(t.json.access_token).claims.scope, 'games:read games:play');
  });

  test('the wrong PKCE verifier is refused', async () => {
    const { code } = await signIn(poppy);
    const t = await exchange(poppy, code, h.pkce().verifier);
    assert.equal(t.status, 400);
    assert.equal(t.json.error, 'invalid_grant');
  });

  test('a code works once', async () => {
    const { code, verifier } = await signIn(poppy);
    assert.equal((await exchange(poppy, code, verifier)).status, 200);
    assert.equal((await exchange(poppy, code, verifier)).json.error, 'invalid_grant');
  });

  test('PKCE is required, S256 only', async () => {
    const b = svc.browser();
    b.setLogin(h.loginCookie(h.PLAYER));
    const params = new URLSearchParams({ client_id: pub.clientId, response_type: 'code', redirect_uri: pub.redirectUri, scope: 'games:read', state: 's' });
    const r = await b.get(`/oauth/authorize?${params}`);
    assert.equal(r.status, 303);
    assert.equal(new URL(r.location).searchParams.get('error'), 'invalid_request');
    params.set('code_challenge', h.pkce().verifier);
    params.set('code_challenge_method', 'plain');
    const r2 = await b.get(`/oauth/authorize?${params}`);
    assert.equal(new URL(r2.location).searchParams.get('error'), 'invalid_request');
  });

  test('the bare origin means the MCP URL; any other resource is invalid_target', async () => {
    const { code, verifier } = await signIn(poppy, { extra: { resource: h.BARTENDERS } });
    const t = await exchange(poppy, code, verifier, { resource: h.BARTENDERS });
    assert.equal(t.status, 200, t.text);
    assert.equal(h.decodeJwt(t.json.access_token).claims.aud, h.MCP);

    const b = svc.browser();
    b.setLogin(h.loginCookie(h.PLAYER));
    const r = await h.startSignIn(b, poppy, { challenge: h.pkce().challenge, extra: { resource: 'https://evil.example/mcp' } });
    assert.equal(new URL(r.location).searchParams.get('error'), 'invalid_target');
  });

  test('a token asked for another resource at the token endpoint is invalid_target', async () => {
    const { code, verifier } = await signIn(poppy);
    const t = await exchange(poppy, code, verifier, { resource: 'https://kings-keep.cheetahmoongames.com/mcp' });
    assert.equal(t.json.error, 'invalid_target');
  });

  test('saying no sends access_denied back, with iss', async () => {
    const b = svc.browser();
    b.setLogin(h.loginCookie(h.PLAYER));
    const r = await h.startSignIn(b, poppy, { challenge: h.pkce().challenge });
    const uid = h.uidFrom(r.location);
    const deny = await b.post(`/consent/${uid}/deny`, { headers: { origin: h.ISSUER } });
    assert.equal(deny.status, 200, deny.text);
    const back = await b.get(deny.json.redirectTo);
    const url = new URL(back.location);
    assert.equal(url.searchParams.get('error'), 'access_denied');
    assert.equal(url.searchParams.get('iss'), h.ISSUER);
  });

  test('an unknown scope is invalid_scope', async () => {
    const b = svc.browser();
    b.setLogin(h.loginCookie(h.PLAYER));
    const r = await h.startSignIn(b, poppy, { scope: 'games:read admin:everything', challenge: h.pkce().challenge });
    let error;
    if (r.location.startsWith('/consent/')) {
      const d = await b.get(`/consent/${h.uidFrom(r.location)}/details`);
      error = new URL((await b.get(d.json.redirectTo)).location).searchParams.get('error');
    } else {
      error = new URL(r.location).searchParams.get('error');
    }
    assert.equal(error, 'invalid_scope');
  });

  test('a second sign-in in the same browser, as another player, just works', async () => {
    const first = await signIn(poppy);
    const b = first.browser;
    b.setLogin(h.loginCookie(h.OTHER));
    const { verifier, challenge } = h.pkce();
    const start = await h.startSignIn(b, poppy, { challenge });
    const { redirect } = await h.approve(b, h.uidFrom(start.location), ['games:read']);
    const t = await exchange(poppy, redirect.searchParams.get('code'), verifier);
    assert.equal(t.status, 200, t.text);
    assert.equal(h.decodeJwt(t.json.access_token).claims.sub, h.OTHER.id);
  });
});

describe('the consent page', () => {
  async function atConsent(player = h.PLAYER, scope) {
    const b = svc.browser();
    if (player) b.setLogin(h.loginCookie(player, player === h.CHILD ? {} : {}));
    const r = await h.startSignIn(b, poppy, { challenge: h.pkce().challenge, scope });
    return { b, uid: h.uidFrom(r.location) };
  }

  test('shows the agent by host, the player and the scopes asked', async () => {
    const { b, uid } = await atConsent();
    const d = await b.get(`/consent/${uid}/details`);
    assert.equal(d.status, 200);
    assert.equal(d.json.agent.host, 'agent.example');
    assert.equal(d.json.agent.verified, false);
    assert.equal(d.json.agent.logo, null);
    assert.equal(d.json.player.name, h.PLAYER.name);
    assert.deepEqual(d.json.scopes.map((s) => s.name), ['games:read', 'games:play']);
    assert.deepEqual(d.json.games, ['Bartenders of Corfu']);
  });

  test('not signed in: sends the player to sign in and back', async () => {
    const { b, uid } = await atConsent(null);
    const d = await b.get(`/consent/${uid}/details`);
    assert.equal(d.json.signIn, `${h.ACCOUNTS}/login?next=${encodeURIComponent(`${h.ISSUER}/consent/${uid}`)}`);
  });

  test('approving takes a non-empty subset of what was asked', async () => {
    const { b, uid } = await atConsent(h.PLAYER, 'games:read');
    for (const scopes of [[], ['games:play'], ['games:read', 'games:play'], ['openid'], 'games:read']) {
      const r = await b.post(`/consent/${uid}/approve`, { body: { scopes }, headers: { origin: h.ISSUER } });
      assert.equal(r.status, 400, JSON.stringify(scopes));
    }
  });

  test('approving needs this site as the Origin', async () => {
    const { b, uid } = await atConsent();
    for (const origin of [undefined, 'https://evil.example', h.ACCOUNTS]) {
      const r = await b.post(`/consent/${uid}/approve`, { body: { scopes: ['games:read'] }, headers: origin ? { origin } : {} });
      assert.equal(r.status, 403);
    }
  });

  test('approving needs the interaction cookie', async () => {
    const { uid } = await atConsent();
    const stranger = svc.browser();
    stranger.setLogin(h.loginCookie(h.PLAYER));
    const r = await stranger.post(`/consent/${uid}/approve`, { body: { scopes: ['games:read'] }, headers: { origin: h.ISSUER } });
    assert.equal(r.status, 404);
  });

  test('child accounts, and parents playing as them, are refused', async () => {
    const { b, uid } = await atConsent(h.CHILD);
    const r = await b.post(`/consent/${uid}/approve`, { body: { scopes: ['games:read'] }, headers: { origin: h.ISSUER } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'child_account');

    const b2 = svc.browser();
    b2.setLogin(h.loginCookie(h.PLAYER, { parent: h.OTHER.id }));
    const s = await h.startSignIn(b2, poppy, { challenge: h.pkce().challenge });
    const r2 = await b2.post(`/consent/${h.uidFrom(s.location)}/approve`, { body: { scopes: ['games:read'] }, headers: { origin: h.ISSUER } });
    assert.equal(r2.json.error, 'child_account');
  });

  test('a player Bartenders no longer recognises (signed out, blocked) is sent to sign in', async () => {
    const stranger = { id: '0e0e0e0e-1111-4222-8333-444444444444', name: 'Gone' };
    const { b, uid } = await atConsent(stranger);
    const r = await b.post(`/consent/${uid}/approve`, { body: { scopes: ['games:read'] }, headers: { origin: h.ISSUER } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'signed_out');
    assert.ok(r.json.signIn);
  });

  test('a forged or expired login cookie counts as signed out', async () => {
    const { b, uid } = await atConsent();
    const real = h.loginCookie(h.PLAYER);
    const [hd, , sig] = real.split('.');
    const claims = Buffer.from(JSON.stringify({ id: h.OTHER.id, sub: 'x', exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url');
    b.setLogin(`${hd}.${claims}.${sig}`);
    assert.ok((await b.get(`/consent/${uid}/details`)).json.signIn);
    b.setLogin(h.loginCookie(h.PLAYER, { exp: Math.floor(Date.now() / 1000) - 10 }));
    assert.ok((await b.get(`/consent/${uid}/details`)).json.signIn);
  });

  test('the page itself is served for a well-formed id, and never framed', async () => {
    const b = svc.browser();
    const r = await b.get('/consent/abcdefghijklmnop');
    assert.equal(r.status, 200);
    assert.match(r.text, /Connect this AI agent/);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal((await b.get('/consent/bad!id')).status, 404);
  });
});

describe('refresh tokens', () => {
  async function tokens(agent = poppy) {
    const { code, verifier } = await signIn(agent);
    return (await exchange(agent, code, verifier)).json;
  }

  test('rotate on every use, and a reused one revokes the grant', async () => {
    const first = await tokens();
    const r1 = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token });
    assert.equal(r1.status, 200, r1.text);
    assert.notEqual(r1.json.refresh_token, first.refresh_token);
    // The old one again: refused, and the new one with it.
    const reuse = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token });
    assert.equal(reuse.json.error, 'invalid_grant');
    const after = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: r1.json.refresh_token });
    assert.equal(after.json.error, 'invalid_grant');
  });

  test('may ask for a narrower scope, and for the resource by its MCP URL', async () => {
    const first = await tokens();
    const r = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token, scope: 'games:read', resource: h.MCP });
    assert.equal(r.status, 200, r.text);
    assert.equal(h.decodeJwt(r.json.access_token).claims.scope, 'games:read');
  });

  test('are revoked at the revocation endpoint', async () => {
    const first = await tokens();
    const b = new h.Browser(svc.port);
    const rv = await b.post('/oauth/revoke', {
      form: {
        client_id: poppy.clientId, token: first.refresh_token, token_type_hint: 'refresh_token',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await poppy.assertion(),
      },
    });
    assert.equal(rv.status, 200, rv.text);
    const r = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token });
    assert.equal(r.json.error, 'invalid_grant');
  });

  test('a new consent replaces the old grant: one grant per player and agent', async () => {
    const first = await tokens();
    const grantsBefore = await svc.store.grantsFor(h.PLAYER.id);
    const second = await tokens();
    const grants = (await svc.store.grantsFor(h.PLAYER.id)).filter((g) => g.clientId === poppy.clientId);
    assert.equal(grants.length, 1);
    assert.ok(grantsBefore.length >= 1);
    assert.equal(grants[0].id, h.decodeJwt(second.access_token).claims.grant_id);
    const old = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token });
    assert.equal(old.json.error, 'invalid_grant');
  });
});

describe('client authentication', () => {
  test("a Poppy agent's assertion must name the issuer as its audience", async () => {
    const { code, verifier } = await signIn(poppy);
    const bad = await h.tokenRequest(svc, poppy, { grant_type: 'authorization_code', code, redirect_uri: poppy.redirectUri, code_verifier: verifier },
      { assertion: await poppy.assertion({ aud: `${h.ISSUER}/oauth/token` }) });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.error, 'invalid_client');
  });

  test('an assertion living longer than 5 minutes is refused', async () => {
    const { code, verifier } = await signIn(poppy);
    const bad = await h.tokenRequest(svc, poppy, { grant_type: 'authorization_code', code, redirect_uri: poppy.redirectUri, code_verifier: verifier },
      { assertion: await poppy.assertion({ exp: '10m' }) });
    assert.equal(bad.json.error, 'invalid_client');
  });

  test('a Poppy agent without an assertion is refused', async () => {
    const { code, verifier } = await signIn(poppy);
    const b = new h.Browser(svc.port);
    const r = await b.post('/oauth/token', { form: { client_id: poppy.clientId, grant_type: 'authorization_code', code, redirect_uri: poppy.redirectUri, code_verifier: verifier } });
    assert.equal(r.json.error, 'invalid_client');
  });

  test('PS384 assertions are accepted', async () => {
    const { generateKeyPair, exportJWK, SignJWT } = await import('jose');
    const agent = await h.makeAgent('ps384.example');
    const { publicKey, privateKey } = await generateKeyPair('PS384', { extractable: true });
    agent.jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'ps', alg: 'PS384', use: 'sig' }] };
    agent.meta.token_endpoint_auth_signing_alg = 'PS384';
    const s2 = await h.startService({ agents: [agent], users: { [h.PLAYER.id]: {} } });
    try {
      const b = s2.browser();
      b.setLogin(h.loginCookie(h.PLAYER));
      const { verifier, challenge } = h.pkce();
      const start = await h.startSignIn(b, agent, { challenge });
      const { redirect } = await h.approve(b, h.uidFrom(start.location), ['games:read']);
      const assertion = await new SignJWT({}).setProtectedHeader({ alg: 'PS384', kid: 'ps' }).setIssuer(agent.clientId).setSubject(agent.clientId)
        .setAudience(h.ISSUER).setIssuedAt().setJti(crypto.randomUUID()).setExpirationTime('2m').sign(privateKey);
      const t = await h.tokenRequest(s2, agent, { grant_type: 'authorization_code', code: redirect.searchParams.get('code'), redirect_uri: agent.redirectUri, code_verifier: verifier }, { assertion });
      assert.equal(t.status, 200, t.text);
    } finally {
      await s2.close();
    }
  });
});

describe('agents the service refuses to fetch or accept', () => {
  test('keys on another host, or redirect URIs elsewhere, make the agent invalid', async () => {
    const offHostKeys = await h.makeAgent('keys.example', { extra: { jwks_uri: 'https://elsewhere.example/jwks.json' } });
    const offHostRedirect = await h.makeAgent('redir.example', { kind: 'public', extra: { redirect_uris: ['https://evil.example/cb'] } });
    const s2 = await h.startService({ agents: [offHostKeys, offHostRedirect], users: { [h.PLAYER.id]: {} } });
    try {
      for (const agent of [offHostKeys, offHostRedirect]) {
        const b = s2.browser();
        b.setLogin(h.loginCookie(h.PLAYER));
        const r = await h.startSignIn(b, agent, { challenge: h.pkce().challenge, extra: { redirect_uri: agent.meta.redirect_uris[0] } });
        assert.notEqual(r.status, 303, `${agent.host} should be refused`);
        assert.match(r.text, /invalid_client/);
      }
    } finally {
      await s2.close();
    }
  });

  test('client ids on IP addresses or local names are never fetched', async () => {
    const b = svc.browser();
    for (const clientId of ['https://127.0.0.1/c.json', 'https://10.0.0.1/c.json', 'https://metadata.google.internal/c.json', 'https://localhost/c.json', 'http://agent.example/oauth/client.json']) {
      const before = svc.fetches.length;
      const params = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: 'https://agent.example/callback', scope: 'games:read', code_challenge: h.pkce().challenge, code_challenge_method: 'S256' });
      const r = await b.get(`/oauth/authorize?${params}`);
      assert.notEqual(r.status, 303, clientId);
      assert.equal(svc.fetches.slice(before).filter((u) => u.includes(new URL(clientId).hostname)).length, 0, clientId);
    }
  });
});

describe('device sign-in', () => {
  test('type the code, confirm it, consent: the agent then gets tokens', async () => {
    const start = await new h.Browser(svc.port).post('/oauth/device_authorization', {
      form: {
        client_id: poppy.clientId, scope: 'games:read',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await poppy.assertion(),
      },
    });
    assert.equal(start.status, 200, start.text);
    const { device_code: deviceCode, user_code: userCode, verification_uri: verify } = start.json;
    assert.equal(verify, `${h.ISSUER}/device`);

    const b = svc.browser();
    b.setLogin(h.loginCookie(h.PLAYER));
    const form = await b.get('/device');
    assert.equal(form.status, 200);
    assert.match(form.text, /Type the code/);
    const xsrf = /name="xsrf" value="([^"]+)"/.exec(form.text)[1];

    // Opening the complete link (code filled in) approves nothing.
    const linked = await b.get(`/device?user_code=${encodeURIComponent(userCode)}`);
    assert.doesNotMatch(linked.text, /All done/);
    const pending = await h.tokenRequest(svc, poppy, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode });
    assert.equal(pending.json.error, 'authorization_pending');

    // (Opening it started a new form: use its token.)
    const xsrfLinked = /name="xsrf" value="([^"]+)"/.exec(linked.text)?.[1] || xsrf;
    const confirmPage = await b.post('/device', { form: { xsrf: xsrfLinked, user_code: userCode } });
    assert.match(confirmPage.text, /Is this your agent/);
    assert.match(confirmPage.text, /agent\.example/);
    const xsrf2 = /name="xsrf" value="([^"]+)"/.exec(confirmPage.text)[1];
    const go = await b.post('/device', { form: { xsrf: xsrf2, user_code: userCode, confirm: 'yes' } });
    assert.equal(go.status, 303, go.text);
    const uid = h.uidFrom(go.location);
    const ok = await b.post(`/consent/${uid}/approve`, { body: { scopes: ['games:read'] }, headers: { origin: h.ISSUER } });
    assert.equal(ok.status, 200, ok.text);
    const done = await b.get(ok.json.redirectTo);
    assert.match(done.text, /All done/);

    const t = await h.tokenRequest(svc, poppy, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode });
    assert.equal(t.status, 200, t.text);
    const { claims } = h.decodeJwt(t.json.access_token);
    assert.equal(claims.sub, h.PLAYER.id);
    assert.equal(claims.aud, h.MCP);
    assert.ok(t.json.refresh_token);
  });
});

describe('connected agents', () => {
  test('lists the player\'s agents, and Disconnect revokes at once', async () => {
    const b = svc.browser();
    b.setLogin(h.loginCookie(h.OTHER));
    const { code, verifier } = await signIn(pub, { player: h.OTHER });
    const t = (await exchange(pub, code, verifier)).json;
    const grantId = h.decodeJwt(t.access_token).claims.grant_id;

    const list = await b.get('/api/account/agents', { headers: { origin: h.ACCOUNTS } });
    assert.equal(list.status, 200);
    assert.equal(list.headers['access-control-allow-origin'], h.ACCOUNTS);
    assert.equal(list.headers['access-control-allow-credentials'], 'true');
    const mine = list.json.agents.find((a) => a.id === grantId);
    assert.equal(mine.host, 'public.example');
    assert.deepEqual(mine.scopes.map((s) => s.name), ['games:read', 'games:play']);

    // Someone else can't disconnect it.
    const eve = svc.browser();
    eve.setLogin(h.loginCookie(h.PLAYER));
    assert.equal((await eve.request('DELETE', `/api/account/agents/${grantId}`, { headers: { origin: h.ACCOUNTS } })).status, 404);
    // Nor another site.
    assert.equal((await b.request('DELETE', `/api/account/agents/${grantId}`, { headers: { origin: 'https://evil.example' } })).status, 403);

    const del = await b.request('DELETE', `/api/account/agents/${grantId}`, { headers: { origin: h.ACCOUNTS } });
    assert.equal(del.status, 204);
    const r = await h.tokenRequest(svc, pub, { grant_type: 'refresh_token', refresh_token: t.refresh_token });
    assert.equal(r.json.error, 'invalid_grant');
    assert.equal((await b.get('/api/account/agents')).json.agents.some((a) => a.id === grantId), false);
  });

  test('signed out: 401', async () => {
    const r = await svc.browser().get('/api/account/agents');
    assert.equal(r.status, 401);
  });
});

describe('scopes a Poppy agent must ask for (Poppy 4.7)', () => {
  function errorFrom(location) {
    const url = new URL(location, h.ISSUER);
    return { error: url.searchParams.get('error'), iss: url.searchParams.get('iss'), at: url.origin + url.pathname };
  }

  for (const [label, scope] of [['no scope', ''], ['only openid', 'openid'], ['an unknown scope', 'games:read admin:everything']]) {
    test(`direct sign-in with ${label}: invalid_scope back to the agent, with iss, before any page`, async () => {
      // Signed out, so this can't be the consent page's own check.
      const r = await h.startSignIn(svc.browser(), poppy, { scope, challenge: h.pkce().challenge });
      assert.equal(r.status, 303, r.text);
      const e = errorFrom(r.location);
      assert.equal(e.at, poppy.redirectUri);
      assert.equal(e.error, 'invalid_scope');
      assert.equal(e.iss, h.ISSUER);
    });

    test(`device sign-in with ${label}: invalid_scope at the device endpoint`, async () => {
      const form = { client_id: poppy.clientId, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await poppy.assertion() };
      if (scope) form.scope = scope;
      const r = await new h.Browser(svc.port).post('/oauth/device_authorization', { form });
      assert.equal(r.status, 400, r.text);
      assert.equal(r.json.error, 'invalid_scope');
    });
  }

  test('a public MCP client must ask for a scope too', async () => {
    const r = await h.startSignIn(svc.browser(), pub, { scope: '', challenge: h.pkce().challenge });
    assert.equal(errorFrom(r.location).error, 'invalid_scope');
  });
});

describe('a Poppy agent end to end', () => {
  test('refresh needs the assertion, refuses one for the token endpoint URL, and rotates', async () => {
    const { code, verifier } = await signIn(poppy);
    const first = (await exchange(poppy, code, verifier)).json;
    const form = { client_id: poppy.clientId, grant_type: 'refresh_token', refresh_token: first.refresh_token };
    // No assertion.
    const none = await new h.Browser(svc.port).post('/oauth/token', { form });
    assert.equal(none.json.error, 'invalid_client');
    // The token endpoint URL as this request reaches it, which the library
    // would accept by default.
    const tokenUrl = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token },
      { assertion: await poppy.assertion({ aud: `https://${h.HOST}/oauth/token` }) });
    assert.equal(tokenUrl.status, 401);
    assert.equal(tokenUrl.json.error, 'invalid_client');
    // The right one: a new access token and a new refresh token.
    const ok = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: first.refresh_token });
    assert.equal(ok.status, 200, ok.text);
    assert.notEqual(ok.json.refresh_token, first.refresh_token);
    assert.equal(h.decodeJwt(ok.json.access_token).claims.client_auth, 'private_key_jwt');
  });
});
