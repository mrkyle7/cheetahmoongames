// The consent page's API, and Connected agents for the home page's account
// page.
//
// /consent/<uid>               the page (public/consent.html)
// /consent/<uid>/details       who's asking, for what (GET)
// /consent/<uid>/approve       the player says yes, maybe to fewer scopes (POST)
// /consent/<uid>/deny          the player says no (POST)
//
// They sit under the interaction's own path because the library's
// interaction cookie is scoped to it. The player is the shared login cookie's
// (accounts.js); the POSTs also need this service's own Origin, and the
// library's interaction cookie, so another site can't approve for them.
//
// /api/account/agents          the player's connected agents (GET), for
//                              cheetahmoongames.com/profile
// /api/account/agents/<id>     disconnect one, at once (DELETE)

import express from 'express';
import { SCOPES, SCOPE_NAMES, isIrreversible } from './scopes.js';
import { GRANT_TTL_S } from './provider.js';

export const UID = /^[A-Za-z0-9_-]{10,64}$/;
const GRANT_ID = /^[A-Za-z0-9_-]{10,64}$/;

function hostOf(clientId) {
  try {
    return new URL(clientId).host.toLowerCase();
  } catch {
    return '';
  }
}

// What the agent asked for (provider.js checkScopes has already refused an
// empty or unknown scope).
function requestedScopes(params) {
  return String(params?.scope || '').split(' ').filter(Boolean);
}

export function consentRoutes({ config, provider, store, accounts, limiter }) {
  const router = express.Router();
  const json = express.json({ limit: '8kb' });
  const games = config.resources.map((r) => r.name);
  // Some game (Bartenders) needs the agent to play as one of the player's AI bots.
  const needsBot = config.resources.some((r) => r.bots);
  const actors = new store.Adapter('GrantActor');

  function verifiedInfo(clientId) {
    return config.verified[hostOf(clientId)] || null;
  }

  function limited(req, res) {
    const key = `consent:${req.ip}`;
    if (limiter.take(key)) return false;
    res.set('Retry-After', String(limiter.retryAfter(key))).status(429).json({ error: 'Too many tries. Wait a moment.' });
    return true;
  }

  function sameOrigin(req) {
    return req.get('origin') === config.issuer;
  }

  // The interaction this request is for, checked against the path; null if
  // it's gone or doesn't match.
  async function interaction(req, res) {
    if (!UID.test(req.params.uid)) return null;
    let details;
    try {
      details = await provider.interactionDetails(req, res);
    } catch {
      return null;
    }
    return details.uid === req.params.uid ? details : null;
  }

  async function finish(req, res, result) {
    const redirectTo = await provider.interactionResult(req, res, result, { mergeWithLastSubmission: false });
    res.json({ redirectTo });
  }

  router.get('/consent/:uid/details', async (req, res) => {
    if (limited(req, res)) return;
    const details = await interaction(req, res);
    if (!details) return res.status(404).json({ error: 'expired' });

    const asked = requestedScopes(details.params);
    const unknown = asked.filter((s) => s !== 'openid' && !SCOPES[s]);
    if (unknown.length || !asked.some((s) => SCOPES[s])) {
      // Poppy 4.7: unknown scopes are refused, and a sign-in asks for at least one.
      return finish(req, res, { error: 'invalid_scope', error_description: 'Ask for one or more of the scopes this site offers.' });
    }

    let player;
    try {
      player = await accounts.quickPlayer(req);
    } catch {
      return res.status(503).json({ error: 'unavailable' });
    }
    if (!player) {
      return res.json({ signIn: accounts.loginUrl(`${config.issuer}/consent/${details.uid}`) });
    }

    const client = await provider.Client.find(details.params.client_id);
    if (!client) return res.status(404).json({ error: 'expired' });
    const verified = verifiedInfo(client.clientId);
    let bots;
    if (needsBot) {
      bots = await accounts.aiBots(req);
      if (bots === null) return res.status(503).json({ error: 'unavailable' });
    }
    res.json({
      // The bot the agent will play as: it never plays as the player.
      ...(needsBot ? { bots, botsPage: accounts.botsPage } : {}),
      agent: {
        host: hostOf(client.clientId),
        // What the agent calls itself. Not checked: the page shows the host first.
        name: typeof client.clientName === 'string' ? client.clientName.slice(0, 80) : null,
        verified: Boolean(verified),
        verifiedName: verified?.name || null,
        logo: verified?.logo || null,
      },
      player: { name: player.name, childAccount: player.childAccount },
      games,
      scopes: SCOPE_NAMES.filter((s) => asked.includes(s)).map((s) => ({
        name: s,
        label: SCOPES[s].label,
        description: SCOPES[s].description,
        irreversible: isIrreversible(s),
        // An irreversible scope starts unticked unless the agent is verified.
        checked: !isIrreversible(s) || Boolean(verified),
      })),
    });
  });

  router.post('/consent/:uid/approve', json, async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'forbidden' });
    if (limited(req, res)) return;
    const details = await interaction(req, res);
    if (!details) return res.status(404).json({ error: 'expired' });

    const asked = new Set(requestedScopes(details.params));
    const approved = Array.isArray(req.body?.scopes) ? [...new Set(req.body.scopes)] : [];
    // A non-empty subset of what was asked and is offered.
    if (approved.length === 0 || approved.some((s) => typeof s !== 'string' || !SCOPES[s] || !asked.has(s))) {
      return res.status(400).json({ error: 'scopes' });
    }
    const clientId = details.params.client_id;
    if (approved.some(isIrreversible) && !verifiedInfo(clientId) && req.body?.confirmIrreversible !== true) {
      return res.status(400).json({ error: 'confirm' });
    }

    const may = await accounts.playerWhoMayConnect(req);
    if (!may.ok) {
      const status = may.reason === 'unavailable' ? 503 : 403;
      const body = { error: may.reason };
      if (may.reason === 'signed_out') body.signIn = accounts.loginUrl(`${config.issuer}/consent/${details.uid}`);
      return res.status(status).json(body);
    }
    const accountId = may.player.id;

    // The bot must be one of the player's own, asked of Bartenders again now.
    let botId = null;
    if (needsBot) {
      const wanted = typeof req.body?.botId === 'string' ? req.body.botId.toLowerCase() : '';
      const bots = await accounts.aiBots(req);
      if (bots === null) return res.status(503).json({ error: 'unavailable' });
      if (!bots.some((b) => b.id === wanted)) return res.status(400).json({ error: 'bot' });
      botId = wanted;
    }

    // One grant per player and agent: a new consent replaces the old one,
    // and everything issued from it.
    for (const old of await store.grantIdsFor(accountId, clientId)) await store.revokeGrant(old);

    const grant = new provider.Grant({ accountId, clientId });
    const scope = approved.join(' ');
    for (const r of config.resources) {
      grant.addResourceScope(r.url, scope);
      grant.addResourceScope(r.origin, scope);
    }
    const grantId = await grant.save();
    if (botId) {
      // Kept beside the grant (and deleted with it): access tokens carry it as bot_id.
      await actors.upsert(grantId, { grantId, accountId, clientId, botId }, GRANT_TTL_S);
    }
    return finish(req, res, { login: { accountId }, consent: { grantId } });
  });

  router.post('/consent/:uid/deny', async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'forbidden' });
    if (limited(req, res)) return;
    const details = await interaction(req, res);
    if (!details) return res.status(404).json({ error: 'expired' });
    return finish(req, res, { error: 'access_denied', error_description: 'The player said no.' });
  });

  // --- Connected agents ----------------------------------------------------------

  function cors(req, res) {
    if (req.get('origin') === config.accountsUrl) {
      res.set('Access-Control-Allow-Origin', config.accountsUrl);
      res.set('Access-Control-Allow-Credentials', 'true');
    }
    res.set('Vary', 'Origin');
  }

  router.options(['/api/account/agents', '/api/account/agents/:id'], (req, res) => {
    cors(req, res);
    res.set('Access-Control-Allow-Methods', 'GET, DELETE');
    res.set('Access-Control-Max-Age', '600');
    res.status(204).end();
  });

  router.get('/api/account/agents', async (req, res) => {
    cors(req, res);
    res.set('Cache-Control', 'no-store');
    if (limited(req, res)) return;
    let player;
    try {
      player = await accounts.quickPlayer(req);
    } catch {
      return res.status(503).json({ error: 'unavailable' });
    }
    if (!player) return res.status(401).json({ error: 'signed_out', enabled: config.poppyEnabled });
    const grants = await store.grantsFor(player.id);
    res.json({
      enabled: config.poppyEnabled,
      agents: grants.map((g) => {
        const verified = verifiedInfo(g.clientId);
        const scopes = new Set();
        for (const r of Object.values(g.payload?.resources || {})) for (const s of String(r).split(' ')) if (SCOPES[s]) scopes.add(s);
        return {
          id: g.id,
          host: hostOf(g.clientId),
          verified: Boolean(verified),
          name: verified?.name || null,
          scopes: SCOPE_NAMES.filter((s) => scopes.has(s)).map((s) => ({ name: s, label: SCOPES[s].label })),
          connectedAt: new Date(g.createdAt).toISOString(),
        };
      }),
    });
  });

  router.delete('/api/account/agents/:id', async (req, res) => {
    cors(req, res);
    const origin = req.get('origin');
    if (origin !== config.accountsUrl && origin !== config.issuer) return res.status(403).json({ error: 'forbidden' });
    if (limited(req, res)) return;
    if (!GRANT_ID.test(req.params.id)) return res.status(404).json({ error: 'not_found' });
    let player;
    try {
      player = await accounts.quickPlayer(req);
    } catch {
      return res.status(503).json({ error: 'unavailable' });
    }
    if (!player) return res.status(401).json({ error: 'signed_out' });
    // Only the player's own grant, whatever id is sent.
    const mine = (await store.grantsFor(player.id)).some((g) => g.id === req.params.id);
    if (!mine) return res.status(404).json({ error: 'not_found' });
    await store.revokeGrant(req.params.id);
    res.status(204).end();
  });

  return router;
}
