'use strict';

const mongoose = require('mongoose');

const CRM_ACTIVITY_TYPES = ['llamada', 'mensaje', 'email', 'visita', 'nota', 'tarea', 'dossier', 'estado'];

const CrmActivitySchema = new mongoose.Schema({
  tenantKey: { type: String, required: true, index: true },
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  contactId: { type: mongoose.Schema.Types.ObjectId, ref: 'CrmContact', required: true, index: true },
  leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'CrmLead', required: true, index: true },
  type: { type: String, enum: CRM_ACTIVITY_TYPES, required: true },
  note: { type: String, trim: true, maxlength: 3000, default: '' },
  scheduledAt: { type: Date, default: null, index: true },
  completedAt: { type: Date, default: null, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  deletedAt: { type: Date, default: null, index: true }
}, { timestamps: true });

CrmActivitySchema.index({ tenantKey: 1, leadId: 1, deletedAt: 1, createdAt: -1 });
CrmActivitySchema.index({ tenantKey: 1, scheduledAt: 1, completedAt: 1, deletedAt: 1 });

module.exports = mongoose.models.CrmActivity || mongoose.model('CrmActivity', CrmActivitySchema);
module.exports.CRM_ACTIVITY_TYPES = CRM_ACTIVITY_TYPES;
