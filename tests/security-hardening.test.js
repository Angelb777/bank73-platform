'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  hasAllowedFileSignature
} = require('../utils/uploadSecurity');

const root = path.resolve(__dirname, '..');

function upload(originalname, bytes) {
  return { originalname, buffer: Buffer.from(bytes) };
}

test('upload signatures reject renamed content and accept supported formats', () => {
  assert.equal(hasAllowedFileSignature(upload('report.pdf', '%PDF-1.7')), true);
  assert.equal(hasAllowedFileSignature(upload('report.pdf', '<html>')), false);
  assert.equal(hasAllowedFileSignature(upload('book.xlsx', [0x50, 0x4b, 0x03, 0x04])), true);
  assert.equal(hasAllowedFileSignature(upload('book.xlsx', 'not-a-zip')), false);
  assert.equal(hasAllowedFileSignature(upload('photo.jpg', [0xff, 0xd8, 0xff, 0xe0])), true);
  assert.equal(hasAllowedFileSignature(upload('photo.jpg', '<svg>')), false);
});

test('provider requests enforce project authorization before creating records', () => {
  const source = fs.readFileSync(path.join(root, 'routes', 'providers.js'), 'utf8');
  assert.match(source, /router\.post\('\/:providerId\/requests', requireProjectAccess\(/);
  assert.doesNotMatch(source, /role === 'admin' \|\| role === 'bank'/);
  assert.match(source, /Project\.findOne\(\{ _id: projectId, tenantKey: req\.tenantKey \}\)/);
});

test('admin bootstrap is development-only and has no default password', () => {
  const source = fs.readFileSync(path.join(root, 'routes', 'auth.js'), 'utf8');
  assert.match(source, /!isProd && process\.env\.ALLOW_ADMIN_BOOTSTRAP === '1'/);
  assert.doesNotMatch(source, /admin123/);
  assert.match(source, /MIN_PASSWORD_LENGTH = 12/);
});
