'use strict';

const mongoose = require('mongoose');

function normalizedText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function normalizedPhone(value) {
  return String(value || '').replace(/\D/g, '');
}

const CrmContactSchema = new mongoose.Schema({
  tenantKey: { type: String, required: true, index: true },
  fullName: { type: String, required: true, trim: true, maxlength: 200 },
  idNumber: { type: String, trim: true, maxlength: 80, default: '' },
  email: { type: String, trim: true, lowercase: true, maxlength: 200, default: '' },
  phone: { type: String, trim: true, maxlength: 80, default: '' },
  normalizedIdNumber: { type: String, default: '', index: true },
  normalizedEmail: { type: String, default: '', index: true },
  normalizedPhone: { type: String, default: '', index: true },
  notes: { type: String, trim: true, maxlength: 3000, default: '' },
  preferences: {
    minBudget: { type: Number, min: 0, default: null },
    maxBudget: { type: Number, min: 0, default: null },
    bedrooms: { type: Number, min: 0, default: null },
    propertyType: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: String, trim: true, maxlength: 1000, default: '' }
  },
  consent: {
    accepted: { type: Boolean, default: false },
    acceptedAt: { type: Date, default: null },
    source: { type: String, trim: true, default: '' }
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  deletedAt: { type: Date, default: null, index: true }
}, { timestamps: true });

CrmContactSchema.pre('validate', function crmContactNormalize(next) {
  this.normalizedIdNumber = normalizedText(this.idNumber).replace(/[^a-z0-9]/g, '');
  this.normalizedEmail = normalizedText(this.email);
  this.normalizedPhone = normalizedPhone(this.phone);
  next();
});

CrmContactSchema.index({ tenantKey: 1, deletedAt: 1, fullName: 1 });
CrmContactSchema.index({ tenantKey: 1, normalizedEmail: 1, deletedAt: 1 });
CrmContactSchema.index({ tenantKey: 1, normalizedPhone: 1, deletedAt: 1 });
CrmContactSchema.index({ tenantKey: 1, normalizedIdNumber: 1, deletedAt: 1 });

CrmContactSchema.statics.normalizeIdentity = function normalizeIdentity(data = {}) {
  return {
    idNumber: normalizedText(data.idNumber).replace(/[^a-z0-9]/g, ''),
    email: normalizedText(data.email),
    phone: normalizedPhone(data.phone)
  };
};

module.exports = mongoose.models.CrmContact || mongoose.model('CrmContact', CrmContactSchema);
