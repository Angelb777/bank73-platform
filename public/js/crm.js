(function initBank73Crm() {
  'use strict';
  const role = String(API.getRole?.() || localStorage.getItem('role') || '').toLowerCase();
  if (['tecnico', 'avaluador'].includes(role)) return;
  const params = new URLSearchParams(location.search);
  const pageProjectId = location.pathname.endsWith('/project') || location.pathname.endsWith('/project.html') ? params.get('id') : '';
  const tenantKey = API.getAuth?.().tenantKey || localStorage.getItem('tenantKey') || '';
  const statusLabels = { nuevo:'Nuevo', contactado:'Contactado', visita_programada:'Visita programada', interesado:'Interesado', pospuesto:'Pospuesto', no_responde:'No responde', no_interesado:'No interesado', reservado:'Reservado', venta_caida:'Venta caída' };
  const activityLabels = { llamada:'Llamada', mensaje:'Mensaje', email:'Email', visita:'Visita', nota:'Nota', tarea:'Próxima acción', dossier:'Dossier', estado:'Cambio de estado' };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[char]));
  const date = value => value ? new Date(value).toLocaleString('es-ES', { dateStyle:'short', timeStyle:'short' }) : '—';
  const money = value => Number(value || 0).toLocaleString('es-PA', { style:'currency', currency:'PAB', maximumFractionDigits:0 });
  let meta = null;
  let summary = null;
  let leads = [];
  let contacts = [];
  let activeTab = 'leads';
  let openLeadId = '';
  let projectNewCounts = new Map();
  const lastLinkStorageKey = `bank73.crm.lastPublicLink.${tenantKey}`;

  function buttonHtml() {
    return `<button id="crmAppbarBtn" class="${pageProjectId ? 'unified-icon-button' : 'theme-toggle'} crm-appbar-button" type="button" title="CRM comercial" aria-label="Abrir CRM">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>
      <span class="crm-alert-dot" hidden></span></button>`;
  }

  function injectButton() {
    const host = document.querySelector(pageProjectId ? '.unified-appbar-primary, .topbar-actions' : '.topbar-right');
    if (!host || document.getElementById('crmAppbarBtn')) return;
    host.insertAdjacentHTML('afterbegin', buttonHtml());
    document.getElementById('crmAppbarBtn').addEventListener('click', () => openCrm(pageProjectId));
  }

  function injectOverlay() {
    if (document.getElementById('crmOverlay')) return;
    document.body.insertAdjacentHTML('beforeend', `<div id="crmOverlay" class="crm-overlay" hidden>
      <section class="crm-panel" role="dialog" aria-modal="true" aria-labelledby="crmTitle">
        <header class="crm-head"><div class="crm-head-title"><span>Bank73 CRM</span><h2 id="crmTitle">Leads y contactos</h2></div><div class="crm-head-actions">
          <button class="crm-btn" data-crm-link>Crear enlace</button><button class="crm-btn" data-crm-import>Importar Excel</button><button class="crm-btn" data-crm-export>Exportar Excel</button><button class="crm-btn" data-crm-new-contact>+ Contacto</button><button class="crm-btn primary" data-crm-new-lead>+ Lead</button><button class="crm-btn icon" data-crm-close aria-label="Cerrar">×</button>
        </div></header>
        <div class="crm-content"><div id="crmLastLink" class="crm-last-link" hidden><div><span>Último enlace creado</span><strong id="crmLastLinkLabel"></strong><small id="crmLastLinkUrl"></small></div><button class="crm-btn" type="button" data-crm-copy-last-link>Copiar enlace</button></div><div id="crmKpis" class="crm-kpis"></div><div id="crmSalesTimeline" class="crm-sales-timeline"></div><div class="crm-toolbar"><div class="crm-tabs"><button class="crm-tab is-active" data-crm-tab="leads">Leads</button><button class="crm-tab" data-crm-tab="contacts">Contactos</button></div><div class="crm-filters"><input id="crmSearch" name="crm_query_not_login" type="search" autocomplete="off" data-lpignore="true" data-1p-ignore readonly placeholder="Buscar contacto, email o teléfono"><select id="crmProjectFilter"></select><select id="crmStatusFilter"></select></div></div><div id="crmMain"></div></div>
        <aside id="crmDrawer" class="crm-drawer" hidden></aside><input id="crmImportInput" class="crm-import-input" type="file" accept=".xlsx,.xls,.csv">
      </section></div>`);
    const overlay = document.getElementById('crmOverlay');
    overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-crm-close]')) closeCrm(); });
    overlay.addEventListener('click', handleClick);
    overlay.addEventListener('change', handleChange);
    const search = document.getElementById('crmSearch');
    const enableSearch = () => { search.readOnly = false; if (search.value.includes('@')) search.value = ''; };
    search.addEventListener('pointerdown', enableSearch, { once:true });
    search.addEventListener('focus', enableSearch, { once:true });
    search.addEventListener('input', renderMain);
    document.getElementById('crmProjectFilter').addEventListener('change', loadDashboard);
    document.getElementById('crmStatusFilter').addEventListener('change', renderMain);
    document.getElementById('crmImportInput').addEventListener('change', importExcel);
  }

  async function loadMeta() {
    if (!meta) meta = await API.get('/api/crm/meta');
    return meta;
  }

  function readLastPublicLink() {
    try { return JSON.parse(localStorage.getItem(lastLinkStorageKey) || 'null'); }
    catch (_) { return null; }
  }

  function renderLastPublicLink() {
    const item = readLastPublicLink();
    const host = document.getElementById('crmLastLink');
    if (!host) return;
    host.hidden = !item?.url;
    if (!item?.url) return;
    document.getElementById('crmLastLinkLabel').textContent = [item.projectName || 'Todos los proyectos', item.channel].filter(Boolean).join(' · ');
    document.getElementById('crmLastLinkUrl').textContent = item.url;
  }

  async function copyLastPublicLink() {
    const item = readLastPublicLink();
    if (!item?.url) return;
    try { await navigator.clipboard.writeText(item.url); }
    catch (_) { prompt('Copia este enlace', item.url); }
  }

  async function refreshSummary(projectId = '') {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    summary = await API.get(`/api/crm/summary${query}`);
    if (!projectId) projectNewCounts = new Map((summary.projects || []).map(item => [String(item.projectId), Number(item.new || 0)]));
    const dot = document.querySelector('#crmAppbarBtn .crm-alert-dot');
    if (dot) dot.hidden = Number(summary.newLeads || 0) === 0;
    updateProjectLeadNodes();
    publishProjectActionAlerts(projectId);
    return summary;
  }

  function updateProjectLeadNodes() {
    if (!summary) return;
    document.querySelectorAll('[data-crm-project-new]').forEach(node => {
      const value = String(summary.newLeads || 0);
      if (node.textContent !== value) node.textContent = value;
    });
    document.querySelectorAll('[data-crm-card-project]').forEach(node => {
      const count = projectNewCounts.get(String(node.dataset.crmCardProject)) || 0;
      const shouldHide = count === 0;
      if (node.hidden !== shouldHide) node.hidden = shouldHide;
      const total = node.querySelector('strong');
      const label = node.querySelector('small');
      if (total && total.textContent !== String(count)) total.textContent = String(count);
      const labelText = count === 1 ? 'lead nuevo' : 'leads nuevos';
      if (label && label.textContent !== labelText) label.textContent = labelText;
    });
  }

  function publishProjectActionAlerts(projectId) {
    if (!pageProjectId || String(projectId) !== String(pageProjectId) || !summary) return;
    window.__BANK73_CRM_ALERTS__ = {
      projectId: pageProjectId,
      overdue: Number(summary.pendingActions || 0),
      upcoming: Number(summary.upcomingActions || 0),
      total: Number(summary.actionAlerts || 0)
    };
    window.dispatchEvent(new CustomEvent('bank73:crm-alerts-updated', { detail:window.__BANK73_CRM_ALERTS__ }));
    window.__BANK73_UNIFIED_REFRESH?.();
  }

  async function openCrm(projectId = '') {
    injectOverlay();
    await loadMeta();
    const overlay = document.getElementById('crmOverlay');
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    renderLastPublicLink();
    const search = document.getElementById('crmSearch');
    search.value = '';
    window.setTimeout(() => { if (search.value.includes('@')) search.value = ''; }, 250);
    const select = document.getElementById('crmProjectFilter');
    select.innerHTML = `<option value="">Todos los proyectos</option>${(meta.projects || []).map(project => `<option value="${esc(project._id)}">${esc(project.name)}</option>`).join('')}`;
    select.value = projectId && (meta.projects || []).some(project => String(project._id) === String(projectId)) ? String(projectId) : '';
    document.getElementById('crmStatusFilter').innerHTML = `<option value="">Todos los estados</option>${(meta.statuses || []).map(value => `<option value="${esc(value)}">${esc(statusLabels[value] || value)}</option>`).join('')}`;
    document.getElementById('crmTitle').textContent = select.value ? `CRM · ${select.options[select.selectedIndex].text}` : 'CRM · Todos los proyectos';
    await loadDashboard();
  }

  function closeCrm() {
    const overlay = document.getElementById('crmOverlay');
    if (overlay) overlay.hidden = true;
    document.body.style.overflow = '';
    closeDrawer();
  }

  async function loadDashboard() {
    const projectId = document.getElementById('crmProjectFilter')?.value || '';
    document.getElementById('crmTitle').textContent = projectId ? `CRM · ${document.getElementById('crmProjectFilter').selectedOptions[0].text}` : 'CRM · Todos los proyectos';
    document.getElementById('crmMain').innerHTML = '<div class="crm-empty">Cargando CRM…</div>';
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    try {
      [summary, leads, contacts] = await Promise.all([API.get(`/api/crm/summary${query}`), API.get(`/api/crm/leads${query}`), API.get(`/api/crm/contacts${query}`)]);
      if (!projectId) projectNewCounts = new Map((summary.projects || []).map(item => [String(item.projectId), Number(item.new || 0)]));
      const dot = document.querySelector('#crmAppbarBtn .crm-alert-dot'); if (dot) dot.hidden = !summary.newLeads;
      updateProjectLeadNodes(); publishProjectActionAlerts(projectId);
      renderKpis(); renderMain();
    } catch (error) { document.getElementById('crmMain').innerHTML = `<div class="crm-empty">${esc(error.message)}</div>`; }
  }

  function renderKpis() {
    const items = [['Leads',summary.totalLeads],['Nuevos',summary.newLeads],['Contactos',summary.totalContacts],['Próximas acciones',summary.actionAlerts],['Ventas',summary.totalSales],['Importe ventas',money(summary.totalSalesAmount)]];
    document.getElementById('crmKpis').innerHTML = items.map(([label,value]) => `<article class="crm-kpi"><span>${esc(label)}</span><strong>${esc(value || 0)}</strong></article>`).join('');
    const months = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
    document.getElementById('crmSalesTimeline').innerHTML = (summary.salesByMonth || []).length
      ? `<span>Ventas por periodo</span>${summary.salesByMonth.slice(0,12).map(item => `<strong>${months[Number(item.month || 1) - 1]} ${item.year}: ${item.count} · ${money(item.amount)}</strong>`).join('')}`
      : '<span>Ventas por periodo</span><em>Sin ventas registradas</em>';
  }

  function matchesSearch(item, query) {
    return !query || [item.contact?.fullName,item.contact?.email,item.contact?.phone,item.project?.name,item.fullName,item.email,item.phone].some(value => String(value || '').toLowerCase().includes(query));
  }

  function renderMain() {
    const query = String(document.getElementById('crmSearch')?.value || '').trim().toLowerCase();
    const status = document.getElementById('crmStatusFilter')?.value || '';
    document.querySelectorAll('.crm-tab').forEach(tab => tab.classList.toggle('is-active', tab.dataset.crmTab === activeTab));
    if (activeTab === 'contacts') return renderContacts(contacts.filter(item => matchesSearch(item, query)));
    renderLeads(leads.filter(item => (!status || item.status === status) && matchesSearch(item, query)));
  }

  function renderLeads(list) {
    const main = document.getElementById('crmMain');
    if (!list.length) { main.innerHTML = '<div class="crm-empty">No hay leads con estos filtros.</div>'; return; }
    main.innerHTML = `<div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Contacto</th><th>Proyecto</th><th>Estado</th><th>Seguimiento</th><th>Comercial</th><th></th></tr></thead><tbody>${list.map(lead => `<tr class="${lead.isNew ? 'crm-new-row' : ''}"><td><div class="crm-contact-name"><strong>${esc(lead.contact?.fullName || 'Sin contacto')}</strong><small>${esc(lead.contact?.phone || lead.contact?.email || '')}</small></div></td><td>${esc(lead.project?.name || '')}</td><td><span class="crm-status ${lead.isNew ? 'is-new' : ''}">${esc(lead.isNew ? 'Nuevo · sin atender' : statusLabels[lead.status] || lead.status)}</span></td><td>${lead.contactAttempts || 0} intento${lead.contactAttempts === 1 ? '' : 's'}<br><small>${lead.lastContactAt ? `Último: ${esc(date(lead.lastContactAt))}` : 'Sin contacto registrado'}</small></td><td>${esc(lead.assignee?.name || lead.assignee?.email || 'Sin asignar')}</td><td><div class="crm-row-actions"><button class="crm-btn" data-crm-open-lead="${esc(lead._id)}">Abrir</button>${lead.isNew ? `<button class="crm-btn" data-crm-activity="${esc(lead._id)}">Atender</button>` : ''}</div></td></tr>${openLeadId === String(lead._id) ? `<tr class="crm-detail-row"><td colspan="6"><div id="crmLeadDetail" class="crm-detail"><div class="crm-empty">Cargando historial…</div></div></td></tr>` : ''}`).join('')}</tbody></table></div>`;
    if (openLeadId) renderLeadDetail(openLeadId);
  }

  function renderContacts(list) {
    const main = document.getElementById('crmMain');
    main.innerHTML = list.length ? `<div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Contacto</th><th>Cédula</th><th>Teléfono</th><th>Email</th><th>Preferencias</th></tr></thead><tbody>${list.map(contact => `<tr><td><strong>${esc(contact.fullName)}</strong></td><td>${esc(contact.idNumber || '—')}</td><td>${esc(contact.phone || '—')}</td><td>${esc(contact.email || '—')}</td><td>${esc(contact.preferences?.notes || contact.preferences?.propertyType || '—')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="crm-empty">No hay contactos con estos filtros.</div>';
  }

  async function renderLeadDetail(id) {
    const host = document.getElementById('crmLeadDetail');
    const lead = leads.find(item => String(item._id) === String(id));
    if (!host || !lead) return;
    try {
      const activities = await API.get(`/api/crm/leads/${encodeURIComponent(id)}/activities`);
      host.innerHTML = `<section class="crm-detail-card"><h4>Gestionar lead</h4><label>Estado<br><select class="crm-btn" data-crm-status-for="${esc(id)}">${(meta.statuses || []).map(value => `<option value="${esc(value)}" ${lead.status === value ? 'selected' : ''}>${esc(statusLabels[value] || value)}</option>`).join('')}</select></label><p><strong>Próxima acción</strong><br>${esc(lead.nextAction || 'Sin programar')}<br><small>${esc(date(lead.nextActionAt))}</small></p><div class="crm-row-actions"><button class="crm-btn primary" data-crm-activity="${esc(id)}">Registrar actividad</button><button class="crm-btn" data-crm-next="${esc(id)}">Próxima acción</button><button class="crm-btn" data-crm-reserve="${esc(id)}">Convertir en reserva</button></div></section><section class="crm-detail-card"><h4>Historial</h4><div class="crm-activity-list">${activities.length ? activities.map(item => `<div class="crm-activity"><span>${esc(activityLabels[item.type] || item.type)}</span><div>${esc(item.note || 'Sin nota')}</div><small>${esc(date(item.completedAt || item.scheduledAt || item.createdAt))}</small></div>`).join('') : '<div class="crm-empty">Todavía no hay actividad.</div>'}</div></section>`;
    } catch (error) { host.innerHTML = `<div class="crm-empty">${esc(error.message)}</div>`; }
  }

  function openDrawer(kind) {
    const drawer = document.getElementById('crmDrawer'); drawer.hidden = false;
    const projectId = document.getElementById('crmProjectFilter')?.value || pageProjectId || '';
    if (kind === 'contact') {
      drawer.innerHTML = `<div class="crm-drawer-head"><h3>Nuevo contacto</h3><button class="crm-btn icon" data-crm-drawer-close>×</button></div><form class="crm-form" data-crm-contact-form><label class="wide">Nombre y apellidos<input name="fullName" required maxlength="200"></label><label>Teléfono<input name="phone" maxlength="80"></label><label>Email<input name="email" type="email" maxlength="200"></label><label>Cédula<input name="idNumber" maxlength="80"></label><label class="wide">Preferencias<textarea name="preferences" rows="3" maxlength="1000"></textarea></label><label class="wide">Notas<textarea name="notes" rows="3" maxlength="3000"></textarea></label><div class="crm-form-actions"><button type="button" class="crm-btn" data-crm-drawer-close>Cancelar</button><button class="crm-btn primary">Guardar contacto</button></div></form>`;
    } else {
      drawer.innerHTML = `<div class="crm-drawer-head"><h3>Nuevo lead</h3><button class="crm-btn icon" data-crm-drawer-close>×</button></div><form class="crm-form" data-crm-lead-form><label class="wide">Proyecto<select name="projectId" required><option value="">Selecciona proyecto</option>${(meta.projects || []).map(project => `<option value="${esc(project._id)}" ${String(project._id) === String(projectId) ? 'selected' : ''}>${esc(project.name)}</option>`).join('')}</select></label><label class="wide">Nombre y apellidos<input name="fullName" required maxlength="200"></label><label>Teléfono<input name="phone" maxlength="80"></label><label>Email<input name="email" type="email" maxlength="200"></label><label>Cédula<input name="idNumber" maxlength="80"></label><label>Canal<select name="source"><option value="">Sin indicar</option>${(meta.channels || []).map(channel => `<option>${esc(channel)}</option>`).join('')}</select></label><label>Comercial<select name="assignedTo"><option value="">Sin asignar</option>${(meta.commercials || []).map(user => `<option value="${esc(user._id)}">${esc(user.name || user.email)}</option>`).join('')}</select></label><label class="wide">Preferencias<textarea name="preferences" rows="2"></textarea></label><label class="wide">Notas<textarea name="notes" rows="3"></textarea></label><div class="crm-form-actions"><button type="button" class="crm-btn" data-crm-drawer-close>Cancelar</button><button class="crm-btn primary">Crear lead</button></div></form>`;
    }
  }

  function localDateTimeValue(value) {
    const source = value ? new Date(value) : new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (!value) source.setHours(9, 0, 0, 0);
    const offset = source.getTimezoneOffset() * 60000;
    return new Date(source.getTime() - offset).toISOString().slice(0, 16);
  }

  function openNextActionDrawer(id) {
    const lead = leads.find(item => String(item._id) === String(id));
    if (!lead) return;
    const drawer = document.getElementById('crmDrawer');
    drawer.hidden = false;
    drawer.innerHTML = `<div class="crm-drawer-head"><div><small>Seguimiento</small><h3>Programar próxima acción</h3></div><button class="crm-btn icon" data-crm-drawer-close>×</button></div>
      <form class="crm-form crm-action-form" data-crm-next-form data-lead-id="${esc(id)}">
        <label class="wide">Qué hay que hacer<input name="nextAction" required maxlength="300" value="${esc(lead.nextAction || 'Llamar al cliente')}" placeholder="Ej. Confirmar la visita"></label>
        <label class="wide">Fecha y hora<input name="nextActionAt" type="datetime-local" required value="${esc(localDateTimeValue(lead.nextActionAt))}"></label>
        <div class="crm-date-shortcuts wide" aria-label="Fechas rápidas"><span>Programar para:</span><button type="button" class="crm-btn" data-crm-date-offset="1">Mañana</button><button type="button" class="crm-btn" data-crm-date-offset="3">En 3 días</button><button type="button" class="crm-btn" data-crm-date-offset="7">En 1 semana</button></div>
        <p class="crm-form-hint wide">Aparecerá como aviso en el cronograma cuando falten 7 días y en rojo cuando venza.</p>
        <div class="crm-form-actions"><button type="button" class="crm-btn" data-crm-drawer-close>Cancelar</button><button class="crm-btn primary">Guardar próxima acción</button></div>
      </form>`;
  }

  function unitLabel(unit) {
    return [unit.manzana && `Mza. ${unit.manzana}`, unit.lote && `Lote ${unit.lote}`, unit.code].filter(Boolean).join(' · ') || 'Unidad';
  }

  async function openReservationDrawer(id) {
    const lead = leads.find(item => String(item._id) === String(id));
    if (!lead) return;
    const drawer = document.getElementById('crmDrawer');
    drawer.hidden = false;
    drawer.innerHTML = '<div class="crm-drawer-head"><h3>Seleccionar unidad</h3><button class="crm-btn icon" data-crm-drawer-close>×</button></div><div class="crm-empty">Cargando unidades disponibles…</div>';
    try {
      const units = await API.get(`/api/crm/available-units?projectId=${encodeURIComponent(lead.project?._id || lead.projectId)}`);
      if (!units.length) {
        drawer.innerHTML = '<div class="crm-drawer-head"><h3>Seleccionar unidad</h3><button class="crm-btn icon" data-crm-drawer-close>×</button></div><div class="crm-empty">No hay unidades disponibles en este proyecto.</div>';
        return;
      }
      drawer.innerHTML = `<div class="crm-drawer-head"><div><small>Convertir en reserva</small><h3>Elige la unidad</h3></div><button class="crm-btn icon" data-crm-drawer-close>×</button></div>
        <form class="crm-form crm-reservation-form" data-crm-reservation-form data-lead-id="${esc(id)}">
          <p class="crm-form-hint wide">Solo se muestran unidades disponibles. La reserva utilizará el proceso de venta existente de Bank73.</p>
          <div class="crm-unit-options wide">${units.map((unit, index) => `<label class="crm-unit-option"><input type="radio" name="unitId" value="${esc(unit._id)}" ${index === 0 ? 'checked' : ''}><span><strong>${esc(unitLabel(unit))}</strong><small>${esc([unit.etapa, unit.torre, unit.nivel, unit.modelo].filter(Boolean).join(' · ') || 'Sin modelo indicado')}</small><em>${unit.m2 ? `${esc(unit.m2)} m²` : ''}${unit.recamaras ? ` · ${esc(unit.recamaras)} rec.` : ''}${unit.banos ? ` · ${esc(unit.banos)} baños` : ''}</em></span><i>Disponible</i></label>`).join('')}</div>
          <div class="crm-form-actions"><button type="button" class="crm-btn" data-crm-drawer-close>Cancelar</button><button class="crm-btn primary">Confirmar reserva</button></div>
        </form>`;
    } catch (error) {
      drawer.innerHTML = `<div class="crm-drawer-head"><h3>Seleccionar unidad</h3><button class="crm-btn icon" data-crm-drawer-close>×</button></div><div class="crm-empty">${esc(error.message)}</div>`;
    }
  }
  function closeDrawer() { const drawer = document.getElementById('crmDrawer'); if (drawer) { drawer.hidden = true; drawer.innerHTML = ''; } }

  async function handleClick(event) {
    if (event.target.closest('[data-crm-drawer-close]')) return closeDrawer();
    const tab = event.target.closest('[data-crm-tab]'); if (tab) { activeTab = tab.dataset.crmTab; return renderMain(); }
    if (event.target.closest('[data-crm-new-contact]')) return openDrawer('contact');
    if (event.target.closest('[data-crm-new-lead]')) return openDrawer('lead');
    if (event.target.closest('[data-crm-link]')) return createPublicLink();
    if (event.target.closest('[data-crm-copy-last-link]')) return copyLastPublicLink();
    if (event.target.closest('[data-crm-import]')) return startImport();
    if (event.target.closest('[data-crm-export]')) return exportExcel();
    const open = event.target.closest('[data-crm-open-lead]'); if (open) { openLeadId = openLeadId === open.dataset.crmOpenLead ? '' : open.dataset.crmOpenLead; return renderMain(); }
    const activity = event.target.closest('[data-crm-activity]'); if (activity) return addActivity(activity.dataset.crmActivity);
    const next = event.target.closest('[data-crm-next]'); if (next) return addNextAction(next.dataset.crmNext);
    const reserve = event.target.closest('[data-crm-reserve]'); if (reserve) return convertLead(reserve.dataset.crmReserve);
    const shortcut = event.target.closest('[data-crm-date-offset]');
    if (shortcut) {
      const input = document.querySelector('[data-crm-next-form] [name="nextActionAt"]');
      const target = new Date(Date.now() + Number(shortcut.dataset.crmDateOffset || 1) * 24 * 60 * 60 * 1000);
      target.setHours(9, 0, 0, 0);
      if (input) input.value = localDateTimeValue(target);
    }
  }

  async function handleChange(event) {
    if (!event.target.matches('[data-crm-status-for]')) return;
    await API.patch(`/api/crm/leads/${event.target.dataset.crmStatusFor}`, { status:event.target.value, markAttended:true });
    await loadDashboard();
  }

  async function addActivity(id) {
    const type = prompt('Tipo: llamada, mensaje, email, visita, nota o dossier', 'llamada'); if (!type) return;
    const note = prompt('Resultado o nota del contacto', ''); if (note === null) return;
    await API.post(`/api/crm/leads/${id}/activities`, { type:type.trim().toLowerCase(), note, completed:true });
    await loadDashboard(); openLeadId = id; renderMain();
  }

  async function addNextAction(id) {
    openNextActionDrawer(id);
  }

  async function convertLead(id) {
    await openReservationDrawer(id);
  }

  async function createPublicLink() {
    const projectId = document.getElementById('crmProjectFilter')?.value || pageProjectId || '';
    const channel = prompt(`Canal de captación del enlace:\n${(meta.channels || []).join(', ')}`, 'Redes sociales');
    if (channel === null) return;
    const normalizedChannel = (meta.channels || []).find(item => item.toLowerCase() === channel.trim().toLowerCase()) || 'Redes sociales';
    const url = new URL('/crm-form', location.origin); url.searchParams.set('tenant', tenantKey); url.searchParams.set('source', normalizedChannel); if (projectId) url.searchParams.set('project', projectId);
    const projectName = (meta.projects || []).find(item => String(item._id) === String(projectId))?.name || '';
    try { localStorage.setItem(lastLinkStorageKey, JSON.stringify({ url:url.href, projectId, projectName, channel:normalizedChannel, createdAt:new Date().toISOString() })); } catch (_) {}
    renderLastPublicLink();
    try { await navigator.clipboard.writeText(url.href); alert('Enlace copiado:\n' + url.href); } catch (_) { prompt('Copia este enlace', url.href); }
  }

  function startImport() {
    const projectId = document.getElementById('crmProjectFilter')?.value || pageProjectId || '';
    if (!projectId) return alert('Selecciona primero un proyecto para importar los contactos.');
    document.getElementById('crmImportInput').click();
  }

  async function importExcel(event) {
    const file = event.target.files?.[0]; if (!file) return;
    const projectId = document.getElementById('crmProjectFilter')?.value || pageProjectId || '';
    const formData = new FormData(); formData.append('file', file); formData.append('projectId', projectId);
    try { const result = await API.upload('/api/crm/import.xlsx', formData); alert(`Importación terminada: ${result.created} leads creados, ${result.reused} contactos reutilizados y ${result.skipped} filas omitidas.`); await loadDashboard(); } finally { event.target.value = ''; }
  }

  async function exportExcel() {
    const projectId = document.getElementById('crmProjectFilter')?.value || '';
    const url = `/api/crm/export.xlsx${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`;
    const auth = API.getAuth(); const response = await fetch(url, { headers:{ Authorization:`Bearer ${API.getToken()}`, 'x-tenant':auth.tenantKey } });
    if (!response.ok) throw new Error('No se pudo exportar el CRM.');
    const objectUrl = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = objectUrl; link.download = 'bank73_crm.xlsx'; link.click(); setTimeout(() => URL.revokeObjectURL(objectUrl),1000);
  }

  document.addEventListener('submit', async event => {
    const contactForm = event.target.closest('[data-crm-contact-form]');
    const leadForm = event.target.closest('[data-crm-lead-form]');
    const nextForm = event.target.closest('[data-crm-next-form]');
    const reservationForm = event.target.closest('[data-crm-reservation-form]');
    if (!contactForm && !leadForm && !nextForm && !reservationForm) return;
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.target).entries());
    try {
      if (nextForm) {
        const nextActionAt = new Date(data.nextActionAt);
        if (Number.isNaN(nextActionAt.getTime())) throw new Error('Selecciona una fecha y hora válidas.');
        await API.patch(`/api/crm/leads/${nextForm.dataset.leadId}`, { nextAction:data.nextAction, nextActionAt:nextActionAt.toISOString(), markAttended:true });
        openLeadId = nextForm.dataset.leadId;
      } else if (reservationForm) {
        if (!data.unitId) throw new Error('Selecciona una unidad.');
        await API.post(`/api/crm/leads/${reservationForm.dataset.leadId}/convert`, { unitId:data.unitId });
        openLeadId = reservationForm.dataset.leadId;
      } else if (contactForm) await API.post('/api/crm/contacts', { fullName:data.fullName, phone:data.phone, email:data.email, idNumber:data.idNumber, notes:data.notes, preferences:{ notes:data.preferences } });
      else await API.post('/api/crm/leads', { projectId:data.projectId, assignedTo:data.assignedTo, source:data.source, notes:data.notes, contact:{ fullName:data.fullName, phone:data.phone, email:data.email, idNumber:data.idNumber, preferences:{ notes:data.preferences } } });
      closeDrawer(); await loadDashboard();
    } catch (error) { alert(error.message || 'No se pudo guardar.'); }
  });

  window.Bank73CRM = { open: openCrm, refresh: () => refreshSummary(pageProjectId) };
  document.addEventListener('click', event => { const trigger = event.target.closest('[data-open-project-crm]'); if (trigger) openCrm(trigger.dataset.projectId || pageProjectId); });
  injectButton(); injectOverlay();
  const boot = async () => { try { await loadMeta(); await refreshSummary(pageProjectId); } catch (error) { console.warn('[CRM]', error.message); } };
  boot();
  new MutationObserver(updateProjectLeadNodes).observe(document.body, { childList:true, subtree:true });
})();
