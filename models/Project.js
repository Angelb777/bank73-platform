// models/Project.js
const mongoose = require('mongoose');
const { Schema } = mongoose;

const PUBLISH_STATUSES = ['draft', 'pending', 'approved', 'rejected'];
const PROJECT_CURRENCIES = ['PAB', 'USD', 'EUR'];
const PROJECT_TYPES = [
  'Residencial unifamiliar',
  'Viviendas adosadas (dúplex)',
  'Edificio de apartamentos',
  'Comercial',
  'Mixto',
  // Valores legacy: se conservan para no invalidar proyectos existentes.
  'Residencial vertical PH',
  'Residencial horizontal',
  'Lotes unifamiliares',
  'Lotes, adosados y dúplex PH',
  'Otro'
];
const PROJECT_ORIGINS = ['new', 'repossessed'];
const PROPERTY_REGIMES = [
  '',
  'horizontal_property',
  'individual_without_association',
  'individual_with_residents_association',
  // Valores transitorios/legacy creados antes de separar régimen y estado PH.
  'horizontal_property_in_process',
  'not_horizontal_property',
  'undetermined'
];
const GUARANTEE_TYPES = ['', 'trust', 'mortgage', 'antichresis'];

const projectSchema = new Schema({
  tenantKey: { type: String, index: true },

  name: String,
  description: String,
  location: { type: String, trim: true, default: '' },
  address: { type: String, trim: true, default: '' },
  city: { type: String, trim: true, default: '' },
  province: { type: String, trim: true, default: '' },
  district: { type: String, trim: true, default: '' },
  corregimiento: { type: String, trim: true, default: '' },
  googlePlaceId: { type: String, trim: true, default: '' },
  coordinates: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null }
  },
  parentParcelBoundary: {
    type: { type: String, enum: ['Polygon'], default: undefined },
    coordinates: { type: [[[Number]]], default: undefined }
  },
  projectType: { type: String, enum: ['', ...PROJECT_TYPES], default: '' },
  projectOrigin: { type: String, enum: PROJECT_ORIGINS, default: 'new' },
  propertyRegime: { type: String, enum: PROPERTY_REGIMES, default: '' },
  currency: { type: String, enum: PROJECT_CURRENCIES, default: 'PAB' },

  coverImage: {
    path: { type: String, trim: true, default: '' },
    originalname: { type: String, trim: true, default: '' },
    mimetype: { type: String, trim: true, default: '' }
  },
  logoImage: {
    path: { type: String, trim: true, default: '' },
    originalname: { type: String, trim: true, default: '' },
    mimetype: { type: String, trim: true, default: '' }
  },
  expiryAlertResolutions: {
    type: [{
      key: { type: String, required: true, trim: true },
      kind: {
        type: String,
        enum: [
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
        ],
        required: true
      },
      sourceId: { type: String, required: true, trim: true },
      // Algunas alertas críticas (por ejemplo, un permiso rechazado) no tienen
      // vencimiento. La clave sigue siendo única mediante kind + sourceId.
      due: { type: String, trim: true, default: '' },
      resolvedAt: { type: Date, default: Date.now },
      resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      resolvedByLabel: { type: String, trim: true, default: '' }
    }],
    default: []
  },
  seeksFinancing: { type: Boolean, default: false, index: true },

  status: { type: String, default: 'EN_CURSO' },

  publishStatus: {
    type: String,
    enum: PUBLISH_STATUSES,
    default: 'pending',
    index: true
  },

  createdBy: { type: Schema.Types.ObjectId, ref: 'User', index: true },

  teamSuggestion: {
    promoter:   [{ type: String, trim: true }],
    commercial: [{ type: String, trim: true }],
    legal:      [{ type: String, trim: true }],
    tecnico:    [{ type: String, trim: true }],
    gerencia:   [{ type: String, trim: true }],
    socios:     [{ type: String, trim: true }],
    financiero: [{ type: String, trim: true }],
    contable:   [{ type: String, trim: true }],
    notes:      { type: String, trim: true, default: '' }
  },

  // Asignaciones (legacy + nuevos roles)
  assignedPromoters:   [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedCommercials: [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedBanks:       [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],

  // NUEVOS CAMPOS
  assignedLegal:       [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedTecnicos:    [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedGerencia:    [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedSocios:      [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedFinanciero:  [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
  assignedContable:    [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],

  // Comercial: configuración del grupo sin sector/carpeta
  commercialUnassignedName: {
    type: String,
    default: 'Sin carpeta'
  },

  commercialUnassignedColor: {
    type: String,
    default: '#0f172a'
  },

  // Excel de referencia que el administrador publica para la importacion
  // de Dato Unico de este proyecto.
  commercialTemplate: {
    path: { type: String, trim: true, default: '' },
    originalname: { type: String, trim: true, default: '' },
    mimetype: { type: String, trim: true, default: '' },
    size: { type: Number, default: 0 },
    uploadedAt: { type: Date, default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
  },

  legalData: {
    promoterEntryMode: { type: String, enum: ['registered', 'manual'], default: 'manual' },
    promoterCompanyId: { type: String, trim: true, default: '' },
    promoterName: { type: String, trim: true, default: '' },
    promoterLegalName: { type: String, trim: true, default: '' },
    promoterRuc: { type: String, trim: true, default: '' },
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
    shareholders: {
      type: [{
        name: { type: String, trim: true, default: '' },
        cedula: { type: String, trim: true, default: '' },
        percentage: { type: Number, default: 0 }
      }],
      default: []
    },
    interimBank: { type: String, trim: true, default: '' },
    guaranteeType: { type: String, enum: GUARANTEE_TYPES, default: '' },
    trustApplies: { type: Boolean, default: false },
    trustName: { type: String, trim: true, default: '' },
    assessment: {
      landOwned: { type: Boolean, default: null },
      purchaseOptionOrPromise: { type: Boolean, default: null },
      titleVerified: { type: Boolean, default: null },
      relevantEncumbrances: { type: Boolean, default: null },
      zoningApproved: { type: Boolean, default: null },
      licensesRequested: { type: Boolean, default: null },
      licensesApproved: { type: Boolean, default: null },
      legalOpinionAttached: { type: Boolean, default: null }
    }
  },

  technicalData: {
    phasesCount: { type: Number, default: 0 },
    totalUnits: { type: Number, default: 0 },
    parentParcelNumber: { type: String, trim: true, default: '' },
    parentParcelLocationCode: { type: String, trim: true, default: '' },
    parentParcelOwner: { type: String, trim: true, default: '' },
    roadOwnership: { type: String, enum: ['', 'public', 'private', 'mixed'], default: '' },
    aqueductType: { type: String, enum: ['', 'idaan_public', 'private', 'mixed'], default: '' },
    wastewaterType: { type: String, enum: ['', 'ptar', 'septic_tank', 'public_sewer'], default: '' },
    zoning: { type: String, enum: ['', 'R1', 'R2', 'RE', 'C1', 'C2', 'RBS'], default: '' },
    waterTank: {
      hasTank: { type: Boolean, default: null },
      capacityLiters: { type: Number, min: 0, default: 0 }
    },
    streets: {
      type: [{
        name: { type: String, trim: true, default: '' },
        ownership: { type: String, enum: ['', 'public', 'private'], default: '' },
        phase: { type: String, trim: true, default: '' }
      }],
      default: []
    },
    notes: { type: String, trim: true, default: '' },
    insurancePolicies: {
      type: [{
        type: { type: String, enum: ['CAR', 'INCENDIO'], required: true },
        insurer: { type: String, trim: true, default: '' },
        policyNumber: { type: String, trim: true, default: '' },
        insuredAmount: { type: Number, default: 0 },
        startDate: { type: Date, default: null },
        expiryDate: { type: Date, default: null },
        endorsedToBank: { type: Boolean, default: false },
        bank: { type: String, trim: true, default: '' },
        appliesToAllUnits: { type: Boolean, default: true },
        unitIds: [{ type: Schema.Types.ObjectId, ref: 'Unit' }],
        unitRefs: [{ type: String, trim: true }],
        documentId: { type: Schema.Types.ObjectId, ref: 'Document', default: null },
        documentName: { type: String, trim: true, default: '' }
      }],
      default: []
    },
    assessment: {
      conceptualProject: { type: Boolean, default: null },
      preliminaryDesign: { type: Boolean, default: null },
      approvedPlans: { type: Boolean, default: null },
      executiveProject: { type: Boolean, default: null },
      constructionBudget: { type: Boolean, default: null },
      contractorDefined: { type: Boolean, default: null },
      technicalOpinionAttached: { type: Boolean, default: null }
    }
  },

  // Seguimiento operativo del equipo técnico. Es independiente de los
  // informes certificados que genera el avaluador desde la app móvil.
  technicalCommonAreas: {
    areas: {
      type: [{
        key: { type: String, required: true, trim: true },
        name: { type: String, required: true, trim: true },
        progressPercent: { type: Number, min: 0, max: 100, default: 0 },
        observations: { type: String, trim: true, default: '', maxlength: 3000 },
        activities: {
          type: [{
            key: { type: String, required: true, trim: true },
            name: { type: String, required: true, trim: true },
            order: { type: Number, min: 0, default: 0 },
            progressPercent: { type: Number, min: 0, max: 100, default: 0 },
            applicable: { type: Boolean, default: true }
          }],
          default: []
        }
      }],
      default: []
    },
    updatedAt: { type: Date, default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByLabel: { type: String, trim: true, default: '' }
  },

  // Visor inmobiliario integrado. La configuración vive en el proyecto para
  // que la interfaz no dependa del nombre ni de reglas especiales del cliente.
  viewer3D: {
    enabled: { type: Boolean, default: false },
    modelKey: { type: String, trim: true, default: '' },
    // Ruta del proveedor geométrico. Permite activar otros visores sin ligar
    // el editor a un nombre o identificador concreto de proyecto.
    viewerPath: { type: String, trim: true, default: '' },
    primaryTower: { type: String, trim: true, default: '' },
    inventorySource: { type: String, trim: true, default: '' },
    financialDataKind: {
      type: String,
      enum: ['', 'actual', 'illustrative'],
      default: ''
    },
    dataVersion: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, default: '' },
    towers: {
      type: [{
        towerId: { type: String, trim: true, required: true },
        name: { type: String, trim: true, default: '' },
        constructionStatus: {
          type: String,
          enum: ['unknown', 'projected', 'pending', 'inProgress', 'finishing', 'completed'],
          default: 'unknown'
        },
        visible: { type: Boolean, default: true },
        appearance: {
          type: String,
          enum: ['solid', 'translucent'],
          default: 'solid'
        }
      }],
      default: []
    }
  },

  housingModels: {
    type: [{
      name: { type: String, trim: true, default: '' },
      bedrooms: { type: Number, default: 0 },
      bathrooms: { type: Number, default: 0 },
      openAreaM2: { type: Number, default: 0 },
      closedAreaM2: { type: Number, default: 0 },
      price: { type: Number, default: 0 },
      cost: { type: Number, default: 0 },
      unitsCount: { type: Number, default: 0 },
      initialStatuses: {
        disponible: { type: Number, default: 0 },
        inventario: { type: Number, default: 0 },
        reservado: { type: Number, default: 0 },
        con_cpp: { type: Number, default: 0 },
        tramite_legal_activado: { type: Number, default: 0 },
        escriturado_traspasado: { type: Number, default: 0 },
        vivienda_entregada: { type: Number, default: 0 },
        cancelado: { type: Number, default: 0 }
      },
      observations: { type: String, trim: true, default: '' }
    }],
    default: []
  },

  financePhases: {
    type: [{
      name: { type: String, trim: true, default: '' },
      financierBanks: { type: [{ type: String, trim: true }], default: [] },
      startDate: { type: Date, default: null },
      endDate: { type: Date, default: null },
      actualStartDate: { type: Date, default: null },
      actualEndDate: { type: Date, default: null },
      planUses: {
        type: [{
          name: { type: String, trim: true, default: '' },
          amount: { type: Number, default: 0 },
          fundingSources: {
            type: [{ name: { type: String, trim: true, default: '' }, amount: { type: Number, default: 0 } }],
            default: undefined
          }
        }],
        default: []
      },
      planSources: {
        type: [{ name: { type: String, trim: true, default: '' }, amount: { type: Number, default: 0 } }],
        default: []
      },
      uses: {
        type: [{
          name: { type: String, trim: true, default: '' },
          amount: { type: Number, default: 0 },
          fundingSources: {
            type: [{ name: { type: String, trim: true, default: '' }, amount: { type: Number, default: 0 } }],
            default: undefined
          }
        }],
        default: []
      },
      sources: {
        type: [{ name: { type: String, trim: true, default: '' }, amount: { type: Number, default: 0 } }],
        default: []
      },
      financialConditions: {
        interimBank: { type: String, trim: true, default: '' },
        letterDate: { type: Date, default: null },
        letterReference: { type: String, trim: true, default: '' },
        phaseTotal: { type: Number, default: 0 },
        bankFinancedAmount: { type: Number, default: 0 },
        bankFinancedPct: { type: Number, default: 0 },
        promoterContribution: { type: Number, default: 0 },
        promoterContributionPct: { type: Number, default: 0 },
        generalConditions: { type: String, trim: true, default: '' },
        guarantees: { type: String, trim: true, default: '' },
        insurance: { type: String, trim: true, default: '' },
        requiredPresales: { type: String, trim: true, default: '' },
        precedentConditions: { type: String, trim: true, default: '' },
        otherRequirements: { type: String, trim: true, default: '' },
        disbursementConditions: { type: String, trim: true, default: '' },
        amortizationConditions: { type: String, trim: true, default: '' },
        promoterObligations: { type: String, trim: true, default: '' },
        covenants: { type: String, trim: true, default: '' },
        trustee: { type: String, trim: true, default: '' },
        trustType: { type: String, trim: true, default: '' },
        technicalInspector: { type: String, trim: true, default: '' },
        financialInspector: { type: String, trim: true, default: '' },
        generalObservations: { type: String, trim: true, default: '' }
      },
      financingLines: {
        type: [{
          name: { type: String, trim: true, default: '' },
          financierTenantKey: { type: String, trim: true, default: '' },
          financierName: { type: String, trim: true, default: '' },
          financierType: { type: String, trim: true, default: 'bank' },
          concept: { type: String, trim: true, default: '' },
          approvedAmount: { type: Number, default: 0 },
          disbursedAmount: { type: Number, default: 0 },
          amortizedAmount: { type: Number, default: 0 },
          outstandingBalance: { type: Number, default: 0 },
          interestRate: { type: String, trim: true, default: '' },
          term: { type: String, trim: true, default: '' },
          paymentMethod: { type: String, trim: true, default: '' },
          disbursementMethod: { type: String, trim: true, default: '' },
          commission: { type: String, trim: true, default: '' },
          observations: { type: String, trim: true, default: '' }
        }],
        default: []
      },
      loanLineNames: [{ type: String, trim: true }]
    }],
    default: []
  },

  financialConditions: {
    projectTotal: { type: Number, default: 0 },
    bankFinancedAmount: { type: Number, default: 0 },
    bankFinancedPct: { type: Number, default: 0 },
    promoterContribution: { type: Number, default: 0 },
    promoterContributionPct: { type: Number, default: 0 },
    interestRate: { type: Number, default: 0 },
    term: { type: String, trim: true, default: '' },
    paymentMethod: { type: String, trim: true, default: '' },
    commission: { type: String, trim: true, default: '' },
    disbursementMethod: { type: String, trim: true, default: '' },
    disbursementConditions: { type: String, trim: true, default: '' },
    amortizationConditions: { type: String, trim: true, default: '' },
    requiredPresales: { type: String, trim: true, default: '' },
    guarantees: { type: String, trim: true, default: '' },
    insurance: { type: String, trim: true, default: '' },
    facilities: {
      type: [{
        facilityType: { type: String, trim: true, default: '' },
        loanPurpose: { type: String, trim: true, default: '' },
        bankFinancedPct: { type: Number, default: 0 },
        cppSalesAmortizationPct: { type: Number, default: 0 },
        promoterRequiredContribution: { type: Number, default: 0 }
      }],
      default: []
    },
    precedentConditions: {
      presalesMet: { type: Boolean, default: false },
      constructionPermitsApproved: { type: Boolean, default: false },
      plansApproved: { type: Boolean, default: false },
      insuranceDelivered: { type: Boolean, default: false },
      guaranteesConstituted: { type: Boolean, default: false },
      environmentalStudyApproved: { type: Boolean, default: false },
      trustConstituted: { type: Boolean, default: false },
      otherRequirementsMet: { type: Boolean, default: false },
      otherRequirements: { type: String, trim: true, default: '' }
    },
    operationStructure: {
      trustee: { type: String, trim: true, default: '' },
      trustType: { type: String, trim: true, default: '' },
      technicalInspector: { type: String, trim: true, default: '' },
      financialInspector: { type: String, trim: true, default: '' }
    }
  },

  // KPIs
  loanApproved:   { type: Number, default: 0 },
  loanDisbursed:  { type: Number, default: 0 },
  loanBalance:    { type: Number, default: 0 },
  budgetApproved: { type: Number, default: 0 },
  budgetSpent:    { type: Number, default: 0 },
  unitsTotal:     { type: Number, default: 0 },
  unitsSold:      { type: Number, default: 0 }
}, { timestamps: true });

module.exports = mongoose.model('Project', projectSchema);
module.exports.PUBLISH_STATUSES = PUBLISH_STATUSES;
module.exports.PROJECT_TYPES = PROJECT_TYPES;
module.exports.PROJECT_ORIGINS = PROJECT_ORIGINS;
module.exports.PROPERTY_REGIMES = PROPERTY_REGIMES;
module.exports.GUARANTEE_TYPES = GUARANTEE_TYPES;
module.exports.PROJECT_CURRENCIES = PROJECT_CURRENCIES;
