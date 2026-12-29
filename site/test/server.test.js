'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createServer } = require('../server.js');

const ENV = {
  BARTENDERS_URL: 'https://bartenders.cheetahmoongames.com/',
  COOKIE_DOMAIN: 'cheetahmoongames.com',
};

async function withServer(env, fn) {
  const server = createServer(env);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  // Raw http so redirects are not followed and every Set-Cookie is visible.
  const request = (method, path, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
  try {
    await fn(request);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('serves the home page with links to every game', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.match(res.body, /Cheetah Moon Games/);
    assert.match(res.body, /https:\/\/bartenders\.cheetahmoongames\.com\//);
    assert.match(res.body, /https:\/\/boxer\.cheetahmoongames\.com\//);
    assert.match(res.headers['strict-transport-security'], /includeSubDomains/);
    assert.strictEqual(res.headers['set-cookie'], undefined);
  });
});

test('every image the home page references is served', async () => {
  await withServer(ENV, async (get) => {
    const page = await get('GET', '/');
    const refs = [...page.body.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length >= 2);
    for (const ref of refs) {
      const res = await get('GET', ref);
      assert.strictEqual(res.status, 200, ref);
      assert.match(res.headers['cache-control'], /max-age/);
    }
  });
});

test('old Bartenders links redirect to the subdomain, keeping path and query', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/game?id=abc-123');
    assert.strictEqual(res.status, 307);
    assert.strictEqual(res.headers.location, 'https://bartenders.cheetahmoongames.com/game?id=abc-123');
    // Old Bartenders asset URLs go there too; only /assets/ belongs to this site.
    const asset = await get('GET', '/static/bartenders.png');
    assert.strictEqual(asset.headers.location, 'https://bartenders.cheetahmoongames.com/static/bartenders.png');
  });
});

test('posts redirect with 307 so the method is kept', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('POST', '/login');
    assert.strictEqual(res.status, 307);
    assert.strictEqual(res.headers.location, 'https://bartenders.cheetahmoongames.com/login');
  });
});

test('serves a service worker that unregisters itself', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/sw.js');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /javascript/);
    assert.match(res.body, /unregister\(\)/);
  });
});

test('installable as an app that opens without the browser bar', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/manifest.webmanifest');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /^application\/manifest\+json/);
    const manifest = JSON.parse(res.body);
    assert.strictEqual(manifest.display, 'standalone');
    assert.strictEqual(manifest.start_url, '/');
    for (const size of ['192x192', '512x512']) {
      const icon = manifest.icons.find((i) => i.sizes === size && i.purpose === 'any');
      assert.ok(icon, size);
      assert.strictEqual((await get('GET', icon.src)).status, 200, icon.src);
    }
    assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
    assert.strictEqual((await get('GET', '/assets/icons/apple-touch-icon.png')).status, 200);
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(__dirname, '..', 'public');
    for (const page of fs.readdirSync(dir).filter((f) => f.endsWith('.html'))) {
      const html = fs.readFileSync(path.join(dir, page), 'utf8');
      assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/, page);
      assert.match(html, /<link rel="apple-touch-icon" href="\/assets\/icons\/apple-touch-icon\.png">/, page);
      assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/, page);
    }
  });
});

test('moves an old host-only login cookie onto the shared domain', async () => {
  await withServer(ENV, async (get) => {
    for (const path of ['/', '/game?id=1']) {
      const res = await get('GET', path, { cookie: 'theme=dark; userjwt=tok123' });
      const [del, set] = res.headers['set-cookie'];
      assert.match(del, /^userjwt=""; Max-Age=0/);
      assert.doesNotMatch(del, /Domain/);
      assert.match(set, /^userjwt=tok123; Domain=cheetahmoongames\.com; HttpOnly; Max-Age=1209600/);
      assert.match(set, /SameSite=Strict/);
    }
  });
});

test('with both copies present only the stale host-only cookie is removed', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/', { cookie: 'userjwt=old; userjwt=new' });
    assert.deepStrictEqual(res.headers['set-cookie'], ['userjwt=""; Max-Age=0; Path=/; SameSite=Lax']);
  });
});

test('no cookie changes without a login or without COOKIE_DOMAIN', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/', { cookie: 'theme=dark' });
    assert.strictEqual(res.headers['set-cookie'], undefined);
  });
  await withServer({ BARTENDERS_URL: ENV.BARTENDERS_URL }, async (get) => {
    const res = await get('GET', '/', { cookie: 'userjwt=tok' });
    assert.strictEqual(res.headers['set-cookie'], undefined);
  });
});

test('asset paths cannot escape the assets folder', async () => {
  await withServer(ENV, async (get) => {
    for (const p of ['/assets/..%2fserver.js', '/assets/..%2f..%2fpackage.json', '/assets/', '/assets/%E0%A4%A']) {
      const res = await get('GET', p);
      assert.strictEqual(res.status, 404, p);
    }
  });
});

test('without BARTENDERS_URL unknown paths are 404s', async () => {
  await withServer({}, async (get) => {
    assert.strictEqual((await get('GET', '/game')).status, 404);
    assert.strictEqual((await get('GET', '/')).status, 200);
  });
});

test('health check', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/healthz');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body, 'ok');
  });
});

test('/api/my-games needs a signed-in player', async () => {
  await withServer(ENV, async (get) => {
    const res = await get('GET', '/api/my-games');
    assert.strictEqual(res.status, 401);
    assert.match(res.headers['cache-control'], /no-store/);
    const bad = await get('GET', '/api/my-games', { cookie: 'userjwt=not.a.jwt' });
    assert.strictEqual(bad.status, 401);
  });
});

// Every game's logo has the Cheetah Moon in it: a gold moon with a cheetah's
// dark spots (ADDING_A_GAME.md, "The Cheetah Moon").
test('every new game card has the Cheetah Moon in its art', async () => {
  // Cards from before this was checked. Some show the Moon without the class,
  // some have none. Take one off when its art is redone; never add a new game.
  const OLDER = ['flag', 'fishtales', 'mermaids', 'cars', 'pirates', 'builder', 'spells', 'dusty', 'fairies', 'shapeshifter',
    'shapes', 'etymon', 'guess', 'mylife', 'adventure', 'leaves'];
  await withServer(ENV, async (get) => {
    const html = (await get('GET', '/')).body.replace(/<!--[\s\S]*?-->/g, '');
    const cards = [...html.matchAll(/<a class="game ([\w-]+)"[\s\S]*?<\/a>/g)];
    assert.ok(cards.length > OLDER.length);
    for (const [card, name] of cards) {
      if (OLDER.includes(name)) continue;
      const moon = /<g class="cheetah-moon"[^>]*>([\s\S]*?)<\/g>/.exec(card);
      assert.ok(moon, `the ${name} card needs a <g class="cheetah-moon"> in its art`);
      assert.ok((moon[1].match(/<(circle|ellipse|path)\b/g) || []).length >= 4, `the ${name} card's Moon needs its spots`);
    }
  });
});

test('every game card says who made it, for the "Made by" filter', async () => {
  await withServer(ENV, async (get) => {
    const cards = [...(await get('GET', '/')).body.matchAll(/<a class="game ([\w-]+)"[^>]*>/g)];
    assert.ok(cards.length > 0);
    for (const [tag, name] of cards) assert.match(tag, /data-author="[^"\s][^"]*"/, `the ${name} card needs a data-author`);
  });
});

test('every game card says when it was added, for the "New" filter and badge', async () => {
  await withServer(ENV, async (get) => {
    const cards = [...(await get('GET', '/')).body.matchAll(/<a class="game ([\w-]+)"[^>]*>/g)];
    assert.ok(cards.length > 0);
    for (const [tag, name] of cards) {
      const added = (/data-added="(\d{4}-\d{2}-\d{2})"/.exec(tag) || [])[1];
      const at = Date.parse(added);
      assert.ok(at && new Date(at).toISOString().startsWith(added), `the ${name} card needs a data-added, as YYYY-MM-DD`);
      // A date far ahead, such as the wrong year, would leave it "new" for too long.
      assert.ok(at < Date.now() + 30 * 86400000, `the ${name} card's data-added is a long way ahead`);
    }
  });
});
