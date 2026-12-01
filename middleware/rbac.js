// middleware/rbac.js
// Control de acceso por rol + acceso a proyectos asignados
const Project = require('../models/Project');
const User = require('../models/User');
const ProjectAvaluatorAssignment = require('../models/ProjectAvaluatorAssignment');
const {
  FULL_ACCESS_ROLES,
  LIMITED_AREA_ROLES,
  DOC_DEPARTMENTS,
  visibleDocDepartments
} = require('../utils/roles');

// ------- Helpers de rol/tenant --------
function norm(s) {
  return (s || '').toString().toLowerCase().trim();
}

function requireRole(...roles) {
  const allowed = roles.map(norm);

  return (req, res, next) => {
    const r = norm(req.user?.role);

    if (!r) return res.status(403).json({ error: 'Sin rol' });
    if (!allowed.includes(r)) {
      return res.status(403).json({ error: 'Acceso denegado' });
    }

    next();
  };
}

// Alias retrocompatible
const requireRoles = requireRole;

function getTenantKeyFromReq(req) {
  return (
    req.tenant?.key ||
    req.tenant?.tenantKey ||
    req.tenantKey ||
    req.user?.tenantKey ||
    req.headers['x-tenant'] ||
    req.headers['x-tenant-key'] ||
    undefined
  );
}

function sameTenant(req, project) {
  const t = getTenantKeyFromReq(req);
  return t && project?.tenantKey && String(t) === String(project.tenantKey);
}

function includesObjectId(arr, id) {
  if (!Array.isArray(arr) || !id) return false;

  const idStr = String(id);

  return arr.some(x => String(x) === idStr);
}

function getUserId(req) {
  return req.user?._id || req.user?.userId || req.user?.id;
}

async function loadProjectIfNeeded(req) {
  if (req.project) return req.project;

  const projectId =
    req.params?.id ||
    req.params?.projectId ||
    req.body?.projectId ||
    req.query?.projectId ||
    req.query?.proj ||
    req.body?.proj;

  if (!projectId) return null;

  const proj = await Project.findById(projectId).lean();

  if (proj) req.project = proj;

  return proj;
}

// Intenta determinar si el usuario está asignado al proyecto, probando varios campos posibles
function isUserAssignedToProject(project, userId) {
  if (!project || !userId) return false;

  const u = userId;

  // Arrays “legacy” y específicos por rol
  const candidateArrays = [
    project.assignedUsers,
    project.teamUsers,
    project.members,
    project.assignedPromoters,
    project.assignedCommercials,
    project.assignedBanks,
    project.assignedLegal,
    project.assignedTecnicos,
    project.assignedGerencia,
    project.assignedSocios,
    project.assignedFinanciero,
    project.assignedContable
  ].filter(Boolean);

  // Mapa genérico: assignees.{rol} = [ObjectId]
  const ass = project.assignees || {};

  const assigneeArrays = [
    ass.promoter,
    ass.commercial,
    ass.bank,
    ass.legal,
    ass.tecnico,
    ass.gerencia,
    ass.socios,
    ass.financiero,
    ass.contable
  ].filter(Boolean);

  const pools = [...candidateArrays, ...assigneeArrays];

  // Si no hay nada definido, mejor ser explícitos: NO asignado
  if (pools.length === 0) return false;

  return pools.some(arr => includesObjectId(arr, u));
}

async function isProjectAssignedToTenantMember(project, tenantKey) {
  if (!project || !tenantKey) return false;

  const assignees = project.assignees || {};
  const ids = Array.from(new Set([
    project.assignedUsers,
    project.teamUsers,
    project.members,
    project.assignedPromoters,
    project.assignedCommercials,
    project.assignedBanks,
    project.assignedLegal,
    project.assignedTecnicos,
    project.assignedGerencia,
    project.assignedSocios,
    project.assignedFinanciero,
    project.assignedContable,
    assignees.promoter,
    assignees.commercial,
    assignees.bank,
    assignees.legal,
    assignees.tecnico,
    assignees.gerencia,
    assignees.socios,
    assignees.financiero,
    assignees.contable
  ].flat().filter(Boolean).map(String)));

  if (!ids.length) return false;

  return !!(await User.exists({
    _id: { $in: ids },
    $or: [{ tenantKey }, { tenantKeys: tenantKey }]
  }));
}

// Detección de áreas por URL
function detectArea(req) {
  const url = (req.baseUrl || '') + (req.path || '');
  const method = (req.method || 'GET').toUpperCase();

  const isSales =
    req.isSalesRoute === true ||
    /\/ventas(\/|$)/i.test(url) ||
    req.isUnitsRoute === true ||
    /\/units?(\/|$)/i.test(url) ||
    /\/commercial-folders(\/|$)/i.test(url);

  const isChecklists =
    /\/(checklists?|tasks?|permits|work-packages)(\/|$)/i.test(url);

  const isDocs =
    /\/docs?(\/|$)/i.test(url) ||
    /\/documents?(\/|$)/i.test(url) ||
    /\/unit-doc-folders(\/|$)/i.test(url);

  const isProjectRead = method === 'GET' && /\/projects\/[^/]+\/?$/i.test(url);
  const isInsurancePolicies = /\/projects\/[^/]+\/insurance-policies\/?$/i.test(url);
  const isTechnicalCommonAreas = /\/projects\/[^/]+\/technical-common-areas\/?$/i.test(url);
  const isTechnicalUnitProgress = /\/projects\/[^/]+\/technical-unit-progress\/[^/]+\/?$/i.test(url);
  const isTechnicalInspectionWorkflow = (
    method === 'GET' && /\/projects\/[^/]+\/finance\/avaluation-context\/?$/i.test(url)
  ) || (
    method === 'POST' && /\/projects\/[^/]+\/finance\/(external-inspections|inspection-reports\/[^/]+\/prepare-disbursement)\/?$/i.test(url)
  );

  return {
    url,
    method,
    isSales,
    isChecklists,
    isDocs,
    isProjectRead,
    isInsurancePolicies,
    isTechnicalCommonAreas,
    isTechnicalUnitProgress,
    isTechnicalInspectionWorkflow
  };
}

// =======================================================
// ✅ NUEVO: permisos de carpetas documentales por área
// =======================================================

function canAccessDocDepartment(req, department) {
  const dep = norm(department);
  if (!DOC_DEPARTMENTS.includes(dep)) return false;

  const allowed = visibleDocDepartments(req.user?.role);

  return allowed.includes(dep);
}

function assertCanAccessDocDepartment(req, res, department) {
  if (!canAccessDocDepartment(req, department)) {
    res.status(403).json({
      error: 'No tienes acceso a esta carpeta documental'
    });
    return false;
  }

  return true;
}

// ------- Middleware principal por proyecto --------
//
// Opciones:
//   allowCreateFor: ['admin','bank']
//   promoterCanEditAssigned: true
//   commercialOnlySales: true
//
function requireProjectAccess(options = {}) {
  const {
    allowCreateFor = ['admin', 'bank'],
    promoterCanEditAssigned = true,
    commercialOnlySales = true
  } = options;

  return async (req, res, next) => {
    try {
      const role = norm(req.user?.role);

      if (!role) {
        return res.status(403).json({
          error: 'Acceso denegado: usuario sin rol'
        });
      }

      // ADMIN: todo
      if (role === 'admin') return next();

      // Crear proyectos (POST /projects)
      const isCreateAttempt =
        req.method === 'POST' &&
        /\/projects(\/)?$/i.test((req.baseUrl || '') + (req.path || ''));

      if (isCreateAttempt) {
        if (!allowCreateFor.map(norm).includes(role)) {
          return res.status(403).json({
            error: 'No tienes permisos para crear proyectos'
          });
        }

        return next();
      }

      // Cargar proyecto si aplica
      const project = await loadProjectIfNeeded(req);

      // Rutas que no operan sobre proyecto concreto
      if (!project) return next();

      if (role === 'bank') {
        const projectTenant = String(project.tenantKey || '');
        const tenantKeys = Array.isArray(req.user?.tenantKeys)
          ? req.user.tenantKeys.map(String)
          : [];
        const assigned = isUserAssignedToProject(project, getUserId(req));
        const assignedToTenantMember = await isProjectAssignedToTenantMember(project, getTenantKeyFromReq(req));
        if (sameTenant(req, project) || tenantKeys.includes(projectTenant) || assigned || assignedToTenantMember) {
          // El portfolio bancario puede incluir proyectos autorizados de otro
          // tenant (por multi-tenant o por asignacion explicita). Las consultas
          // de detalle deben ejecutarse en el tenant real del proyecto; si se
          // conserva el tenant activo del navegador, el controlador autorizado
          // termina devolviendo un 404 al filtrar sus datos relacionados.
          if ((req.method === 'GET' || req.method === 'HEAD') && projectTenant) {
            req.tenantKey = projectTenant;
            req.tenant = { key: projectTenant, tenantKey: projectTenant };
            req.user.tenantKey = projectTenant;
          }
          return next();
        }
      }

      if (role === 'avaluador') {
        const assignment = await ProjectAvaluatorAssignment.findOne({
          projectId: project._id,
          projectTenantKey: project.tenantKey,
          avaluadorId: getUserId(req),
          status: 'active'
        }).select('_id bankTenantKey').lean();
        if (!assignment) {
          return res.status(403).json({ error: 'Proyecto no asignado al avaluador' });
        }
        // El tenant activo del avaluador es el banco; los datos del proyecto
        // viven en el tenant del promotor. Tras validar la asignacion usamos el
        // tenant real del proyecto para todas las consultas de solo lectura.
        req.tenantKey = String(project.tenantKey);
        req.tenant = { key: String(project.tenantKey), tenantKey: String(project.tenantKey) };
        req.user.tenantKey = String(project.tenantKey);
        return next();
      }

      // Tenant must match
      if (!sameTenant(req, project)) {
        return res.status(403).json({
          error: 'Proyecto no pertenece a tu tenant'
        });
      }

      // --- SOLO LECTURA en /permits: permitir GET a cualquiera ASIGNADO ---
      const isPermitsGet =
        req.method === 'GET' &&
        /\/permits(\/|$)/i.test((req.baseUrl || '') + (req.path || ''));

      if (isPermitsGet) {
        const assigned = isUserAssignedToProject(project, getUserId(req));

        if (!assigned && role !== 'admin' && role !== 'bank') {
          return res.status(403).json({
            error: 'Proyecto no asignado'
          });
        }

        return next();
      }

      // --- Reglas por rol normales ---
      const area = detectArea(req);

      // BANK: libre dentro del tenant
      if (role === 'bank') return next();

      // PROMOTER
      if (role === 'promoter') {
        const assigned = isUserAssignedToProject(project, getUserId(req));

        if (!assigned) {
          return res.status(403).json({
            error: 'Proyecto no asignado al promotor'
          });
        }

        if (project.publishStatus && project.publishStatus !== 'approved') {
          return res.status(403).json({
            error: 'Proyecto en revisión o rechazado (no accesible para promotor)'
          });
        }

        if (!promoterCanEditAssigned && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(area.method)) {
          return res.status(403).json({
            error: 'Promotor sin permisos de edición'
          });
        }

        return next();
      }

      // Roles con acceso y edición integral del proyecto.
      if (['gerencia', 'socios', 'financiero', 'contable', 'legal'].includes(role)) {
        const assigned = isUserAssignedToProject(project, getUserId(req));

        if (!assigned) {
          return res.status(403).json({
            error: 'Proyecto no asignado'
          });
        }

        if (project.publishStatus && project.publishStatus !== 'approved') {
          return res.status(403).json({
            error: 'Proyecto en revisión o rechazado'
          });
        }

        return next();
      }

      // COMMERCIAL
      if (role === 'commercial') {
        const assigned = isUserAssignedToProject(project, getUserId(req));

        if (!assigned) {
          return res.status(403).json({
            error: 'Proyecto no asignado al comercial'
          });
        }

        if (project.publishStatus && project.publishStatus !== 'approved') {
          return res.status(403).json({
            error: 'Proyecto en revisión o rechazado (no accesible para comercial)'
          });
        }

        // ✅ Antes commercial sólo podía ventas/unidades.
        // ✅ Ahora también permitimos documentos, pero luego las rutas filtran por carpeta commercial.
        // La ficha base es necesaria para montar el workspace actual
        // (cronograma + vista Comercial). El resto de areas siguen bloqueadas.
        if (commercialOnlySales && !(area.isProjectRead || area.isSales || area.isDocs)) {
          return res.status(403).json({
            error: 'Comercial sólo puede acceder a ventas/unidades y documentos comerciales del proyecto'
          });
        }

        return next();
      }

      // LEGAL y TECNICO
      if (role === 'legal' || role === 'tecnico') {
        const assigned = isUserAssignedToProject(project, getUserId(req));

        if (!assigned) {
          return res.status(403).json({
            error: 'Proyecto no asignado'
          });
        }

        if (project.publishStatus && project.publishStatus !== 'approved') {
          return res.status(403).json({
            error: 'Proyecto en revisión o rechazado'
          });
        }

        if (role === 'tecnico') {
          const canReadProject = area.isProjectRead;
          const canEditPolicies = area.isInsurancePolicies && area.method === 'PUT';
          const canReadTechnicalSales = area.isSales && ['GET', 'HEAD'].includes(area.method);
          const canPatchTechnicalSales = area.isSales && area.method === 'PATCH' && (
            /\/(ventas|units)(\/|$)/i.test(area.url) ||
            /\/commercial-folders\/(unassigned\/units|[^/]+\/units)\/?$/i.test(area.url)
          );
          const canUpsertTechnicalUnit = area.method === 'POST' && /\/ventas\/upsert-by-unit\/?$/i.test(area.url);
          const canCreateTechnicalUnits = area.method === 'POST' && /\/units\/batch\/?$/i.test(area.url);
          const canDeleteTechnicalUnits = area.method === 'DELETE' && /\/units\/(batch|[^/]+)\/?$/i.test(area.url);
          const canManageTechnicalModels = area.method === 'PUT' && /\/projects\/[^/]+\/housing-models\/?$/i.test(area.url);

          if (area.isChecklists || area.isDocs || area.isTechnicalInspectionWorkflow || area.isTechnicalCommonAreas || area.isTechnicalUnitProgress || canReadProject || canEditPolicies || canReadTechnicalSales || canPatchTechnicalSales || canUpsertTechnicalUnit || canCreateTechnicalUnits || canDeleteTechnicalUnits || canManageTechnicalModels) {
            return next();
          }
        } else if (area.isChecklists || area.isDocs) {
          return next();
        }

        return res.status(403).json({
          error: role === 'tecnico'
            ? 'Acceso técnico permitido sólo a proyecto, permisos, unidades, pólizas y documentos'
            : 'Acceso permitido sólo a checklists y documentos'
        });
      }

      // Cualquier otro rol futuro => denegado
      return res.status(403).json({
        error: 'Acceso denegado'
      });

    } catch (err) {
      console.error('[rbac] requireProjectAccess error:', err);

      return res.status(500).json({
        error: 'Error de autorización'
      });
    }
  };
}

module.exports = {
  requireRole,
  requireRoles,
  requireProjectAccess,

  // ✅ Nuevos exports para rutas de documentos/carpetas
  visibleDocDepartments,
  canAccessDocDepartment,
  assertCanAccessDocDepartment,
  getTenantKeyFromReq,

  _helpers: {
    sameTenant,
    includesObjectId,
    loadProjectIfNeeded,
    isUserAssignedToProject,
    detectArea,
    getTenantKeyFromReq,
    getUserId,
    visibleDocDepartments,
    canAccessDocDepartment,
    assertCanAccessDocDepartment,
    FULL_ACCESS_ROLES,
    LIMITED_AREA_ROLES,
    DOC_DEPARTMENTS
  }
};
