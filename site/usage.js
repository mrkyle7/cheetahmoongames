'use strict';

// Usage: who plays what, when and for how long, for the site's admins.
//
//   POST /api/usage         { seconds, since, until }: break.js, on every
//                           game's pages, reports how long the signed-in
//                           player has played since its last report, and how
//                           many seconds ago that started and ended (CORS,
//                           with the login cookie). The game is the page's
//                           own address (its Origin), never what it says.
//   GET  /admin/usage       the page (public/usage.html): no data in it
//   GET  /admin/usage.js    its script (public/usage-page.js)
//   GET  /api/admin/usage   ?days=30: what it shows
//   POST /api/admin/unlock  email the admin a link that unlocks the page;
//                           { trust: true } for 90 days, not 12 hours
//   POST /api/admin/unlock/confirm  { token, trust }: use that link
//
// Bartenders keeps it all, beside the accounts (its app/usage.py), and
// decides who's an admin. The login cookie isn't enough, as every game's
// server is sent it: an admin also needs this browser unlocked, by a link
// emailed to them (its app/admin_unlock.py). The cookie that says so has no
// Domain, so browsers send it to cheetahmoongames.com and to no game. These
// routes only answer this site's own pages.

const path = require('path');

const ADMIN_COOKIE = '__Host-bocadmin';
const PUBLIC_DIR = path.join(__dirname, 'public');
const UNAVAILABLE = "That didn't work. Please try again in a minute.";
// Bartenders sleeps when nobody's about, and takes a while to wake.
const WAKE_MS = 45_000;

function adminCookieOf(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === ADMIN_COOKIE) {
      const value = part.slice(eq + 1).trim();
      return /^[\w-]{1,200}$/.test(value) ? value : null;
    }
  }
  return null;
}

// Which game a page's origin is: its subdomain, or "home". Null if it isn't
// one of ours.
function gameOf(origin, cookieDomain) {
  let url;
  try { url = new URL(origin); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (!cookieDomain) return host === 'localhost' || host === '127.0.0.1' ? 'local' : null;
  if (url.protocol !== 'https:') return null;
  if (host === cookieDomain) return 'home';
  if (!host.endsWith('.' + cookieDomain)) return null;
  const name = host.slice(0, -(cookieDomain.length + 1));
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(name) ? name : null;
}

// Whether a request came from this site's own page. Browsers always say when
// it's another site's, a game's included.
function fromHere(req) {
  const { origin, host } = req.headers;
  if (!origin) return req.method === 'GET';
  try { return new URL(origin).host === host; } catch { return false; }
}

// `upstream` asks Bartenders (account.js's); `serveFile` is server.js's.
function createUsage({ upstream, readJson, cookieOf, serveFile, cookieDomain = '', available = true }) {
  async function record(req, send) {
    const cookie = cookieOf(req);
    if (!cookie) return send(401, { error: 'Not signed in' });
    const game = gameOf(req.headers.origin, cookieDomain);
    if (!game) return send(403, { error: 'Not a game' });
    const body = await readJson(req);
    const times = body && [body.seconds, body.since, body.until];
    if (!times || !times.every(Number.isInteger)) return send(400, { error: "That didn't work." });
    const [seconds, since, until] = times;
    const r = await upstream('/v1/usage', { method: 'POST', body: { game, seconds, since, until }, cookie, timeoutMs: WAKE_MS });
    if (r.status === 202) return send(202, { ok: true });
    if (r.status === 401) return send(401, { error: 'Not signed in' });
    if (r.status === 400 || r.status === 422) return send(400, { error: "That didn't work." });
    return send(503, { error: UNAVAILABLE });
  }

  // Bartenders' no, for the page to act on.
  function refused(r, send) {
    if (r.status === 401) return send(401, { error: 'Sign in first.' });
    if (r.status === 403 && r.json && r.json.admin_locked === true) return send(403, { error: "Confirm it's you first.", locked: true });
    if (r.status === 403) return send(403, { error: 'This page is only for admins.' });
    return send(502, { error: UNAVAILABLE });
  }

  async function show(req, url, send) {
    const cookie = cookieOf(req);
    if (!cookie) return send(401, { error: 'Sign in first.' });
    const days = Math.min(366, Math.max(1, parseInt(url.searchParams.get('days'), 10) || 30));
    const r = await upstream(`/v1/admin/usage?days=${days}`, { cookie, adminCookie: adminCookieOf(req), timeoutMs: WAKE_MS });
    if (r.status !== 200 || !r.json) return refused(r, send);
    const { players, sessions, more } = r.json;
    return send(200, { players, sessions, more });
  }

  async function sendLink(req, send) {
    const cookie = cookieOf(req);
    if (!cookie) return send(401, { error: 'Sign in first.' });
    const body = await readJson(req);
    const trust = !!body && body.trust === true;
    const r = await upstream('/v1/admin/unlock', { method: 'POST', body: { page: 'usage', trust }, cookie, timeoutMs: WAKE_MS });
    if (r.status === 202) return send(202, { ok: true });
    if (r.status === 400 && r.json && typeof r.json.error === 'string') return send(400, { error: r.json.error });
    return refused(r, send);
  }

  async function useLink(req, send) {
    const cookie = cookieOf(req);
    if (!cookie) return send(401, { error: 'Sign in first.' });
    const body = await readJson(req);
    const token = body && typeof body.token === 'string' ? body.token : '';
    if (!token) return send(400, { error: "That didn't work." });
    const r = await upstream('/v1/admin/unlock/confirm', { method: 'POST', body: { token, trust: body.trust === true }, cookie, timeoutMs: WAKE_MS });
    if (r.status === 200) {
      // Only the unlock cookie, and only if it stays on this site.
      const unlocked = r.setCookies.filter((c) => c.startsWith(`${ADMIN_COOKIE}=`) && !/;\s*domain=/i.test(c));
      return send(200, { ok: true }, { 'Set-Cookie': unlocked });
    }
    if (r.status === 400 && r.json && typeof r.json.error === 'string') return send(400, { error: r.json.error });
    return refused(r, send);
  }

  // Handles the routes above (returns true), or leaves the request alone.
  function handle(req, res, url, sendRaw) {
    const p = url.pathname;
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (read && (p === '/admin/usage' || p === '/admin/usage.js')) {
      serveFile(req, res, path.join(PUBLIC_DIR, p === '/admin/usage' ? 'usage.html' : 'usage-page.js'), {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "frame-ancestors 'none'",
      });
      return true;
    }
    if (p !== '/api/usage' && !p.startsWith('/api/admin/')) return false;
    const send = (status, body, headers = {}) => sendRaw(res, status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    }, JSON.stringify(body));
    const work = {
      'POST /api/usage': () => record(req, send),
      'GET /api/admin/usage': () => show(req, url, send),
      'POST /api/admin/unlock': () => sendLink(req, send),
      'POST /api/admin/unlock/confirm': () => useLink(req, send),
    }[`${req.method} ${p}`];
    if (!work) {
      send(404, { error: 'Not found' });
      return true;
    }
    if (p !== '/api/usage' && !fromHere(req)) {
      send(403, { error: 'Not allowed' });
      return true;
    }
    if (!available) {
      send(503, { error: UNAVAILABLE });
      return true;
    }
    work().catch((err) => {
      console.error(`usage ${p}: ${err && err.message}`);
      if (!res.headersSent) send(503, { error: UNAVAILABLE });
    });
    return true;
  }

  return { handle };
}

module.exports = { createUsage, gameOf };
