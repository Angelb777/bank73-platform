// public/js/register.js
(function () {
  const form   = document.getElementById('registerForm');
  const msg    = document.getElementById('msg');
  const btn    = document.getElementById('submitBtn');
  const pwd    = document.getElementById('password');
  const toggle = document.getElementById('togglePwd');
  const passwordConfirmation = document.getElementById('passwordConfirmation');
  const togglePasswordConfirmation = document.getElementById('togglePasswordConfirmation');
  const passwordMatchHelp = document.getElementById('passwordMatchHelp');
  const roleSelect = document.getElementById('roleRequested');
  const bankPickerWrap = document.getElementById('bankPickerWrap');
  const bankNameSelect = document.getElementById('bankName');
  const promoterProfileWrap = document.getElementById('promoterProfileWrap');
  const promoterBoardMembers = document.getElementById('promoterBoardMembers');
  const promoterShareholders = document.getElementById('promoterShareholders');
  const promoterShareholderTotal = document.getElementById('promoterShareholderTotal');
  let legalVersion = '';

  fetch('/api/legal/documents')
    .then(response => response.json())
    .then(bundle => { legalVersion = String(bundle.version || ''); })
    .catch(() => { legalVersion = ''; });

  // Roles solicitables (todos menos admin). Deben coincidir con models/User.js (roleRequested enum)
  const REQUESTABLE_ROLES = [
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

  // Etiquetas bonitas para UI (opcional)
  const ROLE_LABEL = {
    bank: 'Banco',
    promoter: 'Promotor',
    commercial: 'Comercial',
    gerencia: 'Gerencia',
    socios: 'Socios',
    contable: 'Contable',
    financiero: 'Financiero',
    legal: 'Legal',
    tecnico: 'Técnico',
    avaluador: 'Avaluador'
  };

  // Rellenar <select id="roleRequested"> si existe
  (function populateRoleSelect() {
    const sel = roleSelect;
    if (!sel) return; // si usas radios, omitimos
    // limpia y añade placeholder
    sel.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Selecciona tu rol';
    placeholder.disabled = true;
    placeholder.selected = true;
    sel.appendChild(placeholder);

    REQUESTABLE_ROLES.forEach(r => {
      const opt = document.createElement('option');
      opt.value = r;
      opt.textContent = ROLE_LABEL[r] || r;
      sel.appendChild(opt);
    });
  })();

  (function populateBankSelect() {
    if (!bankNameSelect) return;
    const banks = Array.isArray(window.BANKS_PANAMA) ? window.BANKS_PANAMA : [];
    bankNameSelect.innerHTML = '<option value="">Selecciona banco</option>' +
      banks.map(bank => `<option value="${escapeHtml(bank)}">${escapeHtml(bank)}</option>`).join('');
  })();

  function escapeHtml(value = '') {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function syncBankPicker() {
    const isBank = getRequestedRole() === 'bank';
    const isPromoter = getRequestedRole() === 'promoter';
    if (bankPickerWrap) {
      bankPickerWrap.hidden = !isBank;
      bankPickerWrap.style.display = isBank ? '' : 'none';
    }
    if (bankNameSelect) {
      bankNameSelect.required = isBank;
      bankNameSelect.disabled = !isBank;
      if (!isBank) bankNameSelect.value = '';
    }
    if (promoterProfileWrap) {
      promoterProfileWrap.hidden = !isPromoter;
      promoterProfileWrap.querySelectorAll('input, select, button').forEach(control => { control.disabled = !isPromoter; });
      [
        'promoterCompanyName', 'promoterIncorporationYear', 'promoterRuc',
        'promoterLegalRepresentativeName', 'promoterLegalRepresentativeId',
        'promoterOperationNotice', 'promoterCssEmployer'
      ].forEach(id => {
        const control = document.getElementById(id);
        if (control) control.required = isPromoter;
      });
    }
  }

  roleSelect?.addEventListener('change', syncBankPicker);
  syncBankPicker();

  function boardMemberRow() {
    return `<div class="register-promoter-row" data-promoter-board-row>
      <label>Nombre *<input data-board-field="name" type="text" maxlength="180" required></label>
      <label>Cédula o pasaporte *<input data-board-field="cedula" type="text" maxlength="80" required></label>
      <label>Cargo *<input data-board-field="position" type="text" maxlength="120" required></label>
      <button class="ghost small register-promoter-remove" data-remove-promoter-board type="button" aria-label="Quitar directivo">×</button>
    </div>`;
  }

  function shareholderRow() {
    return `<div class="register-promoter-row" data-promoter-shareholder-row>
      <label>Nombre *<input data-shareholder-field="name" type="text" maxlength="180" required></label>
      <label>Cédula o pasaporte *<input data-shareholder-field="cedula" type="text" maxlength="80" required></label>
      <label>Porcentaje *<input data-shareholder-field="percentage" type="number" min="0.01" max="100" step="any" required></label>
      <button class="ghost small register-promoter-remove" data-remove-promoter-shareholder type="button" aria-label="Quitar accionista">×</button>
    </div>`;
  }

  function updateShareholderTotal() {
    const total = Array.from(promoterShareholders?.querySelectorAll('[data-shareholder-field="percentage"]') || [])
      .reduce((sum, input) => sum + (Number(input.value) || 0), 0);
    if (promoterShareholderTotal) {
      promoterShareholderTotal.textContent = `Total: ${total.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %`;
      promoterShareholderTotal.style.color = Math.abs(total - 100) <= 0.001 ? '#6ee7b7' : '';
    }
  }

  promoterBoardMembers?.insertAdjacentHTML('beforeend', boardMemberRow());
  promoterShareholders?.insertAdjacentHTML('beforeend', shareholderRow());
  const promoterYearInput = document.getElementById('promoterIncorporationYear');
  if (promoterYearInput) promoterYearInput.max = String(new Date().getFullYear());
  document.getElementById('addPromoterBoardMember')?.addEventListener('click', () => promoterBoardMembers?.insertAdjacentHTML('beforeend', boardMemberRow()));
  document.getElementById('addPromoterShareholder')?.addEventListener('click', () => promoterShareholders?.insertAdjacentHTML('beforeend', shareholderRow()));
  promoterBoardMembers?.addEventListener('click', event => {
    if (!event.target.closest('[data-remove-promoter-board]')) return;
    event.target.closest('[data-promoter-board-row]')?.remove();
  });
  promoterShareholders?.addEventListener('click', event => {
    if (!event.target.closest('[data-remove-promoter-shareholder]')) return;
    event.target.closest('[data-promoter-shareholder-row]')?.remove();
    updateShareholderTotal();
  });
  promoterShareholders?.addEventListener('input', updateShareholderTotal);
  updateShareholderTotal();
  syncBankPicker();

  function collectPromoterProfile() {
    const boardMembers = Array.from(promoterBoardMembers?.querySelectorAll('[data-promoter-board-row]') || []).map(row => ({
      name: row.querySelector('[data-board-field="name"]')?.value.trim() || '',
      cedula: row.querySelector('[data-board-field="cedula"]')?.value.trim() || '',
      position: row.querySelector('[data-board-field="position"]')?.value.trim() || ''
    }));
    const shareholders = Array.from(promoterShareholders?.querySelectorAll('[data-promoter-shareholder-row]') || []).map(row => ({
      name: row.querySelector('[data-shareholder-field="name"]')?.value.trim() || '',
      cedula: row.querySelector('[data-shareholder-field="cedula"]')?.value.trim() || '',
      percentage: Number(row.querySelector('[data-shareholder-field="percentage"]')?.value)
    }));
    if (!boardMembers.length) throw new Error('Añade al menos un miembro de la junta directiva.');
    if (!shareholders.length) throw new Error('Añade al menos un accionista.');
    const total = shareholders.reduce((sum, item) => sum + item.percentage, 0);
    if (Math.abs(total - 100) > 0.001) throw new Error('Los porcentajes de los accionistas deben sumar 100 %.');
    const companyName = document.getElementById('promoterCompanyName')?.value.trim() || '';
    const incorporationYear = Number(document.getElementById('promoterIncorporationYear')?.value);
    return {
      companyName,
      incorporationYear,
      promoterType: document.getElementById('promoterType')?.value || 'No definido',
      companies: [{
        name: companyName,
        incorporationYear,
        ruc: document.getElementById('promoterRuc')?.value.trim() || '',
        legalRepresentative: {
          name: document.getElementById('promoterLegalRepresentativeName')?.value.trim() || '',
          cedula: document.getElementById('promoterLegalRepresentativeId')?.value.trim() || ''
        },
        boardMembers,
        operationNotice: document.getElementById('promoterOperationNotice')?.value.trim() || '',
        cssEmployerRegistered: document.getElementById('promoterCssEmployer')?.value === 'true',
        shareholders,
        isPrimary: true
      }]
    };
  }

  // 👁️ Mostrar/ocultar contraseña
  if (toggle && pwd) {
    toggle.addEventListener('click', function () {
      const isPwd = pwd.getAttribute('type') === 'password';
      pwd.setAttribute('type', isPwd ? 'text' : 'password');
      toggle.textContent = isPwd ? '🙈' : '👁️';
      toggle.setAttribute('aria-label', isPwd ? 'Ocultar contraseña' : 'Mostrar contraseña');
      pwd.focus();
    });
  }

  if (togglePasswordConfirmation && passwordConfirmation) {
    togglePasswordConfirmation.addEventListener('click', function () {
      const isPwd = passwordConfirmation.getAttribute('type') === 'password';
      passwordConfirmation.setAttribute('type', isPwd ? 'text' : 'password');
      togglePasswordConfirmation.textContent = isPwd ? '🙈' : '👁️';
      togglePasswordConfirmation.setAttribute('aria-label', isPwd ? 'Ocultar confirmación de contraseña' : 'Mostrar confirmación de contraseña');
      passwordConfirmation.focus();
    });
  }

  function syncPasswordMatch() {
    if (!pwd || !passwordConfirmation) return;
    const hasConfirmation = passwordConfirmation.value.length > 0;
    const matches = pwd.value === passwordConfirmation.value;
    passwordConfirmation.setCustomValidity(hasConfirmation && !matches ? 'Las contraseñas no coinciden.' : '');
    if (passwordMatchHelp) {
      passwordMatchHelp.textContent = hasConfirmation && matches
        ? 'Las contraseñas coinciden.'
        : 'Las dos contraseñas deben coincidir.';
      passwordMatchHelp.style.color = hasConfirmation
        ? (matches ? '#6ee7b7' : '#fca5a5')
        : '';
    }
  }

  pwd?.addEventListener('input', syncPasswordMatch);
  passwordConfirmation?.addEventListener('input', syncPasswordMatch);

  if (!form) return;

  // Resolver roleRequested desde select o radios
  function getRequestedRole() {
    // 1) select
    const sel = document.getElementById('roleRequested');
    if (sel && sel.value) return String(sel.value).toLowerCase();

    // 2) radios
    const radios = document.querySelectorAll('input[name="roleRequested"]');
    for (const r of radios) {
      if (r.checked) return String(r.value).toLowerCase();
    }

    // 3) sin selección: la validación del formulario pedirá elegir un rol
    return '';
  }

  // Tenancy header (usa lo que tengas en localStorage o default a bancodemo)
  function getTenant() {
    try { return localStorage.getItem('tenant') || 'bancodemo'; } catch (_) { return 'bancodemo'; }
  }

  // Redirección a pantalla de cuenta pendiente
  function goPending(reason) {
    location.href = '/lib/pending.html' + (reason ? ('?r=' + encodeURIComponent(reason)) : '');
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (msg) { msg.textContent = ""; msg.style.color = ""; }
    btn && btn.classList.add('loading');

    const name     = document.getElementById('name')?.value.trim();
    const email    = document.getElementById('email')?.value.trim();
    const password = document.getElementById('password')?.value;
    const confirmedPassword = passwordConfirmation?.value;
    const roleReq  = getRequestedRole(); // uno de REQUESTABLE_ROLES
    const bankName = bankNameSelect?.value?.trim() || '';
    const termsAccepted = document.getElementById('termsAccepted')?.checked === true;
    const privacyAcknowledged = document.getElementById('privacyAcknowledged')?.checked === true;
    let promoterProfile;

    if (!password || password.length < 12) {
      if (msg) { msg.textContent = 'La contraseña debe tener al menos 12 caracteres.'; msg.style.color = 'salmon'; }
      btn && btn.classList.remove('loading');
      pwd?.focus();
      return;
    }

    if (!confirmedPassword || password !== confirmedPassword) {
      if (msg) { msg.textContent = 'Las contraseñas no coinciden.'; msg.style.color = 'salmon'; }
      btn && btn.classList.remove('loading');
      passwordConfirmation?.setCustomValidity('Las contraseñas no coinciden.');
      passwordConfirmation?.reportValidity();
      passwordConfirmation?.focus();
      return;
    }

    // Validación mínima de rol (evita valores raros si tocan el DOM)
    if (!REQUESTABLE_ROLES.includes(roleReq)) {
      if (msg) { msg.textContent = 'Selecciona un rol válido.'; msg.style.color = 'salmon'; }
      btn && btn.classList.remove('loading');
      return;
    }

    if (roleReq === 'bank' && !bankName) {
      if (msg) { msg.textContent = 'Selecciona el banco.'; msg.style.color = 'salmon'; }
      btn && btn.classList.remove('loading');
      bankNameSelect?.focus();
      return;
    }

    if (roleReq === 'promoter') {
      try {
        promoterProfile = collectPromoterProfile();
      } catch (error) {
        if (msg) { msg.textContent = error.message; msg.style.color = 'salmon'; }
        btn && btn.classList.remove('loading');
        return;
      }
    }

    if (!termsAccepted || !privacyAcknowledged) {
      if (msg) { msg.textContent = 'Debes aceptar los términos y confirmar la lectura de la política de privacidad.'; msg.style.color = 'salmon'; }
      btn && btn.classList.remove('loading');
      return;
    }

    if (!legalVersion) {
      if (msg) { msg.textContent = 'No se pudo cargar la versión legal vigente. Recarga la página.'; msg.style.color = 'salmon'; }
      btn && btn.classList.remove('loading');
      return;
    }

    try {
      const resp = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant': getTenant()
        },
        body: JSON.stringify({
          name, email, password,
          roleRequested: roleReq,
          bankName: roleReq === 'bank' ? bankName : '',
          promoterProfile: roleReq === 'promoter' ? promoterProfile : undefined,
          legalVersion,
          termsAccepted: true,
          ndaAccepted: true,
          privacyAcknowledged: true,
          legalChannel: 'web'
        })
      });

      const data = await resp.json();

      if (!resp.ok || data.error) {
        throw new Error(data.error || 'Error de registro');
      }

      // No guardamos token ni rol; la cuenta queda pendiente
      // Limpia cualquier sesión previa
      try {
        if (window.API && API.logout) API.logout();
      } catch (_) {}
      try {
        localStorage.removeItem('tkn');
        localStorage.removeItem('role');
        localStorage.removeItem('status');
      } catch (_) {}

      if (msg) {
        msg.textContent = 'Registro recibido. Tu cuenta está pendiente de aprobación por un administrador.';
        msg.style.color = '#7dd3fc';
      }
      setTimeout(() => goPending('pending'), 500);
    } catch (err) {
      console.error("[register] error", err);
      if (msg) { msg.textContent = err.message || 'Error de registro'; msg.style.color = 'salmon'; }
    } finally {
      btn && btn.classList.remove('loading');
    }
  });
})();
