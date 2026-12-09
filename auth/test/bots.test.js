// A game whose agents play as the player's AI bots (Bartenders: `bots: true`
// in OAUTH_RESOURCES): the consent page offers the player's own bots, the
// choice is checked with Bartenders again on approve, and tokens carry it as
// bot_id, with client_auth saying how the agent signed in.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as h from './helpers.js';

const BOT_A = { id: 'aaaaaaaa-1111-4222-8333-444444444444', name: 'RoboAda' };
const BOT_B = { id: 'bbbbbbbb-1111-4222-8333-444444444444', name: 'Shaker' };
const BOBS_BOT = { id: 'cccccccc-1111-4222-8333-444444444444', name: 'BobBot' };

let svc;
let poppy;
let pub;

before(async () => {
  poppy = await h.makeAgent('agent.example', { name: 'Muse' });
  pub = await h.makeAgent('public.example', { kind: 'public', name: 'Desk Client' });
  svc = await h.startService({
    agents: [poppy, pub],
    env: { OAUTH_RESOURCES: JSON.stringify([{ url: h.MCP, name: 'Bartenders of Corfu', bots: true }]) },
    users: {
      [h.PLAYER.id]: { bots: [BOT_A, BOT_B] },
      [h.OTHER.id]: { bots: [BOBS_BOT] },
    },
  });
});

after(() => svc.close());

async function consent(agent, player = h.PLAYER) {
  const b = svc.browser();
  b.setLogin(h.loginCookie(player));
  const { verifier, challenge } = h.pkce();
  const start = await h.startSignIn(b, agent, { scope: 'games:read games:play', challenge });
  assert.equal(start.status, 303, start.text);
  return { b, uid: h.uidFrom(start.location), verifier };
}

async function token(agent, botId, player = h.PLAYER) {
  const { b, uid, verifier } = await consent(agent, player);
  const { approveResponse, redirect } = await h.approve(b, uid, ['games:read', 'games:play'], { botId });
  assert.equal(approveResponse.status, 200, approveResponse.text);
  const t = await h.tokenRequest(svc, agent, {
    grant_type: 'authorization_code',
    code: redirect.searchParams.get('code'),
    redirect_uri: agent.redirectUri,
    code_verifier: verifier,
  });
  assert.equal(t.status, 200, t.text);
  return t.json;
}

describe('playing as an AI bot', () => {
  test('the consent page offers only the player\'s bots, ids and names only', async () => {
    const { b, uid } = await consent(poppy);
    const d = await b.get(`/consent/${uid}/details`);
    assert.equal(d.status, 200, d.text);
    assert.deepEqual(d.json.bots, [BOT_A, BOT_B]);
    assert.equal(d.json.botsPage, `${h.BARTENDERS}/ai-bots`);
    assert.ok(!d.text.includes('secret-ish'));
  });

  test('a token carries the chosen bot and how the agent signed in', async () => {
    const t = await token(poppy, BOT_B.id);
    const { claims } = h.decodeJwt(t.access_token);
    assert.equal(claims.bot_id, BOT_B.id);
    assert.equal(claims.client_auth, 'private_key_jwt');

    const p = await token(pub, BOT_A.id);
    const pc = h.decodeJwt(p.access_token).claims;
    assert.equal(pc.bot_id, BOT_A.id);
    assert.equal(pc.client_auth, 'none');
  });

  test('a refreshed token keeps the bot', async () => {
    const t = await token(poppy, BOT_A.id);
    const r = await h.tokenRequest(svc, poppy, { grant_type: 'refresh_token', refresh_token: t.refresh_token });
    assert.equal(r.status, 200, r.text);
    assert.equal(h.decodeJwt(r.json.access_token).claims.bot_id, BOT_A.id);
  });

  test('no bot, or someone else\'s, is refused', async () => {
    for (const botId of [undefined, '', BOBS_BOT.id, 'not-a-uuid', 42]) {
      const { b, uid } = await consent(poppy);
      const { approveResponse } = await h.approve(b, uid, ['games:read'], botId === undefined ? {} : { botId });
      assert.equal(approveResponse.status, 400, String(botId));
      assert.equal(approveResponse.json.error, 'bot');
    }
  });

  test('a new consent replaces the bot, and Disconnect forgets it', async () => {
    const first = await token(pub, BOT_A.id);
    const grantId = h.decodeJwt(first.access_token).claims.grant_id;
    const actors = new svc.store.Adapter('GrantActor');
    assert.equal((await actors.find(grantId)).botId, BOT_A.id);

    const second = await token(pub, BOT_B.id);
    const newGrant = h.decodeJwt(second.access_token).claims.grant_id;
    assert.notEqual(newGrant, grantId);
    assert.equal(await actors.find(grantId), undefined);

    const b = svc.browser();
    b.setLogin(h.loginCookie(h.PLAYER));
    const del = await b.request('DELETE', `/api/account/agents/${newGrant}`, { headers: { origin: h.ACCOUNTS } });
    assert.equal(del.status, 204);
    assert.equal(await actors.find(newGrant), undefined);
  });

  test('if Bartenders can\'t list bots, the page says try again (503)', async () => {
    svc.close();
    svc = await h.startService({
      agents: [poppy],
      env: { OAUTH_RESOURCES: JSON.stringify([{ url: h.MCP, name: 'Bartenders of Corfu', bots: true }]) },
      users: { [h.PLAYER.id]: { bots: 'down' } },
    });
    const { b, uid } = await consent(poppy);
    assert.equal((await b.get(`/consent/${uid}/details`)).status, 503);
    const { approveResponse } = await h.approve(b, uid, ['games:read'], { botId: BOT_A.id });
    assert.equal(approveResponse.status, 503);
  });
});
