#!/usr/bin/env node
'use strict';

// Writes when each game was last updated onto its home page card, as
// data-updated, for the page's "Recently updated" sort:
//
//   scripts/stamp-updates.js            stamp site/public/index.html
//   scripts/stamp-updates.js --dry-run  only print the dates
//
// The deploy workflow runs it just before it builds the home page's image (on
// every merge, and once a day), so the dates are never in git and the public
// service needs no access to anything. A game's updates are the images its own
// deploys pushed to its registry, read with gcloud; no game is woken.
//
// A change rolled out to every game at once (a new break.js tag, say) isn't
// news about any one of them, so deploys of many games together are skipped.
// A game whose date isn't known is left alone: the page uses its data-added.

const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const execFile = promisify(require('child_process').execFile);

const ROOT = path.join(__dirname, '..');
const PAGE = path.join(ROOT, 'site', 'public', 'index.html');
const GAMES_TF = path.join(ROOT, 'terraform', 'games.tf');
const TOGETHER_GAMES = 6; // this many different games...
const TOGETHER_MS = 30 * 60_000; // ...deployed within this long of a deploy

// { subdomain: image path within the project's registries }
function registries(tf) {
  const found = { bartenders: 'docker-us/bartenders' }; // not in games.tf
  for (const [, name, subdomain] of tf.matchAll(/^ {6}name\s*=\s*"([\w-]+)"\s*\n\s*subdomain\s*=\s*"([\w-]+)"/gm)) {
    found[subdomain] = `${name}/${name}`;
  }
  return found;
}

// { game: [times] } -> { game: its last deploy that wasn't part of a rollout }
function lastUpdates(deploys) {
  const games = Object.keys(deploys);
  const together = (at) => games.filter((g) => deploys[g].some((t) => Math.abs(t - at) <= TOGETHER_MS)).length;
  const last = {};
  for (const game of games) {
    const own = deploys[game].filter((at) => together(at) < TOGETHER_GAMES);
    if (own.length) last[game] = Math.max(...own);
  }
  return last;
}

function stamp(html, last) {
  return html.replace(/<a class="game [^>]*>/g, (tag) => {
    const game = (/href="https:\/\/([\w-]+)\./.exec(tag) || [])[1];
    const clean = tag.replace(/ data-updated="[^"]*"/, '');
    if (!Object.hasOwn(last, game)) return clean;
    return clean.replace(/>$/, ` data-updated="${new Date(last[game]).toISOString()}">`);
  });
}

async function deploysOf(image) {
  const { stdout } = await execFile('gcloud', [
    'artifacts', 'docker', 'images', 'list',
    `${process.env.REGION}-docker.pkg.dev/${process.env.PROJECT_ID}/${image}`,
    '--include-tags', '--format=json',
  ], { maxBuffer: 32 * 1024 * 1024 });
  // Only images still tagged with their commit: a re-run replaces its own.
  return JSON.parse(stdout).filter((i) => i.tags && i.tags.length)
    .map((i) => Date.parse(i.createTime)).filter(Number.isFinite);
}

async function main() {
  const html = fs.readFileSync(PAGE, 'utf8');
  const images = registries(fs.readFileSync(GAMES_TF, 'utf8'));
  const games = [...html.matchAll(/<a class="game [^>]*href="https:\/\/([\w-]+)\./g)].map((m) => m[1]);
  const deploys = {};
  const queue = [...games];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let game = queue.shift(); game; game = queue.shift()) {
      try {
        if (!images[game]) throw new Error('no entry in games.tf');
        deploys[game] = await deploysOf(images[game]);
      } catch (err) {
        // Never worth stopping a deploy for.
        console.log(`::warning::No update date for ${game}: ${String(err.stderr || err.message).trim().split('\n')[0]}`);
      }
    }
  }));
  const last = lastUpdates(deploys);
  for (const game of [...games].sort((a, b) => (last[b] || 0) - (last[a] || 0))) {
    const newest = Math.max(...(deploys[game] || []));
    const skipped = Number.isFinite(newest) && newest !== last[game] ? `  (skipped a rollout, ${new Date(newest).toISOString()})` : '';
    console.log(`${last[game] ? new Date(last[game]).toISOString() : 'unknown                 '}  ${game}${skipped}`);
  }
  if (!process.argv.includes('--dry-run')) fs.writeFileSync(PAGE, stamp(html, last));
}

module.exports = { registries, lastUpdates, stamp };

if (require.main === module) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
