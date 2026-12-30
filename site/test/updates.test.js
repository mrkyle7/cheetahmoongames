'use strict';

// scripts/stamp-updates.js: the dates behind the home page's "Recently
// updated" sort.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { registries, lastUpdates, stamp } = require('../../scripts/stamp-updates.js');

const ROOT = path.join(__dirname, '..', '..');
const page = fs.readFileSync(path.join(ROOT, 'site', 'public', 'index.html'), 'utf8');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

test('every card has an image registry to read its dates from', () => {
  const images = registries(fs.readFileSync(path.join(ROOT, 'terraform', 'games.tf'), 'utf8'));
  const games = [...page.matchAll(/<a class="game [^>]*href="https:\/\/([\w-]+)\./g)].map((m) => m[1]);
  assert.ok(games.length > 30);
  for (const game of games) assert.ok(images[game], `${game} isn't in terraform/games.tf`);
  assert.strictEqual(images.boxer, 'the-boxer/the-boxer');
});

test('a game was updated when it was last deployed on its own, not in a rollout', () => {
  const deploys = {};
  // Seven games deployed together on day 10, each after a deploy of its own.
  for (let i = 0; i < 7; i++) deploys[`g${i}`] = [i * DAY, 10 * DAY + i * MINUTE];
  deploys.g0.push(12 * DAY); // and one again since
  deploys.onlyRollouts = [10 * DAY];
  deploys.never = [];
  const last = lastUpdates(deploys);
  assert.strictEqual(last.g0, 12 * DAY);
  assert.strictEqual(last.g3, 3 * DAY);
  assert.ok(!('onlyRollouts' in last));
  assert.ok(!('never' in last));
});

test('a few games deployed at once still count', () => {
  const last = lastUpdates({ a: [DAY], b: [DAY + MINUTE], c: [DAY + 2 * MINUTE] });
  assert.deepStrictEqual(last, { a: DAY, b: DAY + MINUTE, c: DAY + 2 * MINUTE });
});

test('stamps the cards it has dates for, and only those', () => {
  const at = Date.parse('2026-12-29T18:54:41Z');
  const once = stamp(page, { boxer: at });
  const stamped = [...once.matchAll(/<a class="game [^>]*data-updated="([^"]+)"[^>]*>/g)];
  assert.strictEqual(stamped.length, 1);
  assert.match(stamped[0][0], /boxer\.cheetahmoongames\.com/);
  assert.strictEqual(stamped[0][1], '2026-12-29T18:54:41.000Z');
  assert.strictEqual(stamp(once, { boxer: at }), once);
  assert.strictEqual(stamp(once, {}), page);
});
