'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CrmContact = require('../models/CrmContact');
const CrmLead = require('../models/CrmLead');
const Venta = require('../models/Venta');
const FallenSale = require('../models/FallenSale');
const { CAPTURE_CHANNELS } = require('../services/captureChannel');

const root = path.resolve(__dirname, '..');
const source = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('CRM normaliza identidades para detectar duplicados dentro del tenant', async () => {
  const contact = new CrmContact({
    tenantKey: 'tenant-a',
    fullName: 'Ana Pérez',
    idNumber: '8-123-456',
    email: ' ANA@EXAMPLE.COM ',
    phone: '+507 6000-1234'
  });
  await contact.validate();
  assert.equal(contact.normalizedIdNumber, '8123456');
  assert.equal(contact.normalizedEmail, 'ana@example.com');
  assert.equal(contact.normalizedPhone, '50760001234');
});

test('lead CRM pertenece obligatoriamente a proyecto y reutiliza los canales comerciales', () => {
  assert.equal(CrmLead.schema.path('projectId').options.required, true);
  assert.deepEqual(CrmLead.schema.path('source').enumValues.slice(1), CAPTURE_CHANNELS);
  assert.ok(CrmLead.CRM_LEAD_STATUSES.includes('visita_programada'));
  assert.ok(CrmLead.CRM_LEAD_STATUSES.includes('venta_caida'));
});

test('reserva y venta caída conservan los vínculos con contacto y lead CRM', () => {
  assert.ok(Venta.schema.path('crmContactId'));
  assert.ok(Venta.schema.path('crmLeadId'));
  assert.ok(FallenSale.schema.path('crmContactId'));
  assert.ok(FallenSale.schema.path('crmLeadId'));
  const ventasRoute = source('routes/ventas.js');
  assert.match(ventasRoute, /status:\s*'venta_caida'/);
  assert.match(ventasRoute, /'crmContactId',\s*'crmLeadId'/);
});

test('el CRM comparte panel en Portfolio y Proyecto y queda oculto para técnico', () => {
  const client = source('public/js/crm.js');
  const portfolio = source('public/portfolio.html');
  const project = source('public/project.html');
  assert.match(client, /\['tecnico',\s*'avaluador'\]\.includes\(role\)/);
  assert.match(client, /window\.Bank73CRM/);
  assert.match(portfolio, /\/js\/crm\.js/);
  assert.match(project, /\/js\/crm\.js/);
  assert.match(source('public/js/project-unified.js'), /data-open-project-crm/);
});

test('el formulario público crea leads por proyecto sin pedir una unidad', () => {
  const html = source('public/crm-form.html');
  const client = source('public/js/crm-form.js');
  const publicRoute = source('routes/crmPublic.js');
  assert.match(html, /id="projectId"/);
  assert.doesNotMatch(html, /id="unitId"/);
  assert.doesNotMatch(html, /id="idNumber"/);
  assert.doesNotMatch(client, /value\('idNumber'\)/);
  assert.match(publicRoute, /projectId:\s*project\._id/);
  assert.doesNotMatch(publicRoute, /unitId:/);
});

test('el seguimiento CRM usa controles de fecha y unidad sin prompts numéricos', () => {
  const client = source('public/js/crm.js');
  assert.match(client, /type="datetime-local"/);
  assert.match(client, /data-crm-date-offset="7"/);
  assert.match(client, /class="crm-unit-option"/);
  assert.doesNotMatch(client, /Selecciona el número de unidad/);
  assert.match(source('routes/crm.js'), /actionAlerts:\s*pendingActions \+ upcomingActions/);
});

test('Portfolio muestra el aviso de leads nuevos dentro de cada proyecto', () => {
  const portfolio = source('public/js/portfolio.js');
  const crm = source('public/js/crm.js');
  assert.match(portfolio, /data-crm-card-project/);
  assert.match(crm, /projectNewCounts/);
  assert.match(crm, /data-crm-card-project/);
});

test('el CRM conserva el último enlace y el formulario reutiliza el logo del proyecto', () => {
  const crm = source('public/js/crm.js');
  const form = source('public/js/crm-form.js');
  const publicRoute = source('routes/crmPublic.js');
  assert.match(crm, /lastLinkStorageKey/);
  assert.match(crm, /data-crm-copy-last-link/);
  assert.match(form, /project\?\.logoImage\?\.path/);
  assert.match(publicRoute, /coverImage logoImage/);
});
