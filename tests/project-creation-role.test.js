'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../routes/projects');
const User = require('../models/User');

test('la creación llega a la validación de sociedad para cada rol autorizado', async (t) => {
  const handler = router.stack.find(layer => layer.route?.path === '/' && layer.route.methods.post)
    .route.stack.at(-1).handle;
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => ({ promoterProfile: {} }) }) }));

  for (const role of ['admin', 'promoter', 'bank']) {
    const result = { statusCode: 200 };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json(body) { result.body = body; return this; }
    };
    await handler({ tenantKey: 'test', user: { userId: '64b000000000000000000001', role }, body: {} }, res);
    assert.equal(result.statusCode, 400, `${role}: ${result.body?.error}`);
    assert.match(result.body.error, role === 'promoter' ? /sociedad promotora/ : /modo manual/);
  }
});
