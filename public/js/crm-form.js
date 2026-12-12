(async function initCrmForm() {
  const params = new URLSearchParams(location.search);
  const tenantKey = params.get('tenant') || '';
  const fixedProjectId = params.get('project') || '';
  const captureSource = params.get('source') || 'Redes sociales';
  const form = document.getElementById('leadForm');
  const projectSelect = document.getElementById('projectId');
  const status = document.getElementById('formStatus');
  const submit = document.getElementById('submitLead');
  const value = id => document.getElementById(id)?.value?.trim() || '';
  try {
    if (!tenantKey) throw new Error('El enlace de solicitud no es válido.');
    const response = await fetch(`/api/crm-public/projects?tenantKey=${encodeURIComponent(tenantKey)}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'No se pudieron cargar los proyectos.');
    document.getElementById('tenantName').textContent = payload.tenant?.name || 'Solicitud de información';
    projectSelect.innerHTML = '<option value="">Selecciona un proyecto</option>' + (payload.projects || []).map(project =>
      `<option value="${String(project._id).replace(/[&<>"']/g, '')}">${String(project.name || '').replace(/[&<>]/g, '')}</option>`
    ).join('');
    if (fixedProjectId && (payload.projects || []).some(project => String(project._id) === fixedProjectId)) {
      projectSelect.value = fixedProjectId;
      projectSelect.closest('label').hidden = true;
    }
  } catch (error) {
    status.textContent = error.message;
    submit.disabled = true;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    status.textContent = '';
    if (!form.reportValidity()) return;
    if (!value('email') && !value('phone')) { status.textContent = 'Indica un teléfono o correo electrónico.'; return; }
    submit.disabled = true;
    try {
      const response = await fetch('/api/crm-public/leads', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-tenant': tenantKey },
        body: JSON.stringify({ tenantKey, projectId: value('projectId'), fullName: value('fullName'), phone: value('phone'), email: value('email'), preferences: value('preferences'), message: value('message'), website: value('website'), source: captureSource, consent: document.getElementById('consent').checked })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'No se pudo enviar la solicitud.');
      form.hidden = true;
      document.getElementById('formSuccess').hidden = false;
    } catch (error) {
      status.textContent = error.message;
      submit.disabled = false;
    }
  });
})();
