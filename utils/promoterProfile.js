const { PROMOTER_TYPES = [] } = require('../models/User');
const { randomUUID } = require('crypto');

function sanitizeCompanyShareholders(items = []) {
  const shareholders = (Array.isArray(items) ? items : []).slice(0, 50).map(item => ({
    name: String(item?.name || '').trim().slice(0, 180),
    cedula: String(item?.cedula || item?.identification || '').trim().slice(0, 80),
    percentage: Number(item?.percentage ?? item?.porcentaje)
  })).filter(item => item.name || item.cedula || Number.isFinite(item.percentage));

  if (shareholders.some(item => !item.name || !item.cedula || !Number.isFinite(item.percentage) || item.percentage <= 0 || item.percentage > 100)) {
    const err = new Error('Cada accionista debe tener nombre, cédula y un porcentaje mayor que 0 y menor o igual que 100.');
    err.status = 400;
    throw err;
  }
  if (shareholders.length) {
    const total = shareholders.reduce((sum, item) => sum + item.percentage, 0);
    if (Math.abs(total - 100) > 0.001) {
      const err = new Error('Los porcentajes de los accionistas de cada sociedad deben sumar 100%.');
      err.status = 400;
      throw err;
    }
  }
  return shareholders;
}

function sanitizeCompanyBoardMembers(items = []) {
  const boardMembers = (Array.isArray(items) ? items : []).slice(0, 50).map(item => ({
    name: String(item?.name || '').trim().slice(0, 180),
    cedula: String(item?.cedula || item?.identification || '').trim().slice(0, 80),
    position: String(item?.position || item?.cargo || '').trim().slice(0, 120)
  })).filter(item => item.name || item.cedula || item.position);

  if (boardMembers.some(item => !item.name || !item.cedula || !item.position)) {
    const err = new Error('Cada miembro de la junta directiva debe tener nombre, cédula y cargo.');
    err.status = 400;
    throw err;
  }
  return boardMembers;
}

function sanitizePromoterProfile(input = {}, options = {}) {
  const { requireAny = false, strictNumbers = false } = options;
  const hasAny = input && typeof input === 'object' && Object.values(input).some(v => {
    if (Array.isArray(v)) return v.length > 0;
    return v !== undefined && v !== null && String(v).trim() !== '';
  });
  if (requireAny && !hasAny) return undefined;

  const toNum = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(String(v).replace(/,/g, ''));
    if (Number.isFinite(n) && n >= 0) return n;
    if (strictNumbers) {
      const err = new Error('Los campos numéricos del perfil del promotor deben ser positivos.');
      err.status = 400;
      throw err;
    }
    return null;
  };
  const toWholeNum = (v) => {
    const number = toNum(v);
    return number === null ? null : Math.round(number);
  };

  const normalizePromoterType = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return 'No definido';
    const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const found = PROMOTER_TYPES.find(type =>
      type.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === normalized
    );
    return found || 'No definido';
  };

  const normalizeYesNo = (value) => {
    const normalized = String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (['si', 'sí', 'yes', 'true'].includes(normalized)) return 'Sí';
    if (['no', 'false'].includes(normalized)) return 'No';
    return '';
  };

  const countriesRaw = Array.isArray(input.countries)
    ? input.countries
    : String(input.countries || input.paisesOperacion || '').split(/\r?\n|,/);

  const currentYear = new Date().getFullYear();
  let companies = (Array.isArray(input.companies) ? input.companies : []).map(company => ({
    companyId: String(company?.companyId || company?._id || randomUUID()).trim().slice(0, 80),
    name: String(company?.name ?? company?.companyName ?? '').trim().slice(0, 180),
    incorporationYear: toNum(company?.incorporationYear ?? company?.year),
    ruc: String(company?.ruc ?? company?.RUC ?? '').trim().slice(0, 120),
    legalRepresentative: {
      name: String(company?.legalRepresentative?.name ?? company?.representanteLegal?.name ?? company?.representanteLegalNombre ?? '').trim().slice(0, 180),
      cedula: String(company?.legalRepresentative?.cedula ?? company?.legalRepresentative?.identification ?? company?.representanteLegal?.cedula ?? company?.representanteLegalCedula ?? '').trim().slice(0, 80)
    },
    boardMembers: sanitizeCompanyBoardMembers(company?.boardMembers ?? company?.juntaDirectiva),
    operationNotice: String(company?.operationNotice ?? company?.avisoOperacion ?? '').trim().slice(0, 180),
    cssEmployerRegistered: typeof company?.cssEmployerRegistered === 'boolean'
      ? company.cssEmployerRegistered
      : (company?.cssEmployerRegistered === 'true' || company?.inscritaCss === 'true' || company?.inscritaCss === true
        ? true
        : (company?.cssEmployerRegistered === 'false' || company?.inscritaCss === 'false' || company?.inscritaCss === false ? false : null)),
    shareholders: sanitizeCompanyShareholders(company?.shareholders ?? company?.accionistas),
    isPrimary: !!company?.isPrimary
  })).filter(company => company.name || company.incorporationYear !== null);
  const legacyName = String(input.companyName ?? input.sociedad ?? input.nombreSociedad ?? '').trim().slice(0, 180);
  const legacyYear = toNum(input.incorporationYear ?? input.anioConstitucion);
  if (!companies.length && (legacyName || legacyYear !== null)) {
    companies = [{
      companyId: randomUUID(), name: legacyName, incorporationYear: legacyYear, ruc: '',
      legalRepresentative: { name: '', cedula: '' }, boardMembers: [], operationNotice: '',
      cssEmployerRegistered: null, shareholders: [], isPrimary: true
    }];
  }
  if (companies.some(company => !company.name || !Number.isInteger(company.incorporationYear) || company.incorporationYear < 1800 || company.incorporationYear > currentYear)) {
    const err = new Error(`Las sociedades iniciadas deben tener nombre y un año de constitución entre 1800 y ${currentYear}.`);
    err.status = 400;
    throw err;
  }
  if (companies.length) {
    const primaryIndex = companies.findIndex(company => company.isPrimary);
    companies = companies.slice(0, 30).map((company, index) => ({ ...company, isPrimary: index === (primaryIndex >= 0 ? primaryIndex : 0) }));
  }
  const primaryCompany = companies.find(company => company.isPrimary) || companies[0];
  const developedVolume = toNum(input.developedVolume ?? input.totalSalesVolume ?? input.volumenVentas ?? input.volumenDesarrollado ?? input.volumenTotalDesarrollado);
  const developedUnits = toNum(input.developedUnits ?? input.unidadesDesarrolladas);
  const averageProjectTicket = developedVolume !== null && developedVolume > 0 && developedUnits !== null && developedUnits > 0
    ? developedVolume / developedUnits
    : null;
  const sanitizeTeamContact = (area) => {
    const contact = input.teamContacts?.[area] || {};
    return {
      fullName: String(contact.fullName || '').trim().slice(0, 160),
      title: String(contact.title || '').trim().slice(0, 120),
      relationship: String(contact.relationship || '').trim().slice(0, 40),
      email: String(contact.email || '').trim().toLowerCase().slice(0, 180),
      phone: String(contact.phone || '').trim().slice(0, 50)
    };
  };

  return {
    companyName: primaryCompany?.name || legacyName,
    incorporationYear: primaryCompany?.incorporationYear ?? legacyYear,
    companies,
    promoterType: normalizePromoterType(input.promoterType ?? input.tipoPromotor ?? input.modeloPromotor),
    yearsExperience: toNum(input.yearsExperience ?? input.aniosExperiencia),
    deliveredProjects: toNum(input.deliveredProjects ?? input.proyectosEntregados),
    activeProjects: toNum(input.activeProjects ?? input.proyectosActivos),
    developedVolume,
    developedUnits,
    averageProjectTicket,
    employeeCount: toWholeNum(input.employeeCount ?? input.numeroEmpleados ?? input.numEmployees),
    bankFinancingExperience: normalizeYesNo(input.bankFinancingExperience ?? input.experienciaFinanciacionBancaria),
    banksWorkedWith: Array.from(new Set((Array.isArray(input.banksWorkedWith)
      ? input.banksWorkedWith
      : String(input.banksWorkedWith || input.bancosTrabajados || '').split(/\r?\n|,/))
      .map(x => String(x || '').trim()).filter(Boolean))).slice(0, 30),
    onTimeDeliveryHistory: String(input.onTimeDeliveryHistory ?? input.historialEntregasTiempo ?? '').trim().slice(0, 240),
    incidentHistory: String(input.incidentHistory ?? input.historialIncidencias ?? '').trim().slice(0, 240),
    documentationLevel: String(input.documentationLevel ?? input.nivelDocumentacion ?? '').trim().slice(0, 120),
    internalTeam: {
      technical: !!(input.internalTeam?.technical ?? input.equipoTecnico),
      financial: !!(input.internalTeam?.financial ?? input.equipoFinanciero),
      commercial: !!(input.internalTeam?.commercial ?? input.equipoComercial),
      legal: !!(input.internalTeam?.legal ?? input.equipoLegal)
    },
    teamContacts: {
      technical: sanitizeTeamContact('technical'),
      financial: sanitizeTeamContact('financial'),
      commercial: sanitizeTeamContact('commercial'),
      legal: sanitizeTeamContact('legal')
    },
    countries: Array.from(new Set(countriesRaw.map(x => String(x || '').trim()).filter(Boolean))).slice(0, 20),
    notes: String(input.notes ?? input.notas ?? '').trim().slice(0, 1000)
  };
}

function promoterVerificationReadiness(profile = {}) {
  const company = Array.isArray(profile.companies)
    ? (profile.companies.find(item => item?.isPrimary) || profile.companies[0])
    : null;
  const boardMembers = Array.isArray(company?.boardMembers) ? company.boardMembers : [];
  const shareholders = Array.isArray(company?.shareholders) ? company.shareholders : [];
  const shareholderTotal = shareholders.reduce((sum, item) => sum + Number(item?.percentage || 0), 0);
  const checks = [
    ['companyName', 'Razón social', !!String(company?.name || '').trim()],
    ['incorporationYear', 'Año de constitución', Number.isInteger(Number(company?.incorporationYear))],
    ['ruc', 'RUC', !!String(company?.ruc || '').trim()],
    ['legalRepresentativeName', 'Representante legal', !!String(company?.legalRepresentative?.name || '').trim()],
    ['legalRepresentativeId', 'Identificación del representante legal', !!String(company?.legalRepresentative?.cedula || '').trim()],
    ['operationNotice', 'Aviso de operación', !!String(company?.operationNotice || '').trim()],
    ['cssEmployerRegistered', 'Situación como empleador en la CSS', typeof company?.cssEmployerRegistered === 'boolean'],
    ['boardMembers', 'Junta directiva', boardMembers.length > 0 && boardMembers.every(item => item?.name && item?.cedula && item?.position)],
    ['shareholders', 'Accionistas', shareholders.length > 0 && shareholders.every(item => item?.name && item?.cedula && Number(item?.percentage) > 0) && Math.abs(shareholderTotal - 100) <= 0.001]
  ];
  const missing = checks.filter(([, , ready]) => !ready).map(([key, label]) => ({ key, label }));
  return { ready: missing.length === 0, missing };
}

module.exports = { sanitizePromoterProfile, promoterVerificationReadiness };
