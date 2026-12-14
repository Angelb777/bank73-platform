(() => {
  const trigger = document.getElementById('accountBtn');
  if (!trigger || typeof API === 'undefined') return;

  const roleLabels = {
    admin: 'Superadministrador', bank: 'Banco', promoter: 'Promotor', commercial: 'Comercial',
    gerencia: 'Gerencia', socios: 'Socios', contable: 'Contable', financiero: 'Financiero',
    legal: 'Legal', tecnico: 'Técnico', avaluador: 'Avaluador'
  };
  const statusLabels = { active: 'Activa', pending: 'Pendiente', blocked: 'Bloqueada' };

  function initials(name, email) {
    const source = String(name || '').trim();
    if (source) return source.split(/\s+/).slice(0, 2).map(part => part[0]).join('');
    return String(email || '?').slice(0, 1);
  }

  function detail(label, value) {
    const item = document.createElement('div');
    item.className = 'account-detail';
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value || 'No disponible';
    item.append(term, description);
    return item;
  }

  function logout() {
    API.logout();
    location.href = '/login';
  }

  async function openAccount() {
    if (document.querySelector('[data-account-dialog]')) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'account-backdrop';
    backdrop.dataset.accountDialog = 'true';
    backdrop.innerHTML = `
      <section class="account-dialog" role="dialog" aria-modal="true" aria-labelledby="accountTitle">
        <header class="account-header">
          <div class="account-avatar" data-account-avatar aria-hidden="true">?</div>
          <div class="account-heading"><h2 id="accountTitle">Mi cuenta</h2><p data-account-email>Cargando información…</p></div>
          <button class="account-close" type="button" data-account-close aria-label="Cerrar">&times;</button>
        </header>
        <div class="account-body">
          <p class="account-loading" data-account-loading>Consultando los datos de tu cuenta…</p>
          <section class="account-section" data-account-content hidden>
            <h3>Información de la cuenta</h3><dl class="account-details" data-account-details></dl>
          </section>
        </div>
        <footer class="account-footer">
          <button class="account-delete" type="button" data-account-delete>Eliminar mi cuenta</button>
          <button class="btn" type="button" data-account-logout>Cerrar sesión</button>
        </footer>
      </section>`;
    document.body.appendChild(backdrop);

    const close = () => {
      document.removeEventListener('keydown', onKeydown);
      backdrop.remove();
      trigger.focus();
    };
    const onKeydown = event => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKeydown);
    backdrop.querySelector('[data-account-close]').addEventListener('click', close);
    backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
    backdrop.querySelector('[data-account-logout]').addEventListener('click', logout);
    backdrop.querySelector('[data-account-delete]').addEventListener('click', () => {
      close();
      window.AccountDeletion?.open?.();
    });

    try {
      const me = await API.get('/api/auth/me');
      backdrop.querySelector('[data-account-avatar]').textContent = initials(me.name, me.email);
      backdrop.querySelector('[data-account-email]').textContent = me.email || '';
      const details = backdrop.querySelector('[data-account-details]');
      details.append(
        detail('Nombre', me.name), detail('Correo electrónico', me.email),
        detail('Rol', roleLabels[me.role] || me.role), detail('Estado', statusLabels[me.status] || me.status),
        detail('Organización', me.bankName || me.tenantName || me.tenantKey)
      );
      backdrop.querySelector('[data-account-loading]').hidden = true;
      backdrop.querySelector('[data-account-content]').hidden = false;
    } catch (error) {
      backdrop.querySelector('[data-account-loading]').textContent = error.message || 'No se pudo cargar la cuenta.';
    }

    backdrop.querySelector('[data-account-close]').focus();
  }

  trigger.addEventListener('click', openAccount);
})();
