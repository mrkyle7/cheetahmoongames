'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createServer } = require('../server.js');
const { gameOf } = require('../usage.js');
const rules = require('../public/break.js');
const page = require('../public/usage-page.js');

const ENV = { BARTENDERS_URL: 'https://bartenders.cheetahmoongames.com', COOKIE_DOMAIN: 'cheetahmoongames.com' };
const BOXER = 'https://boxer.cheetahmoongames.com';
const HERE = 'https://cheetahmoongames.com';
const UNLOCK = '__Host-bocadmin=abc_DEF-123';

// --- What break.js counts and sends ---------------------------------------

test('play is added up between looks, and only while playing', () => {
  let m = rules.meter(null, 1000, true);
  m = rules.meter(m, 1015, true);
  m = rules.meter(m, 1030, false); // stopped
  m = rules.meter(m, 1045, true);
  m = rules.meter(m, 1060, true);
  assert.deepStrictEqual([m.seconds, m.since, m.until], [45, 1000, 1060]);
  m = rules.meter(m, 9000, true); // the device slept
  assert.strictEqual(m.seconds, 75);
});

test('reported after half a minute, then every two, and as the page is left', () => {
  const m = { sent: true, seconds: 100, since: 1000, until: 1100, seen: 1100, active: true };
  assert.strictEqual(rules.reportDue(m, 1100, false), false);
  assert.strictEqual(rules.reportDue(m, 1100, true), true);
  assert.strictEqual(rules.reportDue(m, 1119, false), false);
  assert.strictEqual(rules.reportDue(m, 1120, false), true);
  assert.strictEqual(rules.reportDue({ ...m, seconds: 30, sent: undefined }, 1030, false), true);
  assert.strictEqual(rules.reportDue({ ...m, seconds: 2 }, 1300, true), false, 'a glance');
  assert.deepStrictEqual(rules.reportOf(m, 1120.4), { seconds: 100, since: 120, until: 20 });
  assert.deepStrictEqual(rules.reportOf({ ...m, seconds: 5.6, since: 1000, until: 1005.6 }, 1005.6), { seconds: 6, since: 6, until: 0 });
});

test("a report that doesn't get through is sent with the next, for an hour", () => {
  const sent = { seconds: 100, since: 1000, until: 1100 };
  const now = { seconds: 20, since: 1110, until: 1130, seen: 1130, active: true };
  assert.deepStrictEqual(rules.putBack(now, sent, 1130), { seconds: 120, since: 1000, until: 1130, seen: 1130, active: true });
  assert.strictEqual(rules.putBack({ ...now, seconds: 0 }, sent, 1130).until, 1100);
  assert.strictEqual(rules.putBack(now, sent, 1000 + 3601), now);
});

// --- The routes -------------------------------------------------------------

test('the game is the address of the page', () => {
  assert.strictEqual(gameOf(BOXER, 'cheetahmoongames.com'), 'boxer');
  assert.strictEqual(gameOf(HERE, 'cheetahmoongames.com'), 'home');
  for (const bad of ['https://evil.com', 'http://boxer.cheetahmoongames.com', 'https://a.b.cheetahmoongames.com', 'https://xcheetahmoongames.com', 'null', undefined]) {
    assert.strictEqual(gameOf(bad, 'cheetahmoongames.com'), null, String(bad));
  }
});

async function withSite(answer, fn) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push({ key: `${init.method} ${u.pathname}${u.search}`, cookie: init.headers.Cookie, body: init.body && JSON.parse(init.body) });
    return answer(u, init);
  };
  const server = createServer(ENV, { fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (method, path, { cookie, body, origin } = {}) => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, method, path,
      headers: { Host: 'cheetahmoongames.com', ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}) },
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
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  try { await fn(ask, calls); } finally { await new Promise((r) => server.close(r)); }
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

test("a game's report goes on to Bartenders with the player's cookie and the game's own name", async () => {
  await withSite(() => json({ ok: true }, 202), async (ask, calls) => {
    const r = await ask('POST', '/api/usage', { cookie: 'userjwt=zed', origin: BOXER, body: { seconds: 60, since: 60, until: 0, game: 'cars', user: 'x' } });
    assert.strictEqual(r.status, 202);
    assert.strictEqual(r.headers['access-control-allow-origin'], BOXER);
    assert.strictEqual(r.headers['access-control-allow-credentials'], 'true');
    assert.deepStrictEqual(calls, [{ key: 'POST /v1/usage', cookie: 'userjwt=zed', body: { game: 'boxer', seconds: 60, since: 60, until: 0 } }]);
  });
});

test('reports from anyone else, or that make no sense, go nowhere', async () => {
  const body = { seconds: 60, since: 60, until: 0 };
  await withSite(() => json({}), async (ask, calls) => {
    assert.strictEqual((await ask('POST', '/api/usage', { origin: BOXER, body })).status, 401);
    assert.strictEqual((await ask('POST', '/api/usage', { cookie: 'userjwt=zed', origin: 'https://evil.com', body })).status, 403);
    assert.strictEqual((await ask('POST', '/api/usage', { cookie: 'userjwt=zed', body })).status, 403);
    assert.strictEqual((await ask('POST', '/api/usage', { cookie: 'userjwt=zed', origin: BOXER, body: { seconds: '60' } })).status, 400);
    assert.strictEqual((await ask('GET', '/api/usage', { cookie: 'userjwt=zed', origin: BOXER })).status, 404);
    assert.deepStrictEqual(calls, []);
  });
});

test('the page is shown to an admin with an unlocked browser', async () => {
  const report = { days: 8, players: [{ name: 'Zed', child: true }], sessions: [[0, 'boxer', 1, 61, 60]], more: false };
  await withSite(() => json(report), async (ask, calls) => {
    const r = await ask('GET', '/api/admin/usage?days=8', { cookie: `userjwt=kyle; ${UNLOCK}` });
    assert.deepStrictEqual(r.json, { players: report.players, sessions: report.sessions, more: false });
    assert.strictEqual(r.headers['cache-control'], 'no-store');
    await ask('GET', '/api/admin/usage?days=8%26x=1', { cookie: 'userjwt=kyle; __Host-bocadmin=a"b' });
    assert.deepStrictEqual(calls.map((c) => [c.key, c.cookie]), [
      ['GET /v1/admin/usage?days=8', `userjwt=kyle; ${UNLOCK}`],
      ['GET /v1/admin/usage?days=8', 'userjwt=kyle'],
    ]);
  });
});

test("Bartenders' no is a no", async () => {
  const answers = [json({ error: 'x' }, 401), json({ error: 'x', admin_locked: true }, 403), json({ error: 'x' }, 403), json({ players: ['leak'] }, 500)];
  await withSite(() => answers.shift(), async (ask) => {
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await ask('GET', '/api/admin/usage', { cookie: 'userjwt=kyle' }));
    assert.deepStrictEqual(got.map((r) => [r.status, r.json.locked]), [[401, undefined], [403, true], [403, undefined], [502, undefined]]);
    assert.ok(!got.some((r) => /leak/.test(r.text)));
    assert.strictEqual((await ask('GET', '/api/admin/usage')).status, 401);
  });
});

test("no game's page can use the admin routes, even in an unlocked browser", async () => {
  await withSite(() => json({}), async (ask, calls) => {
    for (const [method, path] of [['GET', '/api/admin/usage'], ['POST', '/api/admin/unlock'], ['POST', '/api/admin/unlock/confirm']]) {
      for (const origin of [BOXER, 'https://evil.com', 'null']) {
        const r = await ask(method, path, { cookie: `userjwt=kyle; ${UNLOCK}`, origin, body: { token: 't' } });
        assert.strictEqual(r.status, 403, `${method} ${path} from ${origin}`);
        assert.strictEqual(r.headers['access-control-allow-origin'], undefined);
      }
    }
    assert.strictEqual((await ask('POST', '/api/admin/unlock', { cookie: 'userjwt=kyle' })).status, 403, 'no origin');
    assert.deepStrictEqual(calls, []);
  });
});

test('unlocking: an emailed link to this page, then a cookie for this site only', async () => {
  const good = '__Host-bocadmin=new; HttpOnly; Max-Age=43200; Path=/; SameSite=Strict; Secure';
  await withSite((u) => {
    if (u.pathname === '/v1/admin/unlock') return json({ message: 'Email sent' }, 202);
    const headers = new Headers();
    headers.append('Set-Cookie', good);
    headers.append('Set-Cookie', '__Host-bocadmin=wide; Domain=cheetahmoongames.com; Path=/');
    headers.append('Set-Cookie', 'userjwt=other; Path=/');
    return json({ ok: true }, 200, headers);
  }, async (ask, calls) => {
    assert.strictEqual((await ask('POST', '/api/admin/unlock', { cookie: 'userjwt=kyle', origin: HERE, body: { trust: 'yes' } })).status, 202);
    const r = await ask('POST', '/api/admin/unlock/confirm', { cookie: 'userjwt=kyle', origin: HERE, body: { token: 'tok' } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.headers['set-cookie'], [good]);
    assert.ok(!r.text.includes('new'));
    assert.deepStrictEqual(calls.map((c) => [c.key, c.body]), [['POST /v1/admin/unlock', { page: 'usage', trust: false }], ['POST /v1/admin/unlock/confirm', { token: 'tok', trust: false }]]);
    // On a device they trust, Bartenders is asked for a longer one.
    await ask('POST', '/api/admin/unlock', { cookie: 'userjwt=kyle', origin: HERE, body: { trust: true } });
    await ask('POST', '/api/admin/unlock/confirm', { cookie: 'userjwt=kyle', origin: HERE, body: { token: 'tok', trust: true } });
    assert.deepStrictEqual(calls.slice(2).map((c) => c.body), [{ page: 'usage', trust: true }, { token: 'tok', trust: true }]);
  });
});

test("the page itself holds no data, isn't framed and isn't play", async () => {
  await withSite(() => json({}), async (ask, calls) => {
    const r = await ask('GET', '/admin/usage');
    assert.strictEqual(r.status, 200);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.ok(!r.text.includes('break.js'));
    assert.match((await ask('GET', '/admin/usage.js')).headers['content-type'], /javascript/);
    assert.strictEqual((await ask('GET', '/admin')).headers.location, 'https://bartenders.cheetahmoongames.com/admin');
    assert.deepStrictEqual(calls, []);
  });
});

// --- What the page adds up ---------------------------------------------------

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime() / 1000;
const NOW = new Date(2026, 11, 23, 20, 0).getTime();
const DATA = {
  players: [{ name: 'Ann', child: false }, { name: 'Kit', child: true }],
  sessions: [
    [0, 'boxer', at(23, 18, 30), at(23, 19, 30), 1800],
    [1, 'cars', at(22, 23, 30), at(23, 0, 30), 3600],
    [0, 'cars', at(17, 9), at(17, 9, 10), 600],
    [1, 'boxer', at(10, 9), at(10, 9, 10), 600],
  ],
};

test('play is shared over the days and hours it covers', () => {
  const s = page.summarise(DATA, { now: NOW, days: 7 });
  assert.strictEqual(s.total, 6000);
  assert.deepStrictEqual(s.slots.map((d) => d.seconds), [600, 0, 0, 0, 0, 1800, 3600]);
  assert.deepStrictEqual([0, 9, 18, 19, 23].map((h) => s.hours[h].seconds), [1800, 600, 900, 900, 1800]);
  assert.strictEqual(s.sittings.length, 3, 'the 10th is too long ago');
  assert.deepStrictEqual(s.games.map((g) => [g.key, g.seconds, g.sittings, g.others.length]), [['cars', 4200, 2, 2], ['boxer', 1800, 1, 1]]);
  assert.deepStrictEqual(s.players.map((p) => [p.key, p.seconds, p.others[0]]), [[1, 3600, 'cars'], [0, 2400, 'boxer']]);
});

test('today, one game, one player, and weeks', () => {
  assert.strictEqual(page.summarise(DATA, { now: NOW, days: 1 }).total, 3600);
  assert.strictEqual(page.summarise(DATA, { now: NOW, days: 30, game: 'cars' }).total, 4200);
  assert.strictEqual(page.summarise(DATA, { now: NOW, days: 30, player: 0 }).total, 2400);
  const year = page.summarise(DATA, { now: NOW, days: 364 });
  assert.strictEqual(year.weekly, true);
  assert.strictEqual(year.slots.length, 52);
  assert.strictEqual(year.total, 6600);
});

test("who's playing now", () => {
  const now = at(23, 20) * 1000;
  assert.strictEqual(page.isNow(at(23, 19, 58), now), true);
  assert.strictEqual(page.isNow(at(23, 19, 56), now), false);
});

test('said for people', () => {
  assert.deepStrictEqual([0, 45, 59.6, 60, 3540, 3600, 3900].map(page.duration), ['0 min', '45 sec', '60 sec', '1 min', '59 min', '1 h', '1 h 5 min']);
  assert.strictEqual(page.gameName('kings-keep', { 'kings-keep': "King's Keep" }), "King's Keep");
  assert.strictEqual(page.gameName('new-game', {}), 'New Game');
  assert.strictEqual(page.gameName('home', {}), 'Home page');
  assert.strictEqual(page.scaleTop(4000), 7200);
});
