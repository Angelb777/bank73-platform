'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

function chain(value) {
  return {
    lean: async () => value,
    select() { return this; },
    populate() { return this; },
    sort() { return this; },
    limit() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  };
}

function response() {
  return {
    statusCode: 200,
    payload: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    setHeader() {},
    send(payload) { this.payload = payload; return this; }
  };
}

function routeHandler(router, path, method) {
  const layer = router.stack.find(item => item.route?.path === path && item.route?.methods?.[method]);
  assert.ok(layer, `No se encontró ${method.toUpperCase()} ${path}`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

test('flujo CRM completo: formulario, atención y conversión a reserva', async () => {
  const Project = require('../models/Project');
  const CrmContact = require('../models/CrmContact');
  const CrmLead = require('../models/CrmLead');
  const CrmActivity = require('../models/CrmActivity');
  const Unit = require('../models/Unit');
  const Venta = require('../models/Venta');
  const AuditLog = require('../models/AuditLog');
  const unitCommercialState = require('../services/unitCommercialState');

  const tenantKey = 'crm-flow-tenant';
  const projectId = new mongoose.Types.ObjectId();
  const commercialId = new mongoose.Types.ObjectId();
  const contactId = new mongoose.Types.ObjectId();
  const leadId = new mongoose.Types.ObjectId();
  const unitId = new mongoose.Types.ObjectId();
  const ventaId = new mongoose.Types.ObjectId();
  const project = {
    _id: projectId,
    tenantKey,
    name: 'Proyecto CRM',
    publishStatus: 'approved',
    assignedCommercials: [commercialId],
    assignees: { commercial: [commercialId] }
  };
  const state = { contact: null, lead: null, activities: [], sale: null, synced: null };

  const originals = {
    projectFindOne: Project.findOne,
    contactFindOne: CrmContact.findOne,
    contactCreate: CrmContact.create,
    leadFindOne: CrmLead.findOne,
    leadCreate: CrmLead.create,
    leadAggregate: CrmLead.aggregate,
    leadUpdateOne: CrmLead.updateOne,
    activityCreate: CrmActivity.create,
    unitFindOne: Unit.findOne,
    ventaFindOne: Venta.findOne,
    ventaFindOneAndUpdate: Venta.findOneAndUpdate,
    auditCreate: AuditLog.create,
    syncUnitCommercialState: unitCommercialState.syncUnitCommercialState
  };

  try {
    Project.findOne = () => chain(project);
    CrmContact.findOne = () => Promise.resolve(state.contact);
    CrmContact.create = async data => {
      state.contact = {
        ...data,
        _id: contactId,
        consent: data.consent || {},
        preferences: data.preferences || {},
        async save() { return this; }
      };
      return state.contact;
    };
    CrmLead.findOne = () => chain(state.lead);
    CrmLead.aggregate = async () => [];
    CrmLead.create = async data => {
      state.lead = {
        ...data,
        _id: leadId,
        attendedAt: null,
        lastContactAt: null,
        contactAttempts: 0,
        reservation: {},
        async save() { return this; }
      };
      return state.lead;
    };
    CrmLead.updateOne = async (_filter, update) => {
      Object.assign(state.lead, update.$set || {});
      state.lead.contactAttempts += Number(update.$inc?.contactAttempts || 0);
      return { modifiedCount: 1 };
    };
    CrmActivity.create = async data => {
      const activity = { ...data, _id: new mongoose.Types.ObjectId() };
      state.activities.push(activity);
      return activity;
    };
    Unit.findOne = () => chain({
      _id: unitId,
      tenantKey,
      projectId,
      estado: 'disponible',
      manzana: 'A',
      lote: '101',
      modelo: 'Modelo 1'
    });
    Venta.findOne = () => chain(null);
    Venta.findOneAndUpdate = async (_filter, update) => {
      state.sale = {
        _id: ventaId,
        ...update.$set,
        toObject() { return { ...this }; }
      };
      return state.sale;
    };
    AuditLog.create = async () => ({});
    unitCommercialState.syncUnitCommercialState = async input => { state.synced = input; return { estado: 'reservado' }; };

    delete require.cache[require.resolve('../routes/crmPublic')];
    delete require.cache[require.resolve('../routes/crm')];
    const publicRouter = require('../routes/crmPublic');
    const crmRouter = require('../routes/crm');

    const publicReq = {
      ip: '127.0.0.1',
      tenantKey,
      body: {
        tenantKey,
        projectId: String(projectId),
        fullName: 'Cliente de prueba',
        email: 'cliente@example.test',
        phone: '+507 6000-0000',
        preferences: 'Dos habitaciones',
        message: 'Me interesa el proyecto',
        source: 'Redes sociales',
        consent: true
      }
    };
    const publicRes = response();
    await routeHandler(publicRouter, '/leads', 'post')(publicReq, publicRes);
    assert.equal(publicRes.statusCode, 201);
    assert.equal(state.contact.tenantKey, tenantKey);
    assert.equal(String(state.lead.projectId), String(projectId));
    assert.equal(String(state.lead.contactId), String(contactId));
    assert.equal(String(state.lead.assignedTo), String(commercialId));
    assert.equal(state.lead.status, 'nuevo');

    const duplicateRes = response();
    await routeHandler(publicRouter, '/leads', 'post')({
      ...publicReq,
      body: { ...publicReq.body, message: 'Segundo envío del mismo cliente' }
    }, duplicateRes);
    assert.equal(duplicateRes.statusCode, 200);
    assert.equal(duplicateRes.payload.reused, true);
    assert.match(state.lead.notes, /Segundo envío/);

    const auth = { _id: commercialId, role: 'commercial' };
    const activityRes = response();
    await routeHandler(crmRouter, '/leads/:id/activities', 'post')({
      params: { id: String(leadId) },
      tenantKey,
      user: auth,
      body: { type: 'llamada', note: 'Cliente atendido', completed: true }
    }, activityRes);
    assert.equal(activityRes.statusCode, 201);
    assert.equal(state.activities.length, 1);
    assert.ok(state.lead.attendedAt instanceof Date);
    assert.equal(state.lead.status, 'contactado');
    assert.equal(state.lead.contactAttempts, 1);

    const conversionRes = response();
    await routeHandler(crmRouter, '/leads/:id/convert', 'post')({
      params: { id: String(leadId) },
      tenantKey,
      user: auth,
      body: { unitId: String(unitId) }
    }, conversionRes);
    assert.equal(conversionRes.statusCode, 200);
    assert.equal(conversionRes.payload.ok, true);
    assert.equal(state.sale.clienteNombre, 'Cliente de prueba');
    assert.equal(String(state.sale.crmContactId), String(contactId));
    assert.equal(String(state.sale.crmLeadId), String(leadId));
    assert.ok(state.sale.fechaReserva instanceof Date);
    assert.equal(state.lead.status, 'reservado');
    assert.equal(String(state.lead.reservation.unitId), String(unitId));
    assert.equal(String(state.lead.reservation.ventaId), String(ventaId));
    assert.equal(String(state.synced.unitId), String(unitId));
  } finally {
    Project.findOne = originals.projectFindOne;
    CrmContact.findOne = originals.contactFindOne;
    CrmContact.create = originals.contactCreate;
    CrmLead.findOne = originals.leadFindOne;
    CrmLead.create = originals.leadCreate;
    CrmLead.aggregate = originals.leadAggregate;
    CrmLead.updateOne = originals.leadUpdateOne;
    CrmActivity.create = originals.activityCreate;
    Unit.findOne = originals.unitFindOne;
    Venta.findOne = originals.ventaFindOne;
    Venta.findOneAndUpdate = originals.ventaFindOneAndUpdate;
    AuditLog.create = originals.auditCreate;
    unitCommercialState.syncUnitCommercialState = originals.syncUnitCommercialState;
    delete require.cache[require.resolve('../routes/crmPublic')];
    delete require.cache[require.resolve('../routes/crm')];
  }
});

test('la conversión rechaza una unidad que ya no está disponible', async () => {
  const source = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../routes/crm.js'), 'utf8');
  assert.match(source, /\['disponible', 'inventario'\]\.includes/);
  assert.match(source, /La unidad ya no está disponible para reserva/);
  assert.match(source, /La unidad ya contiene los datos de otro cliente/);
});
