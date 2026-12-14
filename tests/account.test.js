'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('Portfolio and Project expose the shared Mi cuenta entry point', () => {
  for (const page of ['portfolio.html', 'project.html']) {
    const html = read('public', page);
    assert.match(html, /id="accountBtn"/);
    assert.match(html, /\/css\/account\.css/);
    assert.match(html, /\/js\/account\.js/);
    assert.doesNotMatch(html, /id="logoutBtn"/);
  }
});

test('Mi cuenta reuses the protected account deletion flow', () => {
  const account = read('public', 'js', 'account.js');
  const legal = read('public', 'js', 'legal.js');
  assert.match(account, /window\.AccountDeletion\?\.open\?\.\(\)/);
  assert.match(legal, /window\.AccountDeletion = Object\.freeze/);
  assert.doesNotMatch(legal, /legal-account-delete-link/);
});
