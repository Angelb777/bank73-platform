'use strict';

const mongoose = require('mongoose');
const { CAPTURE_CHANNELS } = require('../services/captureChannel');

const CRM_LEAD_STATUSES = [
  'nuevo',
  'contactado',
  'visita_programada',
  'interesado',
  'pospuesto',
  'no_responde',
  'no_interesado',
  'reservado',
  'venta_caida'
];

const CrmLeadSchema = new mongoose.Schema({
  tenantKey: { type: String, required: true, index: true },
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  contactId: { type: mongoose.Schema.Types.ObjectId, ref: 'CrmContact', required: true, index: true },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  source: { type: String, enum: ['', ...CAPTURE_CHANNELS], default: '' },
  sourceDetail: { type: String, trim: true, maxlength: 200, default: '' },
  status: { type: String, enum: CRM_LEAD_STATUSES, default: 'nuevo', index: true },
  notes: { type: String, trim: true, maxlength: 3000, default: '' },
  attendedAt: { type: Date, default: null, index: true },
  lastContactAt: { type: Date, default: null },
  contactAttempts: { type: Number, min: 0, default: 0 },
  nextAction: { type: String, trim: true, maxlength: 300, default: '' },
  nextActionAt: { type: Date, default: null, index: true },
  reservation: {
    unitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Unit', default: null },
    ventaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Venta', default: null },
    convertedAt: { type: Date, default: null }
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  deletedAt: { type: Date, default: null, index: true }
}, { timestamps: true });

CrmLeadSchema.index({ tenantKey: 1, projectId: 1, deletedAt: 1, createdAt: -1 });
CrmLeadSchema.index({ tenantKey: 1, assignedTo: 1, attendedAt: 1, deletedAt: 1 });
CrmLeadSchema.index({ tenantKey: 1, contactId: 1, projectId: 1, deletedAt: 1 });

module.exports = mongoose.models.CrmLead || mongoose.model('CrmLead', CrmLeadSchema);
module.exports.CRM_LEAD_STATUSES = CRM_LEAD_STATUSES;
