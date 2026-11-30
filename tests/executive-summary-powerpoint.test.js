'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const PizZip = require('pizzip');
const { buildExecutiveSummaryPowerPoint } = require('../services/executiveSummaryPowerPoint');

const pixelPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X5WjNwAAAABJRU5ErkJggg==';

test('la exportación PowerPoint conserva portada, logo y gráficas visibles', async () => {
  const buffer = await buildExecutiveSummaryPowerPoint({
    summary: {
      projectName: 'Proyecto Demo', promoterCompanyName: 'Promotora Demo', updatedAt: new Date('2026-11-30'),
      units: { total: 10, sold: 4 }, alerts: [], logoImage: { path: pixelPng }, coverImage: { path: pixelPng }
    },
    datasets: { project: { unitsTotal: 10, unitsSold: 4 }, kpis: { progressPct: 40 }, alerts: { notes: [] } },
    charts: { 'Ventas mensuales': pixelPng },
    beforeAfter: []
  });

  assert.ok(buffer.length > 1000);
  const zip = new PizZip(buffer);
  const slides = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  const media = Object.keys(zip.files).filter(name => /^ppt\/media\//.test(name));
  assert.equal(slides.length, 3);
  assert.ok(media.length >= 3);
  assert.match(zip.file('ppt/slides/slide1.xml').asText(), /Proyecto Demo/);
  assert.match(zip.file('ppt/slides/slide3.xml').asText(), /Ventas mensuales/);
});
