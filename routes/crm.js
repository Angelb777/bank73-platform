'use strict';

const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const XLSX = require('xlsx');

const CrmContact = require('../models/CrmContact');
const CrmLead = require('../models/CrmLead');
const CrmActivity = require('../models/CrmActivity');
const Project = require('../models/Project');
const Unit = require('../models/Unit');
const User = require('../models/User');
const Venta = require('../models/Venta');
const FallenSale = require('../models/FallenSale');
const audit = require('../utils/audit');
const { CAPTURE_CHANNELS, normalizeCaptureChannel } = require('../services/captureChannel');
const { syncUnitCommercialState } = require('../services/unitCommercialState');
const { _helpers: rbacHelpers } = require('../middleware/rbac');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
const CRM_ROLES = new Set(['admin', 'bank', 'promoter', 'commercial', 'gerencia', 'socios', 'contable', 'financiero', 'legal']);
const EDIT_ROLES = new Set(['admin', 'promoter', 'commercial', 'gerencia']);
const CONTACT_ACTIVITY_TYPES = new Set(['llamada', 'mensaje', 'email', 'visita', 'dossier']);

function role(req) { return String(req.user?.role || '').toLowerCase(); }
function userId(req) { return req.user?._id || req.user?.userId || req.user?.id || null; }
function text(value, max = 500) { return String(value || '').trim().slice(0, max); }
function dateOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function objectId(value) { return mongoose.isValidObjectId(value) ? new mongoose.Types.ObjectId(value) : null; }
function projectCommercialIds(project = {}) {
  return new Set([...(project.assignedCommercials || []), ...(project.assignees?.commercial || [])].map(String));
}
function assignedCommercialForProject(project, value) {
  const id = objectId(value);
  return id && projectCommercialIds(project).has(String(id)) ? id : null;
}

router.use((req, res, next) => {
  if (!CRM_ROLES.has(role(req))) return res.status(403).json({ error: 'El CRM no está disponible para este rol' });
  next();
});

function canEdit(req) { return EDIT_ROLES.has(role(req)); }

async function visibleProjects(req) {
  const projects = await Project.find({ tenantKey: req.tenantKey, publishStatus: 'approved' }).lean();
  if (['admin', 'bank'].includes(role(req))) return projects;
  return projects.filter(project => rbacHelpers.isUserAssignedToProject(project, userId(req)));
}

async function requireVisibleProject(req, res, projectId) {
  if (!mongoose.isValidObjectId(projectId)) {
    res.status(400).json({ error: 'Proyecto inválido' });
    return null;
  }
  const project = await Project.findOne({ _id: projectId, tenantKey: req.tenantKey, publishStatus: 'approved' }).lean();
  if (!project) {
    res.status(404).json({ error: 'Proyecto no encontrado' });
    return null;
  }
  if (!['admin', 'bank'].includes(role(req)) && !rbacHelpers.isUserAssignedToProject(project, userId(req))) {
    res.status(403).json({ error: 'Proyecto no asignado' });
    return null;
  }
  return project;
}

function contactPayload(body = {}) {
  const minBudget = body.preferences?.minBudget === '' ? null : Number(body.preferences?.minBudget);
  const maxBudget = body.preferences?.maxBudget === '' ? null : Number(body.preferences?.maxBudget);
  const bedrooms = body.preferences?.bedrooms === '' ? null : Number(body.preferences?.bedrooms);
  return {
    fullName: text(body.fullName, 200),
    idNumber: text(body.idNumber, 80),
    email: text(body.email, 200).toLowerCase(),
    phone: text(body.phone, 80),
    notes: text(body.notes, 3000),
    preferences: {
      minBudget: Number.isFinite(minBudget) && minBudget >= 0 ? minBudget : null,
      maxBudget: Number.isFinite(maxBudget) && maxBudget >= 0 ? maxBudget : null,
      bedrooms: Number.isFinite(bedrooms) && bedrooms >= 0 ? bedrooms : null,
      propertyType: text(body.preferences?.propertyType, 120),
      notes: text(body.preferences?.notes, 1000)
    }
  };
}

async function duplicateContact(tenantKey, data, excludeId = null) {
  const normalized = CrmContact.normalizeIdentity(data);
  const clauses = [];
  if (normalized.idNumber) clauses.push({ normalizedIdNumber: normalized.idNumber });
  if (normalized.email) clauses.push({ normalizedEmail: normalized.email });
  if (normalized.phone) clauses.push({ normalizedPhone: normalized.phone });
  if (!clauses.length) return null;
  return CrmContact.findOne({
    tenantKey,
    deletedAt: null,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    $or: clauses
  }).lean();
}

function leadFilter(projectIds, req) {
  const filter = { tenantKey: req.tenantKey, projectId: { $in: projectIds }, deletedAt: null };
  if (req.query.projectId) filter.projectId = objectId(req.query.projectId);
  if (req.query.status) filter.status = text(req.query.status, 50);
  if (req.query.assignedTo === 'me') filter.assignedTo = objectId(userId(req));
  return filter;
}

function serializeLead(lead) {
  const item = lead?.toObject ? lead.toObject() : { ...lead };
  return {
    ...item,
    isNew: !item.attendedAt,
    contact: item.contactId && typeof item.contactId === 'object' ? item.contactId : null,
    project: item.projectId && typeof item.projectId === 'object' ? item.projectId : null,
    assignee: item.assignedTo && typeof item.assignedTo === 'object' ? item.assignedTo : null
  };
}

router.get('/meta', async (req, res) => {
  const projects = await visibleProjects(req);
  const projectIds = projects.map(item => item._id);
  const commercialIds = Array.from(new Set(projects.flatMap(project => [
    ...(project.assignedCommercials || []),
    ...(project.assignees?.commercial || [])
  ]).map(String)));
  const commercials = commercialIds.length
    ? await User.find({ _id: { $in: commercialIds }, status: 'active' }).select('name email role').sort({ name: 1 }).lean()
    : [];
  res.json({
    projects: projects.map(project => ({ _id: project._id, name: project.name, assignedCommercials: project.assignedCommercials || [] })),
    commercials,
    channels: CAPTURE_CHANNELS,
    statuses: CrmLead.CRM_LEAD_STATUSES,
    canEdit: canEdit(req),
    projectIds
  });
});

router.get('/summary', async (req, res) => {
  try {
    const projects = await visibleProjects(req);
    const ids = projects.map(project => project._id);
    if (req.query.projectId && !ids.some(id => String(id) === String(req.query.projectId))) {
      return res.status(403).json({ error: 'Proyecto no asignado' });
    }
    const filter = leadFilter(ids, req);
    const now = new Date();
    const upcomingLimit = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const activeActionFilter = { ...filter, status: { $nin: ['reservado', 'no_interesado'] } };
    const [byProject, byStatus, totalContacts, pendingActions, upcomingActions, salesByMonth, fallenTotal] = await Promise.all([
      CrmLead.aggregate([
        { $match: filter },
        { $group: { _id: '$projectId', total: { $sum: 1 }, new: { $sum: { $cond: [{ $eq: ['$attendedAt', null] }, 1, 0] } } } }
      ]),
      CrmLead.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      CrmLead.distinct('contactId', filter).then(rows => rows.length),
      CrmLead.countDocuments({ ...activeActionFilter, nextActionAt: { $ne: null, $lte: now } }),
      CrmLead.countDocuments({ ...activeActionFilter, nextActionAt: { $gt: now, $lte: upcomingLimit } }),
      Venta.aggregate([
        { $match: { tenantKey: req.tenantKey, projectId: filter.projectId, deletedAt: null, estadoVenta: { $ne: 'caida' }, precioVenta: { $gt: 0 } } },
        { $addFields: { crmSaleDate: { $ifNull: ['$fechaReserva', '$createdAt'] } } },
        { $group: { _id: { year: { $year: '$crmSaleDate' }, month: { $month: '$crmSaleDate' } }, count: { $sum: 1 }, amount: { $sum: '$precioVenta' } } },
        { $sort: { '_id.year': -1, '_id.month': -1 } }
      ]),
      FallenSale.countDocuments({ tenantKey: req.tenantKey, projectId: filter.projectId, deletedAt: null })
    ]);
    const projectNames = new Map(projects.map(project => [String(project._id), project.name]));
    res.json({
      totalLeads: byStatus.reduce((sum, item) => sum + item.count, 0),
      newLeads: byProject.reduce((sum, item) => sum + item.new, 0),
      totalContacts,
      pendingActions,
      upcomingActions,
      actionAlerts: pendingActions + upcomingActions,
      totalSales: salesByMonth.reduce((sum, item) => sum + item.count, 0),
      totalSalesAmount: salesByMonth.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      salesByMonth: salesByMonth.map(item => ({ year: item._id.year, month: item._id.month, count: item.count, amount: item.amount })),
      fallenSales: fallenTotal,
      byStatus: Object.fromEntries(byStatus.map(item => [item._id, item.count])),
      projects: byProject.map(item => ({ projectId: item._id, projectName: projectNames.get(String(item._id)) || '', total: item.total, new: item.new }))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/contacts', async (req, res) => {
  try {
    const projects = await visibleProjects(req);
    const ids = projects.map(project => project._id);
    const leadQuery = leadFilter(ids, req);
    const contactIds = await CrmLead.distinct('contactId', leadQuery);
    const query = text(req.query.q, 120);
    const filter = {
      tenantKey: req.tenantKey,
      deletedAt: null,
      $or: [{ _id: { $in: contactIds } }, { createdBy: objectId(userId(req)) }]
    };
    if (query) {
      const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = [{ $or: [{ fullName: regex }, { email: regex }, { phone: regex }, { idNumber: regex }] }];
    }
    const contacts = await CrmContact.find(filter).sort({ updatedAt: -1 }).limit(1000).lean();
    res.json(contacts);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/contacts', async (req, res) => {
  try {
    if (!canEdit(req)) return res.status(403).json({ error: 'Sin permisos para crear contactos' });
    const data = contactPayload(req.body);
    if (!data.fullName) return res.status(400).json({ error: 'El nombre es obligatorio' });
    const duplicate = await duplicateContact(req.tenantKey, data);
    if (duplicate && req.body?.reuseExisting !== true) {
      return res.status(409).json({ error: 'Ya existe un contacto con la misma cédula, email o teléfono', duplicate });
    }
    if (duplicate) return res.json({ contact: duplicate, reused: true });
    const contact = await CrmContact.create({ ...data, tenantKey: req.tenantKey, createdBy: userId(req), updatedBy: userId(req) });
    await audit(req, 'crm.contact_created', { targetType: 'crm_contact', targetId: contact._id, message: 'Contacto CRM creado manualmente' });
    res.status(201).json({ contact, reused: false });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/leads', async (req, res) => {
  try {
    const projects = await visibleProjects(req);
    const ids = projects.map(project => project._id);
    if (req.query.projectId && !ids.some(id => String(id) === String(req.query.projectId))) {
      return res.status(403).json({ error: 'Proyecto no asignado' });
    }
    const filter = leadFilter(ids, req);
    const leads = await CrmLead.find(filter)
      .populate('contactId', 'fullName idNumber email phone notes preferences')
      .populate('projectId', 'name currency')
      .populate('assignedTo', 'name email')
      .sort({ attendedAt: 1, createdAt: -1 })
      .limit(2000)
      .lean();
    res.json(leads.map(serializeLead));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/leads', async (req, res) => {
  try {
    if (!canEdit(req)) return res.status(403).json({ error: 'Sin permisos para crear leads' });
    const project = await requireVisibleProject(req, res, req.body?.projectId);
    if (!project) return;
    let contact = null;
    if (mongoose.isValidObjectId(req.body?.contactId)) {
      contact = await CrmContact.findOne({ _id: req.body.contactId, tenantKey: req.tenantKey, deletedAt: null });
    } else if (req.body?.contact) {
      const data = contactPayload(req.body.contact);
      if (!data.fullName) return res.status(400).json({ error: 'El nombre del contacto es obligatorio' });
      contact = await duplicateContact(req.tenantKey, data);
      if (!contact) contact = await CrmContact.create({ ...data, tenantKey: req.tenantKey, createdBy: userId(req), updatedBy: userId(req) });
    }
    if (!contact) return res.status(400).json({ error: 'Contacto no encontrado' });
    const existing = await CrmLead.findOne({ tenantKey: req.tenantKey, projectId: project._id, contactId: contact._id, deletedAt: null, status: { $nin: ['no_interesado', 'reservado'] } }).lean();
    if (existing && req.body?.allowDuplicate !== true) return res.status(409).json({ error: 'Este contacto ya tiene un lead activo en el proyecto', duplicate: existing });
    const lead = await CrmLead.create({
      tenantKey: req.tenantKey,
      projectId: project._id,
      contactId: contact._id,
      assignedTo: assignedCommercialForProject(project, req.body?.assignedTo),
      source: normalizeCaptureChannel(req.body?.source),
      sourceDetail: text(req.body?.sourceDetail, 200),
      status: CrmLead.CRM_LEAD_STATUSES.includes(req.body?.status) ? req.body.status : 'nuevo',
      notes: text(req.body?.notes, 3000),
      nextAction: text(req.body?.nextAction, 300),
      nextActionAt: dateOrNull(req.body?.nextActionAt),
      createdBy: userId(req), updatedBy: userId(req)
    });
    await audit(req, 'crm.lead_created', { targetType: 'crm_lead', targetId: lead._id, projectId: project._id, message: 'Lead CRM creado manualmente' });
    const populated = await CrmLead.findById(lead._id).populate('contactId', 'fullName idNumber email phone notes preferences').populate('projectId', 'name currency').populate('assignedTo', 'name email').lean();
    res.status(201).json(serializeLead(populated));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.patch('/leads/:id', async (req, res) => {
  try {
    if (!canEdit(req)) return res.status(403).json({ error: 'Sin permisos para editar leads' });
    const lead = await CrmLead.findOne({ _id: req.params.id, tenantKey: req.tenantKey, deletedAt: null });
    if (!lead) return res.status(404).json({ error: 'Lead no encontrado' });
    const project = await requireVisibleProject(req, res, lead.projectId);
    if (!project) return;
    const set = { updatedBy: userId(req) };
    if (CrmLead.CRM_LEAD_STATUSES.includes(req.body?.status)) set.status = req.body.status;
    if (Object.hasOwn(req.body || {}, 'assignedTo')) set.assignedTo = assignedCommercialForProject(project, req.body.assignedTo);
    if (Object.hasOwn(req.body || {}, 'notes')) set.notes = text(req.body.notes, 3000);
    if (Object.hasOwn(req.body || {}, 'nextAction')) set.nextAction = text(req.body.nextAction, 300);
    if (Object.hasOwn(req.body || {}, 'nextActionAt')) set.nextActionAt = dateOrNull(req.body.nextActionAt);
    if (req.body?.markAttended === true && !lead.attendedAt) set.attendedAt = new Date();
    const updated = await CrmLead.findOneAndUpdate({ _id: lead._id }, { $set: set }, { new: true, runValidators: true })
      .populate('contactId', 'fullName idNumber email phone notes preferences')
      .populate('projectId', 'name currency')
      .populate('assignedTo', 'name email').lean();
    await audit(req, 'crm.lead_updated', { targetType: 'crm_lead', targetId: lead._id, projectId: lead.projectId, metadata: { fields: Object.keys(set) } });
    res.json(serializeLead(updated));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/leads/:id/activities', async (req, res) => {
  const lead = await CrmLead.findOne({ _id: req.params.id, tenantKey: req.tenantKey, deletedAt: null }).lean();
  if (!lead) return res.status(404).json({ error: 'Lead no encontrado' });
  const project = await requireVisibleProject(req, res, lead.projectId);
  if (!project) return;
  const activities = await CrmActivity.find({ tenantKey: req.tenantKey, leadId: lead._id, deletedAt: null })
    .populate('createdBy', 'name email').sort({ createdAt: -1 }).lean();
  res.json(activities);
});

router.post('/leads/:id/activities', async (req, res) => {
  try {
    if (!canEdit(req)) return res.status(403).json({ error: 'Sin permisos para registrar actividad' });
    const lead = await CrmLead.findOne({ _id: req.params.id, tenantKey: req.tenantKey, deletedAt: null });
    if (!lead) return res.status(404).json({ error: 'Lead no encontrado' });
    const project = await requireVisibleProject(req, res, lead.projectId);
    if (!project) return;
    const type = CrmActivity.CRM_ACTIVITY_TYPES.includes(req.body?.type) ? req.body.type : 'nota';
    const completedAt = req.body?.completed === false ? null : (dateOrNull(req.body?.completedAt) || new Date());
    const activity = await CrmActivity.create({
      tenantKey: req.tenantKey, projectId: lead.projectId, contactId: lead.contactId, leadId: lead._id,
      type, note: text(req.body?.note, 3000), scheduledAt: dateOrNull(req.body?.scheduledAt), completedAt, createdBy: userId(req)
    });
    const update = { updatedBy: userId(req) };
    if (completedAt && CONTACT_ACTIVITY_TYPES.has(type)) {
      update.lastContactAt = completedAt;
      if (!lead.attendedAt) update.attendedAt = completedAt;
      if (lead.status === 'nuevo') update.status = type === 'visita' ? 'visita_programada' : 'contactado';
      await CrmLead.updateOne({ _id: lead._id }, { $set: update, $inc: { contactAttempts: 1 } });
    } else {
      await CrmLead.updateOne({ _id: lead._id }, { $set: update });
    }
    await audit(req, 'crm.activity_created', { targetType: 'crm_lead', targetId: lead._id, projectId: lead.projectId, metadata: { type } });
    res.status(201).json(activity);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/leads/:id/convert', async (req, res) => {
  try {
    if (!canEdit(req)) return res.status(403).json({ error: 'Sin permisos para convertir leads' });
    const lead = await CrmLead.findOne({ _id: req.params.id, tenantKey: req.tenantKey, deletedAt: null });
    if (!lead) return res.status(404).json({ error: 'Lead no encontrado' });
    const project = await requireVisibleProject(req, res, lead.projectId);
    if (!project) return;
    const unit = await Unit.findOne({ _id: req.body?.unitId, projectId: lead.projectId, tenantKey: req.tenantKey, deletedAt: null });
    if (!unit) return res.status(404).json({ error: 'Unidad no encontrada' });
    if (!['disponible', 'inventario'].includes(String(unit.estado || '').toLowerCase())) {
      return res.status(409).json({ error: 'La unidad ya no está disponible para reserva' });
    }
    const contact = await CrmContact.findOne({ _id: lead.contactId, tenantKey: req.tenantKey, deletedAt: null });
    if (!contact) return res.status(404).json({ error: 'Contacto no encontrado' });
    const existing = await Venta.findOne({ tenantKey: req.tenantKey, projectId: lead.projectId, unitId: unit._id, deletedAt: null });
    if (existing?.crmLeadId && String(existing.crmLeadId) !== String(lead._id)) {
      return res.status(409).json({ error: 'La unidad ya está vinculada a otro lead' });
    }
    const existingHasClient = !!String(existing?.clienteNombre || existing?.cedula || existing?.correo || existing?.celular || '').trim();
    if (existingHasClient && String(existing?.crmContactId || '') !== String(contact._id)) {
      return res.status(409).json({ error: 'La unidad ya contiene los datos de otro cliente. Revisa primero su expediente comercial.' });
    }
    const nameParts = String(contact.fullName || '').trim().split(/\s+/);
    const sale = await Venta.findOneAndUpdate(
      { tenantKey: req.tenantKey, projectId: lead.projectId, unitId: unit._id },
      { $set: {
        tenantKey: req.tenantKey, projectId: lead.projectId, unitId: unit._id,
        crmContactId: contact._id, crmLeadId: lead._id,
        clienteNombre: contact.fullName, primerNombre: nameParts.shift() || '', primerApellido: nameParts.join(' '),
        cedula: contact.idNumber, correo: contact.email, celular: contact.phone,
        canalCaptacion: lead.source || '', observacionCliente: lead.notes || '',
        fechaReserva: new Date(), estadoVenta: 'activa', deletedAt: null,
        manzana: unit.manzana || '', lote: unit.lote || ''
      } },
      { new: true, upsert: true, runValidators: true }
    );
    await syncUnitCommercialState({ tenantKey: req.tenantKey, projectId: lead.projectId, unitId: unit._id, venta: sale.toObject(), resetAutomatic: true });
    lead.status = 'reservado';
    lead.attendedAt = lead.attendedAt || new Date();
    lead.reservation = { unitId: unit._id, ventaId: sale._id, convertedAt: new Date() };
    lead.updatedBy = userId(req);
    await lead.save();
    await audit(req, 'crm.lead_converted', { targetType: 'crm_lead', targetId: lead._id, projectId: lead.projectId, message: 'Lead convertido en reserva', metadata: { unitId: unit._id, ventaId: sale._id } });
    res.json({ ok: true, lead, venta: sale, unitId: unit._id });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/available-units', async (req, res) => {
  const project = await requireVisibleProject(req, res, req.query.projectId);
  if (!project) return;
  const units = await Unit.find({ tenantKey: req.tenantKey, projectId: project._id, deletedAt: null, estado: { $in: ['disponible', 'inventario'] } })
    .select('etapa torre nivel manzana lote code modelo ubicacion m2 recamaras banos estado').sort({ folderOrder: 1, manzana: 1, lote: 1 }).lean();
  res.json(units);
});

router.get('/export.xlsx', async (req, res) => {
  try {
    const projects = await visibleProjects(req);
    const ids = projects.map(project => project._id);
    const filter = leadFilter(ids, req);
    const leads = await CrmLead.find(filter).populate('contactId').populate('projectId', 'name').populate('assignedTo', 'name email').sort({ createdAt: -1 }).lean();
    const rows = leads.map(lead => ({
      Proyecto: lead.projectId?.name || '', Contacto: lead.contactId?.fullName || '', Cedula: lead.contactId?.idNumber || '',
      Email: lead.contactId?.email || '', Telefono: lead.contactId?.phone || '', Canal: lead.source || '', Estado: lead.status || '',
      Comercial: lead.assignedTo?.name || lead.assignedTo?.email || '', Intentos: lead.contactAttempts || 0,
      UltimoContacto: lead.lastContactAt || '', ProximaAccion: lead.nextAction || '', FechaProximaAccion: lead.nextActionAt || '',
      Creado: lead.createdAt || '', Notas: lead.notes || ''
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), 'Leads');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="bank73_crm.xlsx"');
    res.send(buffer);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/import.xlsx', upload.single('file'), async (req, res) => {
  try {
    if (!canEdit(req)) return res.status(403).json({ error: 'Sin permisos para importar leads' });
    const project = await requireVisibleProject(req, res, req.body?.projectId);
    if (!project) return;
    if (!req.file?.buffer) return res.status(400).json({ error: 'Selecciona un Excel' });
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' }).slice(0, 5000);
    let created = 0; let reused = 0; let skipped = 0;
    const errors = [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index] || {};
      const data = contactPayload({
        fullName: row.Contacto || row.Nombre || row.nombre || row.Cliente,
        idNumber: row.Cedula || row.Cédula || row.Documento,
        email: row.Email || row.Correo,
        phone: row.Telefono || row.Teléfono || row.Celular,
        notes: row.Notas || row.Observaciones,
        preferences: { notes: row.Preferencias || '' }
      });
      if (!data.fullName) { skipped += 1; errors.push(`Fila ${index + 2}: falta el nombre`); continue; }
      let contact = await duplicateContact(req.tenantKey, data);
      if (!contact) contact = await CrmContact.create({ ...data, tenantKey: req.tenantKey, createdBy: userId(req), updatedBy: userId(req) });
      else reused += 1;
      const active = await CrmLead.exists({ tenantKey: req.tenantKey, projectId: project._id, contactId: contact._id, deletedAt: null, status: { $nin: ['no_interesado', 'reservado'] } });
      if (active) { skipped += 1; continue; }
      await CrmLead.create({
        tenantKey: req.tenantKey, projectId: project._id, contactId: contact._id,
        assignedTo: assignedCommercialForProject(project, req.body?.assignedTo), source: normalizeCaptureChannel(row.Canal || req.body?.source),
        status: CrmLead.CRM_LEAD_STATUSES.includes(String(row.Estado || '').trim()) ? String(row.Estado).trim() : 'nuevo',
        notes: text(row.Notas || row.Observaciones, 3000), createdBy: userId(req), updatedBy: userId(req)
      });
      created += 1;
    }
    await audit(req, 'crm.import_completed', { targetType: 'project', targetId: project._id, projectId: project._id, metadata: { rows: rows.length, created, reused, skipped } });
    res.json({ rows: rows.length, created, reused, skipped, errors: errors.slice(0, 50) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/fallen-contacts', async (req, res) => {
  const projects = await visibleProjects(req);
  const ids = projects.map(project => project._id);
  const items = await FallenSale.find({ tenantKey: req.tenantKey, projectId: { $in: ids }, deletedAt: null }).sort({ fechaCaida: -1 }).limit(500).lean();
  res.json(items);
});

module.exports = router;
