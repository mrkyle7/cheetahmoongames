'use strict';

// Every game shows its version number, small, in the footer
// (ADDING_A_GAME.md, "Version number"). /api/me sends it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('the main page has a place for the version number', () => {
  assert.match(require('../package.json').version, /^\d+\.\d+\.\d+$/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(page, /class="version" id="version"/);
});
