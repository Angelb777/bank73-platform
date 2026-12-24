// public/js/dashboard.js  (ADMIN ONLY)
(async function () {
  await window.BANK73_LEGAL_READY;
  // ---------- Helpers de autenticación ----------
  function getAuth() {
    try {
      if (window.API?.getAuth) return API.getAuth();
    } catch (_) {}
    return {
      token: localStorage.getItem('tkn'),
      role: localStorage.getItem('role'),
      tenant: localStorage.getItem('tenantKey') || 'bancodemo'
    };
  }
  function clearAuthAndGoHome() {
    try {
      if (window.API?.logout) API.logout();
      else if (window.API?.clearAuth) API.clearAuth();
    } catch (_) {}
    localStorage.removeItem('tkn');
    localStorage.removeItem('role');
    location.href = '/login';
  }

  const { token, role, tenant } = getAuth();
  if (!token) return clearAuthAndGoHome();

  const roleL = (role || '').toLowerCase();
  const statusL = (localStorage.getItem('status') || '').toLowerCase();

  // ---- ROLES: fuente única para pintar selects ----
const ALL_ROLES = [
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

// Solo los roles que el endpoint /api/projects/assignees admite
const ASSIGNABLE_ROLES = [
  'bank',
  'promoter',
  'commercial',
  'legal',
  'tecnico',
  'gerencia',
  'socios',
  'financiero',
  'contable',
  'avaluador'
];

const PROJECT_TYPES = [
  'Residencial unifamiliar',
  'Viviendas adosadas (dÃºplex)',
  'Edificio de apartamentos',
  'Comercial',
  'Mixto',
  // Valores legacy visibles para proyectos ya creados.
  'Residencial vertical PH',
  'Residencial horizontal',
  'Lotes unifamiliares',
  'Lotes, adosados y dúplex PH',
  'Otro'
];

const PROMOTER_TYPES = [
  'No definido',
  'Promotor constructor',
  'Llave en mano',
  'Subcontratación',
  'Gestión fragmentada'
];

function renderPromoterTypeOptions(selected = '') {
  const sel = String(selected || 'No definido');
  return PROMOTER_TYPES.map(type => {
    const s = sel === type ? ' selected' : '';
    return `<option value="${type}"${s}>${type}</option>`;
  }).join('');
}

const ROLE_LABEL = (r) => ({
  admin: 'Admin',
  bank: 'Bank',
  promoter: 'Promoter',
  commercial: 'Commercial',
  gerencia: 'Gerencia',
  socios: 'Socios',
  contable: 'Contable',
  financiero: 'Financiero',
  legal: 'Legal',
  tecnico: 'Técnico',
  avaluador: 'Avaluador'
}[String(r).toLowerCase()] || r);

const ASSIGNMENT_ROLE_LABEL = (r) => ({
  bank: 'Usuarios banco'
}[String(r).toLowerCase()] || ROLE_LABEL(r));

function renderRoleOptions(selected = '') {
  const sel = String(selected || '').toLowerCase();
  const head = `<option value="">— rol —</option>`;
  const body = ALL_ROLES.map(r => {
    const v = String(r).toLowerCase();
    const s = sel === v ? ' selected' : '';
    return `<option value="${v}"${s}>${ROLE_LABEL(v)}</option>`;
  }).join('');
  return head + body;
}


  if (statusL && statusL !== 'active') {
    location.href = '/pending.html';
    return;
  }
  if (roleL !== 'admin' && roleL !== 'bank') {
    location.href = '/portfolio';
    return;
  }

  // ---------- DOM ----------
  const msgEl = document.getElementById('msg');

  // Usuarios
  const usersTbody = document.getElementById('usersTbody');
  const pendingUsersTbody = document.getElementById('pendingUsersTbody');
  const usersStatusFilter = document.getElementById('usersStatusFilter');
  const usersSearch = document.getElementById('usersSearch');
  const roleSelectDefault = document.getElementById('roleSelectDefault');
  const usersCardBody = document.getElementById('usersCardBody');
  const toggleUsersCardBtn = document.getElementById('toggleUsersCard');
  const usersPagerInfo = document.getElementById('usersPagerInfo');
  const usersPrev = document.getElementById('usersPrev');
  const usersNext = document.getElementById('usersNext');

  // Rellenar el "Rol por defecto al aprobar" con TODOS los roles
if (roleSelectDefault) {
  roleSelectDefault.innerHTML =
    `<option value="">— Rol al aprobar (opcional) —</option>` +
    ALL_ROLES.map(r => `<option value="${r}">${ROLE_LABEL(r)}</option>`).join('');
}

  // Proyectos (pendientes)
  const pendingProjectsTbody = document.getElementById('pendingProjectsTbody');

  // Proyectos (listado completo + filtros)
  const allProjectsTbody = document.getElementById('allProjectsTbody');
  const allProjectsFilter = document.getElementById('allProjectsFilter');
  const allProjectsSearch = document.getElementById('allProjectsSearch');
  const refreshAllProjectsBtn = document.getElementById('refreshAllProjects');
  const allProjectsPagerInfo = document.getElementById('allProjectsPagerInfo');
  const allProjectsPrev = document.getElementById('allProjectsPrev');
  const allProjectsNext = document.getElementById('allProjectsNext');
  const commercialTemplateAdmin = document.getElementById('commercialTemplateAdmin');
  const commercialTemplateProject = document.getElementById('commercialTemplateProject');
  const commercialTemplateFile = document.getElementById('commercialTemplateFile');
  const saveCommercialTemplateBtn = document.getElementById('saveCommercialTemplate');
  const commercialTemplateStatus = document.getElementById('commercialTemplateStatus');
  const fundingAdminList = document.getElementById('fundingAdminList');
  const fundingAdminDetail = document.getElementById('fundingAdminDetail');
  const fundingAdminMessage = document.getElementById('fundingAdminMessage');
  const fundingBadge = document.getElementById('fundingBadge');
  const fundingModuleToggle = document.getElementById('fundingModuleToggle');
  const fundingModuleStatus = document.getElementById('fundingModuleStatus');

  // Proveedores
  const providersTbody = document.getElementById('providersTbody');
  const providerForm = document.getElementById('providerForm');
  const providerId = document.getElementById('providerId');
  const providerCommercialName = document.getElementById('providerCommercialName');
  const providerStage = document.getElementById('providerStage');
  const providerServiceType = document.getElementById('providerServiceType');
  const providerDescription = document.getElementById('providerDescription');
  const providerCountry = document.getElementById('providerCountry');
  const providerCity = document.getElementById('providerCity');
  const providerSpecialty = document.getElementById('providerSpecialty');
  const providerExclusiveCondition = document.getElementById('providerExclusiveCondition');
  const providerPhone = document.getElementById('providerPhone');
  const providerEmail = document.getElementById('providerEmail');
  const providerWebsite = document.getElementById('providerWebsite');
  const providerIsActive = document.getElementById('providerIsActive');
  const providerLogoFile = document.getElementById('providerLogoFile');
  const providerLogoUrl = document.getElementById('providerLogoUrl');
  const providersSearch = document.getElementById('providersSearch');
  const providersStatusFilter = document.getElementById('providersStatusFilter');
  const refreshProvidersBtn = document.getElementById('refreshProviders');
  const clearProviderFormBtn = document.getElementById('clearProviderForm');
  const providerRequestsBadge = document.getElementById('providerRequestsBadge');
  const providersModuleToggle = document.getElementById('providersModuleToggle');

  // Caché de proyectos (última carga)
  let allProjectsCache = [];
  let globalCommercialTemplate = null;
  let usersCache = [];
  let usersPage = 1;
  let usersLastTotal = 0;
  let allProjectsPage = 1;
  let allProjectsLastTotal = 0;
  let providersCache = [];
  let providerRequestsCache = [];
  let providerStageServices = {};
  let openProviderRequestsFor = '';
  let providersModuleEnabled = true;
  let fundingModuleEnabled = false;
  const usersPageSize = 10;
  const allProjectsPageSize = 10;

  if (commercialTemplateAdmin && roleL === 'admin') commercialTemplateAdmin.hidden = false;

  // Modal asignación (si existe en el HTML)
  const assignModal = document.getElementById('assignModal');
  const assignProjectNameEl = document.getElementById('assignProjectName');
  const assignTeamSuggestionEl = document.getElementById('assignTeamSuggestion');
  const assignCurrentTeamEl = document.getElementById('assignCurrentTeam');
  const assignCancelBtn = document.getElementById('assignCancel');
  const assignCloseBtn = document.getElementById('assignClose');
  const assignSaveBtn = document.getElementById('assignSave');

  // Actividad / auditoría
  const activityCard = document.getElementById('activityCard');
  const openActivityBtn = document.getElementById('openActivityBtn');
  const hideActivityBtn = document.getElementById('hideActivityBtn');
  const refreshAuditLogsBtn = document.getElementById('refreshAuditLogs');
  const auditActionFilter = document.getElementById('auditActionFilter');
  const auditStatusFilter = document.getElementById('auditStatusFilter');
  const auditSearch = document.getElementById('auditSearch');
  const auditTbody = document.getElementById('auditTbody');
  const auditTotal = document.getElementById('auditTotal');
  const auditFailures = document.getElementById('auditFailures');
  const auditDocs = document.getElementById('auditDocs');
  const auditLatest = document.getElementById('auditLatest');
  const auditPagerInfo = document.getElementById('auditPagerInfo');
  const auditPrev = document.getElementById('auditPrev');
  const auditNext = document.getElementById('auditNext');

  let auditPage = 1;
  const auditLimit = 50;
  let auditLastTotal = 0;

  // Multi-tenant
  const tenantsTbody = document.getElementById('tenantsTbody');
  const refreshTenantsBtn = document.getElementById('refreshTenants');
  const tenantMsg = document.getElementById('tenantMsg');
  const tenantDetailTitle = document.getElementById('tenantDetailTitle');
  const tenantDetail = document.getElementById('tenantDetail');
  let tenantsCache = [];

  document.getElementById('logoutBtn')?.addEventListener('click', clearAuthAndGoHome);

  // ---------- Pequeño wrapper fetch ----------
  async function xfetch(path, opts = {}) {
    if (window.API?.get && (!opts.method || opts.method === 'GET')) {
      return API.get(path);
    }
    if (window.API?.post && opts.method === 'POST') {
      return API.post(path, opts.body ? JSON.parse(opts.body) : undefined);
    }
    if (window.API?.del && opts.method === 'DELETE') {
      return API.del(path);
    }
    if (window.API?.put && opts.method === 'PUT') {
      return API.put(path, opts.body ? JSON.parse(opts.body) : undefined);
    }
    const resp = await fetch(path, {
      ...opts,
      headers: {
        'Authorization': `Bearer ${token}`,
        'X-Tenant': tenant,
        'Content-Type': 'application/json',
        ...(opts.headers || {})
      }
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || data.message || `Error ${resp.status}`);
    }
    return data;
  }

  async function initBankDashboard() {
    const workspace = document.getElementById('adminWorkspace');
    const notAdmin = document.getElementById('notAdmin');
    if (workspace) workspace.style.display = '';
    if (notAdmin) notAdmin.style.display = 'none';

    document.querySelector('[data-admin-tab="pending"]')?.remove();
    document.querySelector('[data-admin-tab="payments"]')?.remove();
    document.querySelector('[data-admin-tab="multiTenant"]')?.remove();
    document.querySelector('[data-admin-tab="providers"]')?.remove();
    document.querySelector('[data-admin-panel="pending"]')?.remove();
    document.querySelector('[data-admin-panel="payments"]')?.remove();
    document.querySelector('[data-admin-panel="multiTenant"]')?.remove();
    document.querySelector('[data-admin-panel="providers"]')?.remove();
    fundingModuleToggle?.closest('.provider-module-toggle')?.remove();

    const tabs = Array.from(document.querySelectorAll('[data-admin-tab]'));
    const panels = Array.from(document.querySelectorAll('[data-admin-panel]'));
    tabs.forEach(btn => btn.classList.toggle('active', btn.dataset.adminTab === 'projects'));
    panels.forEach(panel => panel.classList.toggle('active', panel.dataset.adminPanel === 'projects'));

    const who = document.getElementById('whoami');
    if (who) who.textContent = `BANK · ${tenant}`;
    const brand = document.querySelector('.brand');
    if (brand) brand.textContent = 'Dashboard banco · Bank73';

    document.querySelectorAll('[data-project-assign], [data-project-edit], [data-project-delete], [data-project-approve], [data-project-reject]')
      .forEach(el => el.remove());

    if (usersStatusFilter) usersStatusFilter.style.display = 'none';
    if (usersSearch) usersSearch.placeholder = 'Buscar usuarios del banco...';
    if (refreshAllProjectsBtn) refreshAllProjectsBtn.textContent = 'Refrescar';

    const usersHead = document.querySelector('#usersTable thead tr');
    if (usersHead) {
      usersHead.innerHTML = '<th>Nombre</th><th>Email</th><th>Rol</th><th>Estado</th><th>Bancos</th>';
    }
    const projectsHead = document.querySelector('#allProjectsTable thead tr');
    if (projectsHead) {
      projectsHead.innerHTML = '<th>Proyecto</th><th>Descripcion</th><th>Publicacion</th><th>Promotores</th><th>Comercial</th><th>Acciones</th>';
    }

    function renderBankUsers(list = []) {
      if (!usersTbody) return;
      const q = String(usersSearch?.value || '').toLowerCase().trim();
      const rows = list.filter(u => !q || `${u.name || ''} ${u.email || ''} ${u.role || ''}`.toLowerCase().includes(q));
      usersLastTotal = rows.length;
      if (usersPagerInfo) usersPagerInfo.textContent = pagerText(1, rows.length, rows.length || 1, 'usuarios');
      if (usersPrev) usersPrev.disabled = true;
      if (usersNext) usersNext.disabled = true;
      usersTbody.innerHTML = rows.length ? rows.map(u => {
        const st = userStatus(u);
        const banks = Array.isArray(u.tenantKeys) ? u.tenantKeys : [];
        return `
          <tr>
            <td>${escapeHtml(u.name || '-')}</td>
            <td>${escapeHtml(u.email || '-')}</td>
            <td><code>${escapeHtml(u.role || '-')}</code></td>
            <td><span class="badge ${escapeHtml(st)}">${escapeHtml(st.toUpperCase())}</span></td>
            <td>${escapeHtml(banks.join(', '))}</td>
          </tr>
        `;
      }).join('') : '<tr><td class="muted" colspan="5">No hay usuarios relacionados.</td></tr>';
    }

    function renderBankProjects(list = [], users = []) {
      if (!allProjectsTbody) return;
      const userMap = new Map(users.map(u => [String(u._id), u.name || u.email || String(u._id)]));
      const q = String(allProjectsSearch?.value || '').toLowerCase().trim();
      const filtered = list.filter(p => !q || `${p.name || ''} ${p.description || ''}`.toLowerCase().includes(q));
      allProjectsLastTotal = filtered.length;
      if (allProjectsPagerInfo) allProjectsPagerInfo.textContent = pagerText(1, filtered.length, filtered.length || 1, 'proyectos');
      if (allProjectsPrev) allProjectsPrev.disabled = true;
      if (allProjectsNext) allProjectsNext.disabled = true;
      allProjectsTbody.innerHTML = filtered.length ? filtered.map(p => {
        const st = String(p.publishStatus || 'approved').toLowerCase();
        const proms = (p.assignedPromoters || []).map(id => userMap.get(String(id))).filter(Boolean);
        const comms = (p.assignedCommercials || []).map(id => userMap.get(String(id))).filter(Boolean);
        return `
          <tr>
            <td>${escapeHtml(p.name || '-')}</td>
            <td><span class="project-description-snippet">${escapeHtml(shortProjectDescription(p.description))}</span></td>
            <td><span class="badge ${escapeHtml(st)}">${escapeHtml(st.toUpperCase())}</span></td>
            <td>${proms.length ? escapeHtml(proms.join(', ')) : '<span class="muted">-</span>'}</td>
            <td>${comms.length ? escapeHtml(comms.join(', ')) : '<span class="muted">-</span>'}</td>
            <td><a class="btn small" href="/project?id=${encodeURIComponent(p._id)}&tenant=${encodeURIComponent(p.tenantKey || tenant)}&ref=bank">Abrir</a></td>
          </tr>
        `;
      }).join('') : '<tr><td class="muted" colspan="6">No hay proyectos para este banco.</td></tr>';
    }

    function renderBankLogs(logs = [], metrics = {}) {
      if (auditTotal) auditTotal.textContent = String(metrics.projects || 0);
      if (auditFailures) auditFailures.textContent = String(metrics.users || 0);
      if (auditDocs) auditDocs.textContent = String(metrics.documents || 0);
      if (auditLatest) auditLatest.textContent = logs[0]?.createdAt ? formatTimeAgo(logs[0].createdAt) : '-';
      if (!auditTbody) return;
      auditTbody.innerHTML = logs.length ? logs.map(log => {
        const status = String(log.status || 'success').toLowerCase();
        return `
          <tr>
            <td>${escapeHtml(formatShortDate(log.createdAt))}</td>
            <td>${escapeHtml(log.action || '-')}</td>
            <td>${escapeHtml(log.actorEmail || '-')}</td>
            <td><span class="badge audit-status ${escapeHtml(status)}">${escapeHtml(status)}</span></td>
            <td>${escapeHtml(targetText(log))}</td>
            <td>${escapeHtml(log.ip || '-')}</td>
            <td class="audit-detail">${escapeHtml(detailText(log))}</td>
          </tr>
        `;
      }).join('') : '<tr><td colspan="7" class="muted">No hay actividad reciente.</td></tr>';
    }

    async function loadBankDashboard() {
      const data = await xfetch('/api/bank/dashboard');
      const projectUsers = Array.isArray(data.projectUsers) ? data.projectUsers : (data.users || []);
      renderBankUsers(data.users || []);
      renderBankProjects(data.projects || [], projectUsers);
      renderBankLogs(data.logs || [], data.metrics || {});
      window.__bankDashboard = data;
    }

    refreshUsers?.addEventListener('click', loadBankDashboard);
    refreshAllProjectsBtn?.addEventListener('click', loadBankDashboard);
    refreshAuditLogsBtn?.addEventListener('click', loadBankDashboard);
    usersSearch?.addEventListener('input', () => renderBankUsers(window.__bankDashboard?.users || []));
    allProjectsSearch?.addEventListener('input', () => renderBankProjects(window.__bankDashboard?.projects || [], window.__bankDashboard?.projectUsers || window.__bankDashboard?.users || []));
    allProjectsFilter?.addEventListener('change', () => renderBankProjects(window.__bankDashboard?.projects || [], window.__bankDashboard?.projectUsers || window.__bankDashboard?.users || []));

    await loadBankDashboard();
  }

  // ---------- Normalizadores ----------
  function userStatus(u) {
    const s = (u.status || '').toLowerCase();
    if (s) return s;
    if (u.blocked) return 'blocked';
    if (u.verified === false) return 'pending';
    if (u.verified === true) return 'active';
    return 'pending';
  }
  function isPending(u) { return userStatus(u) === 'pending'; }

  // ---------- USERS: API ----------
  async function apiGetUsers({ status } = {}) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    const data = await xfetch(`/api/admin/users${qs}`);
    return Array.isArray(data) ? data : (data.users || []);
  }
  async function apiApproveUser(id, role) {
    return xfetch(`/api/admin/users/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(role ? { role } : {})
    });
  }
  async function apiBlockUser(id) {
    return xfetch(`/api/admin/users/${id}/block`, { method: 'POST' });
  }
  async function apiUnblockUser(id) {
    return xfetch(`/api/admin/users/${id}/unblock`, { method: 'POST' });
  }
  async function apiDeleteUser(id) {
    return xfetch(`/api/admin/users/${id}`, { method: 'DELETE' });
  }
  async function apiUpdatePromoterProfile(id, promoterProfile) {
    return xfetch(`/api/admin/users/${id}/promoter-profile`, {
      method: 'PATCH',
      body: JSON.stringify({ promoterProfile })
    });
  }
  async function apiUpdateUserTenants(id, tenantKeys) {
    return xfetch(`/api/admin/users/${id}/tenants`, {
      method: 'PATCH',
      body: JSON.stringify({ banks: tenantKeys })
    });
  }

  async function apiGetTenants() {
    const data = await xfetch('/api/admin/tenants');
    return data.tenants || [];
  }

  async function apiGetTenantUsers(tenantKey) {
    return xfetch(`/api/admin/tenants/${encodeURIComponent(tenantKey)}/users`);
  }

  async function apiGetTenantProjects(tenantKey) {
    return xfetch(`/api/admin/tenants/${encodeURIComponent(tenantKey)}/projects`);
  }

  async function apiCheckTenantIsolation(tenantKey) {
    return xfetch(`/api/admin/tenants/${encodeURIComponent(tenantKey)}/isolation`);
  }

  async function apiDeleteTenant(tenantKey, pin) {
    const resp = await fetch(`/api/admin/tenants/${encodeURIComponent(tenantKey)}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${token}`,
        'X-Tenant': tenant,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ pin })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || data.message || `Error ${resp.status}`);
    return data;
  }

  // ---------- PROJECTS: API (pendientes admin) ----------
  async function apiGetProjectsPending() {
    const data = await xfetch('/api/admin/projects?status=pending');
    return Array.isArray(data) ? data : (data.projects || []);
  }
  async function apiApproveProject(id) {
    return xfetch(`/api/admin/projects/${id}/approve`, { method: 'POST' });
  }
  async function apiRejectProject(id) {
    return xfetch(`/api/admin/projects/${id}/reject`, { method: 'POST' });
  }

  async function apiGetProviderOptions() {
    return xfetch('/api/admin/providers/options');
  }
  async function apiGetProvidersModuleSettings() {
    return xfetch('/api/admin/providers/module-settings');
  }
  async function apiUpdateProvidersModuleSettings(enabled) {
    return xfetch('/api/admin/providers/module-settings', {
      method: 'PATCH',
      body: JSON.stringify({ enabled })
    });
  }
  async function apiGetFundingModuleSettings() {
    return xfetch('/api/admin/funding/module-settings');
  }
  async function apiUpdateFundingModuleSettings(enabled) {
    return xfetch('/api/admin/funding/module-settings', {
      method: 'PATCH',
      body: JSON.stringify({ enabled })
    });
  }
  async function apiGetProviders() {
    const data = await xfetch('/api/admin/providers');
    return data.providers || [];
  }
  async function apiSaveProvider(payload) {
    const id = payload._id || payload.id || '';
    const body = JSON.stringify(payload);
    if (id) {
      return xfetch(`/api/admin/providers/${encodeURIComponent(id)}`, { method: 'PUT', body });
    }
    return xfetch('/api/admin/providers', { method: 'POST', body });
  }
  async function apiSetProviderActive(id, isActive) {
    return xfetch(`/api/admin/providers/${encodeURIComponent(id)}/active`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive })
    });
  }
  async function apiDeleteProvider(id) {
    return xfetch(`/api/admin/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  async function apiGetProviderRequests() {
    const data = await xfetch('/api/admin/provider-requests?status=pending');
    return data.requests || [];
  }
  async function apiMarkProviderRequestReviewed(id) {
    return xfetch(`/api/admin/provider-requests/${encodeURIComponent(id)}/reviewed`, { method: 'PATCH' });
  }
  async function apiMarkProviderRequestsReviewed(providerId) {
    return xfetch(`/api/admin/providers/${encodeURIComponent(providerId)}/requests/reviewed`, { method: 'PATCH' });
  }

  // ---------- PROJECTS: API (listado completo + asignaciones) ----------
  async function apiGetAllProjects(publishStatus) {
    const qs = publishStatus ? `?publishStatus=${encodeURIComponent(publishStatus)}` : '';
    return xfetch(`/api/projects${qs}`);
  }
  async function apiGetGlobalCommercialTemplate() {
    const data = await xfetch('/api/admin/commercial-template');
    return data.commercialTemplate || null;
  }
  async function apiGetAssignees(role) {
    const data = await xfetch(`/api/projects/assignees?role=${encodeURIComponent(role)}`);
    return data.users || [];
  }
  // modoFlexible=false => envía { assignments: { role:[ids], ... } } (recomendado)
// modoFlexible=true  => envía compatibilidad { promoters:[], commercials:[] } + extras por si el backend aún no está migrado
async function apiAssignProject(id, assignmentsOrLegacy, modoFlexible = false) {
  if (!modoFlexible) {
    // Recomendado: payload genérico
    return xfetch(`/api/projects/${id}/assign`, {
      method: 'PUT',
      body: JSON.stringify({ assignments: assignmentsOrLegacy })
    });
  } else {
    // Compat: si aún no migraste backend, mandamos también los campos antiguos
    const assignments = assignmentsOrLegacy || {};
    const body = {
      promoters: assignments.promoter || [],
      commercials: assignments.commercial || []
    };
    // Enviamos además el resto por si el backend ya los acepta (no rompe si los ignora)
    Object.keys(assignments).forEach(role => {
      if (role !== 'promoter' && role !== 'commercial') {
        body[role] = assignments[role];
      }
    });
    return xfetch(`/api/projects/${id}/assign`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  }
}

  async function apiDeleteProject(id) {
    return xfetch(`/api/projects/${id}`, { method: 'DELETE' });
  }

  async function apiGetAuditLogs() {
    const qs = new URLSearchParams({
      page: String(auditPage),
      limit: String(auditLimit)
    });

    if (auditActionFilter?.value) qs.set('action', auditActionFilter.value);
    if (auditStatusFilter?.value) qs.set('status', auditStatusFilter.value);
    if (auditSearch?.value?.trim()) qs.set('q', auditSearch.value.trim());

    return xfetch(`/api/admin/audit-logs?${qs.toString()}`);
  }

  // ---------- CACHES de candidatos (para pintar nombres) ----------
  let promotersMap = new Map();   // id -> {name,email}
  let commercialsMap = new Map(); // id -> {name,email}
  function nameOf(map, id) {
    const u = map.get(String(id));
    if (!u) return '';
    return u.name || u.email || String(id);
  }
  function normalize(s) { return (s || '').toString().toLowerCase(); }

  function bankTenantKey(value = '') {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  function bankOptionList() {
    const banks = Array.isArray(window.BANKS_PANAMA) ? window.BANKS_PANAMA : [];
    return ['bancodemo', ...banks];
  }

  function bankItemForTenant(value = '') {
    const key = bankTenantKey(value);
    const known = bankOptionList().find(bank => bankTenantKey(bank) === key);
    return {
      key,
      value: known || value,
      label: known || value
    };
  }

  function renderBankTenantOptions() {
    const assignableBanks = bankOptionList().filter(bank => bankTenantKey(bank) !== 'bancodemo');
    return [
      '<option value="">Seleccionar banco...</option>',
      ...assignableBanks.map(bank => `<option value="${escapeHtml(bank)}">${escapeHtml(bank)}</option>`)
    ].join('');
  }

  function renderBankTenantChips(selected = []) {
    const seen = new Set();
    return (selected || []).map(bankItemForTenant).filter(item => {
      if (!item.key || seen.has(item.key)) return false;
      seen.add(item.key);
      return true;
    }).map(item => `
      <span class="bank-chip" data-bank-key="${escapeHtml(item.key)}" data-bank-value="${escapeHtml(item.value)}">
        <span title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
        <button type="button" data-user-tenants-remove aria-label="Quitar ${escapeHtml(item.label)}">×</button>
      </span>
    `).join('');
  }

  function renderReferenceTenantChips(user = {}, editableValues = []) {
    const editableKeys = new Set((editableValues || []).map(bankTenantKey).filter(Boolean));
    const refs = [
      user.tenantKey,
      ...(Array.isArray(user.tenantKeys) ? user.tenantKeys.filter(value => bankTenantKey(value) === 'bancodemo') : [])
    ];
    const seen = new Set();
    return refs.map(bankItemForTenant).filter(item => {
      if (!item.key || editableKeys.has(item.key) || seen.has(item.key)) return false;
      seen.add(item.key);
      return true;
    }).map(item => `
      <span class="bank-chip" data-bank-key="${escapeHtml(item.key)}" data-primary-tenant="1">
        <span title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
      </span>
    `).join('');
  }

  function selectedBankValues(id) {
    const picker = document.querySelector(`[data-user-tenants-picker="${CSS.escape(id)}"]`);
    return Array.from(picker?.querySelectorAll('[data-bank-value]') || [])
      .map(el => el.getAttribute('data-bank-value'))
      .filter(Boolean);
  }

  function addBankValue(id, value) {
    const picker = document.querySelector(`[data-user-tenants-picker="${CSS.escape(id)}"]`);
    const chips = picker?.querySelector('[data-bank-chips]');
    if (!chips || !value) return;
    const item = bankItemForTenant(value);
    if (item.key === 'bancodemo') return;
    if (!item.key || chips.querySelector(`[data-bank-key="${CSS.escape(item.key)}"]`)) return;
    const chip = document.createElement('span');
    chip.className = 'bank-chip';
    chip.setAttribute('data-bank-key', item.key);
    chip.setAttribute('data-bank-value', item.value);
    chip.innerHTML = `
      <span title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
      <button type="button" data-user-tenants-remove aria-label="Quitar ${escapeHtml(item.label)}">×</button>
    `;
    chips.appendChild(chip);
  }

  async function autoSaveUserTenants(id) {
    const picker = document.querySelector(`[data-user-tenants-picker="${CSS.escape(id)}"]`);
    if (!picker) return;
    picker.classList.add('is-saving');
    try {
      await apiUpdateUserTenants(id, selectedBankValues(id));
      await loadUsers();
      await loadTenants();
    } catch (err) {
      alert(err.message || 'No se pudieron guardar los bancos');
      await loadUsers();
    } finally {
      picker.classList.remove('is-saving');
    }
  }

  function maxPageFor(total, pageSize) {
    return Math.max(1, Math.ceil(Number(total || 0) / pageSize));
  }

  function slicePage(list, page, pageSize) {
    const start = (page - 1) * pageSize;
    return list.slice(start, start + pageSize);
  }

  function pagerText(page, total, pageSize, label) {
    if (!total) return `0 ${label}`;
    const start = (page - 1) * pageSize + 1;
    const end = Math.min(total, page * pageSize);
    return `${start}-${end} de ${total} ${label}`;
  }

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderProjectTypeOptions(selected = '') {
  const sel = String(selected || '');
  return `<option value="">No definido</option>` + PROJECT_TYPES.map(type => {
    const s = sel === type ? ' selected' : '';
    return `<option value="${type}"${s}>${type}</option>`;
  }).join('');
}

function isPromoterLikeUser(u = {}) {
  return String(u.role || '').toLowerCase() === 'promoter' ||
    String(u.roleRequested || u.requestedRole || '').toLowerCase() === 'promoter';
}

function bankProfileCell(u = {}) {
  const isBank = String(u.role || '').toLowerCase() === 'bank' ||
    String(u.roleRequested || u.requestedRole || '').toLowerCase() === 'bank';
  if (!isBank) return '<span class="muted">-</span>';
  return u.bankName
    ? `<strong>${escapeHtml(u.bankName)}</strong>`
    : '<span class="muted">Sin banco</span>';
}

function promoterProfileCell(u = {}) {
  if (!isPromoterLikeUser(u)) return '<span class="muted">No definido</span>';
  const category = u.promoterCategory || 'Emergente';
  const companyName = u.promoterProfile?.companyName || '';
  const primaryCompany = u.promoterProfile?.companies?.find(company => company?.isPrimary) || u.promoterProfile?.companies?.[0] || {};
  const promoterType = u.promoterProfile?.promoterType || 'No definido';
  const lines = [
    companyName ? `<strong class="promoter-profile-company">${escapeHtml(companyName)}</strong>` : '',
    primaryCompany.ruc ? `<span class="promoter-profile-category">RUC: ${escapeHtml(primaryCompany.ruc)}</span>` : '<span class="promoter-profile-category">Datos pendientes de revisar</span>',
    promoterType && promoterType !== 'No definido' ? `<span class="promoter-profile-category">${escapeHtml(promoterType)}</span>` : '',
    category && category !== 'No definido' ? `<span class="promoter-profile-category">${escapeHtml(category)}</span>` : ''
  ].filter(Boolean).join('');
  return `
    <div class="promoter-profile-cell">
      ${lines ? `<div>${lines}</div>` : ''}
      <button class="btn small promoter-profile-action" data-user-promoter-profile="${u._id}">Revisar datos del promotor</button>
    </div>
  `;
}

function userRoleCell(u = {}) {
  const profile = isPromoterLikeUser(u) ? promoterProfileCell(u) : '';
  return `
    <div class="user-role-cell">
      <code>${escapeHtml(u.role || '-')}</code>
      ${profile}
    </div>
  `;
}

const ACTION_LABELS = {
  'auth.login_success': 'Login correcto',
  'auth.login_failed': 'Login fallido',
  'auth.login_blocked': 'Login bloqueado',
  'auth.register_requested': 'Registro solicitado',
  'user.approved': 'Usuario aprobado',
  'user.blocked': 'Usuario bloqueado',
  'user.unblocked': 'Usuario desbloqueado',
  'user.deleted': 'Usuario eliminado',
  'project.created': 'Proyecto creado',
  'project.updated': 'Proyecto actualizado',
  'project.approved': 'Proyecto aprobado',
  'project.rejected': 'Proyecto rechazado',
  'project.assigned': 'Equipo asignado',
  'project.deleted': 'Proyecto eliminado',
  'document.uploaded': 'Documento subido',
  'document.downloaded': 'Documento descargado',
  'document.deleted': 'Documento eliminado',
  'security.rate_limited': 'Límite activado'
};

const STATUS_LABELS = {
  success: 'Correcto',
  failure: 'Fallido',
  blocked: 'Bloqueado',
  info: 'Info'
};

function actionLabel(action) {
  return ACTION_LABELS[action] || action || '-';
}

function statusLabel(status) {
  return STATUS_LABELS[status] || status || '-';
}

function formatShortDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString();
}

function formatTimeAgo(value) {
  if (!value) return '-';
  const d = new Date(value);
  const diff = Date.now() - d.getTime();
  if (!Number.isFinite(diff)) return '-';
  const min = Math.max(0, Math.round(diff / 60000));
  if (min < 1) return 'Ahora';
  if (min < 60) return `${min} min`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

function targetText(log) {
  if (!log?.targetType) return '-';
  const id = log.targetId ? String(log.targetId).slice(-6) : '';
  return id ? `${log.targetType} · ${id}` : log.targetType;
}

function detailText(log) {
  const meta = log.metadata || {};
  const bits = [];
  if (log.message) bits.push(log.message);
  if (meta.originalname) bits.push(meta.originalname);
  if (meta.email) bits.push(meta.email);
  if (meta.name) bits.push(meta.name);
  if (meta.role) bits.push(`rol: ${meta.role}`);
  if (meta.size) bits.push(`${Math.round(Number(meta.size) / 1024)} KB`);
  return bits.filter(Boolean).join(' · ') || '-';
}

function projectMatchesQuery(p, q) {
  if (!q) return true;
  const qL = normalize(q);

  const name = normalize(p.name);
  const desc = normalize(p.description);

  // Nombres ya resueltos con los Map de candidatos
  const proms = (p.assignedPromoters || [])
    .map(id => normalize(nameOf(promotersMap, id)))
    .filter(Boolean)
    .join(' ');
  const comms = (p.assignedCommercials || [])
    .map(id => normalize(nameOf(commercialsMap, id)))
    .filter(Boolean)
    .join(' ');

  return (
    name.includes(qL) ||
    desc.includes(qL) ||
    proms.includes(qL) ||
    comms.includes(qL)
  );
}

  async function apiUpdateProject(id, payload) {
    return xfetch(`/api/projects/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }


function applyProjectsFilters(list) {
  const publishStatus = allProjectsFilter?.value || '';
  const q = allProjectsSearch?.value || '';

  let filtered = Array.isArray(list) ? list.slice() : [];
  if (publishStatus) {
    filtered = filtered.filter(p => normalize(p.publishStatus) === normalize(publishStatus));
  }
  if (q.trim()) {
    filtered = filtered.filter(p => projectMatchesQuery(p, q));
  }
  return filtered;
}
  async function refreshAssigneesCaches() {
    try {
      const [promoters, commercials] = await Promise.all([
        apiGetAssignees('promoter'),
        apiGetAssignees('commercial')
      ]);
      promotersMap = new Map(promoters.map(u => [String(u._id), u]));
      commercialsMap = new Map(commercials.map(u => [String(u._id), u]));
    } catch (e) {
      console.warn('No se pudieron cargar candidatos:', e.message);
      promotersMap = new Map();
      commercialsMap = new Map();
    }
  }

  // ---------- RENDER: Usuarios Pendientes ----------
  function renderPendingUsers(list) {
    if (!pendingUsersTbody) return;
    pendingUsersTbody.innerHTML = '';
    if (!list.length) {
      pendingUsersTbody.innerHTML = `<tr><td colspan="7" class="muted">No hay usuarios pendientes.</td></tr>`;
      return;
    }
    list.forEach((u) => {
      const tr = document.createElement('tr');
      const requestedAt = u.requestedAt || u.createdAt;
      const st = userStatus(u);
      const roleRequested = u.roleRequested || u.requestedRole || '';
      const defaultRole = roleSelectDefault?.value || '';
      const initialRole = roleRequested || defaultRole;

      tr.innerHTML = `
  <td>${escapeHtml(u.name || '-')}</td>
  <td>${escapeHtml(u.email || '-')}</td>
  <td>${requestedAt ? new Date(requestedAt).toLocaleString() : '-'}</td>
  <td><span class="badge ${st}">${st.toUpperCase()}</span></td>
  <td>${bankProfileCell(u)}</td>
  <td>${promoterProfileCell(u)}</td>
  <td>
    <div class="actions">
      <select class="input role-inline" data-id="${u._id}" title="Cambiar rol">
        ${renderRoleOptions(initialRole)}
      </select>
      <button class="btn small approve" data-id="${u._id}">Aprobar</button>
      <button class="btn small" data-action="block" data-id="${u._id}" data-status="${st}">Bloquear</button>
      <button class="btn danger small" data-action="delete" data-id="${u._id}">Eliminar</button>
    </div>
  </td>
`;


      pendingUsersTbody.appendChild(tr);
    });
  }

  // ---------- RENDER: Usuarios (listado general) ----------
  function renderUsers(list) {
    if (!usersTbody) return;
    usersTbody.innerHTML = '';
    usersLastTotal = Array.isArray(list) ? list.length : 0;
    usersPage = Math.min(usersPage, maxPageFor(usersLastTotal, usersPageSize));
    if (usersPage < 1) usersPage = 1;

    if (usersPagerInfo) usersPagerInfo.textContent = pagerText(usersPage, usersLastTotal, usersPageSize, 'usuarios');
    if (usersPrev) usersPrev.disabled = usersPage <= 1;
    if (usersNext) usersNext.disabled = usersPage >= maxPageFor(usersLastTotal, usersPageSize);

    if (!list.length) {
      usersTbody.innerHTML = `<tr><td class="muted" colspan="6">No hay usuarios.</td></tr>`;
      return;
    }
    let myId = null;
    try { myId = window.API?.getAuth?.().userId || null; } catch (_) {}

    slicePage(list, usersPage, usersPageSize).forEach((u) => {
      const st = userStatus(u);
      const banks = Array.isArray(u.tenantKeys)
        ? u.tenantKeys.filter(value => bankTenantKey(value) !== 'bancodemo')
        : [];
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <div class="user-main-cell">
            <strong>${escapeHtml(u.name || '-')}</strong>
            <span>${escapeHtml(u.email || '-')}</span>
          </div>
        </td>
        <td>${userRoleCell(u)}</td>
        <td><span class="badge ${st}">${st.toUpperCase()}</span></td>
        <td>${u.createdAt ? new Date(u.createdAt).toLocaleString() : '-'}</td>
        <td>
          <div class="bank-picker" data-user-tenants-picker="${u._id}">
            <div class="bank-picker-row">
              <select class="input" data-user-tenants-input="${u._id}" title="Añadir banco">
                ${renderBankTenantOptions()}
              </select>
            </div>
            <div class="bank-chips" data-bank-chips>
              ${renderBankTenantChips(banks)}
              ${renderReferenceTenantChips(u, banks)}
            </div>
          </div>
        </td>
        <td>
          <div class="actions">
            ${st==='pending'
              ? `<button class="btn small approve" data-id="${u._id}">Aprobar</button>`
              : `<button class="btn small" data-action="block" data-id="${u._id}" data-status="${st}">${st==='blocked'?'Desbloquear':'Bloquear'}</button>`
            }
            <select class="input role-inline" data-id="${u._id}">
            ${renderRoleOptions(u.role)}
            </select>
            <button class="btn danger small" data-action="delete" data-id="${u._id}">Eliminar</button>
          </div>
        </td>
      `;
      if (myId && u._id === myId) {
        const delBtn = tr.querySelector('button[data-action="delete"]');
        if (delBtn) { delBtn.disabled = true; delBtn.title = 'No puedes eliminar tu propia cuenta'; }
      }
      usersTbody.appendChild(tr);
    });
  }

  function renderTenants(list = []) {
    if (!tenantsTbody) return;
    tenantsTbody.innerHTML = '';
    if (!list.length) {
      tenantsTbody.innerHTML = '<tr><td class="muted" colspan="6">No hay tenants registrados.</td></tr>';
      return;
    }
    tenantsTbody.innerHTML = list.map(t => {
      const tenantKey = String(t.tenantKey || '');
      const isDemo = tenantKey === 'bancodemo';
      return `
      <tr>
        <td>${escapeHtml(t.name || t.tenantKey || '-')}</td>
        <td><code>${escapeHtml(t.tenantKey || '-')}</code></td>
        <td>${Number(t.usersCount || 0)}</td>
        <td>${Number(t.projectsCount || 0)}</td>
        <td>${t.createdAt ? escapeHtml(new Date(t.createdAt).toLocaleString()) : '<span class="muted">-</span>'}</td>
        <td>
          <div class="actions">
            <button class="btn small" type="button" data-tenant-users="${escapeHtml(t.tenantKey)}">Usuarios</button>
            <button class="btn small" type="button" data-tenant-projects="${escapeHtml(t.tenantKey)}">Proyectos</button>
            <button class="btn small" type="button" data-tenant-isolation="${escapeHtml(t.tenantKey)}">Aislamiento</button>
            <button class="btn small" type="button" data-tenant-export="${escapeHtml(t.tenantKey)}">Exportar JSON</button>
            ${isDemo ? '' : `<button class="btn danger small" type="button" data-tenant-delete="${escapeHtml(t.tenantKey)}">Eliminar</button>`}
          </div>
        </td>
      </tr>
    `;
    }).join('');
  }

  function setTenantDetail(title, html) {
    if (tenantDetailTitle) tenantDetailTitle.textContent = title;
    if (tenantDetail) {
      tenantDetail.classList.remove('muted');
      tenantDetail.innerHTML = html;
    }
  }

  function renderTenantUsersDetail(tenantKey, users = []) {
    setTenantDetail(`Usuarios · ${tenantKey}`, users.length ? `
      <table class="table">
        <thead><tr><th>Nombre</th><th>Email</th><th>Rol</th><th>Estado</th></tr></thead>
        <tbody>
          ${users.map(u => `
            <tr>
              <td>${escapeHtml(u.name || '-')}</td>
              <td>${escapeHtml(u.email || '-')}</td>
              <td><code>${escapeHtml(u.role || '-')}</code></td>
              <td>${escapeHtml(u.status || '-')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    ` : '<p class="muted">No hay usuarios asociados.</p>');
  }

  function renderTenantProjectsDetail(tenantKey, projects = []) {
    setTenantDetail(`Proyectos · ${tenantKey}`, projects.length ? `
      <table class="table">
        <thead><tr><th>Proyecto</th><th>Publicación</th><th>Creado</th></tr></thead>
        <tbody>
          ${projects.map(p => `
            <tr>
              <td>${escapeHtml(p.name || '-')}</td>
              <td>${escapeHtml(p.publishStatus || '-')}</td>
              <td>${p.createdAt ? escapeHtml(new Date(p.createdAt).toLocaleString()) : '-'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    ` : '<p class="muted">No hay proyectos asociados.</p>');
  }

  function renderTenantIsolationDetail(payload = {}) {
    const cross = payload.crossTenantFindings || {};
    const legacy = payload.legacyTenantlessFindings || {};
    const row = (label, obj) => Object.entries(obj).map(([k, v]) => `
      <tr><td>${escapeHtml(label)}</td><td>${escapeHtml(k)}</td><td>${Number(v || 0)}</td></tr>
    `).join('');
    setTenantDetail(`Aislamiento · ${payload.tenantKey || ''}`, `
      <p><span class="badge ${payload.ok ? 'active' : 'blocked'}">${payload.ok ? 'OK' : 'REVISAR'}</span>
      <span class="muted"> Proyectos base: ${Number(payload.projectsCount || 0)}</span></p>
      <table class="table">
        <thead><tr><th>Tipo</th><th>Colección</th><th>Hallazgos</th></tr></thead>
        <tbody>
          ${row('Otro tenant', cross)}
          ${row('Sin tenantKey legacy', legacy)}
        </tbody>
      </table>
    `);
  }

  // ---------- RENDER: Proyectos Pendientes ----------
  function teamSuggestionHtml(s = {}) {
    const roles = ['promoter','commercial','legal','tecnico','gerencia','socios','financiero','contable'];
    const rows = roles
      .map(r => {
        const list = Array.isArray(s?.[r]) ? s[r].filter(Boolean) : [];
        if (!list.length) return '';
        return `<div><b>${escapeHtml(ROLE_LABEL(r))}:</b> ${escapeHtml(list.join(', '))}</div>`;
      })
      .filter(Boolean);

    if (s?.notes) rows.push(`<div><b>Notas:</b> ${escapeHtml(s.notes)}</div>`);
    return rows.length ? `<div class="muted" style="margin-top:6px; font-size:.82rem;">${rows.join('')}</div>` : '<span class="muted">—</span>';
  }

  function renderAssignTeamSuggestion(s = {}) {
    if (!assignTeamSuggestionEl) return;
    const roles = ['promoter','commercial','legal','tecnico','gerencia','socios','financiero','contable'];
    const rows = roles
      .map(r => {
        const list = Array.isArray(s?.[r]) ? s[r].filter(Boolean) : [];
        if (!list.length) return '';
        return `<div><b>${escapeHtml(ROLE_LABEL(r))}:</b> ${escapeHtml(list.join(', '))}</div>`;
      })
      .filter(Boolean);

    if (s?.notes) rows.push(`<div><b>Notas:</b> ${escapeHtml(s.notes)}</div>`);

    if (!rows.length) {
      assignTeamSuggestionEl.style.display = 'none';
      assignTeamSuggestionEl.innerHTML = '';
      return;
    }

    assignTeamSuggestionEl.innerHTML = `<div class="title">Equipo sugerido por el solicitante</div>${rows.join('')}`;
    assignTeamSuggestionEl.style.display = '';
  }

  const LEGACY_ASSIGNMENT_FIELDS = {
    bank: 'assignedBanks',
    promoter: 'assignedPromoters',
    commercial: 'assignedCommercials',
    legal: 'assignedLegal',
    tecnico: 'assignedTecnicos',
    gerencia: 'assignedGerencia',
    socios: 'assignedSocios',
    financiero: 'assignedFinanciero',
    contable: 'assignedContable'
  };

  function assignmentItemId(item) {
    return String(item?._id || item?.id || item || '');
  }

  function userDisplayName(user = {}) {
    const name = String(user.name || '').trim();
    const email = String(user.email || '').trim();
    if (name && email) return `${name} - ${email}`;
    return name || email || assignmentItemId(user);
  }

  function assignedIdsForRole(project = {}, role) {
    const fromAssignees = project.assignees && project.assignees[role];
    if (Array.isArray(fromAssignees)) return fromAssignees;
    const legacyField = LEGACY_ASSIGNMENT_FIELDS[role];
    const fromLegacy = legacyField ? project[legacyField] : null;
    return Array.isArray(fromLegacy) ? fromLegacy : [];
  }

  function candidateMapForRole(candidatesByRole = {}, role) {
    const map = new Map();
    (candidatesByRole[role] || []).forEach(user => {
      const id = assignmentItemId(user);
      if (id) map.set(id, user);
    });
    return map;
  }

  function renderAssignCurrentTeam(project = {}, candidatesByRole = {}) {
    if (!assignCurrentTeamEl) return;

    const rows = ASSIGNABLE_ROLES.map(role => {
      const selected = assignedIdsForRole(project, role).filter(Boolean);
      if (!selected.length) return '';

      const candidatesMap = candidateMapForRole(candidatesByRole, role);
      const chips = selected.map(item => {
        const id = assignmentItemId(item);
        const candidate = candidatesMap.get(id);
        const label = candidate ? userDisplayName(candidate) : userDisplayName(item);
        return `<span class="assigned-user-chip" title="${escapeHtml(label)}">${escapeHtml(label)}</span>`;
      }).join('');

      return `
        <div class="assigned-role">
          <b>${escapeHtml(ASSIGNMENT_ROLE_LABEL(role))}</b>
          <div class="assigned-user-list">${chips}</div>
        </div>
      `;
    }).filter(Boolean);

    assignCurrentTeamEl.innerHTML = `
      <div class="title">Usuarios asignados al proyecto</div>
      ${rows.length ? `<div class="assigned-team-grid">${rows.join('')}</div>` : '<div class="muted">Sin usuarios asignados.</div>'}
    `;
    assignCurrentTeamEl.style.display = '';
  }

  function projectWithCurrentAssignmentSelection(project = {}, container) {
    const draft = { ...project, assignees: {} };
    ASSIGNABLE_ROLES.forEach(role => {
      const select = container?.querySelector(`select[data-role="${role}"]`);
      draft.assignees[role] = select ? Array.from(select.selectedOptions).map(option => option.value) : [];
    });
    return draft;
  }

  function renderPendingProjects(list) {
    if (!pendingProjectsTbody) return;
    pendingProjectsTbody.innerHTML = '';
    if (!list.length) {
      pendingProjectsTbody.innerHTML = `<tr><td colspan="4" class="muted">No hay proyectos pendientes.</td></tr>`;
      return;
    }
    list.forEach((p) => {
      const tr = document.createElement('tr');
      const st = (p.publishStatus || 'pending').toLowerCase();
      tr.innerHTML = `
        <td>${escapeHtml(p.name || '-')}</td>
        <td>
          <div class="project-description-snippet">${escapeHtml(shortProjectDescription(p.description))}</div>
          <div class="muted" style="font-size:.82rem;">Tipo: ${escapeHtml(p.projectType || p.tipoProyecto || 'No definido')}</div>
          ${teamSuggestionHtml(p.teamSuggestion)}
        </td>
        <td><span class="badge ${st}">${st.toUpperCase()}</span></td>
        <td>
          <div class="actions">
            <button class="btn small" data-project-approve="${p._id}">Aprobar</button>
            <button class="btn danger small" data-project-reject="${p._id}">Rechazar</button>
          </div>
        </td>
      `;
      pendingProjectsTbody.appendChild(tr);
    });
  }

  // ---------- RENDER: Proyectos (lista completa) ----------
  function renderAllProjects(list) {
  if (!allProjectsTbody) return;
  allProjectsTbody.innerHTML = '';
  allProjectsLastTotal = Array.isArray(list) ? list.length : 0;
  allProjectsPage = Math.min(allProjectsPage, maxPageFor(allProjectsLastTotal, allProjectsPageSize));
  if (allProjectsPage < 1) allProjectsPage = 1;

  if (allProjectsPagerInfo) allProjectsPagerInfo.textContent = pagerText(allProjectsPage, allProjectsLastTotal, allProjectsPageSize, 'proyectos');
  if (allProjectsPrev) allProjectsPrev.disabled = allProjectsPage <= 1;
  if (allProjectsNext) allProjectsNext.disabled = allProjectsPage >= maxPageFor(allProjectsLastTotal, allProjectsPageSize);

  if (!list.length) {
    allProjectsTbody.innerHTML = `<tr><td colspan="6" class="muted">No hay proyectos.</td></tr>`;
    return;
  }
  slicePage(list, allProjectsPage, allProjectsPageSize).forEach((p) => {
    const st = (p.publishStatus || 'pending').toLowerCase();
    const proms = (p.assignedPromoters || []).map(id => nameOf(promotersMap, id)).filter(Boolean);
    const comms = (p.assignedCommercials || []).map(id => nameOf(commercialsMap, id)).filter(Boolean);

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(p.name || '-')}</td>
      <td>
        <div class="project-description-snippet">${escapeHtml(shortProjectDescription(p.description))}</div>
        <div class="muted" style="font-size:.82rem;">Tipo: ${escapeHtml(p.projectType || p.tipoProyecto || 'No definido')}</div>
      </td>
      <td><span class="badge ${st}">${st.toUpperCase()}</span></td>
      <td>${proms.length ? escapeHtml(proms.join(', ')) : '<span class="muted">—</span>'}</td>
      <td>${comms.length ? escapeHtml(comms.join(', ')) : '<span class="muted">—</span>'}</td>
      <td>
        <div class="actions">
          <a class="btn small" href="/project?id=${p._id}&ref=admin">Abrir</a>
          <button class="btn small" data-project-assign="${escapeHtml(p._id)}" data-project-name="${escapeHtml(p.name||'')}">Asignar equipo</button>
          <button class="btn small" data-project-edit="${p._id}">Editar</button>
          ${st === 'pending' ? `
            <button class="btn small" data-project-approve="${p._id}">Aprobar</button>
            <button class="btn danger small" data-project-reject="${p._id}">Rechazar</button>
          ` : ''}
          <button class="btn danger small" data-project-delete="${p._id}">Eliminar</button>
        </div>
      </td>
    `;
    allProjectsTbody.appendChild(tr);
  });

  if (commercialTemplateProject) {
    const selected = commercialTemplateProject.value;
    const templateProjects = allProjectsCache.length ? allProjectsCache : list;
    commercialTemplateProject.innerHTML = '<option value="__all__">Todos los proyectos (plantilla general)</option>' + templateProjects.map(project => {
      const templateName = project.commercialTemplate?.originalname;
      return `<option value="${escapeHtml(project._id)}">${escapeHtml(project.name || 'Proyecto sin nombre')}${templateName ? ` · ${escapeHtml(templateName)}` : ''}</option>`;
    }).join('');
    if (selected === '__all__' || templateProjects.some(project => String(project._id) === selected)) commercialTemplateProject.value = selected;
    if (commercialTemplateProject.value === '__all__' && commercialTemplateStatus) {
      commercialTemplateStatus.textContent = globalCommercialTemplate?.originalname
        ? `Plantilla general actual: ${globalCommercialTemplate.originalname}`
        : 'Todavía no hay una plantilla general publicada.';
    }
  }
}

function shortProjectDescription(value, maxLength = 150) {
  const text = String(value || '').trim();
  if (!text) return '-';
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}...` : text;
}

  function providerInitials(name) {
    return String(name || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0])
      .join('')
      .toUpperCase() || 'B73';
  }

  function providerFallbackLogo(name) {
    const initials = providerInitials(name);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84" viewBox="0 0 84 84"><rect width="84" height="84" rx="18" fill="#2563eb"/><text x="42" y="50" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="800" fill="#fff">${initials}</text></svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  }

  function updateProviderServiceOptions(selected = '') {
    if (!providerServiceType || !providerStage) return;
    const stage = providerStage.value || Object.keys(providerStageServices)[0] || '';
    const services = providerStageServices[stage] || [];
    providerServiceType.innerHTML = services.map(service => {
      const s = selected === service ? ' selected' : '';
      return `<option value="${escapeHtml(service)}"${s}>${escapeHtml(service)}</option>`;
    }).join('');
  }

  function renderProviderStageOptions(selectedStage = '', selectedService = '') {
    if (!providerStage) return;
    const stages = Object.keys(providerStageServices);
    providerStage.innerHTML = stages.map(stage => {
      const s = selectedStage === stage ? ' selected' : '';
      return `<option value="${escapeHtml(stage)}"${s}>${escapeHtml(stage)}</option>`;
    }).join('');
    if (selectedStage) providerStage.value = selectedStage;
    updateProviderServiceOptions(selectedService);
  }

  function providerFormPayload() {
    return {
      _id: providerId?.value || '',
      commercialName: providerCommercialName?.value.trim() || '',
      logoUrl: providerLogoUrl?.value || '',
      description: providerDescription?.value.trim() || '',
      country: providerCountry?.value.trim() || '',
      city: providerCity?.value.trim() || '',
      stage: providerStage?.value || '',
      serviceType: providerServiceType?.value || '',
      specialty: providerSpecialty?.value.trim() || '',
      exclusiveCondition: providerExclusiveCondition?.value.trim() || '',
      phone: providerPhone?.value.trim() || '',
      email: providerEmail?.value.trim() || '',
      website: providerWebsite?.value.trim() || '',
      isActive: providerIsActive?.value !== 'false'
    };
  }

  function resetProviderForm() {
    providerForm?.reset();
    if (providerId) providerId.value = '';
    if (providerLogoUrl) providerLogoUrl.value = '';
    renderProviderStageOptions();
    if (providerIsActive) providerIsActive.value = 'true';
    const submit = document.getElementById('providerSubmit');
    if (submit) submit.textContent = 'Guardar proveedor';
  }

  function fillProviderForm(provider) {
    if (!provider) return;
    if (providerId) providerId.value = provider._id || '';
    if (providerCommercialName) providerCommercialName.value = provider.commercialName || '';
    if (providerDescription) providerDescription.value = provider.description || '';
    if (providerCountry) providerCountry.value = provider.country || '';
    if (providerCity) providerCity.value = provider.city || '';
    if (providerSpecialty) providerSpecialty.value = provider.specialty || '';
    if (providerExclusiveCondition) providerExclusiveCondition.value = provider.exclusiveCondition || '';
    if (providerPhone) providerPhone.value = provider.phone || '';
    if (providerEmail) providerEmail.value = provider.email || '';
    if (providerWebsite) providerWebsite.value = provider.website || '';
    if (providerLogoUrl) providerLogoUrl.value = provider.logoUrl || '';
    if (providerIsActive) providerIsActive.value = provider.isActive === false ? 'false' : 'true';
    renderProviderStageOptions(provider.stage || '', provider.serviceType || '');
    const submit = document.getElementById('providerSubmit');
    if (submit) submit.textContent = 'Actualizar proveedor';
    providerCommercialName?.focus();
  }

  function filteredProviders() {
    const q = String(providersSearch?.value || '').toLowerCase().trim();
    const status = providersStatusFilter?.value || '';
    return providersCache
      .filter(provider => {
        if (status === 'active' && provider.isActive === false) return false;
        if (status === 'inactive' && provider.isActive !== false) return false;
        return true;
      })
      .filter(provider => {
        if (!q) return true;
        return [
          provider.commercialName,
          provider.description,
          provider.country,
          provider.city,
          provider.stage,
          provider.serviceType,
          provider.specialty,
          provider.exclusiveCondition,
          provider.email
        ].some(value => String(value || '').toLowerCase().includes(q));
      });
  }

  function providerPendingRequests(providerId) {
    return providerRequestsCache.filter(request => String(request.provider?._id || request.provider) === String(providerId));
  }

  function updateProviderRequestsBadge() {
    const count = providerRequestsCache.length;
    if (!providerRequestsBadge) return;
    providerRequestsBadge.textContent = String(count);
    providerRequestsBadge.classList.toggle('is-visible', count > 0);
  }

  function formatProviderRequestDate(value) {
    if (!value) return '-';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString();
  }

  function renderProviderRequestsBox(providerId) {
    const requests = providerPendingRequests(providerId);
    if (!requests.length) return '<div class="provider-requests-box muted">Sin solicitudes pendientes.</div>';
    return `
      <div class="provider-requests-box">
        ${requests.map(request => {
          const user = request.requestedBy || {};
          const project = request.project || {};
          return `
            <div class="provider-request-item">
              <strong>${escapeHtml(user.name || user.email || 'Usuario')}</strong>
              <span class="muted">${escapeHtml(user.email || '')}${user.role ? ` · ${escapeHtml(user.role)}` : ''}</span>
              <span>Proyecto: <b>${escapeHtml(project.name || request.project || '-')}</b></span>
              <span>Servicio: ${escapeHtml(request.serviceType || '-')} · Fecha: ${escapeHtml(formatProviderRequestDate(request.requestedAt || request.createdAt))}</span>
              ${request.comments ? `<span>Comentarios: ${escapeHtml(request.comments)}</span>` : '<span class="muted">Sin comentarios.</span>'}
              <div class="actions">
                <button class="btn ghost small" type="button" data-provider-request-reviewed="${escapeHtml(request._id)}">Marcar revisada</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderProvidersAdmin() {
    if (!providersTbody) return;
    const rows = filteredProviders();
    if (!rows.length) {
      providersTbody.innerHTML = '<tr><td colspan="8" class="muted">No hay proveedores registrados.</td></tr>';
      return;
    }

    providersTbody.innerHTML = rows.map(provider => {
      const active = provider.isActive !== false;
      const pendingCount = providerPendingRequests(provider._id).length || Number(provider.pendingRequestsCount || 0);
      return `
        <tr>
          <td><img class="provider-logo-preview" src="${escapeHtml(provider.logoUrl || providerFallbackLogo(provider.commercialName))}" alt="Logo de ${escapeHtml(provider.commercialName)}"></td>
          <td>
            <strong>${escapeHtml(provider.commercialName || '-')}</strong>
            <div class="muted" style="font-size:.82rem;">${escapeHtml(provider.email || provider.website || provider.phone || '')}</div>
          </td>
          <td>${escapeHtml(provider.stage || '-')}</td>
          <td>${escapeHtml(provider.serviceType || '-')}</td>
          <td>${escapeHtml([provider.city, provider.country].filter(Boolean).join(', ') || '-')}</td>
          <td>
            <div>${escapeHtml(provider.exclusiveCondition || '-')}</div>
            <div class="muted" style="font-size:.82rem;">${pendingCount} solicitudes pendientes</div>
          </td>
          <td><span class="provider-status ${active ? 'active' : 'inactive'}">${active ? 'Activo' : 'Inactivo'}</span></td>
          <td>
            <div class="actions">
              <button class="btn small" type="button" data-provider-edit="${escapeHtml(provider._id)}">Editar</button>
              <button class="btn ghost small" type="button" data-provider-requests="${escapeHtml(provider._id)}">Ver solicitudes</button>
              ${pendingCount ? `<button class="btn ghost small" type="button" data-provider-reviewed-all="${escapeHtml(provider._id)}">Marcar atendidas</button>` : ''}
              <button class="btn ghost small" type="button" data-provider-active="${escapeHtml(provider._id)}" data-active="${active ? 'false' : 'true'}">${active ? 'Desactivar' : 'Activar'}</button>
              <button class="btn danger small" type="button" data-provider-delete="${escapeHtml(provider._id)}">Eliminar</button>
            </div>
          </td>
        </tr>
        ${openProviderRequestsFor === String(provider._id) ? `<tr><td colspan="8">${renderProviderRequestsBox(provider._id)}</td></tr>` : ''}
      `;
    }).join('');
  }

  function renderProvidersModuleToggle() {
    if (!providersModuleToggle) return;
    providersModuleToggle.checked = providersModuleEnabled;
  }

  function renderAuditLogs(payload = {}) {
    if (!auditTbody) return;

    const logs = Array.isArray(payload.logs) ? payload.logs : [];
    auditLastTotal = Number(payload.total || logs.length || 0);

    if (!logs.length) {
      auditTbody.innerHTML = `<tr><td colspan="7" class="muted">No hay actividad con estos filtros.</td></tr>`;
    } else {
      auditTbody.innerHTML = logs.map(log => {
        const status = String(log.status || 'success').toLowerCase();
        const actor = log.actorEmail || log.actorRole || '-';
        return `
          <tr>
            <td>${formatShortDate(log.createdAt)}</td>
            <td><span class="audit-action">${escapeHtml(actionLabel(log.action))}</span></td>
            <td>${escapeHtml(actor)}</td>
            <td><span class="badge audit-status ${escapeHtml(status)}">${escapeHtml(statusLabel(status))}</span></td>
            <td>${escapeHtml(targetText(log))}</td>
            <td>${escapeHtml(log.ip || '-')}</td>
            <td><div class="audit-detail" title="${escapeHtml(detailText(log))}">${escapeHtml(detailText(log))}</div></td>
          </tr>
        `;
      }).join('');
    }

    const failureCount = logs.filter(l => l.action === 'auth.login_failed' || l.status === 'failure').length;
    const docCount = logs.filter(l => String(l.action || '').startsWith('document.')).length;
    const latest = logs[0]?.createdAt ? formatTimeAgo(logs[0].createdAt) : '-';
    const maxPage = Math.max(1, Math.ceil(auditLastTotal / auditLimit));

    if (auditTotal) auditTotal.textContent = String(auditLastTotal);
    if (auditFailures) auditFailures.textContent = String(failureCount);
    if (auditDocs) auditDocs.textContent = String(docCount);
    if (auditLatest) auditLatest.textContent = latest;
    if (auditPagerInfo) auditPagerInfo.textContent = `Página ${auditPage} de ${maxPage} · ${auditLastTotal} eventos`;
    if (auditPrev) auditPrev.disabled = auditPage <= 1;
    if (auditNext) auditNext.disabled = auditPage >= maxPage;
  }

  // ---------- CARGAS ----------
  async function loadPendingUsers() {
    if (!pendingUsersTbody) return;
    try {
      const all = await apiGetUsers({ status: 'pending' });
      const list = all.filter(isPending);
      usersCache = usersCache.concat(list).filter((u, idx, arr) =>
        arr.findIndex(x => String(x._id) === String(u._id)) === idx
      );
      renderPendingUsers(list);
    } catch (e) {
      pendingUsersTbody.innerHTML = `<tr><td colspan="6" class="muted">Error al cargar: ${escapeHtml(e.message)}</td></tr>`;
    }
  }
  async function loadUsers() {
    if (!usersTbody) return;
    try {
      const status = usersStatusFilter?.value || '';
      let list = await apiGetUsers({ status });
      if (status) list = list.filter(u => userStatus(u) === status);
      usersCache = list;
      const q = (usersSearch?.value || '').trim().toLowerCase();
      if (q) {
        list = list.filter(u =>
          (u.name || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q)
        );
      }
      renderUsers(list);
    } catch (e) {
      if (msgEl) {
        msgEl.textContent = e.message || 'Error al cargar usuarios';
        msgEl.style.color = 'salmon';
      } else {
        console.error(e);
      }
    }
  }
  async function loadPendingProjects() {
    if (!pendingProjectsTbody) return;
    try {
      const list = await apiGetProjectsPending();
      renderPendingProjects(list);
    } catch (e) {
      pendingProjectsTbody.innerHTML = `<tr><td colspan="4" class="muted">Error al cargar: ${escapeHtml(e.message)}</td></tr>`;
    }
  }

 async function loadAllProjects() {
  if (!allProjectsTbody) return;
  try {
    await refreshAssigneesCaches(); // precarga nombres de equipo
    const [list, generalTemplate] = await Promise.all([
      apiGetAllProjects(''),
      roleL === 'admin' ? apiGetGlobalCommercialTemplate() : Promise.resolve(null)
    ]);
    globalCommercialTemplate = generalTemplate;
    allProjectsCache = Array.isArray(list) ? list : []; // guardamos la última carga
    renderAllProjects(applyProjectsFilters(allProjectsCache)); // render con filtros (incluye búsqueda)
  } catch (e) {
    allProjectsTbody.innerHTML = `<tr><td colspan="6" class="muted">Error al cargar: ${escapeHtml(e.message)}</td></tr>`;
  }
 }

 async function loadProviders() {
  if (!providersTbody) return;
  providersTbody.innerHTML = '<tr><td colspan="8" class="muted">Cargando proveedores...</td></tr>';
  try {
    if (!Object.keys(providerStageServices).length) {
      const options = await apiGetProviderOptions();
      providerStageServices = options.stageServices || {};
      renderProviderStageOptions();
    }
    const moduleSettings = await apiGetProvidersModuleSettings();
    providersModuleEnabled = moduleSettings.enabled !== false;
    renderProvidersModuleToggle();
    const [providers, requests] = await Promise.all([
      apiGetProviders(),
      apiGetProviderRequests()
    ]);
    providersCache = providers;
    providerRequestsCache = requests;
    updateProviderRequestsBadge();
    renderProvidersAdmin();
  } catch (e) {
    providersTbody.innerHTML = `<tr><td colspan="8" class="muted">Error al cargar proveedores: ${escapeHtml(e.message)}</td></tr>`;
  }
 }

 function renderFundingModuleToggle() {
  if (fundingModuleToggle) fundingModuleToggle.checked = fundingModuleEnabled;
  if (fundingModuleStatus) {
    fundingModuleStatus.textContent = fundingModuleEnabled ? 'Activada' : 'Desactivada';
    fundingModuleStatus.style.color = fundingModuleEnabled ? '#86efac' : '';
  }
 }

 function applyFundingModuleVisibility() {
  renderFundingModuleToggle();
 }

 async function syncFundingModuleSettings() {
  try {
    const settings = await apiGetFundingModuleSettings();
    fundingModuleEnabled = settings?.enabled === true;
  } catch (_error) {
    fundingModuleEnabled = false;
  }
  applyFundingModuleVisibility();
 }

 async function loadAuditLogs() {
  if (!auditTbody) return;
  auditTbody.innerHTML = `<tr><td colspan="7" class="muted">Cargando actividad...</td></tr>`;
  try {
    const payload = await apiGetAuditLogs();
    renderAuditLogs(payload);
  } catch (e) {
    auditTbody.innerHTML = `<tr><td colspan="7" class="muted">Error al cargar actividad: ${escapeHtml(e.message)}</td></tr>`;
  }
 }

 async function loadTenants() {
  if (!tenantsTbody) return;
  tenantsTbody.innerHTML = '<tr><td class="muted" colspan="6">Cargando tenants...</td></tr>';
  try {
    tenantsCache = await apiGetTenants();
    renderTenants(tenantsCache);
    if (tenantMsg) tenantMsg.textContent = '';
  } catch (e) {
    tenantsTbody.innerHTML = `<tr><td class="muted" colspan="6">Error al cargar tenants: ${escapeHtml(e.message)}</td></tr>`;
    if (tenantMsg) {
      tenantMsg.textContent = e.message || 'Error al cargar tenants';
      tenantMsg.style.color = 'salmon';
    }
  }
 }

 async function downloadTenantExport(tenantKey) {
  const resp = await fetch(`/api/admin/tenants/${encodeURIComponent(tenantKey)}/export`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Tenant': tenant
    }
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Error ${resp.status}`);
  }
  const blob = await resp.blob();
  const disposition = resp.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || `bank73-export-${tenantKey}.json`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
 }

 function createRoleSelect(role, candidates = [], preselectedIds = []) {
  const wrap = document.createElement('div');

  const label = document.createElement('label');
  label.className = 'small muted';
  label.textContent = ASSIGNMENT_ROLE_LABEL(role);

  // ✅ NUEVO: buscador por rol
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'input small';
  search.placeholder = `Buscar ${ASSIGNMENT_ROLE_LABEL(role)}...`;
  search.style.width = '100%';
  search.style.margin = '6px 0 8px 0';

  const sel = document.createElement('select');
  sel.className = 'input';
  sel.multiple = true;
  sel.size = 8;
  sel.style.width = '100%';
  sel.dataset.role = role;

  const setPre = new Set((preselectedIds || []).map(String));

  candidates.forEach(u => {
    const opt = document.createElement('option');
    opt.value = u._id;
    opt.textContent = `${u.name || '(sin nombre)'} — ${u.email}`;
    opt.selected = setPre.has(String(u._id));
    sel.appendChild(opt);
  });

  // ✅ NUEVO: filtro de options
  const norm = (s) => (s || '').toString().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

  const applyFilter = () => {
    const q = norm(search.value);
    Array.from(sel.options).forEach(o => {
      if (!q) { o.hidden = false; return; }
      o.hidden = !norm(o.textContent).includes(q);
    });
  };

  // pequeño debounce para no recalcular cada tecla súper rápido
  let t = null;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(applyFilter, 100);
  });

  wrap.appendChild(label);
  wrap.appendChild(search); // 👈 encima del select
  wrap.appendChild(sel);

  return wrap;
}

  function dashboardRepeatRow(kind, item = {}) {
    if (kind === 'board') return `<div class="create-repeat-row" data-ep-board-row style="display:grid;grid-template-columns:repeat(3,1fr) auto;gap:8px;margin-bottom:8px;">
      <label class="small muted">Nombre<input class="input" data-ep-board="name" value="${escapeHtml(item.name || '')}"></label>
      <label class="small muted">Cedula<input class="input" data-ep-board="cedula" value="${escapeHtml(item.cedula || '')}"></label>
      <label class="small muted">Puesto<input class="input" data-ep-board="position" value="${escapeHtml(item.position || '')}"></label>
      <button class="btn small" type="button" data-remove-ep-row>Quitar</button>
    </div>`;
    return `<div class="create-repeat-row" data-ep-shareholder-row style="display:grid;grid-template-columns:repeat(3,1fr) auto;gap:8px;margin-bottom:8px;">
      <label class="small muted">Nombre<input class="input" data-ep-shareholder="name" value="${escapeHtml(item.name || '')}"></label>
      <label class="small muted">Cedula<input class="input" data-ep-shareholder="cedula" value="${escapeHtml(item.cedula || '')}"></label>
      <label class="small muted">Porcentaje<input class="input" data-ep-shareholder="percentage" type="number" step="any" value="${item.percentage ?? ''}"></label>
      <button class="btn small" type="button" data-remove-ep-row>Quitar</button>
    </div>`;
  }

  function isValidBankNumberText(value) {
    const text = String(value || '').trim();
    if (!text) return true;
    if (!/^\d{1,3}(,\d{3})*(\.\d+)?$/.test(text) && !/^\d+(\.\d+)?$/.test(text)) return false;
    const integer = text.split('.')[0];
    return integer.length < 4 || /^\d{1,3}(,\d{3})+$/.test(integer);
  }

  function parseBankNumber(value) {
    const text = String(value || '').trim();
    if (!text) return 0;
    if (!isValidBankNumberText(text)) return NaN;
    const n = Number(text.replace(/,/g, ''));
    return Number.isFinite(n) ? n : NaN;
  }

  function parseBankNumberLive(value) {
    const text = String(value || '').trim();
    if (!text) return 0;
    if (!/^[\d,]*\.?\d*$/.test(text)) return NaN;
    const n = Number(text.replace(/,/g, ''));
    return Number.isFinite(n) ? n : NaN;
  }

  function formatBankNumber(value, decimals = 2) {
    const n = typeof value === 'number' ? value : parseBankNumber(value);
    if (!Number.isFinite(n)) return '';
    const hasDecimals = Math.abs(n % 1) > 0;
    return n.toLocaleString('en-US', {
      minimumFractionDigits: hasDecimals ? decimals : 0,
      maximumFractionDigits: decimals
    });
  }

  function formatPercentNumber(value) {
    return formatBankNumber(value, 4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  }

  function bindBankNumberFormatting(root = document) {
    root.querySelectorAll('[data-bank-number]').forEach(input => {
      if (input.__bankFormatBound) return;
      input.__bankFormatBound = true;
      input.addEventListener('blur', () => {
        if (!String(input.value || '').trim()) return;
        const n = parseBankNumber(input.value);
        if (Number.isFinite(n)) input.value = formatBankNumber(n);
      });
    });
  }

  function validateBankNumberInputs(root = document) {
    const bad = Array.from(root.querySelectorAll('[data-bank-number]')).find(input => !isValidBankNumberText(input.value));
    if (bad) {
      bad.focus();
      alert('Formato numerico invalido. Usa comas para miles y punto para decimales, por ejemplo 1,250,000.75.');
      return false;
    }
    return true;
  }

  function dashboardModelRow(item = {}) {
    const statuses = item.initialStatuses || {};
    return `<div data-ep-model-row style="border:1px solid #2a323d;border-radius:10px;padding:10px;margin-bottom:10px;">
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">
        <label class="small muted">Modelo<input class="input" data-ep-model="name" value="${escapeHtml(item.name || '')}"></label>
        <label class="small muted">Recamaras<input class="input" data-ep-model="bedrooms" type="number" step="1" value="${item.bedrooms ?? ''}"></label>
        <label class="small muted">Banos<input class="input" data-ep-model="bathrooms" type="number" step="any" value="${item.bathrooms ?? ''}"></label>
        <label class="small muted">Unidades<input class="input" data-ep-model="unitsCount" type="number" step="1" value="${item.unitsCount ?? ''}"></label>
        <label class="small muted">Area abierta<input class="input" data-ep-model="openAreaM2" data-bank-number type="text" inputmode="decimal" value="${item.openAreaM2 ? formatBankNumber(item.openAreaM2) : ''}"></label>
        <label class="small muted">Area cerrada<input class="input" data-ep-model="closedAreaM2" data-bank-number type="text" inputmode="decimal" value="${item.closedAreaM2 ? formatBankNumber(item.closedAreaM2) : ''}"></label>
        <label class="small muted">Precio<input class="input" data-ep-model="price" data-bank-number type="text" inputmode="decimal" value="${item.price ? formatBankNumber(item.price) : ''}"></label>
        <label class="small muted">Coste por unidad<input class="input" data-ep-model="cost" data-bank-number type="text" inputmode="decimal" value="${item.cost ? formatBankNumber(item.cost) : ''}"></label>
        <label class="small muted">Observaciones<input class="input" data-ep-model="observations" value="${escapeHtml(item.observations || '')}"></label>
      </div>
      <div style="border:1px solid #1d4ed8;background:#0b1730;border-radius:10px;padding:10px;margin-top:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;flex-wrap:wrap;">
          <strong class="small">Estados iniciales de unidades</strong>
          <span class="small muted" data-ep-model-summary>Define cantidad de unidades por estado</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">
          ${[
            ['disponible','Disponible'],['inventario','Inventario'],['reservado','Reservado'],['con_cpp','Con CPP o venta al contado'],
            ['tramite_legal_activado','Trámite legal activado'],['escriturado_traspasado','Escriturado / Traspasado'],['vivienda_entregada','Vivienda entregada']
          ].map(([key,label]) => `<label class="small muted">${label}<input class="input" data-ep-model-status="${key}" type="number" step="1" value="${statuses[key] ?? ''}"></label>`).join('')}
          <button class="btn small" type="button" data-remove-ep-model>Quitar</button>
        </div>
      </div>
      <div class="small muted" data-ep-model-warning></div>
    </div>`;
  }

  function dashboardPhaseRow(index, item = {}) {
    const lines = (kind, rows = []) => (rows.length ? rows : [{ name: '', amount: '' }]).map(row => `
      <div data-ep-phase-line="${kind}" style="display:grid;grid-template-columns:1fr 130px;gap:8px;margin-bottom:6px;">
        <input class="input" data-ep-phase-line-name value="${escapeHtml(row.name || '')}" placeholder="Concepto">
        <input class="input" data-ep-phase-line-amount data-bank-number type="text" inputmode="decimal" value="${row.amount ? formatBankNumber(row.amount) : ''}" placeholder="Monto">
      </div>`).join('');
    return `<details open data-ep-phase-row="${index}" style="border:1px solid #2a323d;border-radius:10px;padding:10px;margin-bottom:10px;">
      <summary>Fase ${index + 1}</summary>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
        <label class="small muted">Nombre<input class="input" data-ep-phase="name" value="${escapeHtml(item.name || `Fase ${index + 1}`)}"></label>
        <label class="small muted" style="grid-column:1/-1">Usos estimados<div data-ep-phase-box="planUses">${lines('planUses', item.planUses || [])}</div><button class="btn small" type="button" data-add-ep-phase-line="planUses">+ Uso</button></label>
        <div class="small muted" style="grid-column:1/-1;border:1px solid #1d4ed8;background:#0b1730;border-radius:10px;padding:10px;" data-ep-phase-sources-summary>
          <strong>Fuentes estimadas automaticas</strong>
          <div style="margin-top:6px;">Total usos: <b data-phase-total-uses>0</b> · Banco: <b data-phase-bank-source>0</b> · Promotor: <b data-phase-promoter-source>0</b> · Total fuentes: <b data-phase-total-sources>0</b></div>
        </div>
      </div>
    </details>`;
  }

  const dashNum = (value) => {
    if (value === '' || value === null || value === undefined) return 0;
    const n = parseBankNumberLive(value);
    return Number.isFinite(n) ? n : 0;
  };

  function collectEditLegalData() {
    let assessment = {};
    try {
      assessment = JSON.parse(document.getElementById('editProjectModal')?.dataset.legalAssessment || '{}');
    } catch (_) {}
    return {
      promoterEntryMode: document.getElementById('ep-ld-promoterCompanySelect')?.value ? 'registered' : (document.getElementById('editProjectModal')?.dataset.promoterEntryMode || 'manual'),
      promoterCompanyId: document.getElementById('ep-ld-promoterCompanySelect')?.value || document.getElementById('editProjectModal')?.dataset.promoterCompanyId || '',
      promoterName: document.getElementById('ep-ld-promoterName')?.value?.trim() || '',
      promoterLegalName: document.getElementById('ep-ld-promoterLegalName')?.value?.trim() || '',
      promoterRuc: document.getElementById('ep-ld-promoterRuc')?.value?.trim() || '',
      interimBank: document.getElementById('ep-ld-interimBank')?.value?.trim() || '',
      guaranteeType: document.getElementById('ep-ld-guaranteeType')?.value || '',
      trustApplies: document.getElementById('ep-ld-guaranteeType')?.value === 'trust',
      trustName: document.getElementById('ep-ld-guaranteeType')?.value === 'trust' ? (document.getElementById('ep-ld-trustName')?.value?.trim() || '') : '',
      boardMembers: Array.from(document.querySelectorAll('[data-ep-board-row]')).map(row => ({
        name: row.querySelector('[data-ep-board="name"]')?.value.trim() || '',
        cedula: row.querySelector('[data-ep-board="cedula"]')?.value.trim() || '',
        position: row.querySelector('[data-ep-board="position"]')?.value.trim() || ''
      })),
      shareholders: Array.from(document.querySelectorAll('[data-ep-shareholder-row]')).map(row => ({
        name: row.querySelector('[data-ep-shareholder="name"]')?.value.trim() || '',
        cedula: row.querySelector('[data-ep-shareholder="cedula"]')?.value.trim() || '',
        percentage: dashNum(row.querySelector('[data-ep-shareholder="percentage"]')?.value)
      })),
      assessment
    };
  }

  let editProjectPromoter = null;

  function dashboardCompanyReference(company = {}) {
    return String(company.companyId || company._id || '').trim();
  }

  function dashboardCompanyKey(value) {
    return String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function syncEditProjectCompany() {
    const select = document.getElementById('ep-ld-promoterCompanySelect');
    const companies = editProjectPromoter?.promoterProfile?.companies || [];
    const company = companies.find(item => dashboardCompanyReference(item) === select?.value);
    const registered = !!company;
    const modal = document.getElementById('editProjectModal');
    if (modal) {
      modal.dataset.promoterEntryMode = registered ? 'registered' : 'manual';
      modal.dataset.promoterCompanyId = registered ? dashboardCompanyReference(company) : '';
    }
    if (!registered) {
      document.querySelectorAll('#ep-boardMembers input,#ep-shareholders input').forEach(input => { input.disabled = false; });
      document.getElementById('ep-add-board').hidden = false;
      document.getElementById('ep-add-shareholder').hidden = false;
      return;
    }
    document.getElementById('ep-ld-promoterLegalName').value = company.name || '';
    document.getElementById('ep-ld-promoterRuc').value = company.ruc || '';
    document.getElementById('ep-ld-legalRepresentativeName').textContent = company.legalRepresentative?.name || 'Pendiente';
    document.getElementById('ep-ld-legalRepresentativeCedula').textContent = company.legalRepresentative?.cedula || 'Pendiente';
    document.getElementById('ep-boardMembers').innerHTML = (company.boardMembers || []).map(item => dashboardRepeatRow('board', item)).join('');
    document.getElementById('ep-shareholders').innerHTML = (company.shareholders || []).map(item => dashboardRepeatRow('shareholder', item)).join('');
    document.querySelectorAll('#ep-boardMembers input,#ep-shareholders input').forEach(input => { input.disabled = true; });
    document.getElementById('ep-add-board').hidden = true;
    document.getElementById('ep-add-shareholder').hidden = true;
  }

  async function loadEditProjectCompanies(project, legal = {}) {
    const select = document.getElementById('ep-ld-promoterCompanySelect');
    if (!select) return;
    const response = await xfetch('/api/projects/assignees?role=promoter');
    const promoterId = String(project.assignedPromoters?.[0] || project.assignees?.promoter?.[0] || '');
    editProjectPromoter = (response.users || []).find(user => String(user._id) === promoterId) || null;
    const companies = editProjectPromoter?.promoterProfile?.companies || [];
    document.getElementById('ep-ld-promoterName').value = editProjectPromoter?.name || editProjectPromoter?.email || legal.promoterName || '';
    select.innerHTML = '<option value="">Sin sociedad vinculada</option>' + companies.map(company => `<option value="${escapeHtml(dashboardCompanyReference(company))}">${escapeHtml(company.name || 'Sociedad sin nombre')} Â· ${escapeHtml(company.ruc || 'sin RUC')}</option>`).join('');
    const wantedId = String(legal.promoterCompanyId || '');
    const wantedRuc = dashboardCompanyKey(legal.promoterRuc).replace(/[^a-z0-9]/g, '');
    const wantedName = dashboardCompanyKey(legal.promoterLegalName);
    const linked = companies.find(company => dashboardCompanyReference(company) === wantedId)
      || companies.find(company => wantedRuc && dashboardCompanyKey(company.ruc).replace(/[^a-z0-9]/g, '') === wantedRuc)
      || companies.find(company => wantedName && dashboardCompanyKey(company.name) === wantedName);
    select.value = linked ? dashboardCompanyReference(linked) : '';
    if (linked) syncEditProjectCompany();
    else {
      document.getElementById('ep-ld-legalRepresentativeName').textContent = legal.legalRepresentative?.name || 'No vinculado';
      document.getElementById('ep-ld-legalRepresentativeCedula').textContent = legal.legalRepresentative?.cedula || 'â€”';
      document.getElementById('ep-add-board').hidden = false;
      document.getElementById('ep-add-shareholder').hidden = false;
    }
  }

  function collectEditTechnicalData() {
    return {
      phasesCount: dashNum(document.getElementById('ep-td-phasesCount')?.value),
      totalUnits: dashNum(document.getElementById('ep-td-totalUnits')?.value),
      notes: document.getElementById('ep-td-notes')?.value?.trim() || ''
    };
  }

  function collectEditHousingModels() {
    return Array.from(document.querySelectorAll('[data-ep-model-row]')).map(row => ({
      name: row.querySelector('[data-ep-model="name"]')?.value.trim() || '',
      bedrooms: dashNum(row.querySelector('[data-ep-model="bedrooms"]')?.value),
      bathrooms: dashNum(row.querySelector('[data-ep-model="bathrooms"]')?.value),
      unitsCount: dashNum(row.querySelector('[data-ep-model="unitsCount"]')?.value),
      openAreaM2: dashNum(row.querySelector('[data-ep-model="openAreaM2"]')?.value),
      closedAreaM2: dashNum(row.querySelector('[data-ep-model="closedAreaM2"]')?.value),
      price: dashNum(row.querySelector('[data-ep-model="price"]')?.value),
      cost: dashNum(row.querySelector('[data-ep-model="cost"]')?.value),
      observations: row.querySelector('[data-ep-model="observations"]')?.value.trim() || '',
      initialStatuses: Object.fromEntries(Array.from(row.querySelectorAll('[data-ep-model-status]')).map(input => [
        input.dataset.epModelStatus,
        dashNum(input.value)
      ]))
    })).filter(item => item.name || item.unitsCount || item.price || item.openAreaM2 || item.closedAreaM2);
  }

  function syncEditModelStatusRow(row, { autoFill = false } = {}) {
    if (!row) return true;
    const total = dashNum(row.querySelector('[data-ep-model="unitsCount"]')?.value);
    const inputs = Array.from(row.querySelectorAll('[data-ep-model-status]'));
    let values = inputs.map(input => Math.max(0, Math.round(dashNum(input.value))));
    let statusTotal = values.reduce((sum, value) => sum + value, 0);

    if (autoFill && total > 0 && statusTotal < total) {
      const emptyInputs = inputs.filter(input => String(input.value || '').trim() === '');
      if (emptyInputs.length === inputs.length) {
        emptyInputs[0].value = total;
      } else if (emptyInputs.length === 1) {
        emptyInputs[0].value = total - statusTotal;
      }
      values = inputs.map(input => Math.max(0, Math.round(dashNum(input.value))));
      statusTotal = values.reduce((sum, value) => sum + value, 0);
    }

    const remaining = total - statusTotal;
    const summary = row.querySelector('[data-ep-model-summary]');
    const warning = row.querySelector('[data-ep-model-warning]');
    if (summary) {
      summary.textContent = total
        ? `Total ${total} · Asignadas ${statusTotal} · Restantes ${Math.max(remaining, 0)}`
        : 'Define primero la cantidad total de unidades';
      summary.style.color = remaining < 0 ? '#fca5a5' : (remaining === 0 && total ? '#86efac' : '#cbd5e1');
    }
    if (warning) {
      if (!total) {
        warning.textContent = 'Cuando indiques el total, este bloque calcula automaticamente las unidades restantes.';
        warning.style.color = '';
      } else if (remaining > 0) {
        warning.textContent = `Faltan ${remaining} unidades por asignar a algun estado. Si dejas una sola casilla vacia, se completa automaticamente.`;
        warning.style.color = '#fde68a';
      } else if (remaining < 0) {
        warning.textContent = `Te pasaste por ${Math.abs(remaining)} unidades. Ajusta el reparto antes de guardar.`;
        warning.style.color = '#fca5a5';
      } else {
        warning.textContent = 'Reparto completo: la suma de estados coincide con el total.';
        warning.style.color = '#86efac';
      }
    }
    return !total || statusTotal === total || statusTotal === 0;
  }

  function validateEditModelStatuses(alertOnError = false) {
    for (const row of Array.from(document.querySelectorAll('[data-ep-model-row]'))) {
      syncEditModelStatusRow(row);
      const total = dashNum(row.querySelector('[data-ep-model="unitsCount"]')?.value);
      const statusTotal = Array.from(row.querySelectorAll('[data-ep-model-status]')).reduce((sum, input) => sum + dashNum(input.value), 0);
      const ok = !total || !statusTotal || total === statusTotal;
      if (!ok) {
        if (alertOnError) alert('La suma de estados por modelo debe coincidir con la cantidad de unidades.');
        return false;
      }
    }
    return true;
  }

  function collectEditPhaseLines(row, kind) {
    return Array.from(row.querySelectorAll(`[data-ep-phase-line="${kind}"]`)).map(line => ({
      name: line.querySelector('[data-ep-phase-line-name]')?.value.trim() || '',
      amount: dashNum(line.querySelector('[data-ep-phase-line-amount]')?.value)
    })).filter(item => item.name || item.amount);
  }

  function currentEditFinancialNumbers() {
    return {
      total: dashNum(document.getElementById('ep-fc-projectTotal')?.value),
      bankAmount: dashNum(document.getElementById('ep-fc-bankFinancedAmount')?.value),
      bankPct: dashNum(document.getElementById('ep-fc-bankFinancedPct')?.value),
      promoterAmount: dashNum(document.getElementById('ep-fc-promoterContribution')?.value),
      promoterPct: dashNum(document.getElementById('ep-fc-promoterContributionPct')?.value)
    };
  }

  function editPhaseUsesTotal(row) {
    return collectEditPhaseLines(row, 'planUses').reduce((sum, item) => sum + dashNum(item.amount), 0);
  }

  function autoEditPhaseSourcesForUses(usesTotal, financial = currentEditFinancialNumbers()) {
    const bank = usesTotal * dashNum(financial.bankPct) / 100;
    const promoter = usesTotal * dashNum(financial.promoterPct) / 100;
    return [
      { name: 'Banco', amount: Math.round(bank * 100) / 100 },
      { name: 'Promotor', amount: Math.round(promoter * 100) / 100 }
    ];
  }

  function syncEditPhaseSources() {
    const financial = currentEditFinancialNumbers();
    let totalUsesAll = 0;
    let totalBankAll = 0;
    let totalPromoterAll = 0;
    document.querySelectorAll('[data-ep-phase-row]').forEach(row => {
      const usesTotal = editPhaseUsesTotal(row);
      const sources = autoEditPhaseSourcesForUses(usesTotal, financial);
      const bank = dashNum(sources.find(item => item.name === 'Banco')?.amount);
      const promoter = dashNum(sources.find(item => item.name === 'Promotor')?.amount);
      const total = bank + promoter;
      totalUsesAll += usesTotal;
      totalBankAll += bank;
      totalPromoterAll += promoter;
      const setText = (selector, value) => {
        const el = row.querySelector(selector);
        if (el) el.textContent = formatBankNumber(value);
      };
      setText('[data-phase-total-uses]', usesTotal);
      setText('[data-phase-bank-source]', bank);
      setText('[data-phase-promoter-source]', promoter);
      setText('[data-phase-total-sources]', total);
    });
    renderEditPhasesGlobalSummary({
      totalUses: totalUsesAll,
      totalBank: totalBankAll,
      totalPromoter: totalPromoterAll,
      financial
    });
  }

  function ensureEditPhasesGlobalSummary() {
    const box = document.getElementById('ep-financePhases');
    if (!box) return null;
    let el = document.getElementById('epFinancePhasesSummary');
    if (!el) {
      el = document.createElement('div');
      el.id = 'epFinancePhasesSummary';
      el.style.cssText = 'border:1px solid #1d4ed8;background:#0b1730;border-radius:10px;padding:10px;margin:0 0 10px;color:#e6edf3;';
      box.parentNode?.insertBefore(el, box);
    }
    return el;
  }

  function renderEditPhasesGlobalSummary({ totalUses, totalBank, totalPromoter, financial }) {
    const el = ensureEditPhasesGlobalSummary();
    if (!el) return;
    const diff = dashNum(financial.total) - dashNum(totalUses);
    const ok = Math.abs(diff) <= 0.05 && financial.total > 0;
    el.innerHTML = `
      <strong>Resumen de fases</strong>
      <div class="small" style="margin-top:6px;">
        Usos fases: <b>${formatBankNumber(totalUses)}</b> · Banco: <b>${formatBankNumber(totalBank)}</b> · Promotor: <b>${formatBankNumber(totalPromoter)}</b> · Total fuentes: <b>${formatBankNumber(totalBank + totalPromoter)}</b>
      </div>
      <div class="small" style="margin-top:4px;color:${ok ? '#86efac' : '#fde68a'};">
        ${financial.total ? (ok ? 'Las fases coinciden con el total del proyecto.' : `Diferencia contra total del proyecto: ${formatBankNumber(diff)}`) : 'Indica el total del proyecto para comparar la suma de fases.'}
      </div>
    `;
  }

  function collectEditFinancePhases() {
    const financial = currentEditFinancialNumbers();
    return Array.from(document.querySelectorAll('[data-ep-phase-row]')).map((row, idx) => ({
      name: row.querySelector('[data-ep-phase="name"]')?.value.trim() || `Fase ${idx + 1}`,
      planUses: collectEditPhaseLines(row, 'planUses'),
      planSources: autoEditPhaseSourcesForUses(editPhaseUsesTotal(row), financial)
    }));
  }

  function syncEditFinancePhases(phases) {
    const box = document.getElementById('ep-financePhases');
    if (!box) return;
    const current = Array.isArray(phases) ? phases : collectEditFinancePhases();
    const count = Math.max(dashNum(document.getElementById('ep-td-phasesCount')?.value), current.length);
    box.innerHTML = Array.from({ length: count }, (_, idx) => dashboardPhaseRow(idx, current[idx] || {})).join('');
    bindBankNumberFormatting(box);
    syncEditPhaseSources();
  }

  function syncEditFinancialTriplet(sourceId = '') {
    const totalEl = document.getElementById('ep-fc-projectTotal');
    const amountEl = document.getElementById('ep-fc-bankFinancedAmount');
    const pctEl = document.getElementById('ep-fc-bankFinancedPct');
    const promoterEl = document.getElementById('ep-fc-promoterContribution');
    const promoterPctEl = document.getElementById('ep-fc-promoterContributionPct');
    const total = dashNum(totalEl?.value);
    let amount = dashNum(amountEl?.value);
    let pct = dashNum(pctEl?.value);
    let promoter = dashNum(promoterEl?.value);
    let promoterPct = dashNum(promoterPctEl?.value);
    if (!total) return;
    pct = Math.min(Math.max(pct, 0), 100);
    promoterPct = Math.min(Math.max(promoterPct, 0), 100);

    if (sourceId === 'ep-fc-bankFinancedPct') amount = total * pct / 100;
    else if (sourceId === 'ep-fc-promoterContributionPct') {
      promoter = total * promoterPct / 100;
      amount = total - promoter;
    } else if (sourceId === 'ep-fc-promoterContribution') {
      promoter = Math.min(Math.max(promoter, 0), total);
      amount = total - promoter;
    } else if (sourceId === 'ep-fc-bankFinancedAmount') {
      amount = Math.min(Math.max(amount, 0), total);
      promoter = total - amount;
    } else if (sourceId === 'ep-fc-projectTotal') {
      if (pct) amount = total * pct / 100;
      else if (amount) amount = Math.min(amount, total);
      else if (promoter) amount = total - Math.min(promoter, total);
    }

    amount = Math.min(Math.max(amount, 0), total);
    promoter = Math.max(total - amount, 0);
    pct = total ? amount / total * 100 : 0;
    promoterPct = total ? promoter / total * 100 : 0;

    if (amountEl) amountEl.value = formatBankNumber(amount);
    if (pctEl) pctEl.value = formatPercentNumber(pct);
    if (promoterEl) promoterEl.value = formatBankNumber(promoter);
    if (promoterPctEl) promoterPctEl.value = formatPercentNumber(promoterPct);
    syncEditPhaseSources();
  }

  function validateEditFinancePhases(alertOnError = false) {
    const financial = currentEditFinancialNumbers();
    const phases = collectEditFinancePhases();
    const usesTotal = phases.reduce((sum, phase) => sum + phase.planUses.reduce((a, item) => a + dashNum(item.amount), 0), 0);
    const bankTotal = phases.reduce((sum, phase) => sum + dashNum(phase.planSources.find(item => item.name === 'Banco')?.amount), 0);
    const promoterTotal = phases.reduce((sum, phase) => sum + dashNum(phase.planSources.find(item => item.name === 'Promotor')?.amount), 0);
    const close = (a, b) => Math.abs(dashNum(a) - dashNum(b)) <= 0.05;
    const fail = (message) => {
      if (alertOnError) alert(message);
      return false;
    };
    if (financial.total > 0 && phases.length && !close(usesTotal, financial.total)) {
      return fail(`La suma de usos por fase (${formatBankNumber(usesTotal)}) debe coincidir con el total del proyecto (${formatBankNumber(financial.total)}).`);
    }
    if (financial.bankAmount > 0 && phases.length && !close(bankTotal, financial.bankAmount)) {
      return fail(`La suma de fuentes Banco por fase (${formatBankNumber(bankTotal)}) debe coincidir con el monto banco (${formatBankNumber(financial.bankAmount)}).`);
    }
    if (financial.promoterAmount > 0 && phases.length && !close(promoterTotal, financial.promoterAmount)) {
      return fail(`La suma de fuentes Promotor por fase (${formatBankNumber(promoterTotal)}) debe coincidir con el aporte promotor (${formatBankNumber(financial.promoterAmount)}).`);
    }
    for (const phase of phases) {
      const uses = phase.planUses.reduce((a, item) => a + dashNum(item.amount), 0);
      const sources = phase.planSources.reduce((a, item) => a + dashNum(item.amount), 0);
      if (!close(uses, sources)) return fail(`En ${phase.name}, total usos (${formatBankNumber(uses)}) debe coincidir con total fuentes (${formatBankNumber(sources)}).`);
    }
    return true;
  }

  // ---- Modal de edición (inyectado si no existe) ----
  let editProjectMap = null;
  let editProjectMarker = null;
  let editProjectGeocoder = null;
  let editProjectAutocomplete = null;
  let editProjectBoundary = null;
  let editProjectDrawingBoundary = false;

  function loadDashboardGoogleMaps(apiKey) {
    if (window.google?.maps?.importLibrary) return Promise.resolve(window.google.maps);
    if (window.__bank73GoogleMapsPromise) return window.__bank73GoogleMapsPromise;
    window.__bank73GoogleMapsPromise = new Promise((resolve, reject) => {
      const callbackName = '__bank73DashboardMapsReady';
      window[callbackName] = () => { delete window[callbackName]; resolve(window.google.maps); };
      const script = document.createElement('script');
      script.async = true;
      script.defer = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places&language=es&region=PA&loading=async&callback=${callbackName}`;
      script.onerror = () => { window.__bank73GoogleMapsPromise = null; reject(new Error('No se pudo cargar Google Maps')); };
      document.head.appendChild(script);
    });
    return window.__bank73GoogleMapsPromise;
  }

  function dashboardAddressComponent(components, ...types) {
    const match = (components || []).find(item => types.some(type => item.types?.includes(type)));
    return match?.long_name || match?.longText || '';
  }

  function editProjectBoundaryPath() {
    return editProjectBoundary?.getPath?.().getArray?.() || [];
  }

  function editProjectBoundaryGeoJson() {
    const points = editProjectBoundaryPath();
    if (points.length < 3) return null;
    const ring = points.map(point => [point.lng(), point.lat()]);
    ring.push([...ring[0]]);
    return { type: 'Polygon', coordinates: [ring] };
  }

  function updateEditProjectMapControls(message = '') {
    const draw = document.getElementById('editProjDrawBoundary');
    const finish = document.getElementById('editProjFinishBoundary');
    const clear = document.getElementById('editProjClearBoundary');
    const status = document.getElementById('editProjMapStatus');
    const count = editProjectBoundaryPath().length;
    if (draw) {
      draw.classList.toggle('is-active', editProjectDrawingBoundary);
      draw.textContent = editProjectDrawingBoundary ? 'Dibujando…' : (count ? 'Redibujar finca madre' : 'Dibujar finca madre');
    }
    if (finish) finish.disabled = !editProjectDrawingBoundary || count < 3;
    if (clear) clear.disabled = !count;
    if (status) status.textContent = message || (count >= 3
      ? `Perímetro definido con ${count} vértices; puedes arrastrarlos para ajustarlo.`
      : editProjectDrawingBoundary ? `Marca al menos tres vértices (${count}/3).` : 'La dirección y el perímetro se pueden modificar.');
  }

  function clearEditProjectBoundary() {
    editProjectBoundary?.setMap(null);
    editProjectBoundary = null;
    editProjectDrawingBoundary = false;
    updateEditProjectMapControls();
  }

  function ensureEditProjectBoundary() {
    if (editProjectBoundary || !editProjectMap) return editProjectBoundary;
    editProjectBoundary = new google.maps.Polygon({
      map: editProjectMap,
      paths: [],
      editable: true,
      strokeColor: '#60a5fa',
      strokeOpacity: 1,
      strokeWeight: 3,
      fillColor: '#3b82f6',
      fillOpacity: 0.24
    });
    const path = editProjectBoundary.getPath();
    ['insert_at', 'remove_at', 'set_at'].forEach(eventName => path.addListener(eventName, () => updateEditProjectMapControls()));
    return editProjectBoundary;
  }

  function setEditProjectCoordinates(position) {
    const lat = typeof position?.lat === 'function' ? position.lat() : Number(position?.lat);
    const lng = typeof position?.lng === 'function' ? position.lng() : Number(position?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    document.getElementById('editProjLat').value = String(lat);
    document.getElementById('editProjLng').value = String(lng);
    editProjectMarker?.setPosition({ lat, lng });
    editProjectMarker?.setVisible(true);
  }

  function applyEditProjectPlace(place) {
    const components = place.address_components || place.addressComponents || [];
    const formatted = String(place.formatted_address || place.formattedAddress || place.displayName || '').trim();
    if (formatted) document.getElementById('editProjLocation').value = formatted;
    document.getElementById('editProjProvince').value = dashboardAddressComponent(components, 'administrative_area_level_1');
    document.getElementById('editProjDistrict').value = dashboardAddressComponent(components, 'administrative_area_level_2');
    document.getElementById('editProjCorregimiento').value = dashboardAddressComponent(components, 'administrative_area_level_3', 'sublocality_level_1', 'locality');
    document.getElementById('editProjCity').value = dashboardAddressComponent(components, 'locality', 'postal_town');
    document.getElementById('editProjPlaceId').value = String(place.place_id || place.id || '');
    const location = place.geometry?.location || place.location;
    if (location) {
      setEditProjectCoordinates(location);
      editProjectMap?.panTo(location);
      editProjectMap?.setZoom(17);
    }
  }

  async function reverseGeocodeEditProject(position) {
    setEditProjectCoordinates(position);
    if (!editProjectGeocoder) return;
    updateEditProjectMapControls('Buscando la dirección más cercana…');
    try {
      const { results } = await editProjectGeocoder.geocode({ location: position });
      if (results?.[0]) applyEditProjectPlace(results[0]);
      updateEditProjectMapControls(results?.[0] ? 'Dirección completada; puedes corregir los campos manualmente.' : 'Coordenadas guardadas sin dirección cercana.');
    } catch (error) {
      console.error('[admin project geocoding]', error);
      updateEditProjectMapControls('Coordenadas guardadas; completa la dirección manualmente.');
    }
  }

  async function initializeEditProjectMap(project) {
    const mapElement = document.getElementById('editProjMap');
    if (!mapElement) return;
    try {
      const config = await xfetch('/api/projects/config/maps');
      const apiKey = String(config?.googleMapsBrowserApiKey || '').trim();
      if (!apiKey) throw new Error('Google Maps no está configurado');
      await loadDashboardGoogleMaps(apiKey);
      if (!editProjectMap) {
        mapElement.textContent = '';
        editProjectMap = new google.maps.Map(mapElement, { center: { lat: 8.9824, lng: -79.5199 }, zoom: 8, mapTypeControl: false, streetViewControl: false });
        editProjectMarker = new google.maps.Marker({ map: editProjectMap, draggable: true, visible: false });
        const { Geocoder } = await google.maps.importLibrary('geocoding');
        editProjectGeocoder = new Geocoder();
        editProjectMarker.addListener('dragend', event => reverseGeocodeEditProject(event.latLng));
        editProjectMap.addListener('click', event => {
          if (editProjectDrawingBoundary) {
            ensureEditProjectBoundary()?.getPath().push(event.latLng);
            updateEditProjectMapControls();
          } else reverseGeocodeEditProject(event.latLng);
        });
        const { PlaceAutocompleteElement } = await google.maps.importLibrary('places');
        editProjectAutocomplete = new PlaceAutocompleteElement();
        editProjectAutocomplete.placeholder = 'Buscar otra dirección en Panamá';
        editProjectAutocomplete.includedRegionCodes = ['pa'];
        document.getElementById('editProjAutocompleteHost')?.replaceChildren(editProjectAutocomplete);
        editProjectAutocomplete.addEventListener('gmp-select', async ({ placePrediction }) => {
          const place = placePrediction.toPlace();
          await place.fetchFields({ fields: ['addressComponents', 'displayName', 'formattedAddress', 'id', 'location', 'viewport'] });
          applyEditProjectPlace(place);
        });
        document.getElementById('editProjDrawBoundary')?.addEventListener('click', () => {
          clearEditProjectBoundary();
          ensureEditProjectBoundary();
          editProjectDrawingBoundary = true;
          updateEditProjectMapControls('Pulsa sobre el mapa para marcar cada vértice.');
        });
        document.getElementById('editProjFinishBoundary')?.addEventListener('click', () => {
          if (editProjectBoundaryPath().length >= 3) editProjectDrawingBoundary = false;
          updateEditProjectMapControls();
        });
        document.getElementById('editProjClearBoundary')?.addEventListener('click', clearEditProjectBoundary);
      }
      clearEditProjectBoundary();
      const rawLat = project?.coordinates?.lat;
      const rawLng = project?.coordinates?.lng;
      const lat = rawLat === null || rawLat === undefined || rawLat === '' ? NaN : Number(rawLat);
      const lng = rawLng === null || rawLng === undefined || rawLng === '' ? NaN : Number(rawLng);
      const bounds = new google.maps.LatLngBounds();
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        setEditProjectCoordinates({ lat, lng });
        bounds.extend({ lat, lng });
      } else editProjectMarker?.setVisible(false);
      const ring = project?.parentParcelBoundary?.coordinates?.[0] || [];
      const polygonPoints = ring.slice(0, -1).map(point => ({ lng: Number(point?.[0]), lat: Number(point?.[1]) })).filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng));
      if (polygonPoints.length >= 3) {
        const polygon = ensureEditProjectBoundary();
        polygon.setPath(polygonPoints);
        polygonPoints.forEach(point => bounds.extend(point));
      }
      if (!bounds.isEmpty()) editProjectMap.fitBounds(bounds, 60);
      else { editProjectMap.setCenter({ lat: 8.9824, lng: -79.5199 }); editProjectMap.setZoom(8); }
      updateEditProjectMapControls();
      setTimeout(() => google.maps.event.trigger(editProjectMap, 'resize'), 0);
    } catch (error) {
      console.error('[admin project map]', error);
      mapElement.textContent = 'No se pudo cargar Google Maps. Los campos de dirección siguen siendo editables.';
    }
  }

  function ensureEditModal() {
    if (document.getElementById('editProjectModal')) return;

    const wrap = document.createElement('div');
    wrap.id = 'editProjectModal';
    wrap.className = 'admin-editor-backdrop';
    wrap.innerHTML = `
  <div class="admin-editor-dialog admin-editor-dialog--project" role="dialog" aria-modal="true" aria-labelledby="editProjectTitle">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;">
      <h3 id="editProjectTitle" style="margin:0;font-size:1.1rem;">Editar proyecto</h3>
      <button id="editProjClose" class="btn small" style="background:#2a323d;">Cerrar</button>
    </div>

    <div>
      <label class="small muted">Nombre</label>
      <input id="editProjName" class="input" type="text" maxlength="200" />
    </div>

    <div style="margin-top:10px;">
      <label class="small muted">Descripción</label>
      <textarea id="editProjDesc" class="input" rows="6" maxlength="20000" style="resize:vertical;"></textarea>
    </div>

    <div style="margin-top:10px;">
      <label class="small muted">Tipo de proyecto</label>
      <select id="editProjType" class="input">
        ${renderProjectTypeOptions('')}
      </select>
    </div>

    <div class="admin-project-location-grid">
      <label class="small muted admin-project-location-wide">Ubicación / dirección del proyecto
        <div id="editProjAutocompleteHost"></div>
        <input id="editProjLocation" class="input" type="text" />
      </label>
      <label class="small muted">Provincia<input id="editProjProvince" class="input" type="text"></label>
      <label class="small muted">Distrito<input id="editProjDistrict" class="input" type="text"></label>
      <label class="small muted">Corregimiento<input id="editProjCorregimiento" class="input" type="text"></label>
      <input id="editProjLat" type="hidden"><input id="editProjLng" type="hidden"><input id="editProjCity" type="hidden"><input id="editProjPlaceId" type="hidden">
      <div id="editProjMap" class="admin-project-map" role="region" aria-label="Mapa del proyecto">Cargando mapa…</div>
      <div class="admin-project-map-tools">
        <button id="editProjDrawBoundary" class="btn small" type="button">Dibujar finca madre</button>
        <button id="editProjFinishBoundary" class="btn small" type="button" disabled>Finalizar perímetro</button>
        <button id="editProjClearBoundary" class="btn small" type="button" disabled>Eliminar perímetro</button>
        <span id="editProjMapStatus" class="admin-project-map-status">La dirección y el perímetro se pueden modificar.</span>
      </div>
    </div>

    <details style="margin-top:14px;">
      <summary class="small muted">Datos legales</summary>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
        <label class="small muted">Promotor<input id="ep-ld-promoterName" class="input" readonly></label>
        <label class="small muted">Sociedad promotora<select id="ep-ld-promoterCompanySelect" class="input"><option value="">Sin sociedad vinculada</option></select></label>
        <input id="ep-ld-promoterLegalName" type="hidden">
        <label class="small muted">RUC<input id="ep-ld-promoterRuc" class="input" readonly></label>
        <input id="ep-ld-interimBank" type="hidden">
        <label class="small muted">Tipo de garantÃ­a<select id="ep-ld-guaranteeType" class="input"><option value="">No definida / No aplica</option><option value="trust">Fideicomiso</option><option value="mortgage">Hipoteca</option><option value="antichresis">Anticresis</option></select></label>
        <label id="ep-ld-trustNameLabel" class="small muted" hidden>Nombre fideicomiso<input id="ep-ld-trustName" class="input"></label>
        <div style="grid-column:1/-1;border:1px solid #334155;border-radius:10px;padding:10px;display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div><span class="small muted">Representante legal</span><div id="ep-ld-legalRepresentativeName">â€”</div></div>
          <div><span class="small muted">CÃ©dula o pasaporte</span><div id="ep-ld-legalRepresentativeCedula">â€”</div></div>
          <div class="small muted" style="grid-column:1/-1;">Estos datos proceden del perfil del promotor.</div>
        </div>
      </div>
      <h4 style="margin:12px 0 8px;">Junta directiva</h4>
      <div id="ep-boardMembers"></div>
      <button id="ep-add-board" class="btn small" type="button">+ Anadir directivo</button>
      <h4 style="margin:12px 0 8px;">Accionistas</h4>
      <div id="ep-shareholders"></div>
      <button id="ep-add-shareholder" class="btn small" type="button">+ Anadir accionista</button>
    </details>

    <div style="margin-top:14px;display:flex;gap:10px;justify-content:flex-end;">
      <button id="editProjCancel" class="btn">Cancelar</button>
      <button id="editProjSave" class="btn small">Guardar</button>
    </div>
  </div>
`;

    document.body.appendChild(wrap);

    // Handlers básicos
    document.getElementById('editProjClose').addEventListener('click', () => { wrap.style.display = 'none'; });
    document.getElementById('editProjCancel').addEventListener('click', () => { wrap.style.display = 'none'; });
    document.getElementById('ep-add-board')?.addEventListener('click', () => document.getElementById('ep-boardMembers')?.insertAdjacentHTML('beforeend', dashboardRepeatRow('board')));
    document.getElementById('ep-add-shareholder')?.addEventListener('click', () => document.getElementById('ep-shareholders')?.insertAdjacentHTML('beforeend', dashboardRepeatRow('shareholder')));
    document.getElementById('ep-ld-promoterCompanySelect')?.addEventListener('change', syncEditProjectCompany);
    document.getElementById('ep-ld-guaranteeType')?.addEventListener('change', event => {
      const applies = event.target.value === 'trust';
      const label = document.getElementById('ep-ld-trustNameLabel');
      const input = document.getElementById('ep-ld-trustName');
      if (label) label.hidden = !applies;
      if (input && !applies) input.value = '';
    });
    ['ep-boardMembers','ep-shareholders'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', event => {
        event.target.closest('[data-remove-ep-row]')?.closest('.create-repeat-row')?.remove();
      });
    });

    // Guardar
    document.getElementById('editProjSave').addEventListener('click', async () => {
      const id = wrap.dataset.projectId;
      if (!id) return;

      const name = document.getElementById('editProjName').value.trim();
      const description = document.getElementById('editProjDesc').value.trim();
      const projectType = document.getElementById('editProjType')?.value || '';

      // Puedes permitir nombre vacío si quieres; por defecto, exigimos nombre.
      if (!name) { alert('El nombre no puede estar vacío'); return; }

      try {
  const locationText = document.getElementById('editProjLocation')?.value?.trim() || '';
  const lat = Number(document.getElementById('editProjLat')?.value);
  const lng = Number(document.getElementById('editProjLng')?.value);
  const payload = {
    name,
    description,
    projectType,
    location: {
      text: locationText,
      address: locationText,
      province: document.getElementById('editProjProvince')?.value?.trim() || '',
      district: document.getElementById('editProjDistrict')?.value?.trim() || '',
      corregimiento: document.getElementById('editProjCorregimiento')?.value?.trim() || '',
      city: document.getElementById('editProjCity')?.value?.trim() || '',
      googlePlaceId: document.getElementById('editProjPlaceId')?.value?.trim() || '',
      coordinates: {
        lat: Number.isFinite(lat) ? lat : null,
        lng: Number.isFinite(lng) ? lng : null
      }
    },
    parentParcelBoundary: editProjectBoundaryGeoJson()
  };
  payload.legalData = collectEditLegalData();

  await apiUpdateProject(id, payload);
  wrap.style.display = 'none';
  await loadAllProjects();
  alert('Proyecto actualizado.');
} catch (e) {
  alert(e.message || 'No se pudo actualizar el proyecto');
}

    });
  }


  const promoterMoneyFields = ['pp-developedVolume', 'pp-averageProjectTicket'];
  const parsePromoterNumber = (value) => {
    if (value === '' || value === null || value === undefined) return '';
    const n = Number(String(value).replace(/,/g, ''));
    return Number.isFinite(n) && n >= 0 ? n : '';
  };
  const formatPromoterMoney = (value) => {
    const n = parsePromoterNumber(value);
    if (n === '') return '';
    return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  function bindPromoterMoneyInputs() {
    promoterMoneyFields.forEach(id => {
      const el = document.getElementById(id);
      if (!el || el.dataset.moneyBound === '1') return;
      el.dataset.moneyBound = '1';
      el.addEventListener('input', () => {
        el.value = el.value.replace(/[^\d,.]/g, '');
      });
      el.addEventListener('blur', () => {
        el.value = formatPromoterMoney(el.value);
      });
    });
  }

  function syncAdminAverageSalePrice() {
    const volume = parsePromoterNumber(document.getElementById('pp-developedVolume')?.value);
    const units = parsePromoterNumber(document.getElementById('pp-developedUnits')?.value);
    const average = volume !== '' && volume > 0 && units !== '' && units > 0 ? volume / units : '';
    const target = document.getElementById('pp-averageProjectTicket');
    if (target) target.value = formatPromoterMoney(average);
  }

  function bindAdminAverageSalePrice() {
    ['pp-developedVolume', 'pp-developedUnits'].forEach(id => {
      const input = document.getElementById(id);
      if (!input || input.dataset.averageBound === '1') return;
      input.dataset.averageBound = '1';
      input.addEventListener('input', syncAdminAverageSalePrice);
      input.addEventListener('blur', syncAdminAverageSalePrice);
    });
    syncAdminAverageSalePrice();
  }

  function renderAdminPromoterCompanies(companies = []) {
    const container = document.getElementById('pp-companies');
    if (!container) return;
    const rows = companies.length ? companies : [{ name: '', incorporationYear: '', isPrimary: true }];
    container.innerHTML = '';
    rows.forEach((company, index) => {
      const row = document.createElement('div');
      row.dataset.companyRow = '';
      row.dataset.companyId = company.companyId || company._id || '';
      row.className = 'admin-promoter-company';
      row.innerHTML = `
        <div class="admin-promoter-company-main">
          <label>Nombre<input class="input" data-company-name type="text"></label>
          <label>Año de constitución<input class="input" data-company-year type="number" min="1800" max="${new Date().getFullYear()}" step="1"></label>
          <label>RUC<input class="input" data-company-ruc type="text"></label>
          <label style="display:flex;align-items:center;gap:5px;min-height:38px;"><input data-company-primary type="radio" name="admin-primary-company"> Principal</label>
          <button class="btn small" data-remove-company type="button">Eliminar</button>
        </div>
        <div class="admin-promoter-company-section admin-promoter-company-legal">
          <strong class="small" style="grid-column:1/-1;">Datos legales y laborales</strong>
          <label>Representante legal<input class="input" data-company-legal-representative="name" type="text"></label>
          <label>Cédula o pasaporte<input class="input" data-company-legal-representative="cedula" type="text"></label>
          <label>Aviso de operación<input class="input" data-company-operation-notice type="text"></label>
          <label>Inscrita como empleadora en la CSS<select class="input" data-company-css-employer><option value="">No definido</option><option value="true">Sí</option><option value="false">No</option></select></label>
        </div>
        <div class="admin-promoter-company-section">
          <div class="admin-promoter-company-section-head"><strong class="small">Junta directiva</strong><button class="btn small" data-add-company-board-member type="button">+ Directivo</button></div>
          <div data-company-board-members></div>
        </div>
        <div class="admin-promoter-company-section">
          <div class="admin-promoter-company-section-head"><strong class="small">Junta accionarial</strong><button class="btn small" data-add-company-shareholder type="button">+ Accionista</button></div>
          <div data-company-shareholders></div>
        </div>`;
      row.querySelector('[data-company-name]').value = company.name || '';
      row.querySelector('[data-company-year]').value = company.incorporationYear ?? '';
      row.querySelector('[data-company-ruc]').value = company.ruc || '';
      row.querySelector('[data-company-legal-representative="name"]').value = company.legalRepresentative?.name || '';
      row.querySelector('[data-company-legal-representative="cedula"]').value = company.legalRepresentative?.cedula || '';
      row.querySelector('[data-company-operation-notice]').value = company.operationNotice || '';
      row.querySelector('[data-company-css-employer]').value = typeof company.cssEmployerRegistered === 'boolean' ? String(company.cssEmployerRegistered) : '';
      row.querySelector('[data-company-primary]').checked = !!company.isPrimary || (!rows.some(item => item.isPrimary) && index === 0);
      row.querySelector('[data-company-board-members]').innerHTML = (company.boardMembers || []).map(adminCompanyBoardMemberRow).join('');
      row.querySelector('[data-company-shareholders]').innerHTML = (company.shareholders || []).map(adminCompanyShareholderRow).join('');
      container.appendChild(row);
    });
  }

  function adminCompanyShareholderRow(item = {}) {
    return `<div class="admin-company-shareholder-row" data-company-shareholder-row>
      <label>Nombre<input class="input" data-company-shareholder="name" value="${escapeHtml(item.name || '')}"></label>
      <label>Cédula<input class="input" data-company-shareholder="cedula" value="${escapeHtml(item.cedula || '')}"></label>
      <label>Porcentaje<input class="input" data-company-shareholder="percentage" type="number" min="0.01" max="100" step="any" value="${item.percentage ?? ''}"></label>
      <button class="btn small" data-remove-company-shareholder type="button">Quitar</button>
    </div>`;
  }

  function adminCompanyBoardMemberRow(item = {}) {
    return `<div class="admin-company-board-row" data-company-board-member-row>
      <label>Nombre<input class="input" data-company-board-member="name" value="${escapeHtml(item.name || '')}"></label>
      <label>Cédula<input class="input" data-company-board-member="cedula" value="${escapeHtml(item.cedula || '')}"></label>
      <label>Cargo<input class="input" data-company-board-member="position" value="${escapeHtml(item.position || '')}"></label>
      <button class="btn small" data-remove-company-board-member type="button">Quitar</button>
    </div>`;
  }

  function readAdminPromoterCompanies(validate = true) {
    const currentYear = new Date().getFullYear();
    const companies = Array.from(document.querySelectorAll('#pp-companies [data-company-row]')).map(row => ({
      companyId: row.dataset.companyId || '',
      name: row.querySelector('[data-company-name]')?.value.trim() || '',
      incorporationYear: parsePromoterNumber(row.querySelector('[data-company-year]')?.value),
      ruc: row.querySelector('[data-company-ruc]')?.value.trim() || '',
      legalRepresentative: {
        name: row.querySelector('[data-company-legal-representative="name"]')?.value.trim() || '',
        cedula: row.querySelector('[data-company-legal-representative="cedula"]')?.value.trim() || ''
      },
      boardMembers: Array.from(row.querySelectorAll('[data-company-board-member-row]')).map(member => ({
        name: member.querySelector('[data-company-board-member="name"]')?.value.trim() || '',
        cedula: member.querySelector('[data-company-board-member="cedula"]')?.value.trim() || '',
        position: member.querySelector('[data-company-board-member="position"]')?.value.trim() || ''
      })),
      operationNotice: row.querySelector('[data-company-operation-notice]')?.value.trim() || '',
      cssEmployerRegistered: row.querySelector('[data-company-css-employer]')?.value === ''
        ? null
        : row.querySelector('[data-company-css-employer]')?.value === 'true',
      shareholders: Array.from(row.querySelectorAll('[data-company-shareholder-row]')).map(shareholder => ({
        name: shareholder.querySelector('[data-company-shareholder="name"]')?.value.trim() || '',
        cedula: shareholder.querySelector('[data-company-shareholder="cedula"]')?.value.trim() || '',
        percentage: parsePromoterNumber(shareholder.querySelector('[data-company-shareholder="percentage"]')?.value)
      })),
      isPrimary: !!row.querySelector('[data-company-primary]')?.checked
    })).filter(company => company.name || company.incorporationYear !== null);
    if (validate && companies.some(company => !company.name || !Number.isInteger(company.incorporationYear) || company.incorporationYear < 1800 || company.incorporationYear > currentYear)) {
      throw new Error(`Cada sociedad debe tener nombre y un año de constitución entre 1800 y ${currentYear}.`);
    }
    if (companies.length && !companies.some(company => company.isPrimary)) companies[0].isPrimary = true;
    if (validate) companies.forEach(company => {
      if (!company.ruc) throw new Error(`Indica el RUC de ${company.name}.`);
      if (!company.legalRepresentative.name || !company.legalRepresentative.cedula) throw new Error(`Completa el representante legal y su identificación en ${company.name}.`);
      if (!company.boardMembers.length) throw new Error(`Añade al menos un miembro de la junta directiva de ${company.name}.`);
      if (company.boardMembers.some(item => !item.name || !item.cedula || !item.position)) throw new Error(`Completa nombre, cédula y cargo de la junta directiva de ${company.name}.`);
      if (!company.operationNotice) throw new Error(`Indica el aviso de operación de ${company.name}.`);
      if (typeof company.cssEmployerRegistered !== 'boolean') throw new Error(`Indica si ${company.name} está inscrita como empleadora en la CSS.`);
      if (!company.shareholders.length) throw new Error(`Añade al menos un accionista a ${company.name}.`);
      if (company.shareholders.some(item => !item.name || !item.cedula || !(item.percentage > 0) || item.percentage > 100)) {
        throw new Error(`Completa nombre, cédula y porcentaje de todos los accionistas de ${company.name}.`);
      }
      const total = company.shareholders.reduce((sum, item) => sum + item.percentage, 0);
      if (Math.abs(total - 100) > 0.001) throw new Error(`Los porcentajes de ${company.name} deben sumar 100%.`);
    });
    return companies;
  }

  const adminTeamAreas = [['technical', 'Técnica'], ['financial', 'Financiera'], ['commercial', 'Comercial'], ['legal', 'Legal']];

  function renderAdminPromoterTeam(internalTeam = {}, teamContacts = {}) {
    const container = document.getElementById('pp-teamAreas');
    if (!container) return;
    container.innerHTML = adminTeamAreas.map(([key, label]) => {
      const contact = teamContacts[key] || {};
      const active = !!internalTeam[key];
      return `<div data-team-area="${key}" style="border:1px solid #334155;border-radius:10px;padding:10px;background:#18212b;">
        <label style="display:flex;align-items:center;gap:7px;color:#e6edf3;"><input id="pp-team-${key}" data-team-toggle type="checkbox"${active ? ' checked' : ''}> Área ${label.toLowerCase()} cubierta</label>
        <div data-team-contact style="display:${active ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
          <label style="grid-column:1/-1;">Nombre y apellidos<input class="input" data-team-field="fullName" value="${escapeHtml(contact.fullName || '')}"></label>
          <label>Cargo<input class="input" data-team-field="title" value="${escapeHtml(contact.title || '')}"></label>
          <label>Vinculación<select class="input" data-team-field="relationship"><option value="">No definida</option><option value="Interno"${contact.relationship === 'Interno' ? ' selected' : ''}>Equipo interno</option><option value="Externo"${contact.relationship === 'Externo' ? ' selected' : ''}>Colaborador externo</option></select></label>
          <label>Correo<input class="input" data-team-field="email" type="email" value="${escapeHtml(contact.email || '')}"></label>
          <label>Teléfono<input class="input" data-team-field="phone" value="${escapeHtml(contact.phone || '')}"></label>
        </div>
      </div>`;
    }).join('');
  }

  function readAdminPromoterTeamContacts() {
    return Object.fromEntries(adminTeamAreas.map(([key]) => {
      const card = document.querySelector(`#promoterProfileModal [data-team-area="${key}"]`);
      const value = field => card?.querySelector(`[data-team-field="${field}"]`)?.value.trim() || '';
      return [key, { fullName: value('fullName'), title: value('title'), relationship: value('relationship'), email: value('email'), phone: value('phone') }];
    }));
  }

  function ensurePromoterProfileModal() {
    if (document.getElementById('promoterProfileModal')) return;

    const wrap = document.createElement('div');
    wrap.id = 'promoterProfileModal';
    wrap.className = 'admin-editor-backdrop';
    wrap.innerHTML = `
      <div class="admin-editor-dialog admin-editor-dialog--profile" role="dialog" aria-modal="true" aria-labelledby="promoterProfileTitle">
        <div class="admin-profile-header">
          <div>
            <h3 id="promoterProfileTitle" style="margin:0;font-size:1.1rem;">Perfil del promotor</h3>
            <div id="promoterProfileUser" class="small muted"></div>
          </div>
          <button id="promoterProfileClose" class="btn small" style="background:#2a323d;">Cerrar</button>
        </div>

        <div class="admin-profile-content">
        <div class="small muted" style="display:block;margin-bottom:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;">
            <span>Sociedades promotoras</span>
            <button id="pp-addCompany" class="btn small" type="button">Añadir sociedad</button>
          </div>
          <div id="pp-companies" style="display:grid;gap:8px;"></div>
        </div>

        <label class="small muted" style="display:block;margin-bottom:10px;">Tipo de promotor
          <select id="pp-promoterType" class="input">
            ${renderPromoterTypeOptions()}
          </select>
        </label>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <label class="small muted">Años de experiencia
            <input id="pp-yearsExperience" class="input" type="number" min="0" step="1" />
          </label>
          <label class="small muted">Proyectos entregados
            <input id="pp-deliveredProjects" class="input" type="number" min="0" step="1" />
          </label>
          <label class="small muted">Proyectos activos
            <input id="pp-activeProjects" class="input" type="number" min="0" step="1" />
          </label>
          <label class="small muted">Unidades desarrolladas
            <input id="pp-developedUnits" class="input" type="number" min="0" step="1" placeholder="Ej: 120 viviendas/locales" />
          </label>
          <label class="small muted">Volumen total de ventas (B/.)
            <input id="pp-developedVolume" class="input" type="text" inputmode="decimal" placeholder="Ej: 25,000,000.00" title="Importe total de ventas acumulado durante la trayectoria de la promotora" />
          </label>
          <label class="small muted">Precio promedio de venta (B/.)
            <input id="pp-averageProjectTicket" class="input" type="text" inputmode="decimal" placeholder="Se calcula automáticamente" readonly title="Volumen total de ventas dividido entre las unidades desarrolladas" />
          </label>
        </div>

        <label class="small muted" style="display:block;margin-top:10px;">Países de operación
          <input id="pp-countries" class="input" type="text" placeholder="Panamá, Colombia..." />
        </label>
        <label class="small muted" style="display:block;margin-top:10px;">Experiencia con financiacion bancaria
          <select id="pp-bankFinancingExperience" class="input">
            <option value="">No definido</option>
            <option value="Sí">Sí</option>
            <option value="No">No</option>
          </select>
        </label>
        <label class="small muted" style="display:block;margin-top:10px;">Bancos con los que ha trabajado
          <input id="pp-banksWorkedWith" class="input" type="text" placeholder="Banco General, Banistmo..." />
        </label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px;">
          <label class="small muted">Historial de entregas a tiempo
            <input id="pp-onTimeDeliveryHistory" class="input" type="text" />
          </label>
          <label class="small muted">Historial de incidencias legales o tecnicas
            <input id="pp-incidentHistory" class="input" type="text" />
          </label>
          <label class="small muted">Nivel de documentacion disponible
            <select id="pp-documentationLevel" class="input">
              <option value="">No definido</option>
              <option value="Baja">Baja</option>
              <option value="Media">Media</option>
              <option value="Alta">Alta</option>
            </select>
          </label>
          <label class="small muted">N.º total de empleados
            <input id="pp-employeeCount" class="input" type="number" min="0" step="1" placeholder="Total de empleados de la promotora" />
          </label>
          <div id="pp-teamAreas" style="grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:8px;"></div>
        </div>
        <label class="small muted" style="display:block;margin-top:10px;">Notas
          <textarea id="pp-notes" class="input" rows="4" style="resize:vertical;"></textarea>
        </label>
        <div class="small muted" style="margin-top:8px;">Clasificación actual: <span id="pp-category">No definido</span></div>

        </div>
        <div class="admin-profile-footer">
          <button id="promoterProfileCancel" class="btn">Cancelar</button>
          <button id="promoterProfileSave" class="btn small">Guardar</button>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);
    const close = () => { wrap.style.display = 'none'; };
    document.getElementById('promoterProfileClose').addEventListener('click', close);
    document.getElementById('promoterProfileCancel').addEventListener('click', close);
    document.getElementById('pp-addCompany').addEventListener('click', () => {
      const companies = readAdminPromoterCompanies(false);
      renderAdminPromoterCompanies([...companies, {
        name: '', incorporationYear: '', ruc: '', legalRepresentative: { name: '', cedula: '' },
        boardMembers: [], operationNotice: '', cssEmployerRegistered: null, shareholders: [], isPrimary: companies.length === 0
      }]);
    });
    document.getElementById('pp-companies').addEventListener('click', event => {
      const addShareholder = event.target.closest('[data-add-company-shareholder]');
      if (addShareholder) {
        addShareholder.closest('[data-company-row]')?.querySelector('[data-company-shareholders]')?.insertAdjacentHTML('beforeend', adminCompanyShareholderRow());
        return;
      }
      const removeShareholder = event.target.closest('[data-remove-company-shareholder]');
      if (removeShareholder) {
        removeShareholder.closest('[data-company-shareholder-row]')?.remove();
        return;
      }
      const addBoardMember = event.target.closest('[data-add-company-board-member]');
      if (addBoardMember) {
        addBoardMember.closest('[data-company-row]')?.querySelector('[data-company-board-members]')?.insertAdjacentHTML('beforeend', adminCompanyBoardMemberRow());
        return;
      }
      const removeBoardMember = event.target.closest('[data-remove-company-board-member]');
      if (removeBoardMember) {
        removeBoardMember.closest('[data-company-board-member-row]')?.remove();
        return;
      }
      const removeButton = event.target.closest('[data-remove-company]');
      if (!removeButton) return;
      const container = document.getElementById('pp-companies');
      removeButton.closest('[data-company-row]')?.remove();
      const remaining = container.querySelectorAll('[data-company-row]');
      if (!remaining.length) renderAdminPromoterCompanies([]);
      else if (!container.querySelector('[data-company-primary]:checked')) {
        remaining[0].querySelector('[data-company-primary]').checked = true;
      }
    });
    document.getElementById('pp-teamAreas').addEventListener('change', event => {
      if (!event.target.matches('[data-team-toggle]')) return;
      const contact = event.target.closest('[data-team-area]')?.querySelector('[data-team-contact]');
      if (contact) contact.style.display = event.target.checked ? 'grid' : 'none';
    });
    document.getElementById('promoterProfileSave').addEventListener('click', async () => {
      const id = wrap.dataset.userId;
      if (!id) return;
      const numOrBlank = (fieldId) => {
        const value = document.getElementById(fieldId)?.value;
        return parsePromoterNumber(value);
      };
      let companies;
      try {
        companies = readAdminPromoterCompanies(true);
      } catch (e) {
        alert(e.message);
        return;
      }
      const primaryCompany = companies.find(company => company.isPrimary) || companies[0] || {};
      const profile = {
        companyName: primaryCompany.name || '',
        incorporationYear: primaryCompany.incorporationYear ?? null,
        companies,
        promoterType: document.getElementById('pp-promoterType')?.value || 'No definido',
        yearsExperience: numOrBlank('pp-yearsExperience'),
        deliveredProjects: numOrBlank('pp-deliveredProjects'),
        activeProjects: numOrBlank('pp-activeProjects'),
        developedUnits: numOrBlank('pp-developedUnits'),
        developedVolume: numOrBlank('pp-developedVolume'),
        averageProjectTicket: numOrBlank('pp-averageProjectTicket'),
        countries: document.getElementById('pp-countries')?.value || '',
        bankFinancingExperience: document.getElementById('pp-bankFinancingExperience')?.value || '',
        banksWorkedWith: document.getElementById('pp-banksWorkedWith')?.value || '',
        onTimeDeliveryHistory: document.getElementById('pp-onTimeDeliveryHistory')?.value || '',
        incidentHistory: document.getElementById('pp-incidentHistory')?.value || '',
        documentationLevel: document.getElementById('pp-documentationLevel')?.value || '',
        employeeCount: numOrBlank('pp-employeeCount'),
        internalTeam: {
          technical: !!document.getElementById('pp-team-technical')?.checked,
          financial: !!document.getElementById('pp-team-financial')?.checked,
          commercial: !!document.getElementById('pp-team-commercial')?.checked,
          legal: !!document.getElementById('pp-team-legal')?.checked
        },
        teamContacts: readAdminPromoterTeamContacts(),
        notes: document.getElementById('pp-notes')?.value || ''
      };

      try {
        await apiUpdatePromoterProfile(id, profile);
        wrap.style.display = 'none';
        await loadPendingUsers();
        await loadUsers();
      } catch (e) {
        alert(e.message || 'No se pudo guardar el perfil del promotor');
      }
    });
  }

  function openPromoterProfileModal(user) {
    ensurePromoterProfileModal();
    const wrap = document.getElementById('promoterProfileModal');
    const profile = user?.promoterProfile || {};
    wrap.dataset.userId = user._id;
    document.getElementById('promoterProfileUser').textContent = `${user.name || '-'} · ${user.email || '-'}`;
    renderAdminPromoterCompanies(Array.isArray(profile.companies) && profile.companies.length
      ? profile.companies
      : [{ name: profile.companyName || '', incorporationYear: profile.incorporationYear ?? '', isPrimary: true }]);
    document.getElementById('pp-promoterType').innerHTML = renderPromoterTypeOptions(profile.promoterType || 'No definido');
    document.getElementById('pp-yearsExperience').value = profile.yearsExperience ?? '';
    document.getElementById('pp-deliveredProjects').value = profile.deliveredProjects ?? '';
    document.getElementById('pp-activeProjects').value = profile.activeProjects ?? '';
    document.getElementById('pp-developedUnits').value = profile.developedUnits ?? '';
    document.getElementById('pp-developedVolume').value = formatPromoterMoney(profile.developedVolume);
    document.getElementById('pp-averageProjectTicket').value = formatPromoterMoney(profile.averageProjectTicket);
    document.getElementById('pp-countries').value = Array.isArray(profile.countries) ? profile.countries.join(', ') : '';
    const bankExperience = String(profile.bankFinancingExperience || '').trim().toLowerCase();
    document.getElementById('pp-bankFinancingExperience').value = bankExperience === 'sí' || bankExperience === 'si' ? 'Sí' : bankExperience === 'no' ? 'No' : '';
    document.getElementById('pp-banksWorkedWith').value = Array.isArray(profile.banksWorkedWith) ? profile.banksWorkedWith.join(', ') : '';
    document.getElementById('pp-onTimeDeliveryHistory').value = profile.onTimeDeliveryHistory || '';
    document.getElementById('pp-incidentHistory').value = profile.incidentHistory || '';
    document.getElementById('pp-documentationLevel').value = profile.documentationLevel || '';
    document.getElementById('pp-employeeCount').value = profile.employeeCount ?? '';
    renderAdminPromoterTeam(profile.internalTeam || {}, profile.teamContacts || {});
    document.getElementById('pp-notes').value = profile.notes || '';
    document.getElementById('pp-category').textContent = user.promoterCategory || 'No definido';
    bindPromoterMoneyInputs();
    bindAdminAverageSalePrice();
    wrap.style.display = 'flex';
  }

  function readProviderLogoFile() {
    const file = providerLogoFile?.files?.[0];
    if (!file) return Promise.resolve(providerLogoUrl?.value || '');
    if (!file.type || !file.type.startsWith('image/')) {
      return Promise.reject(new Error('Selecciona un archivo de imagen válido.'));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsDataURL(file);
    });
  }

  // ---------- EVENTOS ----------
  // Usuarios pendientes
  document.getElementById('refreshPendingUsers')?.addEventListener('click', loadPendingUsers);
  roleSelectDefault?.addEventListener('change', () => {
    pendingUsersTbody?.querySelectorAll('select.role-inline').forEach(sel => {
      if (!sel.value) sel.value = roleSelectDefault.value || '';
    });
  });

  // Proyectos pendientes
  document.getElementById('refreshPendingProjects')?.addEventListener('click', loadPendingProjects);

  // Listado general de usuarios
  document.getElementById('refreshUsers')?.addEventListener('click', loadUsers);
  usersStatusFilter?.addEventListener('change', () => {
    usersPage = 1;
    loadUsers();
  });
  usersSearch?.addEventListener('input', () => {
    usersPage = 1;
    loadUsers();
  });
  usersPrev?.addEventListener('click', () => {
    if (usersPage <= 1) return;
    usersPage -= 1;
    loadUsers();
  });
  usersNext?.addEventListener('click', () => {
    if (usersPage >= maxPageFor(usersLastTotal, usersPageSize)) return;
    usersPage += 1;
    loadUsers();
  });
  toggleUsersCardBtn?.addEventListener('click', () => {
    if (!usersCardBody) return;
    const collapsed = usersCardBody.classList.toggle('is-collapsed');
    toggleUsersCardBtn.textContent = collapsed ? 'v' : '^';
    toggleUsersCardBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleUsersCardBtn.setAttribute('aria-label', collapsed ? 'Mostrar usuarios' : 'Ocultar usuarios');
  });

  // Proyectos (admin)
  refreshAllProjectsBtn?.addEventListener('click', loadAllProjects);
  commercialTemplateProject?.addEventListener('change', () => {
    if (commercialTemplateProject.value === '__all__') {
      if (commercialTemplateStatus) {
        commercialTemplateStatus.textContent = globalCommercialTemplate?.originalname
          ? `Plantilla general actual: ${globalCommercialTemplate.originalname}`
          : 'Todavía no hay una plantilla general publicada.';
      }
      return;
    }
    const project = allProjectsCache.find(item => String(item._id) === commercialTemplateProject.value);
    if (!commercialTemplateStatus) return;
    commercialTemplateStatus.textContent = project?.commercialTemplate?.originalname
      ? `Plantilla actual: ${project.commercialTemplate.originalname}`
      : globalCommercialTemplate?.originalname
        ? `Sin plantilla específica. Usará la general: ${globalCommercialTemplate.originalname}`
        : 'Este proyecto todavía no tiene una plantilla publicada.';
  });
  saveCommercialTemplateBtn?.addEventListener('click', async () => {
    const projectId = commercialTemplateProject?.value;
    const file = commercialTemplateFile?.files?.[0];
    if (!projectId) return alert('Selecciona un proyecto o la opción Todos los proyectos.');
    if (!file) return alert('Selecciona el archivo Excel.');

    saveCommercialTemplateBtn.disabled = true;
    const originalText = saveCommercialTemplateBtn.textContent;
    saveCommercialTemplateBtn.textContent = 'Guardando...';
    if (commercialTemplateStatus) commercialTemplateStatus.textContent = 'Subiendo plantilla...';
    try {
      const form = new FormData();
      form.append('file', file);
      const uploadUrl = projectId === '__all__'
        ? '/api/admin/commercial-template'
        : `/api/admin/projects/${encodeURIComponent(projectId)}/commercial-template`;
      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'X-Tenant': tenant },
        body: form
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `Error ${response.status}`);
      if (commercialTemplateStatus) commercialTemplateStatus.textContent = `Plantilla guardada: ${payload.commercialTemplate?.originalname || file.name}`;
      if (projectId === '__all__') globalCommercialTemplate = payload.commercialTemplate || null;
      commercialTemplateFile.value = '';
      await loadAllProjects();
      commercialTemplateProject.value = projectId;
    } catch (error) {
      if (commercialTemplateStatus) commercialTemplateStatus.textContent = error.message || 'No se pudo guardar la plantilla.';
      alert(error.message || 'No se pudo guardar la plantilla.');
    } finally {
      saveCommercialTemplateBtn.disabled = false;
      saveCommercialTemplateBtn.textContent = originalText;
    }
  });
  document.getElementById('refreshFunding')?.addEventListener('click', loadFundingAdmin);

  const FUNDING_STATUS_LABELS = {
    pending_review: 'Pendiente de revisión', in_review: 'En revisión', requires_information: 'Requiere información',
    approved: 'Aprobado', published: 'Publicado', partially_funded: 'Financiación parcial', funded: 'Financiado', rejected: 'Rechazado'
  };
  const INTEREST_STATUS_LABELS = {
    received: 'Interés recibido', in_review: 'En revisión', additional_information_requested: 'Información adicional solicitada',
    contact_authorized: 'Contacto autorizado', in_negotiation: 'En negociación', offer_received: 'Oferta recibida',
    accepted: 'Aceptado', rejected: 'Rechazado', closed: 'Cerrado'
  };
  const PUBLIC_FIELD_LABELS = {
    description: 'Descripción', images: 'Imágenes', location: 'Ubicación general', housingModels: 'Tipologías',
    units: 'Unidades', prices: 'Precios', financialSummary: 'Resumen financiero', phases: 'Fases',
    score: 'Scoring final', conclusions: 'Conclusiones', documents: 'Documentos autorizados'
  };
  const fundingMoney = value => Number(value || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 });
  const fundingStatusLabel = value => FUNDING_STATUS_LABELS[value] || value || 'Pendiente de revisión';
  const interestStatusLabel = value => INTEREST_STATUS_LABELS[value] || value || 'Interés recibido';
  let activeFundingProjectId = '';

  function setFundingAdminMessage(message = '', type = '') {
    if (!fundingAdminMessage) return;
    fundingAdminMessage.className = `funding-inline-message${type ? ` msg ${type}` : ''}`;
    fundingAdminMessage.textContent = message;
  }

  function fundingMetric(label, value, suffix = '') {
    return `<div class="funding-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}${suffix}</strong></div>`;
  }

  async function loadFundingAdmin() {
    if (!fundingAdminList || !['admin', 'bank'].includes(roleL)) return;
    activeFundingProjectId = '';
    if (fundingAdminDetail) fundingAdminDetail.style.display = 'none';
    fundingAdminList.style.display = '';
    setFundingAdminMessage();
    try {
      const list = await API.get('/api/funding/admin');
      if (fundingBadge) { fundingBadge.textContent = '0'; fundingBadge.classList.remove('is-visible'); }
      fundingAdminList.innerHTML = list.length ? list.map(item => `
        <article class="funding-list-card">
          ${item.coverImage?.path ? `<img src="${escapeHtml(item.coverImage.path)}" alt="">` : '<div class="funding-cover-fallback"></div>'}
          <div>
            <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">
              <div><h3>${escapeHtml(item.name || '-')}</h3><div class="muted">${escapeHtml(item.projectType || 'Tipo no indicado')}</div></div>
            </div>
            <div class="funding-list-metrics">
              ${fundingMetric('Coste total', fundingMoney(item.totalCost))}
              ${fundingMetric('Monto solicitado', fundingMoney(item.requestedAmount))}
              ${fundingMetric('Fondos cubiertos', fundingMoney(item.coveredAmount))}
              ${fundingMetric('Pendiente de la solicitud', fundingMoney(item.requestPendingAmount))}
              ${fundingMetric('Scoring automático', Number(item.automaticScore || 0).toFixed(1))}
              ${fundingMetric('Scoring final', item.finalScore == null ? 'Pendiente' : Number(item.finalScore).toFixed(1))}
            </div>
            <button class="btn small" type="button" data-funding-open="${escapeHtml(item.projectId)}">Ver expediente</button>
          </div>
        </article>`).join('') : '<p class="muted">No hay proyectos que busquen financiación.</p>';
    } catch (err) {
      fundingAdminList.innerHTML = `<p class="msg error">${escapeHtml(err.message || err)}</p>`;
    }
  }

  function renderPromoterProfile(promoter = {}) {
    const p = promoter.promoterProfile || {};
    return `<div class="funding-list-metrics">
      ${fundingMetric('Promotor', p.companyName || promoter.companyName || promoter.name || 'No asignado')}
      ${fundingMetric('Categoría', promoter.promoterCategory || 'No definida')}
      ${fundingMetric('Años de experiencia', String(p.yearsExperience ?? 'No informado'))}
      ${fundingMetric('Proyectos entregados', String(p.deliveredProjects ?? 'No informado'))}
      ${fundingMetric('Proyectos activos', String(p.activeProjects ?? 'No informado'))}
      ${fundingMetric('Volumen total de ventas', p.developedVolume == null ? 'No informado' : fundingMoney(p.developedVolume))}
      ${fundingMetric('Unidades desarrolladas', String(p.developedUnits ?? 'No informado'))}
      ${fundingMetric('Experiencia bancaria', p.bankFinancingExperience || 'No informada')}
    </div>`;
  }

  function renderFundingScore(detail) {
    const grouped = ['promoter', 'project', 'legal', 'technical', 'financial', 'commercial'];
    const names = { promoter: 'Perfil del promotor', project: 'Datos del proyecto', legal: 'Datos jurídicos', technical: 'Datos técnicos', financial: 'Datos financieros', commercial: 'Datos comerciales' };
    return grouped.map(category => {
      const items = (detail.funding.scoreBreakdown || []).filter(item => item.category === category);
      if (!items.length) return '';
      return `<h4>${names[category]}</h4>${items.map(item => `<div class="funding-score-item">
        <div><strong>${escapeHtml(item.label)}</strong><div class="small muted">${escapeHtml(item.reason || '')}</div></div>
        <div><span class="small muted">Automático</span><br><b>${Number(item.automaticScore || 0).toFixed(2)} / ${Number(item.maxScore || 0)}</b></div>
        <label class="small">Ajuste manual<input type="number" min="0" max="${Number(item.maxScore || 0)}" step="any" data-score-key="${escapeHtml(item.key)}" value="${item.manualScore == null ? '' : Number(item.manualScore)}" ${category === 'promoter' ? 'disabled title="Se reutiliza automáticamente el perfil del promotor"' : ''}></label>
        <div class="small muted">${category === 'promoter' ? 'Dato reutilizado del perfil; no se vuelve a solicitar.' : 'Vacío conserva la puntuación automática.'}</div>
      </div>`).join('')}`;
    }).join('');
  }

  function renderFundingInterests(detail) {
    const total = Number(detail.financialSummary?.totalCost || 0);
    const pending = Number(detail.financialSummary?.requestPendingAmount || 0);
    if (!(detail.interests || []).length) return '<p class="muted">Todavía no se han recibido intereses.</p>';
    const actions = [
      ['in_review', 'Pasar a En revisión'], ['additional_information_requested', 'Solicitar información'],
      ['contact_authorized', 'Autorizar contacto'], ['in_negotiation', 'Marcar en negociación'],
      ['accepted', 'Marcar como aceptado'], ['rejected', 'Marcar como rechazado'], ['closed', 'Marcar como cerrado']
    ];
    return detail.interests.map(item => {
      const costPct = total ? Number(item.amount || 0) / total * 100 : 0;
      const pendingPct = pending ? Number(item.amount || 0) / pending * 100 : 0;
      const isPending = item.notificationPending !== false && !['accepted', 'rejected', 'closed'].includes(item.status);
      return `<article class="funding-interest${isPending ? ' is-pending' : ''}" data-interest-id="${escapeHtml(item._id)}">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;"><strong>${escapeHtml(item.bankName || item.bankTenantKey || 'Banco')}</strong><span class="badge">${escapeHtml(interestStatusLabel(item.status))}</span></div>
        <div class="funding-list-metrics">
          ${fundingMetric('Fecha', new Date(item.createdAt).toLocaleString('es-ES'))}
          ${fundingMetric('Importe', fundingMoney(item.amount))}
          ${fundingMetric('% sobre coste total', `${costPct.toFixed(2)}%`)}
          ${fundingMetric('% sobre pendiente solicitado', pending ? `${pendingPct.toFixed(2)}%` : 'Sin pendiente')}
          ${fundingMetric('Responsable', item.responsiblePerson || 'No indicado')}
          ${fundingMetric('Contacto interno', item.internalContact || 'No indicado')}
        </div>
        <p><b>Comentario:</b> ${escapeHtml(item.comment || 'Sin comentario')}</p>
        <p class="small muted">Aviso: ${isPending ? 'pendiente de revisión' : `revisado${item.notificationReviewedAt ? ` el ${new Date(item.notificationReviewedAt).toLocaleString('es-ES')}` : ''}`}</p>
        <div class="funding-actions">
          ${isPending ? `<button class="btn small" type="button" data-interest-reviewed="${escapeHtml(item._id)}">Marcar como revisado</button>` : ''}
          ${actions.map(([status, label]) => `<button class="btn ghost small" type="button" data-interest-status="${status}" data-interest-id="${escapeHtml(item._id)}" ${item.status === status ? 'disabled' : ''}>${label}</button>`).join('')}
        </div>
      </article>`;
    }).join('');
  }

  function renderFundingDossier(detail) {
    const f = detail.funding || {};
    const s = detail.financialSummary || {};
    const market = f.marketAnalysis || {};
    const canEditRequest = roleL === 'admin';
    const finalScoreLabel = f.finalScore == null ? 'Pendiente' : `${Number(f.finalScore).toFixed(1)} / 100`;
    const declaredStatus = value => value === true ? ['Cumplido', '#166534', '#f0fdf4'] : value === false ? ['No cumplido', '#991b1b', '#fef2f2'] : ['No informado', '#475569', '#f8fafc'];
    const renderDeclaredChecks = (title, assessment, definitions) => `<section class="funding-section"><h3>${title}</h3><p class="small muted">Información declarada por el creador del proyecto. No constituye la valoración final de Bank73.</p><div class="funding-checks">${definitions.map(([key, label]) => { const [status, color, background] = declaredStatus(assessment?.[key]); return `<div style="display:flex;justify-content:space-between;gap:12px;padding:9px 11px;border:1px solid #e2e8f0;border-radius:10px;background:${background};"><span>${escapeHtml(label)}</span><strong style="color:${color};white-space:nowrap;">${status}</strong></div>`; }).join('')}</div></section>`;
    const legalChecks = [['landOwned','Terreno en propiedad'],['purchaseOptionOrPromise','Opción o promesa de compraventa'],['titleVerified','Titularidad verificada'],['relevantEncumbrances','Cargas relevantes'],['zoningApproved','Uso de suelo aprobado'],['licensesRequested','Licencias solicitadas'],['licensesApproved','Licencias aprobadas'],['legalOpinionAttached','Dictamen jurídico adjunto']];
    const technicalChecks = [['conceptualProject','Proyecto conceptual'],['preliminaryDesign','Anteproyecto'],['approvedPlans','Planos aprobados'],['executiveProject','Proyecto ejecutivo'],['constructionBudget','Presupuesto de construcción'],['contractorDefined','Constructora definida'],['technicalOpinionAttached','Dictamen técnico adjunto']];
    const phases = Array.isArray(detail.project.financePhases) ? detail.project.financePhases : [];
    const phasesHtml = `<section class="funding-section"><h3>Bancos seleccionados por fase</h3><p class="small muted">Información declarada para la solicitud. No crea asignaciones, tenants ni permisos.</p><div style="display:grid;gap:10px;">${phases.length ? phases.map((phase, index) => { const cost = Number(phase.financialConditions?.phaseTotal || (phase.planUses || []).reduce((sum, item) => sum + Number(item.amount || 0), 0)); const banks = Array.isArray(phase.financierBanks) ? phase.financierBanks.filter(Boolean) : []; return `<div style="display:grid;grid-template-columns:minmax(140px,1fr) minmax(140px,1fr) minmax(200px,2fr);gap:12px;padding:11px;border:1px solid #e2e8f0;border-radius:10px;"><strong>${escapeHtml(phase.name || `Fase ${index + 1}`)}</strong><span>Coste total: ${fundingMoney(cost)}</span><span>Bancos seleccionados: ${banks.length ? banks.map(escapeHtml).join(', ') : 'Por definir'}</span></div>`; }).join('') : '<span class="muted">No hay fases informadas.</span>'}</div></section>`;
    fundingAdminDetail.innerHTML = `<div class="funding-dossier" data-funding-project="${escapeHtml(detail.project._id)}">
      <div class="funding-dossier-head"><div><button class="btn ghost small" type="button" data-funding-back>← Volver al listado</button><h2>${escapeHtml(detail.project.name || 'Expediente')}</h2><p class="muted">${escapeHtml(detail.project.projectType || '')} · ${escapeHtml(detail.project.location || '')}</p></div></div>
      <section class="funding-section"><h3>Resumen financiero</h3><div class="funding-list-metrics">
        ${fundingMetric('Coste total', fundingMoney(s.totalCost))}${fundingMetric('Aporte del promotor', fundingMoney(s.promoterContribution))}${fundingMetric('Otras fuentes', fundingMoney(s.otherSources))}${fundingMetric('Financiación bancaria aprobada', fundingMoney(s.approvedBankFinancing))}${fundingMetric('Financiación desembolsada', fundingMoney(s.disbursedAmount))}${fundingMetric('Fondos asegurados', fundingMoney(s.securedRequestAmount))}${fundingMetric('Monto solicitado', fundingMoney(s.requestedAmount))}${fundingMetric('Pendiente de la solicitud', fundingMoney(s.requestPendingAmount))}${fundingMetric('Porcentaje cubierto', `${Number(s.requestCoveredPct || 0).toFixed(2)}%`)}
      </div><div class="funding-form-grid" style="margin-top:14px;"><label>Monto solicitado<input id="fundingDossierRequested" type="number" min="0" step="any" value="${Number(s.requestedAmount || 0)}" ${canEditRequest ? '' : 'readonly'}></label><label>Fondos ya asegurados para esta solicitud<input id="fundingDossierSecured" type="number" min="0" step="any" value="${Number(s.securedRequestAmount || 0)}" ${canEditRequest ? '' : 'readonly'}></label></div>${canEditRequest ? '<div class="funding-actions"><button class="btn small" type="button" data-save-funding-request>Actualizar solicitud</button></div>' : ''}</section>
      ${renderDeclaredChecks('Comprobaciones jurídicas declaradas', detail.project.legalData?.assessment, legalChecks)}
      ${renderDeclaredChecks('Comprobaciones técnicas declaradas', detail.project.technicalData?.assessment, technicalChecks)}
      ${phasesHtml}
      <section class="funding-section"><h3>Scoring</h3><div class="funding-list-metrics"><div class="funding-metric"><span>Scoring final</span><strong>${escapeHtml(finalScoreLabel)}</strong></div><div class="funding-metric"><span>Scoring automático</span><strong>${Number(f.automaticScore || 0).toFixed(1)} / 100</strong></div></div><div class="funding-form-grid" style="margin:14px 0 18px;"><label>Puntuación final<input id="fundingFinalScore" type="number" min="0" max="100" step="any" value="${f.finalScore == null ? '' : Number(f.finalScore)}" placeholder="Pendiente"></label></div><h4>Datos procedentes del perfil del promotor</h4>${renderPromoterProfile(detail.promoter || {})}${renderFundingScore(detail)}
        <div class="funding-form-grid" style="margin-top:16px;"><label class="wide">Valoración de mercado<textarea id="fundingMarketAssessment" rows="3">${escapeHtml(f.marketAssessment || '')}</textarea></label><label class="wide">Comentarios internos<textarea id="fundingInternalComments" rows="3">${escapeHtml(f.internalComments || '')}</textarea></label></div>
        <h4>Análisis de mercado</h4><div class="funding-form-grid" data-funding-market-form><label>Ingreso mensual medio estimado del hogar objetivo<input type="number" min="0" step="any" data-market-field="targetHouseholdMonthlyIncome" value="${Number(market.targetHouseholdMonthlyIncome || 0)}"></label><label>Precio medio de venta del proyecto<input type="number" readonly value="${Number(detail.derivedAverageSalePrice || 0)}"></label><label>Cuota hipotecaria mensual estimada<input type="number" min="0" step="any" data-market-field="estimatedMonthlyMortgagePayment" value="${Number(market.estimatedMonthlyMortgagePayment || 0)}"></label><label>Ratio cuota/ingresos (%)<input type="number" readonly data-market-field="paymentToIncomeRatio" value="${Number(market.paymentToIncomeRatio || 0).toFixed(2)}"></label><label>Precio medio de proyectos comparables<input type="number" min="0" step="any" data-market-field="comparableProjectsAveragePrice" value="${Number(market.comparableProjectsAveragePrice || 0)}"></label><label>Velocidad de venta estimada<input data-market-field="estimatedSalesVelocity" value="${escapeHtml(market.estimatedSalesVelocity || '')}"></label><label>Fuente de los datos<input data-market-field="dataSource" value="${escapeHtml(market.dataSource || '')}"></label><label>Fecha de referencia<input type="date" data-market-field="referenceDate" value="${market.referenceDate ? escapeHtml(String(market.referenceDate).slice(0, 10)) : ''}"></label><label>Puntuación de mercado<input type="number" min="0" max="100" step="any" data-market-field="marketScore" value="${Number(market.marketScore || 0)}"></label><label class="wide">Comentario del analista<textarea rows="3" data-market-field="analystComment">${escapeHtml(market.analystComment || '')}</textarea></label></div>
        <div class="funding-actions"><button class="btn small" type="button" data-save-funding-score>Guardar scoring y análisis</button><button class="btn ghost small" type="button" data-recalculate-funding-score>Recalcular scoring automático</button></div>
      </section>
    </div>`;
  }

  async function openFundingDossier(projectId) {
    activeFundingProjectId = projectId;
    setFundingAdminMessage('Cargando expediente…');
    try {
      let detail = await API.get(`/api/funding/admin/${encodeURIComponent(projectId)}`);
      if (!detail.funding?.scoreBreakdown?.length) {
        await API.post(`/api/funding/admin/${encodeURIComponent(projectId)}/recalculate`, {});
        detail = await API.get(`/api/funding/admin/${encodeURIComponent(projectId)}`);
      }
      fundingAdminList.style.display = 'none';
      fundingAdminDetail.style.display = '';
      renderFundingDossier(detail);
      setFundingAdminMessage();
      fundingAdminDetail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { setFundingAdminMessage(err.message || String(err), 'error'); }
  }

  async function reloadFundingDossier(message = '') {
    const id = activeFundingProjectId;
    await loadFundingAdmin();
    if (id) await openFundingDossier(id);
    if (message) setFundingAdminMessage(message, 'success');
  }

  fundingAdminList?.addEventListener('click', ev => {
    const button = ev.target.closest('[data-funding-open]');
    if (button) openFundingDossier(button.dataset.fundingOpen);
  });

  fundingAdminDetail?.addEventListener('input', ev => {
    if (!ev.target.matches('[data-market-field="targetHouseholdMonthlyIncome"], [data-market-field="estimatedMonthlyMortgagePayment"]')) return;
    const form = ev.target.closest('[data-funding-market-form]');
    const income = Number(form?.querySelector('[data-market-field="targetHouseholdMonthlyIncome"]')?.value) || 0;
    const payment = Number(form?.querySelector('[data-market-field="estimatedMonthlyMortgagePayment"]')?.value) || 0;
    const ratioInput = form?.querySelector('[data-market-field="paymentToIncomeRatio"]');
    if (ratioInput) ratioInput.value = income ? (payment / income * 100).toFixed(2) : '0.00';
  });

  fundingAdminDetail?.addEventListener('change', ev => {
    if (!ev.target.matches('[name="fundingTenantMode"]')) return;
    const root = ev.target.closest('[data-funding-project]');
    const picker = root?.querySelector('[data-funding-tenant-picker]');
    if (picker) picker.style.display = ev.target.value === 'selected' ? '' : 'none';
  });

  function collectFundingPublication(root) {
    const tenantMode = root.querySelector('[name="fundingTenantMode"]:checked')?.value || 'all';
    const visibleToTenantKeys = tenantMode === 'selected'
      ? Array.from(root.querySelector('[data-public-tenant-select]')?.selectedOptions || []).map(option => option.value)
      : [];
    if (tenantMode === 'selected' && !visibleToTenantKeys.length) throw new Error('Selecciona al menos un banco o cambia el acceso a “Todos los bancos”.');
    const payload = {
      status: root.querySelector('#fundingStatus')?.value,
      isVisibleToBanks: !!root.querySelector('#fundingVisible')?.checked,
      visibilityMode: tenantMode === 'selected' ? 'selected_tenants' : 'all_banks',
      publicConclusions: root.querySelector('#fundingPublicConclusions')?.value || '',
      visibleToTenantKeys,
      publicFields: Array.from(root.querySelectorAll('[data-public-field]:checked')).map(input => input.value),
      publicDocumentIds: Array.from(root.querySelectorAll('[data-public-document]:checked')).map(input => input.value)
    };
    const finalScore = root.querySelector('#fundingFinalScore')?.value;
    const fundingDeadline = root.querySelector('#fundingDossierDeadline')?.value;
    if (finalScore !== undefined && finalScore !== '') payload.finalScore = Number(finalScore);
    if (fundingDeadline) payload.fundingDeadline = fundingDeadline;
    return payload;
  }

  function validateFundingPublication(root) {
    const missing = [];
    const finalScore = root.querySelector('#fundingFinalScore')?.value;
    const fundingDeadline = root.querySelector('#fundingDossierDeadline')?.value;
    const requestedAmount = Number(root.querySelector('#fundingDossierRequested')?.value) || 0;
    if (!requestedAmount) missing.push('monto solicitado');
    if (finalScore === undefined || finalScore === '') missing.push('scoring final');
    if (!fundingDeadline) missing.push('fecha límite de financiación');
    const tenantMode = root.querySelector('[name="fundingTenantMode"]:checked')?.value || 'all';
    const selectedTenants = Array.from(root.querySelector('[data-public-tenant-select]')?.selectedOptions || []);
    if (tenantMode === 'selected' && !selectedTenants.length) missing.push('al menos un tenant bancario');
    if (missing.length) throw new Error(`No se puede publicar. Falta: ${missing.join(', ')}.`);
  }

  function setFundingPublicationMessage(root, message = '', type = '') {
    const target = root?.querySelector('[data-funding-publication-message]');
    if (!target) return;
    target.textContent = message;
    target.className = `msg${type ? ` ${type}` : ''}`;
    target.style.display = message ? '' : 'none';
    if (message) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  fundingAdminDetail?.addEventListener('click', async ev => {
    const root = ev.target.closest('[data-funding-project]');
    const projectId = root?.dataset.fundingProject;
    if (ev.target.closest('[data-funding-back]')) return loadFundingAdmin();
    if (!projectId) return;
    const button = ev.target.closest('button');
    if (!button) return;
    const preset = button.dataset.publicPreset;
    if (preset) {
      const summary = new Set(['description', 'location', 'housingModels', 'financialSummary', 'score', 'conclusions']);
      const extended = new Set(['description', 'images', 'location', 'housingModels', 'units', 'prices', 'phases', 'financialSummary', 'score', 'conclusions']);
      const selected = preset === 'summary' ? summary : preset === 'extended' ? extended : new Set();
      root.querySelectorAll('[data-public-field]').forEach(input => { input.checked = selected.has(input.value); });
      return;
    }
    button.disabled = true;
    setFundingAdminMessage();
    setFundingPublicationMessage(root);
    try {
      if (button.matches('[data-save-funding-request]')) {
        await API.patch(`/api/funding/admin/${encodeURIComponent(projectId)}`, {
          requestedAmount: Number(root.querySelector('#fundingDossierRequested')?.value) || 0,
          securedRequestAmount: Number(root.querySelector('#fundingDossierSecured')?.value) || 0,
          fundingDeadline: root.querySelector('#fundingDossierDeadline')?.value || ''
        });
        return reloadFundingDossier('Solicitud actualizada.');
      }
      if (button.matches('[data-recalculate-funding-score]')) {
        await API.post(`/api/funding/admin/${encodeURIComponent(projectId)}/recalculate`, {});
        return reloadFundingDossier('Scoring automático recalculado.');
      }
      if (button.matches('[data-save-funding-score]')) {
        const marketForm = root.querySelector('[data-funding-market-form]');
        const marketValue = key => marketForm?.querySelector(`[data-market-field="${key}"]`)?.value ?? '';
        const scoreBreakdown = Array.from(root.querySelectorAll('[data-score-key]:not(:disabled)')).map(input => ({ key: input.dataset.scoreKey, manualScore: input.value === '' ? null : Number(input.value) }));
        const scoringPayload = {
          marketAssessment: root.querySelector('#fundingMarketAssessment')?.value || '',
          internalComments: root.querySelector('#fundingInternalComments')?.value || '',
          scoreBreakdown,
          marketAnalysis: {
            targetHouseholdMonthlyIncome: marketValue('targetHouseholdMonthlyIncome'), estimatedMonthlyMortgagePayment: marketValue('estimatedMonthlyMortgagePayment'),
            comparableProjectsAveragePrice: marketValue('comparableProjectsAveragePrice'), estimatedSalesVelocity: marketValue('estimatedSalesVelocity'),
            dataSource: marketValue('dataSource'), referenceDate: marketValue('referenceDate'), marketScore: marketValue('marketScore'), analystComment: marketValue('analystComment')
          }
        };
        const finalScoreValue = root.querySelector('#fundingFinalScore')?.value;
        if (finalScoreValue !== undefined && finalScoreValue !== '') scoringPayload.finalScore = Number(finalScoreValue);
        await API.patch(`/api/funding/admin/${encodeURIComponent(projectId)}`, scoringPayload);
        return reloadFundingDossier('Scoring y análisis guardados.');
      }
      if (button.matches('[data-save-funding-publication]')) {
        const payload = collectFundingPublication(root);
        const wasPublished = root.dataset.fundingPublished === '1';
        if (payload.isVisibleToBanks && !wasPublished) {
          validateFundingPublication(root);
          payload.publicationAction = 'publish';
        } else if (!payload.isVisibleToBanks && wasPublished) {
          payload.publicationAction = 'withdraw';
        }
        await API.patch(`/api/funding/admin/${encodeURIComponent(projectId)}`, payload);
        return reloadFundingDossier(payload.publicationAction === 'publish' ? 'Oportunidad publicada correctamente en el marketplace.' : payload.publicationAction === 'withdraw' ? 'Oportunidad retirada del marketplace.' : 'Configuración de publicación guardada.');
      }
      if (button.matches('[data-funding-publish]')) {
        validateFundingPublication(root);
        await API.patch(`/api/funding/admin/${encodeURIComponent(projectId)}`, {
          ...collectFundingPublication(root),
          publicationAction: 'publish'
        });
        return reloadFundingDossier('Oportunidad publicada correctamente en el marketplace.');
      }
      const quickStatus = button.dataset.fundingQuickStatus;
      if (quickStatus) {
        const payload = { status: quickStatus };
        if (quickStatus === 'published') payload.isVisibleToBanks = true;
        await API.patch(`/api/funding/admin/${encodeURIComponent(projectId)}`, payload);
        return reloadFundingDossier(quickStatus === 'published' ? 'Oportunidad publicada.' : 'Estado actualizado.');
      }
      if (button.matches('[data-funding-withdraw]')) {
        await API.patch(`/api/funding/admin/${encodeURIComponent(projectId)}`, {
          ...collectFundingPublication(root),
          publicationAction: 'withdraw'
        });
        return reloadFundingDossier('Oportunidad retirada del marketplace.');
      }
      const reviewedId = button.dataset.interestReviewed;
      if (reviewedId) {
        await API.patch(`/api/funding/admin/interests/${encodeURIComponent(reviewedId)}`, { markReviewed: true });
        return reloadFundingDossier('Interés marcado como revisado.');
      }
      const interestStatus = button.dataset.interestStatus;
      const interestId = button.dataset.interestId;
      if (interestStatus && interestId) {
        await API.patch(`/api/funding/admin/interests/${encodeURIComponent(interestId)}`, { status: interestStatus });
        return reloadFundingDossier('Estado del interés actualizado.');
      }
    } catch (err) {
      setFundingAdminMessage(err.message || String(err), 'error');
      setFundingPublicationMessage(root, err.message || String(err), 'error');
      button.disabled = false;
    }
  });

  // Proveedores
  refreshProvidersBtn?.addEventListener('click', loadProviders);
  clearProviderFormBtn?.addEventListener('click', resetProviderForm);
  providerStage?.addEventListener('change', () => updateProviderServiceOptions());
  providersSearch?.addEventListener('input', renderProvidersAdmin);
  providersStatusFilter?.addEventListener('change', renderProvidersAdmin);
  providersModuleToggle?.addEventListener('change', async () => {
    const next = providersModuleToggle.checked;
    providersModuleToggle.disabled = true;
    try {
      const res = await apiUpdateProvidersModuleSettings(next);
      providersModuleEnabled = res.enabled !== false;
      renderProvidersModuleToggle();
    } catch (err) {
      providersModuleToggle.checked = providersModuleEnabled;
      alert(err.message || 'No se pudo actualizar la visibilidad del módulo.');
    } finally {
      providersModuleToggle.disabled = false;
    }
  });
  fundingModuleToggle?.addEventListener('change', async () => {
    const next = fundingModuleToggle.checked;
    fundingModuleToggle.disabled = true;
    try {
      const res = await apiUpdateFundingModuleSettings(next);
      fundingModuleEnabled = res.enabled === true;
      applyFundingModuleVisibility();
      if (fundingModuleEnabled) await loadFundingAdmin();
    } catch (error) {
      renderFundingModuleToggle();
      if (fundingModuleStatus) {
        fundingModuleStatus.textContent = error.message || 'No se pudo guardar la configuración';
        fundingModuleStatus.style.color = '#fca5a5';
      }
    } finally {
      fundingModuleToggle.disabled = false;
    }
  });
  providerForm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const submit = document.getElementById('providerSubmit');
    if (submit) submit.disabled = true;
    try {
      const payload = providerFormPayload();
      if (!payload.commercialName) {
        alert('Indica el nombre comercial.');
        return;
      }
      payload.logoUrl = await readProviderLogoFile();
      await apiSaveProvider(payload);
      resetProviderForm();
      await loadProviders();
    } catch (err) {
      alert(err.message || 'No se pudo guardar el proveedor.');
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  openActivityBtn?.addEventListener('click', async () => {
    if (!activityCard) return;
    const isOpen = activityCard.style.display !== 'none';
    if (isOpen) {
      activityCard.style.display = 'none';
      openActivityBtn.textContent = 'Actividad';
      return;
    }

    activityCard.style.display = '';
    openActivityBtn.textContent = 'Ocultar actividad';
    activityCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    auditPage = 1;
    await loadAuditLogs();
  });

  hideActivityBtn?.addEventListener('click', () => {
    if (activityCard) activityCard.style.display = 'none';
    if (openActivityBtn) openActivityBtn.textContent = 'Actividad';
  });

  refreshAuditLogsBtn?.addEventListener('click', loadAuditLogs);
  auditActionFilter?.addEventListener('change', () => {
    auditPage = 1;
    loadAuditLogs();
  });
  auditStatusFilter?.addEventListener('change', () => {
    auditPage = 1;
    loadAuditLogs();
  });

  let auditSearchTO = null;
  auditSearch?.addEventListener('input', () => {
    clearTimeout(auditSearchTO);
    auditSearchTO = setTimeout(() => {
      auditPage = 1;
      loadAuditLogs();
    }, 250);
  });

  auditPrev?.addEventListener('click', () => {
    if (auditPage <= 1) return;
    auditPage -= 1;
    loadAuditLogs();
  });
  auditNext?.addEventListener('click', () => {
    const maxPage = Math.max(1, Math.ceil(auditLastTotal / auditLimit));
    if (auditPage >= maxPage) return;
    auditPage += 1;
    loadAuditLogs();
  });

  // Delegación de eventos global
  refreshTenantsBtn?.addEventListener('click', loadTenants);
  tenantsTbody?.addEventListener('click', async (e) => {
    const usersBtn = e.target.closest?.('button[data-tenant-users]');
    const projectsBtn = e.target.closest?.('button[data-tenant-projects]');
    const isolationBtn = e.target.closest?.('button[data-tenant-isolation]');
    const exportBtn = e.target.closest?.('button[data-tenant-export]');
    const deleteBtn = e.target.closest?.('button[data-tenant-delete]');
    const btn = usersBtn || projectsBtn || isolationBtn || exportBtn || deleteBtn;
    if (!btn) return;
    if (btn.disabled) return;

    const tenantKey =
      usersBtn?.getAttribute('data-tenant-users') ||
      projectsBtn?.getAttribute('data-tenant-projects') ||
      isolationBtn?.getAttribute('data-tenant-isolation') ||
      exportBtn?.getAttribute('data-tenant-export') ||
      deleteBtn?.getAttribute('data-tenant-delete');

    if (deleteBtn) {
      if (tenantKey === 'bancodemo') return;
      const pin = prompt(`PIN para eliminar tenant ${tenantKey}`);
      if (pin === null) return;
      btn.disabled = true;
      try {
        await apiDeleteTenant(tenantKey, pin);
        if (tenantMsg) {
          tenantMsg.textContent = `Tenant ${tenantKey} eliminado.`;
          tenantMsg.style.color = '';
        }
        if (tenantDetailTitle) tenantDetailTitle.textContent = 'Detalle';
        if (tenantDetail) {
          tenantDetail.classList.add('muted');
          tenantDetail.textContent = 'Selecciona una accion para ver usuarios, proyectos o comprobar aislamiento.';
        }
        await loadTenants();
      } catch (err) {
        if (tenantMsg) {
          tenantMsg.textContent = err.message || 'No se pudo eliminar el tenant';
          tenantMsg.style.color = 'salmon';
        } else {
          alert(err.message || 'No se pudo eliminar el tenant');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    btn.disabled = true;
    try {
      if (usersBtn) {
        const payload = await apiGetTenantUsers(tenantKey);
        renderTenantUsersDetail(tenantKey, payload.users || []);
      } else if (projectsBtn) {
        const payload = await apiGetTenantProjects(tenantKey);
        renderTenantProjectsDetail(tenantKey, payload.projects || []);
      } else if (isolationBtn) {
        const payload = await apiCheckTenantIsolation(tenantKey);
        renderTenantIsolationDetail(payload);
      } else if (exportBtn) {
        await downloadTenantExport(tenantKey);
        if (tenantMsg) {
          tenantMsg.textContent = `Exportacion JSON generada para ${tenantKey}.`;
          tenantMsg.style.color = '';
        }
      }
    } catch (err) {
      if (tenantMsg) {
        tenantMsg.textContent = err.message || 'Error en accion multi-tenant';
        tenantMsg.style.color = 'salmon';
      } else {
        alert(err.message || 'Error en accion multi-tenant');
      }
    } finally {
      btn.disabled = false;
    }
  });

  document.addEventListener('click', async (e) => {
    const providerEditBtn = e.target.closest?.('button[data-provider-edit]');
    if (providerEditBtn) {
      const id = providerEditBtn.getAttribute('data-provider-edit');
      const provider = providersCache.find(item => String(item._id) === String(id));
      if (provider) fillProviderForm(provider);
      return;
    }

    const providerActiveBtn = e.target.closest?.('button[data-provider-active]');
    if (providerActiveBtn) {
      const id = providerActiveBtn.getAttribute('data-provider-active');
      const isActive = providerActiveBtn.getAttribute('data-active') === 'true';
      providerActiveBtn.disabled = true;
      try {
        await apiSetProviderActive(id, isActive);
        await loadProviders();
      } catch (err) {
        providerActiveBtn.disabled = false;
        alert(err.message || 'No se pudo cambiar el estado del proveedor.');
      }
      return;
    }

    const providerRequestsBtn = e.target.closest?.('button[data-provider-requests]');
    if (providerRequestsBtn) {
      const id = providerRequestsBtn.getAttribute('data-provider-requests');
      openProviderRequestsFor = openProviderRequestsFor === id ? '' : id;
      renderProvidersAdmin();
      return;
    }

    const providerRequestReviewedBtn = e.target.closest?.('button[data-provider-request-reviewed]');
    if (providerRequestReviewedBtn) {
      const requestId = providerRequestReviewedBtn.getAttribute('data-provider-request-reviewed');
      providerRequestReviewedBtn.disabled = true;
      try {
        await apiMarkProviderRequestReviewed(requestId);
        await loadProviders();
      } catch (err) {
        providerRequestReviewedBtn.disabled = false;
        alert(err.message || 'No se pudo marcar la solicitud como revisada.');
      }
      return;
    }

    const providerReviewedAllBtn = e.target.closest?.('button[data-provider-reviewed-all]');
    if (providerReviewedAllBtn) {
      const providerId = providerReviewedAllBtn.getAttribute('data-provider-reviewed-all');
      if (!confirm('¿Marcar todas las solicitudes pendientes de este proveedor como atendidas?')) return;
      providerReviewedAllBtn.disabled = true;
      try {
        await apiMarkProviderRequestsReviewed(providerId);
        openProviderRequestsFor = '';
        await loadProviders();
      } catch (err) {
        providerReviewedAllBtn.disabled = false;
        alert(err.message || 'No se pudieron marcar las solicitudes como atendidas.');
      }
      return;
    }

    const providerDeleteBtn = e.target.closest?.('button[data-provider-delete]');
    if (providerDeleteBtn) {
      const id = providerDeleteBtn.getAttribute('data-provider-delete');
      if (!confirm('¿Seguro que deseas eliminar este proveedor?')) return;
      providerDeleteBtn.disabled = true;
      try {
        await apiDeleteProvider(id);
        resetProviderForm();
        await loadProviders();
      } catch (err) {
        providerDeleteBtn.disabled = false;
        alert(err.message || 'No se pudo eliminar el proveedor.');
      }
      return;
    }

    const promoterProfileBtn = e.target.closest?.('button[data-user-promoter-profile]');
    if (promoterProfileBtn) {
      const id = promoterProfileBtn.getAttribute('data-user-promoter-profile');
      let user = usersCache.find(u => String(u._id) === String(id));
      if (!user) {
        const all = await apiGetUsers();
        usersCache = all;
        user = usersCache.find(u => String(u._id) === String(id));
      }
      if (!user) return alert('Usuario no encontrado');
      openPromoterProfileModal(user);
      return;
    }

    const tenantsRemoveBtn = e.target.closest?.('button[data-user-tenants-remove]');
    if (tenantsRemoveBtn) {
      const picker = tenantsRemoveBtn.closest('[data-user-tenants-picker]');
      const id = picker?.getAttribute('data-user-tenants-picker');
      tenantsRemoveBtn.closest('[data-bank-key]')?.remove();
      if (id) await autoSaveUserTenants(id);
      return;
    }

    // ---- Usuarios: aprobar ----
    const approveBtn = e.target.closest?.('button.approve');
    if (approveBtn) {
      const id = approveBtn.getAttribute('data-id');
      const row = approveBtn.closest('tr');
      const sel = row?.querySelector('select.role-inline');
      const role = (sel?.value || roleSelectDefault?.value || '').trim();
      approveBtn.disabled = true;
      try {
        await apiApproveUser(id, role || undefined);
        row?.remove();
        loadUsers();
      } catch (err) {
        approveBtn.disabled = false;
        alert(err.message || 'No se pudo aprobar');
      }
      return;
    }

    // ---- Usuarios: bloquear/desbloquear ----
    const blockBtn = e.target.closest?.('button[data-action="block"]');
    if (blockBtn) {
      const id = blockBtn.getAttribute('data-id');
      const isBlocked = String(blockBtn.getAttribute('data-status') || '').toLowerCase() === 'blocked' ||
        blockBtn.textContent.trim().toLowerCase() === 'desbloquear';
      blockBtn.disabled = true;
      try {
        if (isBlocked) await apiUnblockUser(id);
        else await apiBlockUser(id);
        loadPendingUsers();
        loadUsers();
      } catch (err) {
        blockBtn.disabled = false;
        alert(err.message || 'No se pudo bloquear/desbloquear');
      }
      return;
    }

    // ---- Usuarios: eliminar ----
    const delBtn = e.target.closest?.('button[data-action="delete"]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-id');
      if (!confirm('¿Seguro que deseas eliminar este usuario?')) return;
      delBtn.disabled = true;
      try {
        await apiDeleteUser(id);
        delBtn.closest('tr')?.remove();
        loadPendingUsers();
        loadUsers();
      } catch (err) {
        delBtn.disabled = false;
        alert(err.message || 'No se pudo eliminar');
      }
      return;
    }

    // ---- Proyectos: aprobar ----
const pApprove = e.target.closest?.('button[data-project-approve]');
if (pApprove) {
  const id = pApprove.getAttribute('data-project-approve');
  pApprove.disabled = true;
  try {
    await apiApproveProject(id);
    const row = pApprove.closest('tr');
    if (allProjectsTbody && allProjectsTbody.contains(row)) {
      // venía de la lista completa -> refrescamos esa lista
      await loadAllProjects();
    } else {
      // venía de "pendientes" -> quitamos la fila
      row?.remove();
    }
  } catch (err) {
    pApprove.disabled = false;
    alert(err.message || 'No se pudo aprobar el proyecto');
  }
  return;
}

// ---- Proyectos: rechazar ----
const pReject = e.target.closest?.('button[data-project-reject]');
if (pReject) {
  const id = pReject.getAttribute('data-project-reject');
  pReject.disabled = true;
  try {
    await apiRejectProject(id);
    const row = pReject.closest('tr');
    if (allProjectsTbody && allProjectsTbody.contains(row)) {
      await loadAllProjects();
    } else {
      row?.remove();
    }
  } catch (err) {
    pReject.disabled = false;
    alert(err.message || 'No se pudo rechazar el proyecto');
  }
  return;
}

// ---- Proyectos: abrir modal de edición ----
const pEdit = e.target.closest?.('button[data-project-edit]');
if (pEdit) {
  const id = pEdit.getAttribute('data-project-edit');
  try {
    ensureEditModal();
    const proj = await xfetch(`/api/projects/${id}`);
    const modal = document.getElementById('editProjectModal');
    modal.dataset.projectId = id;
    document.getElementById('editProjName').value = proj.name || '';
    document.getElementById('editProjDesc').value = proj.description || '';
    document.getElementById('editProjType').value = proj.projectType || proj.tipoProyecto || '';
    document.getElementById('editProjLocation').value = proj.location || proj.address || '';
    document.getElementById('editProjProvince').value = proj.province || '';
    document.getElementById('editProjDistrict').value = proj.district || '';
    document.getElementById('editProjCorregimiento').value = proj.corregimiento || '';
    document.getElementById('editProjCity').value = proj.city || '';
    document.getElementById('editProjPlaceId').value = proj.googlePlaceId || '';
    document.getElementById('editProjLat').value = proj.coordinates?.lat === null || proj.coordinates?.lat === undefined ? '' : String(proj.coordinates.lat);
    document.getElementById('editProjLng').value = proj.coordinates?.lng === null || proj.coordinates?.lng === undefined ? '' : String(proj.coordinates.lng);
    const legal = proj.legalData || {};
    modal.dataset.legalAssessment = JSON.stringify(legal.assessment || {});
    modal.dataset.promoterEntryMode = legal.promoterEntryMode || (proj.assignedPromoters?.length ? 'registered' : 'manual');
    modal.dataset.promoterCompanyId = legal.promoterCompanyId || '';
    document.getElementById('ep-ld-promoterName').value = legal.promoterName || '';
    document.getElementById('ep-ld-promoterLegalName').value = legal.promoterLegalName || '';
    document.getElementById('ep-ld-promoterRuc').value = legal.promoterRuc || '';
    document.getElementById('ep-ld-interimBank').value = legal.interimBank || '';
    document.getElementById('ep-ld-guaranteeType').value = legal.guaranteeType || (legal.trustApplies ? 'trust' : '');
    document.getElementById('ep-ld-trustName').value = legal.trustName || '';
    document.getElementById('ep-ld-trustNameLabel').hidden = (legal.guaranteeType || (legal.trustApplies ? 'trust' : '')) !== 'trust';
    document.getElementById('ep-boardMembers').innerHTML = (legal.boardMembers || []).map(item => dashboardRepeatRow('board', item)).join('');
    document.getElementById('ep-shareholders').innerHTML = (legal.shareholders || []).map(item => dashboardRepeatRow('shareholder', item)).join('');
    await loadEditProjectCompanies(proj, legal);

    modal.style.display = 'flex';
    await initializeEditProjectMap(proj);
  } catch (err) {
    alert(err.message || 'No se pudo abrir el editor');
  }
  return;
}

// === Editar proyecto (incluye KPIs iniciales) ===
function openProjectEditor() {
  const p = state?.project || {};

  const html = `
    <div class="row w-100">
      <label>Nombre</label>
      <input id="ep-name" class="w-100" value="${p.name || ''}" />
    </div>

    <div class="row w-100">
      <label>Descripción</label>
      <textarea id="ep-desc" class="w-100" rows="4">${p.description || ''}</textarea>
    </div>

    <div class="grid-2" style="margin-top:10px">
      <div>
        <div class="label">KPIs iniciales</div>
        <div class="row w-100">
          <label>Loan aprobado</label>
          <input id="ep-loanApproved" type="number" step="any" value="${p.loanApproved ?? ''}">
        </div>
        <div class="row w-100">
          <label>Desembolsado</label>
          <input id="ep-loanDisbursed" type="number" step="any" value="${p.loanDisbursed ?? ''}">
        </div>
        <div class="row w-100">
          <label>Saldo loan</label>
          <input id="ep-loanBalance" type="number" step="any" value="${p.loanBalance ?? ''}">
        </div>
      </div>

      <div>
        <div class="label" style="visibility:hidden">_</div>
        <div class="row w-100">
          <label>Budget aprobado</label>
          <input id="ep-budgetApproved" type="number" step="any" value="${p.budgetApproved ?? ''}">
        </div>
        <div class="row w-100">
          <label>Gasto</label>
          <input id="ep-budgetSpent" type="number" step="any" value="${p.budgetSpent ?? ''}">
        </div>
        <div class="row w-100">
          <label>Unidades totales</label>
          <input id="ep-unitsTotal" type="number" step="1" value="${p.unitsTotal ?? ''}">
        </div>
        <div class="row w-100">
          <label>Unidades vendidas</label>
          <input id="ep-unitsSold" type="number" step="1" value="${p.unitsSold ?? ''}">
        </div>
      </div>
    </div>
  `;

  openModal('Editar proyecto', html, 'Guardar', async () => {
    const num = (id) => {
      const v = document.getElementById(id)?.value;
      return v === '' || v === null || v === undefined ? null : Number(v);
    };

    const body = {
      name: document.getElementById('ep-name').value.trim(),
      description: document.getElementById('ep-desc').value.trim(),

      // KPIs iniciales
      loanApproved:     num('ep-loanApproved'),
      loanDisbursed:    num('ep-loanDisbursed'),
      loanBalance:      num('ep-loanBalance'),
      budgetApproved:   num('ep-budgetApproved'),
      budgetSpent:      num('ep-budgetSpent'),
      unitsTotal:       num('ep-unitsTotal'),
      unitsSold:        num('ep-unitsSold'),
    };

    // Limpia nulls si tu API no los quiere
    Object.keys(body).forEach(k => body[k] === null && delete body[k]);

    await API.put(`/api/projects/${id}`, body);
    modalBackdrop.style.display = 'none';

    // refresca header, KPIs y resumen
    await loadProject();
    if (typeof loadSummary === 'function') await loadSummary();
  });
}

// Enganche del botón (ajusta el selector al que ya tienes en tu header)
const editProjectBtn =
  document.getElementById('editProjectBtn') ||
  document.querySelector('[data-action="edit-project"]') ||
  document.querySelector('.btn-edit-project');

if (editProjectBtn) editProjectBtn.addEventListener('click', openProjectEditor);


    // ---- Proyectos completos: abrir modal asignación ----
const pAssign = e.target.closest?.('button[data-project-assign]');
if (pAssign && assignModal && assignProjectNameEl) {
  const id = pAssign.getAttribute('data-project-assign');
  const name = pAssign.getAttribute('data-project-name') || '';
  assignModal.dataset.projectId = id;
  assignProjectNameEl.textContent = `Proyecto: ${name}`;

  try {
    // 1) Cargamos el proyecto y los candidatos por rol (todos)
    const [project, candidatesByRoleArr] = await Promise.all([
      xfetch(`/api/projects/${id}`),
      Promise.all(ASSIGNABLE_ROLES.map(r =>
        apiGetAssignees(r).then(users => ({ role: r, users }))
      ))
    ]);

    const candidatesByRole = {};
    candidatesByRoleArr.forEach(({ role, users }) => { candidatesByRole[role] = users || []; });
    renderAssignTeamSuggestion(project.teamSuggestion || {});
    renderAssignCurrentTeam(project, candidatesByRole);

    // 2) Determinar preseleccionados por rol
    // Recomendado backend: project.assignees = { promoter:[ids], commercial:[ids], gerencia:[ids], ... }
    // Fallback (si solo tienes assignedPromoters/assignedCommercials):
    function preselectedFor(role) {
      const ass = project.assignees && project.assignees[role];
      if (Array.isArray(ass)) return ass;

      // Fallback a los antiguos nombres
      if (role === 'promoter' && Array.isArray(project.assignedPromoters)) return project.assignedPromoters;
      if (role === 'commercial' && Array.isArray(project.assignedCommercials)) return project.assignedCommercials;
      if (role === 'bank' && Array.isArray(project.assignedBanks)) return project.assignedBanks;
      return [];
    }

    // 3) Pintar selects dinámicos
    const container = document.getElementById('assignRolesContainer');
    container.innerHTML = '';
    ASSIGNABLE_ROLES.forEach(role => {
      const candidates = candidatesByRole[role] || [];
      const pre = preselectedFor(role);
      container.appendChild(createRoleSelect(role, candidates, pre));
    });

    container.onchange = (event) => {
      if (!event.target?.matches?.('select[data-role]')) return;
      renderAssignCurrentTeam(projectWithCurrentAssignmentSelection(project, container), candidatesByRole);
    };

    assignModal.classList.add('show');
  } catch (err) {
    alert('No se pudo abrir el modal: ' + (err.message || err));
  }
  return;
}


    // ---- Proyectos completos: eliminar ----
    const pDelete = e.target.closest?.('button[data-project-delete]');
    if (pDelete) {
      const id = pDelete.getAttribute('data-project-delete');
      if (!confirm('¿Seguro que quieres eliminar este proyecto? Esta acción no se puede deshacer.')) return;
      pDelete.disabled = true;
      try {
        await apiDeleteProject(id);
        await loadAllProjects();
      } catch (err) {
        pDelete.disabled = false;
        alert(err.message || 'No se pudo eliminar el proyecto');
      }
      return;
    }
  });

  // Cambio de rol inline en listado general (usuarios activos)
  document.addEventListener('change', async (e) => {
    const bankSel = e.target.closest?.('select[data-user-tenants-input]');
    if (bankSel) {
      const id = bankSel.getAttribute('data-user-tenants-input');
      addBankValue(id, bankSel.value || '');
      bankSel.value = '';
      await autoSaveUserTenants(id);
      return;
    }

    const sel = e.target.closest?.('select.role-inline');
    if (!sel) return;
    const id = sel.getAttribute('data-id');
    const newRole = sel.value;
    const row = sel.closest('tr');
    const stBadge = row?.querySelector('.badge');
    if (stBadge && stBadge.textContent?.toLowerCase() === 'pending') return;

    sel.disabled = true;
    try {
      await apiApproveUser(id, newRole || undefined);
      setTimeout(loadUsers, 200);
    } catch (err) {
      alert(err.message || 'No se pudo actualizar el rol');
    } finally {
      sel.disabled = false;
    }
  });

  // Modal asignación: guardar/cerrar (si existe)
  assignCancelBtn?.addEventListener('click', () => assignModal?.classList.remove('show'));
  assignCloseBtn?.addEventListener('click', () => assignModal?.classList.remove('show'));
  assignSaveBtn?.addEventListener('click', async () => {
  if (!assignModal) return;
  const id = assignModal.dataset.projectId;
  if (!id) return;

  // Recoger selecciones por rol
  const container = document.getElementById('assignRolesContainer');
  const selects = Array.from(container.querySelectorAll('select[data-role]'));
  const assignments = {};
  selects.forEach(sel => {
    const role = sel.dataset.role;
    const ids = Array.from(sel.selectedOptions).map(o => o.value);
    assignments[role] = ids;
  });

  try {
    // Opción 1 (recomendada): endpoint genérico con mapa por rol
    await apiAssignProject(id, assignments);
    // Opción 2 (si tu backend aún espera campos "promoters/commercials"):
    // await apiAssignProject(id, assignments, true);

    assignModal.classList.remove('show');
    await loadAllProjects();
    alert('Asignaciones guardadas.');
  } catch (e) {
    alert(e.message || 'No se pudieron guardar las asignaciones');
  }
});

// Proyectos (admin) - filtros client-side
allProjectsFilter?.addEventListener('change', () => {
  allProjectsPage = 1;
  renderAllProjects(applyProjectsFilters(allProjectsCache));
});

// Proyectos (admin) - buscador con pequeño debounce
let projSearchTO = null;
allProjectsSearch?.addEventListener('input', () => {
  clearTimeout(projSearchTO);
  projSearchTO = setTimeout(() => {
    allProjectsPage = 1;
    renderAllProjects(applyProjectsFilters(allProjectsCache));
  }, 150);
});

allProjectsPrev?.addEventListener('click', () => {
  if (allProjectsPage <= 1) return;
  allProjectsPage -= 1;
  renderAllProjects(applyProjectsFilters(allProjectsCache));
});

allProjectsNext?.addEventListener('click', () => {
  if (allProjectsPage >= maxPageFor(allProjectsLastTotal, allProjectsPageSize)) return;
  allProjectsPage += 1;
  renderAllProjects(applyProjectsFilters(allProjectsCache));
});

  // ---------- INIT ----------
  if (roleL === 'bank') {
    await initBankDashboard();
    await loadFundingAdmin();
    return;
  }
  await syncFundingModuleSettings();
  await Promise.all([
    loadPendingUsers(),
    loadPendingProjects(),
    loadUsers(),
    loadAllProjects(), // se ignora si no existe la UI de proyectos completos
    loadFundingAdmin(),
    loadProviders(),
    loadTenants(),
  ]);
})();
