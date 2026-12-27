const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { sanitizePromoterProfile, promoterVerificationReadiness } = require('../utils/promoterProfile');

const read = relative => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

function baseProfile(company) {
  return {
    companies: [company],
    promoterType: 'No definido'
  };
}

test('las sociedades del perfil conservan RUC, referencia estable y junta accionarial', () => {
  const profile = sanitizePromoterProfile(baseProfile({
    companyId: 'company-1',
    name: 'Promotora Uno, S.A.',
    incorporationYear: 2020,
    ruc: '155000-1-2020 DV 10',
    shareholders: [
      { name: 'Ana', cedula: '8-100-200', percentage: 60 },
      { name: 'Luis', cedula: '8-300-400', percentage: 40 }
    ],
    isPrimary: true
  }));

  assert.equal(profile.companies[0].companyId, 'company-1');
  assert.equal(profile.companies[0].ruc, '155000-1-2020 DV 10');
  assert.deepEqual(profile.companies[0].shareholders.map(item => item.percentage), [60, 40]);
});

test('las sociedades conservan representante, junta directiva, aviso de operación y estado CSS', () => {
  const profile = sanitizePromoterProfile(baseProfile({
    companyId: 'company-legal-1',
    name: 'Promotora Legal, S.A.',
    incorporationYear: 2022,
    ruc: 'RUC-LEGAL',
    legalRepresentative: { name: 'María Pérez', cedula: '8-111-222' },
    boardMembers: [
      { name: 'María Pérez', cedula: '8-111-222', position: 'Presidenta' },
      { name: 'Juan Gómez', cedula: '8-333-444', position: 'Secretario' }
    ],
    operationNotice: 'AV-2026-001',
    cssEmployerRegistered: false,
    shareholders: [{ name: 'María Pérez', cedula: '8-111-222', percentage: 100 }],
    isPrimary: true
  }));

  assert.deepEqual(profile.companies[0].legalRepresentative, { name: 'María Pérez', cedula: '8-111-222' });
  assert.equal(profile.companies[0].boardMembers[1].position, 'Secretario');
  assert.equal(profile.companies[0].operationNotice, 'AV-2026-001');
  assert.equal(profile.companies[0].cssEmployerRegistered, false);
});

test('el precio promedio de venta se calcula con ventas totales y unidades desarrolladas', () => {
  const profile = sanitizePromoterProfile({
    companies: [],
    developedVolume: 1500000,
    developedUnits: 10,
    averageProjectTicket: 999999
  });

  assert.equal(profile.averageProjectTicket, 150000);
  assert.equal(sanitizePromoterProfile({ developedVolume: 1500000, developedUnits: 0 }).averageProjectTicket, null);
});

test('los porcentajes de una sociedad deben sumar 100%', () => {
  assert.throws(() => sanitizePromoterProfile(baseProfile({
    name: 'Promotora Dos, S.A.',
    incorporationYear: 2021,
    ruc: 'RUC-2',
    shareholders: [{ name: 'Ana', cedula: '8-100-200', percentage: 80 }],
    isPrimary: true
  })), /sumar 100%/i);
});

test('la verificación del promotor exige los datos legales aportados durante el registro', () => {
  const complete = sanitizePromoterProfile(baseProfile({
    name: 'Promotora Verificable, S.A.',
    incorporationYear: 2024,
    ruc: 'RUC-VERIFY',
    legalRepresentative: { name: 'Ana Pérez', cedula: '8-100-200' },
    boardMembers: [{ name: 'Ana Pérez', cedula: '8-100-200', position: 'Presidenta' }],
    operationNotice: 'AO-123',
    cssEmployerRegistered: true,
    shareholders: [{ name: 'Ana Pérez', cedula: '8-100-200', percentage: 100 }],
    isPrimary: true
  }));
  assert.equal(promoterVerificationReadiness(complete).ready, true);

  const incomplete = sanitizePromoterProfile(baseProfile({
    name: 'Promotora Pendiente, S.A.',
    incorporationYear: 2024,
    isPrimary: true
  }));
  const readiness = promoterVerificationReadiness(incomplete);
  assert.equal(readiness.ready, false);
  assert.ok(readiness.missing.some(item => item.key === 'ruc'));
  assert.ok(readiness.missing.some(item => item.key === 'shareholders'));
});

test('el registro solicita el perfil legal y el administrador puede revisarlo antes de aprobar', () => {
  const registerHtml = read('public/register.html');
  const registerJs = read('public/js/register.js');
  const dashboard = read('public/js/dashboard.js');
  const authRoutes = read('routes/auth.js');
  const adminRoutes = read('routes/admin.js');

  assert.match(registerHtml, /id="promoterProfileWrap"/);
  assert.match(registerHtml, /id="promoterLegalRepresentativeName"/);
  assert.match(registerHtml, /id="promoterOperationNotice"/);
  assert.match(registerHtml, /datos de tu sociedad principal/i);
  assert.match(registerHtml, /añadir otras sociedades desde tu perfil de promotora/i);
  assert.equal((registerHtml.match(/password-visibility-toggle/g) || []).length, 2);
  assert.match(registerJs, /collectPromoterProfile/);
  assert.match(registerJs, /promoterProfile: roleReq === 'promoter'/);
  assert.match(dashboard, /Revisar datos del promotor/);
  assert.match(authRoutes, /promoterVerificationReadiness/);
  assert.match(adminRoutes, /promoter_verification_data_incomplete/);
});

test('crear un proyecto ya no depende del porcentaje global del perfil', () => {
  const portfolio = read('public/js/portfolio.js');
  const routes = read('routes/projects.js');
  assert.doesNotMatch(portfolio, /completion\.sufficient !== true/);
  assert.doesNotMatch(routes, /promoter_profile_incomplete/);
  assert.doesNotMatch(read('public/portfolio.html'), /profileRequiredBackdrop/);
});

test('la creación de proyecto ofrece modo manual y bloquea los datos de sociedades registradas', () => {
  const html = read('public/portfolio.html');
  const js = read('public/js/portfolio.js');
  const routes = read('routes/projects.js');

  assert.match(js, /Rellenar manualmente/);
  assert.match(html, /id="ld-manualPromoterName"/);
  assert.match(html, /id="ld-promoterRuc"/);
  assert.match(js, /control\.disabled = !manual/);
  assert.match(routes, /registeredCompanyLegalData\(body\.legalData, selectedPromoter, selectedCompany\)/);
  assert.match(routes, /La sociedad seleccionada no tiene RUC/);
});

test('datos legales muestran el representante heredado de la sociedad y separan garantía y régimen legal', () => {
  const html = read('public/portfolio.html');
  const js = read('public/js/portfolio.js');
  const routes = read('routes/projects.js');
  const syncService = read('services/promoterCompanySync.js');

  assert.doesNotMatch(html, /id="ld-legalRepresentativeName"/);
  assert.match(html, /id="ld-legalRepresentativeNameDisplay"/);
  assert.match(html, /Este dato procede del perfil del promotor/);
  assert.match(html, /id="ld-guaranteeType"/);
  assert.match(html, /value="trust">Fideicomiso/);
  assert.match(html, /value="mortgage">Hipoteca/);
  assert.match(html, /value="antichresis">Anticresis/);
  assert.match(html, /Finca individual sin Asociación/);
  assert.match(html, /Finca individual con Asociación de Residentes/);
  assert.match(js, /company\?\.legalRepresentative\?\.name/);
  assert.match(js, /selectedCompany\?\.legalRepresentative\?\.name/);
  assert.match(js, /company\?\.boardMembers/);
  assert.match(js, /catalogs\/trusts/);
  assert.match(routes, /assertCompleteCompanyGovernance/);
  assert.match(syncService, /'legalData\.legalRepresentative'/);
  assert.match(syncService, /'legalData\.boardMembers'/);
});

test('los editores del superadmin incluyen RUC y accionistas de la sociedad', () => {
  const dashboard = read('public/js/dashboard.js');
  const dashboardHtml = read('public/dashboard.html');
  const adminRoutes = read('routes/admin.js');
  assert.match(dashboard, /data-company-ruc/);
  assert.match(dashboard, /data-company-legal-representative/);
  assert.match(dashboard, /data-company-board-member-row/);
  assert.match(dashboard, /data-company-operation-notice/);
  assert.match(dashboard, /data-company-css-employer/);
  assert.match(dashboard, /data-company-shareholder-row/);
  assert.match(dashboard, /id="ep-ld-promoterRuc"/);
  assert.match(dashboard, /promoterCompanyId/);
  assert.match(dashboard, /admin-profile-content/);
  assert.match(dashboard, /admin-profile-footer/);
  assert.match(dashboardHtml, /admin-promoter-company-main/);
  assert.match(dashboardHtml, /width:min\(1120px, 100%\)/);
  assert.match(adminRoutes, /syncPromoterCompaniesToProjects\(user\)/);
});

test('promotor y superadmin pueden vincular sociedades registradas al editar proyectos', () => {
  const portfolio = read('public/js/portfolio.js');
  const dashboard = read('public/js/dashboard.js');
  const routes = read('routes/projects.js');
  const syncService = read('services/promoterCompanySync.js');

  assert.match(portfolio, /data-edit-portfolio-project/);
  assert.match(portfolio, /CAN_EDIT_PORTFOLIO_PROJECT = role === 'admin' \|\| role === 'promoter'/);
  assert.match(portfolio, /if \(!CAN_EDIT_PORTFOLIO_PROJECT \|\| !projectId\) return/);
  assert.match(portfolio, /function openPortfolioProjectEditor/);
  assert.match(portfolio, /id="portfolioEditCompany"/);
  assert.match(portfolio, /promoterEntryMode: 'registered'/);
  assert.match(portfolio, /Para modificar estos datos corporativos, utiliza Mi cuenta/);
  assert.match(dashboard, /id="ep-ld-promoterCompanySelect"/);
  assert.match(dashboard, /loadEditProjectCompanies/);
  assert.match(dashboard, /dashboardCompanyKey\(legal\.promoterRuc\)/);
  assert.match(routes, /const wantsRegistered = requestedLegalData\.promoterEntryMode === 'registered'/);
  assert.match(routes, /ruc: requestedLegalData\.promoterRuc/);
  assert.match(syncService, /'legalData\.promoterEntryMode': 'registered'/);
  assert.match(syncService, /'legalData\.promoterCompanyId': companyId/);
});

test('el perfil del promotor muestra el precio promedio calculado y mantiene el umbral del 90%', () => {
  const html = read('public/portfolio.html');
  const js = read('public/js/portfolio.js');
  const userModel = read('models/User.js');

  assert.match(html, /Volumen total de ventas/);
  assert.match(html, /Precio promedio de venta/);
  assert.match(html, /pp-averageProjectTicket[^>]+readonly/);
  assert.match(js, /syncProfileAverageSalePrice/);
  assert.match(userModel, /PROMOTER_PROFILE_MIN_COMPLETION = 90/);
});
