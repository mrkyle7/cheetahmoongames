'use strict';

// GET /api/hot: the most played games, for the home page's Hot filter.
//
//   { week: ['boxer', ...], month: [...] }
//
// Subdomains, most played first, over the last 7 and 30 days. Bartenders works
// it out from the usage it keeps (its /v1/usage/popular). It's public, so only
// the order: the times and players behind it are for admins (see usage.js).
//
// Bartenders sleeps when nobody's about, and takes a while to wake. So the
// answer is kept: for ten minutes as it is, then for a day while a newer one
// is fetched behind it.

const WAKE_MS = 60_000;
const FRESH_MS = 10 * 60_000;
const KEEP_MS = 24 * 60 * 60_000;
const GAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

function names(list) {
  if (!Array.isArray(list)) throw new Error('not a list of games');
  return list.filter((g) => typeof g === 'string' && GAME.test(g));
}

function createHot({ upstream, available = true, now = Date.now }) {
  let kept = null; // { at, body }
  let asking = null; // one question at a time, however many are waiting

  function ask() {
    asking ||= (async () => {
      try {
        const r = await upstream('/v1/usage/popular', { timeoutMs: WAKE_MS });
        if (r.status !== 200 || !r.json) throw new Error(`Bartenders answered ${r.status}`);
        kept = { at: now(), body: { week: names(r.json.week), month: names(r.json.month) } };
      } finally {
        asking = null;
      }
    })();
    return asking;
  }

  async function get(send) {
    const age = kept ? now() - kept.at : Infinity;
    if (age >= KEEP_MS) await ask();
    else if (age >= FRESH_MS) ask().catch((err) => console.error(`hot: ${err.message}`));
    return send(200, kept.body);
  }

  // Handles /api/hot (returns true), or leaves the request alone.
  function handle(req, res, url, sendRaw) {
    if (url.pathname !== '/api/hot') return false;
    const send = (status, body) => sendRaw(res, status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    }, JSON.stringify(body));
    if (req.method !== 'GET') send(404, { error: 'Not found' });
    else if (!available) send(503, { error: "Couldn't check what's hot." });
    else {
      get(send).catch((err) => {
        console.error(`hot: ${err.message}`);
        if (!res.headersSent) send(503, { error: "Couldn't check what's hot." });
      });
    }
    return true;
  }

  return { handle };
}

module.exports = { createHot };
