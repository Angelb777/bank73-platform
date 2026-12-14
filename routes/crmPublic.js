'use strict';

const express = require('express');
const mongoose = require('mongoose');
const CrmContact = require('../models/CrmContact');
const CrmLead = require('../models/CrmLead');
const Project = require('../models/Project');
const Tenant = require('../models/Tenant');
const { normalizeCaptureChannel } = require('../services/captureChannel');
const audit = require('../utils/audit');

const router = express.Router();
const hits = new Map();

function clean(value, max = 500) { return String(value || '').trim().slice(0, max); }
function clientKey(req) { return `${req.ip}:${String(req.body?.tenantKey || req.query?.tenantKey || req.tenantKey || '')}`; }

router.use((req, res, next) => {
  const key = clientKey(req);
  const now = Date.now();
  const current = hits.get(key);
  if (!current || current.resetAt < now) hits.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
  else if (++current.count > 40) return res.status(429).json({ error: 'Demasiadas solicitudes. Inténtalo más tarde.' });
  next();
});

router.get('/projects', async (req, res) => {
  const tenantKey = clean(req.query?.tenantKey || req.tenantKey, 120);
  if (!tenantKey) return res.status(400).json({ error: 'Falta el identificador de la promotora' });
  const [tenant, projects] = await Promise.all([
    Tenant.findOne({ tenantKey }).select('name tenantKey').lean(),
    Project.find({ tenantKey, publishStatus: 'approved', status: { $ne: 'FINALIZADO' } }).select('name description location coverImage logoImage').sort({ name: 1 }).lean()
  ]);
  res.json({ tenant: tenant || { tenantKey, name: 'Bank73' }, projects });
});

router.post('/leads', async (req, res) => {
  try {
    if (clean(req.body?.website, 100)) return res.json({ ok: true });
    const tenantKey = clean(req.body?.tenantKey || req.tenantKey, 120);
    if (!tenantKey || !mongoose.isValidObjectId(req.body?.projectId)) return res.status(400).json({ error: 'Selecciona un proyecto' });
    if (req.body?.consent !== true) return res.status(400).json({ error: 'Debes aceptar el tratamiento de datos' });
    const project = await Project.findOne({ _id: req.body.projectId, tenantKey, publishStatus: 'approved' }).lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no disponible' });
    const contactData = {
      fullName: clean(req.body?.fullName, 200), idNumber: clean(req.body?.idNumber, 80),
      email: clean(req.body?.email, 200).toLowerCase(), phone: clean(req.body?.phone, 80),
      notes: '', preferences: { notes: clean(req.body?.preferences, 1000) }
    };
    if (!contactData.fullName || (!contactData.email && !contactData.phone)) return res.status(400).json({ error: 'Indica nombre y email o teléfono' });
    const normalized = CrmContact.normalizeIdentity(contactData);
    const clauses = [];
    if (normalized.idNumber) clauses.push({ normalizedIdNumber: normalized.idNumber });
    if (normalized.email) clauses.push({ normalizedEmail: normalized.email });
    if (normalized.phone) clauses.push({ normalizedPhone: normalized.phone });
    let contact = clauses.length ? await CrmContact.findOne({ tenantKey, deletedAt: null, $or: clauses }) : null;
    if (!contact) {
      contact = await CrmContact.create({ ...contactData, tenantKey, consent: { accepted: true, acceptedAt: new Date(), source: 'Formulario web' } });
    } else if (!contact.consent?.accepted) {
      contact.consent = { accepted: true, acceptedAt: new Date(), source: 'Formulario web' };
      if (!contact.preferences?.notes && contactData.preferences.notes) contact.preferences.notes = contactData.preferences.notes;
      await contact.save();
    }
    const existing = await CrmLead.findOne({ tenantKey, projectId: project._id, contactId: contact._id, deletedAt: null, status: { $nin: ['no_interesado', 'reservado'] } });
    if (existing) {
      existing.notes = [existing.notes, clean(req.body?.message, 1500)].filter(Boolean).join('\n').slice(0, 3000);
      await existing.save();
      return res.json({ ok: true, reused: true });
    }
    const commercialIds = Array.from(new Set([...(project.assignedCommercials || []), ...(project.assignees?.commercial || [])].map(String)));
    let assignedTo = null;
    if (commercialIds.length) {
      const counts = await CrmLead.aggregate([{ $match: { tenantKey, projectId: project._id, assignedTo: { $in: commercialIds.map(id => new mongoose.Types.ObjectId(id)) }, deletedAt: null } }, { $group: { _id: '$assignedTo', count: { $sum: 1 } } }]);
      const byId = new Map(counts.map(item => [String(item._id), item.count]));
      assignedTo = commercialIds.sort((a, b) => (byId.get(a) || 0) - (byId.get(b) || 0))[0];
    }
    const lead = await CrmLead.create({
      tenantKey, projectId: project._id, contactId: contact._id, assignedTo,
      source: normalizeCaptureChannel(req.body?.source) || 'Redes sociales', sourceDetail: 'Formulario público',
      status: 'nuevo', notes: clean(req.body?.message, 3000)
    });
    await audit(req, 'crm.public_lead_created', { tenantKey, targetType: 'crm_lead', targetId: lead._id, projectId: project._id, message: 'Lead recibido desde formulario público' });
    res.status(201).json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
