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
    if (bankPickerWrap) {
      bankPickerWrap.hidden = !isBank;
      bankPickerWrap.style.display = isBank ? '' : 'none';
    }
    if (bankNameSelect) {
      bankNameSelect.required = isBank;
      bankNameSelect.disabled = !isBank;
      if (!isBank) bankNameSelect.value = '';
    }
  }

  roleSelect?.addEventListener('change', syncBankPicker);
  syncBankPicker();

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
