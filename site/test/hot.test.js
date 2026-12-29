'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server.js');
const { createHot } = require('../hot.js');

const ENV = { BARTENDERS_URL: 'https://bartenders.cheetahmoongames.com', COOKIE_DOMAIN: 'cheetahmoongames.com' };

// Asks a createHot() directly, and waits for its answer.
const ask = (hot, method = 'GET') => new Promise((resolve) => {
  const send = (res, status, headers, body) => resolve({ status, body: JSON.parse(body) });
  assert.ok(hot.handle({ method }, {}, new URL('http://x/api/hot'), send));
});
const settle = () => new Promise((r) => setImmediate(r));

test('/api/hot gives anyone the order of the games, and nothing else', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init.headers.Cookie]);
    return new Response(JSON.stringify({ week: ['cars', '<b>', 7], month: ['boxer', 'cars'], players: ['Zed'], seconds: { cars: 60 } }));
  };
  const server = createServer(ENV, { fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/hot`, { headers: { Cookie: 'userjwt=zed' } });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(await res.json(), { week: ['cars'], month: ['boxer', 'cars'] });
    assert.deepStrictEqual(calls, [['https://bartenders.cheetahmoongames.com/v1/usage/popular', undefined]], 'no cookie is passed on');
  } finally { await new Promise((r) => server.close(r)); }
});

test('the answer is kept, then refreshed behind an old one', async () => {
  let time = 1e12;
  let asked = 0;
  const hot = createHot({
    now: () => time,
    upstream: async () => { asked += 1; return { status: 200, json: { week: [`g${asked}`], month: [] } }; },
  });
  const [a, b] = await Promise.all([ask(hot), ask(hot)]);
  assert.deepStrictEqual([a.body.week, b.body.week, asked], [['g1'], ['g1'], 1]);
  time += 9 * 60_000;
  assert.deepStrictEqual([(await ask(hot)).body.week, asked], [['g1'], 1]);
  time += 2 * 60_000;
  assert.deepStrictEqual((await ask(hot)).body.week, ['g1']);
  await settle();
  assert.deepStrictEqual([(await ask(hot)).body.week, asked], [['g2'], 2]);
  time += 25 * 60 * 60_000;
  assert.deepStrictEqual((await ask(hot)).body.week, ['g3'], "a day-old answer isn't shown");
});

test("if Bartenders can't say, neither can we, but the next to ask tries again", async () => {
  let time = 1e12;
  let answer = () => { throw new Error('asleep'); };
  const hot = createHot({ now: () => time, upstream: async () => answer() });
  assert.strictEqual((await ask(hot)).status, 503);
  answer = () => ({ status: 200, json: { week: 'cars' } });
  assert.strictEqual((await ask(hot)).status, 503);
  answer = () => ({ status: 200, json: { week: ['cars'], month: ['cars'] } });
  assert.strictEqual((await ask(hot)).status, 200);
  answer = () => ({ status: 500, json: null });
  time += 60 * 60_000;
  assert.deepStrictEqual((await ask(hot)).body.week, ['cars']);
  await settle();
  assert.deepStrictEqual((await ask(hot)).body.week, ['cars'], 'the old answer still does');
  assert.strictEqual((await ask(hot, 'POST')).status, 404);
  assert.strictEqual((await ask(createHot({ upstream: null, available: false }))).status, 503);
});
