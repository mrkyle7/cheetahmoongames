'use strict';

// Break reminders: every game page loads /break.js (public/break.js), which
// reminds the player to take a break after a stretch of play. Each player's
// settings are kept by Bartenders, beside the accounts (its app/breaks.py);
// these routes pass requests on with the login cookie, the way family.js does:
//
//   GET  /api/breaks   the signed-in player's settings, for break.js on every
//                      game's subdomain (CORS, with the cookie): { enabled,
//                      play, break, snooze, canDismiss, clock, canChange }.
//                      Signed out, or if Bartenders doesn't answer, the
//                      defaults.
//   POST /api/breaks   { enabled, play, break, snooze, clock }: change your
//                      own, on /profile. A child may change only `clock` (the
//                      countdown to the next break in every game); a parent
//                      changes the rest on /family (POST /api/family/breaks).
//
// Nothing here is secret, but the answer is still only the signed-in
// player's own.

const DEFAULTS = { enabled: true, play: 30, break: 5, snooze: 5, canDismiss: true, clock: false, canChange: false };
const UNAVAILABLE = "That didn't work. Please try again in a minute.";

function pick(json, signedIn) {
  const out = { ...DEFAULTS, managed: false };
  if (json && typeof json === 'object') {
    if (typeof json.enabled === 'boolean') out.enabled = json.enabled;
    for (const k of ['play', 'break', 'snooze']) if (Number.isInteger(json[k])) out[k] = json[k];
    if (typeof json.canDismiss === 'boolean') out.canDismiss = json.canDismiss;
    if (typeof json.clock === 'boolean') out.clock = json.clock;
    out.managed = json.managed === true;
  }
  out.signedIn = signedIn;
  out.canChange = signedIn && !out.managed;
  return out;
}

// `upstream(path, { method, body, cookie })` asks Bartenders (account.js's).
function createBreaks({ upstream, readJson, cookieOf, available = true }) {
  async function get(req, send) {
    const cookie = cookieOf(req);
    if (!cookie || !available) return send(200, pick(null, false));
    let r;
    try {
      r = await upstream('/v1/breaks', { cookie });
    } catch (err) {
      console.error(`breaks: couldn't ask for settings: ${err.message}`);
      return send(503, { error: UNAVAILABLE });
    }
    if (r.status === 200) return send(200, pick(r.json, true));
    if (r.status === 401 || r.status === 404) return send(200, pick(null, false));
    return send(503, { error: UNAVAILABLE });
  }

  async function save(req, send) {
    const cookie = cookieOf(req);
    if (!cookie) return send(401, { error: 'Sign in first.' });
    if (!available) return send(503, { error: UNAVAILABLE });
    const body = await readJson(req);
    if (!body) return send(400, { error: "That didn't work." });
    const values = {};
    if (typeof body.enabled === 'boolean') values.enabled = body.enabled;
    if (typeof body.clock === 'boolean') values.clock = body.clock;
    for (const k of ['play', 'break', 'snooze']) if (body[k] !== undefined) values[k] = body[k];
    const r = await upstream('/v1/breaks', { method: 'POST', body: values, cookie });
    if (r.status === 200) return send(200, pick(r.json, true));
    if (r.status === 401 || r.status === 404) return send(401, { error: 'Sign in first.' });
    if (r.status === 400 && r.json && typeof r.json.error === 'string') return send(400, { error: r.json.error });
    if (r.status === 422) return send(400, { error: 'Use a whole number of minutes.' });
    return send(502, { error: UNAVAILABLE });
  }

  // Handles /api/breaks (returns true), or leaves the request alone.
  function handle(req, res, url, sendRaw) {
    if (url.pathname !== '/api/breaks') return false;
    const send = (status, body) => sendRaw(res, status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    }, JSON.stringify(body));
    let work;
    if (req.method === 'GET') work = get(req, send);
    else if (req.method === 'POST') work = save(req, send);
    else {
      send(404, { error: 'Not found' });
      return true;
    }
    work.catch((err) => {
      console.error(`breaks: ${err && err.message}`);
      if (!res.headersSent) send(502, { error: UNAVAILABLE });
    });
    return true;
  }

  return { handle };
}

module.exports = { createBreaks, DEFAULTS };
