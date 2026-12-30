'use strict';

// Break reminders: the rules in public/break.js (run here in Node), and the
// home page's /break.js and /api/breaks.

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const rules = require('../public/break.js');
const { createServer } = require('../server.js');

const M = 60;
const T0 = 1_800_000_000;
const ADULT = { enabled: true, play: 30, break: 5, snooze: 5, canDismiss: true };
const CHILD = { ...ADULT, canDismiss: false };

// Plays (active) every 15 seconds from `from` to `to`, returning the state
// and what was last shown.
function play(state, settings, from, to, { busy = false, active = true } = {}) {
  let r = { state, show: 'none' };
  for (let t = from; t <= to; t += 15) r = rules.step(r.state, settings, t, active, busy);
  return r;
}

test('nothing until 30 minutes of play, then the reminder', () => {
  let r = play(null, ADULT, T0, T0 + 29 * M + 45);
  assert.strictEqual(r.show, 'none');
  assert.strictEqual(r.state.start, T0);
  r = rules.step(r.state, ADULT, T0 + 30 * M, true, false);
  assert.strictEqual(r.show, 'reminder');
  assert.strictEqual(rules.minutesPlayed(r.state, T0 + 30 * M), 30);
});

test('not playing never starts the clock', () => {
  const r = play(null, ADULT, T0, T0 + 60 * M, { active: false });
  assert.deepStrictEqual(r, { state: null, show: 'none' });
});

test('5 minutes away is a break and starts the clock again; less is not', () => {
  let r = play(null, ADULT, T0, T0 + 20 * M);
  // 4 minutes away (another game, a cup of tea): still the same stretch.
  r = play(r.state, ADULT, T0 + 24 * M, T0 + 30 * M);
  assert.strictEqual(r.show, 'reminder');
  assert.strictEqual(r.state.start, T0);
  // 5 minutes away.
  r = rules.step(r.state, ADULT, T0 + 35 * M, true, false);
  assert.strictEqual(r.show, 'none');
  assert.strictEqual(r.state.start, T0 + 35 * M);
});

test('time not playing in the middle still counts if it is shorter than a break', () => {
  let r = play(null, ADULT, T0, T0 + 10 * M);
  r = play(r.state, ADULT, T0 + 10 * M, T0 + 14 * M, { active: false });
  r = play(r.state, ADULT, T0 + 14 * M, T0 + 30 * M);
  assert.strictEqual(r.show, 'reminder');
});

test('the player and parent settings change the times', () => {
  const s = { ...ADULT, play: 10, break: 2 };
  let r = play(null, s, T0, T0 + 10 * M);
  assert.strictEqual(r.show, 'reminder');
  r = rules.step(r.state, s, T0 + 12 * M, true, false);
  assert.strictEqual(r.show, 'none', 'a 2 minute break is enough');
});

test('turned off: never shown', () => {
  const r = play(null, { ...ADULT, enabled: false }, T0, T0 + 120 * M);
  assert.strictEqual(r.show, 'none');
});

test('snooze puts it off by the snooze time; keep playing by a whole stretch', () => {
  let r = play(null, ADULT, T0, T0 + 30 * M);
  let s = rules.snooze(r.state, ADULT, T0 + 30 * M);
  assert.strictEqual(s.due, T0 + 35 * M);
  r = play(s, ADULT, T0 + 30 * M, T0 + 34 * M + 45);
  assert.strictEqual(r.show, 'none');
  r = rules.step(r.state, ADULT, T0 + 35 * M, true, false);
  assert.strictEqual(r.show, 'reminder');
  assert.ok(rules.canSnooze(r.state, ADULT), 'grown-ups can snooze again and again');
  s = rules.keepPlaying(r.state, ADULT, T0 + 35 * M);
  assert.strictEqual(s.due, T0 + 65 * M);
  assert.strictEqual(rules.step(s, ADULT, T0 + 64 * M, true, false).show, 'none');
});

test('a busy live game holds the reminder back until the level is over, for at most 10 minutes', () => {
  let r = play(null, ADULT, T0, T0 + 33 * M, { busy: true });
  assert.strictEqual(r.show, 'none');
  r = rules.step(r.state, ADULT, T0 + 33 * M + 15, true, false);
  assert.strictEqual(r.show, 'reminder', 'between levels');
  r = play(null, ADULT, T0, T0 + 40 * M, { busy: true });
  assert.strictEqual(r.show, 'reminder', 'busy for too long');
});

test("a child who can't dismiss it: a minute's warning, one snooze, then a break they can't skip", () => {
  let r = play(null, CHILD, T0, T0 + 30 * M);
  assert.strictEqual(r.show, 'warning');
  assert.strictEqual(r.remaining, M);
  assert.ok(rules.canSnooze(r.state, CHILD));
  assert.strictEqual(rules.keepPlaying(r.state, CHILD, T0 + 30 * M), r.state, 'no "keep playing"');
  let s = rules.snooze(r.state, CHILD, T0 + 30 * M);
  assert.strictEqual(s.due, T0 + 35 * M);
  r = play(s, CHILD, T0 + 30 * M, T0 + 35 * M);
  assert.strictEqual(r.show, 'warning');
  assert.ok(!rules.canSnooze(r.state, CHILD), 'only one snooze');
  assert.strictEqual(rules.snooze(r.state, CHILD, T0 + 35 * M), r.state);
  r = play(r.state, CHILD, T0 + 35 * M, T0 + 36 * M);
  assert.strictEqual(r.show, 'lock');
  assert.strictEqual(r.remaining, 5 * M);
  // Covered: playing doesn't count, and it stays for the whole break.
  r = play(r.state, CHILD, T0 + 36 * M, T0 + 40 * M + 45);
  assert.strictEqual(r.show, 'lock');
  assert.strictEqual(r.remaining, 15);
  r = rules.step(r.state, CHILD, T0 + 41 * M, true, false);
  assert.strictEqual(r.show, 'none');
  assert.strictEqual(r.state.start, T0 + 41 * M, 'a fresh stretch');
});

test("a child who can't dismiss it can start the break straight away", () => {
  const r = play(null, CHILD, T0, T0 + 30 * M);
  const s = rules.startBreak(r.state, CHILD, T0 + 30 * M + 10);
  assert.strictEqual(rules.step(s, CHILD, T0 + 31 * M, true, false).show, 'lock');
  assert.strictEqual(rules.step(s, CHILD, T0 + 35 * M + 10, true, false).show, 'none');
  assert.strictEqual(rules.startBreak(r.state, ADULT, T0), r.state, 'grown-ups take theirs on the honour system');
});

test('a busy game holds back a child\'s break too, then it starts straight away', () => {
  let r = play(null, CHILD, T0, T0 + 34 * M, { busy: true });
  assert.strictEqual(r.show, 'none');
  r = rules.step(r.state, CHILD, T0 + 34 * M + 15, true, false);
  assert.strictEqual(r.show, 'lock');
});

test('if a parent lets the child dismiss it after all, the cover goes', () => {
  const r = play(null, CHILD, T0, T0 + 32 * M);
  assert.strictEqual(r.show, 'lock');
  assert.strictEqual(rules.step(r.state, ADULT, T0 + 32 * M + 15, true, false).show, 'reminder');
});

test('the cookies say what they should, and nonsense in them is ignored', () => {
  const s = { start: T0, last: T0 + 100, due: T0 + 1800, snoozes: 1, lock: 0 };
  assert.deepStrictEqual(rules.parsePlay(rules.formatPlay(s)), s);
  for (const bad of ['', 'x', '1.2.3', '1.2.3.4.x', '-1.2.3.4.5', '1.2.3.4.5.6']) assert.strictEqual(rules.parsePlay(bad), null);
  const set = { enabled: false, play: 45, break: 10, snooze: 3, canDismiss: false, clock: true, canChange: true };
  assert.deepStrictEqual(rules.parseSettingsCookie(rules.formatSettingsCookie(T0, set)), { fetched: T0, settings: set });
  assert.strictEqual(rules.parseSettingsCookie('1.2.3'), null);
  // A cookie from before the clock still reads, with the clock off.
  assert.strictEqual(rules.parseSettingsCookie(T0 + '.1.30.5.5.1.0').settings.clock, false);
  // Out of range: kept to the limits.
  assert.deepStrictEqual(rules.cleanSettings({ play: 1, break: 1000, snooze: 'x' }), {
    enabled: true, play: 5, break: 60, snooze: 5, canDismiss: true, clock: false, canChange: false,
  });
});

test('the countdown in live games counts to the next reminder', () => {
  // Off unless they turn it on (the page checks `clock`); it counts either way.
  assert.strictEqual(rules.cleanSettings({}).clock, false);
  assert.strictEqual(rules.untilBreak(null, ADULT, T0), 30 * M);
  let r = play(null, ADULT, T0, T0 + 10 * M);
  assert.strictEqual(rules.untilBreak(r.state, ADULT, T0 + 10 * M), 20 * M);
  assert.strictEqual(rules.untilBreak(rules.snooze(r.state, ADULT, T0 + 31 * M), ADULT, T0 + 31 * M), 5 * M);
  assert.strictEqual(rules.untilBreak(r.state, ADULT, T0 + 40 * M), 0); // due, held back by a busy game
  assert.strictEqual(rules.untilBreak(r.state, { ...ADULT, enabled: false }, T0), null);
  r = play(null, CHILD, T0, T0 + 32 * M);
  assert.strictEqual(r.show, 'lock');
  assert.strictEqual(rules.untilBreak(r.state, CHILD, T0 + 32 * M), null); // on a break
  assert.deepStrictEqual([0, 59, 61, 600, 29 * M + 5, 75 * M + 9].map(rules.countdown), ['0:00', '0:59', '1:01', '10:00', '29:05', '1:15:09']);
});

test('the clock going backwards starts a fresh stretch', () => {
  const r = play(null, ADULT, T0, T0 + 10 * M);
  assert.strictEqual(rules.step(r.state, ADULT, T0 - 10 * M, true, false).state.start, T0 - 10 * M);
});

// --- The home page's routes ---------------------------------------------

const ENV = { BARTENDERS_URL: 'https://bartenders.cheetahmoongames.com', COOKIE_DOMAIN: 'cheetahmoongames.com' };

function fakeBartenders(answer) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const cookie = (init.headers.Cookie || '').replace('userjwt=', '');
    calls.push({ key: `${init.method} ${u.pathname}`, cookie, body: init.body ? JSON.parse(init.body) : undefined });
    if (cookie !== 'zed') return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
    return answer(u, init);
  };
  return { fetchImpl, calls };
}

async function withSite(bartenders, fn) {
  const server = createServer(ENV, { fetchImpl: bartenders.fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const ask = (method, path, { cookie, body, origin } = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, method, path,
      headers: {
        ...(cookie ? { Cookie: `userjwt=${cookie}` } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(origin ? { Origin: origin } : {}),
      },
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
  try {
    await fn(ask);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const SAVED = { enabled: true, play: 20, break: 10, snooze: 2, canDismiss: false, clock: true, managed: true };

test('/break.js is served for every game to load', async () => {
  await withSite(fakeBartenders(() => new Response('{}')), async (ask) => {
    const r = await ask('GET', '/break.js');
    assert.strictEqual(r.status, 200);
    assert.match(r.headers['content-type'], /javascript/);
    assert.match(r.headers['cache-control'], /max-age=3600/);
    assert.match(r.text, /cheetahmoon:pause/);
  });
});

test("/api/breaks gives the signed-in player's settings to the games, and the defaults to anyone else", async () => {
  const b = fakeBartenders(() => new Response(JSON.stringify({ ...SAVED, token: 'secret' }), { status: 200 }));
  await withSite(b, async (ask) => {
    const r = await ask('GET', '/api/breaks', { cookie: 'zed', origin: 'https://boxer.cheetahmoongames.com' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json, { ...SAVED, signedIn: true, canChange: false });
    assert.strictEqual(r.headers['access-control-allow-origin'], 'https://boxer.cheetahmoongames.com');
    assert.strictEqual(r.headers['access-control-allow-credentials'], 'true');
    const other = await ask('GET', '/api/breaks', { origin: 'https://evil.example.com' });
    assert.strictEqual(other.headers['access-control-allow-origin'], undefined);
    assert.deepStrictEqual(other.json, {
      enabled: true, play: 30, break: 5, snooze: 5, canDismiss: true, clock: false, canChange: false, managed: false, signedIn: false,
    });
    const stranger = await ask('GET', '/api/breaks', { cookie: 'someone' });
    assert.strictEqual(stranger.json.signedIn, false);
  });
  assert.deepStrictEqual(b.calls.map((c) => [c.key, c.cookie]), [['GET /v1/breaks', 'zed'], ['GET /v1/breaks', 'someone']]);
});

test('a grown-up changes their own; only the settings are passed on', async () => {
  const b = fakeBartenders((u, init) => {
    if (init.method === 'POST') return new Response(JSON.stringify({ ...JSON.parse(init.body), canDismiss: true, managed: false }), { status: 200 });
    return new Response('{}', { status: 500 });
  });
  await withSite(b, async (ask) => {
    const r = await ask('POST', '/api/breaks', { cookie: 'zed', body: { enabled: true, play: 45, break: 5, snooze: 5, clock: true, canDismiss: false, id: 'someone' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.canChange, true);
    assert.strictEqual((await ask('POST', '/api/breaks', { body: { play: 45 } })).status, 401);
  });
  assert.deepStrictEqual(b.calls[0].body, { enabled: true, clock: true, play: 45, break: 5, snooze: 5 });
});

test("Bartenders' reasons are passed on, and a sleeping Bartenders isn't an error for the games", async () => {
  const b = fakeBartenders((u, init) => (init.method === 'POST'
    ? new Response(JSON.stringify({ error: 'A grown-up looks after your break reminders.' }), { status: 400 })
    : new Response('{}', { status: 503 })));
  await withSite(b, async (ask) => {
    const r = await ask('POST', '/api/breaks', { cookie: 'zed', body: { play: 45 } });
    assert.deepStrictEqual([r.status, r.json], [400, { error: 'A grown-up looks after your break reminders.' }]);
    assert.strictEqual((await ask('GET', '/api/breaks', { cookie: 'zed' })).status, 503);
  });
});

test("a parent sets a child's reminders through /api/family/breaks", async () => {
  const b = fakeBartenders(() => new Response(JSON.stringify({ me: {}, children: [] }), { status: 200 }));
  await withSite(b, async (ask) => {
    const r = await ask('POST', '/api/family/breaks', { cookie: 'zed', body: { id: 'u2', play: 20, canDismiss: false } });
    assert.strictEqual(r.status, 200);
  });
  assert.deepStrictEqual(b.calls.map((c) => [c.key, c.body]), [['POST /v1/family/breaks', { id: 'u2', play: 20, canDismiss: false }]]);
});
