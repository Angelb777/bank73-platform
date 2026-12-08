'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bankReadOnly = require('../middleware/bankReadOnly');

function source(relativePath) {
  return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

function runBankGuard(action) {
  let nextCalled = false;
  let status = 200;
  const req = {
    method: 'PATCH',
    originalUrl: '/api/projects/507f1f77bcf86cd799439011/finance/loan-lines/507f1f77bcf86cd799439012/entries/507f1f77bcf86cd799439013/status',
    body: { action },
    user: { role: 'bank' }
  };
  const res = {
    status(value) { status = value; return this; },
    json() { return this; }
  };
  bankReadOnly(req, res, () => { nextCalled = true; });
  return { nextCalled, status };
}

test('cada permiso y sus documentos pertenecen a una fase concreta', () => {
  const model = source('models/ProjectPermit.js');
  const documentModel = source('models/Document.js');
  const routes = source('routes/permits.js');
  const documents = source('routes/documents.js');
  const project = source('public/js/project.js');

  assert.match(model, /stageId:\s*\{ type: Schema\.Types\.ObjectId, ref: 'CommercialFolder'/);
  assert.match(documentModel, /permitStageId:\s*\{ type: mongoose\.Schema\.Types\.ObjectId, ref: 'CommercialFolder'/);
  assert.match(routes, /error: 'stageId_required'/);
  assert.match(routes, /`\$\{String\(item\.stageId\)\}:\$\{item\.code\}`/);
  assert.match(routes, /Document\.updateMany[\s\S]*permitStageId: stage\._id/);
  assert.match(documents, /permitStageIdRaw[\s\S]*CommercialFolder\.exists/);
  assert.match(project, /technicalPermitItemsForStage/);
  assert.match(project, /permitStageId=\$\{encodeURIComponent\(stageId\)\}/);
});

test('el avance técnico por lote actualiza actividades y deriva el resumen de Venta', () => {
  const routes = source('routes/projects.js');
  const project = source('public/js/project.js');
  const start = project.indexOf('function openTechnicalBatchEditor');
  const end = project.indexOf("document.getElementById('technicalBatchEdit')", start);
  const batchEditor = project.slice(start, end);

  assert.match(routes, /technical-unit-progress\/batch/);
  assert.match(routes, /stored\.activities\.map\(activity => \(\{ \.\.\.activity, progressPercent: targetProgress \}\)\)/);
  assert.match(routes, /normalizeUnitTechnicalProgress/);
  assert.match(routes, /avanceConstruccionPct: normalized\.progressPercent/);
  assert.match(batchEditor, /technical-unit-progress\/batch/);
  assert.doesNotMatch(batchEditor, /ventaUpdate\.avanceConstruccionPct/);
  assert.doesNotMatch(batchEditor, /ventaUpdate\.estatusConstruccion/);
});

test('el banco sólo puede devolver o registrar como desembolsada una solicitud', () => {
  assert.equal(runBankGuard('return').nextCalled, true);
  assert.equal(runBankGuard('disburse').nextCalled, true);
  assert.deepEqual(runBankGuard('request'), { nextCalled: false, status: 403 });
  assert.deepEqual(runBankGuard('contribute'), { nextCalled: false, status: 403 });

  const finance = source('routes/finance.js');
  assert.match(finance, /role === 'bank' && \['return', 'disburse'\]\.includes\(action\)/);
  assert.match(finance, /if \(!entry\?\.inspectionId\) return null/);
});
