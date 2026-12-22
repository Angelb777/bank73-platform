// models/User.js
const mongoose = require('mongoose');

/**
 * ROLES
 * Mantener en minúsculas para compatibilidad con lo existente.
 * (Ya mapearemos a mayúsculas o labels en el front si hace falta)
 */
const ROLES = [
  'admin',
  'bank',
  'promoter',
  'commercial',
  'gerencia',
  'socios',
  'contable',
  'financiero',
  'legal',
  'tecnico',
  'avaluador'
];

// Roles disponibles en el registro publico. Los roles operativos que deben
// ser creados por un banco o administrador no se incluyen aqui.
const REQUESTABLE_ROLES = ROLES.filter(r => r !== 'admin');

// Roles que ven TODO dentro de Proyectos y Docs (según requisito)
const FULL_ACCESS_ROLES = [
  'admin',
  'bank',
  'promoter',
  'gerencia',
  'socios',
  'financiero',
  'contable'
];

const STATUSES = ['pending', 'active', 'blocked'];
const PROMOTER_CATEGORIES = ['No definido', 'Emergente', 'En desarrollo', 'Consolidado', 'Institucional'];
const PROMOTER_TYPES = ['No definido', 'Promotor constructor', 'Llave en mano', 'Subcontratación', 'Gestión fragmentada'];

/**
 * Subdocumento opcional para rol por proyecto (granularidad).
 * Si no lo usas, no afecta a nada.
 */
const ProjectRoleSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    role: { type: String, enum: ROLES, required: true }
  },
  { _id: false }
);

const AvaluatorBankMembershipSchema = new mongoose.Schema(
  {
    bankTenantKey: { type: String, required: true, trim: true },
    status: { type: String, enum: ['pending', 'active', 'blocked'], default: 'pending' },
    managedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    managedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const ProfessionalProfileSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true, default: '' },
    licenseNumber: { type: String, trim: true, default: '' },
    company: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' }
  },
  { _id: false }
);

const PromoterProfileSchema = new mongoose.Schema(
  {
    companyName: { type: String, trim: true, default: '' },
    incorporationYear: { type: Number, min: 1800, max: 9999, default: null },
    companies: [{
      companyId: { type: String, trim: true, required: true },
      name: { type: String, trim: true, required: true },
      incorporationYear: { type: Number, min: 1800, max: 9999, required: true },
      ruc: { type: String, trim: true, default: '' },
      legalRepresentative: {
        name: { type: String, trim: true, default: '' },
        cedula: { type: String, trim: true, default: '' }
      },
      boardMembers: {
        type: [{
          name: { type: String, trim: true, default: '' },
          cedula: { type: String, trim: true, default: '' },
          position: { type: String, trim: true, default: '' }
        }],
        default: []
      },
      operationNotice: { type: String, trim: true, default: '' },
      cssEmployerRegistered: { type: Boolean, default: null },
      shareholders: {
        type: [{
          name: { type: String, trim: true, default: '' },
          cedula: { type: String, trim: true, default: '' },
          percentage: { type: Number, min: 0, max: 100, default: 0 }
        }],
        default: []
      },
      isPrimary: { type: Boolean, default: false }
    }],
    promoterType: { type: String, enum: PROMOTER_TYPES, default: 'No definido' },
    yearsExperience: { type: Number, min: 0, default: null },
    deliveredProjects: { type: Number, min: 0, default: null },
    activeProjects: { type: Number, min: 0, default: null },
    developedVolume: { type: Number, min: 0, default: null },
    developedUnits: { type: Number, min: 0, default: null },
    averageProjectTicket: { type: Number, min: 0, default: null },
    employeeCount: { type: Number, min: 0, default: null },
    bankFinancingExperience: { type: String, trim: true, default: '' },
    banksWorkedWith: [{ type: String, trim: true }],
    onTimeDeliveryHistory: { type: String, trim: true, default: '' },
    incidentHistory: { type: String, trim: true, default: '' },
    documentationLevel: { type: String, trim: true, default: '' },
    internalTeam: {
      technical: { type: Boolean, default: false },
      financial: { type: Boolean, default: false },
      commercial: { type: Boolean, default: false },
      legal: { type: Boolean, default: false }
    },
    teamContacts: {
      technical: {
        fullName: { type: String, trim: true, default: '' }, title: { type: String, trim: true, default: '' },
        relationship: { type: String, trim: true, default: '' }, email: { type: String, trim: true, default: '' }, phone: { type: String, trim: true, default: '' }
      },
      financial: {
        fullName: { type: String, trim: true, default: '' }, title: { type: String, trim: true, default: '' },
        relationship: { type: String, trim: true, default: '' }, email: { type: String, trim: true, default: '' }, phone: { type: String, trim: true, default: '' }
      },
      commercial: {
        fullName: { type: String, trim: true, default: '' }, title: { type: String, trim: true, default: '' },
        relationship: { type: String, trim: true, default: '' }, email: { type: String, trim: true, default: '' }, phone: { type: String, trim: true, default: '' }
      },
      legal: {
        fullName: { type: String, trim: true, default: '' }, title: { type: String, trim: true, default: '' },
        relationship: { type: String, trim: true, default: '' }, email: { type: String, trim: true, default: '' }, phone: { type: String, trim: true, default: '' }
      }
    },
    countries: [{ type: String, trim: true }],
    notes: { type: String, trim: true, default: '' }
  },
  { _id: false }
);

const PROMOTER_PROFILE_MIN_COMPLETION = 90;

function promoterProfileCompletion(profile = {}) {
  const usefulText = value => {
    const text = String(value || '').trim();
    if (!text) return false;
    return !/^(?:-|--|n\/?a|na|ninguno|ninguna|no aplica|no definido)$/i.test(text);
  };
  const validNumber = (value, { positive = false } = {}) => {
    if (value === null || value === undefined || value === '') return false;
    const number = Number(value);
    return Number.isFinite(number) && (positive ? number > 0 : number >= 0);
  };
  const currentYear = new Date().getFullYear();
  const validYear = value => Number.isInteger(Number(value)) && Number(value) >= 1800 && Number(value) <= currentYear;
  const primaryCompany = Array.isArray(profile.companies)
    ? (profile.companies.find(company => company?.isPrimary) || profile.companies[0])
    : null;
  const companyName = primaryCompany?.name || profile.companyName;
  const incorporationYear = primaryCompany?.incorporationYear ?? profile.incorporationYear;
  const companies = Array.isArray(profile.companies) ? profile.companies : [];
  const companiesHaveRuc = companies.length > 0 && companies.every(company => usefulText(company?.ruc));
  const companiesHaveLegalRepresentative = companies.length > 0 && companies.every(company => (
    usefulText(company?.legalRepresentative?.name) && usefulText(company?.legalRepresentative?.cedula)
  ));
  const companiesHaveValidBoards = companies.length > 0 && companies.every(company => {
    const boardMembers = Array.isArray(company?.boardMembers) ? company.boardMembers : [];
    return boardMembers.length > 0 && boardMembers.every(item => (
      usefulText(item?.name) && usefulText(item?.cedula) && usefulText(item?.position)
    ));
  });
  const companiesHaveOperationNotice = companies.length > 0 && companies.every(company => usefulText(company?.operationNotice));
  const companiesHaveCssStatus = companies.length > 0 && companies.every(company => typeof company?.cssEmployerRegistered === 'boolean');
  const companiesHaveValidShareholders = companies.length > 0 && companies.every(company => {
    const shareholders = Array.isArray(company?.shareholders) ? company.shareholders : [];
    const complete = shareholders.length > 0 && shareholders.every(item => usefulText(item?.name) && usefulText(item?.cedula) && Number(item?.percentage) > 0 && Number(item?.percentage) <= 100);
    const total = shareholders.reduce((sum, item) => sum + Number(item?.percentage || 0), 0);
    return complete && Math.abs(total - 100) <= 0.001;
  });
  const checks = [
    usefulText(companyName),
    validYear(incorporationYear),
    companiesHaveRuc,
    companiesHaveLegalRepresentative,
    companiesHaveValidBoards,
    companiesHaveOperationNotice,
    companiesHaveCssStatus,
    companiesHaveValidShareholders,
    profile.promoterType && profile.promoterType !== 'No definido',
    validNumber(profile.yearsExperience),
    validNumber(profile.deliveredProjects),
    validNumber(profile.activeProjects),
    validNumber(profile.developedUnits),
    Array.isArray(profile.countries) && profile.countries.some(usefulText),
    validNumber(profile.developedVolume, { positive: true }),
    validNumber(profile.averageProjectTicket, { positive: true }),
    validNumber(profile.employeeCount),
    usefulText(profile.bankFinancingExperience),
    Array.isArray(profile.banksWorkedWith) && profile.banksWorkedWith.some(usefulText),
    usefulText(profile.onTimeDeliveryHistory),
    usefulText(profile.incidentHistory),
    usefulText(profile.documentationLevel),
    !!profile.internalTeam && Object.values(profile.internalTeam).some(Boolean)
  ];
  const completed = checks.filter(Boolean).length;
  const total = checks.length;
  const percent = total ? Math.round((completed / total) * 100) : 0;
  return {
    completed,
    total,
    percent,
    status: percent >= PROMOTER_PROFILE_MIN_COMPLETION ? 'complete' : percent >= 70 ? 'partial' : 'incomplete',
    sufficient: percent >= PROMOTER_PROFILE_MIN_COMPLETION,
    minimumPercent: PROMOTER_PROFILE_MIN_COMPLETION
  };
}

function calculatePromoterCategory(profile = {}) {
  const years = Number(profile.yearsExperience || 0);
  const delivered = Number(profile.deliveredProjects || 0);
  const volume = Number(profile.developedVolume || 0);
  const units = Number(profile.developedUnits || 0);
  const completion = promoterProfileCompletion(profile);
  let points = 0;

  if (years >= 15) points += 25;
  else if (years >= 7) points += 18;
  else if (years >= 2) points += 10;
  else if (years > 0) points += 5;

  if (delivered > 20) points += 25;
  else if (delivered > 8) points += 18;
  else if (delivered >= 1) points += 10;

  if (volume >= 50000000 || units >= 500) points += 20;
  else if (volume >= 10000000 || units >= 100) points += 12;
  else if (volume > 0 || units > 0) points += 6;

  if (String(profile.bankFinancingExperience || '').trim()) points += 8;
  if (String(profile.documentationLevel || '').toLowerCase().includes('alta')) points += 8;
  if (Object.values(profile.internalTeam || {}).filter(Boolean).length >= 3) points += 8;
  if (String(profile.onTimeDeliveryHistory || '').toLowerCase().includes('mayor')) points += 6;

  if (!completion.sufficient && points < 35) return 'Emergente';
  if (points >= 75 || years >= 15 || delivered > 20) return 'Institucional';
  if (points >= 50 || years >= 7 || delivered > 8) return 'Consolidado';
  if (points >= 25 || years >= 2 || delivered >= 1) return 'En desarrollo';
  return 'Emergente';
}

const userSchema = new mongoose.Schema(
  {
    tenantKey: { type: String, index: true },
    tenantKeys: [{ type: String, trim: true }],

    name: String,
    email: { type: String, index: true, unique: false },
    password: String, // TODO: usar hash en producción

    // Rol principal asignado
    role: { type: String, enum: ROLES, default: 'bank' },

    // Estado de la cuenta
    status: { type: String, enum: STATUSES, default: 'pending' },

    // Rol solicitado al registrarse (admin lo puede cambiar al aprobar)
    // Incluimos los nuevos roles; excluimos 'admin' para alta pública.
    roleRequested: {
      type: String,
      enum: REQUESTABLE_ROLES,
      default: 'bank'
    },

    // (Opcional) Roles por proyecto para ACL fino
    projectRoles: [ProjectRoleSchema],

    // Estado del avaluador en cada banco. Evita que un banco pueda bloquear
    // accidentalmente el trabajo que el mismo profesional realiza para otro.
    avaluatorBankMemberships: { type: [AvaluatorBankMembershipSchema], default: undefined },
    professionalProfile: { type: ProfessionalProfileSchema, default: undefined },

    // Perfil opcional para usuarios promotores. No bloquea registro ni uso.
    promoterProfile: { type: PromoterProfileSchema, default: undefined },
    promoterCategory: { type: String, enum: PROMOTER_CATEGORIES, default: 'No definido' },

    // Banco seleccionado por usuarios que solicitan rol bank durante el registro.
    bankName: { type: String, trim: true, default: '' },
    bankTenantKey: { type: String, trim: true, default: '' }
  },
  { timestamps: true }
);

// Normaliza a minúsculas por seguridad
userSchema.pre('validate', function (next) {
  if (this.tenantKey) {
    const values = Array.isArray(this.tenantKeys) ? this.tenantKeys : [];
    this.tenantKeys = Array.from(new Set(values.map(v => String(v || '').trim()).filter(Boolean)));
  }

  if (this.role) this.role = String(this.role).toLowerCase();
  if (this.roleRequested) this.roleRequested = String(this.roleRequested).toLowerCase();

  if (Array.isArray(this.avaluatorBankMemberships)) {
    const byBank = new Map();
    this.avaluatorBankMemberships.forEach(item => {
      const bankTenantKey = String(item?.bankTenantKey || '').trim();
      if (bankTenantKey) byBank.set(bankTenantKey, item);
    });
    this.avaluatorBankMemberships = Array.from(byBank.values());
  }

  const isPromoter =
    this.role === 'promoter' ||
    this.roleRequested === 'promoter' ||
    !!this.promoterProfile;

  if (isPromoter) {
    this.promoterCategory = calculatePromoterCategory(this.promoterProfile || {});
  } else {
    this.promoterCategory = 'No definido';
  }

  next();
});

// Helper: usuario activo
userSchema.methods.isActive = function () {
  return this.status === 'active';
};

// Helper: ¿tiene uno de estos roles?
userSchema.methods.hasAnyRole = function (roles = []) {
  const r = (this.role || '').toLowerCase();
  return roles.map(String).map(s => s.toLowerCase()).includes(r);
};

// Helper: ve todo en Proyectos/Docs (según tu regla)
userSchema.methods.seesAllProjects = function () {
  return this.hasAnyRole(FULL_ACCESS_ROLES);
};

// Índice compuesto para evitar duplicados dentro de un tenant
userSchema.index({ email: 1, tenantKey: 1 }, { unique: true });

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
module.exports.REQUESTABLE_ROLES = REQUESTABLE_ROLES;
module.exports.FULL_ACCESS_ROLES = FULL_ACCESS_ROLES;
module.exports.STATUSES = STATUSES;
module.exports.PROMOTER_CATEGORIES = PROMOTER_CATEGORIES;
module.exports.PROMOTER_TYPES = PROMOTER_TYPES;
module.exports.calculatePromoterCategory = calculatePromoterCategory;
module.exports.promoterProfileCompletion = promoterProfileCompletion;
module.exports.PROMOTER_PROFILE_MIN_COMPLETION = PROMOTER_PROFILE_MIN_COMPLETION;
