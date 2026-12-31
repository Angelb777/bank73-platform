// routes/projects.js
const express = require('express');
const mongoose = require('mongoose');
const { requireRole, requireProjectAccess } = require('../middleware/rbac');
const { PROJECT_EDITOR_ROLES, PROJECT_MEDIA_EDITOR_ROLES } = require('../utils/roles');
const ProjectPermit = require('../models/ProjectPermit'); 
const PermitTemplate = require('../models/PermitTemplate');

const Project           = require('../models/Project');
const ProjectChecklist  = require('../models/ProjectChecklist');
const Document          = require('../models/Document');
const Venta             = require('../models/Venta');
const FallenSale        = require('../models/FallenSale');
const Unit              = require('../models/Unit');
const User              = require('../models/User');
const Tenant            = require('../models/Tenant');
const ProjectAvaluatorAssignment = require('../models/ProjectAvaluatorAssignment');
const ProjectFinance    = require('../models/ProjectFinance');
const ProjectFunding    = require('../models/ProjectFunding');
const UnitTechnicalProgress = require('../models/UnitTechnicalProgress');
const { calculateFundingScore } = require('../services/fundingScoring');
const { estimateProjectSales } = require('../services/fundingMetrics');
const { buildViewer3DUnitRecord } = require('../services/viewer3d_unit_record');
const { normalizePhaseRequirements, REQUIREMENT_TITLES } = require('../services/phaseRequirements');
const { dateInReportPeriod, anyDateInReportPeriod, buildPeriodActivity } = require('../services/reportActivity');
const { buildFinanceControlSummary } = require('../services/financeReportContext');
const { syncUnitCommercialState } = require('../services/unitCommercialState');
const { resolvedExpiryAlertKeys, isExpiryAlertResolved } = require('../services/expiryAlerts');
const { readAuthorizedProjectImage } = require('../services/summaryPhotoResolver');
const { buildDatoUnicoExportRow } = require('../services/datoUnicoExport');
const { normalizeCaptureChannel, captureChannelForVenta } = require('../services/captureChannel');
const { customerPaymentRecipientTotals, customerPaymentSummary } = require('../services/customerPayments');
const { buildProjectCollectionCoverage } = require('../services/projectCollectionCoverage');
const { buildExecutiveSummaryWorkbook, numberValue } = require('../services/executiveSummaryExcel');
const { buildExecutiveSummaryPowerPoint } = require('../services/executiveSummaryPowerPoint');
const { normalizeTechnicalCommonAreas, overallCommonAreaProgress } = require('../services/technicalCommonAreas');
const {
  normalizeUnitTechnicalProgress,
  constructionStatusFromProgress,
  constructionStatusTarget
} = require('../services/technicalUnitProgress');
const { syncPromoterCompaniesToProjects } = require('../services/promoterCompanySync');
const {
  buildExecutiveMovementRows,
  buildExecutiveFinancialChartGroups,
  chartGroupFromTable
} = require('../services/executiveSummaryData');
const audit             = require('../utils/audit');
const { normalizeProjectCurrency, parsePanamaNumber, formatProjectMoney, currencySymbol } = require('../utils/currency');

const router = express.Router();

const fs = require('fs');
const path = require('path');
const { fetchRemoteImage } = require('../utils/remoteImage');


/* =========================================================================
   HELPERS
   ========================================================================= */
function toObjectId(id) { return new mongoose.Types.ObjectId(id); }

const FINANCIAL_CONDITION_NUMBER_FIELDS = [
  'projectTotal', 'bankFinancedAmount', 'bankFinancedPct',
  'promoterContribution', 'promoterContributionPct', 'interestRate'
];
const FINANCIAL_CONDITION_TEXT_FIELDS = [
  'term', 'paymentMethod', 'commission', 'disbursementMethod',
  'disbursementConditions', 'amortizationConditions', 'requiredPresales',
  'guarantees', 'insurance'
];
const UNIT_STATUS_FIELDS = [
  'disponible',
  'inventario',
  'reservado',
  'con_cpp',
  'tramite_legal_activado',
  'escriturado_traspasado',
  'vivienda_entregada'
];
const UNIT_STATUS_ALIASES = {
  disponible: 'disponible',
  inventariado: 'inventario',
  inventario: 'inventario',
  reservado: 'reservado',
  con_cpp: 'con_cpp',
  cpp: 'con_cpp',
  vendido: 'escriturado_traspasado',
  vendido_escriturado: 'escriturado_traspasado',
  entregado: 'vivienda_entregada',
  vivienda_entregada: 'vivienda_entregada',
  tramite_legal_activado: 'tramite_legal_activado'
};
const SOLD_UNIT_STATUS_FIELDS = [
  'reservado',
  'con_cpp',
  'tramite_legal_activado',
  'escriturado_traspasado',
  'vivienda_entregada'
];

function sanitizeFinancialConditions(raw = {}) {
  const out = {};
  for (const key of FINANCIAL_CONDITION_NUMBER_FIELDS) {
    const value = parsePanamaNumber(raw?.[key]);
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  for (const key of FINANCIAL_CONDITION_TEXT_FIELDS) {
    if (raw?.[key] !== undefined) out[key] = String(raw[key] || '').trim();
  }
  out.facilities = [];

  const precedent = raw.precedentConditions || {};
  out.precedentConditions = {
    presalesMet: !!precedent.presalesMet,
    constructionPermitsApproved: !!precedent.constructionPermitsApproved,
    plansApproved: !!precedent.plansApproved,
    insuranceDelivered: !!precedent.insuranceDelivered,
    guaranteesConstituted: !!precedent.guaranteesConstituted,
    environmentalStudyApproved: !!precedent.environmentalStudyApproved,
    trustConstituted: !!precedent.trustConstituted,
    otherRequirementsMet: !!precedent.otherRequirementsMet,
    otherRequirements: String(precedent.otherRequirements || '').trim()
  };

  const operation = raw.operationStructure || {};
  out.operationStructure = {
    trustee: String(operation.trustee || '').trim(),
    trustType: String(operation.trustType || '').trim(),
    technicalInspector: String(operation.technicalInspector || '').trim(),
    financialInspector: String(operation.financialInspector || '').trim()
  };
  reconcileFinancialConditionNumbers(out);
  return out;
}

function reconcileFinancialConditionNumbers(out = {}) {
  const total = Number(out.projectTotal || 0);
  if (total <= 0) return;

  let bankAmount = Number(out.bankFinancedAmount || 0);
  let bankPct = Number(out.bankFinancedPct || 0);
  let promoterAmount = Number(out.promoterContribution || 0);
  let promoterPct = Number(out.promoterContributionPct || 0);

  if (bankPct > 100) bankPct = 100;
  if (promoterPct > 100) promoterPct = 100;

  if (bankPct > 0) bankAmount = roundMoney(total * bankPct / 100);
  else if (bankAmount > 0) bankPct = roundPct(bankAmount / total * 100);

  if (promoterPct > 0 && !bankAmount) promoterAmount = roundMoney(total * promoterPct / 100);
  if (promoterAmount > 0 && !bankAmount && !bankPct) {
    promoterAmount = Math.min(promoterAmount, total);
    bankAmount = roundMoney(total - promoterAmount);
    bankPct = roundPct(bankAmount / total * 100);
  } else {
    bankAmount = Math.min(bankAmount, total);
    promoterAmount = roundMoney(total - bankAmount);
  }

  promoterPct = roundPct(promoterAmount / total * 100);
  bankPct = roundPct(bankAmount / total * 100);

  out.bankFinancedAmount = bankAmount;
  out.bankFinancedPct = bankPct;
  out.promoterContribution = promoterAmount;
  out.promoterContributionPct = promoterPct;
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function roundPct(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

function sanitizeLegalData(raw = {}) {
  const cleanRows = (items, mapper) => (Array.isArray(items) ? items : [])
    .slice(0, 50)
    .map(mapper)
    .filter(item => Object.values(item).some(value => String(value ?? '').trim() !== '' && Number(value || 0) !== 0));

  const rawGuaranteeType = String(raw.guaranteeType || '').trim().toLowerCase();
  const guaranteeType = (Project.GUARANTEE_TYPES || []).includes(rawGuaranteeType)
    ? rawGuaranteeType
    : (raw.trustApplies ? 'trust' : '');

  return {
    promoterEntryMode: raw.promoterEntryMode === 'registered' ? 'registered' : 'manual',
    promoterCompanyId: String(raw.promoterCompanyId || '').trim().slice(0, 80),
    promoterName: String(raw.promoterName || '').trim().slice(0, 180),
    promoterLegalName: String(raw.promoterLegalName || raw.legalCompanyName || raw.sociedad || raw.companyName || raw.promoterSociety || raw.debtorLegalName || '').trim(),
    promoterRuc: String(raw.promoterRuc || raw.ruc || raw.RUC || '').trim().slice(0, 120),
    legalRepresentative: {
      name: String(raw.legalRepresentative?.name || '').trim().slice(0, 180),
      cedula: String(raw.legalRepresentative?.cedula || '').trim().slice(0, 120)
    },
    boardMembers: cleanRows(raw.boardMembers, item => ({
      name: String(item?.name || '').trim(),
      cedula: String(item?.cedula || '').trim(),
      position: String(item?.position || item?.puesto || '').trim()
    })),
    shareholders: cleanRows(raw.shareholders, item => ({
      name: String(item?.name || '').trim(),
      cedula: String(item?.cedula || '').trim(),
      percentage: parsePanamaNumber(item?.percentage ?? item?.porcentaje) || 0
    })),
    interimBank: String(raw.interimBank || raw.bancoInterino || '').trim(),
    guaranteeType,
    trustApplies: guaranteeType === 'trust',
    trustName: guaranteeType === 'trust' ? String(raw.trustName || raw.fideicomiso || '').trim() : '',
    assessment: Object.fromEntries(['landOwned','purchaseOptionOrPromise','titleVerified','relevantEncumbrances','zoningApproved','licensesRequested','licensesApproved','legalOpinionAttached'].map(key => [key, raw.assessment?.[key] == null ? null : raw.assessment[key] === true]))
  };
}

function companyReference(company = {}) {
  return String(company?.companyId || company?._id || '').trim();
}

function findPromoterCompany(profile = {}, { companyId = '', name = '', ruc = '' } = {}) {
  const companies = Array.isArray(profile?.companies) ? profile.companies : [];
  const wantedId = String(companyId || '').trim();
  if (wantedId) {
    const byId = companies.find(company => companyReference(company) === wantedId);
    if (byId) return byId;
  }
  const normalize = value => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const wantedRuc = normalize(ruc).replace(/[^a-z0-9]/g, '');
  if (wantedRuc) {
    const byRuc = companies.find(company => normalize(company?.ruc).replace(/[^a-z0-9]/g, '') === wantedRuc);
    if (byRuc) return byRuc;
  }
  const wantedName = normalize(name);
  return wantedName ? companies.find(company => normalize(company?.name) === wantedName) || null : null;
}

function registeredCompanyLegalData(legalData = {}, promoter = {}, company = {}) {
  return {
    ...legalData,
    promoterEntryMode: 'registered',
    promoterCompanyId: companyReference(company),
    promoterName: promoter?.name || promoter?.email || legalData.promoterName || '',
    promoterLegalName: String(company?.name || '').trim(),
    promoterRuc: String(company?.ruc || '').trim(),
    legalRepresentative: {
      name: String(company?.legalRepresentative?.name || '').trim(),
      cedula: String(company?.legalRepresentative?.cedula || '').trim()
    },
    boardMembers: (Array.isArray(company?.boardMembers) ? company.boardMembers : []).map(item => ({
      name: String(item?.name || '').trim(),
      cedula: String(item?.cedula || '').trim(),
      position: String(item?.position || '').trim()
    })),
    shareholders: (Array.isArray(company?.shareholders) ? company.shareholders : []).map(item => ({
      name: String(item?.name || '').trim(),
      cedula: String(item?.cedula || '').trim(),
      percentage: Number(item?.percentage) || 0
    }))
  };
}

function assertCompleteShareholders(shareholders = [], { required = false } = {}) {
  if (required && !shareholders.length) {
    const err = new Error('Debes registrar al menos un accionista.');
    err.status = 400;
    throw err;
  }
  if (shareholders.some(item => !item.name || !item.cedula || !(Number(item.percentage) > 0) || Number(item.percentage) > 100)) {
    const err = new Error('Cada accionista debe tener nombre, cédula y un porcentaje mayor que 0 y menor o igual que 100.');
    err.status = 400;
    throw err;
  }
  if (shareholders.length) {
    const total = shareholders.reduce((sum, item) => sum + Number(item.percentage || 0), 0);
    if (Math.abs(total - 100) > 0.001) {
      const err = new Error('Los porcentajes de los accionistas deben sumar 100%.');
      err.status = 400;
      throw err;
    }
  }
}

function assertCompleteCompanyGovernance({ legalRepresentative = {}, boardMembers = [] } = {}, { requireRepresentative = true } = {}) {
  if (requireRepresentative && (!String(legalRepresentative?.name || '').trim() || !String(legalRepresentative?.cedula || '').trim())) {
    const err = new Error('El representante legal y su identificación son obligatorios.');
    err.status = 400;
    throw err;
  }
  if (!Array.isArray(boardMembers) || !boardMembers.length || boardMembers.some(item => (
    !String(item?.name || '').trim() || !String(item?.cedula || '').trim() || !String(item?.position || '').trim()
  ))) {
    const err = new Error('La junta directiva debe incluir nombre, identificación y cargo de todos sus miembros.');
    err.status = 400;
    throw err;
  }
}

async function hydrateRegisteredProjectLegalData(project, tenantKey) {
  if (!project?.legalData || project.legalData.promoterEntryMode !== 'registered') return project;
  const promoterId = project.assignedPromoters?.[0];
  if (!promoterId) return project;
  const promoter = await User.findOne({ _id: promoterId, tenantKey }).select('name email promoterProfile').lean();
  const company = findPromoterCompany(promoter?.promoterProfile, {
    companyId: project.legalData.promoterCompanyId,
    name: project.legalData.promoterLegalName,
    ruc: project.legalData.promoterRuc
  });
  if (company) project.legalData = registeredCompanyLegalData(project.legalData, promoter, company);
  return project;
}

function sanitizeTechnicalData(raw = {}) {
  const enumValue = (value, allowed) => allowed.includes(String(value || '').trim()) ? String(value || '').trim() : '';
  const hasTank = raw.waterTank?.hasTank === true ? true : (raw.waterTank?.hasTank === false ? false : null);
  return {
    phasesCount: Math.max(0, Math.round(parsePanamaNumber(raw.phasesCount ?? raw.cantidadFases) || 0)),
    totalUnits: Math.max(0, Math.round(parsePanamaNumber(raw.totalUnits ?? raw.cantidadTotalUnidades) || 0)),
    parentParcelNumber: String(raw.parentParcelNumber || raw.fincaMadre || '').trim().slice(0, 160),
    parentParcelLocationCode: String(raw.parentParcelLocationCode || raw.codigoUbicacionFincaMadre || '').trim().slice(0, 160),
    parentParcelOwner: String(raw.parentParcelOwner || raw.propietarioFincaMadre || '').trim().slice(0, 240),
    roadOwnership: enumValue(raw.roadOwnership, ['public', 'private', 'mixed']),
    aqueductType: enumValue(raw.aqueductType, ['idaan_public', 'private', 'mixed']),
    wastewaterType: enumValue(raw.wastewaterType, ['ptar', 'septic_tank', 'public_sewer']),
    zoning: enumValue(raw.zoning, ['R1', 'R2', 'RE', 'C1', 'C2', 'RBS']),
    waterTank: {
      hasTank,
      capacityLiters: hasTank === true ? Math.max(0, parsePanamaNumber(raw.waterTank?.capacityLiters) || 0) : 0
    },
    streets: (Array.isArray(raw.streets) ? raw.streets : []).slice(0, 250).map(item => ({
      name: String(item?.name || '').trim().slice(0, 160),
      ownership: enumValue(item?.ownership, ['public', 'private']),
      phase: String(item?.phase || '').trim().slice(0, 120)
    })).filter(item => item.name),
    notes: String(raw.notes || raw.observations || '').trim(),
    insurancePolicies: sanitizeInsurancePolicies(raw.insurancePolicies),
    assessment: Object.fromEntries(['conceptualProject','preliminaryDesign','approvedPlans','executiveProject','constructionBudget','contractorDefined','technicalOpinionAttached'].map(key => [key, raw.assessment?.[key] == null ? null : raw.assessment[key] === true]))
  };
}

function sanitizeInsurancePolicies(items = []) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 100).map(item => {
    const type = String(item?.type || '').trim().toUpperCase();
    const cleanObjectIds = values => (Array.isArray(values) ? values : [])
      .map(value => String(value || '').trim())
      .filter(value => mongoose.Types.ObjectId.isValid(value));
    const cleanDate = value => {
      if (!value) return null;
      const date = new Date(value);
      return Number.isFinite(date.getTime()) ? date : null;
    };
    return {
      ...(mongoose.Types.ObjectId.isValid(item?._id) ? { _id: item._id } : {}),
      type: type === 'INCENDIO' ? 'INCENDIO' : 'CAR',
      insurer: String(item?.insurer || '').trim().slice(0, 200),
      policyNumber: String(item?.policyNumber || '').trim().slice(0, 120),
      insuredAmount: Math.max(0, parsePanamaNumber(item?.insuredAmount) || 0),
      startDate: cleanDate(item?.startDate),
      expiryDate: cleanDate(item?.expiryDate),
      endorsedToBank: item?.endorsedToBank === true,
      bank: item?.endorsedToBank === true ? String(item?.bank || '').trim().slice(0, 200) : '',
      appliesToAllUnits: item?.appliesToAllUnits !== false,
      unitIds: item?.appliesToAllUnits !== false ? [] : cleanObjectIds(item?.unitIds),
      unitRefs: item?.appliesToAllUnits !== false
        ? []
        : (Array.isArray(item?.unitRefs) ? item.unitRefs : []).map(value => String(value || '').trim().slice(0, 120)).filter(Boolean),
      documentId: mongoose.Types.ObjectId.isValid(item?.documentId) ? item.documentId : null,
      documentName: String(item?.documentName || '').trim().slice(0, 240)
    };
  });
}

function assertInsurancePolicies(policies = []) {
  const missingBank = (policies || []).find(policy => policy.endorsedToBank === true && !String(policy.bank || '').trim());
  if (missingBank) {
    const error = new Error('Indica el banco cuando la póliza está marcada como endosada');
    error.status = 400;
    throw error;
  }

  const policyNumbers = new Set();
  const coverageByType = new Map();
  for (const policy of (policies || [])) {
    const type = String(policy.type || 'CAR').toUpperCase();
    const number = String(policy.policyNumber || '').trim().toLowerCase();
    if (number) {
      const numberKey = `${type}:${number}`;
      if (policyNumbers.has(numberKey)) {
        const error = new Error(`La póliza ${policy.policyNumber} está duplicada. Edita la existente y asígnale todas las unidades necesarias.`);
        error.status = 400;
        throw error;
      }
      policyNumbers.add(numberKey);
    }

    const coverage = coverageByType.get(type) || { all: false, units: new Set(), refs: new Set(), count: 0 };
    if (policy.appliesToAllUnits !== false) {
      if (coverage.count > 0) {
        const error = new Error(`Ya existe una póliza ${type} que cubre estas unidades.`);
        error.status = 400;
        throw error;
      }
      coverage.all = true;
    } else {
      if (!(policy.unitIds || []).length && !(policy.unitRefs || []).length) {
        const error = new Error(`Selecciona al menos una unidad para la póliza ${type}.`);
        error.status = 400;
        throw error;
      }
      if (coverage.all) {
        const error = new Error(`Ya existe una póliza ${type} para todas las unidades.`);
        error.status = 400;
        throw error;
      }
      for (const unitId of (policy.unitIds || []).map(String)) {
        if (coverage.units.has(unitId)) {
          const error = new Error(`Una unidad no puede tener más de una póliza ${type}.`);
          error.status = 400;
          throw error;
        }
        coverage.units.add(unitId);
      }
      for (const unitRef of (policy.unitRefs || []).map(value => String(value).trim()).filter(Boolean)) {
        if (coverage.refs.has(unitRef)) {
          const error = new Error(`La unidad ${unitRef} ya tiene una póliza ${type}.`);
          error.status = 400;
          throw error;
        }
        coverage.refs.add(unitRef);
      }
    }
    coverage.count += 1;
    coverageByType.set(type, coverage);
  }
}

function sanitizeCoverImage(raw = {}) {
  const path = String(raw.path || '');
  const match = path.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match || path.length > 7 * 1024 * 1024) return undefined;
  return {
    path,
    originalname: String(raw.originalname || '').trim().slice(0, 240),
    mimetype: match[1]
  };
}

function normalizeUnitStatusKey(key) {
  const norm = String(key || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s-]+/g, '_');
  return UNIT_STATUS_ALIASES[norm] || (UNIT_STATUS_FIELDS.includes(norm) ? norm : 'disponible');
}

function sanitizeInitialStatuses(raw = {}, unitsCount = 0) {
  const out = Object.fromEntries(UNIT_STATUS_FIELDS.map(key => [key, 0]));
  Object.entries(raw || {}).forEach(([key, value]) => {
    const status = normalizeUnitStatusKey(key);
    out[status] += Math.max(0, Math.round(parsePanamaNumber(value) || 0));
  });
  const total = Object.values(out).reduce((sum, value) => sum + value, 0);
  if (!total && unitsCount > 0) out.disponible = unitsCount;
  return out;
}

function sanitizeHousingModels(raw = []) {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 100)
    .map(item => {
      const unitsCount = Math.max(0, Math.round(parsePanamaNumber(item?.unitsCount ?? item?.cantidadUnidades) || 0));
      return {
        name: String(item?.name || item?.nombre || '').trim(),
        bedrooms: Math.max(0, parsePanamaNumber(item?.bedrooms ?? item?.recamaras) || 0),
        bathrooms: Math.max(0, parsePanamaNumber(item?.bathrooms ?? item?.banos) || 0),
        openAreaM2: Math.max(0, parsePanamaNumber(item?.openAreaM2 ?? item?.areaAbiertaM2) || 0),
        closedAreaM2: Math.max(0, parsePanamaNumber(item?.closedAreaM2 ?? item?.areaCerradaM2) || 0),
        price: Math.max(0, parsePanamaNumber(item?.price ?? item?.precio) || 0),
        cost: Math.max(0, parsePanamaNumber(item?.cost ?? item?.costo ?? item?.costoUnidad) || 0),
        unitsCount,
        initialStatuses: sanitizeInitialStatuses(item?.initialStatuses || item?.estadosIniciales || {}, unitsCount),
        observations: String(item?.observations || item?.observaciones || '').trim()
      };
    })
    .filter(item => item.name || item.unitsCount || item.price || item.cost || item.openAreaM2 || item.closedAreaM2);
}

function validateHousingModelStatuses(models = []) {
  for (const model of models) {
    const statusTotal = Object.values(model.initialStatuses || {}).reduce((sum, value) => sum + Number(value || 0), 0);
    const unitsCount = Number(model.unitsCount || 0);
    if (unitsCount && statusTotal !== unitsCount) {
      const err = new Error(`La suma de estados del modelo "${model.name || 'sin nombre'}" debe coincidir con ${unitsCount} unidades.`);
      err.status = 400;
      throw err;
    }
  }
}

function splitUnitCode(code = '') {
  const text = String(code || '').trim();
  if (!text) return { manzana: '', lote: '' };
  const parts = text.split('-');
  if (parts.length < 2) return { manzana: '', lote: text };
  return {
    manzana: parts.slice(0, -1).join('-').trim(),
    lote: parts[parts.length - 1].trim()
  };
}

function sanitizeInitialUnits(raw = []) {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 2000)
    .map(item => {
      const code = String(item?.code || item?.nombreUnidad || item?.unidad || '').trim();
      const split = splitUnitCode(code);
      const areaAbierta = Math.max(0, parsePanamaNumber(item?.areaAbierta ?? item?.areaAbiertaVivienda) || 0);
      const areaCerrada = Math.max(0, parsePanamaNumber(item?.areaCerrada ?? item?.areaCerradaVivienda) || 0);
      const areaTotal = Math.max(0, parsePanamaNumber(item?.areaTotalConstruccion) || 0) || areaAbierta + areaCerrada;
      return {
        code,
        etapa: String(item?.etapa || item?.phase || '').trim().slice(0, 120),
        manzana: String(item?.manzana || split.manzana || item?.modelo || 'Modelo').trim().slice(0, 80),
        lote: String(item?.lote || split.lote || '').trim().slice(0, 80),
        estado: normalizeUnitStatusKey(item?.estado),
        modelo: String(item?.modelo || '').trim(),
        ubicacion: String(item?.ubicacion || item?.location || '').trim(),
        m2: Math.max(0, parsePanamaNumber(item?.m2 ?? item?.m2Unidad) || 0),
        precioVenta: Math.max(0, parsePanamaNumber(item?.precioVenta ?? item?.precio) || 0),
        costoUnidad: Math.max(0, parsePanamaNumber(item?.costoUnidad ?? item?.costo) || 0),
        costoUnidadManual: Boolean(item?.costoUnidadManual),
        numeroFinca: String(item?.numeroFinca || '').trim(),
        codigoUbicacion: String(item?.codigoUbicacion || '').trim(),
        calle: String(item?.calle || '').trim(),
        loteEsquina: String(item?.loteEsquina || '').trim(),
        metrosExtra: Math.max(0, parsePanamaNumber(item?.metrosExtra ?? item?.m2Extra) || 0),
        precioLoteEsquina: Math.max(0, parsePanamaNumber(item?.precioLoteEsquina ?? item?.precioLoteEsquinero) || 0),
        precioM2Extra: Math.max(0, parsePanamaNumber(item?.precioM2Extra) || 0),
        areaAbierta,
        areaCerrada,
        areaTotalConstruccion: areaTotal,
        recamaras: Math.max(0, parsePanamaNumber(item?.recamaras) || 0),
        banos: Math.max(0, parsePanamaNumber(item?.banos ?? item?.banos) || 0),
        valorMejoras: Math.max(0, parsePanamaNumber(item?.valorMejoras) || 0),
        valorTerreno: Math.max(0, parsePanamaNumber(item?.valorTerreno) || 0)
      };
    })
    .filter(item => item.code || item.manzana || item.lote || item.modelo);
}

function sanitizeProjectLocation(raw = {}) {
  const loc = raw.location || raw.ubicacion || raw.projectLocation || {};
  if (typeof loc === 'string') {
    return {
      location: loc.trim(), address: '', city: '', province: '', district: '', corregimiento: '',
      googlePlaceId: '', coordinates: { lat: null, lng: null }
    };
  }
  const coordinates = loc.coordinates || raw.coordinates || {};
  const lat = parsePanamaNumber(coordinates.lat ?? loc.lat);
  const lng = parsePanamaNumber(coordinates.lng ?? loc.lng);
  const address = String(loc.address || raw.address || raw.direccion || '').trim();
  const city = String(loc.city || raw.city || raw.ciudad || '').trim();
  const province = String(loc.province || raw.province || raw.provincia || '').trim();
  const district = String(loc.district || raw.district || raw.distrito || '').trim();
  const corregimiento = String(loc.corregimiento || raw.corregimiento || '').trim();
  const googlePlaceId = String(loc.googlePlaceId || loc.placeId || raw.googlePlaceId || raw.placeId || '').trim();
  const location = String(loc.text || loc.location || raw.location || raw.ubicacion || [address, city, province].filter(Boolean).join(', ')).trim();
  return {
    location,
    address,
    city,
    province,
    district,
    corregimiento,
    googlePlaceId,
    coordinates: {
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null
    }
  };
}

function sanitizeParentParcelBoundary(raw) {
  if (raw === null || raw === '' || raw === undefined) return null;
  const source = raw?.type === 'Feature' ? raw.geometry : raw;
  if (!source || source.type !== 'Polygon' || !Array.isArray(source.coordinates?.[0])) {
    throw Object.assign(new Error('El perímetro de la finca madre debe ser un polígono válido'), { status: 400 });
  }
  const ring = source.coordinates[0].slice(0, 500).map(point => {
    if (!Array.isArray(point) || point.length < 2) return null;
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return [lng, lat];
  }).filter(Boolean);
  const distinct = new Set(ring.map(([lng, lat]) => `${lng}:${lat}`));
  if (distinct.size < 3) {
    throw Object.assign(new Error('El perímetro de la finca madre necesita al menos tres puntos'), { status: 400 });
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
  return { type: 'Polygon', coordinates: [ring] };
}

function sanitizeLineItems(items = []) {
  return (Array.isArray(items) ? items : []).slice(0, 50).map(item => {
    const sanitized = {
      name: String(item?.name || item?.label || item?.concepto || '').trim(),
      amount: parsePanamaNumber(item?.amount ?? item?.monto) || 0
    };
    if (Array.isArray(item?.fundingSources)) {
      sanitized.fundingSources = item.fundingSources.slice(0, 25).map(source => ({
        name: String(source?.name || source?.label || source?.fuente || '').trim(),
        amount: parsePanamaNumber(source?.amount ?? source?.monto) || 0
      })).filter(source => source.name || source.amount);
    }
    return sanitized;
  }).filter(item => item.name || item.amount);
}

function sanitizePhaseFinancialConditions(raw = {}) {
  const out = {};
  [
    'interimBank',
    'letterReference',
    'generalConditions',
    'guarantees',
    'insurance',
    'requiredPresales',
    'precedentConditions',
    'otherRequirements',
    'disbursementConditions',
    'amortizationConditions',
    'promoterObligations',
    'covenants',
    'trustee',
    'trustType',
    'technicalInspector',
    'financialInspector',
    'generalObservations'
  ].forEach(key => { out[key] = String(raw?.[key] || '').trim(); });
  ['phaseTotal', 'bankFinancedAmount', 'bankFinancedPct', 'promoterContribution', 'promoterContributionPct'].forEach(key => {
    const value = parsePanamaNumber(raw?.[key]);
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  });
  out.letterDate = raw?.letterDate || null;
  return out;
}

function sanitizePhaseFinancingLines(raw = []) {
  return (Array.isArray(raw) ? raw : []).slice(0, 50).map(item => ({
    name: String(item?.name || item?.facility || item?.facilityName || '').trim(),
    financierTenantKey: String(item?.financierTenantKey || '').trim(),
    financierName: String(item?.financierName || item?.bankName || '').trim(),
    financierType: String(item?.financierType || 'bank').trim(),
    concept: String(item?.concept || item?.concepto || '').trim(),
    approvedAmount: parsePanamaNumber(item?.approvedAmount ?? item?.amount ?? item?.montoAprobado) || 0,
    disbursedAmount: parsePanamaNumber(item?.disbursedAmount ?? item?.importeDesembolsado) || 0,
    amortizedAmount: parsePanamaNumber(item?.amortizedAmount ?? item?.importeAmortizado) || 0,
    outstandingBalance: parsePanamaNumber(item?.outstandingBalance ?? item?.saldoPendiente) || 0,
    interestRate: String(item?.interestRate || item?.rate || '').trim(),
    term: String(item?.term || item?.plazo || '').trim(),
    paymentMethod: String(item?.paymentMethod || item?.formaPago || '').trim(),
    disbursementMethod: String(item?.disbursementMethod || item?.formaDesembolso || '').trim(),
    commission: String(item?.commission || item?.comision || '').trim(),
    observations: String(item?.observations || item?.notes || item?.observaciones || '').trim()
  })).filter(item => Object.values(item).some(value => String(value ?? '').trim() !== '' && Number(value || 0) !== 0));
}

function sanitizeFinancePhases(raw = [], phasesCount = 0) {
  const count = Math.max(phasesCount, Array.isArray(raw) ? raw.length : 0);
  const source = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, idx) => {
    const item = source[idx] || {};
    const phase = {
      name: String(item.name || item.title || `Fase ${idx + 1}`).trim(),
      financierBanks: [...new Set((Array.isArray(item.financierBanks) ? item.financierBanks : [])
        .map(value => String(value || '').trim()).filter(Boolean))].slice(0, 20),
      startDate: item.startDate || null,
      endDate: item.endDate || null,
      actualStartDate: item.actualStartDate || null,
      actualEndDate: item.actualEndDate || null,
      planUses: sanitizeLineItems(item.planUses || item.uses || item.usos),
      planSources: sanitizeLineItems(item.planSources || item.sources || item.fuentes),
      uses: sanitizeLineItems(item.uses || item.realUses || []),
      sources: sanitizeLineItems(item.sources || item.realSources || []),
      financialConditions: sanitizePhaseFinancialConditions(item.financialConditions || {}),
      financingLines: sanitizePhaseFinancingLines(item.financingLines || item.financingFacilities || [])
    };
    const usesTotal = sumLineItems(phase.planUses);
    if (usesTotal > 0) phase.financialConditions.phaseTotal = roundMoney(usesTotal);
    phase.requirements = normalizePhaseRequirements(item.requirements || [], { phase });
    return phase;
  });
}

function sumLineItems(items = []) {
  return (items || []).reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
}

function sumPhaseFinancingLines(phase = {}) {
  return (phase.financingLines || []).reduce((sum, line) => sum + Number(line?.approvedAmount || 0), 0);
}

function deriveFinancialConditionsFromPhases(conditions = {}, phases = []) {
  const out = { ...(conditions || {}) };
  if (!Array.isArray(phases) || !phases.length) return out;

  const phaseTotal = phases.reduce((sum, phase) => (
    sum + Number(phase.financialConditions?.phaseTotal || sumLineItems(phase.planUses) || 0)
  ), 0);
  const bankTotal = phases.reduce((sum, phase) => {
    const phaseConditions = phase.financialConditions || {};
    const uses = Number(phaseConditions.phaseTotal || sumLineItems(phase.planUses) || 0);
    const explicitAmount = Number(phaseConditions.bankFinancedAmount || 0);
    const pctAmount = Number(phaseConditions.bankFinancedPct || 0) > 0
      ? roundMoney(uses * Number(phaseConditions.bankFinancedPct || 0) / 100)
      : 0;
    const sourceAmount = Number((phase.planSources || []).find(item => item.name === 'Banco')?.amount || 0);
    return sum + (explicitAmount || pctAmount || sourceAmount || sumPhaseFinancingLines(phase));
  }, 0);
  const promoterTotal = phases.reduce((sum, phase) => {
    const phaseConditions = phase.financialConditions || {};
    const uses = Number(phaseConditions.phaseTotal || sumLineItems(phase.planUses) || 0);
    const explicitAmount = Number(phaseConditions.promoterContribution || 0);
    const pctAmount = Number(phaseConditions.promoterContributionPct || 0) > 0
      ? roundMoney(uses * Number(phaseConditions.promoterContributionPct || 0) / 100)
      : 0;
    const sourceAmount = Number((phase.planSources || []).find(item => item.name === 'Promotor')?.amount || 0);
    return sum + (explicitAmount || pctAmount || sourceAmount);
  }, 0);

  const total = phaseTotal || Number(out.projectTotal || 0);
  if (phaseTotal > 0) out.projectTotal = roundMoney(phaseTotal);
  if (!Number(out.bankFinancedAmount || 0) && bankTotal > 0) out.bankFinancedAmount = roundMoney(bankTotal);
  if (
    total > 0 &&
    (!Number(out.promoterContribution || 0) ||
      (bankTotal > 0 && !Number(conditions.bankFinancedAmount || 0) && Number(out.promoterContribution || 0) === total))
  ) {
    out.promoterContribution = roundMoney(promoterTotal || Math.max(0, total - Number(out.bankFinancedAmount || 0)));
  }
  if (!Number(out.bankFinancedPct || 0) && total > 0 && Number(out.bankFinancedAmount || 0) > 0) {
    out.bankFinancedPct = roundPct(Number(out.bankFinancedAmount || 0) / total * 100);
  }
  if (!Number(out.promoterContributionPct || 0) && total > 0 && Number(out.promoterContribution || 0) > 0) {
    out.promoterContributionPct = roundPct(Number(out.promoterContribution || 0) / total * 100);
  }
  return out;
}

function applyAutomaticPhaseSources(phases = [], conditions = {}) {
  return (phases || []).map(phase => {
    const usesTotal = sumLineItems(phase.planUses) || Number(phase.financialConditions?.phaseTotal || 0);
    const phaseConditions = phase.financialConditions || {};
    const hasPhaseBankAmount = Object.prototype.hasOwnProperty.call(phaseConditions, 'bankFinancedAmount');
    const hasPhaseBankPct = Object.prototype.hasOwnProperty.call(phaseConditions, 'bankFinancedPct');
    const hasPhasePromoterAmount = Object.prototype.hasOwnProperty.call(phaseConditions, 'promoterContribution');
    const hasPhasePromoterPct = Object.prototype.hasOwnProperty.call(phaseConditions, 'promoterContributionPct');
    const bankPct = Number(hasPhaseBankPct ? phaseConditions.bankFinancedPct : conditions.bankFinancedPct || 0);
    const promoterPct = Number(hasPhasePromoterPct ? phaseConditions.promoterContributionPct : conditions.promoterContributionPct || 0);
    let bankAmount;
    if (hasPhaseBankAmount) bankAmount = Number(phaseConditions.bankFinancedAmount || 0);
    else if (bankPct > 0) bankAmount = usesTotal * bankPct / 100;
    else if (hasPhasePromoterAmount) bankAmount = usesTotal - Number(phaseConditions.promoterContribution || 0);
    else if (promoterPct > 0) bankAmount = usesTotal * (100 - promoterPct) / 100;
    else bankAmount = usesTotal * Number(conditions.bankFinancedPct || 0) / 100;

    bankAmount = roundMoney(Math.min(Math.max(bankAmount, 0), usesTotal));
    // Las fuentes son automaticas: Promotor absorbe el resto y el redondeo.
    // Asi el servidor nunca reconstruye unas fuentes distintas a las mostradas.
    const promoterAmount = roundMoney(Math.max(usesTotal - bankAmount, 0));
    let reconciledConditions = {
      ...phaseConditions,
      phaseTotal: roundMoney(usesTotal),
      bankFinancedAmount: bankAmount,
      bankFinancedPct: usesTotal > 0 ? roundPct(bankAmount / usesTotal * 100) : 0,
      promoterContribution: promoterAmount,
      promoterContributionPct: usesTotal > 0 ? roundPct(promoterAmount / usesTotal * 100) : 0
    };
    const nestedSources = new Map();
    (phase.planUses || []).forEach(use => (use.fundingSources || []).forEach(source => {
      const name = String(source?.name || '').trim();
      if (!name) return;
      const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const current = nestedSources.get(key) || { name, amount: 0 };
      current.amount += Number(source?.amount || 0);
      nestedSources.set(key, current);
    }));
    if (nestedSources.size) {
      const nestedBank = roundMoney(nestedSources.get('banco')?.amount || 0);
      const nestedPromoter = roundMoney(nestedSources.get('promotor')?.amount || 0);
      reconciledConditions = {
        ...reconciledConditions,
        bankFinancedAmount: nestedBank,
        bankFinancedPct: usesTotal > 0 ? roundPct(nestedBank / usesTotal * 100) : 0,
        promoterContribution: nestedPromoter,
        promoterContributionPct: usesTotal > 0 ? roundPct(nestedPromoter / usesTotal * 100) : 0
      };
    }
    return {
      ...phase,
      financialConditions: reconciledConditions,
      planSources: nestedSources.size ? Array.from(nestedSources.values()).map(source => ({
        ...source,
        amount: roundMoney(source.amount)
      })) : [
        { name: 'Banco', amount: bankAmount },
        { name: 'Promotor', amount: promoterAmount }
      ]
    };
  });
}

function assertFinancePhasesBalanced(phases = [], conditions = {}) {
  if (!Array.isArray(phases) || !phases.length) return;
  const total = Number(conditions.projectTotal || 0);
  const close = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) <= 0.05;
  const fail = (message) => {
    const err = new Error(message);
    err.status = 400;
    throw err;
  };

  const totalUses = phases.reduce((sum, phase) => sum + sumLineItems(phase.planUses), 0);
  for (const phase of phases) {
    const uses = sumLineItems(phase.planUses);
    const sources = sumLineItems(phase.planSources);
    if (!close(uses, sources)) {
      fail(`En ${phase.name || 'fase'}, el total de usos (${roundMoney(uses)}) debe coincidir con el total de fuentes (${roundMoney(sources)}).`);
    }
    const bankSource = Number((phase.planSources || []).find(item => item.name === 'Banco')?.amount || 0);
    const financingLinesTotal = (phase.financingLines || []).reduce((sum, line) => sum + Number(line?.approvedAmount || 0), 0);
    if ((phase.financingLines || []).length && !close(bankSource, financingLinesTotal)) {
      fail(`En ${phase.name || 'fase'}, la suma de lineas aprobadas debe coincidir con la fuente Banco de la fase.`);
    }
  }
  if (total > 0 && !close(totalUses, total)) {
    fail(`La suma de usos por fase (${roundMoney(totalUses)}) debe coincidir con el total del proyecto (${roundMoney(total)}).`);
  }
}

function syncFinancialConditionKpis(target, conditions = {}) {
  if (conditions.projectTotal !== undefined) target.budgetApproved = conditions.projectTotal;
  if (conditions.bankFinancedAmount !== undefined) target.loanApproved = conditions.bankFinancedAmount;
}

function countSoldUnits(units = []) {
  return (units || []).reduce((sum, unit) => {
    const status = normalizeUnitStatusKey(unit?.estado || unit?.status);
    return sum + (SOLD_UNIT_STATUS_FIELDS.includes(status) ? 1 : 0);
  }, 0);
}

function parsePermitDays(v) {
  if (v == null) return 0;
  const s = String(v).toUpperCase();
  const n = parseInt(s.match(/\d+/)?.[0] || '0', 10);
  if (!Number.isFinite(n)) return 0;
  if (/\bMES/.test(s)) return n * 30;
  return n;
}

function sanitizeInitialChecklistKeys(raw = []) {
  return new Set((Array.isArray(raw) ? raw : [])
    .map(v => String(v || '').trim())
    .filter(Boolean)
    .slice(0, 500));
}

function initialStatePhaseKey(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isInitialStatePhase(value) {
  return new Set(['PRE_ESTUDIOS', 'PREESTUDIOS', 'PERMISOS', 'FINANCIACION']).has(initialStatePhaseKey(value));
}

async function applyInitialChecklists({ req, projectId, completedKeys, requestedKeys = completedKeys }) {
  if (!requestedKeys?.size) return {};
  const col = mongoose.connection.db.collection('processTemplates');
  const tpl = await col.findOne({ active: true });
  if (!tpl?.steps?.length) return 0;

  const projectIdObj = toObjectId(projectId);
  const checklistTenantQuery = {
    $or: [
      { tenantKey: req.tenantKey },
      { tenantKey: { $exists: false } },
      { tenantKey: null },
      { tenantKey: '' }
    ]
  };
  const existing = await ProjectChecklist.find({ projectId: projectIdObj, ...checklistTenantQuery }, { templateKey: 1 }).lean();
  const existingKeys = new Set(existing.map(e => e.templateKey).filter(Boolean));
  const now = new Date();
  const docs = [];
  const allowedRequestedKeys = new Set((tpl.steps || [])
    .filter(step => isInitialStatePhase(step?.phase) && requestedKeys.has(step.key))
    .map(step => step.key));
  const allowedCompletedKeys = new Set((tpl.steps || [])
    .filter(step => isInitialStatePhase(step?.phase) && completedKeys.has(step.key))
    .map(step => step.key));

  for (const step of tpl.steps || []) {
    if (existingKeys.has(step.key)) continue;
    const isDone = allowedCompletedKeys.has(step.key);
    const roleOwner = String(step.role || 'tecnico').toLowerCase();
    docs.push({
      tenantKey: req.tenantKey,
      projectId: projectIdObj,
      templateKey: step.key,
      title: step.title,
      phase: step.phase,
      level: step.level,
      orderInLevel: step.orderInLevel || 0,
      role: step.role,
      roleOwner,
      visibleToRoles: Array.isArray(step.visibleToRoles) ? step.visibleToRoles.map(r => String(r).toLowerCase()) : [],
      prerequisitesKeys: step.prerequisites || [],
      status: isDone ? 'COMPLETADO' : 'PENDIENTE',
      validated: isDone,
      createdBy: req.user?.email || req.user?.userId || 'usuario',
      completedBy: isDone ? (req.user?.email || req.user?.userId || 'usuario') : undefined,
      validatedBy: isDone ? (req.user?.email || req.user?.userId || 'usuario') : undefined,
      completedAt: isDone ? now : undefined,
      validatedAt: isDone ? now : undefined,
      subtasks: (step.type === 'GROUP' && Array.isArray(step.subtasksTemplate))
        ? step.subtasksTemplate.map(st => ({ title: st.title, completed: isDone }))
        : []
    });
  }

  if (docs.length) await ProjectChecklist.insertMany(docs);
  if (!docs.length) {
    await ProjectChecklist.updateMany(
      { projectId: projectIdObj, ...checklistTenantQuery, templateKey: { $in: Array.from(allowedCompletedKeys) } },
      {
        $set: {
          tenantKey: req.tenantKey,
          status: 'COMPLETADO',
          validated: true,
          completedAt: now,
          validatedAt: now,
          completedBy: req.user?.email || req.user?.userId || 'usuario',
          validatedBy: req.user?.email || req.user?.userId || 'usuario',
          'subtasks.$[].completed': true
        }
      }
    );
  }
  const requested = await ProjectChecklist.find(
    { projectId: projectIdObj, ...checklistTenantQuery, templateKey: { $in: Array.from(allowedRequestedKeys) } },
    { templateKey: 1 }
  ).lean();
  return Object.fromEntries(requested.filter(item => item.templateKey).map(item => [item.templateKey, String(item._id)]));
}

async function applyInitialPermits({ tenantKey, projectId, initialPermits = {} }) {
  const templateId = String(initialPermits.templateId || '').trim();
  if (!templateId || !mongoose.Types.ObjectId.isValid(templateId)) return null;
  const tpl = await PermitTemplate.findOne({ _id: templateId, tenantKey }).lean();
  if (!tpl) return null;
  const statuses = initialPermits.statuses || {};
  const allowed = new Set(['pending','in_progress','submitted','approved','rejected','waived']);
  const now = new Date();
  const items = (tpl.items || []).map(i => {
    const status = allowed.has(String(statuses[i.code] || '').trim()) ? String(statuses[i.code]).trim() : 'pending';
    return {
      code: i.code,
      title: i.title,
      institution: i.institution || '',
      type: i.type || (String(i.title || '').split(' - ')[0] || 'General'),
      requirements: i.requirements || [],
      observations: i.observations || [],
      slaDays: parsePermitDays(i.slaDays ?? 0),
      dependencies: i.dependencies || [],
      status,
      submittedAt: status === 'submitted' ? now : undefined,
      resolvedAt: (status === 'approved' || status === 'rejected') ? now : undefined
    };
  });

  return ProjectPermit.findOneAndUpdate(
    { tenantKey, projectId },
    {
      $set: {
        tenantKey,
        projectId,
        templateId: tpl._id,
        templateVersion: tpl.version || 1,
        items
      }
    },
    { upsert: true, new: true }
  );
}

async function createInitialUnitsFromModels({ req, project, initialUnits = [] }) {
  const models = Array.isArray(project.housingModels) ? project.housingModels : [];
  const docs = [];
  let sequence = 1;
  const projectLocation = String(project.location || project.address || '').trim();

  if (Array.isArray(initialUnits) && initialUnits.length) {
    initialUnits.forEach((unit, idx) => {
      const manzana = unit.manzana || unit.modelo || 'Modelo';
      const lote = unit.lote || String(idx + 1);
      const model = models.find(item => String(item.name || '').trim() === String(unit.modelo || '').trim());
      const estado = normalizeUnitStatusKey(unit.estado);
      const estadoModo = ['disponible', 'inventario'].includes(estado) ? 'automatico' : 'manual';
      docs.push({
        tenantKey: req.tenantKey,
        projectId: project._id,
        etapa: unit.etapa || '',
        manzana,
        lote,
        modelId: model?._id,
        modelo: unit.modelo || '',
        ubicacion: unit.ubicacion || projectLocation,
        m2: unit.m2 || unit.areaTotalConstruccion || 0,
        costoUnidad: unit.costoUnidad || model?.cost || 0,
        costoUnidadManual: Boolean(unit.costoUnidadManual),
        numeroFinca: unit.numeroFinca || '',
        codigoUbicacion: unit.codigoUbicacion || '',
        calle: unit.calle || '',
        loteEsquina: unit.loteEsquina || '',
        metrosExtra: unit.metrosExtra || 0,
        precioLoteEsquina: unit.precioLoteEsquina || 0,
        precioM2Extra: unit.precioM2Extra || 0,
        areaAbierta: unit.areaAbierta || model?.openAreaM2 || 0,
        areaCerrada: unit.areaCerrada || model?.closedAreaM2 || 0,
        areaTotalConstruccion: unit.areaTotalConstruccion || Number(unit.areaAbierta || model?.openAreaM2 || 0) + Number(unit.areaCerrada || model?.closedAreaM2 || 0),
        recamaras: unit.recamaras || model?.bedrooms || 0,
        banos: unit.banos || model?.bathrooms || 0,
        valorMejoras: unit.valorMejoras || 0,
        valorTerreno: unit.valorTerreno || 0,
        estado,
        estadoModo,
        estadoAutomaticoSugerido: estadoModo === 'automatico' ? estado : 'disponible',
        estadoAutomaticoBase: estado === 'inventario' ? 'inventario' : 'disponible',
        estadoAutomaticoMotivo: estadoModo === 'automatico'
          ? 'Unidad nueva sin avance comercial'
          : 'Estado inicial definido en la creación del proyecto',
        ...(estadoModo === 'manual' ? { estadoManualAt: new Date(), estadoManualBy: req.user?._id || req.user?.id || null } : {}),
        deletedAt: null,
        code: unit.code || `${manzana}-${lote}`,
        status: estado.toUpperCase()
      });
    });
  } else {

  for (const model of models) {
    const count = Math.max(0, Math.round(Number(model.unitsCount || 0)));
    if (!count) continue;
    const modelId = model._id || new mongoose.Types.ObjectId();
    const areaTotal = Number(model.openAreaM2 || 0) + Number(model.closedAreaM2 || 0);
    const statusQueue = [];
    for (const status of UNIT_STATUS_FIELDS) {
      const statusCount = Math.max(0, Math.round(Number(model.initialStatuses?.[status] || 0)));
      for (let i = 0; i < statusCount; i++) statusQueue.push(status);
    }
    while (statusQueue.length < count) statusQueue.push('disponible');
    for (let i = 1; i <= count; i++) {
      const lote = String(sequence).padStart(3, '0');
      const estado = statusQueue[i - 1] || 'disponible';
      docs.push({
        tenantKey: req.tenantKey,
        projectId: project._id,
        manzana: String(model.name || 'Modelo').slice(0, 24),
        lote,
        modelId,
        modelo: model.name || '',
        ubicacion: projectLocation,
        m2: areaTotal,
        areaAbierta: model.openAreaM2 || 0,
        areaCerrada: model.closedAreaM2 || 0,
        recamaras: model.bedrooms || 0,
        banos: model.bathrooms || 0,
        costoUnidad: model.cost || 0,
        costoUnidadManual: false,
        estado,
        estadoModo: ['disponible', 'inventario'].includes(estado) ? 'automatico' : 'manual',
        estadoAutomaticoSugerido: ['disponible', 'inventario'].includes(estado) ? estado : 'disponible',
        estadoAutomaticoBase: estado === 'inventario' ? 'inventario' : 'disponible',
        estadoAutomaticoMotivo: ['disponible', 'inventario'].includes(estado)
          ? 'Unidad nueva sin avance comercial'
          : 'Estado inicial definido en la creación del proyecto',
        ...(!['disponible', 'inventario'].includes(estado)
          ? { estadoManualAt: new Date(), estadoManualBy: req.user?._id || req.user?.id || null }
          : {}),
        deletedAt: null,
        code: `${String(model.name || 'Modelo').slice(0, 24)}-${lote}`,
        status: estado.toUpperCase()
      });
      sequence++;
    }
  }
  }

  if (!docs.length) return [];
  const created = await Unit.insertMany(docs, { ordered: false });
  const ventas = created.map((unit, index) => ({
    tenantKey: req.tenantKey,
    projectId: project._id,
    unitId: unit._id,
    etapa: unit.etapa || '',
    manzana: unit.manzana,
    lote: unit.lote,
    ubicacion: unit.ubicacion || projectLocation,
    numeroFinca: unit.numeroFinca || '',
    codigoUbicacion: unit.codigoUbicacion || '',
    calle: unit.calle || '',
    loteEsquina: unit.loteEsquina || '',
    metrosExtra: unit.metrosExtra || 0,
    precioLoteEsquina: unit.precioLoteEsquina || 0,
    precioM2Extra: unit.precioM2Extra || 0,
    areaAbierta: unit.areaAbierta || 0,
    areaCerrada: unit.areaCerrada || 0,
    areaTotalConstruccion: unit.areaTotalConstruccion || Number(unit.areaAbierta || 0) + Number(unit.areaCerrada || 0),
    recamaras: unit.recamaras || 0,
    banos: unit.banos || 0,
    valorMejoras: unit.valorMejoras || 0,
    valorTerreno: unit.valorTerreno || 0,
    precioVenta: Number(
      initialUnits[index]?.precioVenta ??
      models.find(model => String(model.name || '') === String(unit.modelo || ''))?.price ??
      0
    )
  }));
  if (ventas.length) await Venta.insertMany(ventas, { ordered: false });
  return created;
}

function defaultPhaseDates(index = 0) {
  const start = new Date();
  start.setMonth(start.getMonth() + index);
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  end.setDate(0);
  end.setHours(23, 59, 59, 999);
  return { startDate: start, endDate: end };
}

async function syncInitialFinanceStructure({
  tenantKey,
  projectId,
  phases = [],
  financialConditions = {},
  appendOnly = false,
  syncRequirements = false
}) {
  const desired = applyAutomaticPhaseSources(Array.isArray(phases) ? phases : [], financialConditions || {});
  if (!desired.length) return null;
  let doc = await ProjectFinance.findOne({ project: projectId, tenantKey });
  if (!doc) {
    doc = await ProjectFinance.findOne({
      project: projectId,
      $or: [{ tenantKey: { $exists: false } }, { tenantKey: null }, { tenantKey: '' }]
    });
    if (doc) {
      doc.tenantKey = tenantKey;
      await doc.save();
    }
  }
  if (!doc) doc = await ProjectFinance.create({ tenantKey, project: projectId, phases: [] });

  const requirementProject = await Project.findOne({ _id: projectId, tenantKey }).lean();
  const requirementPromoterId = requirementProject?.assignedPromoters?.[0];
  const requirementPromoter = requirementPromoterId
    ? await User.findById(requirementPromoterId).select('promoterProfile').lean()
    : null;

  const existingNames = new Set((doc.phases || []).map(ph => String(ph.name || '').trim().toLowerCase()));
  desired.forEach((phase, idx) => {
    const name = String(phase.name || `Fase ${idx + 1}`).trim();
    const existing = (doc.phases || []).find(ph => String(ph.name || '').trim().toLowerCase() === name.toLowerCase());
    const dates = defaultPhaseDates(idx);
    const payload = {
      name,
      financierBanks: phase.financierBanks || [],
      startDate: phase.startDate || dates.startDate,
      endDate: phase.endDate || dates.endDate,
      actualStartDate: phase.actualStartDate || null,
      actualEndDate: phase.actualEndDate || null,
      planUses: phase.planUses || [],
      planSources: phase.planSources || [],
      financialConditions: phase.financialConditions || {},
      financingLines: phase.financingLines || [],
      requirements: normalizePhaseRequirements(phase.requirements || [], {
        project: requirementProject || {},
        promoterProfile: requirementPromoter?.promoterProfile || {},
        phase
      }),
      uses: phase.uses || [],
      sources: phase.sources || []
    };
    if (existing) {
      if (!appendOnly) {
        existing.startDate = payload.startDate;
        existing.endDate = payload.endDate;
        existing.actualStartDate = payload.actualStartDate;
        existing.actualEndDate = payload.actualEndDate;
        existing.planUses = payload.planUses;
        existing.planSources = payload.planSources;
        existing.uses = payload.uses;
        existing.sources = payload.sources;
        existing.financierBanks = payload.financierBanks;
        existing.financialConditions = payload.financialConditions;
        existing.financingLines = payload.financingLines;
        if (syncRequirements) existing.requirements = payload.requirements;
      }
    } else if (!existingNames.has(name.toLowerCase())) {
      doc.phases.push(payload);
      existingNames.add(name.toLowerCase());
    }
  });

  await doc.save();
  return doc;
}

async function createMissingUnitsForNewModels({ req, project }) {
  const models = Array.isArray(project.housingModels) ? project.housingModels : [];
  if (!models.length) return [];
  const existing = await Unit.find({ tenantKey: req.tenantKey, projectId: project._id, deletedAt: null }).select('modelo modelId estado').lean();
  const existingCounts = new Map();
  existing.forEach(unit => {
    const key = String(unit.modelId || unit.modelo || '').trim().toLowerCase();
    if (!key) return;
    const bucket = existingCounts.get(key) || { total: 0, statuses: Object.fromEntries(UNIT_STATUS_FIELDS.map(status => [status, 0])) };
    const status = normalizeUnitStatusKey(unit.estado || 'disponible');
    bucket.total += 1;
    bucket.statuses[status] = (bucket.statuses[status] || 0) + 1;
    existingCounts.set(key, bucket);
  });
  const missingModels = models.map(model => {
    const keyById = String(model._id || '').trim().toLowerCase();
    const keyByName = String(model.name || '').trim().toLowerCase();
    const byId = existingCounts.get(keyById) || { total: 0, statuses: {} };
    const byName = existingCounts.get(keyByName) || { total: 0, statuses: {} };
    const existingBucket = byId.total >= byName.total ? byId : byName;
    const existingCount = existingBucket.total || 0;
    const missing = Math.max(0, Number(model.unitsCount || 0) - existingCount);
    if (!missing) return null;
    const desiredStatuses = sanitizeInitialStatuses(model.initialStatuses || {}, Number(model.unitsCount || 0));
    const nextStatuses = Object.fromEntries(UNIT_STATUS_FIELDS.map(status => [status, 0]));
    let remaining = missing;
    for (const status of UNIT_STATUS_FIELDS) {
      if (!remaining) break;
      const desired = Math.max(0, Number(desiredStatuses[status] || 0));
      const alreadyCreated = Math.max(0, Number(existingBucket.statuses?.[status] || 0));
      const toCreate = Math.min(remaining, Math.max(0, desired - alreadyCreated));
      nextStatuses[status] = toCreate;
      remaining -= toCreate;
    }
    if (remaining > 0) nextStatuses.disponible += remaining;
    return { ...model, unitsCount: missing, initialStatuses: nextStatuses };
  }).filter(Boolean);
  if (!missingModels.length) return [];
  return createInitialUnitsFromModels({ req, project: { ...project, housingModels: missingModels } });
}

function anyAssignedFilter(userId) {
  const uid = toObjectId(userId);
  return {
    $or: [
      // Legacy arrays
      { assignedUsers:       { $in: [uid] } },
      { teamUsers:           { $in: [uid] } },
      { members:             { $in: [uid] } },
      { assignedPromoters:   { $in: [uid] } },
      { assignedCommercials: { $in: [uid] } },
      { assignedBanks:       { $in: [uid] } },
      { assignedLegal:       { $in: [uid] } },
      { assignedTecnicos:    { $in: [uid] } },
      { assignedGerencia:    { $in: [uid] } },
      { assignedSocios:      { $in: [uid] } },
      { assignedFinanciero:  { $in: [uid] } },
      { assignedContable:    { $in: [uid] } },

      // NUEVO: por si guardas en un mapa genérico
      { 'assignees.promoter':   { $in: [uid] } },
      { 'assignees.commercial': { $in: [uid] } },
      { 'assignees.bank':       { $in: [uid] } },
      { 'assignees.legal':      { $in: [uid] } },
      { 'assignees.tecnico':    { $in: [uid] } },
      { 'assignees.gerencia':   { $in: [uid] } },
      { 'assignees.socios':     { $in: [uid] } },
      { 'assignees.financiero': { $in: [uid] } },
      { 'assignees.contable':   { $in: [uid] } }
    ]
  };
}

function assignedToTenantUsersFilter(userIds = []) {
  return {
    $or: [
      { assignedUsers:       { $in: userIds } },
      { teamUsers:           { $in: userIds } },
      { members:             { $in: userIds } },
      { assignedPromoters:   { $in: userIds } },
      { assignedCommercials: { $in: userIds } },
      { assignedBanks:       { $in: userIds } },
      { assignedLegal:       { $in: userIds } },
      { assignedTecnicos:    { $in: userIds } },
      { assignedGerencia:    { $in: userIds } },
      { assignedSocios:      { $in: userIds } },
      { assignedFinanciero:  { $in: userIds } },
      { assignedContable:    { $in: userIds } },
      { 'assignees.promoter':   { $in: userIds } },
      { 'assignees.commercial': { $in: userIds } },
      { 'assignees.bank':       { $in: userIds } },
      { 'assignees.legal':      { $in: userIds } },
      { 'assignees.tecnico':    { $in: userIds } },
      { 'assignees.gerencia':   { $in: userIds } },
      { 'assignees.socios':     { $in: userIds } },
      { 'assignees.financiero': { $in: userIds } },
      { 'assignees.contable':   { $in: userIds } }
    ]
  };
}

async function buildBankPortfolioQuery(req) {
  const tenantKey = String(req.tenantKey || '').trim();
  const tenantUsers = await User.find({
    $or: [{ tenantKey }, { tenantKeys: tenantKey }]
  }).select('_id').lean();
  const tenantUserIds = tenantUsers.map(user => user._id);
  const scope = [{ tenantKey }];
  if (tenantUserIds.length) scope.push(assignedToTenantUsersFilter(tenantUserIds));

  return { publishStatus: 'approved', $or: scope };
}

async function buildAvaluatorPortfolioQuery(req) {
  const uid = req.user?._id || req.user?.userId || req.user?.id;
  const assignments = await ProjectAvaluatorAssignment.find({
    avaluadorId: uid,
    status: 'active'
  }).select('projectId').lean();
  return {
    publishStatus: 'approved',
    _id: { $in: assignments.map(item => item.projectId) }
  };
}


function buildProjectVisibilityQuery(req) {
  const base = { tenantKey: req.tenantKey };
  const role = (req.user?.role || '').toLowerCase();
  const uid  = req.user?._id || req.user?.userId;

  // Admin ve todo (aprobados y pendientes)
  if (role === 'admin') return base;

  // Bank: solo aprobados en cualquier listado genérico
  if (role === 'bank') {
    const tenantKeys = Array.isArray(req.user?.tenantKeys)
      ? Array.from(new Set(req.user.tenantKeys.map(v => String(v || '').trim()).filter(Boolean)))
      : [];
    const tenantScope = tenantKeys.length ? { tenantKey: { $in: tenantKeys } } : base;
    return {
      publishStatus: 'approved',
      $or: [
        tenantScope,
        anyAssignedFilter(uid)
      ]
    };
  }

  // Asignados (promoter, gerencia, etc.) -> solo aprobados y donde esté asignado
  const seeAssignedRoles = [
    'promoter','gerencia','socios','financiero','contable','legal','tecnico'
  ];
  if (seeAssignedRoles.includes(role)) {
    return { ...base, publishStatus: 'approved', ...anyAssignedFilter(uid) };
  }

  // Comercial (si mantienes filtro específico; si prefieres, puedes unificar con anyAssignedFilter)
  if (role === 'commercial') {
    return { ...base, publishStatus: 'approved', assignedCommercials: { $in: [toObjectId(uid)] } };
  }

  // Resto: nada
  return { ...base, _id: { $exists: false } };
}


function buildPortfolioQuery(req) {
  // Portfolio SIEMPRE muestra solo aprobados para todos los roles, incluido admin
  const q = buildProjectVisibilityQuery(req);
  return { ...q, publishStatus: 'approved' };
}


async function validateAssignees({ tenantKey, role, ids }) {
  const uniq = Array.from(new Set((ids || []).filter(Boolean)));
  if (!uniq.length) return [];
  const tenantMembership = role === 'bank' || role === 'avaluador'
    ? { $or: [{ tenantKey }, { tenantKeys: tenantKey }] }
    : { tenantKey };
  const users = await User.find({
    ...tenantMembership, role, status: 'active', _id: { $in: uniq.map(toObjectId) }
  }).select('_id avaluatorBankMemberships').lean();
  return users
    .filter(user => {
      if (role !== 'avaluador') return true;
      const memberships = Array.isArray(user.avaluatorBankMemberships)
        ? user.avaluatorBankMemberships
        : [];
      return !memberships.length || memberships.some(item =>
        String(item?.bankTenantKey || '') === String(tenantKey) &&
        String(item?.status || '').toLowerCase() === 'active'
      );
    })
    .map(user => user._id);
}

function sanitizeTeamSuggestion(input) {
  const allowed = ['promoter','commercial','bank','legal','tecnico','gerencia','socios','financiero','contable'];
  const out = {};

  for (const role of allowed) {
    const raw = Array.isArray(input?.[role])
      ? input[role]
      : String(input?.[role] || '').split(/\r?\n|,/);

    out[role] = Array.from(new Set(raw
      .map(v => String(v || '').trim())
      .filter(Boolean)
      .map(v => v.slice(0, 120))
    )).slice(0, 12);
  }

  out.notes = String(input?.notes || '').trim().slice(0, 1000);
  return out;
}

function sanitizeProjectType(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const allowed = Project.PROJECT_TYPES || [];
  if (!allowed.includes(raw)) {
    const err = new Error(`Tipo de proyecto inválido. Usa: ${allowed.join(', ')}`);
    err.status = 400;
    throw err;
  }
  return raw;
}

function sanitizeProjectOrigin(value) {
  const raw = String(value || 'new').trim().toLowerCase();
  const allowed = Project.PROJECT_ORIGINS || [];
  if (!allowed.includes(raw)) {
    const err = new Error(`Origen del proyecto inválido. Usa: ${allowed.join(', ')}`);
    err.status = 400;
    throw err;
  }
  return raw;
}

function sanitizePropertyRegime(value) {
  const raw = String(value || '').trim().toLowerCase();
  const allowed = Project.PROPERTY_REGIMES || [];
  if (!allowed.includes(raw)) {
    const err = new Error(`Régimen de propiedad inválido. Usa: ${allowed.join(', ')}`);
    err.status = 400;
    throw err;
  }
  return raw;
}

function firstDefined(...values) {
  return values.find(v => v !== undefined);
}

function promoterPublicShape(user) {
  if (!user) return null;
  return {
    _id: user._id,
    name: user.name || user.email || 'Promotor',
    email: user.email || '',
    promoterProfile: user.promoterProfile || null,
    promoterCategory: user.promoterCategory || 'No definido',
    promoterType: user.promoterProfile?.promoterType || 'No definido'
  };
}

function sanitizeProjectCurrency(value) {
  return normalizeProjectCurrency(value);
}

function parseReportPeriod(source = {}) {
  const from = String(source.dateFrom || source.from || '').trim();
  const to = String(source.dateTo || source.to || '').trim();
  if (!from && !to) return null;
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    const err = new Error('Debes indicar dateFrom y dateTo con formato YYYY-MM-DD.');
    err.status = 400;
    throw err;
  }

  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T23:59:59.999Z`);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    start.toISOString().slice(0, 10) !== from ||
    end.toISOString().slice(0, 10) !== to ||
    start > end
  ) {
    const err = new Error('El rango de fechas no es valido.');
    err.status = 400;
    throw err;
  }

  return { from, to, start, end, label: `${from} - ${to}` };
}

function getPreviousReportPeriod(period) {
  if (!period) return null;
  // Restar exactamente 1 año manteniendo el mismo mes/día
  const start = new Date(period.start);
  const end = new Date(period.end);
  start.setFullYear(start.getFullYear() - 1);
  end.setFullYear(end.getFullYear() - 1);
  const from = start.toISOString().slice(0, 10);
  const to = end.toISOString().slice(0, 10);
  return { from, to, start, end, label: `${from} - ${to}` };
}

function getReportPeriodDays(period) {
  if (!period) return 0;
  return Math.round((period.end.getTime() - period.start.getTime()) / 86400000) + 1;
}

function getMonthShift(base, compare) {
  const yearDiff = compare.getFullYear() - base.getFullYear();
  const monthDiff = compare.getMonth() - base.getMonth();
  return yearDiff * 12 + monthDiff;
}

function isAdjacentMonthComparison(reportPeriod, comparisonPeriod) {
  if (!reportPeriod || !comparisonPeriod) return false;
  const startSameDay = reportPeriod.start.getDate() === comparisonPeriod.start.getDate();
  const monthShift = Math.abs(getMonthShift(comparisonPeriod.start, reportPeriod.start));
  const dayDifference = Math.abs(getReportPeriodDays(reportPeriod) - getReportPeriodDays(comparisonPeriod));
  return startSameDay && monthShift === 1 && dayDifference <= 4;
}

function parseComparisonReportPeriod(source = {}, reportPeriod) {
  if (!reportPeriod) return null;
  const from = String(source.compareDateFrom || source.compareFrom || '').trim();
  const to = String(source.compareDateTo || source.compareTo || '').trim();
  if (!from && !to) return getPreviousReportPeriod(reportPeriod);
  const comparisonPeriod = parseReportPeriod({ dateFrom: from, dateTo: to });
  const currentDays = getReportPeriodDays(reportPeriod);
  const compareDays = getReportPeriodDays(comparisonPeriod);
  const daysDifference = Math.abs(currentDays - compareDays);
  
  if (currentDays === compareDays || daysDifference <= 1 || isAdjacentMonthComparison(reportPeriod, comparisonPeriod)) {
    return comparisonPeriod;
  }

  const err = new Error('El periodo de comparacion debe tener duracion similar al periodo analizado. Para meses consecutivos se permite una diferencia de hasta 4 dias.');
  err.status = 400;
  throw err;
}

/* =========================================================================
   LISTADOS SIN :id (deben ir ANTES que cualquier ruta con :id)
   ========================================================================= */

// GET /api/projects
router.get('/', async (req, res) => {
  try {
    const q = String(req.user?.role || '').toLowerCase() === 'avaluador'
      ? await buildAvaluatorPortfolioQuery(req)
      : buildProjectVisibilityQuery(req);
    const publish = (req.query.publishStatus || '').toLowerCase();
    if (publish && (req.user?.role === 'admin' || req.user?.role === 'bank')) q.publishStatus = publish;
    const list = await Project.find(q).sort({ createdAt: -1 }).lean();
    res.json(list.map(p => ({ ...p, tipoProyecto: p.projectType || '' })));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// GET /api/projects/portfolio (solo aprobados)
router.get('/portfolio', async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    const q = role === 'bank'
      ? await buildBankPortfolioQuery(req)
      : role === 'avaluador'
        ? await buildAvaluatorPortfolioQuery(req)
        : buildPortfolioQuery(req);

    const search = String(req.query.q || '').trim();
    const promoterId = String(req.query.promoterId || '').trim();
    const statusFilter = String(req.query.status || '').trim();

    const extra = [];
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      extra.push({
        $or: [
          { name: regex },
          { description: regex },
          { status: regex }
        ]
      });
    }

    if (promoterId && mongoose.Types.ObjectId.isValid(promoterId)) {
      extra.push({
        $or: [
          { assignedPromoters: toObjectId(promoterId) },
          { 'assignees.promoter': toObjectId(promoterId) }
        ]
      });
    }

    if (statusFilter) {
      q.status = statusFilter;
    }

    if (extra.length) {
      q.$and = (q.$and || []).concat(extra);
    }

    let sort = { updatedAt: -1 };
    const sortBy = String(req.query.sortBy || '').trim();
    if (sortBy === 'createdAt_asc') sort = { createdAt: 1 };
    else if (sortBy === 'createdAt_desc') sort = { createdAt: -1 };
    else if (sortBy === 'name_asc') sort = { name: 1 };
    else if (sortBy === 'name_desc') sort = { name: -1 };
    else if (sortBy === 'updatedAt_asc') sort = { updatedAt: 1 };

    const projects = await Project.find(q).sort(sort).lean();
    if (!projects.length) return res.json([]);

    const pids = projects.map(p => p._id);
    const projectTenantKeys = Array.from(new Set(projects.map(p => String(p.tenantKey || '').trim()).filter(Boolean)));
    const unitTenantScope = projectTenantKeys.length ? { $in: projectTenantKeys } : req.tenantKey;

    const debugEstados = await Unit.aggregate([
  { $match: { projectId: { $in: pids } } },
  {
    $group: {
      _id: {
        estado: '$estado',
        status: '$status',
        tenantKey: '$tenantKey',
        deletedAt: '$deletedAt'
      },
      count: { $sum: 1 }
    }
  }
]);

    const SOLD_ESTADOS = [
  // nuevos
  'reservado',
  'con_cpp',
  'tramite_legal_activado',
  'escriturado_traspasado',
  'vivienda_entregada',

  // legacy antiguos
  'en_escrituracion',
  'escriturado',
  'entregado'
];

    const agg = await Unit.aggregate([
      {
        $match: {
          projectId: { $in: pids },
          $and: [
            {
              $or: [
                { deletedAt: null },
                { deletedAt: { $exists: false } }
              ]
            },
            {
              $or: [
                { tenantKey: unitTenantScope },
                { tenantKey: { $exists: false } },
                { tenantKey: null }
              ]
            }
          ]
        }
      },
      {
        $addFields: {
          estadoNorm: {
            $toLower: {
              $ifNull: ['$estado', '$status']
            }
          }
        }
      },
      {
        $group: {
          _id: '$projectId',
          total: { $sum: 1 },
          sold: {
            $sum: {
              $cond: [
                { $in: ['$estadoNorm', SOLD_ESTADOS] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);

    const byProject = new Map(agg.map(a => [String(a._id), a]));
    const financeDocs = await ProjectFinance.find({ project: { $in: pids } })
      .select('project loanLines.entries.entryType loanLines.entries.workflowStatus loanLines.entries.disbursementAmount loanLines.entries.returnAlertAcknowledgedAt')
      .lean();
    const disbursementRequestsByProject = new Map(financeDocs.map(finance => {
      const requested = (finance.loanLines || []).flatMap(line => line.entries || []).filter(entry => (
        entry?.entryType === 'disbursement' && entry?.workflowStatus === 'requested'
      ));
      const returned = (finance.loanLines || []).flatMap(line => line.entries || []).filter(entry => (
        entry?.entryType === 'disbursement' && entry?.workflowStatus === 'returned' && !entry?.returnAlertAcknowledgedAt
      ));
      return [String(finance.project), {
        count: requested.length,
        amount: requested.reduce((sum, entry) => sum + Math.max(0, Number(entry?.disbursementAmount || 0)), 0),
        returnedCount: returned.length
      }];
    }));

    const out = projects.map(p => {
      const m = byProject.get(String(p._id));
      const pendingDisbursements = disbursementRequestsByProject.get(String(p._id)) || { count: 0, amount: 0 };
      return {
        _id: p._id,
        name: p.name,
        description: p.description,
        location: p.location || '',
        province: p.province || '',
        district: p.district || '',
        corregimiento: p.corregimiento || '',
        coordinates: p.coordinates || { lat: null, lng: null },
        parentParcelBoundary: p.parentParcelBoundary || null,
        coverImage: p.coverImage || null,
        projectType: p.projectType || '',
        tipoProyecto: p.projectType || '',
        projectOrigin: p.projectOrigin || 'new',
        propertyRegime: p.propertyRegime || '',
        currency: p.currency || 'PAB',
        status: p.status,
        assignedPromoters: Array.isArray(p.assignedPromoters) ? p.assignedPromoters : [],
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        unitsTotal: m?.total ?? p.unitsTotal ?? 0,
        unitsSold: m?.sold ?? 0,
        pendingDisbursementRequests: pendingDisbursements.count,
        pendingDisbursementAmount: pendingDisbursements.amount,
        returnedDisbursementRequests: pendingDisbursements.returnedCount || 0,
      };
    });

    res.json(out);
  } catch (e) {
    console.error('[portfolio]', e);
    res.status(500).json({ error: e.message });
  }
});

// La clave de navegador es pública por diseño. Debe estar restringida en
// Google Cloud a los dominios de Bank73 y a Maps JavaScript/Places.
router.get('/config/maps', (_req, res) => {
  const rawKey = String(process.env.GOOGLE_MAPS_BROWSER_API_KEY || '').trim();
  // Algunos paneles de despliegue conservan las comillas introducidas en el
  // valor. En ese caso Google recibe una clave diferente y la rechaza.
  const googleMapsBrowserApiKey = rawKey.replace(/^(['"])(.*)\1$/, '$2').trim();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    googleMapsBrowserApiKey,
    configured: Boolean(googleMapsBrowserApiKey)
  });
});

router.get('/catalogs/trusts', async (req, res) => {
  try {
    const query = buildProjectVisibilityQuery(req);
    query['legalData.trustName'] = { $exists: true, $ne: '' };
    const names = await Project.distinct('legalData.trustName', query);
    res.json({
      trusts: names.map(value => String(value || '').trim()).filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'es'))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/projects/assignees?role=bank|promoter|commercial|legal|tecnico|gerencia|socios|financiero|contable|avaluador
router.get('/assignees', requireRole('admin','bank'), async (req, res) => {
  try {
    const role = (req.query.role || '').toLowerCase();
    const allowed = ['bank','promoter','commercial','legal','tecnico','gerencia','socios','financiero','contable','avaluador'];
    if (!allowed.includes(role)) {
      return res.status(400).json({ error: `role inválido. Usa ${allowed.join('|')}` });
    }
    const tenantMembership = role === 'bank' || role === 'avaluador'
      ? { $or: [{ tenantKey: req.tenantKey }, { tenantKeys: req.tenantKey }] }
      : { tenantKey: req.tenantKey };
    let users = await User.find(
      { ...tenantMembership, role, status: 'active' },
      { password: 0 }
    ).sort({ name: 1 }).lean();
    if (role === 'avaluador') {
      users = users.filter(user => {
        const memberships = Array.isArray(user.avaluatorBankMemberships)
          ? user.avaluatorBankMemberships
          : [];
        return !memberships.length || memberships.some(item =>
          String(item?.bankTenantKey || '') === String(req.tenantKey) &&
          String(item?.status || '').toLowerCase() === 'active'
        );
      });
    }
    res.json({ users });
  } catch (e) {
    console.error('[ASSIGNEES ERROR]', e);
    res.status(500).json({ error: String(e?.message || e) });
  }
});

/* =========================================================================
   CREAR PROYECTO
   ========================================================================= */

// Plantilla general disponible antes de que exista el proyecto. Es la misma
// que usa Comercial cuando el proyecto no tiene una plantilla específica.
router.get('/commercial-template/info', requireRole('admin','bank','promoter'), async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ tenantKey: req.tenantKey }).select('commercialTemplate').lean();
    const template = tenant?.commercialTemplate?.path ? tenant.commercialTemplate : null;
    return res.json({ commercialTemplate: template, scope: template ? 'all' : null });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'No se pudo consultar la plantilla.' });
  }
});

router.get('/commercial-template/download', requireRole('admin','bank','promoter'), async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ tenantKey: req.tenantKey }).select('commercialTemplate').lean();
    const template = tenant?.commercialTemplate || {};
    if (!template.path) return res.status(404).json({ error: 'Todavía no hay una plantilla general disponible.' });

    const templatesRoot = path.resolve(__dirname, '..', 'uploads', 'commercial-templates');
    const absolutePath = path.resolve(__dirname, '..', template.path);
    const relativeToRoot = path.relative(templatesRoot, absolutePath);
    if (!relativeToRoot || relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
      return res.status(400).json({ error: 'Ruta de plantilla no válida.' });
    }
    if (!fs.existsSync(absolutePath)) return res.status(404).json({ error: 'El archivo de plantilla ya no está disponible.' });
    return res.download(absolutePath, template.originalname || 'plantilla-dato-unico.xlsx');
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'No se pudo descargar la plantilla.' });
  }
});

// POST /api/projects
router.post('/', requireRole('admin','bank','promoter'), async (req, res) => {
  try {
    const tenantKey = req.tenantKey;
    const creatorRole = String(req.user?.role || '').toLowerCase();
    const body = { ...req.body, tenantKey };
    const initialChecklistKeys = sanitizeInitialChecklistKeys(body.initialChecklistCompletedKeys || body.initialChecklistsCompleted || []);
    const initialChecklistDocumentKeys = sanitizeInitialChecklistKeys(body.initialChecklistDocumentKeys || []);
    const initialChecklistRequestedKeys = new Set([...initialChecklistKeys, ...initialChecklistDocumentKeys]);
    const initialPermits = body.initialPermits || {};
    const fundingRequestedAmount = Math.max(0, Number(body.fundingRequestedAmount) || 0);
    const fundingSecuredAmount = Math.max(0, Number(body.fundingSecuredAmount) || 0);
    const fundingDeadline = body.fundingDeadline ? new Date(`${String(body.fundingDeadline).slice(0, 10)}T23:59:59.999Z`) : null;
    delete body.initialChecklistCompletedKeys;
    delete body.initialChecklistsCompleted;
    delete body.initialChecklistDocumentKeys;
    delete body.initialPermits;
    delete body.fundingRequestedAmount;
    delete body.fundingSecuredAmount;
    delete body.fundingDeadline;

    body.publishStatus = 'pending';
    body.seeksFinancing = !!body.seeksFinancing;
    if (body.seeksFinancing && !fundingRequestedAmount) {
      return res.status(400).json({ error: 'El monto exacto solicitado es obligatorio y debe ser mayor que cero' });
    }
    if (body.seeksFinancing && fundingSecuredAmount > fundingRequestedAmount) {
      return res.status(400).json({ error: 'Los fondos asegurados no pueden superar el monto solicitado' });
    }
    if (body.seeksFinancing && (!fundingDeadline || !Number.isFinite(fundingDeadline.getTime()))) {
      return res.status(400).json({ error: 'La fecha límite para completar la financiación es obligatoria' });
    }
    body.coverImage = sanitizeCoverImage(body.coverImage || {});
    body.logoImage = sanitizeCoverImage(body.logoImage || {});
    body.createdBy = toObjectId(req.user.userId);
    body.teamSuggestion = sanitizeTeamSuggestion(body.teamSuggestion || {});
    body.description = String(firstDefined(body.description, body.descripcion, body.desc) || '').trim();
    body.projectType = sanitizeProjectType(firstDefined(body.projectType, body.tipoProyecto));
    body.projectOrigin = sanitizeProjectOrigin(body.projectOrigin);
    body.propertyRegime = sanitizePropertyRegime(body.propertyRegime);
    body.currency = sanitizeProjectCurrency(body.currency);
    Object.assign(body, sanitizeProjectLocation(body));
    body.parentParcelBoundary = sanitizeParentParcelBoundary(body.parentParcelBoundary);
    body.legalData = sanitizeLegalData({
      legalCompanyName: firstDefined(body.legalCompanyName, body.sociedad, body.companyName),
      ...(body.legalData || {})
    });
    body.technicalData = sanitizeTechnicalData(body.technicalData || {});
    assertInsurancePolicies(body.technicalData.insurancePolicies);
    body.housingModels = sanitizeHousingModels(body.housingModels || []);
    const initialUnits = sanitizeInitialUnits(body.initialUnits || []);
    delete body.initialUnits;
    validateHousingModelStatuses(body.housingModels);
    if (!body.technicalData.totalUnits && body.housingModels.length) {
      body.technicalData.totalUnits = body.housingModels.reduce((sum, item) => sum + Number(item.unitsCount || 0), 0);
    }
    if (body.technicalData.totalUnits > 0 && body.housingModels.some(model => model.unitsCount > 0) && !initialUnits.length) {
      const modelUnitsTotal = body.housingModels.reduce((sum, item) => sum + Number(item.unitsCount || 0), 0);
      if (Math.abs(modelUnitsTotal - body.technicalData.totalUnits) > 0.001) {
        return res.status(400).json({ error: 'La suma de unidades de los modelos debe coincidir con la cantidad total de unidades' });
      }
    }
    if (body.technicalData.totalUnits) body.unitsTotal = body.technicalData.totalUnits;
    body.financialConditions = sanitizeFinancialConditions(body.financialConditions || {});
    body.financePhases = sanitizeFinancePhases(body.financePhases || body.phases || [], body.technicalData.phasesCount || 0);
    body.financialConditions = deriveFinancialConditionsFromPhases(body.financialConditions, body.financePhases);
    if (body.seeksFinancing && fundingRequestedAmount > Number(body.financialConditions.projectTotal || 0)) {
      return res.status(400).json({ error: 'El monto solicitado no puede superar el coste total' });
    }
    body.financePhases = applyAutomaticPhaseSources(body.financePhases, body.financialConditions);
    body.financialConditions = deriveFinancialConditionsFromPhases(body.financialConditions, body.financePhases);
    assertFinancePhasesBalanced(body.financePhases, body.financialConditions);
    syncFinancialConditionKpis(body, body.financialConditions);
    delete body.tipoProyecto;

    // Crear proyecto ya no requiere exponer/asignar usuarios en el alta.
    // Si llegan asignaciones legacy, se validan contra el tenant, pero son opcionales.
    const isPromoterCreator = creatorRole === 'promoter';
    const isBankCreator = creatorRole === 'bank';
    const promotersRaw   = Array.isArray(body.assignedPromoters)   ? body.assignedPromoters   : [];
    const banksRaw       = Array.isArray(body.assignedBanks)       ? body.assignedBanks       : [];
    const commercialsRaw = Array.isArray(body.assignedCommercials) ? body.assignedCommercials : [];

    const validPromoters   = await validateAssignees({ tenantKey, role:'promoter',   ids: promotersRaw });
    const validBanks       = await validateAssignees({ tenantKey, role:'bank',       ids: banksRaw });
    const validCommercials = await validateAssignees({ tenantKey, role:'commercial', ids: commercialsRaw });

    body.assignedPromoters   = isPromoterCreator
      ? Array.from(new Set([...validPromoters.map(String), String(req.user.userId)])).map(toObjectId)
      : validPromoters;
    body.assignedBanks       = isBankCreator
      ? Array.from(new Set([...validBanks.map(String), String(req.user.userId)])).map(toObjectId)
      : validBanks;
    body.assignedCommercials = validCommercials;

    const selectedPromoterId = body.assignedPromoters?.[0];
    if (selectedPromoterId) {
      const selectedPromoter = await User.findOne({ _id: selectedPromoterId, tenantKey }).select('name email promoterProfile').lean();
      const profile = selectedPromoter?.promoterProfile || {};
      const selectedCompany = findPromoterCompany(profile, {
        companyId: body.legalData?.promoterCompanyId,
        name: body.legalData?.promoterLegalName
      });
      if (!selectedCompany) {
        return res.status(400).json({ error: 'La sociedad promotora debe ser una de las sociedades registradas en el perfil del promotor' });
      }
      if (!String(selectedCompany.ruc || '').trim()) {
        return res.status(400).json({ error: 'La sociedad seleccionada no tiene RUC. Complétalo primero en el perfil del promotor.' });
      }
      assertCompleteShareholders(selectedCompany.shareholders || [], { required: true });
      assertCompleteCompanyGovernance(selectedCompany);
      body.legalData = registeredCompanyLegalData(body.legalData, selectedPromoter, selectedCompany);
    } else {
      body.legalData.promoterEntryMode = 'manual';
      body.legalData.promoterCompanyId = '';
      if (!body.legalData.promoterName || !body.legalData.promoterLegalName || !body.legalData.promoterRuc) {
        return res.status(400).json({ error: 'En el modo manual debes indicar promotor, sociedad promotora y RUC.' });
      }
      assertCompleteShareholders(body.legalData.shareholders, { required: true });
      assertCompleteCompanyGovernance(body.legalData, { requireRepresentative: false });
    }

    // Si envías más asignaciones en el body y existen esos campos en Project, las dejamos pasar:
    const moreRoles = ['legal','tecnico','gerencia','socios','financiero','contable'];
    for (const r of moreRoles) {
      const key = ({
        legal: 'assignedLegal',
        tecnico: 'assignedTecnicos',
        gerencia: 'assignedGerencia',
        socios: 'assignedSocios',
        financiero: 'assignedFinanciero',
        contable: 'assignedContable'
      })[r];

      if (key && Array.isArray(body[key])) {
        const validated = await validateAssignees({ tenantKey, role: r, ids: body[key] });
        body[key] = validated; // si el campo no existe en el schema, Mongoose lo ignorará silenciosamente si tienes strict
      }
    }

    const p = await Project.create(body);
    const initialChecklistIds = await applyInitialChecklists({ req, projectId: p._id, completedKeys: initialChecklistKeys, requestedKeys: initialChecklistRequestedKeys });
    await applyInitialPermits({ tenantKey, projectId: p._id, initialPermits });
    const primaryPromoter = p.assignedPromoters?.[0]
      ? await User.findById(p.assignedPromoters[0]).select('promoterProfile promoterCategory').lean()
      : null;
    const canManageRequirementDefinitions = ['admin', 'bank'].includes(creatorRole);
    const financePhasesWithRequirements = body.financePhases.map(phase => ({
      ...phase,
      requirements: normalizePhaseRequirements((phase.requirements || [])
        .filter(item => canManageRequirementDefinitions || (item?.isCustom !== true && Number(item?.number) <= REQUIREMENT_TITLES.length))
        .map(item => canManageRequirementDefinitions ? item : {
          number: item.number,
          information: item.information,
          manualInformation: item.manualInformation,
          structuredData: item.structuredData,
          sourceKey: item.sourceKey,
          sourceLabel: item.sourceLabel,
          status: item.status,
          observations: item.observations
        }), {
        project: p.toObject(),
        promoterProfile: primaryPromoter?.promoterProfile || {},
        phase
      })
    }));
    const initialFinance = await syncInitialFinanceStructure({
      tenantKey,
      projectId: p._id,
      phases: financePhasesWithRequirements,
      financialConditions: body.financialConditions,
      syncRequirements: true
    });
    const createdUnits = await createInitialUnitsFromModels({ req, project: p, initialUnits });
    if (createdUnits.length) {
      const unitsSold = countSoldUnits(createdUnits);
      await Project.updateOne(
        { _id: p._id, tenantKey },
        { $set: { unitsTotal: createdUnits.length, unitsSold } }
      );
      p.unitsTotal = createdUnits.length;
      p.unitsSold = unitsSold;
    }
    if (p.seeksFinancing) {
      const permits = await ProjectPermit.find({ projectId: p._id, tenantKey }).lean();
      const scoring = calculateFundingScore({ project: p.toObject(), promoter: primaryPromoter || {}, permits, units: createdUnits, sales: [], requestedAmount: fundingRequestedAmount });
      await ProjectFunding.create({ tenantKey, project: p._id, requestedAmount: fundingRequestedAmount, securedRequestAmount: fundingSecuredAmount, fundingDeadline, automaticScore: scoring.automaticScore, scoreVersion: scoring.scoreVersion, scoreBreakdown: scoring.scoreBreakdown });
    }
    await audit(req, 'project.created', {
      targetType: 'project',
      targetId: p._id,
      projectId: p._id,
      status: 'info',
      message: 'Proyecto creado',
      metadata: { name: p.name, publishStatus: p.publishStatus, createdUnits: createdUnits.length, phases: body.financePhases.length }
    });
    const initialRequirementIds = {};
    const initialFinancePhaseIds = {};
    (initialFinance?.phases || []).forEach((phase, phaseIndex) => {
      initialFinancePhaseIds[String(phaseIndex)] = String(phase._id);
      (phase.requirements || []).filter(requirement => requirement?.isArchived !== true).forEach(requirement => {
        initialRequirementIds[`${phaseIndex}:${requirement.number}`] = String(requirement._id);
      });
    });
    res.status(201).json({ ...p.toObject(), initialChecklistIds, initialRequirementIds, initialFinancePhaseIds });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

/* =========================================================================
   RUTAS CON :id (deben ir DESPUÉS)
   ========================================================================= */

router.get('/:id', requireProjectAccess(), async (req, res) => {
  try {
    const { id } = req.params;
    const tenantKey = req.tenantKey;

    const p = await Project.findOne({ _id: id, tenantKey }).lean();
    if (!p) return res.status(404).json({ error: 'Proyecto no encontrado' });
    await hydrateRegisteredProjectLegalData(p, tenantKey);
    p.tipoProyecto = p.projectType || '';

    // Solo el admin puede abrir proyectos pendientes.
    const role = String(req.user?.role || '').toLowerCase();
    if (role !== 'admin' && p.publishStatus !== 'approved') {
      return res.status(403).json({ error: 'Proyecto pendiente de aprobación del administrador.' });
    }

    // Los avaluadores no se guardan dentro de Project. Para precargar el
    // selector del dashboard se añaden al DTO exclusivamente para el admin.
    if (role === 'admin') {
      const assignments = await ProjectAvaluatorAssignment.find({
        bankTenantKey: tenantKey,
        projectId: p._id,
        projectTenantKey: p.tenantKey,
        status: 'active'
      }).select('avaluadorId').lean();
      p.assignees = {
        ...(p.assignees || {}),
        avaluador: assignments.map(item => item.avaluadorId)
      };
    }

    res.json(p);
  } catch (e) {
    console.error('[GET /projects/:id] error:', e);
    res.status(500).json({ error: 'Error obteniendo el proyecto' });
  }
});

router.get('/:id/technical-common-areas', requireProjectAccess(), async (req, res) => {
  try {
    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const project = await Project.findOne({ _id: req.params.id, tenantKey: projectTenantKey })
      .select('technicalCommonAreas')
      .lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });
    const commonAreas = normalizeTechnicalCommonAreas(project.technicalCommonAreas?.areas);
    return res.json({
      commonAreas,
      overallProgressPercent: overallCommonAreaProgress(commonAreas),
      updatedAt: project.technicalCommonAreas?.updatedAt || null,
      updatedByLabel: String(project.technicalCommonAreas?.updatedByLabel || '')
    });
  } catch (error) {
    return res.status(500).json({ error: 'No se pudo cargar el avance de zonas comunes.' });
  }
});

router.put('/:id/technical-common-areas', requireProjectAccess(), async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (![...PROJECT_EDITOR_ROLES, 'tecnico'].includes(role)) {
      return res.status(403).json({ error: 'No tienes permiso para actualizar las zonas comunes.' });
    }
    if (!Array.isArray(req.body?.commonAreas)) {
      return res.status(400).json({ error: 'commonAreas debe ser una lista.' });
    }
    const commonAreas = normalizeTechnicalCommonAreas(req.body.commonAreas);
    const updatedAt = new Date();
    const updatedBy = req.user?.userId || req.user?._id || null;
    const updatedByLabel = String(req.user?.name || req.user?.email || '').trim().slice(0, 200);
    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const project = await Project.findOneAndUpdate(
      { _id: req.params.id, tenantKey: projectTenantKey },
      { $set: { technicalCommonAreas: { areas: commonAreas, updatedAt, updatedBy, updatedByLabel } } },
      { new: true, runValidators: true }
    ).select('technicalCommonAreas').lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });
    await audit(req, 'project.technical_common_areas.updated', {
      targetType: 'project', targetId: req.params.id, projectId: req.params.id,
      status: 'info', message: 'Avance de zonas comunes actualizado',
      metadata: { overallProgressPercent: overallCommonAreaProgress(commonAreas) }
    });
    return res.json({
      commonAreas,
      overallProgressPercent: overallCommonAreaProgress(commonAreas),
      updatedAt,
      updatedByLabel
    });
  } catch (error) {
    return res.status(error?.name === 'ValidationError' ? 400 : 500).json({ error: error.message || 'No se pudo guardar el avance de zonas comunes.' });
  }
});

router.get('/:id/technical-unit-progress/:unitId', requireProjectAccess(), async (req, res) => {
  try {
    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const [project, unit, stored, venta] = await Promise.all([
      Project.findOne({ _id: req.params.id, tenantKey: projectTenantKey }).select('projectType').lean(),
      Unit.findOne({ _id: req.params.unitId, projectId: req.params.id, tenantKey: projectTenantKey, deletedAt: null }).select('_id').lean(),
      UnitTechnicalProgress.findOne({ tenantKey: projectTenantKey, projectId: req.params.id, unitId: req.params.unitId }).lean(),
      Venta.findOne({ tenantKey: projectTenantKey, projectId: req.params.id, unitId: req.params.unitId, deletedAt: null }).select('avanceConstruccionPct estatusConstruccion').lean()
    ]);
    if (!project || !unit) return res.status(404).json({ error: 'Unidad no encontrada' });
    const legacyProgress = Number(venta?.avanceConstruccionPct || 0);
    const initialProgress = legacyProgress || constructionStatusTarget(venta?.estatusConstruccion);
    const progress = normalizeUnitTechnicalProgress({
      projectType: project.projectType,
      stored,
      initialProgress
    });
    return res.json({
      ...progress,
      constructionStatus: constructionStatusFromProgress(progress.progressPercent),
      configured: !!stored,
      updatedAt: stored?.updatedAt || null,
      updatedByLabel: String(stored?.updatedByLabel || '')
    });
  } catch (error) {
    return res.status(500).json({ error: 'No se pudo cargar el avance técnico de la unidad.' });
  }
});

router.put('/:id/technical-unit-progress/batch', requireProjectAccess(), async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (![...PROJECT_EDITOR_ROLES, 'tecnico'].includes(role)) {
      return res.status(403).json({ error: 'No tienes permiso para actualizar el avance de las unidades.' });
    }
    const unitIds = [...new Set((Array.isArray(req.body?.unitIds) ? req.body.unitIds : []).map(String))]
      .filter(value => mongoose.isValidObjectId(value));
    if (!unitIds.length || unitIds.length > 500) return res.status(400).json({ error: 'Selecciona entre 1 y 500 unidades.' });
    const hasProgress = req.body?.progressPercent !== undefined && req.body?.progressPercent !== '';
    const hasStatus = String(req.body?.constructionStatus || '').trim() !== '';
    if (hasProgress === hasStatus) return res.status(400).json({ error: 'Indica el avance o la fase de obra, pero no ambos.' });
    const targetProgress = hasProgress
      ? Math.min(100, Math.max(0, Number(req.body.progressPercent)))
      : constructionStatusTarget(req.body.constructionStatus);
    if (!Number.isFinite(targetProgress)) return res.status(400).json({ error: 'El avance debe estar entre 0 y 100.' });

    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const [project, units, storedRows] = await Promise.all([
      Project.findOne({ _id: req.params.id, tenantKey: projectTenantKey }).select('projectType').lean(),
      Unit.find({ _id: { $in: unitIds }, projectId: req.params.id, tenantKey: projectTenantKey, deletedAt: null }).select('_id').lean(),
      UnitTechnicalProgress.find({ tenantKey: projectTenantKey, projectId: req.params.id, unitId: { $in: unitIds } }).lean()
    ]);
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });
    if (units.length !== unitIds.length) return res.status(400).json({ error: 'Alguna unidad no pertenece al proyecto.' });
    const storedByUnit = new Map(storedRows.map(item => [String(item.unitId), item]));
    const updatedBy = req.user?.userId || req.user?._id || null;
    const updatedByLabel = String(req.user?.name || req.user?.email || '').trim().slice(0, 200);
    const progressWrites = [];
    const ventaWrites = [];
    const constructionStatus = constructionStatusFromProgress(targetProgress);
    for (const unit of units) {
      const stored = storedByUnit.get(String(unit._id));
      const submitted = Array.isArray(stored?.activities)
        ? stored.activities.map(activity => ({ ...activity, progressPercent: targetProgress }))
        : null;
      const normalized = normalizeUnitTechnicalProgress({
        projectType: project.projectType,
        stored,
        submitted,
        initialProgress: targetProgress
      });
      progressWrites.push({
        updateOne: {
          filter: { tenantKey: projectTenantKey, projectId: req.params.id, unitId: unit._id },
          update: { $set: { ...normalized, updatedBy, updatedByLabel } },
          upsert: true
        }
      });
      ventaWrites.push({
        updateOne: {
          filter: { tenantKey: projectTenantKey, projectId: req.params.id, unitId: unit._id, deletedAt: null },
          update: { $set: {
            avanceConstruccionPct: normalized.progressPercent,
            estatusConstruccion: constructionStatus,
            enConstruccion: normalized.progressPercent > 0 && normalized.progressPercent < 100
          } },
          upsert: true
        }
      });
    }
    await Promise.all([
      UnitTechnicalProgress.bulkWrite(progressWrites),
      Venta.bulkWrite(ventaWrites)
    ]);
    await audit(req, 'project.technical_unit_progress.batch_updated', {
      targetType: 'project', targetId: req.params.id, projectId: req.params.id,
      status: 'info', message: 'Avance técnico actualizado por lote',
      metadata: { units: units.length, progressPercent: targetProgress, constructionStatus }
    });
    return res.json({ ok: true, units: units.length, progressPercent: targetProgress, constructionStatus });
  } catch (error) {
    return res.status(error?.name === 'ValidationError' ? 400 : 500).json({ error: error.message || 'No se pudo guardar el avance técnico por lote.' });
  }
});

router.put('/:id/technical-unit-progress/:unitId', requireProjectAccess(), async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (![...PROJECT_EDITOR_ROLES, 'tecnico'].includes(role)) {
      return res.status(403).json({ error: 'No tienes permiso para actualizar el avance de la unidad.' });
    }
    if (!Array.isArray(req.body?.activities)) return res.status(400).json({ error: 'activities debe ser una lista.' });
    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const [project, unit, current] = await Promise.all([
      Project.findOne({ _id: req.params.id, tenantKey: projectTenantKey }).select('projectType').lean(),
      Unit.findOne({ _id: req.params.unitId, projectId: req.params.id, tenantKey: projectTenantKey, deletedAt: null }).select('_id').lean(),
      UnitTechnicalProgress.findOne({ tenantKey: projectTenantKey, projectId: req.params.id, unitId: req.params.unitId }).lean()
    ]);
    if (!project || !unit) return res.status(404).json({ error: 'Unidad no encontrada' });
    const normalized = normalizeUnitTechnicalProgress({
      projectType: project.projectType,
      stored: { ...(current || {}), observations: req.body?.observations },
      submitted: req.body.activities,
      initialProgress: Number(current?.progressPercent || 0)
    });
    const updatedBy = req.user?.userId || req.user?._id || null;
    const updatedByLabel = String(req.user?.name || req.user?.email || '').trim().slice(0, 200);
    const saved = await UnitTechnicalProgress.findOneAndUpdate(
      { tenantKey: projectTenantKey, projectId: req.params.id, unitId: req.params.unitId },
      { $set: { ...normalized, updatedBy, updatedByLabel } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    const constructionStatus = constructionStatusFromProgress(normalized.progressPercent);
    await Venta.findOneAndUpdate(
      { tenantKey: projectTenantKey, projectId: req.params.id, unitId: req.params.unitId, deletedAt: null },
      { $set: {
        avanceConstruccionPct: normalized.progressPercent,
        estatusConstruccion: constructionStatus,
        enConstruccion: normalized.progressPercent > 0 && normalized.progressPercent < 100
      } },
      { upsert: true, setDefaultsOnInsert: true, runValidators: true }
    );
    await audit(req, 'project.technical_unit_progress.updated', {
      targetType: 'unit', targetId: req.params.unitId, projectId: req.params.id,
      status: 'info', message: 'Avance técnico de unidad actualizado',
      metadata: { progressPercent: normalized.progressPercent, templateKind: normalized.templateKind }
    });
    return res.json({
      templateKind: saved.templateKind,
      activities: saved.activities,
      progressPercent: saved.progressPercent,
      constructionStatus,
      observations: saved.observations,
      configured: true,
      updatedAt: saved.updatedAt,
      updatedByLabel: saved.updatedByLabel
    });
  } catch (error) {
    return res.status(error?.name === 'ValidationError' ? 400 : 500).json({ error: error.message || 'No se pudo guardar el avance técnico de la unidad.' });
  }
});

router.get('/:id/commercial-template/info', requireProjectAccess(), async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, tenantKey: req.tenantKey })
      .select('commercialTemplate')
      .lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    if (project.commercialTemplate?.path) {
      return res.json({ commercialTemplate: project.commercialTemplate, scope: 'project' });
    }

    const tenant = await Tenant.findOne({ tenantKey: req.tenantKey }).select('commercialTemplate').lean();
    return res.json({
      commercialTemplate: tenant?.commercialTemplate?.path ? tenant.commercialTemplate : null,
      scope: tenant?.commercialTemplate?.path ? 'all' : null
    });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'No se pudo consultar la plantilla.' });
  }
});

// Descarga autenticada de la plantilla publicada por el administrador.
router.get('/:id/commercial-template/download', requireProjectAccess(), async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, tenantKey: req.tenantKey })
      .select('commercialTemplate')
      .lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    let template = project.commercialTemplate || {};
    if (!template.path) {
      const tenant = await Tenant.findOne({ tenantKey: req.tenantKey }).select('commercialTemplate').lean();
      template = tenant?.commercialTemplate || {};
    }
    if (!template.path) return res.status(404).json({ error: 'Este proyecto todavia no tiene una plantilla disponible.' });

    const templatesRoot = path.resolve(__dirname, '..', 'uploads', 'commercial-templates');
    const absolutePath = path.resolve(__dirname, '..', template.path);
    const relativeToRoot = path.relative(templatesRoot, absolutePath);
    if (!relativeToRoot || relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
      return res.status(400).json({ error: 'Ruta de plantilla no valida.' });
    }
    if (!fs.existsSync(absolutePath)) return res.status(404).json({ error: 'El archivo de plantilla ya no esta disponible.' });

    return res.download(absolutePath, template.originalname || 'plantilla-dato-unico.xlsx');
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'No se pudo descargar la plantilla.' });
  }
});

// Datos consolidados y no sensibles para el visor 3D integrado. Esta ruta no
// expone nombres de clientes, documentos ni datos bancarios: une únicamente
// inventario, métricas técnicas y cifras de la propia unidad.
router.get('/:id/viewer-3d', requireProjectAccess({ commercialOnlySales: false }), async (req, res) => {
  try {
    const { id } = req.params;
    const tenantKey = req.tenantKey;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: 'Proyecto inválido' });

    const project = await Project.findOne({ _id: id, tenantKey })
      .select('name currency viewer3D updatedAt')
      .lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });
    if (!project.viewer3D?.enabled) return res.json({ enabled: false });

    const [units, ventas] = await Promise.all([
      Unit.find({ projectId: project._id, tenantKey, deletedAt: null })
        .select('manzana lote modelo m2 areaAbierta areaCerrada areaTotalConstruccion recamaras banos costoUnidad estado viewer3D')
        .sort({ manzana: 1, lote: 1 })
        .lean(),
      Venta.find({ projectId: project._id, tenantKey, deletedAt: null })
        .select('unitId precioVenta montoFinanciamientoCPP valor customerPaymentAccounts estatusConstruccion faseConstruccion enConstruccion fechaEntregaVivienda estadoVenta areaAbierta areaCerrada areaTotalConstruccion recamaras banos')
        .lean()
    ]);

    const ventaByUnit = new Map(ventas.map(venta => [String(venta.unitId), venta]));
    const rows = units.map(unit => buildViewer3DUnitRecord({
      unit,
      venta: ventaByUnit.get(String(unit._id)) || {},
      project
    }));
    const linkedTowerIds = new Set(rows.map(row => String(row.tower || '').toUpperCase()).filter(Boolean));

    const countBy = (path, value) => rows.filter(row => path(row) === value).length;
    res.json({
      enabled: true,
      project: {
        id: String(project._id),
        name: project.name,
        currency: project.currency || 'PAB',
        modelKey: project.viewer3D.modelKey,
        primaryTower: project.viewer3D.primaryTower,
        inventorySource: project.viewer3D.inventorySource,
        financialDataKind: project.viewer3D.financialDataKind,
        dataVersion: project.viewer3D.dataVersion,
        note: project.viewer3D.note,
        towers: (project.viewer3D.towers || []).map(tower => ({
          towerId: tower.towerId,
          name: tower.name,
          constructionStatus: tower.constructionStatus || 'unknown',
          visible: tower.visible !== false,
          appearance: tower.appearance || 'solid',
          editable: !linkedTowerIds.has(String(tower.towerId || '').toUpperCase())
        })),
        updatedAt: project.updatedAt
      },
      summary: {
        units: rows.length,
        available: countBy(row => row.commercial.status, 'available'),
        sold: rows.filter(row => ['sold', 'cpp', 'transferred', 'delivered'].includes(row.commercial.status)).length,
        completed: countBy(row => row.progress.status, 'completed'),
        budgetCost: rows.reduce((sum, row) => sum + Number(row.finance.budgetCost || 0), 0),
        actualCost: null,
        salesValue: rows.reduce((sum, row) => sum + Number(row.finance.salePrice || 0), 0)
      },
      units: rows
    });
  } catch (error) {
    console.error('[GET /projects/:id/viewer-3d] error:', error);
    res.status(500).json({ error: 'No se pudo cargar el visor 3D' });
  }
});

router.patch('/:id/viewer-3d/towers/:towerId', requireProjectAccess({ commercialOnlySales: false }), async (req, res) => {
  try {
    const allowedRoles = new Set([...PROJECT_EDITOR_ROLES, 'tecnico']);
    const role = String(req.user?.role || '').toLowerCase();
    if (!allowedRoles.has(role)) return res.status(403).json({ error: 'No puedes editar el modelo 3D' });

    const { id, towerId: rawTowerId } = req.params;
    const towerId = String(rawTowerId || '').trim().toUpperCase();
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: 'Proyecto inválido' });
    const project = await Project.findOne({ _id: id, tenantKey: req.tenantKey });
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });
    if (!project.viewer3D?.enabled) {
      return res.status(400).json({ error: 'El proyecto no tiene un modelo 3D editable' });
    }
    const statuses = new Set(['unknown', 'projected', 'pending', 'inProgress', 'finishing', 'completed']);
    const appearances = new Set(['solid', 'translucent']);
    const body = req.body || {};
    const next = {
      towerId,
      name: String(body.name || `Torre ${towerId}`).trim().slice(0, 80),
      constructionStatus: statuses.has(body.constructionStatus) ? body.constructionStatus : 'unknown',
      visible: body.visible !== false,
      appearance: appearances.has(body.appearance) ? body.appearance : 'solid'
    };
    const towers = Array.isArray(project.viewer3D.towers)
      ? project.viewer3D.towers.map(item => item.toObject ? item.toObject() : { ...item })
      : [];
    const index = towers.findIndex(item => String(item.towerId || '').toUpperCase() === towerId);
    if (index < 0) return res.status(404).json({ error: 'La torre no está configurada en este modelo 3D' });

    const linkFilters = [{ 'viewer3D.tower': towerId }];
    if (String(project.viewer3D.primaryTower || '').toUpperCase() === towerId) {
      linkFilters.push({ 'viewer3D.tower': { $in: ['', null] } });
    }
    const linkedUnits = await Unit.exists({
      tenantKey: req.tenantKey,
      projectId: project._id,
      deletedAt: null,
      $or: linkFilters
    });
    if (linkedUnits) {
      return res.status(400).json({ error: 'Esta torre tiene unidades comerciales y se edita desde sus fichas' });
    }

    towers[index] = next;
    project.viewer3D.towers = towers;
    project.markModified('viewer3D.towers');
    await project.save();

    await audit(req, 'project.viewer3d.tower.updated', {
      targetType: 'project',
      targetId: project._id,
      projectId: project._id,
      message: `Torre ${towerId} actualizada en el visor 3D`,
      metadata: next
    });
    res.json({ ...next, editable: true });
  } catch (error) {
    console.error('[PATCH /projects/:id/viewer-3d/towers/:towerId] error:', error);
    res.status(500).json({ error: 'No se pudo actualizar la torre' });
  }
});

router.post('/:id/expiry-alerts/resolve', requireProjectAccess({ commercialOnlySales: false }), async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (![...PROJECT_EDITOR_ROLES, 'commercial', 'tecnico'].includes(role)) {
      return res.status(403).json({ error: 'No tienes permisos para atender alertas.' });
    }
    const { id } = req.params;
    const key = String(req.body?.key || '').trim();
    const kind = String(req.body?.kind || '').trim();
    const sourceId = String(req.body?.sourceId || '').trim();
    const due = String(req.body?.due || '').trim();

    if (![
      'cpp',
      'credit_line',
      'insurance_policy',
      'performance_bond',
      'payment_bond',
      'promissory_note',
      'construction_permit',
      'permit_document',
      'permit_rejected',
      'engineering_inspection_follow_up',
      'financial_statements_follow_up',
      'account_advance_follow_up'
    ].includes(kind)) {
      return res.status(400).json({ error: 'Tipo de alerta no válido' });
    }
    const allowsNoDueDate = kind === 'permit_rejected';
    if (!sourceId || sourceId.length > 80 || (!allowsNoDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(due)) || (due && !/^\d{4}-\d{2}-\d{2}$/.test(due))) {
      return res.status(400).json({ error: 'Datos de vencimiento no válidos' });
    }
    const expectedKey = `${kind}:${sourceId}:${due}`;
    if (key !== expectedKey || key.length > 180) {
      return res.status(400).json({ error: 'Clave de alerta no válida' });
    }

    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const project = await Project.findOne({ _id: id, tenantKey: projectTenantKey });
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    const existing = (project.expiryAlertResolutions || []).find(item => item.key === key);
    if (existing) return res.json({ ok: true, resolution: existing });

    if (kind === 'promissory_note') {
      const [ventaId, pagareId, ...extra] = sourceId.split(':');
      if (extra.length || !mongoose.isValidObjectId(ventaId) || !mongoose.isValidObjectId(pagareId)) {
        return res.status(400).json({ error: 'Referencia de pagaré no válida' });
      }
      const venta = await Venta.findOne({
        _id: ventaId,
        projectId: project._id,
        tenantKey: projectTenantKey,
        deletedAt: null,
        'pagares._id': pagareId
      });
      if (!venta) return res.status(404).json({ error: 'Pagaré no encontrado' });
      const pagare = venta.pagares.id(pagareId);
      pagare.cobrado = true;
      pagare.cobradoAt = pagare.cobradoAt || new Date();
      await venta.save();
    }

    const rawUserId = req.user?.userId || req.user?._id || req.user?.id;
    const resolvedBy = mongoose.isValidObjectId(rawUserId) ? rawUserId : null;
    const resolution = {
      key,
      kind,
      sourceId,
      due,
      resolvedAt: new Date(),
      resolvedBy,
      resolvedByLabel: String(req.user?.name || req.user?.email || '').trim()
    };

    project.expiryAlertResolutions.push(resolution);
    await project.save();
    const savedResolution = project.expiryAlertResolutions[project.expiryAlertResolutions.length - 1];

    await audit(req, 'project.expiry_alert.resolved', {
      targetType: 'project',
      targetId: project._id,
      projectId: project._id,
      status: 'info',
      message: 'Vencimiento financiero marcado como resuelto',
      metadata: { key, kind, sourceId, due }
    });

    res.json({ ok: true, resolution: savedResolution });
  } catch (e) {
    console.error('[POST /projects/:id/expiry-alerts/resolve] error:', e);
    res.status(500).json({ error: 'No se pudo resolver la alerta de vencimiento' });
  }
});

router.get('/:id/expiry-alerts/resolutions', requireProjectAccess({ commercialOnlySales: false }), async (req, res) => {
  try {
    const projectTenantKey = req.project?.tenantKey || req.tenantKey;
    const project = await Project.findOne({ _id: req.params.id, tenantKey: projectTenantKey })
      .select('expiryAlertResolutions')
      .lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    res.json({ resolutions: project.expiryAlertResolutions || [] });
  } catch (error) {
    console.error('[GET /projects/:id/expiry-alerts/resolutions] error:', error);
    res.status(500).json({ error: 'No se pudieron cargar las alertas resueltas' });
  }
});


// === Checklists por proyecto, filtrados por rol del usuario ===
// === Checklists por proyecto, filtrados por rol del usuario (roleOwner / visibleToRoles) ===
router.get('/:id/checklists', requireProjectAccess({ commercialOnlySales: false }), async (req, res) => {
  try {
    const { id } = req.params;
    const myRole = String(req.user?.role || '').toLowerCase().trim();

    // Roles con acceso total
    const FULL = ['admin','bank','promoter','gerencia','socios','financiero','contable','legal','avaluador'];

    // Filtro base por proyecto (acepta datos legacy sin tenantKey)
    const baseFilter = {
      projectId: new mongoose.Types.ObjectId(id),
      $or: [
        { tenantKey: req.tenantKey },
        { tenantKey: { $exists: false } }
      ]
    };

    // Si no es full-access: limitar por rol
    const query = FULL.includes(myRole)
      ? baseFilter
      : {
          ...baseFilter,
          $or: [
            { roleOwner: myRole },
            { visibleToRoles: myRole }
          ]
        };

    // Orden correcto según tu schema
    const checklists = await ProjectChecklist
      .find(query)
      .sort({ level: 1, orderInLevel: 1, createdAt: 1 })
      .lean();

    res.json({ checklists });
  } catch (e) {
    console.error('[GET /projects/:id/checklists] error:', e);
    res.status(500).json({ error: e.message });
  }
});


// PUT /api/projects/:id
// PUT /api/projects/:id
// - admin: puede editar nombre, descripción, KPIs y status (como antes)
// - bank:  solo puede cambiar el status del proyecto
router.put('/:id/insurance-policies', requireProjectAccess({ commercialOnlySales: false }), async (req, res) => {
  try {
    const allowedRoles = new Set([...PROJECT_EDITOR_ROLES, 'tecnico', 'commercial']);
    const role = String(req.user?.role || '').toLowerCase();
    if (!allowedRoles.has(role)) return res.status(403).json({ error: 'No puedes modificar las pólizas del proyecto' });

    const project = await Project.findOne({ _id: req.params.id, tenantKey: req.tenantKey });
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    const policies = sanitizeInsurancePolicies(req.body?.insurancePolicies || []);
    assertInsurancePolicies(policies);
    project.technicalData = project.technicalData || {};
    project.technicalData.insurancePolicies = policies;
    await project.save();

    await audit(req, 'project.insurance_policies.updated', {
      targetType: 'project',
      targetId: project._id,
      projectId: project._id,
      message: 'Pólizas CAR/incendio actualizadas',
      metadata: { policies: policies.length }
    });

    res.json({ insurancePolicies: project.technicalData.insurancePolicies });
  } catch (error) {
    console.error('[PUT /projects/:id/insurance-policies] error:', error);
    res.status(error.status || 500).json({ error: error.message || 'No se pudieron guardar las pólizas' });
  }
});

// PUT /api/projects/:id/housing-models
// Administra la biblioteca de modelos sin crear ni eliminar unidades comerciales.
router.put('/:id/housing-models', requireProjectAccess({ commercialOnlySales: false, promoterCanEditAssigned: true }), async (req, res) => {
  try {
    if (!Array.isArray(req.body?.housingModels)) {
      return res.status(400).json({ error: 'housingModels debe ser una lista' });
    }

    const project = await Project.findOne({ _id: req.params.id, tenantKey: req.tenantKey });
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    const models = sanitizeHousingModels(req.body.housingModels);
    if (String(req.user?.role || '').toLowerCase() === 'tecnico') {
      const existingModels = project.housingModels || [];
      models.forEach((model, index) => {
        const submitted = req.body.housingModels[index] || {};
        const existing = existingModels.find(item =>
          (submitted._id && String(item._id) === String(submitted._id)) ||
          String(item.name || '').trim().toLowerCase() === String(model.name || '').trim().toLowerCase()
        );
        model.price = Number(existing?.price || 0);
      });
    }
    validateHousingModelStatuses(models);

    // Mantener los ids de los modelos existentes evita romper la relación
    // modelId de las unidades cuando solo se edita la biblioteca.
    const existingModels = project.housingModels || [];
    const existingById = new Map(existingModels.map(model => [String(model._id), model]));
    const existingByName = new Map(existingModels.map(model => [
      String(model.name || '').trim().toLowerCase(),
      model
    ]));
    const submittedIdsByName = new Map(req.body.housingModels.map(model => [
      String(model?.name || '').trim().toLowerCase(),
      String(model?._id || '')
    ]));
    const previousModelById = new Map();
    models.forEach(model => {
      const normalizedName = String(model.name || '').trim().toLowerCase();
      const submittedId = submittedIdsByName.get(normalizedName);
      const existing = (submittedId && existingById.get(submittedId)) || existingByName.get(normalizedName);
      if (!existing?._id) return;
      model._id = existing._id;
      previousModelById.set(String(existing._id), existing);
    });

    project.housingModels = models;
    project.updatedBy = req.user?.userId || req.user?._id;
    await project.save();

    // Unit.modelo is the visible copy of the canonical model name. Keep it
    // synchronized by modelId and link legacy units that only stored a name.
    const unitModelSyncOps = models
      .filter(model => model._id && String(model.name || '').trim())
      .map(model => {
        const previous = previousModelById.get(String(model._id));
        const previousName = String(previous?.name || '').trim();
        const linkedUnits = [{ modelId: model._id }];
        if (previousName) linkedUnits.push({ modelId: null, modelo: previousName });
        const openArea = Number(model.openAreaM2 || 0);
        const closedArea = Number(model.closedAreaM2 || 0);
        const modelSet = {
          modelId: model._id,
          modelo: String(model.name).trim(),
          costoUnidadManual: false
        };
        if (openArea > 0) modelSet.areaAbierta = openArea;
        if (closedArea > 0) modelSet.areaCerrada = closedArea;
        if (openArea > 0 || closedArea > 0) {
          modelSet.areaTotalConstruccion = openArea + closedArea;
        }
        if (Number(model.bedrooms) > 0) modelSet.recamaras = Number(model.bedrooms);
        if (Number(model.bathrooms) > 0) modelSet.banos = Number(model.bathrooms);
        if (Number(model.cost) > 0) modelSet.costoUnidad = Number(model.cost);
        return {
          updateMany: {
            filter: {
              tenantKey: req.tenantKey,
              projectId: project._id,
              deletedAt: null,
              $or: linkedUnits
            },
            update: { $set:modelSet }
          }
        };
      });
    if (unitModelSyncOps.length) await Unit.bulkWrite(unitModelSyncOps, { ordered: false });

    await audit(req, 'project.housing_models.updated', {
      targetType: 'project',
      targetId: project._id,
      projectId: project._id,
      message: 'Biblioteca de modelos actualizada',
      metadata: { models: models.length, synchronizedUnitModels: unitModelSyncOps.length }
    });

    res.json({ ok: true, housingModels: project.housingModels });
  } catch (err) {
    console.error('[PUT /projects/:id/housing-models]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'No se pudieron guardar los modelos' });
  }
});

router.put(
  '/:id',
  requireRole(...PROJECT_MEDIA_EDITOR_ROLES),
  requireProjectAccess({ commercialOnlySales: false }),
  async (req, res) => {
  try {
    const { id } = req.params;
    const tenantKey = String(req.project?.tenantKey || req.tenantKey || '');
    const myRole = String(req.user?.role || '').toLowerCase();
    if (myRole === 'bank') {
      const bodyKeys = Object.keys(req.body || {});
      if (!bodyKeys.length || bodyKeys.some(key => !['coverImage', 'logoImage'].includes(key))) {
        return res.status(403).json({ error: 'El banco solo puede actualizar la portada y el logo del proyecto.' });
      }
    }

    // ===== Validación de status permitido =====
    const VALID_STATUS = ['EN_CURSO','PAUSADO','FINALIZADO'];
    const normalizeProjectStatus = value => {
      const status = String(value || '').trim().toUpperCase();
      return status === 'EN_MARCHA' ? 'EN_CURSO' : status;
    };

    // ---- WHITELIST ----
    const payload = {};

    if (req.body.financialConditions && typeof req.body.financialConditions === 'object') {
      payload.financialConditions = sanitizeFinancialConditions(req.body.financialConditions);
      syncFinancialConditionKpis(payload, payload.financialConditions);
    }
    if (
      req.body.location !== undefined ||
      req.body.ubicacion !== undefined ||
      req.body.projectLocation !== undefined ||
      req.body.address !== undefined ||
      req.body.city !== undefined ||
      req.body.province !== undefined ||
      req.body.district !== undefined ||
      req.body.corregimiento !== undefined ||
      req.body.googlePlaceId !== undefined ||
      req.body.placeId !== undefined ||
      req.body.coordinates !== undefined
    ) {
      Object.assign(payload, sanitizeProjectLocation(req.body));
    }
    if (req.body.parentParcelBoundary !== undefined) {
      payload.parentParcelBoundary = sanitizeParentParcelBoundary(req.body.parentParcelBoundary);
    }
    if (req.body.legalData && typeof req.body.legalData === 'object') {
      const existingProject = await Project.findOne({ _id: id, tenantKey }).select('assignedPromoters legalData').lean();
      if (!existingProject) return res.status(404).json({ error: 'Proyecto no encontrado' });
      const requestedLegalData = sanitizeLegalData({
        ...(existingProject.legalData || {}),
        ...req.body.legalData,
        legalRepresentative: {
          ...(existingProject.legalData?.legalRepresentative || {}),
          ...(req.body.legalData?.legalRepresentative || {})
        }
      });
      const wantsRegistered = requestedLegalData.promoterEntryMode === 'registered';
      if (wantsRegistered) {
        const promoterId = existingProject.assignedPromoters?.[0];
        const promoter = promoterId
          ? await User.findOne({ _id: promoterId, tenantKey }).select('name email promoterProfile')
          : null;
        const company = findPromoterCompany(promoter?.promoterProfile, {
          companyId: requestedLegalData.promoterCompanyId || existingProject.legalData?.promoterCompanyId,
          name: requestedLegalData.promoterLegalName || existingProject.legalData?.promoterLegalName,
          ruc: requestedLegalData.promoterRuc || existingProject.legalData?.promoterRuc
        });
        if (!promoter || !company) {
          return res.status(400).json({ error: 'No se pudo localizar la sociedad vinculada al proyecto.' });
        }
        assertCompleteShareholders(company.shareholders, { required: true });
        assertCompleteCompanyGovernance(company);
        if (!company.name || !company.ruc) {
          return res.status(400).json({ error: 'La sociedad y su RUC son obligatorios.' });
        }
        payload.legalData = registeredCompanyLegalData(requestedLegalData, promoter, company);
      } else {
        if (!requestedLegalData.promoterName || !requestedLegalData.promoterLegalName || !requestedLegalData.promoterRuc) {
          return res.status(400).json({ error: 'Promotor, sociedad promotora y RUC son obligatorios.' });
        }
        assertCompleteShareholders(requestedLegalData.shareholders, { required: true });
        assertCompleteCompanyGovernance(requestedLegalData, { requireRepresentative: false });
        payload.legalData = requestedLegalData;
      }
    }
    if (req.body.technicalData && typeof req.body.technicalData === 'object') {
      const existingProject = await Project.findOne({ _id: id, tenantKey }).select('technicalData').lean();
      const existingTechnical = existingProject?.technicalData || {};
      payload.technicalData = sanitizeTechnicalData({
        ...existingTechnical,
        ...req.body.technicalData,
        waterTank: { ...(existingTechnical.waterTank || {}), ...(req.body.technicalData.waterTank || {}) },
        streets: Array.isArray(req.body.technicalData.streets) ? req.body.technicalData.streets : (existingTechnical.streets || []),
        insurancePolicies: Array.isArray(req.body.technicalData.insurancePolicies) ? req.body.technicalData.insurancePolicies : (existingTechnical.insurancePolicies || [])
      });
      assertInsurancePolicies(payload.technicalData.insurancePolicies);
      if (payload.technicalData.totalUnits) payload.unitsTotal = payload.technicalData.totalUnits;
    }
    if (req.body.seeksFinancing !== undefined) payload.seeksFinancing = !!req.body.seeksFinancing;
    if (req.body.coverImage === null) {
      payload.coverImage = { path: '', originalname: '', mimetype: '' };
    } else if (req.body.coverImage && typeof req.body.coverImage === 'object') {
      const coverImage = sanitizeCoverImage(req.body.coverImage);
      if (!coverImage) return res.status(400).json({ error: 'La portada debe ser JPG, PNG o WebP y no superar 5 MB' });
      payload.coverImage = coverImage;
    }
    if (req.body.logoImage === null) {
      payload.logoImage = { path: '', originalname: '', mimetype: '' };
    } else if (req.body.logoImage && typeof req.body.logoImage === 'object') {
      const logoImage = sanitizeCoverImage(req.body.logoImage);
      if (!logoImage) return res.status(400).json({ error: 'El logo debe ser JPG, PNG o WebP y no superar 5 MB' });
      payload.logoImage = logoImage;
    }
    if (Array.isArray(req.body.housingModels)) {
      payload.housingModels = sanitizeHousingModels(req.body.housingModels);
      validateHousingModelStatuses(payload.housingModels);
      if (payload.technicalData && !payload.technicalData.totalUnits) {
        payload.technicalData.totalUnits = payload.housingModels.reduce((sum, item) => sum + Number(item.unitsCount || 0), 0);
        if (payload.technicalData.totalUnits) payload.unitsTotal = payload.technicalData.totalUnits;
      }
    }
    if (Array.isArray(req.body.financePhases) || Array.isArray(req.body.phases) || payload.technicalData?.phasesCount) {
      const phaseCount = payload.technicalData?.phasesCount || 0;
      payload.financePhases = sanitizeFinancePhases(req.body.financePhases || req.body.phases || [], phaseCount);
      const existingForFinance = payload.financialConditions
        ? null
        : await Project.findOne({ _id: id, tenantKey }).select('financialConditions').lean();
      const effectiveConditions = payload.financialConditions || existingForFinance?.financialConditions || {};
      payload.financePhases = applyAutomaticPhaseSources(payload.financePhases, effectiveConditions);
      assertFinancePhasesBalanced(payload.financePhases, effectiveConditions);
    }
    if (payload.financialConditions || payload.financePhases) {
      const existingForFinance = await Project.findOne({ _id: id, tenantKey })
        .select('financialConditions financePhases')
        .lean();
      const effectivePhases = payload.financePhases || existingForFinance?.financePhases || [];
      payload.financialConditions = deriveFinancialConditionsFromPhases(
        payload.financialConditions || existingForFinance?.financialConditions || {},
        effectivePhases
      );
      syncFinancialConditionKpis(payload, payload.financialConditions);
    }

    if (PROJECT_EDITOR_ROLES.includes(myRole)) {
      // Admin conserva la edición completa
      if (typeof req.body.name === 'string')        payload.name = req.body.name.trim();
      if (typeof req.body.description === 'string') payload.description = req.body.description.trim();
      if (firstDefined(req.body.projectType, req.body.tipoProyecto) !== undefined) {
        payload.projectType = sanitizeProjectType(firstDefined(req.body.projectType, req.body.tipoProyecto));
      }
      if (req.body.projectOrigin !== undefined) {
        payload.projectOrigin = sanitizeProjectOrigin(req.body.projectOrigin);
      }
      if (req.body.propertyRegime !== undefined) {
        payload.propertyRegime = sanitizePropertyRegime(req.body.propertyRegime);
      }
      if (req.body.currency !== undefined) {
        payload.currency = sanitizeProjectCurrency(req.body.currency);
      }

      if (typeof req.body.status === 'string') {
        const st = normalizeProjectStatus(req.body.status);
        if (!VALID_STATUS.includes(st)) {
          return res.status(400).json({ error: `status inválido. Usa: ${VALID_STATUS.join(', ')}` });
        }
        payload.status = st;
      }

      // KPIs numéricos: convertimos y validamos
      const asNum = parsePanamaNumber;
      const kpiKeys = ['loanApproved', 'loanDisbursed', 'loanBalance', 'budgetApproved', 'budgetSpent', 'unitsTotal', 'unitsSold'];
      for (const key of kpiKeys) {
        if (req.body[key] === undefined) continue;
        const value = asNum(req.body[key]);
        if (typeof value === 'number' && !Number.isNaN(value)) payload[key] = value;
      }
    } else {
  // === BANK ===
  // Permitimos cambiar status (opcional) + KPIs financieros básicos (opcionales)

  const asNum = parsePanamaNumber;

  // ✅ status (opcional, no obligatorio)
  if (typeof req.body.status === 'string' && req.body.status.trim()) {
    const st = normalizeProjectStatus(req.body.status);
    if (!VALID_STATUS.includes(st)) {
      return res.status(400).json({ error: `status inválido. Usa: ${VALID_STATUS.join(', ')}` });
    }
    payload.status = st;
  }

  if (req.body.currency !== undefined) {
    payload.currency = sanitizeProjectCurrency(req.body.currency);
  }

  // ✅ KPIs (opcionales)
  const kpis = {
    loanApproved:   asNum(req.body.loanApproved),
    loanDisbursed:  asNum(req.body.loanDisbursed),
    budgetApproved: asNum(req.body.budgetApproved),
    budgetSpent:    asNum(req.body.budgetSpent),
  };

  for (const [k, v] of Object.entries(kpis)) {
    if (typeof v === 'number' && !Number.isNaN(v)) payload[k] = v;
  }

  // Si no mandaron nada válido, devolvemos error claro
  if (Object.keys(payload).length === 0) {
    return res.status(400).json({ error: 'No hay campos válidos para actualizar' });
  }
  }

    if (Object.keys(payload).length === 0) {
      return res.status(400).json({ error: 'No hay campos válidos para actualizar' });
    }

    // Opcional: marca quién actualizó
    payload.updatedBy = req.user?.userId || req.user?._id;

    const updated = await Project.findOneAndUpdate(
      { _id: id, tenantKey },
      { $set: payload },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Proyecto no encontrado' });
    if (payload.financePhases || payload.financialConditions) {
      await syncInitialFinanceStructure({
        tenantKey,
        projectId: updated._id,
        phases: payload.financePhases || updated.financePhases || [],
        financialConditions: payload.financialConditions || updated.financialConditions || {},
        appendOnly: false
      });
    }
    if (payload.housingModels) {
      await createMissingUnitsForNewModels({ req, project: updated });
      const inheritedCostOps = payload.housingModels
        .filter(model => String(model.name || '').trim())
        .map(model => ({
          updateMany: {
            filter: {
              tenantKey,
              projectId: updated._id,
              deletedAt: null,
              modelo: String(model.name || '').trim(),
              costoUnidadManual: { $ne: true }
            },
            update: { $set: { costoUnidad: Number(model.cost || 0), costoUnidadManual: false } }
          }
        }));
      if (inheritedCostOps.length) await Unit.bulkWrite(inheritedCostOps, { ordered: false });
    }
    if (payload.location !== undefined || payload.address !== undefined) {
      await Unit.updateMany(
        { tenantKey, projectId: updated._id, deletedAt: null, $or: [{ ubicacion: '' }, { ubicacion: { $exists: false } }] },
        { $set: { ubicacion: updated.location || updated.address || '' } }
      );
      await Venta.updateMany(
        { tenantKey, projectId: updated._id, deletedAt: null, $or: [{ ubicacion: '' }, { ubicacion: { $exists: false } }] },
        { $set: { ubicacion: updated.location || updated.address || '' } }
      );
    }
    await audit(req, 'project.updated', {
      targetType: 'project',
      targetId: updated._id,
      projectId: updated._id,
      message: 'Proyecto actualizado',
      metadata: { name: updated.name, fields: Object.keys(payload) }
    });
    res.json({ ok: true, project: updated });
  } catch (err) {
    console.error('[PUT /api/projects/:id]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Error actualizando el proyecto' });
  }
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const del = await Project.findOneAndDelete({ _id: req.params.id, tenantKey: req.tenantKey });
  if (!del) return res.status(404).json({ error: 'Proyecto no encontrado' });
  await audit(req, 'project.deleted', {
    targetType: 'project',
    targetId: del._id,
    projectId: del._id,
    message: 'Proyecto eliminado',
    metadata: { name: del.name, publishStatus: del.publishStatus }
  });
  res.json({ ok: true });
});

// PUT /api/projects/:id/assign
// Body admite:
// 1) genérico: { assignments: { promoter:[], commercial:[], legal:[], tecnico:[], gerencia:[], socios:[], financiero:[], contable:[], avaluador:[] } }
// 2) legacy:   { promoters, commercials, legal, tecnico, gerencia, socios, financiero, contable, avaluadores }
router.put('/:id/assign', requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const tenantKey = req.tenantKey;
    const body = req.body || {};

    // --- NORMALIZA INPUT ---
    let assignments = {};
    if (body.assignments && typeof body.assignments === 'object') {
      assignments = body.assignments;
    } else {
      // compat con payload legacy
      const legacyMap = {
        bank:       body.banks,
        promoter:   body.promoters,
        commercial: body.commercials,
        legal:      body.legal,
        tecnico:    body.tecnico,
        gerencia:   body.gerencia,
        socios:     body.socios,
        financiero: body.financiero,
        contable:   body.contable,
        avaluador:  body.avaluadores
      };
      assignments = Object.fromEntries(
        Object.entries(legacyMap).filter(([_, v]) => Array.isArray(v))
      );
    }

    if (!Object.keys(assignments).length) {
      return res.json({ ok: true }); // nada que actualizar
    }

    // --- VALIDACIÓN POR ROL ---
    const roles = ['bank','promoter','commercial','legal','tecnico','gerencia','socios','financiero','contable','avaluador'];
    const validated = {};
    for (const r of roles) {
      if (Array.isArray(assignments[r])) {
        validated[r] = await validateAssignees({ tenantKey, role: r, ids: assignments[r] });
      }
    }

    // --- MAPEA a tus campos del Project (legacy) ---
    const update = {};
    if (validated.bank)       update.assignedBanks       = validated.bank;
    if (validated.promoter)   update.assignedPromoters   = validated.promoter;
    if (validated.commercial) update.assignedCommercials = validated.commercial;
    if (validated.legal)      update.assignedLegal       = validated.legal;
    if (validated.tecnico)    update.assignedTecnicos    = validated.tecnico;
    if (validated.gerencia)   update.assignedGerencia    = validated.gerencia;
    if (validated.socios)     update.assignedSocios      = validated.socios;
    if (validated.financiero) update.assignedFinanciero  = validated.financiero;
    if (validated.contable)   update.assignedContable    = validated.contable;

    let proj = await Project.findOne({ _id: id, tenantKey });
    if (!proj) return res.status(404).json({ error: 'Proyecto no encontrado' });

    if (Object.keys(update).length) {
      proj = await Project.findOneAndUpdate(
        { _id: id, tenantKey },
        update,
        { new: true }
      );
    }

    if (validated.avaluador) {
      const now = new Date();
      const selectedIds = validated.avaluador;
      const revokeFilter = {
        bankTenantKey: tenantKey,
        projectId: proj._id,
        status: 'active'
      };
      if (selectedIds.length) revokeFilter.avaluadorId = { $nin: selectedIds };

      await ProjectAvaluatorAssignment.updateMany(revokeFilter, {
        $set: {
          status: 'revoked',
          revokedBy: req.user.userId,
          revokedAt: now
        }
      });

      await Promise.all(selectedIds.map(avaluadorId =>
        ProjectAvaluatorAssignment.findOneAndUpdate(
          { bankTenantKey: tenantKey, projectId: proj._id, avaluadorId },
          {
            $set: {
              projectTenantKey: proj.tenantKey,
              status: 'active',
              assignedBy: req.user.userId,
              assignedAt: now,
              revokedBy: null,
              revokedAt: null
            },
            $setOnInsert: {
              bankTenantKey: tenantKey,
              projectId: proj._id,
              avaluadorId
            }
          },
          { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
        )
      ));
    }

    await audit(req, 'project.assigned', {
      targetType: 'project',
      targetId: proj._id,
      projectId: proj._id,
      message: 'Equipo asignado al proyecto',
      metadata: { name: proj.name, roles: Object.keys(validated) }
    });
    res.json({ ok: true, project: proj });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


router.get('/:id/summary', requireProjectAccess(), async (req, res) => {
  try {
    const { id } = req.params;
    const tenantKey = req.tenantKey;
    const reportPeriod = parseReportPeriod(req.query);
    const comparisonReportPeriod = parseComparisonReportPeriod(req.query, reportPeriod);

    const project = await Project.findOne({ _id: id, tenantKey }).lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });
    await hydrateRegisteredProjectLegalData(project, tenantKey);

    const promoterIds = Array.isArray(project.assignedPromoters) ? project.assignedPromoters : [];
    const projectPromoters = promoterIds.length
      ? await User.find(
          { tenantKey, _id: { $in: promoterIds } },
          { password: 0 }
        ).lean()
      : [];
    const primaryPromoter = projectPromoters[0] || null;

    const financeDoc = await ProjectFinance.findOne({ project: id, tenantKey }).lean();
    let financePhases = Array.isArray(financeDoc?.phases) ? financeDoc.phases : [];

    let [checklists, documents, ventasRaw, units, permits, fallenSales] = await Promise.all([
      ProjectChecklist.find({
        projectId: new mongoose.Types.ObjectId(id),
        $or: [{ tenantKey }, { tenantKey: { $exists: false } }]
      }).lean(),
      Document.find({ tenantKey, projectId: id }).sort({ createdAt: -1 }).lean(),
      Venta.find({ tenantKey, projectId: id, deletedAt: null }).lean(),
      Unit.find({ tenantKey, projectId: id, deletedAt: null }).lean(),
      (async () => {
        try {
          return await ProjectPermit.findOne({ tenantKey, projectId: id }).lean();
        } catch {
          return null;
        }
      })(),
      FallenSale.find({ tenantKey, projectId: id }).lean()
    ]);

    const periodActivity = buildPeriodActivity({
      period: reportPeriod,
      ventas: ventasRaw,
      documents,
      checklists,
      permits: permits?.items || [],
      financePhases
    });

    const previousPeriodActivity = comparisonReportPeriod ? buildPeriodActivity({
      period: comparisonReportPeriod,
      ventas: ventasRaw,
      documents,
      checklists,
      permits: permits?.items || [],
      financePhases
    }) : null;

    const periodComparison = previousPeriodActivity ? {
      period: reportPeriod.label,
      previousPeriod: comparisonReportPeriod.label,
      comparisonMode: (req.query.compareDateFrom || req.query.compareFrom) ? 'custom' : 'previous_year',
      metrics: [
        {
          key: 'contracts',
          label: 'Contratos firmados',
          current: periodActivity?.totals?.contracts || 0,
          previous: previousPeriodActivity?.totals?.contracts || 0
        },
        {
          key: 'permitsApproved',
          label: 'Permisos aprobados',
          current: periodActivity?.totals?.permitsApproved || 0,
          previous: previousPeriodActivity?.totals?.permitsApproved || 0
        },
        {
          key: 'disbursementsReceived',
          label: 'Desembolsos recibidos',
          current: periodActivity?.totals?.disbursementsReceived || 0,
          previous: previousPeriodActivity?.totals?.disbursementsReceived || 0
        },
        {
          key: 'tasksCompleted',
          label: 'Tareas completadas',
          current: periodActivity?.totals?.tasksCompleted || 0,
          previous: previousPeriodActivity?.totals?.tasksCompleted || 0
        },
        {
          key: 'photos',
          label: 'Fotos subidas',
          current: periodActivity?.totals?.photos || 0,
          previous: previousPeriodActivity?.totals?.photos || 0
        }
      ]
    } : null;

    // Si existe periodo anterior, calcular series de ventas superpuestas (mismo ciclo temporal, años diferentes)
    if (previousPeriodActivity && reportPeriod) {
      const pad2 = (value) => String(value).padStart(2, '0');
      
      const useDailyBuckets = (start, end) => {
        const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
        return days <= 62;
      };

      const monthDiff = (start, dt) =>
        (dt.getUTCFullYear() - start.getUTCFullYear()) * 12 + (dt.getUTCMonth() - start.getUTCMonth());

      const currentDaily = useDailyBuckets(reportPeriod.start, reportPeriod.end);

      const countSales = (periodRangeStart, periodRangeEnd, daily) => {
        const map = new Map();
        for (const v of (ventasRaw || [])) {
          const dateStr = v?.fechaContratoCliente || v?.fechaFirma || v?.updatedAt || v?.createdAt;
          if (!dateStr) continue;
          const dt = new Date(dateStr);
          if (!Number.isFinite(dt.getTime())) continue;
          if (dt.getTime() < periodRangeStart.getTime() || dt.getTime() > periodRangeEnd.getTime()) continue;
          const k = daily
            ? Math.floor((dt.getTime() - periodRangeStart.getTime()) / 86400000)
            : monthDiff(periodRangeStart, dt);
          map.set(k, (map.get(k) || 0) + 1);
        }
        return map;
      };

      // Generar etiquetas basadas en el período actual (sin año)
      const generateLabels = (start, end, daily) => {
        const out = [];
        if (daily) {
          const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
          const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
          while (cur.getTime() <= last.getTime()) {
            out.push(`${pad2(cur.getUTCMonth() + 1)}-${pad2(cur.getUTCDate())}`);
            cur.setUTCDate(cur.getUTCDate() + 1);
          }
        } else {
          const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
          const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
          while (cur.getTime() <= last.getTime()) {
            out.push(`${cur.getUTCFullYear()}-${pad2(cur.getUTCMonth() + 1)}`);
            cur.setUTCMonth(cur.getUTCMonth() + 1);
          }
        }
        return out;
      };

      const currentLabels = generateLabels(reportPeriod.start, reportPeriod.end, currentDaily);
      const comparisonLabels = generateLabels(comparisonReportPeriod.start, comparisonReportPeriod.end, currentDaily);
      const labels = Array.from(
        { length: Math.max(currentLabels.length, comparisonLabels.length) },
        (_, index) => currentLabels[index] || `Periodo ${index + 1}`
      );
      const mapCur = countSales(reportPeriod.start, reportPeriod.end, currentDaily);
      const mapPrev = countSales(comparisonReportPeriod.start, comparisonReportPeriod.end, currentDaily);

      const alignedCurrent = labels.map((_, index) => mapCur.get(index) || 0);
      const alignedPrevious = labels.map((_, index) => mapPrev.get(index) || 0);

      periodComparison.salesSeries = {
        labels: labels,
        current: alignedCurrent,
        previous: alignedPrevious,
        granularity: currentDaily ? 'day' : 'month',
        displayMode: 'overlaid'
      };
    }

    if (reportPeriod) {
      checklists = checklists.filter(cl => anyDateInReportPeriod(cl, ['completedAt', 'validatedAt', 'updatedAt', 'createdAt'], reportPeriod));
      documents = documents.filter(doc => dateInReportPeriod(doc.createdAt, reportPeriod));
      ventasRaw = ventasRaw.filter(v => anyDateInReportPeriod(v, [
        'fechaContratoCliente', 'fechaFirma', 'fechaActivacionTramite', 'fechaEntregaProformaBanco',
        'fechaProforma', 'fechaValorCPP', 'fechaInscripcion', 'fechaDesembolso', 'fechaRecibidoCheque',
        'fechaEmisionPermisoOcupacion', 'fechaEntregaVivienda', 'fechaCaida', 'updatedAt', 'createdAt'
      ], reportPeriod));
      if (permits) {
        permits = {
          ...permits,
          items: (permits.items || []).filter(item =>
            anyDateInReportPeriod(item, ['resolvedAt', 'submittedAt', 'updatedAt', 'createdAt'], reportPeriod)
          )
        };
      }
      financePhases = financePhases.filter(phase =>
        anyDateInReportPeriod(phase, ['updatedAt', 'createdAt', 'disbRequestedAt', 'disbActualAt'], reportPeriod) ||
        dateInReportPeriod(phase.startDate, reportPeriod) ||
        dateInReportPeriod(phase.endDate, reportPeriod) ||
        (new Date(phase.startDate).getTime() <= reportPeriod.end.getTime() &&
          new Date(phase.endDate).getTime() >= reportPeriod.start.getTime())
      );
    }

    // =========================
    // Helpers
    // =========================
    const norm = s => String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();

    const clean = s => String(s || '').trim();

    const toNum = (v) => {
      if (v === '' || v === null || v === undefined) return 0;
      if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
      const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : 0;
    };

    const toTime = (v) => {
      if (!v) return null;
      const t = new Date(v).getTime();
      return Number.isFinite(t) ? t : null;
    };

    const unitKey = (mz, lt) =>
      `${clean(mz).toUpperCase()}|${clean(lt).toUpperCase()}`;

    const countBy = (arr, labelFn, valueFn = () => 1) => {
      const map = new Map();
      for (const item of arr || []) {
        const label = clean(labelFn(item)) || 'N/D';
        const val = valueFn(item);
        const prev = map.get(label) || { label, count: 0, amount: 0 };
        prev.count += 1;
        prev.amount += toNum(val);
        map.set(label, prev);
      }
      return Array.from(map.values()).sort((a, b) => b.count - a.count);
    };

    const isYes = (v) => {
      const t = norm(v);
      return ['SI', 'S', 'YES', 'Y', 'TRUE', '1', 'OK', 'X'].includes(t);
    };

    const hasText = (v) => !!clean(v);

    const getVentaKey = (v) => {
      const lotKey = unitKey(v?.manzana, v?.lote);
      if (lotKey !== '|') return `LOT:${lotKey}`;

      const unitId = v?.unitId ? String(v.unitId) : '';
      if (unitId) return `UNIT:${unitId}`;

      return null;
    };

    const getVentaSortTs = (v) =>
      toTime(v?.updatedAt) ||
      toTime(v?.createdAt) ||
      toTime(v?.fechaContratoCliente) ||
      0;

    const getCppDueDate = (v) =>
      String(v?.modalidadFinanciamiento || '').trim() === 'Al contado' ? null :
      v?.fechaVencimientoCPP ||
      v?.vencimientoCPP ||
      v?.vencimientoCPPBnMivi ||
      v?.vencimientoCPP_BNMIVI ||
      v?.vencimientoCPPBNMIVI ||
      null;

    const getUnitStatus = (u) => {
      const st = norm(u?.estado || u?.status);

      if (st.includes('CANCEL') || st.includes('ANUL')) return 'cancelado';
      if (st.includes('VIVIENDA_ENTREGADA') || st.includes('VIVIENDA ENTREGADA') || st.includes('ENTREG')) return 'vivienda_entregada';
      if (st.includes('ESCRITURADO_TRASPASADO') || st.includes('ESCRITURADO TRASPASADO') || st.includes('ESCRITURAD') || st.includes('TRASPAS')) return 'escriturado_traspasado';
      if (st.includes('TRAMITE_LEGAL_ACTIVADO') || st.includes('TRAMITE LEGAL ACTIVADO') || st.includes('INGRESO_RP') || st.includes('INGRESO RP')) return 'tramite_legal_activado';
      if (st.includes('CON_CPP') || st.includes('CON CPP') || st === 'CPP') return 'con_cpp';
      if (st.includes('EN_ESCRIT') || st.includes('EN ESCRIT') || st.includes('ESCRITURACION')) return 'tramite_legal_activado';
      if (st.includes('RESERV')) return 'reservado';
      if (st.includes('INVENTARIO')) return 'inventario';

      return 'disponible';
    };

    const isSoldLikeStatus = (st) =>
      ['reservado', 'con_cpp', 'tramite_legal_activado', 'escriturado_traspasado', 'vivienda_entregada'].includes(st);

    const hasClientSignal = (v) =>
      !!clean(v?.clienteNombre) ||
      !!clean(v?.cedula) ||
      !!clean(v?.empresa) ||
      !!clean(v?.primerNombre) ||
      !!clean(v?.primerApellido);

    const hasBankSignal = (v) => !!clean(v?.banco);

    const hasCppSignal = (v) => {
      const sb = norm(v?.statusBanco);
      return (
        /CPP|APROB|CON CPP|INC|DESEMBOLS/.test(sb) ||
        !!clean(v?.numCPP) ||
        !!v?.recibidoCPP ||
        !!v?.fechaValorCPP
      );
    };

    const isCashSale = (v) => clean(v?.modalidadFinanciamiento) === 'Al contado';

    const hasIssuedCpp = (v) => {
      const sb = norm(v?.statusBanco);
      const cppStatus = norm(v?.estatusCPP);
      if (!!clean(v?.numCPP) || !!v?.recibidoCPP || !!v?.fechaValorCPP) return true;

      const combinedStatus = `${sb} ${cppStatus}`;
      if (/NO CPP|SIN CPP|PENDIENTE(?: DE(?: LA)?)? CPP/.test(combinedStatus)) return false;

      return (
        /CPP|DESEMBOLS/.test(combinedStatus)
      );
    };

    const isActiveCpp = (v) =>
      !isCashSale(v) &&
      v?.__unitStatus === 'con_cpp';

    const isCommitteeSignal = (v) => {
      const sb = norm(v?.statusBanco);
      return sb.includes('COMITE') || sb.includes('COMITÉ');
    };

    const hasMortgageSignal = (v) => {
      const sb = norm(v?.statusBanco);
      return (
        !!clean(v?.banco) &&
        (
          sb.includes('DESEMBOLSO') ||
          sb.includes('HIPOTECA') ||
          sb.includes('FORMALIZADO') ||
          sb.includes('ESCRITURADO') ||
          !!v?.fechaInscripcion
        )
      );
    };

    const getEffectivePrice = (venta, unit) => {
      const ventaPrecio = toNum(venta?.precioVenta);
      if (ventaPrecio > 0) return ventaPrecio;

      return 0;
    };

    const getMortgageAmount = (venta, unit) => {
      const bank = norm(venta?.banco);

      if (bank.includes('CONTADO')) return getEffectivePrice(venta, unit);

      const financed = toNum(venta?.montoFinanciamientoCPP);
      if (financed > 0) return financed;

      return getEffectivePrice(venta, unit);
    };

    const getCppAmount = (venta) => {
      const financed = toNum(venta?.montoFinanciamientoCPP);
      if (financed > 0) return financed;
      return toNum(venta?.valor);
    };

    const getModel = (v) =>
      clean(v?.__unit?.modelo || v?.modelo || 'Sin modelo');

    // =========================
    // Normalizar / deduplicar ventas
    // =========================
    const unitById = new Map((units || []).map(u => [String(u._id), u]));
    const unitByLot = new Map((units || []).map(u => [unitKey(u.manzana, u.lote), u]));

    const ventasByCurrentKey = new Map();
    for (const v of (ventasRaw || [])) {
      const key = getVentaKey(v);
      if (!key) continue;

      const prev = ventasByCurrentKey.get(key);
      if (!prev || getVentaSortTs(v) >= getVentaSortTs(prev)) {
        ventasByCurrentKey.set(key, v);
      }
    }

    const ventas = [];
    for (const v of ventasByCurrentKey.values()) {
      let u = null;

      if (v?.unitId) u = unitById.get(String(v.unitId)) || null;
      if (!u) u = unitByLot.get(unitKey(v?.manzana, v?.lote)) || null;
      if (!u) continue;

      ventas.push({
        ...v,
        __unit: u,
        __unitStatus: getUnitStatus(u)
      });
    }

    const reportingUnits = reportPeriod
      ? (units || []).filter(u =>
          anyDateInReportPeriod(u, ['updatedAt', 'createdAt'], reportPeriod) ||
          ventas.some(v => String(v.unitId) === String(u._id))
        )
      : (units || []);

    // =========================
    // Progreso por fase
    // =========================
    function checklistProgress(cl) {
      const subs = Array.isArray(cl?.subtasks) ? cl.subtasks
        : (Array.isArray(cl?.children) ? cl.children : []);

      if (!subs.length) {
        const st = norm(cl?.status);
        if (cl?.validated || /COMPLETADO|DONE/.test(st)) return 100;
        if (/EN_PROCESO|IN_PROGRESS/.test(st)) return 50;
        return 0;
      }

      const done = subs.filter(s => !!s.completed).length;
      return Math.round((done / subs.length) * 100);
    }

    const LEVEL2PHASE = {
      1: 'PREESTUDIOS',
      2: 'PERMISOS',
      3: 'FINANCIACION',
      4: 'CONTRATISTAS',
      5: 'OBRA',
      6: 'ESCRITURACION'
    };

    const byLevel = new Map();
    for (const cl of (checklists || [])) {
      const lvl = Number(cl.level || 0) || 0;
      if (!LEVEL2PHASE[lvl]) continue;
      const arr = byLevel.get(lvl) || [];
      arr.push(checklistProgress(cl));
      byLevel.set(lvl, arr);
    }

    const progressByPhase = Object.entries(LEVEL2PHASE).map(([lvl, phase]) => {
      const arr = byLevel.get(Number(lvl)) || [];
      const pct = arr.length
        ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)
        : 0;
      return { phase, pct };
    });

    // =========================
    // Unidades / inventario
    // =========================
    const U = {
      total: 0,
      available: 0,
      inventory: 0,
      reserved: 0,
      conCpp: 0,
      tramiteLegal: 0,
      escrituradas: 0,
      entregadas: 0,
      sold: 0,
      canceladas: 0
    };

    for (const u of reportingUnits) {
      U.total++;
      const st = getUnitStatus(u);

      if (st === 'cancelado') U.canceladas++;
      else if (st === 'reservado') U.reserved++;
      else if (st === 'con_cpp') U.conCpp++;
      else if (st === 'tramite_legal_activado') U.tramiteLegal++;
      else if (st === 'escriturado_traspasado') U.escrituradas++;
      else if (st === 'vivienda_entregada') U.entregadas++;
      else if (st === 'inventario') U.inventory++;
      else U.available++;

      if (isSoldLikeStatus(st)) U.sold++;
    }

    const unitsByStatus = [
      { status: 'Lote libre', count: U.available },
      { status: 'Inventario', count: U.inventory },
      { status: 'Reservado', count: U.reserved },
      { status: 'Con CPP', count: U.conCpp },
      { status: 'Trámite legal', count: U.tramiteLegal },
      { status: 'Traspasado', count: U.escrituradas + U.entregadas }
    ];

    const soldVentas = (ventas || []).filter(v => isSoldLikeStatus(v.__unitStatus));

    // =========================
    // Comercial
    // =========================
    const now = Date.now();
    const d30 = 30 * 24 * 3600 * 1000;
    const d60 = 60 * 24 * 3600 * 1000;
    const d90 = 90 * 24 * 3600 * 1000;
    const d120 = 120 * 24 * 3600 * 1000;

    const salesMap = new Map();
    const salesYearMap = new Map();
    const fallenSalesYearMap = new Map();
    const storedFallenSourceIds = new Set(
      (fallenSales || []).map(item => String(item.sourceVentaId || '')).filter(Boolean)
    );

    for (const item of (fallenSales || []).filter(entry => !entry.deletedAt)) {
      const date = new Date(item.fechaCaida || item.createdAt || 0);
      if (Number.isNaN(date.getTime())) continue;
      const year = String(date.getFullYear());
      fallenSalesYearMap.set(year, (fallenSalesYearMap.get(year) || 0) + 1);
    }

    for (const v of (ventas || [])) {
      const d = v?.fechaReserva ? new Date(v.fechaReserva) : null;
      const year = d && !isNaN(d.getTime()) ? String(d.getFullYear()) : null;

      if (isSoldLikeStatus(v.__unitStatus) && year) {
        const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        salesMap.set(monthKey, (salesMap.get(monthKey) || 0) + 1);
        salesYearMap.set(year, (salesYearMap.get(year) || 0) + 1);
      }

            const st = norm(v?.estatusContrato || v?.statusBanco || v?.comentario);
      const unitSt = v.__unitStatus;

      // ✅ Venta caída REAL:
      // marcada desde routes/units.js cuando pasa de vendido/reservado a disponible
      const isFallen =
        String(v?.estadoVenta || '').toLowerCase() === 'caida' ||
        unitSt === 'cancelado' ||
        st.includes('CAIDA') ||
        st.includes('CAÍDA') ||
        st.includes('CANCEL') ||
        st.includes('ANUL');

      if (isFallen && !storedFallenSourceIds.has(String(v._id))) {
        const fechaCaida = v?.fechaCaida || v?.updatedAt || v?.createdAt || Date.now();
        const y = String(new Date(fechaCaida).getFullYear());
        fallenSalesYearMap.set(y, (fallenSalesYearMap.get(y) || 0) + 1);
      }
    }

    const salesMonthly = Array.from(salesMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, units]) => ({ month, units }));

    const years = Array.from(new Set([
      ...salesYearMap.keys(),
      ...fallenSalesYearMap.keys()
    ])).sort();

    const salesVsFallenByYear = years.map(year => {
      const sales = salesYearMap.get(year) || 0;
      const fallen = fallenSalesYearMap.get(year) || 0;
      return {
        year,
        sales,
        fallen,
        total: sales + fallen
      };
    });

    const modelMap = new Map();
    for (const v of soldVentas) {
      const model = getModel(v);
      modelMap.set(model, (modelMap.get(model) || 0) + 1);
    }

    const salesByModel = Array.from(modelMap.entries())
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => b.count - a.count);

    const clientProfile = countBy(
      soldVentas.filter(v => clean(v.perfilCliente)),
      v => v.perfilCliente
    ).map(x => ({ profile: x.label, count: x.count }));

    const companyType = countBy(
      soldVentas.filter(v => clean(v.tipoEmpresa)),
      v => v.tipoEmpresa
    ).map(x => ({ type: x.label, count: x.count }));

    const bankStatusMap = new Map();
    const bankStatusLabel = (v) => {
      const sb = norm(v.statusBanco);
      const unitStatus = v?.__unitStatus;
      const cppExecuted =
        ['tramite_legal_activado', 'escriturado_traspasado', 'vivienda_entregada'].includes(unitStatus) ||
        /DESEMBOLS|HIPOTECA|FORMALIZ|ESCRITUR/.test(sb);

      if (cppExecuted && hasIssuedCpp(v)) return 'Hipoteca ejecutada';
      if (unitStatus === 'con_cpp') return 'CPP activa';
      if (sb.includes('APROB')) return 'Aprobado · pendiente de CPP';
      if (sb.includes('COMITE') || sb.includes('COMITÉ')) return 'Comité';
      if (sb.includes('EVALU')) return 'Evaluación';
      if (sb.includes('PEND')) return 'Documentación pendiente';
      if (!clean(v.banco)) return 'Sin banco asignado';
      if (hasIssuedCpp(v)) return 'CPP emitida';
      if (!sb) return 'Sin estatus bancario';

      return clean(v.statusBanco) || 'Otros';
    };

    for (const v of soldVentas) {
      if (isCashSale(v)) continue;
      const label = bankStatusLabel(v);
      bankStatusMap.set(label, (bankStatusMap.get(label) || 0) + 1);
    }

    const bankStatus = Array.from(bankStatusMap.entries())
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count);

    const cppByBankMap = new Map();
    const cppAmountByBankMap = new Map();
    const cppCommitteeByBankMap = new Map();

    let cppDue30 = 0;
    let cppDue60 = 0;
    let cppDue90 = 0;
    let cppActive = 0;

    for (const v of soldVentas) {
      if (!hasClientSignal(v) && !hasBankSignal(v) && !hasCppSignal(v)) continue;

      const bank = clean(v.banco) || 'Sin banco';

      if (!isCashSale(v) && hasIssuedCpp(v)) {
        cppByBankMap.set(bank, (cppByBankMap.get(bank) || 0) + 1);

        const prev = cppAmountByBankMap.get(bank) || { bank, count: 0, amount: 0 };
        prev.count += 1;
        prev.amount += getCppAmount(v);
        cppAmountByBankMap.set(bank, prev);

      }

      if (isActiveCpp(v)) {
        cppActive++;

        const vt = toTime(getCppDueDate(v));
        const diff = vt ? vt - now : null;
        if (diff !== null && diff >= 0) {
          if (diff <= d30) cppDue30++;
          else if (diff <= d60) cppDue60++;
          else if (diff <= d90) cppDue90++;
        }
      }

      if (isCommitteeSignal(v)) {
        cppCommitteeByBankMap.set(bank, (cppCommitteeByBankMap.get(bank) || 0) + 1);
      }
    }

    const cppByBank = Array.from(cppByBankMap.entries())
      .map(([bank, count]) => ({
        bank,
        count,
        amount: cppAmountByBankMap.get(bank)?.amount || 0
      }))
      .sort((a, b) => b.count - a.count);

    const cppAmountByBank = Array.from(cppAmountByBankMap.values())
      .sort((a, b) => b.amount - a.amount);

    const purchaseModalityMap = new Map([
      ['Interés preferencial', { label: 'Interés preferencial', count: 0, amount: 0 }],
      ['Tasa libre', { label: 'Tasa libre', count: 0, amount: 0 }],
      ['Al contado', { label: 'Al contado', count: 0, amount: 0 }]
    ]);

    for (const v of soldVentas) {
      const label = clean(v.modalidadFinanciamiento);
      const item = purchaseModalityMap.get(label);
      if (!item) continue;
      item.count += 1;
      item.amount += getEffectivePrice(v, v.__unit);
    }

    const purchaseModality = Array.from(purchaseModalityMap.values());

    const cppCommitteeByBank = Array.from(cppCommitteeByBankMap.entries())
      .map(([bank, count]) => ({ bank, count }))
      .sort((a, b) => b.count - a.count);

    const customerSales = soldVentas.filter(v => hasClientSignal(v));
    const customerPeople = [];
    const hasSecondCustomerData = v => [
      v.cliente2PrimerNombre,
      v.cliente2SegundoNombre,
      v.cliente2PrimerApellido,
      v.cliente2SegundoApellido,
      v.cliente2Cedula,
      v.cliente2Celular,
      v.cliente2Correo,
      v.cliente2PerfilCliente,
      v.cliente2TipoEmpresa,
      v.cliente2Sexo,
      v.cliente2Profesion,
      v.cliente2EstadoCivil
    ].some(value => !!clean(value)) || toNum(v.cliente2IngresoMensual) > 0;
    for (const v of customerSales) {
      customerPeople.push({
        sex: v.sexo,
        employmentProfile: v.perfilCliente,
        companyType: v.tipoEmpresa,
        monthlyIncome: toNum(v.ingresoMensual)
      });

      if (hasSecondCustomerData(v)) {
        customerPeople.push({
          sex: v.cliente2Sexo,
          employmentProfile: v.cliente2PerfilCliente,
          companyType: v.cliente2TipoEmpresa,
          monthlyIncome: toNum(v.cliente2IngresoMensual)
        });
      }
    }

    const normalizeEmploymentProfile = value => {
      const text = norm(value);
      if (text.includes('INDEPEND') || text.includes('AUTONOM')) return 'Independiente / autónomo';
      if (text.includes('ASALARI') || text.includes('EMPLEAD')) return 'Asalariado';
      return clean(value) || 'Sin dato';
    };
    const normalizeCompanyType = value => {
      const text = norm(value);
      if (text.includes('PRIV')) return 'Privada';
      if (text.includes('GUB') || text.includes('PUBLIC') || text.includes('ESTATAL')) return 'Gubernamental';
      return clean(value) || 'Sin dato';
    };
    const normalizeSex = value => {
      const text = norm(value);
      if (['M', 'MASCULINO', 'HOMBRE'].includes(text)) return 'Hombre';
      if (['F', 'FEMENINO', 'MUJER'].includes(text)) return 'Mujer';
      return clean(value) || 'Sin dato';
    };
    const countCustomerValues = (items, valueFn) => {
      const map = new Map();
      for (const item of items) {
        const label = valueFn(item);
        map.set(label, (map.get(label) || 0) + 1);
      }
      return Array.from(map.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
    };

    const purchaseModeMap = new Map([
      ['Compra individual', 0],
      ['Compra conjunta', 0]
    ]);
    const captureChannelMap = new Map();
    for (const v of customerSales) {
      const purchaseMode = hasSecondCustomerData(v) ? 'Compra conjunta' : 'Compra individual';
      purchaseModeMap.set(purchaseMode, (purchaseModeMap.get(purchaseMode) || 0) + 1);

      const channel = captureChannelForVenta(v) || 'Sin dato';
      captureChannelMap.set(channel, (captureChannelMap.get(channel) || 0) + 1);
    }

    const incomeBands = [
      { label: 'Hasta B/. 1,000', min: 0, max: 1000, count: 0 },
      { label: 'B/. 1,001–1,500', min: 1000, max: 1500, count: 0 },
      { label: 'B/. 1,501–2,000', min: 1500, max: 2000, count: 0 },
      { label: 'B/. 2,001–3,000', min: 2000, max: 3000, count: 0 },
      { label: 'B/. 3,001–5,000', min: 3000, max: 5000, count: 0 },
      { label: 'Más de B/. 5,000', min: 5000, max: Infinity, count: 0 }
    ];
    const recordedIncomes = customerPeople
      .map(person => toNum(person.monthlyIncome))
      .filter(value => value > 0)
      .sort((a, b) => a - b);
    recordedIncomes.forEach(value => {
      const band = incomeBands.find(item => value > item.min && value <= item.max);
      if (band) band.count++;
    });
    const salesWithIncomeRecorded = customerSales.filter(v =>
      toNum(v.ingresoMensual) > 0 || toNum(v.cliente2IngresoMensual) > 0
    ).length;

    const customerReport = {
      totals: {
        sales: customerSales.length,
        people: customerPeople.length,
        incomesRecorded: recordedIncomes.length,
        salesWithIncomeRecorded,
        averageIncome: recordedIncomes.length
          ? recordedIncomes.reduce((sum, value) => sum + value, 0) / recordedIncomes.length
          : 0
      },
      companyType: countCustomerValues(customerPeople, person => normalizeCompanyType(person.companyType)),
      employmentProfile: countCustomerValues(customerPeople, person => normalizeEmploymentProfile(person.employmentProfile)),
      sex: countCustomerValues(customerPeople, person => normalizeSex(person.sex)),
      purchaseMode: Array.from(purchaseModeMap.entries()).map(([label, count]) => ({ label, count })),
      incomeBands: incomeBands.map(({ label, count }) => ({ label, count })),
      captureChannel: Array.from(captureChannelMap.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count)
    };

    const profMap = new Map();
    for (const v of soldVentas) {
      if (!/PROFORMA/.test(norm(v.statusBanco)) && !v.fechaEntregaProformaBanco && !v.fechaProforma) continue;
      const bank = clean(v.banco) || 'Sin banco';
      profMap.set(bank, (profMap.get(bank) || 0) + 1);
    }

    const proformasByBank = Array.from(profMap.entries())
      .map(([bank, count]) => ({ bank, count }))
      .sort((a, b) => b.count - a.count);

    const mortMap = new Map();
    let clientMortgages30d = 0;

    for (const v of soldVentas) {
      if (!hasClientSignal(v)) continue;
      if (!hasMortgageSignal(v)) continue;

      const bank = clean(v.banco) || 'Sin banco';
      const prev = mortMap.get(bank) || { count: 0, amount: 0 };

      prev.count += 1;
      prev.amount += getMortgageAmount(v, v.__unit);
      mortMap.set(bank, prev);

      const fd = v.updatedAt || v.fechaValorCPP || v.recibidoCPP || v.fechaContratoCliente;
      const ft = toTime(fd);
      if (ft && (now - ft) <= d30) clientMortgages30d++;
    }

    // La gráfica de hipotecas debe representar todas las operaciones con señal
    // de CPP, no solo las ya formalizadas o inscritas.
    const mortgagesByBank = cppAmountByBank.map(({ bank, count, amount }) => ({
      bank,
      count,
      amount
    }));

    const commercial = {
      inventoryByStatus: unitsByStatus,
      salesVsFallenByYear,
      salesByModel,
      clientProfile,
      companyType,
      bankStatus,
      cppAmountByBank,
      purchaseModality,
      cppCommitteeByBank,
      customerReport
    };

    // =========================
    // Legal / Jurídico
    // =========================
    const legalSold = soldVentas;

    const legalTotals = {
      contratosFirmados: legalSold.filter(v => !!v.contratoFirmado || !!v.fechaContratoCliente || !!v.fechaFirma).length,
      minutasLiberacion: legalSold.filter(v => hasText(v.mLiberacion) || isYes(v.mLiberacion)).length,
      minutasSegregacion: legalSold.filter(v => hasText(v.mSegregacion) || isYes(v.mSegregacion)).length,
      minutasPrestamo: legalSold.filter(v => hasText(v.mPrestamo) || isYes(v.mPrestamo)).length,
      protocolosCliente: legalSold.filter(v => !!v.protocoloFirmaCliente).length,
      protocolosBancoCliente: legalSold.filter(v => !!v.firmaProtocoloBancoCliente).length,
      protocolosBanco: legalSold.filter(v => !!v.protocoloFirmaRLBancoInter).length,
      escriturasInscritas: legalSold.filter(v => !!v.fechaInscripcion).length,
      fincasSegregadas: legalSold.filter(v => hasText(v.numeroFinca)).length
    };

    const legalYesNo = (field) => {
      const yes = legalSold.filter(v => hasText(v[field]) || v[field] === true).length;
      const no = Math.max(legalSold.length - yes, 0);
      return [
        { status: 'Sí', count: yes },
        { status: 'No', count: no }
      ];
    };

    const protocolByBankMap = new Map();
    for (const v of legalSold) {
      const bank = clean(v.banco) || 'Sin banco';
      const prev = protocolByBankMap.get(bank) || {
        bank,
        cliente: 0,
        bancoCliente: 0,
        bancoInterino: 0
      };

      if (v.protocoloFirmaCliente) prev.cliente++;
      if (v.firmaProtocoloBancoCliente) prev.bancoCliente++;
      if (v.protocoloFirmaRLBancoInter) prev.bancoInterino++;

      protocolByBankMap.set(bank, prev);
    }

    const legalMilestones = [
      { key: 'cpp', label: 'CPP', shortLabel: 'CPP' },
      { key: 'contract', label: 'Contrato de compraventa', shortLabel: 'Contrato' },
      { key: 'occupancyPermit', label: 'Permiso de ocupación', shortLabel: 'P. ocupación' },
      { key: 'appraisal', label: 'Avalúo', shortLabel: 'Avalúo' },
      { key: 'releaseMinute', label: 'Minuta de liberación', shortLabel: 'M. liberación' },
      { key: 'segregationMinute', label: 'Minuta de segregación / venta', shortLabel: 'M. venta' },
      { key: 'mortgageMinute', label: 'Minuta de préstamo / hipoteca', shortLabel: 'M. hipoteca' },
      { key: 'protocol', label: 'Firma de protocolo', shortLabel: 'Protocolo' },
      { key: 'clearance', label: 'Paz y salvo', shortLabel: 'Paz y salvo' },
      { key: 'taxes', label: 'Pago de impuestos', shortLabel: 'Impuestos' },
      { key: 'notary', label: 'Cierre notarial / firma de escritura', shortLabel: 'Notaría' },
      { key: 'registryEntry', label: 'Entrada al Registro Público', shortLabel: 'Entrada RP' },
      { key: 'registration', label: 'Inscripción en Registro Público', shortLabel: 'Inscripción' },
      { key: 'disbursement', label: 'Desembolso / cobro de CPP', shortLabel: 'Desembolso' },
      { key: 'handover', label: 'Entrega de vivienda', shortLabel: 'Entrega' }
    ];

    const legalStep = (status = 'pending', detail = '', date = null) => ({
      status,
      detail: clean(detail),
      date: date || null
    });
    const legalTextStep = (value, date = null) => {
      const text = clean(value);
      const normalized = norm(text);
      if (/NO APLICA|N\/A|NO APLICABLE/.test(normalized)) return legalStep('not_applicable', text, date);
      if (date || /LISTA|FIRMAD|COMPLET|APROBAD|REALIZAD|FINALIZAD|ENTREGAD|^SI$|^OK$/.test(normalized)) {
        return legalStep('completed', text, date);
      }
      if (text) return legalStep('in_progress', text, date);
      return legalStep('pending');
    };
    const legalBooleanStep = (done, date = null, inProgress = false, detail = '') => {
      if (done || date) return legalStep('completed', detail, date);
      if (inProgress) return legalStep('in_progress', detail);
      return legalStep('pending');
    };

    const legalProgressByUnit = legalSold.map(v => {
      const unit = v.__unit || {};
      const isCash = norm(v.banco).includes('CONTADO');
      const cppDetail = clean(v.estatusCPP || v.statusBanco);
      const cppComplete = !!clean(v.numCPP) || !!v.recibidoCPP || !!v.fechaValorCPP || /RECIBID/.test(norm(cppDetail));
      const contractDate = v.fechaContratoCliente || v.fechaFirma || null;
      const contractComplete = !!v.contratoFirmado || !!contractDate || /FIRMAD|COMPLET/.test(norm(v.estatusContrato));
      const appraisalStep = legalTextStep(v.avaluoRealizado, v.fechaAvaluo || null);
      if (appraisalStep.status === 'pending' && v.solicitudAvaluo) {
        appraisalStep.status = 'in_progress';
        appraisalStep.detail = 'Avalúo solicitado';
        appraisalStep.date = v.solicitudAvaluo;
      }

      const protocolClient = !!v.protocoloFirmaCliente || !!v.fechaProtocoloFirmaCliente;
      const protocolPromoter = !!v.protocoloFirmaPromotora || !!v.fechaProtocoloFirmaPromotora;
      const protocolBank = !!v.firmaProtocoloBancoCliente || !!v.fechaProtocoloFirmaBancoCliente ||
        !!v.protocoloFirmaRLBancoInter || !!v.fechaProtocoloFirmaBancoInterino;
      const protocolAny = protocolClient || protocolPromoter || protocolBank || !!v.fechaEntregaBanco || !!v.fechaEntregaProtocoloBancoCli;
      const protocolComplete = protocolClient && protocolPromoter && (isCash || protocolBank);
      const protocolParts = [
        protocolClient ? 'cliente' : '',
        protocolPromoter ? 'promotora' : '',
        protocolBank ? 'banco' : ''
      ].filter(Boolean);

      const customerPayments = customerPaymentSummary(v);
      const unitLabel = clean(unit.code) ||
        [clean(unit.manzana), clean(unit.lote)].filter(Boolean).join('-') ||
        [clean(unit.torre), clean(unit.nivel)].filter(Boolean).join(' · ') ||
        `Unidad ${String(unit._id || v.unitId || '').slice(-6)}`;
      const clientName = clean(v.clienteNombre) ||
        [v.primerNombre, v.segundoNombre, v.primerApellido, v.segundoApellido].map(clean).filter(Boolean).join(' ');

      return {
        unitId: String(unit._id || v.unitId || ''),
        saleId: String(v._id || ''),
        unit: unitLabel,
        client: clientName,
        bank: clean(v.banco) || 'Sin banco',
        phase: clean(unit.etapa),
        tower: clean(unit.torre),
        milestones: {
          cpp: isCash
            ? legalStep('not_applicable', 'Venta al contado')
            : legalBooleanStep(cppComplete, v.fechaValorCPP || v.recibidoCPP || null, !!cppDetail, cppDetail || clean(v.numCPP)),
          contract: legalBooleanStep(
            contractComplete,
            contractDate,
            !!clean(v.estatusContrato) || !!v.fechaActivacionTramite,
            clean(v.estatusContrato)
          ),
          occupancyPermit: legalBooleanStep(
            !!v.permisoOcupacion || !!v.fechaEmisionPermisoOcupacion || !!clean(v.permisoOcupacionNum),
            v.fechaEmisionPermisoOcupacion || null,
            false,
            clean(v.permisoOcupacionNum)
          ),
          appraisal: isCash ? legalStep('not_applicable', 'Venta al contado') : appraisalStep,
          releaseMinute: legalTextStep(v.mLiberacion),
          segregationMinute: legalTextStep(v.mSegregacion),
          mortgageMinute: isCash ? legalStep('not_applicable', 'Venta al contado') : legalTextStep(v.mPrestamo),
          protocol: protocolComplete
            ? legalStep(
                'completed',
                protocolParts.length ? `Firmado por ${protocolParts.join(', ')}` : '',
                v.fechaProtocoloFirmaBancoCliente || v.fechaProtocoloFirmaBancoInterino || v.fechaProtocoloFirmaPromotora || v.fechaProtocoloFirmaCliente || null
              )
            : protocolAny
              ? legalStep(
                  'in_progress',
                  protocolParts.length ? `Firmado por ${protocolParts.join(', ')}` : 'Protocolo en trámite',
                  v.fechaProtocoloFirmaBancoCliente || v.fechaProtocoloFirmaBancoInterino || v.fechaProtocoloFirmaPromotora || v.fechaProtocoloFirmaCliente || null
                )
              : legalStep('pending'),
          clearance: customerPayments.clearanceStatus === 'not_applicable'
            ? legalStep('not_applicable', 'Sin abonos requeridos')
            : legalStep(
                customerPayments.clearanceStatus,
                customerPayments.clearanceStatus === 'completed'
                  ? 'Abonos del cliente pagados'
                  : `Saldo pendiente ${formatProjectMoney(customerPayments.requiredBalance, project.currency || 'PAB')}`
              ),
          taxes: legalBooleanStep(!!v.pagoImpuestos, v.fechaPagoImpuesto || null),
          notary: legalBooleanStep(!!v.cierreNotaria, v.fechaCierreEscritura || v.fechaFirma || null),
          registryEntry: legalBooleanStep(!!v.ingresoRP, v.fechaIngresoRP || null),
          registration: legalBooleanStep(false, v.fechaInscripcion || null),
          disbursement: legalBooleanStep(
            !!v.fechaDesembolso || !!v.fechaRecibidoCheque,
            v.fechaDesembolso || v.fechaRecibidoCheque || null,
            !!v.solicitudDesembolso,
            v.solicitudDesembolso ? 'Desembolso solicitado' : ''
          ),
          handover: legalBooleanStep(
            !!v.fechaEntregaVivienda || /ENTREG/.test(norm(v.entregaCasa)),
            v.fechaEntregaVivienda || null,
            !!clean(v.entregaCasa),
            clean(v.entregaCasa)
          )
        }
      };
    }).sort((a, b) =>
      [a.phase, a.tower, a.unit].join('|').localeCompare([b.phase, b.tower, b.unit].join('|'), 'es', { numeric: true })
    );

    const legal = {
      totals: legalTotals,
      minutasLiberacion: legalYesNo('mLiberacion'),
      minutasSegregacion: legalYesNo('mSegregacion'),
      minutasPrestamo: legalYesNo('mPrestamo'),
      protocolByBank: Array.from(protocolByBankMap.values()),
      milestones: legalMilestones,
      progressByUnit: legalProgressByUnit
    };

    // =========================
    // Técnico
    // =========================
    const constructionStatusMap = new Map();
    const constructionPhaseMap = new Map();
    const constructionModelMap = new Map();
    const constructionRangeMap = new Map([
      ['0%', 0],
      ['1%-33%', 0],
      ['34%-66%', 0],
      ['67%-99%', 0],
      ['100%', 0]
    ]);

    const technicalUnits = reportingUnits;

    for (const u of technicalUnits) {
      const venta = ventas.find(v => String(v.unitId) === String(u._id)) || null;

      const estatusConstruccion =
        clean(venta?.estatusConstruccion) ||
        clean(venta?.faseConstruccion) ||
        clean(u?.estatusConstruccion) ||
        clean(u?.faseConstruccion) ||
        (venta?.enConstruccion ? 'En construcción' : '');

      const model = clean(u?.modelo) || 'Sin modelo';

      if (estatusConstruccion) {
        constructionStatusMap.set(estatusConstruccion, (constructionStatusMap.get(estatusConstruccion) || 0) + 1);
        constructionPhaseMap.set(estatusConstruccion, (constructionPhaseMap.get(estatusConstruccion) || 0) + 1);
      }

      if (venta?.enConstruccion || estatusConstruccion) {
        constructionModelMap.set(model, (constructionModelMap.get(model) || 0) + 1);
      }

      const pct = toNum(u?.avanceConstruccionPct ?? venta?.avanceConstruccionPct ?? 0);
      let range = '0%';
      if (pct >= 100) range = '100%';
      else if (pct >= 67) range = '67%-99%';
      else if (pct >= 34) range = '34%-66%';
      else if (pct >= 1) range = '1%-33%';

      constructionRangeMap.set(range, (constructionRangeMap.get(range) || 0) + 1);
    }

    const technical = {
      constructionStatus: Array.from(constructionStatusMap.entries()).map(([status, count]) => ({ status, count })),
      constructionPhase: Array.from(constructionPhaseMap.entries()).map(([phase, count]) => ({ phase, count })),
      modelsInConstruction: Array.from(constructionModelMap.entries()).map(([model, count]) => ({ model, count })),
      constructionProgressRanges: Array.from(constructionRangeMap.entries()).map(([range, count]) => ({ range, count })),
      permitsTotals: {
        construction: ventas.filter(v => !!v.permisoConstruccionMunicipal || hasText(v.permisoConstruccionNum)).length,
        occupation: ventas.filter(v => !!v.permisoOcupacion || hasText(v.permisoOcupacionNum)).length
      }
    };

    // =========================
    // Permisos por institución
    // =========================
    const byInst = {};
    const permitItems = Array.isArray(permits?.items) ? permits.items : [];

    for (const it of permitItems) {
      const inst = clean(it.institution) || 'N/D';
      const st = norm(it.status);

      byInst[inst] ||= { institution: inst, approved: 0, inProcess: 0, pending: 0, rejected: 0 };

      if (st === 'APPROVED' || st === 'APROBADO' || /APROB/.test(st)) {
        byInst[inst].approved++;
      } else if (st.includes('RECHAZ')) {
        byInst[inst].rejected++;
      } else if (
        st === 'IN_PROCESS' ||
        st === 'EN_TRAMITE' ||
        st === 'EN TRAMITE' ||
        st === 'TRAMITE' ||
        /TRAM|PROC|EN PROCESO/.test(st)
      ) {
        byInst[inst].inProcess++;
      } else {
        byInst[inst].pending++;
      }
    }

    const permitsByInstitution = Object.values(byInst)
      .sort((a, b) =>
        (b.approved + b.inProcess + b.pending + b.rejected) -
        (a.approved + a.inProcess + a.pending + a.rejected)
      );

    // =========================
    // Financiero
    // =========================
    const creditLines = Array.isArray(project?.creditLines)
      ? project.creditLines
      : [];

    const normalizedCreditLines = creditLines.map(line => {
      const approvedAmount = toNum(line.approvedAmount);
      const disbursedAmount = toNum(line.disbursedAmount);
      const amortizedAmount = toNum(line.amortizedAmount);
      const debt = Math.max(disbursedAmount - amortizedAmount, 0);

      return {
        name: clean(line.name) || 'Línea financiera',
        approvedAmount,
        disbursedAmount,
        amortizedAmount,
        debt
      };
    });

    const summaryPhases = Array.isArray(financeDoc?.phases) ? financeDoc.phases : [];
    const summaryPhaseNames = new Map(summaryPhases.map(phase => [String(phase._id), clean(phase.name) || 'Fase']));
    const legacyPhaseName = clean(summaryPhases[0]?.name) || '';
    const summaryFinanceLoanLines = Array.isArray(financeDoc?.loanLines)
      ? financeDoc.loanLines.map((line, idx) => {
          const entriesSource = Array.isArray(line.entries) && line.entries.length ? line.entries : [line];
          const entries = entriesSource.map((entry, entryIdx) => {
            const requestedDisbursementAmount = toNum(entry.disbursementAmount);
            const disbursementAmount = entry?.entryType === 'disbursement' && entry?.paymentStatus === 'pending'
              ? 0
              : requestedDisbursementAmount;
            const amortizedAmount = toNum(entry.amortizedAmount);
            const interestAmount = toNum(entry.interestAmount);
            return {
              id: String(entry._id || `${line._id || idx}-${entryIdx}`),
              disbursementDate: entry.disbursementDate || null,
              loanNumber: clean(entry.loanNumber) || '',
              disbursementAmount,
              requestedDisbursementAmount,
              maturityDate: entry.maturityDate || null,
              amortizedAmount,
              interestAmount,
              balance: Math.max(0, disbursementAmount - amortizedAmount),
              notes: clean(entry.notes) || ''
            };
          });
          const disbursementAmount = entries.reduce((a, e) => a + toNum(e.disbursementAmount), 0);
          const manualAmortized = entries.reduce((a, e) => a + toNum(e.amortizedAmount), 0);
          const interestPaid = entries.reduce((a, e) => a + toNum(e.interestAmount), 0);
          return {
            id: String(line._id || idx),
            name: clean(line.name) || `Linea ${idx + 1}`,
            phaseId: line.phaseId ? String(line.phaseId) : '',
            phaseName: clean(line.phaseName) || summaryPhaseNames.get(String(line.phaseId || '')) || legacyPhaseName,
            entries,
            disbursementAmount,
            manualAmortized,
            interestPaid,
            allocatedAmortized: 0,
            amortizedAmount: manualAmortized,
            totalRecovered: manualAmortized,
            totalPaidToBank: manualAmortized + interestPaid,
            debt: Math.max(0, disbursementAmount - manualAmortized),
            balanceAfterSales: Math.max(0, disbursementAmount - manualAmortized)
          };
        })
      : [];

    const summaryAllocationsByLine = new Map();
    const summaryUnitAmortizations = Array.isArray(financeDoc?.unitAmortizations)
      ? financeDoc.unitAmortizations
      : [];

    for (const unit of summaryUnitAmortizations) {
      let allocations = Array.isArray(unit.allocations) ? unit.allocations : [];
      if (!allocations.length && (toNum(unit.amortizationLine1) || toNum(unit.amortizationLine2))) {
        allocations = [
          summaryFinanceLoanLines[0] ? { loanLineId: summaryFinanceLoanLines[0].id, loanLineName: summaryFinanceLoanLines[0].name, amount: unit.amortizationLine1 } : null,
          summaryFinanceLoanLines[1] ? { loanLineId: summaryFinanceLoanLines[1].id, loanLineName: summaryFinanceLoanLines[1].name, amount: unit.amortizationLine2 } : null
        ].filter(Boolean);
      }

      for (const allocation of allocations) {
        const amount = toNum(allocation.amount);
        if (!amount) continue;
        const key = String(allocation.loanLineId || '') || clean(allocation.loanLineName) || '';
        if (!key) continue;
        summaryAllocationsByLine.set(key, toNum(summaryAllocationsByLine.get(key)) + amount);
      }
    }

    for (const [idx, line] of summaryFinanceLoanLines.entries()) {
      const allocatedAmortized = [
        line.id,
        line.name,
        `Linea ${idx + 1}`
      ].reduce((acc, key) => acc + toNum(summaryAllocationsByLine.get(String(key))), 0);

      line.allocatedAmortized = allocatedAmortized;
      line.totalRecovered = toNum(line.manualAmortized) + allocatedAmortized;
      line.totalPaidToBank = line.totalRecovered + toNum(line.interestPaid);
      line.amortizedAmount = line.totalRecovered;
      line.debt = Math.max(0, toNum(line.disbursementAmount) - line.totalRecovered);
      line.balanceAfterSales = line.debt;
    }

    const sharedFinanceControl = buildFinanceControlSummary(financeDoc || {}, project);
    const sharedFinanceTotals = sharedFinanceControl.totals || {};
    const activeCreditLines = summaryFinanceLoanLines.length ? summaryFinanceLoanLines : normalizedCreditLines;
    const totalDebt = activeCreditLines.reduce((a, x) => a + toNum(x.debt), 0);
    const hasFinanceControlLines = sharedFinanceControl.loanLines?.length > 0;
    const financeTotals = hasFinanceControlLines
      ? {
          budgetApproved: toNum(sharedFinanceTotals.budgetApproved),
          loanApproved: toNum(sharedFinanceTotals.loanApproved),
          disbursed: toNum(sharedFinanceTotals.totalDisbursed),
          manualAmortized: toNum(sharedFinanceTotals.totalManualAmortized),
          allocatedAmortized: toNum(sharedFinanceTotals.totalAllocatedAmortized),
          amortized: toNum(sharedFinanceTotals.totalAmortized),
          interestPaid: toNum(sharedFinanceTotals.totalInterestPaid),
          totalPaidToBank: toNum(sharedFinanceTotals.totalPaidToBank),
          debt: toNum(sharedFinanceTotals.currentDebtBalance),
          checkAmountTotal: toNum(sharedFinanceTotals.checkAmountTotal),
          promoterTotal: toNum(sharedFinanceTotals.promoterTotal)
        }
      : {
          budgetApproved: toNum(sharedFinanceTotals.budgetApproved),
          loanApproved: toNum(sharedFinanceTotals.loanApproved),
          disbursed: normalizedCreditLines.length
            ? normalizedCreditLines.reduce((a, x) => a + toNum(x.disbursedAmount), 0)
            : toNum(project.loanDisbursed),
          manualAmortized: normalizedCreditLines.reduce((a, x) => a + toNum(x.amortizedAmount), 0),
          allocatedAmortized: 0,
          amortized: normalizedCreditLines.reduce((a, x) => a + toNum(x.amortizedAmount), 0),
          interestPaid: 0,
          totalPaidToBank: normalizedCreditLines.reduce((a, x) => a + toNum(x.amortizedAmount), 0),
          debt: totalDebt,
          checkAmountTotal: 0,
          promoterTotal: 0
        };

    const customerReceiptTotals = soldVentas.reduce((totals, venta) => {
      const recipients = customerPaymentRecipientTotals(venta);
      totals.bank += recipients.bank;
      totals.promoter += recipients.promoter;
      return totals;
    }, { bank: 0, promoter: 0 });
    financeTotals.totalPaidToBank += customerReceiptTotals.bank;
    financeTotals.promoterTotal += customerReceiptTotals.promoter;
    financeTotals.customerPaidToBank = customerReceiptTotals.bank;
    financeTotals.customerPaidToPromoter = customerReceiptTotals.promoter;

    const collectionSalesByUnit = new Map(
      ventas.map(venta => [String(venta.unitId || venta.__unit?._id || ''), venta])
    );
    const collectionCoverage = buildProjectCollectionCoverage({
      units,
      salesByUnit: collectionSalesByUnit,
      totalDebt: financeTotals.debt,
      getStatus: unit => getUnitStatus(unit)
    });

    const cppVigenteAmount = soldVentas
      .filter(v => ['reservado', 'con_cpp', 'tramite_legal_activado'].includes(v.__unitStatus))
      .filter(v => !isCashSale(v) && hasIssuedCpp(v))
      .reduce((a, v) => a + getCppAmount(v), 0);

    const cppTramiteAmount = soldVentas
      .filter(v => {
        const sb = norm(v.statusBanco);
        return !hasCppSignal(v) && (
          sb.includes('COMITE') ||
          sb.includes('COMITÉ') ||
          sb.includes('EVALU') ||
          sb.includes('TRAM') ||
          sb.includes('PEND') ||
          sb.includes('APROB')
        );
      })
      .reduce((a, v) => a + getMortgageAmount(v, v.__unit), 0);

    const financial = {
      creditLines: activeCreditLines,
      financeControl: {
        loanLines: summaryFinanceLoanLines,
        unitAmortizations: summaryUnitAmortizations,
        totals: financeTotals
      },
      totals: financeTotals,
      collectionCoverage,
      cppCoverage: {
        cppVigenteAmount,
        cppTramiteAmount,
        totalDebt,
        coverageCppVigentePct: totalDebt ? Math.round((cppVigenteAmount / totalDebt) * 10000) / 100 : 0,
        coverageCppTramitePct: totalDebt ? Math.round((cppTramiteAmount / totalDebt) * 10000) / 100 : 0
      }
    };

    // =========================
    // KPIs resumen
    // =========================
    const vals = soldVentas
      .map(v => getEffectivePrice(v, v.__unit))
      .filter(n => n > 0);

    const avgTicket = vals.length
      ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)
      : 0;

    // Las unidades sin precio se estiman con la media de las unidades que sí
    // tienen precio. El desglose permite distinguir datos reales y estimados.
    const inventoryEstimate = estimateProjectSales(project, reportingUnits.map(u => {
      const venta = ventas.find(item => String(item.unitId) === String(u._id));
      return { precioVenta: toNum(venta?.precioVenta) };
    }));
    const inventoryValue = inventoryEstimate.totalValue;

    const soldValue = soldVentas.reduce((sum, venta) => (
      sum + toNum(getEffectivePrice(venta, venta.__unit))
    ), 0);
    const soldValuePct = inventoryValue > 0
      ? Math.round((soldValue / inventoryValue) * 10000) / 100
      : 0;

    const absorption3m = (() => {
      const cutoff = now - 90 * 24 * 3600 * 1000;
      const n = soldVentas.filter(v => {
        const t = toTime(v.fechaContratoCliente);
        return t && t >= cutoff;
      }).length;
      return +(n / 3).toFixed(1);
    })();

    const permitsTotal = permitsByInstitution.reduce((a, b) =>
      a + toNum(b.approved) + toNum(b.inProcess) + toNum(b.pending) + toNum(b.rejected), 0);

    const permitsApproved = permitsByInstitution.reduce((a, b) => a + toNum(b.approved), 0);

    const kpis = {
      progressPct: progressByPhase.length
        ? Math.round(progressByPhase.reduce((a, b) => a + b.pct, 0) / progressByPhase.length)
        : 0,
      units: U,
      absorption3m,
      avgTicket,
      inventoryValue,
      inventoryKnownValue: inventoryEstimate.knownValue,
      inventoryAverageKnownPrice: inventoryEstimate.averagePrice,
      inventoryEstimatedUnitCount: inventoryEstimate.estimatedUnitCount,
      soldValue,
      soldValuePct,
      loan: {
        approved: financeTotals.loanApproved,
        disbursed: financeTotals.disbursed,
        pct: financeTotals.loanApproved
          ? Math.round(100 * financeTotals.disbursed / financeTotals.loanApproved)
          : 0
      },
      cpp: { active: cppActive, due30: cppDue30, due60: cppDue60, due90: cppDue90 },
      permits: {
        approved: permitsApproved,
        inProcess: permitsByInstitution.reduce((a, b) => a + toNum(b.inProcess), 0),
        pending: permitsByInstitution.reduce((a, b) => a + toNum(b.pending), 0),
        rejected: permitsByInstitution.reduce((a, b) => a + toNum(b.rejected), 0),
        pct: permitsTotal ? Math.round((permitsApproved / permitsTotal) * 100) : 0
      },
      appraisal: { avg: 0, min: 0, max: 0 },
      clientMortgages30d
    };

    // =========================
    // Desembolsos plan vs real
    // =========================
    const disbursements = { planCum: [], realCum: [] };

    // =========================
    // Alertas
    // =========================
    const expiries = [];
    const resolvedExpiryKeys = resolvedExpiryAlertKeys(project);

    for (const v of soldVentas) {
      if (!hasCppSignal(v)) continue;

      const d = getCppDueDate(v);
      const dt = toTime(d);
      if (!dt) continue;
      const sourceId = String(v?._id || v?.unitId || '');
      if (isExpiryAlertResolved(resolvedExpiryKeys, 'cpp', sourceId, d)) continue;

      const diff = dt - now;
      if (diff <= d90) {
        expiries.push({
          type: 'CPP',
          name: `${clean(v.numCPP) || 'CPP'} — ${clean(v.banco) || ''}`,
          bank: clean(v.banco) || '',
          due: d
        });
      }
    }

    for (const d of (documents || [])) {
      if (!d.expiryDate) continue;

      const st = String(d.status || 'ACTIVE').toUpperCase();
      if (st !== 'ACTIVE') continue;

      const t = new Date(d.expiryDate).getTime() - now;
      if (t <= d90) {
        expiries.push({
          type: 'Documento',
          name: d.originalname || d.name || 'Documento',
          due: d.expiryDate,
          status: st,
          docId: d._id
        });
      }
    }

    for (const policy of (project.technicalData?.insurancePolicies || [])) {
      if (!policy.expiryDate) continue;
      const sourceId = String(policy._id || policy.policyNumber || 'policy');
      if (isExpiryAlertResolved(resolvedExpiryKeys, 'insurance_policy', sourceId, policy.expiryDate)) continue;
      const diff = new Date(policy.expiryDate).getTime() - now;
      if (diff <= d30) expiries.push({
        type: 'Póliza',
        name: `${policy.type || 'CAR'}${policy.policyNumber ? ` — ${policy.policyNumber}` : ''}`,
        due: policy.expiryDate,
        bank: policy.bank || '',
        endorsedToBank: policy.endorsedToBank === true,
        policyId: policy._id
      });
    }

    const financeAllocationsByLine = new Map();
    for (const unitFinance of (financeDoc?.unitAmortizations || [])) {
      for (const allocation of (unitFinance.allocations || [])) {
        const key = String(allocation.loanLineId || allocation.loanLineName || '');
        if (!key) continue;
        financeAllocationsByLine.set(key, toNum(financeAllocationsByLine.get(key)) + toNum(allocation.amount));
      }
    }

    for (const line of (financeDoc?.loanLines || [])) {
      const entries = Array.isArray(line.entries) && line.entries.length ? line.entries : [line];
      const disbursed = entries.reduce((acc, entry) => (
        entry?.entryType === 'disbursement' && entry?.paymentStatus === 'pending'
          ? acc
          : acc + toNum(entry?.disbursementAmount)
      ), 0);
      const manualAmortized = entries.reduce((acc, entry) => acc + toNum(entry?.amortizedAmount), 0);
      const allocatedAmortized = [String(line._id || ''), String(line.name || '')]
        .reduce((acc, key) => acc + toNum(financeAllocationsByLine.get(key)), 0);
      const lineBalance = Math.max(0, disbursed - manualAmortized - allocatedAmortized);
      if (lineBalance <= 0) continue;

      for (const entry of entries) {
        if (entry?.entryType === 'disbursement' && entry?.paymentStatus === 'pending') continue;
        if (!entry?.maturityDate || toNum(entry?.disbursementAmount) <= 0) continue;
        const sourceId = String(entry?._id || line?._id || '');
        if (isExpiryAlertResolved(resolvedExpiryKeys, 'credit_line', sourceId, entry.maturityDate)) continue;
        const dueTime = new Date(entry.maturityDate).getTime();
        if (!Number.isFinite(dueTime)) continue;
        const diff = dueTime - now;
        if (diff <= d120) {
          expiries.push({
            type: 'Linea credito',
            name: `${line.name || 'Linea'}${entry.loanNumber ? ` — ${entry.loanNumber}` : ''}`,
            due: entry.maturityDate,
            balance: lineBalance,
            daysLeft: Math.ceil(diff / (24 * 3600 * 1000))
          });
        }
      }
    }

    expiries.sort((a, b) => new Date(a.due) - new Date(b.due));

    const notes = [];

    if (kpis.loan.approved && kpis.loan.disbursed < kpis.loan.approved) {
      notes.push(`Desembolsos al ${kpis.loan.pct}% del plan.`);
    }

    if (kpis.cpp.due30) {
      notes.push(`${kpis.cpp.due30} CPP vencen ≤30 días.`);
    }

    if (financial.cppCoverage.totalDebt && financial.cppCoverage.cppVigenteAmount < financial.cppCoverage.totalDebt) {
      notes.push(`Los CPP vigentes cubren el ${financial.cppCoverage.coverageCppVigentePct}% de la deuda bancaria pendiente.`);
    }

    if (!notes.length) notes.push('Sin riesgos destacados.');

    const today = new Date();

    const daysTo = (d) => {
      if (!d) return null;
      const dt = new Date(d);
      if (isNaN(dt.getTime())) return null;
      return Math.ceil((dt.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    };

    const sevBucket = (diffDays) => {
      if (diffDays === null) return 'Baja';
      if (diffDays <= 7) return 'Alta';
      if (diffDays <= 30) return 'Media';
      return 'Baja';
    };

    const bySeverityCount = { Alta: 0, Media: 0, Baja: 0 };

    for (const e of expiries) {
      const diff = daysTo(e.due);
      const sev = sevBucket(diff);
      bySeverityCount[sev] = (bySeverityCount[sev] || 0) + 1;
    }

    const alertsBySeverity = [
      { severity: 'Alta', count: bySeverityCount.Alta || 0 },
      { severity: 'Media', count: bySeverityCount.Media || 0 },
      { severity: 'Baja', count: bySeverityCount.Baja || 0 }
    ];

    const delaysMap = new Map();

    for (const e of expiries) {
      const diff = daysTo(e.due);
      if (diff !== null && diff <= 0) {
        const stage = e.type || 'Otros';
        delaysMap.set(stage, (delaysMap.get(stage) || 0) + 1);
      }
    }

    const delaysByStage = Array.from(delaysMap.entries())
      .map(([stage, count]) => ({ stage, count }))
      .sort((a, b) => b.count - a.count);

    kpis.delaysByStage = delaysByStage;

    // =========================
    // Header KPIs
    // =========================
    const projectUnitsTotal = Number(project.unitsTotal || 0);
    const projectUnitsSold = Number(project.unitsSold || 0);

    const soldLikePortfolio = reportingUnits.reduce((n, u) => {
      return n + (isSoldLikeStatus(getUnitStatus(u)) ? 1 : 0);
    }, 0);

    const headerKpis = {
      unitsTotal: reportPeriod ? U.total : (projectUnitsTotal > 0 ? projectUnitsTotal : U.total),
      unitsSold: reportPeriod ? U.sold : (projectUnitsSold > 0 ? projectUnitsSold : soldLikePortfolio)
    };

    const projectHeader = {
      name: project.name,
      description: project.description,
      status: project.status || 'EN_CURSO',
      projectType: project.projectType || '',
      tipoProyecto: project.projectType || '',
      promoters: projectPromoters.map(promoterPublicShape).filter(Boolean),
      promoterName: primaryPromoter?.name || primaryPromoter?.email || project.legalData?.promoterName || '',
      promoterCompanyName: project.legalData?.promoterLegalName || primaryPromoter?.promoterProfile?.companyName || '',
      promoterCategory: primaryPromoter?.promoterCategory || 'No definido',
      promoterType: primaryPromoter?.promoterProfile?.promoterType || 'No definido',
      promoterProfile: primaryPromoter?.promoterProfile || null,
      legalData: project.legalData || {},
      coverImage: project.coverImage || null,
      logoImage: project.logoImage || null,
      updatedAt: project.updatedAt,
      loanApproved: financeTotals.loanApproved,
      loanDisbursed: financeTotals.disbursed,
      budgetApproved: financeTotals.budgetApproved,
      budgetSpent: project.budgetSpent || 0,
      unitsTotal: headerKpis.unitsTotal,
      unitsSold: headerKpis.unitsSold
    };

    res.json({
      project: projectHeader,
      headerKpis,
      kpis,

      // Orden Bank73 / Gesproban
      commercial,
      legal,
      technical,
      financial,

      // Datasets existentes que ya usa el front
      progressByPhase,
      finance: { phases: financePhases },
      permitsByInstitution,
      cppByBank,
      proformasByBank,
      unitsByStatus,
      salesMonthly,
      disbursements,
      mortgagesByBank,
      alerts: { expiries, notes, bySeverity: alertsBySeverity },
      beforeAfter: [],
      reportPeriod: reportPeriod ? { from: reportPeriod.from, to: reportPeriod.to, label: reportPeriod.label } : null,
      periodActivity,
      periodComparison
    });

  } catch (e) {
    console.error('[GET /projects/:id/summary]', e);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// ==============================
// EXPORT RESUMEN (PDF / XLSX / PPTX)
// POST /api/projects/:id/summary/export
// body: { format:'pdf'|'xlsx'|'pptx', charts?: { [key]: 'data:image/png;base64,...' } }
// ==============================
router.post('/:id/summary/export', requireProjectAccess(), async (req, res) => {
  try {
    const { id } = req.params;
    const tenantKey = req.tenantKey;
    const reportPeriod = parseReportPeriod(req.body?.reportPeriod || {});

    const format = String(req.body?.format || 'pdf').toLowerCase();
    if (!['pdf', 'xlsx', 'pptx'].includes(format)) {
      return res.status(400).json({ error: 'format inválido (usa pdf, xlsx o pptx)' });
    }

    const project = await Project.findOne({ _id: id, tenantKey }).lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    const exportPromoterIds = Array.isArray(project.assignedPromoters) ? project.assignedPromoters : [];
    const exportProjectPromoters = exportPromoterIds.length
      ? await User.find(
          { tenantKey, _id: { $in: exportPromoterIds } },
          { password: 0 }
        ).lean()
      : [];
    const exportPrimaryPromoter = exportProjectPromoters[0] || null;

    let [checklists, documents, ventasRaw, units, permits, financeDocument] = await Promise.all([
      ProjectChecklist.find({
        projectId: new mongoose.Types.ObjectId(id),
        $or: [{ tenantKey }, { tenantKey: { $exists: false } }]
      }).lean(),

      Document.find({ tenantKey, projectId: id }).sort({ createdAt: -1 }).lean(),

      Venta.find({ tenantKey, projectId: id }).lean(),

      Unit.find({ tenantKey, projectId: id, deletedAt: null })
        .populate('clienteId')
        .populate('folderId')
        .sort({ folderId: 1, folderOrder: 1, etapa: 1, torre: 1, nivel: 1, manzana: 1, lote: 1 })
        .lean(),

      (async () => {
        try {
          return await ProjectPermit.findOne({ tenantKey, projectId: id }).lean();
        } catch {
          return null;
        }
      })(),

      ProjectFinance.findOne({ project: id, tenantKey }).lean()
    ]);
    let financePhases = Array.isArray(financeDocument?.phases) ? financeDocument.phases : [];

    const periodActivity = buildPeriodActivity({
      period: reportPeriod,
      ventas: ventasRaw,
      documents,
      checklists,
      permits: permits?.items || [],
      financePhases
    });

    if (reportPeriod) {
      checklists = checklists.filter(cl => anyDateInReportPeriod(cl, ['completedAt', 'validatedAt', 'updatedAt', 'createdAt'], reportPeriod));
      documents = documents.filter(doc => dateInReportPeriod(doc.createdAt, reportPeriod));
      ventasRaw = ventasRaw.filter(v => anyDateInReportPeriod(v, [
        'fechaContratoCliente', 'fechaFirma', 'fechaActivacionTramite', 'fechaEntregaProformaBanco',
        'fechaProforma', 'fechaValorCPP', 'fechaInscripcion', 'fechaDesembolso', 'fechaRecibidoCheque',
        'fechaEmisionPermisoOcupacion', 'fechaEntregaVivienda', 'fechaCaida', 'updatedAt', 'createdAt'
      ], reportPeriod));
      if (permits) {
        permits = {
          ...permits,
          items: (permits.items || []).filter(item =>
            anyDateInReportPeriod(item, ['resolvedAt', 'submittedAt', 'updatedAt', 'createdAt'], reportPeriod)
          )
        };
      }
      financePhases = financePhases.filter(phase =>
        anyDateInReportPeriod(phase, ['updatedAt', 'createdAt', 'disbRequestedAt', 'disbActualAt'], reportPeriod) ||
        dateInReportPeriod(phase.startDate, reportPeriod) ||
        dateInReportPeriod(phase.endDate, reportPeriod) ||
        (new Date(phase.startDate).getTime() <= reportPeriod.end.getTime() &&
          new Date(phase.endDate).getTime() >= reportPeriod.start.getTime())
      );
    }

    const norm = s => String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();

    const clean = s => String(s || '').trim();

    const toTime = (v) => {
      if (!v) return null;
      const t = new Date(v).getTime();
      return Number.isFinite(t) ? t : null;
    };

    const unitKey = (mz, lt) =>
      `${clean(mz).toUpperCase()}|${clean(lt).toUpperCase()}`;

    const getVentaKey = (v) => {
      const unitId = v?.unitId ? String(v.unitId) : '';
      if (unitId) return `UNIT:${unitId}`;
      return `LOT:${unitKey(v?.manzana, v?.lote)}`;
    };

    const getVentaSortTs = (v) =>
      toTime(v?.updatedAt) ||
      toTime(v?.createdAt) ||
      toTime(v?.fechaContratoCliente) ||
      0;

    const getCppDueDate = (v) =>
      String(v?.modalidadFinanciamiento || '').trim() === 'Al contado' ? null :
      v?.fechaVencimientoCPP ||
      v?.vencimientoCPP ||
      v?.vencimientoCPPBnMivi ||
      v?.vencimientoCPP_BNMIVI ||
      v?.vencimientoCPPBNMIVI ||
      null;

    const getUnitStatus = (u) => {
  const st = norm(u?.estado || u?.status);

  if (st.includes('CANCEL') || st.includes('ANUL')) return 'cancelado';

  if (st.includes('VIVIENDA_ENTREGADA') || st.includes('VIVIENDA ENTREGADA') || st.includes('ENTREG')) {
    return 'vivienda_entregada';
  }

  if (st.includes('ESCRITURADO_TRASPASADO') || st.includes('ESCRITURADO TRASPASADO') || st.includes('ESCRITURAD') || st.includes('TRASPAS')) {
    return 'escriturado_traspasado';
  }

  if (st.includes('TRAMITE_LEGAL_ACTIVADO') || st.includes('TRAMITE LEGAL ACTIVADO') || st.includes('INGRESO_RP') || st.includes('INGRESO RP')) {
    return 'tramite_legal_activado';
  }

  if (st.includes('CON_CPP') || st.includes('CON CPP') || st === 'CPP') {
    return 'con_cpp';
  }

  if (st.includes('EN_ESCRIT') || st.includes('EN ESCRIT') || st.includes('ESCRITURACION')) {
    return 'tramite_legal_activado';
  }

  if (st.includes('RESERV')) return 'reservado';

if (st.includes('INVENTARIO')) return 'inventario';

return 'disponible';
};

    const isSoldLikeStatus = (st) =>
  [
    'reservado',
    'con_cpp',
    'tramite_legal_activado',
    'escriturado_traspasado',
    'vivienda_entregada'
  ].includes(st);

    const hasCppSignal = (v) => {
      const sb = norm(v?.statusBanco);
      return (
        /CPP|APROB|CON CPP|INC/.test(sb) ||
        !!clean(v?.numCPP) ||
        !!v?.recibidoCPP ||
        !!v?.fechaValorCPP
      );
    };

    function checklistProgress(cl) {
      const subs = Array.isArray(cl?.subtasks) ? cl.subtasks : (Array.isArray(cl?.children) ? cl.children : []);
      if (!subs.length) {
        const st = norm(cl?.status);
        if (cl?.validated || /COMPLETADO|DONE/.test(st)) return 100;
        if (/EN_PROCESO|IN_PROGRESS/.test(st)) return 50;
        return 0;
      }
      const done = subs.filter(s => !!s.completed).length;
      return Math.round((done / subs.length) * 100);
    }

    const unitById = new Map((units || []).map(u => [String(u._id), u]));
    const unitByLot = new Map((units || []).map(u => [unitKey(u.manzana, u.lote), u]));

    const ventasByCurrentKey = new Map();
    for (const v of (ventasRaw || [])) {
      const key = getVentaKey(v);
      const prev = ventasByCurrentKey.get(key);
      if (!prev || getVentaSortTs(v) >= getVentaSortTs(prev)) {
        ventasByCurrentKey.set(key, v);
      }
    }

    const ventas = [];
    for (const v of ventasByCurrentKey.values()) {
      let u = null;
      if (v?.unitId) u = unitById.get(String(v.unitId)) || null;
      if (!u) u = unitByLot.get(unitKey(v?.manzana, v?.lote)) || null;
      if (!u) continue;

      ventas.push({
        ...v,
        __unit: u,
        __unitStatus: getUnitStatus(u)
      });
    }

    const reportingUnits = reportPeriod
      ? (units || []).filter(u =>
          anyDateInReportPeriod(u, ['updatedAt', 'createdAt'], reportPeriod) ||
          ventas.some(v => String(v.unitId) === String(u._id))
        )
      : (units || []);

    const LEVEL2PHASE = {
      1: 'PREESTUDIOS',
      2: 'PERMISOS',
      3: 'FINANCIACION',
      4: 'CONTRATISTAS',
      5: 'OBRA',
      6: 'ESCRITURACION'
    };

    const byLevel = new Map();
    for (const cl of (checklists || [])) {
      const lvl = Number(cl.level || 0) || 0;
      if (!LEVEL2PHASE[lvl]) continue;
      const arr = byLevel.get(lvl) || [];
      arr.push(checklistProgress(cl));
      byLevel.set(lvl, arr);
    }

    const progressByPhase = Object.entries(LEVEL2PHASE).map(([lvl, phase]) => {
      const arr = byLevel.get(Number(lvl)) || [];
      const pct = arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;
      return { phase, pct };
    });

    const U = {
  total: 0,
  available: 0,
inventory: 0,
reserved: 0,
  conCpp: 0,
  tramiteLegal: 0,
  escrituradas: 0,
  entregadas: 0,
  sold: 0,
  canceladas: 0
};
    for (const u of reportingUnits) {
      U.total++;
      const st = getUnitStatus(u);
      if (st === 'cancelado') U.canceladas++;
else if (st === 'reservado') U.reserved++;
else if (st === 'con_cpp') U.conCpp++;
else if (st === 'tramite_legal_activado') U.tramiteLegal++;
else if (st === 'escriturado_traspasado') U.escrituradas++;
else if (st === 'vivienda_entregada') U.entregadas++;
else if (st === 'inventario') U.inventory++;
else U.available++;

if (isSoldLikeStatus(st)) U.sold++;
    }

    const now = Date.now();
    const d90 = 90 * 24 * 3600 * 1000;
    const d30 = 30 * 24 * 3600 * 1000;

    const expiries = [];
    const resolvedExpiryKeys = resolvedExpiryAlertKeys(project);

    for (const v of (ventas || [])) {
      if (!isSoldLikeStatus(v.__unitStatus)) continue;
      if (!hasCppSignal(v)) continue;

      const d = getCppDueDate(v);
      const t = toTime(d);
      if (!t) continue;
      const sourceId = String(v?._id || v?.unitId || '');
      if (isExpiryAlertResolved(resolvedExpiryKeys, 'cpp', sourceId, d)) continue;

      if ((t - now) <= d90) {
        expiries.push({
          type: 'CPP',
          name: `${clean(v.numCPP) || 'CPP'} — ${clean(v.banco) || ''}`,
          due: d
        });
      }
    }

    for (const d of (documents || [])) {
      if (!d.expiryDate) continue;

      const st = String(d.status || 'ACTIVE').toUpperCase();
      if (st !== 'ACTIVE') continue;

      const t = new Date(d.expiryDate).getTime() - now;
      if (t <= d90) {
        expiries.push({
          type: 'Documento',
          name: d.originalname || d.name || 'Documento',
          due: d.expiryDate,
          status: st,
          docId: d._id
        });
      }
    }

    for (const policy of (project.technicalData?.insurancePolicies || [])) {
      if (!policy.expiryDate) continue;
      const sourceId = String(policy._id || policy.policyNumber || 'policy');
      if (isExpiryAlertResolved(resolvedExpiryKeys, 'insurance_policy', sourceId, policy.expiryDate)) continue;
      const diff = new Date(policy.expiryDate).getTime() - now;
      if (diff <= d30) expiries.push({
        type: 'Póliza',
        name: `${policy.type || 'CAR'}${policy.policyNumber ? ` — ${policy.policyNumber}` : ''}`,
        due: policy.expiryDate,
        bank: policy.bank || '',
        endorsedToBank: policy.endorsedToBank === true,
        policyId: policy._id
      });
    }

    expiries.sort((a, b) => new Date(a.due) - new Date(b.due));

    const summary = {
      projectName: project.name || 'Proyecto',
      logoImage: project.logoImage || null,
      coverImage: project.coverImage || null,
      projectType: project.projectType || '',
      promoterName: exportPrimaryPromoter?.name || exportPrimaryPromoter?.email || '',
      promoterCompanyName: project.legalData?.promoterLegalName || exportPrimaryPromoter?.promoterProfile?.companyName || '',
      promoterCategory: exportPrimaryPromoter?.promoterCategory || 'No definido',
      promoterType: exportPrimaryPromoter?.promoterProfile?.promoterType || 'No definido',
      updatedAt: project.updatedAt,
      progressPct: progressByPhase.length
        ? Math.round(progressByPhase.reduce((a, b) => a + b.pct, 0) / progressByPhase.length)
        : 0,
      units: U,
      alerts: expiries,
      periodLabel: reportPeriod?.label || null
    };

    const safeReportFilenamePart = (value, fallback = 'Proyecto') => {
      const cleanName = String(value || fallback)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return (cleanName || fallback).slice(0, 90);
    };

    const downloadDateStamp = (date = new Date()) => {
      const pad = n => String(n).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };

    const reportFilename = (ext) => {
      const periodPart = reportPeriod ? ` - ${reportPeriod.from}_a_${reportPeriod.to}` : '';
      return `Informe Bank73 - ${safeReportFilenamePart(summary.projectName)}${periodPart} - ${downloadDateStamp()}.${ext}`;
    };

    const charts = req.body?.charts && typeof req.body.charts === 'object' ? req.body.charts : {};
    const datasets = (req.body?.datasets && typeof req.body.datasets === 'object') ? req.body.datasets : {};
    if (datasets.project?.logoImage?.path) summary.logoImage = datasets.project.logoImage;
    if (datasets.project?.coverImage?.path) summary.coverImage = datasets.project.coverImage;
    const exportedPeriodActivity = periodActivity || datasets.periodActivity || null;
    const exportedFinancePhases =
      Array.isArray(financePhases) && financePhases.length
        ? financePhases
        : (Array.isArray(datasets?.finance?.phases) ? datasets.finance.phases : []);
    const exportedProgressPct = Number(datasets?.kpis?.progressPct);
    if (Number.isFinite(exportedProgressPct)) {
      summary.progressPct = exportedProgressPct;
    }

    const beforeAfter =
      Array.isArray(req.body?.beforeAfter) ? req.body.beforeAfter :
      Array.isArray(req.body?.datasets?.beforeAfter) ? req.body.datasets.beforeAfter :
      [];

    async function anyImageToBuffer(src, item = {}) {
      if (!src || typeof src !== 'string') return null;

      const m = src.match(/^data:image\/\w+;base64,(.+)$/i);
      if (m) return Buffer.from(m[1], 'base64');

      const localImage = await readAuthorizedProjectImage({ ...item, src }, documents);
      if (localImage) return localImage;

      if (/^https?:\/\//i.test(src)) {
        try {
          return await fetchRemoteImage(src, req);
        } catch (e) {
          console.warn('[PDF] No pude descargar imagen:', src, e?.message || e);
          return null;
        }
      }

      return null;
    }

    function dataUrlToBuffer(dataUrl) {
      if (!dataUrl || typeof dataUrl !== 'string') return null;
      const m = dataUrl.match(/^data:image\/\w+;base64,(.+)$/i);
      if (!m) return null;
      return Buffer.from(m[1], 'base64');
    }

    function presentationImageData(buffer) {
      if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
      const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
      const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
      if (!isPng && !isJpeg) return null;
      return `data:image/${isPng ? 'png' : 'jpeg'};base64,${buffer.toString('base64')}`;
    }

    function fmtDateTime(d) {
      try { return d ? new Date(d).toLocaleString() : '—'; } catch { return '—'; }
    }

    const BRAND_BLUE = '#123B6D';
    const BRAND_BLUE_DARK = '#0B2748';
    const BRAND_BLUE_SOFT = '#EAF2FB';
    const TEXT_DARK = '#111827';
    const TEXT_MUTED = '#64748B';

    const toNumber = (v) => {
      const n = Number(v || 0);
      return Number.isFinite(n) ? n : 0;
    };

    const projectCurrency = summary?.project?.currency || summary?.currency || 'PAB';
    const fmtNum = (v) => toNumber(v).toLocaleString('en-US');
    const fmtMoneyShort = (v) => {
      const n = toNumber(v);
      const abs = Math.abs(n);
      const symbol = currencySymbol(projectCurrency);
      if (abs >= 1000000) return `${symbol} ${(n / 1000000).toFixed(1)}M`;
      if (abs >= 1000) return `${symbol} ${(n / 1000).toFixed(0)}k`;
      return formatProjectMoney(n, projectCurrency);
    };

    const resolveLogoPath = () => {
      const candidates = [
        path.join(process.cwd(), 'assets', 'TrustForBanksLogo.png'),
        path.join(__dirname, '..', 'assets', 'TrustForBanksLogo.png'),
        path.join(process.cwd(), 'public', 'assets', 'TrustForBanksLogo.png'),
        path.join(__dirname, '..', 'public', 'assets', 'TrustForBanksLogo.png'),
        path.join(process.cwd(), 'assets', 'Logovectorizado.png'),
        path.join(__dirname, '..', 'assets', 'Logovectorizado.png'),
      ];

      const found = candidates.find(p => fs.existsSync(p)) || null;
      if (!found) console.warn('[PDF] Logo NO encontrado. Candidatos:', candidates);
      return found;
    };

    const resolveWhiteLogoPath = () => {
      const candidates = [
        path.join(process.cwd(), 'assets', 'Bank73logoblanco.png'),
        path.join(__dirname, '..', 'assets', 'Bank73logoblanco.png'),
        path.join(process.cwd(), 'public', 'assets', 'Bank73logoblanco.png'),
        path.join(__dirname, '..', 'public', 'assets', 'Bank73logoblanco.png'),
      ];

      const found = candidates.find(p => fs.existsSync(p)) || null;
      if (!found) console.warn('[PDF] Logo blanco Bank73 NO encontrado. Candidatos:', candidates);
      return found;
    };

    const resolveSummaryImage = (media) => {
      const dataUrl = String(media?.path || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) return null;
      try {
        return Buffer.from(match[2], 'base64');
      } catch (_) {
        return null;
      }
    };

    const resolveProjectLogo = () => resolveSummaryImage(summary?.logoImage);
    const resolveProjectCover = () => resolveSummaryImage(summary?.coverImage);

    function header(doc, { projectName, updatedAt }) {
      const margin = doc.page.margins.left;
      const pageW = doc.page.width;
      const logoPath = resolveLogoPath();
      const projectLogo = resolveProjectLogo();
      const whiteLogoPath = resolveWhiteLogoPath();

      doc.save();
      doc.rect(0, 0, pageW, 30).fill(BRAND_BLUE);
      doc.restore();

      try {
        if (whiteLogoPath) doc.image(whiteLogoPath, pageW - margin - 78, 7, { width: 78 });
      } catch (err) {
        console.warn('[PDF] Error dibujando logo blanco en cabecera:', err?.message || err);
      }

      try {
        if (projectLogo) doc.image(projectLogo, margin, 38, { fit: [96, 46], align: 'center', valign: 'center' });
        else if (logoPath) doc.image(logoPath, margin, 40, { width: 96 });
      } catch (err) {
        console.warn('[PDF] Error dibujando logo:', err?.message || err);
      }

      doc
        .fontSize(16).fillColor(TEXT_DARK)
        .text('Resumen ejecutivo', margin + 118, 40, { width: pageW - margin * 2 - 118 });

      doc
        .fontSize(10).fillColor('#334155')
        .text(`Proyecto: ${projectName || 'Proyecto'}`, margin + 118, 60);

      doc
        .fontSize(9).fillColor(TEXT_MUTED)
        .text(`Actualizado: ${fmtDateTime(updatedAt)}`, margin + 118, 74);

      doc.save();
      doc.lineWidth(0.6).moveTo(margin, 92).lineTo(pageW - margin, 92).stroke('#d1d5db');
      doc.restore();

      doc.y = 106;
    }

    function roundRect(doc, x, y, w, h, r) {
      if (typeof doc.roundRect === 'function') return doc.roundRect(x, y, w, h, r);
      if (typeof doc.roundedRect === 'function') return doc.roundedRect(x, y, w, h, r);

      r = Math.min(r, w / 2, h / 2);

      doc
        .moveTo(x + r, y)
        .lineTo(x + w - r, y)
        .quadraticCurveTo(x + w, y, x + w, y + r)
        .lineTo(x + w, y + h - r)
        .quadraticCurveTo(x + w, y + h, x + w - r, y + h)
        .lineTo(x + r, y + h)
        .quadraticCurveTo(x, y + h, x, y + h - r)
        .lineTo(x, y + r)
        .quadraticCurveTo(x, y, x + r, y)
        .closePath();

      return doc;
    }

    function coverPage(doc, { projectName, updatedAt, summary }) {
      const margin = doc.page.margins.left;
      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const contentW = pageW - margin * 2;

      doc.save();
      doc.rect(0, 0, pageW, 150).fill(BRAND_BLUE);
      doc.rect(0, 150, pageW, 7).fill(BRAND_BLUE_DARK);
      doc.restore();

      const logoPath = resolveLogoPath();
      if (logoPath) {
        try { doc.image(logoPath, margin, 30, { width: 118 }); } catch (_) {}
      }

      doc.fontSize(20).fillColor('white')
        .text('Resumen ejecutivo', margin + 140, 36, { width: contentW - 140 });

      doc.fontSize(12).fillColor('#EAF2FB')
        .text(projectName || 'Proyecto', margin + 140, 66, { width: contentW - 140 });

      doc.fontSize(9).fillColor('#C8D8EA')
        .text(`Actualizado: ${fmtDateTime(updatedAt)}`, margin + 140, 88, { width: contentW - 140 });

      doc.y = 180;

      const cardW = (contentW - 12) / 2;
      const cardH = 64;

      const kpis = [
        { label: 'Progreso global', value: `${summary.progressPct || 0}%` },
        { label: 'Unidades totales', value: `${summary.units?.total || 0}` },
        { label: 'Vendidas / Reservadas', value: `${summary.units?.sold || 0} / ${summary.units?.reserved || 0}` },
        { label: 'Vencimientos ≤120 días', value: `${(summary.alerts || []).length}` },
      ];

      const drawCard = (x, y, { label, value }) => {
        doc.save();
        roundRect(doc, x, y, cardW, cardH, 8).fill('#F8FAFC');
        roundRect(doc, x, y, cardW, cardH, 8).stroke('#DDE7F2');
        doc.restore();

        doc.fontSize(9).fillColor(TEXT_MUTED).text(label, x + 12, y + 10, { width: cardW - 24 });
        doc.fontSize(17).fillColor(BRAND_BLUE).text(value, x + 12, y + 29, { width: cardW - 24 });
      };

      const x1 = margin;
      const x2 = margin + cardW + 12;
      const y1 = doc.y;

      drawCard(x1, y1, kpis[0]);
      drawCard(x2, y1, kpis[1]);
      drawCard(x1, y1 + cardH + 12, kpis[2]);
      drawCard(x2, y1 + cardH + 12, kpis[3]);

      doc.y = y1 + (cardH * 2) + 30;

      const riskTop = doc.y;
      doc.save();
      roundRect(doc, margin, riskTop, contentW, 148, 8).fill('#FFFFFF').stroke('#DDE7F2');
      doc.restore();
      doc.fontSize(12).fillColor(TEXT_DARK).text('Riesgos y vencimientos', margin + 12, riskTop + 12);

      const list = (summary.alerts || []).slice(0, 8);
      if (!list.length) {
        doc.fontSize(10).fillColor(TEXT_MUTED).text('Sin vencimientos criticos.', margin + 12, riskTop + 36);
      } else {
        doc.y = riskTop + 36;
        list.forEach(a => {
          const due = a.due ? new Date(a.due).toISOString().slice(0, 10) : '—';
          doc.fontSize(9).fillColor('#334155')
            .text(`• [${a.type}] ${a.name} — ${due}`, margin + 12, doc.y, { width: contentW - 24 });
        });
      }

      doc.y = riskTop + 166;

      doc.fontSize(8).fillColor(TEXT_MUTED)
        .text('Documento confidencial para uso interno.', margin, pageH - doc.page.margins.bottom - 28, { width: contentW });
    }

    function backCoverPage(doc, { projectName }) {
      const margin = doc.page.margins.left;
      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const contentW = pageW - margin * 2;
      const logoPath = resolveWhiteLogoPath();

      doc.save();
      doc.rect(0, 0, pageW, pageH).fill('#F8FAFC');
      doc.rect(0, 0, pageW, 92).fill(BRAND_BLUE);
      doc.rect(0, pageH - 72, pageW, 72).fill(BRAND_BLUE_DARK);
      doc.restore();

      if (logoPath) {
        try { doc.image(logoPath, margin, 30, { width: 120 }); } catch (_) {}
      }

      doc.fontSize(22).fillColor(BRAND_BLUE).text('Bank73', margin, 240, { width: contentW, align: 'center' });
      doc.moveDown(0.4);
      doc.fontSize(12).fillColor('#334155')
        .text('Resumen ejecutivo para seguimiento interno', margin, doc.y, { width: contentW, align: 'center' });
      doc.moveDown(0.5);
      doc.fontSize(10).fillColor(TEXT_MUTED)
        .text(projectName || 'Proyecto', margin, doc.y, { width: contentW, align: 'center' });

      doc.fontSize(8).fillColor('#EAF2FB')
        .text('Documento confidencial para uso interno.', margin, pageH - 46, { width: contentW, align: 'center' });
    }

    function coverPageV2(doc, { projectName, updatedAt, summary, periodActivity }) {
      const margin = doc.page.margins.left;
      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const contentW = pageW - margin * 2;
      const logoPath = resolveWhiteLogoPath();
      const projectLogo = resolveProjectLogo();
      const projectCover = resolveProjectCover();

      doc.save();
      doc.rect(0, 0, pageW, pageH).fill(BRAND_BLUE);
      doc.polygon([0, pageH * 0.63], [pageW, pageH * 0.44], [pageW, pageH], [0, pageH]).fill(BRAND_BLUE_DARK);
      doc.rect(0, pageH - 90, pageW, 90).fill('#071D36');
      doc.restore();

      if (projectLogo) {
        try {
          doc.save();
          roundRect(doc, (pageW - 250) / 2, 42, 250, 104, 12).fill('#FFFFFF');
          doc.restore();
          doc.image(projectLogo, (pageW - 220) / 2, 54, { fit: [220, 80], align: 'center', valign: 'center' });
        } catch (_) {}
      } else if (logoPath) {
        try {
          doc.image(logoPath, (pageW - 240) / 2, 54, { width: 240 });
        } catch (_) {}
      }

      doc.fontSize(31).fillColor('#FFFFFF')
        .text(summary.periodLabel ? 'Informe de avances' : 'Resumen ejecutivo', margin, 184, { width: contentW, align: 'center' });
      doc.fontSize(16).fillColor('#EAF2FB')
        .text(projectName || 'Proyecto', margin, 228, { width: contentW, align: 'center' });
      doc.fontSize(9).fillColor('#BFD2E8')
        .text(`Actualizado: ${fmtDateTime(updatedAt)}`, margin, 254, { width: contentW, align: 'center' });
      doc.fontSize(9).fillColor('#EAF2FB')
        .text(
          `Tipo de proyecto: ${summary.projectType || 'No definido'} | Sociedad: ${summary.promoterCompanyName || 'No definido'} | Promotor: ${summary.promoterName || 'No definido'} | Tipo promotor: ${summary.promoterType || 'No definido'} | Perfil: ${summary.promoterCategory || 'No definido'}`,
          margin,
          272,
          { width: contentW, align: 'center' }
        );
      if (summary.periodLabel) {
        doc.fontSize(10).fillColor('#EAF2FB')
          .text(`Periodo analizado: ${summary.periodLabel}`, margin, 292, { width: contentW, align: 'center' });
      }

      const panelY = 332;
      const panelH = 170;
      if (projectCover) {
        try {
          doc.save();
          roundRect(doc, margin, panelY, contentW, panelH, 10).clip();
          doc.image(projectCover, margin, panelY, {
            cover: [contentW, panelH],
            align: 'center',
            valign: 'center'
          });
          doc.fillOpacity(0.72).rect(margin, panelY, contentW, panelH).fill(BRAND_BLUE_DARK);
          doc.restore();
        } catch (error) {
          console.warn('[PDF] Error dibujando la portada del proyecto:', error?.message || error);
          doc.save();
          roundRect(doc, margin, panelY, contentW, panelH, 10).fill('#FFFFFF').stroke('#DDE7F2');
          doc.restore();
        }
      } else {
        doc.save();
        roundRect(doc, margin, panelY, contentW, panelH, 10).fill('#FFFFFF').stroke('#DDE7F2');
        doc.restore();
      }

      const kpiW = contentW / 4;
      const periodTotals = periodActivity?.totals || {};
      const coverKpis = summary.periodLabel
        ? [
            { label: 'Avances', value: `${periodTotals.events || 0}` },
            { label: 'Ventas', value: `${periodTotals.contracts || 0}` },
            { label: 'CPP emitidos', value: `${periodTotals.cpp || 0}` },
            { label: 'Fotos', value: `${periodTotals.photos || 0}` }
          ]
        : [
            { label: 'Progreso', value: `${summary.progressPct || 0}%` },
            { label: 'Unidades', value: `${summary.units?.total || 0}` },
            { label: 'Vendidas', value: `${summary.units?.sold || 0}` },
            { label: 'Alertas <=120d', value: `${(summary.alerts || []).length}` }
          ];
      coverKpis.forEach((item, idx) => {
        const x = margin + (kpiW * idx);
        if (idx > 0) {
          doc.save();
          doc.lineWidth(0.5).moveTo(x, panelY + 26).lineTo(x, panelY + panelH - 26).stroke('#DDE7F2');
          doc.restore();
        }
        doc.fontSize(9).fillColor(projectCover ? '#DCEBFA' : TEXT_MUTED).text(item.label, x + 16, panelY + 42, { width: kpiW - 32, align: 'center' });
        doc.fontSize(22).fillColor(projectCover ? '#FFFFFF' : BRAND_BLUE).text(item.value, x + 16, panelY + 70, { width: kpiW - 32, align: 'center' });
      });

      doc.fontSize(10).fillColor(projectCover ? '#EAF2FB' : '#334155')
        .text(
          summary.periodLabel
            ? 'Actividad registrada con fecha dentro del periodo seleccionado.'
            : 'Documento preparado para revision ejecutiva y seguimiento comercial, tecnico, legal y financiero.',
          margin + 32,
          panelY + 124,
          { width: contentW - 64, align: 'center' }
        );

      doc.fontSize(8).fillColor('#BFD2E8')
        .text('Documento confidencial para uso interno.', margin, pageH - 62, { width: contentW, align: 'center' });
    }

    function backCoverPageV2(doc, { projectName }) {
      const margin = doc.page.margins.left;
      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const contentW = pageW - margin * 2;
      const logoPath = resolveLogoPath();

      doc.save();
      doc.rect(0, 0, pageW, pageH).fill(BRAND_BLUE);
      doc.polygon([0, 0], [pageW, 0], [pageW, pageH * 0.36], [0, pageH * 0.58]).fill(BRAND_BLUE_DARK);
      doc.rect(0, pageH - 96, pageW, 96).fill('#071D36');
      doc.restore();

      if (logoPath) {
        try {
          doc.image(logoPath, (pageW - 220) / 2, 198, { width: 220 });
        } catch (_) {}
      }

      doc.fontSize(13).fillColor('#DCEBFA')
        .text('Resumen ejecutivo para seguimiento interno', margin, 326, { width: contentW, align: 'center' });
      doc.fontSize(10).fillColor('#BFD2E8')
        .text(projectName || 'Proyecto', margin, 352, { width: contentW, align: 'center' });

      doc.save();
      roundRect(doc, margin + 82, 442, contentW - 164, 74, 8).fill('#214D7C');
      doc.restore();
      doc.fontSize(9).fillColor('#EAF2FB')
        .text('Confidencial. La informacion contenida en este documento esta destinada exclusivamente a uso interno y revision autorizada.', margin + 108, 466, { width: contentW - 216, align: 'center' });

      doc.fontSize(8).fillColor('#BFD2E8')
        .text('Documento generado por Bank73 Platform', margin, pageH - 52, { width: contentW, align: 'center' });
    }

    function footer(doc, { page, total }) {
      const left = doc.page.margins.left;
      const right = doc.page.margins.right;
      const bottom = doc.page.margins.bottom;
      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const y = pageH - bottom - 12;

      doc.save();
      doc.lineWidth(0.5).moveTo(left, y - 6).lineTo(pageW - right, y - 6).stroke('#DDE7F2');
      doc.fontSize(8).fillColor(TEXT_MUTED);
      doc.text('Confidencial', left, y, { align: 'left' });
      doc.text(`Página ${page}/${total}`, left, y, { align: 'right', width: pageW - left - right });
      doc.restore();
    }

    function sectionTitle(doc, title) {
      const margin = doc.page.margins.left;
      doc.moveDown(0.5);
      doc.fontSize(12).fillColor(BRAND_BLUE).text(title, margin);
      doc.moveDown(0.2);
      doc.save();
      doc.lineWidth(0.7).moveTo(margin, doc.y).lineTo(doc.page.width - margin, doc.y).stroke('#DDE7F2');
      doc.restore();
      doc.moveDown(0.6);
    }

    function buildInsights(title, datasets = {}) {
      const out = [];
      try {
        if (title === 'Ventas mensuales') {
          const sm = datasets.salesMonthly || [];
          const last = sm[sm.length - 1];
          const lastMonth = last?.month || '—';
          const lastUnits = Number(last?.units || 0);
          const last3 = sm.slice(-3).map(x => Number(x.units || 0));
          const avg3 = last3.length ? (last3.reduce((a, b) => a + b, 0) / last3.length) : 0;
          out.push(`Último mes (${lastMonth}): ${lastUnits} unidades.`);
          out.push(`Promedio 3 meses: ${avg3.toFixed(1)} u/mes.`);
        }

        if (title === 'CPP por banco') {
          const list = datasets.cppByBank || [];
          const total = list.reduce((a, x) => a + Number(x.count || 0), 0);
          const totalAmount = list.reduce((a, x) => a + Number(x.amount || 0), 0);
          const top = [...list].sort((a, b) => Number(b.count || 0) - Number(a.count || 0))[0];
          out.push(`Total CPP: ${total} · ${fmtMoneyShort(totalAmount)}.`);
          if (top) out.push(`Mayor concentración: ${top.bank} (${top.count} · ${fmtMoneyShort(top.amount)}).`);
        }

        if (title === 'Permisos por institución') {
          const inst = datasets.permitsByInstitution || [];
          const sum = (k) => inst.reduce((a, x) => a + Number(x[k] || 0), 0);
          out.push(`Aprobados: ${sum('approved')} · Trámite: ${sum('inProcess')} · Pendientes: ${sum('pending')}.`);
          out.push(`Instituciones: ${inst.length}.`);
        }

        if (title === 'Estado de unidades') {
          const list = datasets.unitsByStatus || [];
          const total = list.reduce((a, x) => a + Number(x.count || 0), 0);
          const top = [...list].sort((a, b) => Number(b.count || 0) - Number(a.count || 0))[0];
          out.push(`Total unidades (distribución): ${total}.`);
          if (top) out.push(`Estado dominante: ${top.status} (${top.count}).`);
        }

        if (title === 'Progreso por fase') {
          const list = datasets.progressByPhase || [];
          const top = [...list].sort((a, b) => Number(b.pct || 0) - Number(a.pct || 0))[0];
          const low = [...list].sort((a, b) => Number(a.pct || 0) - Number(b.pct || 0))[0];
          if (top) out.push(`Fase más avanzada: ${top.phase} (${top.pct}%).`);
          if (low) out.push(`Fase menos avanzada: ${low.phase} (${low.pct}%).`);
        }
      } catch (_) {}

      return out.slice(0, 3);
    }

    function chartRows(title, datasets = {}) {
      const commercialData = datasets.commercial || {};
      const legalData = datasets.legal || {};
      const technicalData = datasets.technical || {};
      const financialData = datasets.financial || {};
      const kpisData = datasets.kpis || {};
      const alertsData = datasets.alerts || {};

      const simple = (arr, labelKey, valueKey = 'count', totalLabel = 'Total', valueFmt = fmtNum) => {
        const rows = (arr || []).map(x => ({
          label: x?.[labelKey] || 'N/D',
          value: valueFmt(x?.[valueKey], x)
        }));
        const total = (arr || []).reduce((a, x) => a + toNumber(x?.[valueKey]), 0);
        return { columns: ['Concepto', 'Valor'], rows, total: { label: totalLabel, value: valueFmt(total) } };
      };

      if (title === 'Estatus lotes / unidades') return simple(datasets.unitsByStatus, 'status', 'count', 'Total unidades');
      if (title === 'Ventas mensuales') return simple(datasets.salesMonthly, 'month', 'units', 'Total ventas');
      if (title === 'CPP por banco') {
        const list = datasets.cppByBank || [];
        return {
          columns: ['Banco', 'CPP / monto'],
          rows: list.map(x => ({
            label: x.bank || 'N/D',
            value: `${fmtNum(x.count)} · ${fmtMoneyShort(x.amount)}`
          })),
          total: {
            label: 'Total CPP',
            value: `${fmtNum(list.reduce((a, x) => a + toNumber(x.count), 0))} · ${fmtMoneyShort(list.reduce((a, x) => a + toNumber(x.amount), 0))}`
          }
        };
      }
      if (title === 'Ventas por modelo de vivienda') return simple(commercialData.salesByModel, 'model', 'count', 'Total ventas por modelo');
      if (title === 'Perfil cliente') return simple(commercialData.clientProfile, 'profile', 'count', 'Total perfiles');
      if (title === 'Tipo de empresa') return simple(commercialData.companyType, 'type', 'count', 'Total empresas');
      if (title === 'Estatus bancario de operaciones financiadas') return simple(commercialData.bankStatus, 'status', 'count', 'Total operaciones financiadas');
      if (title === 'Tipo de empresa de compradores') return simple(commercialData.customerReport?.companyType, 'label', 'count', 'Total compradores');
      if (title === 'Perfil laboral de compradores') return simple(commercialData.customerReport?.employmentProfile, 'label', 'count', 'Total compradores');
      if (title === 'Sexo de compradores') return simple(commercialData.customerReport?.sex, 'label', 'count', 'Total compradores');
      if (title === 'Composición de compradores') return simple(commercialData.customerReport?.purchaseMode, 'label', 'count', 'Total operaciones');
      if (title === 'Ingresos mensuales declarados') return simple(commercialData.customerReport?.incomeBands, 'label', 'count', 'Clientes con ingreso registrado');
      if (title === 'Vía de captación' || title === 'Via de captacion') return simple(commercialData.customerReport?.captureChannel, 'label', 'count', 'Total operaciones');

      const phaseCompositionMatch = String(title || '').match(/^Composición de usos - (.+) - (Estimación|Realidad)$/i);
      if (phaseCompositionMatch) {
        const phaseName = phaseCompositionMatch[1].trim();
        const variant = phaseCompositionMatch[2].toLowerCase();
        const phase = (exportedFinancePhases || []).find(item =>
          String(item?.name || item?.title || item?.phase || 'Fase').trim() === phaseName
        );
        const items = variant.startsWith('estim') ? (phase?.planUses || []) : (phase?.uses || []);
        const total = items.reduce((sum, item) => sum + toNumber(item?.amount), 0);
        return {
          columns: ['Línea', 'Monto / peso'],
          rows: items.map(item => {
            const amount = toNumber(item?.amount);
            const pct = total > 0 ? ((amount / total) * 100).toFixed(1) : '0.0';
            return { label: item?.name || 'Sin nombre', value: `${fmtMoneyShort(amount)} · ${pct}%` };
          }),
          total: { label: `Total ${variant}`, value: fmtMoneyShort(total) }
        };
      }
      if (title === 'Minutas de liberación') return simple(legalData.minutasLiberacion, 'status', 'count', 'Total minutas');
      if (title === 'Minutas de segregación') return simple(legalData.minutasSegregacion, 'status', 'count', 'Total minutas');
      if (title === 'Minutas de préstamo') return simple(legalData.minutasPrestamo, 'status', 'count', 'Total minutas');
      if (title === 'Minutas') {
        const completed = rows => (rows || []).reduce((sum, item) => {
          const status = String(item?.status || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
          return sum + (/^(SI|COMPLETAD|FIRMAD|EMITID|APROBAD)/.test(status) ? toNumber(item?.count) : 0);
        }, 0);
        const total = rows => (rows || []).reduce((sum, item) => sum + toNumber(item?.count), 0);
        const groups = [
          ['Liberación', legalData.minutasLiberacion || []],
          ['Segregación', legalData.minutasSegregacion || []],
          ['Préstamo', legalData.minutasPrestamo || []]
        ];
        return {
          columns: ['Minuta', 'Sí / No'],
          rows: groups.map(([label, rows]) => {
            const yes = completed(rows);
            return { label, value: `${fmtNum(yes)} sí · ${fmtNum(Math.max(0, total(rows) - yes))} no` };
          }),
          total: null
        };
      }
      if (title === 'Avance legal por etapa') {
        const rows = legalData.progressByUnit || [];
        return {
          columns: ['Etapa', 'Completadas / aplicables'],
          rows: (legalData.milestones || []).map(stage => {
            const steps = rows.map(row => row?.milestones?.[stage.key]).filter(Boolean);
            const applicable = steps.filter(step => step.status !== 'not_applicable');
            const completed = applicable.filter(step => step.status === 'completed').length;
            return { label: stage.shortLabel || stage.label, value: `${fmtNum(completed)} / ${fmtNum(applicable.length)}` };
          }),
          total: null
        };
      }
      if (title === 'Estatus construcción') return simple(technicalData.constructionPhase, 'phase', 'count', 'Total unidades');
      if (title === 'Modelos de vivienda') return simple(technicalData.modelsInConstruction, 'model', 'count', 'Total modelos');
      if (title === 'Duración de la fase') {
        const dayMs = 86400000;
        return {
          columns: ['Fase', 'Estimación / Real'],
          rows: (exportedFinancePhases || []).map((phase, index) => {
            const start = phase?.startDate ? new Date(phase.startDate) : null;
            const end = phase?.endDate ? new Date(phase.endDate) : null;
            const actualStart = phase?.actualStartDate ? new Date(phase.actualStartDate) : start;
            const actualEnd = phase?.actualEndDate || phase?.completedAt ? new Date(phase.actualEndDate || phase.completedAt) : new Date();
            const estimated = start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) ? Math.max(0, Math.ceil((end - start) / dayMs)) : 0;
            const actual = actualStart && !Number.isNaN(actualStart.getTime()) && !Number.isNaN(actualEnd.getTime()) ? Math.max(0, Math.ceil((actualEnd - actualStart) / dayMs)) : 0;
            return { label: phase?.name || `Fase ${index + 1}`, value: `${estimated} días estimados · ${actual} días reales` };
          }),
          total: null
        };
      }
      if (title === 'Avance de construcción') return simple(technicalData.constructionProgressRanges, 'range', 'count', 'Total unidades');
      if (title === 'Alertas por severidad') return simple(alertsData.bySeverity, 'severity', 'count', 'Total alertas');
      if (title === 'Expedientes atrasados por etapa') return simple(kpisData.delaysByStage, 'stage', 'count', 'Total atrasados');

      if (title === 'Progreso por fase') {
        return {
          columns: ['Fase', '%'],
          rows: (datasets.progressByPhase || []).map(x => ({ label: x.phase || 'N/D', value: `${fmtNum(x.pct)}%` })),
          total: null
        };
      }

      if (title === 'Permisos por institución' || title === 'Permisos por institucion') {
        const rows = (datasets.permitsByInstitution || []).map(x => ({
          label: x.institution || 'N/D',
          value: `${fmtNum(x.approved)} aprob. · ${fmtNum(x.inProcess)} tram. · ${fmtNum(x.pending)} pend. · ${fmtNum(x.rejected)} rech.`
        }));
        const total = (datasets.permitsByInstitution || []).reduce((a, x) =>
          a + toNumber(x.approved) + toNumber(x.inProcess) + toNumber(x.pending) + toNumber(x.rejected), 0);
        return { columns: ['Institución', 'Detalle'], rows, total: { label: 'Total permisos', value: fmtNum(total) } };
      }

      if (title === 'Avances registrados en el periodo') {
        const periodActivity = datasets.periodActivity || {};
        const totals = periodActivity.totals || {};
        const rows = [];
        if (totals.events != null) rows.push({ label: 'Avances registrados', value: fmtNum(totals.events) });
        if (totals.contracts != null) rows.push({ label: 'Ventas formalizadas (contrato)', value: fmtNum(totals.contracts) });
        if (totals.permitsApproved != null) rows.push({ label: 'Permisos aprobados', value: fmtNum(totals.permitsApproved) });
        if (totals.tasksCompleted != null) rows.push({ label: 'Tareas completadas', value: fmtNum(totals.tasksCompleted) });
        if (totals.cpp != null) rows.push({ label: 'CPP emitidos', value: fmtNum(totals.cpp) });
        if (totals.disbursedAmount != null) rows.push({ label: 'Desembolsos recibidos', value: fmtMoneyShort(totals.disbursedAmount) });
        return {
          columns: ['Detalle', 'Valor'],
          rows: rows.length ? rows : [{ label: 'Sin datos de actividad', value: '-' }],
          total: null
        };
      }

      if (title === 'Ventas vs ventas caídas') {
        const rows = (commercialData.salesVsFallenByYear || []).map(x => ({ label: x.year || 'N/D', value: `${fmtNum(x.sales)} ventas · ${fmtNum(x.fallen)} caidas` }));
        return { columns: ['Año', 'Detalle'], rows, total: { label: 'Ventas reales', value: fmtNum((commercialData.salesVsFallenByYear || []).reduce((a, x) => a + toNumber(x.sales), 0)) } };
      }

      if (title === 'Modalidad de compra') {
        const list = commercialData.purchaseModality || [];
        const rows = list.map(x => ({
          label: x.label || 'N/D',
          value: `${fmtNum(x.count)} operaciones · ${fmtMoneyShort(x.amount)}`
        }));
        return {
          columns: ['Modalidad', 'Operaciones / monto'],
          rows,
          total: {
            label: 'Total operaciones',
            value: `${fmtNum(list.reduce((a, x) => a + toNumber(x.count), 0))} · ${fmtMoneyShort(list.reduce((a, x) => a + toNumber(x.amount), 0))}`
          }
        };
      }

      if (title === 'Firma de protocolo por banco') {
        const rows = (legalData.protocolByBank || []).map(x => ({
          label: x.bank || 'N/D',
          value: `Cliente ${fmtNum(x.cliente)} · Banco cliente ${fmtNum(x.bancoCliente)} · Interino ${fmtNum(x.bancoInterino)}`
        }));
        const total = (legalData.protocolByBank || []).reduce((a, x) => a + toNumber(x.cliente) + toNumber(x.bancoCliente) + toNumber(x.bancoInterino), 0);
        return { columns: ['Banco', 'Firmas'], rows, total: { label: 'Total firmas protocolo', value: fmtNum(total) } };
      }

      if (title === 'Lineas de credito' || title === 'Líneas de crédito') {
        const rows = (financialData.creditLines || []).map(x => {
          const disbursed = toNumber(x.disbursementAmount ?? x.disbursedAmount);
          const amortized = toNumber(x.totalRecovered ?? x.amortizedAmount);
          const balance = toNumber(x.balanceAfterSales ?? x.debt);
          return {
            label: x.name || 'Linea financiera',
            value: `${fmtMoneyShort(disbursed)} desemb. - ${fmtMoneyShort(amortized)} amort. - ${fmtMoneyShort(balance)} saldo`
          };
        });
        return {
          columns: ['Linea', 'Detalle'],
          rows,
          total: {
            label: 'Totales',
            value: `${fmtMoneyShort(financialData.totals?.disbursed)} desemb. - ${fmtMoneyShort(financialData.totals?.amortized)} amort. - ${fmtMoneyShort(financialData.totals?.debt)} saldo`
          }
        };
      }

      if (title === 'Cobertura CPPs vigentes vs. deuda bancaria pendiente'
        || title === 'Cobertura de deuda con cobros pendientes') {
        const coverage = financialData.collectionCoverage || {};
        const buckets = coverage.buckets || {};
        return {
          columns: ['Concepto', 'Monto'],
          rows: [
            { label: 'Deuda bancaria pendiente', value: fmtMoneyShort(coverage.totalDebt) },
            { label: buckets.available?.label || 'Lotes libres / inventario', value: fmtMoneyShort(buckets.available?.amount) },
            { label: buckets.reserved?.label || 'Reservadas', value: fmtMoneyShort(buckets.reserved?.amount) },
            { label: buckets.pipeline?.label || 'CPP / trámite / traspaso pendiente', value: fmtMoneyShort(buckets.pipeline?.amount) },
            { label: buckets.other?.label || 'Otras unidades pendientes', value: fmtMoneyShort(buckets.other?.amount) },
            { label: 'Total pendiente de cobro', value: fmtMoneyShort(coverage.totalReceivable) }
          ],
          total: {
            label: coverage.canCoverDebt ? 'Sí cubre la deuda' : 'No cubre la deuda',
            value: `${fmtNum(coverage.coveragePct)}% · ${coverage.difference >= 0 ? 'Excedente' : 'Déficit'} ${fmtMoneyShort(Math.abs(toNumber(coverage.difference)))}`
          }
        };
      }

      if (title === 'Comparación por fase') {
        const phases = exportedFinancePhases;
        const sumAmount = (items) => (items || []).reduce((a, it) => a + toNumber(it?.amount), 0);
        const rows = [];

        phases.forEach(ph => {
          const phaseName = ph.name || ph.title || ph.phase || 'Fase';
          [
            { label: 'Usos estimados', items: ph.planUses },
            { label: 'Fuentes estimadas', items: ph.planSources },
            { label: 'Usos reales', items: ph.uses },
            { label: 'Fuentes reales', items: ph.sources }
          ].forEach(group => {
            const items = Array.isArray(group.items) ? group.items : [];
            if (items.length) {
              items.forEach(item => rows.push({
                label: `${phaseName} - ${group.label}: ${item.name || 'Partida'}`,
                value: fmtMoneyShort(item.amount)
              }));
            } else {
              rows.push({
                label: `${phaseName} - ${group.label}`,
                value: fmtMoneyShort(0)
              });
            }
          });
        });
        return {
          columns: ['Fase / partida', 'Monto'],
          rows,
          total: {
            label: 'Usos estimados / reales',
            value: `${fmtMoneyShort(phases.reduce((a, ph) => a + sumAmount(ph.planUses), 0))} / ${fmtMoneyShort(phases.reduce((a, ph) => a + sumAmount(ph.uses), 0))}`
          }
        };
      }

      return null;
    }

    function drawDataTable(doc, table) {
      if (!table || !Array.isArray(table.rows) || !table.rows.length) return;

      const margin = doc.page.margins.left;
      const contentW = doc.page.width - margin * 2;
      const bottom = doc.page.height - doc.page.margins.bottom - 26;
      const baseRowH = 13;
      const headerH = 16;
      const totalH = table.total ? 15 : 0;
      const maxRows = Number.isFinite(table.maxRows) ? Math.max(0, table.maxRows) : 24;
      const rows = table.rows.slice(0, maxRows);
      const hidden = table.rows.length - rows.length;
      const extraH = hidden > 0 ? 14 : 0;
      const leftW = Math.round(contentW * 0.42);
      const rightW = contentW - leftW;
      const x = margin;

      const drawHeader = () => {
        const y = doc.y;
        doc.save();
        roundRect(doc, x, y, contentW, headerH, 6).fill('#FFFFFF').stroke('#DDE7F2');
        doc.rect(x, y, contentW, headerH).fill(BRAND_BLUE_SOFT);
        doc.restore();

        doc.fontSize(8).fillColor(BRAND_BLUE);
        doc.text(table.columns?.[0] || 'Concepto', x + 8, y + 4, { width: leftW - 12 });
        doc.text(table.columns?.[1] || 'Valor', x + leftW, y + 4, { width: rightW - 8, align: 'right' });
        doc.y = y + headerH;
      };

      const ensureRoom = (height) => {
        if (doc.y + height > bottom) {
          doc.addPage();
          doc.y = doc.page.margins.top;
          drawHeader();
        }
      };

      drawHeader();
      rows.forEach((r, idx) => {
        doc.fontSize(8);
        const labelText = String(r.label ?? 'N/D');
        const valueText = String(r.value ?? '0');
        const labelH = doc.heightOfString(labelText, { width: leftW - 12 });
        const valueH = doc.heightOfString(valueText, { width: rightW - 8 });
        const rowH = Math.max(baseRowH, Math.ceil(Math.max(labelH, valueH)) + 6);
        ensureRoom(rowH);
        const y = doc.y;
        if (idx % 2 === 1) {
          doc.save();
          doc.rect(x, y, contentW, rowH).fill('#F8FAFC');
          doc.restore();
        }
        doc.fontSize(8).fillColor('#334155');
        doc.text(labelText, x + 8, y + 3, { width: leftW - 12 });
        doc.fontSize(8).fillColor(TEXT_DARK);
        doc.text(valueText, x + leftW, y + 3, { width: rightW - 8, align: 'right' });
        doc.y = y + rowH;
      });

      if (hidden > 0) {
        ensureRoom(extraH);
        doc.fontSize(7).fillColor(TEXT_MUTED)
          .text(`+ ${hidden} filas adicionales no mostradas`, x + 8, doc.y + 3, { width: contentW - 16 });
        doc.y += extraH;
      }

      if (table.total) {
        ensureRoom(totalH);
        const y = doc.y;
        doc.save();
        doc.lineWidth(0.5).moveTo(x, y).lineTo(x + contentW, y).stroke('#DDE7F2');
        doc.restore();
        doc.fontSize(8).fillColor(BRAND_BLUE);
        doc.text(String(table.total.label || 'Total'), x + 8, y + 4, { width: leftW - 12 });
        doc.text(String(table.total.value || '0'), x + leftW, y + 4, { width: rightW - 8, align: 'right' });
        doc.y = y + totalH;
      }

      doc.y += 6;
    }

    function drawFinancePhaseDetails(doc, phases, meta) {
      const margin = doc.page.margins.left;
      const contentW = doc.page.width - margin * 2;
      const bottom = doc.page.height - doc.page.margins.bottom - 26;
      const groups = [
        { title: 'Usos estimados', itemsKey: 'planUses' },
        { title: 'Fuentes estimadas', itemsKey: 'planSources' },
        { title: 'Usos reales', itemsKey: 'uses' },
        { title: 'Fuentes reales', itemsKey: 'sources' }
      ];

      const addContinuationPage = () => {
        doc.addPage();
        header(doc, meta);
        sectionTitle(doc, 'Detalle financiero por fase');
      };

      const ensureRoom = (height) => {
        if (doc.y + height > bottom) addContinuationPage();
      };

      if (!Array.isArray(phases) || !phases.length) {
        drawDataTable(doc, {
          columns: ['Fase / partida', 'Monto'],
          rows: [{ label: 'Sin fases financieras registradas', value: '-' }],
          total: null
        });
        return;
      }

      ensureRoom(26);
      doc.fontSize(10).fillColor(BRAND_BLUE).text('Detalle de fuentes y usos por fase', margin);
      doc.moveDown(0.5);

      phases.forEach((phase) => {
        const phaseName = phase.name || phase.title || phase.phase || 'Fase';
        ensureRoom(30);
        doc.fontSize(10).fillColor(TEXT_DARK).text(phaseName, margin, doc.y, { width: contentW });
        doc.moveDown(0.25);

        groups.forEach((group) => {
          const items = Array.isArray(phase[group.itemsKey]) ? phase[group.itemsKey] : [];
          const rows = items.length ? items : [{ name: 'Sin partidas', amount: 0 }];
          const total = rows.reduce((sum, item) => sum + toNumber(item.amount), 0);

          ensureRoom(24);
          doc.fontSize(8).fillColor(BRAND_BLUE).text(group.title, margin + 8, doc.y, { width: contentW - 16 });
          doc.moveDown(0.2);

          rows.forEach((item) => {
            ensureRoom(15);
            const y = doc.y;
            doc.fontSize(8).fillColor('#475569')
              .text(item.name || 'Partida', margin + 16, y + 2, { width: contentW * 0.62, ellipsis: true });
            doc.fontSize(8).fillColor(TEXT_DARK)
              .text(fmtMoneyShort(item.amount), margin + contentW * 0.68, y + 2, { width: contentW * 0.28, align: 'right' });
            doc.y = y + 14;
          });

          ensureRoom(17);
          doc.save();
          doc.lineWidth(0.4).moveTo(margin + 16, doc.y).lineTo(margin + contentW, doc.y).stroke('#DDE7F2');
          doc.restore();
          doc.fontSize(8).fillColor(BRAND_BLUE)
            .text(`Total ${group.title.toLowerCase()}`, margin + 16, doc.y + 4, { width: contentW * 0.62 });
          doc.text(fmtMoneyShort(total), margin + contentW * 0.68, doc.y + 4, { width: contentW * 0.28, align: 'right' });
          doc.y += 22;
        });

        doc.moveDown(0.35);
      });
    }

    function drawCreditLineDetails(doc, financialData = {}, meta) {
      const lines = Array.isArray(financialData.creditLines) ? financialData.creditLines : [];
      if (!lines.length) return;

      const margin = doc.page.margins.left;
      const contentW = doc.page.width - margin * 2;
      const bottom = doc.page.height - doc.page.margins.bottom - 26;
      const ensureRoom = (height) => {
        if (doc.y + height > bottom) {
          doc.addPage();
          header(doc, meta);
          sectionTitle(doc, 'Detalle de lineas de credito');
        }
      };

      ensureRoom(28);
      doc.fontSize(10).fillColor(BRAND_BLUE).text('Detalle de lineas y partidas', margin);
      doc.moveDown(0.45);

      lines.forEach((line, idx) => {
        const name = line.name || `Linea ${idx + 1}`;
        const disbursed = toNumber(line.disbursementAmount ?? line.disbursedAmount);
        const amortized = toNumber(line.totalRecovered ?? line.amortizedAmount);
        const balance = toNumber(line.balanceAfterSales ?? line.debt);
        const entries = Array.isArray(line.entries) && line.entries.length ? line.entries : [];

        ensureRoom(34);
        const lineY = doc.y;
        doc.fontSize(9).fillColor(TEXT_DARK).text(name, margin, lineY, { width: contentW * 0.45 });
        doc.fontSize(8).fillColor(TEXT_MUTED).text(
          `${fmtMoneyShort(disbursed)} desemb. - ${fmtMoneyShort(amortized)} amort. - ${fmtMoneyShort(balance)} saldo`,
          margin + contentW * 0.45,
          lineY,
          { width: contentW * 0.55, align: 'right' }
        );
        doc.y = lineY + 15;

        const rows = entries.length
          ? entries.map((entry) => {
              const loanNumber = clean(entry.loanNumber) || 'Partida';
              const due = entry.maturityDate ? new Date(entry.maturityDate).toISOString().slice(0, 10) : 'sin venc.';
              return {
                label: `${loanNumber} - vence ${due}`,
                value: `${fmtMoneyShort(entry.disbursementAmount)} desemb. - ${fmtMoneyShort(entry.amortizedAmount)} amort.`
              };
            })
          : [{ label: 'Sin partidas manuales registradas', value: '-' }];

        if (toNumber(line.allocatedAmortized) > 0) {
          rows.push({
            label: 'Amortizaciones por ventas',
            value: fmtMoneyShort(line.allocatedAmortized)
          });
        }

        drawDataTable(doc, {
          columns: ['Partida', 'Detalle'],
          rows,
          total: null,
          maxRows: 12
        });
      });
    }

    function buildExecutiveKpis({ project, summary, datasets }) {
      const kpis = datasets?.kpis || {};
      const units = kpis.units || summary.units || {};
      const loan = kpis.loan || {};
      const cpp = kpis.cpp || {};
      const permits = kpis.permits || {};

      const top = summary.periodLabel ? [
        { label: 'Periodo', value: summary.periodLabel },
        { label: 'Tipo de proyecto', value: summary.projectType || 'No definido' },
        { label: 'Sociedad promotora', value: summary.promoterCompanyName || 'No definido' },
        { label: 'Tipo promotor', value: summary.promoterType || 'No definido' },
        { label: 'Perfil promotor', value: summary.promoterCategory || 'No definido' },
        { label: 'Unidades con actividad', value: fmtNum(summary.units?.total ?? units.total) },
        { label: 'Vendidas con actividad', value: fmtNum(summary.units?.sold ?? units.sold) },
        { label: 'CPP del periodo', value: fmtNum(cpp.active) },
        { label: 'Permisos del periodo', value: `${fmtNum(permits.approved)} A / ${fmtNum(permits.inProcess)} T` },
        { label: 'Finanzas historicas', value: 'No disponibles' },
      ] : [
        { label: 'Tipo de proyecto', value: summary.projectType || 'No definido' },
        { label: 'Sociedad promotora', value: summary.promoterCompanyName || 'No definido' },
        { label: 'Tipo promotor', value: summary.promoterType || 'No definido' },
        { label: 'Perfil promotor', value: summary.promoterCategory || 'No definido' },
        { label: 'Monto de financiamiento aprobado', value: fmtMoneyShort(project?.loanApproved ?? loan.approved) },
        { label: 'Desembolsado', value: fmtMoneyShort(project?.loanDisbursed ?? loan.disbursed) },
        { label: 'Estimación total de costes', value: fmtMoneyShort(project?.budgetApproved) },
        { label: 'Gasto', value: fmtMoneyShort(project?.budgetSpent ?? datasets?.financial?.totals?.disbursed) },
        { label: 'Unidades totales', value: fmtNum(summary.units?.total ?? units.total) },
        { label: 'Unidades vendidas', value: fmtNum(summary.units?.sold ?? units.sold) },
      ];

      const operational = [
        { label: 'Progreso global', value: `${fmtNum(kpis.progressPct ?? summary.progressPct)}%` },
        {
          label: 'Unidades',
          value: `${fmtNum(units.total ?? summary.units?.total)} totales`,
          sub: `${fmtNum(units.available ?? summary.units?.available)} disp · ${fmtNum(units.sold ?? summary.units?.sold)} vend · ${fmtNum(units.escrituradas ?? summary.units?.escrituradas)} escr.`
        },
        { label: 'Absorción 3m', value: `${fmtNum(kpis.absorption3m)} u/mes` },
        { label: 'Ticket promedio', value: fmtMoneyShort(kpis.avgTicket) },
        { label: 'Inventario a valor', value: fmtMoneyShort(kpis.inventoryValue) },
        {
          label: 'CPP activas',
          value: fmtNum(cpp.active),
          sub: `Pendientes de ejecución · 30d:${fmtNum(cpp.due30)} · 60d:${fmtNum(cpp.due60)} · 90d:${fmtNum(cpp.due90)}`
        },
        {
          label: 'Permisos',
          value: `${fmtNum(permits.approved)} A / ${fmtNum(permits.inProcess)} T / ${fmtNum(permits.pending)} P`,
          sub: `${fmtNum(permits.pct)}%`
        },
        { label: 'Hipotecas 30d', value: fmtNum(kpis.clientMortgages30d) },
      ];

      const commercial = [
        {
          label: 'Ventas',
          value: `${fmtNum(summary.units?.sold ?? units.sold)}/${fmtNum(summary.units?.total ?? units.total)}`,
          sub: `${summary.units?.total ? Math.round((summary.units.sold || 0) * 100 / summary.units.total) : 0}% vendido`
        },
        {
          label: 'CPP activas',
          value: fmtNum(cpp.active),
          sub: `Pendientes de ejecución · 30d:${fmtNum(cpp.due30)} · 60d:${fmtNum(cpp.due60)} · 90d:${fmtNum(cpp.due90)}`
        },
      ];

      return { top, operational, commercial };
    }

    function drawKpiGrid(doc, items, { columns = 3, tone = 'blue' } = {}) {
      const margin = doc.page.margins.left;
      const contentW = doc.page.width - margin * 2;
      const gap = 10;
      const cardW = (contentW - gap * (columns - 1)) / columns;
      const cardH = 64;
      const startY = doc.y;
      const accent = tone === 'green' ? '#0F766E' : (tone === 'purple' ? '#5B4BDB' : BRAND_BLUE);
      const pale = tone === 'green' ? '#ECFDF5' : (tone === 'purple' ? '#F1EFFE' : BRAND_BLUE_SOFT);

      items.forEach((item, idx) => {
        const col = idx % columns;
        const row = Math.floor(idx / columns);
        const x = margin + col * (cardW + gap);
        const y = startY + row * (cardH + gap);

        doc.save();
        roundRect(doc, x, y, cardW, cardH, 8).fill('#FFFFFF').stroke('#DDE7F2');
        doc.rect(x, y, 4, cardH).fill(accent);
        roundRect(doc, x + cardW - 32, y + 8, 18, 18, 9).fill(pale);
        doc.restore();

        doc.fontSize(7).fillColor(accent).text(String(item.label || '').toUpperCase(), x + 12, y + 10, { width: cardW - 50, ellipsis: true });
        doc.fontSize(16).fillColor(TEXT_DARK).text(item.value || '0', x + 12, y + 27, { width: cardW - 24, ellipsis: true });
        if (item.sub) {
          doc.fontSize(7).fillColor(TEXT_MUTED).text(item.sub, x + 12, y + 48, { width: cardW - 24, ellipsis: true });
        }
      });

      const rows = Math.ceil(items.length / columns);
      doc.y = startY + rows * (cardH + gap) + 4;
    }

    function drawKpiSection(doc, title, items, opts = {}) {
      const margin = doc.page.margins.left;
      const contentW = doc.page.width - margin * 2;
      const columns = opts.columns || 3;
      const rows = Math.ceil(items.length / columns);
      const gridH = rows * 74 - 10;
      const sectionH = 34 + gridH + 14;
      const contentBottom = doc.page.height - doc.page.margins.bottom - 26;
      let sectionY = doc.y;

      // Las tarjetas usan coordenadas absolutas. Si la seccion no cabe completa,
      // PDFKit paginaria cada texto desbordado por separado y generaria paginas
      // casi vacias. Mantenemos el bloque unido en una pagina nueva.
      if (sectionY + sectionH > contentBottom) {
        doc.addPage();
        if (opts.meta) header(doc, opts.meta);
        sectionY = doc.y;
      }

      doc.save();
      roundRect(doc, margin, sectionY, contentW, sectionH, 10).fill('#F8FAFC').stroke('#DDE7F2');
      doc.rect(margin, sectionY, contentW, 30).fill(BRAND_BLUE_SOFT);
      doc.restore();

      doc.fontSize(10).fillColor(BRAND_BLUE).text(title, margin + 14, sectionY + 9, { width: contentW - 28 });
      doc.y = sectionY + 42;
      drawKpiGrid(doc, items, { columns, tone: opts.tone || 'blue' });
      doc.y = sectionY + sectionH + 12;
    }

    function drawChart(doc, { title, dataUrl, datasets, meta }) {
      const margin = doc.page.margins.left;
      const bottom = doc.page.height - doc.page.margins.bottom - 26;
      const ensureRoom = (height) => {
        if (doc.y + height > bottom) {
          doc.addPage();
          header(doc, meta);
          sectionTitle(doc, title);
        }
      };

      doc.fontSize(13).fillColor(TEXT_DARK).text(title, margin);
      doc.moveDown(0.4);

      const buf = dataUrlToBuffer(dataUrl);
      if (buf) {
        const imgTop = doc.y;
        const imgH = 205;

        doc.image(buf, margin, imgTop, { fit: [doc.page.width - margin * 2, imgH], align: 'center' });
        doc.y = imgTop + imgH + 12;
      } else {
        doc.fontSize(10).fillColor(TEXT_MUTED).text(
          summary.periodLabel ? 'Datos tabulados del periodo seleccionado.' : 'Grafica no disponible.',
          margin
        );
        doc.moveDown(0.6);
      }

      const normalizedChartTitle = String(title || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const looseChartTitle = normalizedChartTitle.replace(/[^a-z]/g, '');

      if (
        normalizedChartTitle === 'comparacion por fase' ||
        normalizedChartTitle === 'comparacion por fase (fuentes)' ||
        normalizedChartTitle.includes('comparacion por fase (fuentes') ||
        (looseChartTitle.includes('comparaci') && looseChartTitle.includes('fuentes'))
      ) {
        drawFinancePhaseDetails(doc, exportedFinancePhases, meta);
      } else if (
        normalizedChartTitle === 'lineas de credito' ||
        normalizedChartTitle.includes('lineas de credito') ||
        (looseChartTitle.includes('line') && looseChartTitle.includes('credito'))
      ) {
        drawDataTable(doc, chartRows(title, datasets));
        drawCreditLineDetails(doc, datasets.financial || {}, meta);
      } else {
        if (title === 'Avances registrados en el periodo') {
          const periodActivity = datasets.periodActivity || {};
          const periodComparison = datasets.periodComparison || {};
          const totals = periodActivity.totals || {};
          const rows = [];
          if (periodComparison.period) rows.push(`Periodo actual: ${periodComparison.period}`);
          if (periodComparison.previousPeriod) rows.push(`Periodo comparativo: ${periodComparison.previousPeriod}`);
          if (totals.events != null) rows.push(`Avances registrados: ${fmtNum(totals.events)}`);
          if (totals.contracts != null) rows.push(`Ventas formalizadas: ${fmtNum(totals.contracts)}`);
          if (totals.cpp != null) rows.push(`CPP emitidos: ${fmtNum(totals.cpp)}`);
          if (totals.photos != null) rows.push(`Fotos subidas: ${fmtNum(totals.photos)}`);
          if (totals.disbursedAmount != null) rows.push(`Desembolsos recibidos: ${fmtMoneyShort(totals.disbursedAmount)}`);
          if (rows.length) {
            doc.fontSize(10).fillColor(TEXT_DARK).text('Resumen del periodo:', margin, doc.y, { width: doc.page.width - margin * 2 });
            doc.moveDown(0.2);
            rows.forEach((line) => {
              doc.fontSize(9).fillColor(TEXT_MUTED).text(`• ${line}`, { indent: 10, width: doc.page.width - margin * 2 - 10 });
            });
            doc.moveDown(0.5);
          }
        }
        drawDataTable(doc, chartRows(title, datasets));
      }

      const insights = buildInsights(title, datasets);
      if (insights.length) {
        ensureRoom(42 + insights.length * 12);
        doc.fontSize(10).fillColor(BRAND_BLUE).text('Notas:', margin);
        doc.moveDown(0.2);
        doc.fontSize(8).fillColor('#475569');
        insights.forEach(t => doc.text(`• ${t}`, margin));
      }

      doc.moveDown(0.6);
    }

    function drawLegalProgressMatrix(doc, legalData = {}, meta) {
      const milestones = Array.isArray(legalData.milestones) ? legalData.milestones : [];
      const units = Array.isArray(legalData.progressByUnit) ? legalData.progressByUnit : [];
      if (!milestones.length || !units.length) return;

      const stateStyle = {
        completed: { fill: '#173B87', text: '#FFFFFF', symbol: 'C' },
        in_progress: { fill: '#D97706', text: '#FFFFFF', symbol: 'T' },
        pending: { fill: '#FFFFFF', text: '#64748B', symbol: 'P' },
        not_applicable: { fill: '#E2E8F0', text: '#64748B', symbol: '-' }
      };
      const shortLabels = {
        occupancyPermit: 'P. ocup.',
        releaseMinute: 'M. lib.',
        segregationMinute: 'M. venta',
        mortgageMinute: 'M. hip.',
        registryEntry: 'Entrada RP',
        registration: 'Inscrip.',
        disbursement: 'Desemb.'
      };

      let margin;
      let contentW;
      let unitW;
      let progressW;
      let stepW;
      let bottom;
      const rowH = 18;
      const headerH = 42;

      const totals = milestones.map(milestone => {
        const steps = units.map(unit => unit?.milestones?.[milestone.key] || { status: 'pending' });
        const applicable = steps.filter(step => step.status !== 'not_applicable');
        return {
          complete: applicable.filter(step => step.status === 'completed').length,
          applicable: applicable.length
        };
      });

      const drawLegend = () => {
        const y = doc.y;
        const items = [
          ['C', 'Completado', stateStyle.completed],
          ['T', 'En tramite', stateStyle.in_progress],
          ['P', 'Pendiente', stateStyle.pending],
          ['-', 'No aplica', stateStyle.not_applicable]
        ];
        let x = margin;
        items.forEach(([symbol, label, style]) => {
          doc.save();
          roundRect(doc, x, y, 14, 14, 3).fill(style.fill).stroke('#CBD5E1');
          doc.restore();
          doc.fontSize(6).fillColor(style.text).text(symbol, x, y + 4, { width: 14, align: 'center' });
          doc.fontSize(7).fillColor(TEXT_MUTED).text(label, x + 19, y + 3, { width: 66 });
          x += 86;
        });
        doc.y = y + 22;
      };

      const drawMatrixHeader = () => {
        const y = doc.y;
        doc.save();
        doc.rect(margin, y, contentW, headerH).fill(BRAND_BLUE_SOFT).stroke('#CBD5E1');
        doc.restore();
        doc.fontSize(7).fillColor(BRAND_BLUE).text('Unidad', margin + 5, y + 15, { width: unitW - 10 });

        milestones.forEach((milestone, index) => {
          const x = margin + unitW + index * stepW;
          const label = shortLabels[milestone.key] || milestone.shortLabel || milestone.label;
          doc.save();
          doc.lineWidth(0.35).moveTo(x, y).lineTo(x, y + headerH).stroke('#CBD5E1');
          doc.restore();
          doc.fontSize(5.5).fillColor(BRAND_BLUE).text(label, x + 2, y + 7, {
            width: stepW - 4,
            height: 19,
            align: 'center',
            ellipsis: true
          });
          doc.fontSize(5.5).fillColor(TEXT_MUTED).text(
            `${totals[index].complete}/${totals[index].applicable}`,
            x + 2,
            y + 29,
            { width: stepW - 4, align: 'center' }
          );
        });

        const progressX = margin + unitW + milestones.length * stepW;
        doc.save();
        doc.lineWidth(0.35).moveTo(progressX, y).lineTo(progressX, y + headerH).stroke('#CBD5E1');
        doc.restore();
        doc.fontSize(6).fillColor(BRAND_BLUE).text('Avance', progressX + 2, y + 15, { width: progressW - 4, align: 'center' });
        doc.y = y + headerH;
      };

      const addMatrixPage = (continuation = false) => {
        doc.addPage({
          size: 'LETTER',
          layout: 'landscape',
          margins: { top: 36, bottom: 36, left: 28, right: 28 }
        });
        header(doc, meta);
        sectionTitle(doc, 'Resumen Legal');
        doc.fontSize(13).fillColor(TEXT_DARK).text(
          continuation ? 'Matriz de avance legal por unidad - continuacion' : 'Matriz de avance legal por unidad',
          doc.page.margins.left
        );
        doc.moveDown(0.35);
        margin = doc.page.margins.left;
        contentW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        unitW = 104;
        progressW = 42;
        stepW = (contentW - unitW - progressW) / milestones.length;
        bottom = doc.page.height - doc.page.margins.bottom - 26;
        drawLegend();
        drawMatrixHeader();
      };

      addMatrixPage(false);
      units.forEach((unit, rowIndex) => {
        if (doc.y + rowH > bottom) addMatrixPage(true);
        const y = doc.y;
        if (rowIndex % 2 === 1) {
          doc.save();
          doc.rect(margin, y, contentW, rowH).fill('#F8FAFC');
          doc.restore();
        }
        doc.save();
        doc.lineWidth(0.25).moveTo(margin, y + rowH).lineTo(margin + contentW, y + rowH).stroke('#E2E8F0');
        doc.restore();
        doc.fontSize(6.5).fillColor(TEXT_DARK).text(unit.unit || 'Unidad', margin + 5, y + 3, { width: unitW - 10, ellipsis: true });
        doc.fontSize(5.5).fillColor(TEXT_MUTED).text(unit.bank || '', margin + 5, y + 10, { width: unitW - 10, ellipsis: true });

        let completed = 0;
        let applicable = 0;
        milestones.forEach((milestone, index) => {
          const step = unit?.milestones?.[milestone.key] || { status: 'pending' };
          const style = stateStyle[step.status] || stateStyle.pending;
          if (step.status !== 'not_applicable') applicable++;
          if (step.status === 'completed') completed++;
          const x = margin + unitW + index * stepW;
          const boxSize = 11;
          const boxX = x + (stepW - boxSize) / 2;
          doc.save();
          roundRect(doc, boxX, y + 3.5, boxSize, boxSize, 2).fill(style.fill).stroke('#CBD5E1');
          doc.restore();
          doc.fontSize(5.5).fillColor(style.text).text(style.symbol, boxX, y + 6, { width: boxSize, align: 'center' });
        });

        const progressX = margin + unitW + milestones.length * stepW;
        doc.fontSize(6.5).fillColor(BRAND_BLUE).text(`${completed}/${applicable}`, progressX + 2, y + 6, { width: progressW - 4, align: 'center' });
        doc.y = y + rowH;
      });
      doc.y += 6;
    }

    async function drawBeforeAfter(doc, beforeAfter, meta) {
      const margin = doc.page.margins.left;
      const items = (beforeAfter || [])
        .map((item, index) => {
          if (typeof item === 'string') return { src: item, index, tag: '' };
          return {
            src: item?.src || item?.dataUrl || '',
            documentId: String(item?.documentId || item?.docId || item?._id || '').trim(),
            index,
            tag: String(item?.tag || item?.baTag || '').trim().toUpperCase(),
            label: String(item?.label || item?.name || '').trim(),
            description: String(item?.description || item?.notes || '').trim(),
            phase: String(item?.phase || item?.etapa || '').trim(),
            pairKey: String(item?.pairKey || item?.comparisonKey || '').trim(),
            createdAt: item?.createdAt || item?.date || null
          };
        })
        .filter(item => item.src)
        .sort((a, b) => {
          const aTime = a.createdAt ? new Date(a.createdAt).getTime() : a.index;
          const bTime = b.createdAt ? new Date(b.createdAt).getTime() : b.index;
          return aTime - bTime;
        });

      if (!items.length) {
        doc.fontSize(10).fillColor('#6b7280')
          .text('No hay imagenes de Antes/Despues disponibles.', margin);
        return;
      }

      const pairs = [];
      const keyed = new Map();
      const unkeyedBefore = [];
      const unkeyedAfter = [];
      const legacy = [];
      items.forEach(item => {
        const isBefore = item.tag === 'BEFORE' || item.tag === 'ANTES';
        const isAfter = item.tag === 'AFTER' || item.tag === 'DESPUES';
        if (!isBefore && !isAfter) {
          legacy.push(item);
          return;
        }
        if (item.pairKey) {
          if (!keyed.has(item.pairKey)) keyed.set(item.pairKey, { before: null, after: null });
          keyed.get(item.pairKey)[isBefore ? 'before' : 'after'] = item;
          return;
        }
        (isBefore ? unkeyedBefore : unkeyedAfter).push(item);
      });
      keyed.forEach(pair => pairs.push(pair));
      const taggedCount = Math.max(unkeyedBefore.length, unkeyedAfter.length);
      for (let i = 0; i < taggedCount; i++) {
        pairs.push({ before: unkeyedBefore[i] || null, after: unkeyedAfter[i] || null });
      }
      for (let i = 0; i < legacy.length; i += 2) {
        pairs.push({ before: legacy[i] || null, after: legacy[i + 1] || null });
      }

      const colGap = 14;
      const pageW = doc.page.width - margin * 2;
      const colW = (pageW - colGap) / 2;
      const imgH = 155;
      const cardH = imgH + 74;
      const bottom = () => doc.page.height - doc.page.margins.bottom - 26;

      const addPhotoPage = () => {
        doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
        header(doc, meta);
        sectionTitle(doc, 'Evidencia fotografica - continuacion');
      };

      const formatPhotoDate = value => {
        if (!value) return '';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
      };

      for (let i = 0; i < pairs.length; i++) {
        const pair = pairs[i];
        if (doc.y + cardH + 24 > bottom()) addPhotoPage();

        const y = doc.y;
        doc.fontSize(9).fillColor(TEXT_DARK).text(`Comparativa ${i + 1}`, margin, y, { width: pageW });
        const cardY = y + 17;
        const drawPhotoCard = async (item, x, label, bandColor) => {
          doc.save();
          roundRect(doc, x, cardY, colW, cardH, 8).fill('#FFFFFF').stroke('#DDE7F2');
          doc.rect(x + 8, cardY + 31, colW - 16, imgH).fill('#F1F5F9');
          doc.restore();

          if (!item) {
            doc.fontSize(9).fillColor(TEXT_MUTED).text(`Sin fotografia de ${label.toLowerCase()}`, x + 10, cardY + 92, {
              width: colW - 20,
              align: 'center'
            });
            doc.save();
            doc.rect(x, cardY, colW, 25).fill(bandColor);
            doc.restore();
            doc.fontSize(10).fillColor('#FFFFFF').text(label, x + 10, cardY + 8, { width: colW - 20, align: 'center' });
            return;
          }
          const b = await anyImageToBuffer(item.src, item);
          if (b) {
            try {
              doc.image(b, x + 8, cardY + 31, { fit: [colW - 16, imgH], align: 'center', valign: 'center' });
            } catch (error) {
              console.warn('[PDF] No pude interpretar la imagen:', item.documentId || item.src, error?.message || error);
              doc.fontSize(9).fillColor(TEXT_MUTED).text('Formato de imagen no compatible', x + 10, cardY + 92, { width: colW - 20, align: 'center' });
            }
          } else {
            doc.fontSize(9).fillColor(TEXT_MUTED).text('Imagen no disponible', x + 10, cardY + 92, { width: colW - 20, align: 'center' });
          }
          doc.save();
          doc.rect(x, cardY, colW, 25).fill(bandColor);
          doc.restore();
          doc.fontSize(10).fillColor('#FFFFFF').text(label, x + 10, cardY + 8, { width: colW - 20, align: 'center' });
          const metaParts = [item.label, item.phase, formatPhotoDate(item.createdAt)].filter(Boolean);
          doc.fontSize(7).fillColor(TEXT_MUTED).text(metaParts.join(' | ') || 'Sin detalle adicional', x + 9, cardY + 191, {
            width: colW - 18,
            height: 12,
            ellipsis: true
          });
          if (item.description) {
            doc.fontSize(6.5).fillColor(TEXT_MUTED).text(item.description, x + 9, cardY + 205, {
              width: colW - 18,
              height: 15,
              ellipsis: true
            });
          }
        };

        await drawPhotoCard(pair.before, margin, 'ANTES', '#64748B');
        await drawPhotoCard(pair.after, margin + colW + colGap, 'DESPUES', '#0F766E');
        doc.y = cardY + cardH + 14;
      }
    }

    function drawPhaseCompositionComparison(doc, phaseName, variants = []) {
      const margin = doc.page.margins.left;
      const contentW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const gap = 14;
      const colW = (contentW - gap) / 2;
      const startY = doc.y;

      doc.fontSize(15).fillColor(TEXT_DARK).text(`Composicion de usos - ${phaseName}`, margin, startY, {
        width: contentW
      });
      const panelY = startY + 28;
      const panelH = 475;

      variants.forEach((variant, index) => {
        const x = margin + index * (colW + gap);
        doc.save();
        roundRect(doc, x, panelY, colW, panelH, 9).fill('#FFFFFF').stroke('#DDE7F2');
        doc.rect(x, panelY, colW, 30).fill(index === 0 ? BRAND_BLUE_SOFT : '#ECFDF5');
        doc.restore();
        doc.fontSize(10).fillColor(index === 0 ? BRAND_BLUE : '#0F766E').text(variant.label, x + 10, panelY + 10, {
          width: colW - 20,
          align: 'center'
        });

        const imageTop = panelY + 42;
        const imageH = 180;
        const buffer = dataUrlToBuffer(variant.dataUrl);
        if (buffer) {
          doc.image(buffer, x + 10, imageTop, { fit: [colW - 20, imageH], align: 'center', valign: 'center' });
        } else {
          doc.fontSize(9).fillColor(TEXT_MUTED).text('Grafica no disponible', x + 10, imageTop + 78, {
            width: colW - 20,
            align: 'center'
          });
        }

        const table = chartRows(variant.title, datasets);
        const rows = Array.isArray(table?.rows) ? table.rows : [];
        let rowY = panelY + 237;
        const visibleRows = rows.slice(0, 8);
        visibleRows.forEach((row, rowIndex) => {
          if (rowIndex % 2 === 1) {
            doc.save();
            doc.rect(x + 8, rowY, colW - 16, 22).fill('#F8FAFC');
            doc.restore();
          }
          doc.fontSize(7).fillColor(TEXT_DARK).text(row.label || '', x + 12, rowY + 7, {
            width: colW * 0.52,
            height: 10,
            ellipsis: true
          });
          doc.fontSize(7).fillColor(TEXT_MUTED).text(row.value || '', x + colW * 0.55, rowY + 7, {
            width: colW * 0.4 - 12,
            align: 'right',
            height: 10,
            ellipsis: true
          });
          rowY += 22;
        });
        if (rows.length > visibleRows.length) {
          doc.fontSize(7).fillColor(TEXT_MUTED).text(`+ ${rows.length - visibleRows.length} lineas adicionales`, x + 12, rowY + 5, {
            width: colW - 24
          });
          rowY += 18;
        }
        if (table?.total) {
          doc.save();
          doc.moveTo(x + 10, rowY).lineTo(x + colW - 10, rowY).stroke('#CBD5E1');
          doc.restore();
          doc.fontSize(7.5).fillColor(TEXT_DARK).text(table.total.label || 'Total', x + 12, rowY + 7, {
            width: colW * 0.48
          });
          doc.fontSize(7.5).fillColor(index === 0 ? BRAND_BLUE : '#0F766E').text(table.total.value || '', x + colW * 0.5, rowY + 7, {
            width: colW * 0.45 - 12,
            align: 'right'
          });
        }
      });
      doc.y = panelY + panelH + 8;
    }

        const CHART_ORDER = [
      {
        section: 'Resumen Comercial',
        items: [
          'Estatus lotes / unidades',
          'Ventas mensuales',
          'Ventas por modelo de vivienda',
          'Estatus bancario de operaciones financiadas',
          'CPP por banco',
          'Modalidad de compra',
          'Tipo de empresa de compradores',
          'Perfil laboral de compradores',
          'Sexo de compradores',
          'Composición de compradores',
          'Ingresos mensuales declarados',
          'Vía de captación'
        ]
      },
      {
        section: 'Resumen Legal',
        items: [
          'Minutas',
          'Avance legal por etapa'
        ]
      },
      {
        section: 'Resumen Técnico',
        items: [
          'Estatus construcción',
          'Modelos de vivienda',
          'Duración de la fase',
          'Permisos por institución'
        ]
      },
      {
        section: 'Resumen Financiero',
        items: [
          'Comparación por fase (Usos)',
          'Comparación por fase (Fuentes)',
          'Líneas de crédito',
          'Cobertura CPPs vigentes vs. deuda bancaria pendiente'
        ]
      }
    ];

    const financialChartSection = CHART_ORDER.find(section => section.section === 'Resumen Financiero');
    if (financialChartSection) {
      for (const phase of (exportedFinancePhases || [])) {
        const phaseName = phase?.name || phase?.title || phase?.phase || 'Fase';
        if ((phase?.planUses || []).some(item => toNumber(item?.amount) > 0)) {
          financialChartSection.items.push(`Composición de usos - ${phaseName} - Estimación`);
        }
        if ((phase?.uses || []).some(item => toNumber(item?.amount) > 0)) {
          financialChartSection.items.push(`Composición de usos - ${phaseName} - Realidad`);
        }
      }
      const normalizeFinancialChartTitle = value => String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();
      for (const title of Object.keys(charts || {})) {
        const normalized = normalizeFinancialChartTitle(title);
        const isFinancialDetail = normalized.startsWith('desviacion temporal - ')
          || normalized.startsWith('grafica lineas fase ');
        if (isFinancialDetail && !financialChartSection.items.includes(title)) {
          financialChartSection.items.push(title);
        }
      }
    }

    if (format === 'pptx') {
      const evidence = [];
      for (const item of beforeAfter) {
        const buffer = await anyImageToBuffer(item?.src || item?.path || '', item);
        const data = presentationImageData(buffer);
        if (!data) continue;
        evidence.push({
          data,
          tag: String(item?.tag || item?.baTag || '').toUpperCase() === 'AFTER' ? 'AFTER' : 'BEFORE'
        });
      }
      const presentation = await buildExecutiveSummaryPowerPoint({
        summary,
        datasets,
        charts,
        beforeAfter: evidence
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      res.setHeader('Content-Disposition', `attachment; filename="${reportFilename('pptx')}"`);
      return res.end(presentation);
    }

    if (format === 'xlsx') {
      const ventaForUnit = unit => ventasByCurrentKey.get(`UNIT:${String(unit?._id || '')}`)
        || ventasByCurrentKey.get(`LOT:${unitKey(unit?.manzana, unit?.lote)}`)
        || {};
      const datoRows = (units || []).map(unit => buildDatoUnicoExportRow(unit, ventaForUnit(unit)));
      const movementRows = buildExecutiveMovementRows(financeDocument || {});
      const chartGroups = [];

      for (const section of CHART_ORDER) {
        if (section.section === 'Resumen Financiero') continue;
        for (const title of (section.items || [])) {
          const table = chartRows(title, datasets);
          const group = chartGroupFromTable(section.section, title, table);
          if (group) chartGroups.push(group);
        }
      }

      const coverageTitle = 'Cobertura CPPs vigentes vs. deuda bancaria pendiente';
      const coverageTable = chartRows(coverageTitle, datasets);
      const coverageGroup = chartGroupFromTable('Resumen Financiero', coverageTitle, coverageTable);
      if (coverageGroup) chartGroups.push(coverageGroup);
      chartGroups.push(...buildExecutiveFinancialChartGroups(financeDocument || {}, movementRows));

      summary.salesAmount = datoRows.reduce((total, row) => total + numberValue(row['PRECIO DE VENTA']), 0);
      summary.cppAmount = datoRows.reduce((total, row) => total + numberValue(row['MONTO CPP']), 0);

      const workbookBuffer = await buildExecutiveSummaryWorkbook({
        summary,
        datoRows,
        movementRows,
        chartGroups
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${reportFilename('xlsx')}"`);
      return res.end(workbookBuffer);
    }

    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ margin: 40, bufferPages: true, autoFirstPage: false });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${reportFilename('pdf')}"`);
    doc.pipe(res);

    doc.addPage();
    coverPageV2(doc, {
      projectName: summary.projectName,
      updatedAt: summary.updatedAt,
      summary,
      periodActivity: exportedPeriodActivity
    });

    if (reportPeriod) {
      const activity = exportedPeriodActivity || { counts: [], events: [], totals: {} };
      const totals = activity.totals || {};

      doc.addPage();
      header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
      sectionTitle(doc, 'Avances registrados en el periodo');
      drawKpiSection(doc, 'Actividad acreditada por fecha', [
        { label: 'Avances', value: fmtNum(totals.events) },
        { label: 'Ventas formalizadas', value: fmtNum(totals.contracts), sub: fmtMoneyShort(totals.salesAmount) },
        { label: 'CPP emitidos', value: fmtNum(totals.cpp), sub: fmtMoneyShort(totals.cppAmount) },
        { label: 'Documentos / fotos', value: fmtNum(totals.documents), sub: `${fmtNum(totals.photos)} fotos` },
        { label: 'Tareas completas', value: fmtNum(totals.milestones) },
        { label: 'Desembolsos', value: fmtMoneyShort(totals.disbursedAmount) }
      ], {
        columns: 3,
        tone: 'green',
        meta: { projectName: summary.projectName, updatedAt: summary.updatedAt }
      });
      drawDataTable(doc, {
        columns: ['Tipo de avance', 'Cantidad'],
        rows: (activity.counts || []).length
          ? activity.counts.map(item => ({ label: item.type, value: fmtNum(item.count) }))
          : [{ label: 'Sin avances fechados registrados en el periodo', value: '0' }],
        total: { label: 'Total avances registrados', value: fmtNum(totals.events) }
      });

      const activityChart = charts['Avances registrados en el periodo'];
      if (activityChart) {
        doc.addPage();
        header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
        sectionTitle(doc, 'Distribucion de avances del periodo');
        drawChart(doc, {
          title: 'Avances registrados en el periodo',
          dataUrl: activityChart,
          datasets,
          meta: { projectName: summary.projectName, updatedAt: summary.updatedAt }
        });
      }

      doc.addPage();
      header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
      sectionTitle(doc, 'Detalle de actividad registrada');
      drawDataTable(doc, {
        columns: ['Avance / detalle', 'Fecha'],
        rows: (activity.events || []).length
          ? activity.events.map(event => ({
              label: `[${event.type}] ${event.detail || ''}`,
              value: event.date ? new Date(event.date).toISOString().slice(0, 10) : 'N/D'
            }))
          : [{ label: 'No se encontraron hitos con fecha en el periodo', value: '-' }],
        total: activity.events?.length ? { label: 'Eventos listados', value: fmtNum(activity.events.length) } : null,
        maxRows: 30
      });

      if (Array.isArray(beforeAfter) && beforeAfter.length > 0) {
        doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
        header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
        sectionTitle(doc, 'Evidencia fotografica del periodo');
        await drawBeforeAfter(doc, beforeAfter, {
          projectName: summary.projectName,
          updatedAt: summary.updatedAt
        });
      }

      doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
      backCoverPageV2(doc, { projectName: summary.projectName });
      const periodPages = doc.bufferedPageRange();
      for (let i = periodPages.start; i < periodPages.start + periodPages.count; i++) {
        doc.switchToPage(i);
        if (i === periodPages.start || i === periodPages.start + periodPages.count - 1) continue;
        footer(doc, { page: i + 1, total: periodPages.count });
      }
      doc.end();
      return;
    }

    doc.addPage();
    header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
    sectionTitle(doc, 'Resumen ejecutivo de KPIs');

    const executiveKpis = buildExecutiveKpis({ project, summary, datasets });
    const executiveMeta = { projectName: summary.projectName, updatedAt: summary.updatedAt };
    drawKpiSection(doc, 'Finanzas', executiveKpis.top, { columns: 3, tone: 'blue', meta: executiveMeta });
    drawKpiSection(doc, 'Operación', executiveKpis.operational, { columns: 4, tone: 'green', meta: executiveMeta });
    drawKpiSection(doc, 'Comercial', executiveKpis.commercial, { columns: 4, tone: 'purple', meta: executiveMeta });

    doc.addPage();
    header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
    sectionTitle(doc, 'Riesgos y vencimientos');

    const riskRows = (summary.alerts || []).slice(0, 10).map(a => ({
      label: `[${a.type}] ${a.name}`,
      value: a.due ? new Date(a.due).toISOString().slice(0, 10) : 'N/D'
    }));
    drawDataTable(doc, {
      columns: ['Vencimiento próximo', 'Fecha'],
      rows: riskRows.length ? riskRows : [{ label: 'Sin vencimientos criticos', value: '-' }],
      total: riskRows.length ? { label: 'Total alertas <=120 dias', value: fmtNum(riskRows.length) } : null
    });

    const noteRows = (datasets.alerts?.notes || []).map(n => ({ label: n, value: '' }));
    if (noteRows.length) {
      drawDataTable(doc, {
        columns: ['Lectura ejecutiva', ''],
        rows: noteRows,
        total: null
      });
    }

    const hasBA = Array.isArray(beforeAfter) && beforeAfter.length > 0;
    if (hasBA) {
      doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
      header(doc, executiveMeta);
      sectionTitle(doc, 'Evidencia fotografica - Antes / Despues');
      await drawBeforeAfter(doc, beforeAfter, {
        projectName: summary.projectName,
        updatedAt: summary.updatedAt
      });
    }

    const normKey = (s) => String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();

    function findChartKey(chartsObj, expectedTitle) {
      const expected = normKey(expectedTitle);
      const keys = Object.keys(chartsObj || {});
      let k = keys.find(x => normKey(x) === expected);
      if (k) return k;
      k = keys.find(x => normKey(x).includes(expected) || expected.includes(normKey(x)));
      return k || null;
    }

    const chartsSafe = charts || {};
    const usedKeys = new Set();
    const compositionTitlesHandled = new Set();
    const compositionPhasePages = [];
    const hasUsefulTable = (title) => {
      const table = chartRows(title, datasets);
      if (!table || !Array.isArray(table.rows) || !table.rows.length) return false;
      if (table.rows.length === 1 && !table.total) {
        const label = String(table.rows[0]?.label || '').trim().toLowerCase();
        const value = String(table.rows[0]?.value || '').trim();
        if (!value || value === '0' || label === 'promedio') return false;
      }
      return true;
    };

    for (const phase of (exportedFinancePhases || [])) {
      const phaseName = phase?.name || phase?.title || phase?.phase || 'Fase';
      const planTitle = `Composición de usos - ${phaseName} - Estimación`;
      const realTitle = `Composición de usos - ${phaseName} - Realidad`;
      const planKey = findChartKey(chartsSafe, planTitle);
      const realKey = findChartKey(chartsSafe, realTitle);
      const hasPlan = Boolean(planKey && chartsSafe[planKey]) || hasUsefulTable(planTitle);
      const hasReal = Boolean(realKey && chartsSafe[realKey]) || hasUsefulTable(realTitle);
      if (!hasPlan && !hasReal) continue;

      compositionPhasePages.push({ phaseName, planTitle, realTitle, planKey, realKey });
      compositionTitlesHandled.add(planTitle);
      compositionTitlesHandled.add(realTitle);
      if (planKey) usedKeys.add(planKey);
      if (realKey) usedKeys.add(realKey);
    }

    for (const sec of CHART_ORDER) {
      const resolved = [];

      for (const expectedTitle of (sec.items || [])) {
        if (compositionTitlesHandled.has(expectedTitle)) continue;
        const realKey = findChartKey(chartsSafe, expectedTitle);
        if (realKey && chartsSafe[realKey]) {
          resolved.push({ expectedTitle, realKey });
        } else if (reportPeriod || hasUsefulTable(expectedTitle)) {
          resolved.push({ expectedTitle, realKey: null });
        }
      }

      const hasCompositionPages = sec.section === 'Resumen Financiero' && compositionPhasePages.length > 0;
      const hasLegalMatrix = sec.section === 'Resumen Legal'
        && Array.isArray(datasets.legal?.progressByUnit)
        && datasets.legal.progressByUnit.length > 0;
      if (!resolved.length && !hasCompositionPages && !hasLegalMatrix) continue;

      if (hasLegalMatrix) {
        drawLegalProgressMatrix(doc, datasets.legal, executiveMeta);
      }

      for (const { expectedTitle, realKey } of resolved) {
        if (realKey) usedKeys.add(realKey);

        doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
        header(doc, { projectName: summary.projectName, updatedAt: summary.updatedAt });
        sectionTitle(doc, sec.section);
        drawChart(doc, {
          title: expectedTitle,
          dataUrl: realKey ? chartsSafe[realKey] : null,
          datasets,
          meta: { projectName: summary.projectName, updatedAt: summary.updatedAt }
        });
      }

      if (hasCompositionPages) {
        for (const page of compositionPhasePages) {
          doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
          header(doc, executiveMeta);
          sectionTitle(doc, sec.section);
          drawPhaseCompositionComparison(doc, page.phaseName, [
            { label: 'ESTIMACION', title: page.planTitle, dataUrl: page.planKey ? chartsSafe[page.planKey] : null },
            { label: 'REALIDAD', title: page.realTitle, dataUrl: page.realKey ? chartsSafe[page.realKey] : null }
          ]);
        }
      }
    }

    const excludedChartTitles = new Set([
      'perfil cliente',
      'tipo de empresa',
      'avance de construccion',
      'alertas por severidad',
      'expedientes atrasados por etapa'
    ]);
    const unclassifiedCharts = Object.keys(chartsSafe).filter(k =>
      chartsSafe[k] &&
      !usedKeys.has(k) &&
      !excludedChartTitles.has(normKey(k))
    );

    if (unclassifiedCharts.length) {
      console.warn('[PDF] Graficas no clasificadas omitidas del resumen:', unclassifiedCharts);
    }

    doc.addPage({ size: 'LETTER', layout: 'portrait', margins: { top: 40, bottom: 40, left: 40, right: 40 } });
    backCoverPageV2(doc, { projectName: summary.projectName });

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      if (i === range.start || i === range.start + range.count - 1) continue;
      footer(doc, { page: i + 1, total: range.count });
    }

    doc.end();

  } catch (e) {
    console.error('[POST /projects/:id/summary/export]', e);
    res.status(e.status || 500).json({ error: e.message });
  }
});

const multer = require('multer');
const XLSX = require('xlsx');
const {
  readDatoUnicoTable,
  extractDatoUnicoNewFields,
  summarizeDatoUnico,
  unitIdentityFromRow,
  normalizeText: normalizeDatoUnicoText
} = require('../services/datoUnicoPreview');
const {
  MAX_EXCEL_IMPORT_FILE_SIZE,
  EXCEL_IMPORT_EXTENSIONS,
  fileFilterFor,
  handleMulterUpload,
  requireValidFileSignature
} = require('../utils/uploadSecurity');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_EXCEL_IMPORT_FILE_SIZE },
  fileFilter: fileFilterFor(EXCEL_IMPORT_EXTENSIONS)
});
const uploadDatoUnicoFile = handleMulterUpload(upload.single('file'));

function parseDatoUnicoModelSuggestions(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return sanitizeHousingModels(Array.isArray(parsed) ? parsed : []);
  } catch (_error) {
    const error = new Error('Las características sugeridas de los modelos no son válidas');
    error.status = 400;
    throw error;
  }
}

function applyImportedHousingModels(project, units, rawSuggestions) {
  const suggestions = parseDatoUnicoModelSuggestions(rawSuggestions);
  const existing = Array.isArray(project.housingModels)
    ? project.housingModels.map(model => model.toObject ? model.toObject() : { ...model })
    : [];
  const existingByName = new Map(existing.map(model => [normalizeDatoUnicoText(model.name), model]));
  const suggestedByName = new Map(suggestions.map(model => [normalizeDatoUnicoText(model.name), model]));
  const grouped = new Map();

  (units || []).forEach(unit => {
    const name = String(unit.modelo || '').trim();
    if (!name) return;
    const key = normalizeDatoUnicoText(name);
    if (!grouped.has(key)) {
      grouped.set(key, {
        name,
        unitIds: [],
        units: [],
        initialStatuses: Object.fromEntries(UNIT_STATUS_FIELDS.map(status => [status, 0]))
      });
    }
    const group = grouped.get(key);
    group.unitIds.push(unit._id);
    group.units.push(unit);
    const status = normalizeUnitStatusKey(unit.estado || unit.status || 'disponible');
    group.initialStatuses[status] = (group.initialStatuses[status] || 0) + 1;
  });

  const commonPositiveValue = (items, field) => {
    const values = items
      .map(item => Number(item?.[field]))
      .filter(value => Number.isFinite(value) && value > 0);
    if (!values.length) return 0;
    const counts = new Map();
    values.forEach(value => {
      const normalized = Number(value.toFixed(6));
      counts.set(normalized, (counts.get(normalized) || 0) + 1);
    });
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    return ranked.length === 1 || ranked[0][1] > ranked[1][1] ? ranked[0][0] : 0;
  };

  const merged = [...grouped.entries()].map(([key, group]) => {
    const existingModel = existingByName.get(key) || {};
    const suggestedModel = suggestedByName.get(key) || {};
    const model = {
      ...existingModel,
      ...suggestedModel,
      name: suggestedModel.name || existingModel.name || group.name,
      unitsCount: group.unitIds.length,
      initialStatuses: group.initialStatuses
    };
    const inferred = {
      bedrooms: commonPositiveValue(group.units, 'recamaras'),
      bathrooms: commonPositiveValue(group.units, 'banos'),
      openAreaM2: commonPositiveValue(group.units, 'areaAbierta'),
      closedAreaM2: commonPositiveValue(group.units, 'areaCerrada'),
      cost: commonPositiveValue(group.units, 'costoUnidad')
    };
    Object.entries(inferred).forEach(([field, value]) => {
      if (!(Number(model[field]) > 0) && value > 0) model[field] = value;
    });
    return model;
  });

  existing.forEach(model => {
    const key = normalizeDatoUnicoText(model.name);
    if (key && !grouped.has(key)) merged.push(model);
  });

  project.housingModels = merged;
  project.technicalData ||= {};
  project.technicalData.totalUnits = (units || []).length;
  return grouped;
}

async function linkImportedUnitsToHousingModels(project, grouped) {
  const modelByName = new Map((project.housingModels || []).map(model => [normalizeDatoUnicoText(model.name), model]));
  const writes = [];
  grouped.forEach((group, key) => {
    const model = modelByName.get(key);
    if (!model?._id || !group.unitIds.length) return;
    const openArea = Number(model.openAreaM2 || 0);
    const closedArea = Number(model.closedAreaM2 || 0);
    const set = {
      modelId: model._id,
      modelo: String(model.name || '').trim(),
      costoUnidadManual: false
    };
    if (openArea > 0) set.areaAbierta = openArea;
    if (closedArea > 0) set.areaCerrada = closedArea;
    if (openArea > 0 || closedArea > 0) {
      set.areaTotalConstruccion = openArea + closedArea;
    }
    if (Number(model.bedrooms) > 0) set.recamaras = Number(model.bedrooms);
    if (Number(model.bathrooms) > 0) set.banos = Number(model.bathrooms);
    if (Number(model.cost) > 0) set.costoUnidad = Number(model.cost);
    writes.push(Unit.updateMany(
      { _id: { $in: group.unitIds }, tenantKey: project.tenantKey, projectId: project._id },
      { $set: set }
    ));
  });
  await Promise.all(writes);
}

router.post(
  '/import-dato-unico/preview',
  requireRole(...PROJECT_MEDIA_EDITOR_ROLES),
  uploadDatoUnicoFile,
  requireValidFileSignature,
  async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Falta archivo (file)' });
      const preview = summarizeDatoUnico(req.file.buffer);
      return res.json(preview);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message || 'No se pudo analizar el Excel' });
    }
  }
);

async function requireDatoUnicoImportAccess(req, res, next) {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (role === 'admin') return next();
    if (!['promoter', 'bank'].includes(role)) return res.status(403).json({ error: 'Acceso denegado' });

    const project = await Project.findOne({ _id: req.params.id, tenantKey: req.tenantKey }).lean();
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    const userId = String(req.user?.userId || req.user?._id || '');
    const isCreator = userId && String(project.createdBy || '') === userId;
    const assignedField = role === 'bank' ? 'assignedBanks' : 'assignedPromoters';
    const isAssigned = Array.isArray(project[assignedField]) &&
      project[assignedField].some(id => String(id) === userId);

    if (!isCreator && !isAssigned) {
      return res.status(403).json({ error: 'Proyecto no asignado al usuario' });
    }

    req.project = project;
    return next();
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}

// POST /api/projects/:id/import-dato-unico
// POST /api/projects/:id/import-dato-unico
router.post(
  '/:id/import-dato-unico',
  requireRole(...PROJECT_EDITOR_ROLES),
  requireProjectAccess({ commercialOnlySales: false }),
  uploadDatoUnicoFile,
  requireValidFileSignature,
  async (req, res) => {
    try {
      const { id } = req.params;
      const tenantKey = req.tenantKey;

      if (!req.file) {
        return res.status(400).json({ error: 'Falta archivo (file)' });
      }

      const importPreview = summarizeDatoUnico(req.file.buffer);
      if (!importPreview.valid) {
        return res.status(400).json({
          error: importPreview.error || 'El Excel no contiene unidades válidas',
          duplicates: importPreview.duplicates
        });
      }

      const parsedTable = readDatoUnicoTable(req.file.buffer);
      const { sheetName, header, get } = parsedTable;
      const dataRows = parsedTable.dataRows.map(({ values }) => values);

      const normHeader = (s) => String(s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[º°]/g, '°')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();

      const clean = (v) => String(v ?? '').trim();

      const normTxt = (v) => String(v ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase();

      const asDate = (v) => {
        if (!v) return undefined;
        if (v instanceof Date && !isNaN(v)) return v;

        if (typeof v === 'number') {
          const d = XLSX.SSF.parse_date_code(v);
          if (d) return new Date(Date.UTC(d.y, d.m - 1, d.d));
        }

        const d = new Date(v);
        return isNaN(d) ? undefined : d;
      };

      const asNum = (v) => {
        if (v === '' || v === null || v === undefined) return undefined;
        if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;

        const str = String(v).trim();
        if (!str || str.toUpperCase() === 'N/A' || str === '-') return undefined;

        const n = parsePanamaNumber(str.replace(/%/g, ''));

        return Number.isFinite(n) ? n : undefined;
      };

      const asPercentage = (v) => {
        const n = asNum(v);
        if (!Number.isFinite(n)) return undefined;
        return n > 0 && n <= 1 ? n * 100 : n;
      };

      const toNum0 = (v) => {
        const n = asNum(v);
        return Number.isFinite(n) ? n : 0;
      };

      const parseBool = (v) => {
        const t = normTxt(v);
        if (!t || t === '-' || t === 'N/A') return false;
        if (['SI', 'S', 'YES', 'Y', 'TRUE', '1', 'X', 'OK'].includes(t)) return true;
        if (['NO', 'N', 'FALSE', '0'].includes(t)) return false;
        return false;
      };

      const normalizePolicyType = (v) => {
        const normalized = normTxt(v);
        if (normalized.includes('ENDOS')) return 'Endosada';
        if (normalized.includes('COLECT')) return 'Colectiva';
        return '';
      };

      const normalizePurchaseModality = (v) => {
        const normalized = normTxt(v);
        if (!normalized) return '';
        if (normalized.includes('PREFERENC')) return 'Interés preferencial';
        if (normalized.includes('TASA') && normalized.includes('LIBRE')) return 'Tasa libre';
        if (normalized.includes('CONTADO') || normalized.includes('CASH')) return 'Al contado';
        return '';
      };

      const parseCaptureChannel = (v) => {
        const t = normTxt(v);
        return {
          oficina: t.includes('OFICINA'),
          internet: t.includes('MAIL') || t.includes('INTERNET') || t.includes('WEB'),
          proyecto: t.includes('PROYECTO'),
          mercadeo: t.includes('MERCADEO') || t.includes('PROSPECT')
        };
      };

      const calcDays = (a, b) => {
        const d1 = asDate(a);
        const d2 = asDate(b);
        if (!d1 || !d2) return undefined;
        const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
        return diff >= 0 ? diff : undefined;
      };

      const idxDiasTrans = header
        .map((h, i) => normHeader(h) === 'DIAS TRANSCURRIDOS' ? i : -1)
        .filter(i => i >= 0);

      const unitKey = (mz, lt) =>
        `${clean(mz).toUpperCase()}|${clean(lt).toUpperCase()}`;

      const existingUnits = await Unit.find({
        tenantKey,
        projectId: id,
        deletedAt: null
      }).lean();

      if (req.body?.importMode === 'create' && existingUnits.length) {
        return res.status(409).json({
          error: 'El proyecto ya contiene unidades. La importación inicial no puede sumarse al inventario existente.'
        });
      }

      const unitMap = new Map(
        existingUnits.map(u => [unitKey(u.manzana, u.lote), u])
      );

      let unitsUpserted = 0;
      let ventasUpserted = 0;

      const setUnitEstado = async (unitId, estadoValue, estadoModo = 'manual') => {
        await Unit.updateOne(
          { _id: unitId },
          {
            $set: {
              estado: estadoValue,
              status: String(estadoValue || '').toUpperCase(),
              estadoModo,
              estadoAutomaticoSugerido: estadoValue,
              estadoAutomaticoBase: estadoValue === 'inventario' ? 'inventario' : 'disponible',
              estadoAutomaticoMotivo: estadoModo === 'manual'
                ? 'Estado indicado expresamente en la importación'
                : 'Estado calculado a partir de los datos importados',
              estadoAutomaticoActualizadoAt: new Date(),
              ...(estadoModo === 'manual'
                ? { estadoManualAt: new Date(), estadoManualBy: req.user?._id || req.user?.id || null }
                : { estadoManualAt: null, estadoManualBy: null })
            }
          }
        );
      };

      const parseEstadoLibre = (raw) => {
        const t = normTxt(raw);
        if (!t) return null;

        if (t.includes('CANCEL') || t.includes('ANUL')) return 'cancelado';

        if (t.includes('NOCPP/NOCLIENTE')) return 'disponible';
        if (t.includes('NO CLIENTE')) return 'disponible';
        if (t.includes('SIN CLIENTE')) return 'disponible';
        if (t.includes('INVENTARIO')) return 'inventario';
        if (t.includes('LIBRE')) return 'disponible';
        if (t.includes('DISPON')) return 'disponible';

        if (t.includes('RESERV')) return 'reservado';
        if (t.includes('VENDID')) return 'reservado';

        if (t.includes('CPP/CLIENTE')) return 'con_cpp';
        if (t.includes('CON CPP')) return 'con_cpp';
        if (t === 'CPP') return 'con_cpp';

        if ((t.includes('EN') && t.includes('ESCRIT')) || t.includes('ESCRITURACION')) {
          return 'tramite_legal_activado';
        }

        if (t.includes('TRAMITE LEGAL')) return 'tramite_legal_activado';
        if (t.includes('ESCRITURAD')) return 'escriturado_traspasado';
        if (t.includes('INSCRIT')) return 'escriturado_traspasado';
        if (t.includes('TRASPAS')) return 'escriturado_traspasado';
        if (t.includes('ENTREG')) return 'vivienda_entregada';

        return null;
      };

      function inferEstado(rowObj, r) {
        const clienteNombre = clean(get(rowObj, ['CLIENTE', 'CLIENTE ', 'NICKNAME', 'RESUMEN CLIENTE']));
        const banco = clean(get(rowObj, ['BANCO', 'BANCO DEL CLIENTE']));
        const numCPP = clean(get(rowObj, ['N° CPP', 'Nº CPP', 'NUM CPP', 'NUMERO CPP']));
        const statusBanco = normTxt(get(rowObj, ['STATUS EN BANCO', 'STATUS  EN BANCO', 'ESTATUS BANCO']));
        const estatusLote = normTxt(get(rowObj, [
          'ESTATUS LOTE', 'ESTADO LOTE', 'RESERVADAS, VENDIDAS',
          'RESERVAS, VENDIDAS', 'ESTATUS', 'ESTATUS2', 'ESTATUS6'
        ]));
        const estatusCtto = normTxt(get(rowObj, [
          'ESTATUS CTTO', 'ESTATUS CTTO ', 'ESTATUS CTTO.', 'ESTATUS CONTRATO',
          'RESERVAS, VENDIDAS'
        ]));

        const ingresoRP = parseBool(get(rowObj, ['INGRESO AL RP', 'INGRESO RP', 'INGRESO REGISTRO']));
        const fechaInscripcion = asDate(get(rowObj, [
          'FECHA DE INSCRIPCION', 'FECHA INSCRIPCION', 'INSCRIPCIÓN REGISTRO'
        ]));
        const entregaCasa = parseBool(get(rowObj, ['ENTREGA DE CASA', 'ENTREGA CASA']));
        const entregaANATI = parseBool(get(rowObj, ['ENTREGA ANATI']));

        const hasCliente = !!clienteNombre;
        const hasBanco = !!banco;
        const hasCpp = !!numCPP || /CPP|APROB|CON CPP|INC/.test(statusBanco);

        if (!hasCliente) {
          if (
            estatusCtto.includes('NOCPP/NOCLIENTE') ||
            estatusCtto.includes('NO CLIENTE') ||
            estatusCtto.includes('SIN CLIENTE') ||
            estatusLote.includes('INVENTARIO') ||
            estatusLote.includes('LIBRE')
          ) {
            if (estatusLote.includes('INVENTARIO')) return 'inventario';
            return 'disponible';
          }
        }

        if (entregaCasa || entregaANATI) return 'vivienda_entregada';
        if (fechaInscripcion) return 'escriturado_traspasado';
        if (estatusLote === 'TRASPASADO') return 'escriturado_traspasado';

        if (ingresoRP || hasBanco || hasCpp) {
          if (estatusLote === 'RESERVA') return 'reservado';
          if (ingresoRP) return 'tramite_legal_activado';
          if (hasCpp) return 'con_cpp';
          if (hasBanco) return 'con_cpp';
        }

        if (estatusLote) {
          if (estatusLote === 'INVENTARIO') return 'inventario';
          if (estatusLote === 'LIBRE') return 'disponible';
          if (estatusLote === 'RESERVA') return 'reservado';
          if (estatusLote === 'CON CPP') return 'con_cpp';

          const estadoLote = parseEstadoLibre(estatusLote);
          if (estadoLote) return estadoLote;
        }

        if (estatusCtto) {
          const estadoCtto = parseEstadoLibre(estatusCtto);
          if (estadoCtto) return estadoCtto;
        }

        const idxEstatus = header.findIndex(h => {
          const hh = normHeader(h);
          return hh === 'ESTATUS CTTO' || hh.startsWith('ESTATUS CTTO');
        });

        if (idxEstatus >= 0) {
          const estadoAlLado = parseEstadoLibre(r[idxEstatus + 1]);
          if (estadoAlLado) return estadoAlLado;
        }

        if (!hasCliente) return 'inventario';

        return 'reservado';
      }

      for (const r of dataRows) {
        const rowObj = {};
        header.forEach((h, i) => { rowObj[h] = r[i] ?? ''; });

        const { etapa, torre, nivel, manzana, lote } = unitIdentityFromRow(rowObj, get);

        if (!manzana && !lote) continue;

        const uKey = unitKey(manzana, lote);
        let unit = unitMap.get(uKey);

        const explicitEstado = clean(get(rowObj, [
          'ESTATUS', 'ESTATUS LOTE', 'ESTADO LOTE', 'RESERVADAS, VENDIDAS',
          'RESERVAS, VENDIDAS', 'ESTATUS2', 'ESTATUS6'
        ]));
        const estadoModo = explicitEstado ? 'manual' : 'automatico';
        const estado = inferEstado(rowObj, r);

        const precioVentaExcel = toNum0(get(rowObj, [
          'PRECIO DE VENTA',
          'PRECIO VENTA',
          'PRECIO LISTA',
          'PRECIO',
          'PRECIO DE CONTRATO DE COMPRA Y VENTA',
          'VALOR TOTAL',
          'PRECIO TOTAL'
        ]));

        const montoCppExcel = toNum0(get(rowObj, [
          'MONTO FINANCIAMIENTO CPP',
          'MONTO DE FINANCIAMIENTO CPP',
          'MONTO CPP',
          'VALOR CPP',
          'MONTO A FINANCIAR',
          'MONTO FINANCIAMIENTO',
          'MONTO A MULTIBANK'
        ]));

        const valorLegacyExcel = toNum0(get(rowObj, [
          'VALOR',
          'VALOR '
        ]));

        const porcentajeFinanciamientoRaw = toNum0(get(rowObj, [
          '% FINANCIAMIENTO',
          'PORCENTAJE FINANCIAMIENTO',
          'PORCENTAJE DE FINANCIAMIENTO',
          'PORCENTAJE DE FINANCIAMIENTO2'
        ]));
        const porcentajeFinanciamientoExcel = porcentajeFinanciamientoRaw > 0 && porcentajeFinanciamientoRaw <= 1
          ? porcentajeFinanciamientoRaw * 100
          : porcentajeFinanciamientoRaw;

        const precioVentaFinal = precioVentaExcel > 0
          ? precioVentaExcel
          : valorLegacyExcel;

        let montoFinanciamientoCPPFinal = montoCppExcel > 0
          ? montoCppExcel
          : valorLegacyExcel;

        if (!montoFinanciamientoCPPFinal && precioVentaFinal > 0 && porcentajeFinanciamientoExcel > 0) {
          montoFinanciamientoCPPFinal = precioVentaFinal * (porcentajeFinanciamientoExcel / 100);
        }

        const porcentajeFinanciamientoFinal = precioVentaFinal > 0
          ? Number(((montoFinanciamientoCPPFinal / precioVentaFinal) * 100).toFixed(2))
          : porcentajeFinanciamientoExcel || 0;

        const valorLegacyFinal = montoFinanciamientoCPPFinal;

        const areaAbiertaExcel = toNum0(get(rowObj, [
          'AREA ABIERTA',
          'ÁREA ABIERTA',
          'AREA ABIERTA VIVIENDA',
          'AREA ABIERTA VIVIENDA M2',
          'AREA BALCON'
        ]));

        const areaCerradaExcel = toNum0(get(rowObj, [
          'AREA CERRADA',
          'ÁREA CERRADA',
          'AREA CERRADA VIVIENDA',
          'AREA CERRADA VIVIENDA M2'
        ]));

        const areaTotalConstruccionFinal =
          areaAbiertaExcel + areaCerradaExcel ||
          toNum0(get(rowObj, [
            'AREA TOTAL CONSTRUCCION',
            'ÁREA TOTAL CONSTRUCCIÓN',
            'AREA TOTAL DE CONSTRUCCION',
            'AREA TOTAL CONSTRUCCIÓN',
            'AREA TOTAL CUANTIFICABLE'
          ]));

        const m2UnidadFinal = toNum0(get(rowObj, [
          'AREA TERRENO M2',
          'ÁREA TERRENO M2',
          'M2 UNIDAD',
          'M² UNIDAD',
          'M2',
          'METROS UNIDAD',
          'AREA UNIDAD',
          'ÁREA UNIDAD',
          'AREA TOTAL CUANTIFICABLE'
        ]));

        const modeloExcel = clean(get(rowObj, ['MODELO', 'MODELO ', 'MODELO VIVIENDA']));
        const numeroFincaExcel = clean(get(rowObj, ['NUMERO DE FINCA', 'NÚMERO DE FINCA', 'FINCA']));
        const codigoUbicacionExcel = clean(get(rowObj, ['CODIGO UBICACION', 'CÓDIGO UBICACIÓN', 'CODIGO DE UBICACION']));
        const calleExcel = clean(get(rowObj, ['CALLE']));
        const recamarasExcel = toNum0(get(rowObj, ['RECAMARAS', 'RECÁMARAS', 'HABITACIONES']));
        const banosExcel = toNum0(get(rowObj, ['BANOS', 'BAÑOS']));
        const valorMejorasExcel = toNum0(get(rowObj, ['VALOR MEJORAS', 'VALOR DE MEJORAS']));
        const valorTerrenoExcel = toNum0(get(rowObj, ['VALOR TERRENO', 'VALOR DE TERRENO']));

        const importedUnitFields = {
          etapa,
          torre,
          nivel,
          manzana,
          lote,
          modelo: modeloExcel,
          m2: m2UnidadFinal,
          numeroFinca: numeroFincaExcel,
          codigoUbicacion: codigoUbicacionExcel,
          calle: calleExcel,
          areaAbierta: areaAbiertaExcel,
          areaCerrada: areaCerradaExcel,
          areaTotalConstruccion: areaTotalConstruccionFinal,
          recamaras: recamarasExcel,
          banos: banosExcel,
          valorMejoras: valorMejorasExcel,
          valorTerreno: valorTerrenoExcel
        };

        const entregaExpedienteBanco = asDate(get(rowObj, [
          'ENTREGA DE EXPEDIENTE A BANCO',
          'ENTREGA EXPEDIENTE A BANCO',
          'ENTREGA EXPEDIENTE BANCO'
        ]));

        const recibidoCPP = asDate(get(rowObj, [
          'RECIBIDO DE CPP',
          'RECIBIDO CPP',
          'FECHA RECIBIDO CPP'
        ]));

        const tiempoAprobacionFinal =
          asNum(get(rowObj, ['TIEMPO DE APROBACION', 'TIEMPO APROBACION'])) ??
          calcDays(entregaExpedienteBanco, recibidoCPP);

        const policiesDelivered = parseBool(get(rowObj, ['POLIZAS', 'PÓLIZAS']));
        const legacyPolicyType = normalizePolicyType(get(rowObj, ['TIPO POLIZA', 'TIPO PÓLIZA']));
        const lifePolicyType = normalizePolicyType(get(rowObj, [
          'TIPO POLIZA DE VIDA', 'TIPO PÓLIZA DE VIDA', 'POLIZA DE VIDA', 'PÓLIZA DE VIDA'
        ])) || legacyPolicyType;
        const firePolicyType = normalizePolicyType(get(rowObj, [
          'TIPO POLIZA DE INCENDIO', 'TIPO PÓLIZA DE INCENDIO', 'POLIZA DE INCENDIO', 'PÓLIZA DE INCENDIO'
        ])) || legacyPolicyType;
        const lifePolicyRaw = get(rowObj, ['POLIZA VIDA', 'PÓLIZA VIDA', 'POLIZA DE VIDA ENTREGADA', 'PÓLIZA DE VIDA ENTREGADA']);
        const firePolicyRaw = get(rowObj, ['POLIZA INCENDIO', 'PÓLIZA INCENDIO', 'POLIZA DE INCENDIO ENTREGADA', 'PÓLIZA DE INCENDIO ENTREGADA']);
        const lifePolicyDelivered = clean(lifePolicyRaw) ? parseBool(lifePolicyRaw) : policiesDelivered;
        const firePolicyDelivered = clean(firePolicyRaw) ? parseBool(firePolicyRaw) : policiesDelivered;

        if (!unit) {
          unit = await Unit.create({
            tenantKey,
            projectId: id,
            ...importedUnitFields
          });

          await setUnitEstado(unit._id, estado, estadoModo);

          unitMap.set(uKey, unit.toObject ? unit.toObject() : unit);
          unitsUpserted++;
        } else {
          await Unit.updateOne(
            { _id: unit._id },
            {
              $set: {
                ...importedUnitFields,
                modelo: modeloExcel || unit.modelo || '',
                ...(m2UnidadFinal > 0 ? { m2: m2UnidadFinal } : { m2: unit.m2 || 0 })
              }
            }
          );

          await setUnitEstado(unit._id, estado, estadoModo);
        }

        const captureChannelRaw = get(rowObj, ['CAPTACION DE CLIENTE', 'CAPTACIÓN DE CLIENTE']);
        const captureChannel = normalizeCaptureChannel(captureChannelRaw);
        const legacyCaptureFlags = parseCaptureChannel(captureChannelRaw);
        const ingresoRegistroRaw = get(rowObj, ['FECHA INGRESO RP', 'FECHA DE INGRESO RP', 'INGRESO REGISTRO']);
        const fechaDesembolsoExcel = asDate(get(rowObj, ['FECHA DESEMBOLSO', 'FECHA DE DESEMBOLSO', 'DESEMBOLSO']));
        const fechaEntregaViviendaExcel = asDate(get(rowObj, [
          'FECHA DE ENTREGA DE VIVIENDA',
          'FECHA ENTREGA DE VIVIENDA',
          'FECHA ENTREGA VIVIENDA',
          'FECHA DE ENTREGA'
        ]));
        const permisoConstruccionNumExcel = clean(get(rowObj, [
          'PERMISOS DE CONSTRUCCION N° RESOLUCION',
          'PERMISO DE CONSTRUCCION N° RESOLUCION',
          'PERMISOS DE CONSTRUCCION NRO RESOLUCION',
          'PERMISOS DE CONSTRUCCION Nº RESOLUCION',
          'RESOLUCION PERMISO CONSTRUCCION'
        ]));
        const permisoOcupacionNumExcel = clean(get(rowObj, [
          'N° PERMISO DE OCUPACION',
          'Nº PERMISO DE OCUPACION',
          'NUMERO PERMISO DE OCUPACION',
          'RESOLUCION PERMISO OCUPACION'
        ]));

        const importedNewFields = extractDatoUnicoNewFields(header, rowObj, get);

        const payload = {
          ...importedNewFields,
          tenantKey,
          projectId: id,
          unitId: unit._id,

          manzana,
          lote,

          // =========================
          // Cliente 1
          // =========================
          clienteNombre: clean(get(rowObj, ['CLIENTE', 'CLIENTE ', 'NICKNAME', 'RESUMEN CLIENTE', 'CLIENTE RESUMEN'])),
          cedula: clean(get(rowObj, ['CEDULA', 'CÉDULA', 'NÚMERO DE IDENTIDAD', 'NUMERO DE IDENTIDAD'])),

          primerNombre: clean(get(rowObj, ['PRIMER NOMBRE'])),
          segundoNombre: clean(get(rowObj, ['SEGUNDO NOMBRE'])),
          primerApellido: clean(get(rowObj, ['APELLIDO PATERNO', 'PRIMER APELLIDO'])),
          segundoApellido: clean(get(rowObj, ['APELLIDO MATERNO', 'SEGUNDO APELLIDO'])),
          apellidoCasada: clean(get(rowObj, ['APELLIDO DE CASADA'])),

          sexo: clean(get(rowObj, ['SEXO'])),
          profesion: clean(get(rowObj, ['PROFESION', 'PROFESIÓN'])),
          estadoCivil: clean(get(rowObj, ['ESTADO CIVIL'])),
          direccion: clean(get(rowObj, ['DIRECCION', 'DIRECCIÓN', 'DIRECCION DOMICILIO', 'DIRECCIÓN DOMICILIO'])),

          telefonoResidencial: clean(get(rowObj, ['TELEFONO RESIDENCIAL', 'TELÉFONO RESIDENCIAL', 'TEL RESIDENCIAL'])),
          telefonoOficina: clean(get(rowObj, ['TELEFONO OFICINA', 'TELÉFONO OFICINA', 'TEL OFICINA'])),
          celular: clean(get(rowObj, ['CELULAR', 'TELEFONO', 'TELÉFONO', 'TELEFONO CELULAR', 'TELÉFONO CELULAR'])),
          correo: clean(get(rowObj, ['CORREO', 'EMAIL', 'E-MAIL'])),

          perfilCliente: clean(get(rowObj, ['PERFIL CLIENTE', 'PERFIL', 'PERFIL DE INGRESOS'])),
          tipoEmpresa: clean(get(rowObj, ['TIPO EMPRESA', 'TIPO DE EMPRESA'])),
          sectorEmpresa: clean(get(rowObj, ['SECTOR EMPRESA', 'SECTOR EMPRESARIAL'])),
          ingresoMensual: asNum(get(rowObj, ['INGRESO MENSUAL', 'SALARIO', 'INGRESOS'])),
          cargo: clean(get(rowObj, ['CARGO', 'CARGO QUE DESEMPEÑA'])),
          antiguedadLaboral: clean(get(rowObj, ['ANTIGUEDAD LABORAL', 'ANTIGÜEDAD LABORAL'])),

          // =========================
          // Cliente 2
          // =========================
          cliente2PrimerNombre: clean(get(rowObj, ['CLIENTE 2 - PRIMER NOMBRE', 'CLIENTE 2 PRIMER NOMBRE', 'CO-SOLICITANTE PRIMER NOMBRE'])),
          cliente2SegundoNombre: clean(get(rowObj, ['CLIENTE 2 - SEGUNDO NOMBRE', 'CLIENTE 2 SEGUNDO NOMBRE', 'CO-SOLICITANTE SEGUNDO NOMBRE'])),
          cliente2PrimerApellido: clean(get(rowObj, ['CLIENTE 2 - APELLIDO PATERNO', 'CLIENTE 2 PRIMER APELLIDO', 'CO-SOLICITANTE PRIMER APELLIDO'])),
          cliente2SegundoApellido: clean(get(rowObj, ['CLIENTE 2 - APELLIDO MATERNO', 'CLIENTE 2 SEGUNDO APELLIDO', 'CO-SOLICITANTE SEGUNDO APELLIDO'])),
          cliente2ApellidoCasada: clean(get(rowObj, ['CLIENTE 2 - APELLIDO DE CASADA', 'CLIENTE 2 APELLIDO DE CASADA'])),
          cliente2Cedula: clean(get(rowObj, ['CLIENTE 2 - CEDULA', 'CLIENTE 2 - CÉDULA', 'CLIENTE 2 CEDULA', 'CO-SOLICITANTE CEDULA'])),

          cliente2Sexo: clean(get(rowObj, ['CLIENTE 2 - SEXO', 'CLIENTE 2 SEXO'])),
          cliente2Profesion: clean(get(rowObj, ['CLIENTE 2 - PROFESION', 'CLIENTE 2 - PROFESIÓN', 'CLIENTE 2 PROFESION'])),
          cliente2EstadoCivil: clean(get(rowObj, ['CLIENTE 2 - ESTADO CIVIL', 'CLIENTE 2 ESTADO CIVIL'])),
          cliente2Direccion: clean(get(rowObj, ['CLIENTE 2 - DIRECCION', 'CLIENTE 2 - DIRECCIÓN', 'CLIENTE 2 DIRECCION'])),

          cliente2TelefonoResidencial: clean(get(rowObj, ['CLIENTE 2 - TELEFONO RESIDENCIAL', 'CLIENTE 2 TEL RESIDENCIAL'])),
          cliente2TelefonoOficina: clean(get(rowObj, ['CLIENTE 2 - TELEFONO OFICINA', 'CLIENTE 2 TEL OFICINA'])),
          cliente2Celular: clean(get(rowObj, ['CLIENTE 2 - CELULAR', 'CLIENTE 2 CELULAR', 'CLIENTE 2 TELEFONO', 'CLIENTE 2 TELÉFONO'])),
          cliente2Correo: clean(get(rowObj, ['CLIENTE 2 - CORREO', 'CLIENTE 2 EMAIL', 'CLIENTE 2 E-MAIL'])),

          cliente2PerfilCliente: clean(get(rowObj, ['CLIENTE 2 - PERFIL', 'CLIENTE 2 PERFIL'])),
          cliente2TipoEmpresa: clean(get(rowObj, ['CLIENTE 2 - TIPO EMPRESA', 'CLIENTE 2 TIPO EMPRESA', 'TIPO DE EMPRESA2'])),
          cliente2IngresoMensual: asNum(get(rowObj, ['CLIENTE 2 - INGRESO MENSUAL', 'CLIENTE 2 INGRESO MENSUAL'])),
          cliente2Cargo: clean(get(rowObj, ['CLIENTE 2 - CARGO', 'CLIENTE 2 CARGO'])),
          cliente2AntiguedadLaboral: clean(get(rowObj, ['CLIENTE 2 - ANTIGUEDAD LABORAL', 'CLIENTE 2 ANTIGÜEDAD LABORAL'])),

          // =========================
          // Referencias personales
          // =========================
          referencia1Nombre: clean(get(rowObj, ['REFERENCIA 1 - NOMBRE', 'REFERENCIA 1 NOMBRE'])),
          referencia1Relacion: clean(get(rowObj, ['REFERENCIA 1 - RELACION', 'REFERENCIA 1 - RELACIÓN', 'REFERENCIA 1- RELACION', 'REFERENCIA 1- RELACIÓN', 'REFERENCIA 1 RELACION'])),
          referencia1Telefono: clean(get(rowObj, ['REFERENCIA 1 - TELEFONO', 'REFERENCIA 1 - TELÉFONO', 'REFERENCIA 1 TELEFONO'])),
          referencia1TelefonoTrabajo: clean(get(rowObj, ['REFERENCIA 1 - TEL. TRABAJO', 'REFERENCIA 1 TEL TRABAJO', 'REFERENCIA 1 TELEFONO TRABAJO'])),

          referencia2Nombre: clean(get(rowObj, ['REFERENCIA 2 - NOMBRE', 'REFERENCIA 2 NOMBRE'])),
          referencia2Relacion: clean(get(rowObj, ['REFERENCIA 2 - RELACION', 'REFERENCIA 2 - RELACIÓN', 'REFERENCIA 2 RELACION'])),
          referencia2Telefono: clean(get(rowObj, ['REFERENCIA 2 - TELEFONO', 'REFERENCIA 2 - TELÉFONO', 'REFERENCIA 2 TELEFONO'])),
          referencia2TelefonoTrabajo: clean(get(rowObj, ['REFERENCIA 2 - TEL. TRABAJO', 'REFERENCIA 2 TEL TRABAJO', 'REFERENCIA 2 TELEFONO TRABAJO'])),

          // =========================
          // Unidad / inmueble
          // =========================
          numeroFinca: numeroFincaExcel,
          codigoUbicacion: codigoUbicacionExcel,
          calle: calleExcel,
          metrajeLote: m2UnidadFinal,

          loteEsquina: clean(get(rowObj, ['LOTE ESQUINA'])),
          metrosExtra: asNum(get(rowObj, ['M2 EXTRA', 'M² EXTRA', 'METROS EXTRA'])),
          precioLoteEsquina: asNum(get(rowObj, ['PRECIO LOTE ESQUINA', 'PRECIO LOTE ESQUINERO'])),
          precioM2Extra: asNum(get(rowObj, ['PRECIO M2 EXTRA', 'PRECIO M² EXTRA'])),

          areaAbierta: areaAbiertaExcel,
          areaCerrada: areaCerradaExcel,
          areaTotalConstruccion: areaTotalConstruccionFinal,

          recamaras: recamarasExcel,
          banos: banosExcel,

          valorMejoras: valorMejorasExcel,
          valorTerreno: valorTerrenoExcel,

          // =========================
          // Financiamiento / proforma
          // =========================
          modalidadFinanciamiento: normalizePurchaseModality(get(rowObj, [
            'MODALIDAD DE COMPRA',
            'MODALIDAD FINANCIAMIENTO',
            'MODALIDAD DE FINANCIAMIENTO'
          ])),
          banco: clean(get(rowObj, ['BANCO', 'BANCO DEL CLIENTE'])),
          oficialBanco: clean(get(rowObj, ['OFICIAL DE BANCO', 'OFICIAL BANCO', 'OFICIAL DE TRÁMITE'])),
          statusBanco: clean(get(rowObj, ['STATUS EN BANCO', 'STATUS  EN BANCO', 'ESTATUS BANCO'])),
          estatusCPP: clean(get(rowObj, ['ESTATUS CPP', 'STATUS CPP'])),
          numCPP: clean(get(rowObj, ['N° CPP', 'Nº CPP', 'NUM CPP', 'NUMERO CPP'])),

          precioVenta: precioVentaFinal,
          montoFinanciamientoCPP: montoFinanciamientoCPPFinal,
          porcentajeFinanciamiento: porcentajeFinanciamientoFinal,

          cesionAFavorDe: clean(get(rowObj, ['CESION A FAVOR DE', 'CESIÓN A FAVOR DE'])),
          fechaProbableEntrega: asDate(get(rowObj, ['FECHA PROBABLE ENTREGA', 'FECHA PROBABLE DE ENTREGA'])),
          fechaReserva: asDate(get(rowObj, ['FECHA RESERVA', 'FECHA DE RESERVA'])),

          fechaEntregaProformaBanco: asDate(get(rowObj, ['ENTREGA DE PROFORMA AL BANCO', 'FECHA ENTREGA PROFORMA BANCO'])),
          fechaProforma: asDate(get(rowObj, ['FECHA PROFORMA'])),

          entregaExpedienteBanco,
          recibidoCPP,
          plazoAprobacionDias: asNum(get(rowObj, ['PLAZO APROBACION', 'PLAZO APROBACIÓN'])),
          fechaValorCPP: asDate(get(rowObj, ['FECHA VALOR DE CPP', 'FECHA VALOR CPP', 'FECHA DE CPP', 'FECHA CPP'])),
          fechaVencimientoCPP: asDate(get(rowObj, [
            'FECHA DE VENCIMIENTO CPP',
            'FECHA DE VENCIMIENTO CCP',
            'VENCIMIENTO CPP',
            'VENCIMIENTO CCP'
          ])),
          vencimientoCPPBnMivi: asDate(get(rowObj, ['VENCIMIENTO CPP BN-MIVI'])),

          tiempoAprobacionDias: tiempoAprobacionFinal,

          aperturaCtaBanco: parseBool(get(rowObj, ['APERTURA CTA BANCO', 'APERTURA CUENTA BANCO'])),
          primeraMensual: parseBool(get(rowObj, ['1RA MENSUAL', 'PRIMERA MENSUAL'])),
          pagoMinuta: parseBool(get(rowObj, ['PAGO MINUTA'])),
          polizas: lifePolicyDelivered && firePolicyDelivered,
          polizaVidaEntregada: lifePolicyDelivered,
          tipoPolizaVida: lifePolicyType,
          polizaIncendioEntregada: firePolicyDelivered,
          tipoPolizaIncendio: firePolicyType,
          tipoPoliza: legacyPolicyType || [lifePolicyType, firePolicyType].filter(Boolean).join(' / '),
          polizaVida: lifePolicyType,
          abonoAlte: asNum(get(rowObj, ['ABONO ALTE'])),

          valor: valorLegacyFinal,

          // =========================
          // Contrato / protocolo / notaría / RP
          // =========================
          fechaContratoCliente: asDate(get(rowObj, ['FECHA CONTRATO FIRMADO POR CLIENTE', 'FECHA CONTRATO CLIENTE', 'FECHA DE CONTRATO'])),
          estatusContrato: clean(get(rowObj, ['ESTATUS CTTO', 'ESTATUS CONTRATO', 'RESERVAS, VENDIDAS'])),
          montoContrato: asNum(get(rowObj, ['MONTO CONTRATO', 'MONTO DEL CONTRATO', 'PRECIO DE CONTRATO DE COMPRA Y VENTA'])),
          pagare: clean(get(rowObj, ['PAGARE', 'PAGARÉ'])),
          fechaFirma: asDate(get(rowObj, ['FECHA FIRMA'])),
          contratoFirmado: parseBool(get(rowObj, ['CONTRATO FIRMADO'])),

          fechaActivacionTramite: asDate(get(rowObj, ['FECHA ACTIVACION TRAMITE', 'FECHA ACTIVACIÓN TRÁMITE LEGAL', 'ACTIVACIÓN DE TRAMITE'])),

          fechaProtocoloFirmaCliente: asDate(get(rowObj, ['PROTOCOLO FIRMA CLIENTE', 'PROTOCOLO FIRMA DE CLIENTE'])),
          fechaProtocoloFirmaPromotora: asDate(get(rowObj, ['PROTOCOLO FIRMA PROMOTOR', 'PROTOCOLO FIRMA PROMOTORA'])),
          protocoloFirmaCliente: !!asDate(get(rowObj, ['PROTOCOLO FIRMA CLIENTE', 'PROTOCOLO FIRMA DE CLIENTE'])),
          protocoloFirmaPromotora: !!asDate(get(rowObj, ['PROTOCOLO FIRMA PROMOTOR', 'PROTOCOLO FIRMA PROMOTORA'])),
          fechaEntregaBanco: asDate(get(rowObj, ['FECHA DE ENTREGA A BANCO', 'FECHA ENTREGA BANCO'])),
          fechaProtocoloFirmaBancoInterino: asDate(get(rowObj, ['PROTOCOLO FIRMA RL BANCO INTER', 'PROTOC. FIRMA DE RL, BANCO INTER', 'FIRMA PROTOCOLO BANCO INTERINO'])),
          protocoloFirmaRLBancoInter: !!asDate(get(rowObj, ['PROTOCOLO FIRMA RL BANCO INTER', 'PROTOC. FIRMA DE RL, BANCO INTER', 'FIRMA PROTOCOLO BANCO INTERINO'])),
          fechaRegresoBanco: asDate(get(rowObj, ['FECHA REGRESO BANCO'])),
          diasTranscurridosBanco: asNum(idxDiasTrans[0] !== undefined ? r[idxDiasTrans[0]] : undefined),

          fechaEntregaProtocoloBancoCli: asDate(get(rowObj, [
            'FECHA ENTREGA PROTOCOLO BANCO CLIENTE',
            'FECHA ENTREGA PROTOCOLO BANCO CLI'
          ])),
          fechaProtocoloFirmaBancoCliente: asDate(get(rowObj, ['FIRMA PROTOCOLO BANCO CLIENTE', 'FIRMA PROTOC. BANCO CLIENT'])),
          firmaProtocoloBancoCliente: !!asDate(get(rowObj, ['FIRMA PROTOCOLO BANCO CLIENTE', 'FIRMA PROTOC. BANCO CLIENT'])),
          fechaRegresoProtocoloBancoCli: asDate(get(rowObj, [
            'FECHA REGRESO PROTOCOLO BANCO CLIENTE',
            'FECHA REGRESO PROTOCOLO BANCO CLI'
          ])),
          diasTranscurridosProtocolo: asNum(idxDiasTrans[1] !== undefined ? r[idxDiasTrans[1]] : undefined),

          pagoImpuestos: parseBool(get(rowObj, ['PAGO DE IMPUESTOS', 'PAGO IMPUESTOS'])),
          fechaCierreEscritura: asDate(get(rowObj, ['FECHA DE ESCRITURA', 'FECHA ESCRITURA', 'CIERRE DE NOTARIA'])),
          cierreNotaria: parseBool(get(rowObj, ['CIERRE DE NOTARIA'])) || !!asDate(get(rowObj, ['FECHA DE ESCRITURA', 'FECHA ESCRITURA', 'CIERRE DE NOTARIA'])),
          fechaPagoImpuesto: asDate(get(rowObj, ['FECHA DE PAGO DE IMPUESTO', 'FECHA PAGO IMPUESTO'])),
          ingresoRP: parseBool(get(rowObj, ['INGRESO AL RP', 'INGRESO RP'])) || !!asDate(ingresoRegistroRaw),
          fechaIngresoRP: asDate(ingresoRegistroRaw),
          fechaInscripcion: asDate(get(rowObj, ['FECHA DE INSCRIPCION', 'FECHA INSCRIPCION', 'INSCRIPCIÓN REGISTRO'])),

          solicitudDesembolso: parseBool(get(rowObj, ['SOLICITUD DE DESEMBOLSO'])) || !!fechaDesembolsoExcel,
          fechaDesembolso: fechaDesembolsoExcel,
          fechaRecibidoCheque: asDate(get(rowObj, ['FECHA DE RECIBIDO DE CK', 'FECHA RECIBIDO CHEQUE'])),

          // =========================
          // MIVI
          // =========================
          expedienteMIVI: clean(get(rowObj, ['EXPEDIENTE MIVI'])),
          entregaExpMIVI: asDate(get(rowObj, [
            'FECHA DE ENTREGA DE EXPEDIENTE MIVI',
            'FECHA ENTREGA EXPEDIENTE MIVI',
            'ENTREGA EXP MIVI'
          ])),
          resolucionMIVI: clean(get(rowObj, ['N° DE RESOLUCION MIVI', 'RESOLUCION MIVI', 'N° RESOLUCION MIVI'])),
          fechaResolucionMIVI: asDate(get(rowObj, ['FECHA RESOLUCION', 'FECHA RESOLUCION MIVI'])),
          solicitudMiviDesembolso: asDate(get(rowObj, ['SOLICITUD MIVI DESEMBOLSO'])),
          desembolsoMivi: clean(get(rowObj, ['DESEMBOLSO MIVI'])),
          fechaPagoMivi: asDate(get(rowObj, ['FECHA DE PAGO MIVI', 'FECHA PAGO MIVI'])),

          // =========================
          // Técnico / construcción / permisos
          // =========================
          enConstruccion: parseBool(get(rowObj, ['EN CONSTRUCCION', 'EN CONSTRUCCIÓN'])),
          estatusConstruccion: clean(get(rowObj, [
            'ESTATUS CONSTRUCCION', 'ESTATUS CONSTRUCCIÓN',
            'FASE CONSTRUCCION', 'FASE CONSTRUCCIÓN'
          ])),
          avanceConstruccionPct: asPercentage(get(rowObj, ['PORCENTAJE AVANCE DE OBRA', 'AVANCE DE OBRA (%)', 'AVANCE CONSTRUCCION (%)'])),

          permisoConstruccionNum: permisoConstruccionNumExcel,
          permisoConstruccionMunicipal: parseBool(get(rowObj, ['PERMISO CONSTRUCCION MUNICIPAL', 'PERMISO CONSTRUCCIÓN MUNICIPAL'])) || !!permisoConstruccionNumExcel,
          fechaPermisoConstruccion: asDate(get(rowObj, ['FECHA PERMISO CONSTRUCCION', 'FECHA PERMISO CONSTRUCCIÓN'])),
          permisoConstruccionVencimiento: asDate(get(rowObj, ['FECHA VENCIMIENTO PERMISO CONSTRUCCION', 'FECHA VENCIMIENTO PERMISO CONSTRUCCIÓN'])),
          permisoOcupacion: parseBool(get(rowObj, ['PERMISO DE OCUPACION', 'PERMISO OCUPACION'])) || !!permisoOcupacionNumExcel,
          permisoOcupacionNum: permisoOcupacionNumExcel,
          fechaEmisionPermisoOcupacion: asDate(get(rowObj, ['FECHA EMISION PERMISO OCUPACION', 'FECHA EMISIÓN PERMISO OCUPACIÓN', 'FECHA PERMISO OCUPACION', 'FECHA PERMISO OCUPACIÓN'])),
          constructora: clean(get(rowObj, ['CONSTUCTOR', 'CONSTRUCTOR', 'CONSTRUCTORA'])),

          // =========================
          // Legal / avalúo / minutas / paz y salvo
          // =========================
          solicitudAvaluo: asDate(get(rowObj, ['SOLICITUD DE AVALUO', 'SOLICITUD AVALUO', 'SOLICITUD DE AVALÚO'])),
          avaluoRealizado: clean(get(rowObj, ['AVALUO REALIZADO', 'AVALÚO REALIZADO'])),
          fechaAvaluo: asDate(get(rowObj, ['FECHA AVALUO', 'FECHA AVALÚO', 'FECHA DE INSPECCIÓN DE AVALUO'])),
          empresaAvaluadora: clean(get(rowObj, ['EMPRESA AVALUADORA', 'ENCARGADO DE AVALUO'])),

          mLiberacion: clean(get(rowObj, ['M. DE LIBERACION', 'MINUTA LIBERACION', 'MINUTA LIBERACIÓN', 'SOLICITUD DE MINUTA LIBERACIÓN'])),
          mSegregacion: clean(get(rowObj, ['M. SEGREGACION', 'MINUTA SEGREGACION', 'MINUTA SEGREGACIÓN'])),
          mPrestamo: clean(get(rowObj, ['M. PRESTAMO', 'MINUTA PRESTAMO', 'MINUTA PRÉSTAMO', 'MINUTA DE PRESTAMO'])),

          // =========================
          // Entrega / captación / observaciones
          // =========================
          entregaCasa: fechaEntregaViviendaExcel ? 'Sí' : clean(get(rowObj, ['ENTREGA DE CASA', 'ENTREGA CASA'])),
          entregaANATI: clean(get(rowObj, ['ENTREGA ANATI'])),
          fechaEntregaVivienda: fechaEntregaViviendaExcel,

          canalCaptacion: captureChannel,
          captadoAtencionOficina: parseBool(get(rowObj, ['CAPTADO ATENCION OFICINA', 'CAPTADO ATENCIÓN OFICINA'])) || legacyCaptureFlags.oficina,
          captadoMailInternet: parseBool(get(rowObj, ['CAPTADO MAIL INTERNET', 'CAPTADO MAIL / INTERNET'])) || legacyCaptureFlags.internet,
          captadoEnProyecto: parseBool(get(rowObj, ['CAPTADO EN PROYECTO'])) || legacyCaptureFlags.proyecto,
          captadoMercadeoProspecto: parseBool(get(rowObj, ['CAPTADO MERCADEO PROSPECTO', 'CAPTADO MERCADEO / PROSPECTO'])) || legacyCaptureFlags.mercadeo,

          proformaSolicitadaPor: clean(get(rowObj, ['PROFORMA SOLICITADA POR'])),
          referidoPor: clean(get(rowObj, ['REFERIDO POR'])),
          observacionCliente: clean(get(rowObj, ['OBSERVACION CLIENTE', 'OBSERVACIÓN CLIENTE'])),
          comentario: clean(get(rowObj, ['COMENTARIO', 'COMENTARIOS', 'COMENTARIO INTERNO']))
        };

        const savedVenta = await Venta.findOneAndUpdate(
          { tenantKey, projectId: id, unitId: unit._id },
          { $set: payload },
          { upsert: true, new: true, runValidators: true }
        );

        await syncUnitCommercialState({
          tenantKey,
          projectId: id,
          unitId: unit._id,
          venta: savedVenta.toObject ? savedVenta.toObject() : savedVenta,
          resetAutomatic: estadoModo === 'automatico'
        });

        ventasUpserted++;
      }

      const [unitsForProject, ventasForProject, unitsTotal, unitsSold] = await Promise.all([
        Unit.find({ tenantKey, projectId: id, deletedAt: null }).lean(),
        Venta.find({ tenantKey, projectId: id }).lean(),
        Unit.countDocuments({ tenantKey, projectId: id, deletedAt: null }),
        Unit.countDocuments({
          tenantKey,
          projectId: id,
          deletedAt: null,
          $or: [
            {
              estado: {
                $in: [
                  'reservado',
                  'con_cpp',
                  'tramite_legal_activado',
                  'escriturado_traspasado',
                  'vivienda_entregada'
                ]
              }
            },
            {
              status: {
                $in: [
                  'RESERVADO',
                  'CON_CPP',
                  'TRAMITE_LEGAL_ACTIVADO',
                  'ESCRITURADO_TRASPASADO',
                  'VIVIENDA_ENTREGADA'
                ]
              }
            }
          ]
        })
      ]);

      const soldVals = (ventasForProject || [])
        .map(v => {
          const vvPrecio = toNum0(v.precioVenta);
          if (vvPrecio > 0) return vvPrecio;

          return 0;
        })
        .filter(n => n > 0);

      const ticketPromedio = soldVals.length
        ? Math.round(soldVals.reduce((a, b) => a + b, 0) / soldVals.length)
        : 0;

      const valorTotalVentas = soldVals.reduce((a, b) => a + b, 0);

      const p = await Project.findOne({ _id: id, tenantKey });

      if (p) {
        const FIELD_CANDIDATES = {
          unitsTotal: ['unitsTotal', 'unidadesTotales', 'unidades_totales'],
          unitsSold: ['unitsSold', 'unidadesVendidas', 'unidades_vendidas'],
          ticketPromedio: ['ticketPromedio', 'ticket_promedio', 'avgTicket', 'averageTicket'],
          valorVentas: ['valorVentas', 'ventasTotal', 'totalVentas', 'ventas_total'],
        };

        const pickExistingField = (cands) => {
          const obj = p.toObject?.() || p;
          for (const f of cands) if (f in obj) return f;
          return cands[0];
        };

        const setNum = (logicalKey, value) => {
          const field = pickExistingField(FIELD_CANDIDATES[logicalKey]);
          p.set(field, Number(value || 0));
        };

        setNum('unitsTotal', unitsTotal);
        setNum('unitsSold', unitsSold);
        setNum('ticketPromedio', ticketPromedio);
        setNum('valorVentas', valorTotalVentas);

        const groupedModels = applyImportedHousingModels(p, unitsForProject, req.body?.models);
        await p.save();
        await linkImportedUnitsToHousingModels(p, groupedModels);
      }

      res.json({
        ok: true,
        sheet: sheetName,
        rows: dataRows.length,
        unitsUpserted,
        ventasUpserted,
        modelsDetected: importPreview.models.length,
        kpisProyecto: {
          unitsTotal,
          unitsSold,
          ticketPromedio,
          valorTotalVentas
        }
      });

    } catch (e) {
      console.error('[IMPORT DATO UNICO]', e);
      res.status(e.status || 500).json({ error: e.message });
    }
  }
);

Object.defineProperty(router, '__financePhaseHelpers', {
  value: {
    sanitizeFinancePhases,
    deriveFinancialConditionsFromPhases,
    applyAutomaticPhaseSources,
    assertFinancePhasesBalanced
  },
  enumerable: false
});

Object.defineProperty(router, '__housingModelHelpers', {
  value: { applyImportedHousingModels },
  enumerable: false
});

module.exports = router;
