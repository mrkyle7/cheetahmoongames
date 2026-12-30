'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server.js');

const VERSION = require('../package.json').version;

async function withServer(fn, options) {
  const server = createServer(options);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('serves the game at /', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/`);
    assert.strictEqual(res.status, 200);
    assert.match(await res.text(), /<title>[^<]+<\/title>/);
  });
});

test('health check', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/healthz`);
    assert.strictEqual(res.status, 200);
  });
});

test('paths cannot escape public/', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/..%2fserver.js`);
    assert.strictEqual(res.status, 404);
  });
});

test('/api/me says who is signed in', async () => {
  const auth = {
    player: async (req) => (req.headers.cookie === 'userjwt=ok' ? { id: 'u1', name: 'Ann' } : null),
    loginUrl: (next) => `https://cheetahmoongames.com/login?next=${encodeURIComponent(next)}`,
  };
  await withServer(async (base) => {
    const signedIn = await (await fetch(`${base}/api/me`, { headers: { cookie: 'userjwt=ok' } })).json();
    assert.deepStrictEqual(signedIn, { signedIn: true, id: 'u1', name: 'Ann', version: VERSION });
    const signedOut = await (await fetch(`${base}/api/me`)).json();
    assert.strictEqual(signedOut.signedIn, false);
    assert.strictEqual(signedOut.version, VERSION);
    assert.match(signedOut.loginUrl, /^https:\/\/cheetahmoongames\.com\/login\?next=/);
  }, { auth });
});

test('links back to Cheetah Moon Games and shows who is signed in', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /href="https:\/\/cheetahmoongames\.com\/"/);
    assert.match(html, /fetch\('\/api\/me'\)/);
  });
});

test('has the Buy me a coffee badge', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<a class="bmc" href="https:\/\/buymeacoffee\.com\/mrkyle7"/);
  });
});

test('installable: icons, manifest and service worker are served', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(`${base}/`)).text();
    for (const ref of ['/icon.svg', '/icons/apple-touch-icon.png', '/manifest.webmanifest']) {
      assert.ok(html.includes(`href="${ref}"`), `page links ${ref}`);
    }
    const manifestRes = await fetch(`${base}/manifest.webmanifest`);
    assert.strictEqual(manifestRes.headers.get('content-type'), 'application/manifest+json');
    const manifest = await manifestRes.json();
    assert.strictEqual(manifest.start_url, '/');
    assert.strictEqual(manifest.display, 'standalone');
    // Links to the game open the installed app (ADDING_A_GAME.md, "Opening as the app").
    assert.strictEqual(manifest.handle_links, 'preferred');
    assert.ok(manifest.launch_handler && [].concat(manifest.launch_handler.client_mode).includes('navigate-existing'));
    const sizes = manifest.icons.map((i) => i.sizes);
    assert.ok(sizes.includes('192x192') && sizes.includes('512x512'), 'Chrome needs 192 and 512 px icons');
    assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
    for (const icon of [...manifest.icons, { src: '/icons/apple-touch-icon.png' }]) {
      const res = await fetch(base + icon.src);
      assert.strictEqual(res.status, 200, icon.src);
      if (icon.src.endsWith('.png')) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        assert.deepStrictEqual([...bytes.slice(1, 4)], [0x50, 0x4e, 0x47], `${icon.src} is a PNG`);
      }
    }
    const sw = await fetch(`${base}/sw.js`);
    assert.match(sw.headers.get('content-type'), /javascript/);
    assert.match(await sw.text(), /offline\.html/);
    assert.strictEqual((await fetch(`${base}/offline.html`)).status, 200);
  });
});

// Every game's logo has the Cheetah Moon in it: a gold moon with a cheetah's
// dark spots (ADDING_A_GAME.md, "The Cheetah Moon").
test('the icon has the Cheetah Moon in it', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const svg = fs.readFileSync(path.join(__dirname, '..', 'public', 'icon.svg'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const moon = /<g class="cheetah-moon"[^>]*>([\s\S]*?)<\/g>/.exec(svg);
  assert.ok(moon, 'icon.svg needs a <g class="cheetah-moon">');
  const shapes = moon[1].match(/<(circle|ellipse|path)\b/g) || [];
  assert.ok(shapes.length >= 4, 'the Cheetah Moon is a moon and at least three spots');
});

// Every pop-up is the game's own: never the browser's alert, confirm or prompt
// (ADDING_A_GAME.md, "Quitting and pop-ups").
test('no browser alert, confirm or prompt boxes', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const files = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(html|js)$/.test(f.name)) files.push(p);
    }
  };
  walk(path.join(__dirname, '..', 'public'));
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /(^|[^.\w])(window\.)?(alert|confirm|prompt)\s*\(/m, `${path.basename(file)} uses a browser pop-up`);
  }
});

// Every page a player plays on loads the site's break reminders
// (ADDING_A_GAME.md, "Break reminders"). offline.html is shown with no
// connection, so it can't.
test('every page loads the break reminders', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'public');
  const pages = fs.readdirSync(dir).filter((f) => f.endsWith('.html') && f !== 'offline.html');
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const text = fs.readFileSync(path.join(dir, page), 'utf8');
    assert.match(text, /<script src="https:\/\/cheetahmoongames\.com\/break\.js" defer><\/script>/, `${page} doesn't load break.js`);
    // Live or turn-based (CLAUDE.md): live games show the countdown to the next break.
    assert.match(text, /<meta name="cheetahmoon-game" content="(live|turn-based)">/, `${page} doesn't say if it's live`);
  }
});
