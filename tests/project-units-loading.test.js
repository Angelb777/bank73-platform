'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = relativePath => fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');

test('la carga comercial descarta respuestas de unidades atrasadas', () => {
  const project = source('public/js/project.js');

  assert.match(project, /let unitsLoadVersion = 0/);
  assert.match(project, /const loadVersion = \+\+unitsLoadVersion/);
  assert.match(project, /if \(loadVersion !== unitsLoadVersion\) return/);
  assert.match(project, /loadVentasMap\(\{ force: refreshCanonicalData, apply: false \}\)/);
  assert.match(project, /loadCommercialFolders\(\{ force: refreshCanonicalData, apply: false \}\)/);
});

test('las recargas forzadas no permiten que una respuesta antigua reescriba la cache', () => {
  const project = source('public/js/project.js');

  assert.match(project, /const entry = \{ data: current\?\.data, promise: null \}/);
  assert.match(project, /if \(PROJECT_DATA_CACHE\[key\] === entry\) \{[\s\S]*entry\.data = data/);
});

test('una respuesta vacia transitoria de unidades no queda cacheada', () => {
  const project = source('public/js/project.js');

  assert.match(project, /function expectedProjectUnitsCount\(\)/);
  assert.match(project, /units\.length === 0 && expectedProjectUnitsCount\(\) > 0/);
  assert.match(project, /const retryDelays = \[150, 450, 900\]/);
  assert.match(project, /invalidateProjectDataCache\('unitsAll'\)/);
});

test('el autocompletado del navegador no se usa como busqueda de unidades', () => {
  const project = source('public/js/project.js');
  const html = source('public/project.html');

  assert.match(html, /id="buscarUnidad"[\s\S]*name="project-unit-search"[\s\S]*type="search"[\s\S]*autocomplete="off"/);
  assert.match(html, /<form id="deleteUnitsForm"[\s\S]*autocomplete="off"[\s\S]*id="del-pin"/);
  assert.match(html, /id="del-pin"[\s\S]*autocomplete="off"[\s\S]*data-lpignore="true"/);
  assert.match(project, /let unitSearchActivatedByUser = false/);
  assert.match(project, /const q = unitSearchActivatedByUser && buscarInput \? buscarInput\.value : ''/);
  assert.match(project, /event\.isTrusted && document\.activeElement === buscarInput/);
  assert.match(project, /\[0, 100, 500, 1500\]\.forEach/);
});

test('el servidor no escucha antes de que Mongo este conectado', () => {
  const server = source('server.js');
  const connectIndex = server.indexOf('const mongoReady = mongoose.connect(MONGO_URI, {})');
  const readyIndex = server.indexOf('mongoReady.then(() => {');
  const listenIndex = server.indexOf("app.listen(PORT, '0.0.0.0'", readyIndex);

  assert.ok(connectIndex >= 0, 'falta conservar la promesa de conexion de Mongo');
  assert.ok(readyIndex > connectIndex, 'falta esperar la conexion de Mongo');
  assert.ok(listenIndex > readyIndex, 'Express debe escuchar despues de Mongo');
});

test('un proyecto sin permisos es una respuesta vacia valida y queda cacheada', () => {
  const project = source('public/js/project.js');
  const permits = source('routes/permits.js');

  assert.match(project, /let __permitsLoaded = false/);
  assert.match(project, /if \(__permitsPromise\) return __permitsPromise/);
  assert.match(project, /if \(!force && __permitsLoaded\) return __permits/);
  assert.match(permits, /if \(!pp\) return res\.json\(null\)/);
});
