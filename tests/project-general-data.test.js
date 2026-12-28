const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Project = require('../models/Project');

const root = path.join(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

test('project general data supports the new typologies and preserves legacy values', () => {
  assert.deepEqual(Project.PROJECT_TYPES.slice(0, 5), [
    'Residencial unifamiliar',
    'Viviendas adosadas (dúplex)',
    'Edificio de apartamentos',
    'Comercial',
    'Mixto'
  ]);
  assert.ok(Project.PROJECT_TYPES.includes('Residencial vertical PH'));
});

test('project origin, property regime and structured Google location are persisted', () => {
  const project = new Project({
    name: 'Proyecto de prueba',
    projectOrigin: 'repossessed',
    propertyRegime: 'horizontal_property',
    location: 'Costa del Este, Panamá',
    province: 'Panamá',
    district: 'Panamá',
    corregimiento: 'Juan Díaz',
    googlePlaceId: 'place-123',
    coordinates: { lat: 9.0123, lng: -79.4567 },
    parentParcelBoundary: {
      type: 'Polygon',
      coordinates: [[[-79.46, 9.01], [-79.45, 9.01], [-79.45, 9.00], [-79.46, 9.01]]]
    }
  });

  assert.equal(project.validateSync(), undefined);
  assert.equal(project.projectOrigin, 'repossessed');
  assert.equal(project.propertyRegime, 'horizontal_property');
  assert.equal(project.district, 'Panamá');
  assert.equal(project.corregimiento, 'Juan Díaz');
  assert.equal(project.googlePlaceId, 'place-123');
  assert.equal(project.parentParcelBoundary.type, 'Polygon');
  assert.equal(project.parentParcelBoundary.coordinates[0].length, 4);
});

test('invalid project origin and property regime are rejected by the schema', () => {
  const project = new Project({ projectOrigin: 'used', propertyRegime: 'unknown' });
  const error = project.validateSync();
  assert.ok(error?.errors?.projectOrigin);
  assert.ok(error?.errors?.propertyRegime);
});

test('legal guarantee supports trust, mortgage and antichresis', () => {
  assert.deepEqual(Project.GUARANTEE_TYPES, ['', 'trust', 'mortgage', 'antichresis']);
  const project = new Project({
    propertyRegime: 'individual_with_residents_association',
    legalData: {
      guaranteeType: 'antichresis',
      legalRepresentative: { name: 'Ana Pérez', cedula: '8-123-456' }
    }
  });
  assert.equal(project.validateSync(), undefined);
  assert.equal(project.legalData.guaranteeType, 'antichresis');
});

test('technical creation stores parent parcel, infrastructure, one zoning and streets', () => {
  const project = new Project({
    technicalData: {
      parentParcelNumber: 'Finca 12345',
      parentParcelLocationCode: '8A-42',
      parentParcelOwner: 'Propietaria, S.A.',
      roadOwnership: 'mixed',
      aqueductType: 'idaan_public',
      wastewaterType: 'ptar',
      zoning: 'R2',
      waterTank: { hasTank: true, capacityLiters: 25000 },
      streets: [{ name: 'Calle A', ownership: 'private', phase: 'Etapa 1' }]
    }
  });
  assert.equal(project.validateSync(), undefined);
  assert.equal(project.technicalData.zoning, 'R2');
  assert.equal(project.technicalData.waterTank.capacityLiters, 25000);
  assert.equal(project.technicalData.streets[0].name, 'Calle A');

  const invalid = new Project({ technicalData: { zoning: 'R1,R2' } });
  assert.ok(invalid.validateSync()?.errors?.['technicalData.zoning']);
});

test('creation UI sends new general data and initializes Google Maps from protected config', () => {
  const html = read('public/portfolio.html');
  const js = read('public/js/portfolio.js');
  const routes = read('routes/projects.js');

  assert.match(html, /id="pProjectOrigin"/);
  assert.match(html, /id="pPropertyRegime"/);
  assert.match(html, /id="pLocationMap"/);
  assert.match(html, /id="filterProjectOrigin"/);
  assert.match(js, /projectOrigin,/);
  assert.match(js, /propertyRegime,/);
  assert.match(js, /googlePlaceId:/);
  assert.match(html, /id="pLocationAutocompleteHost"/);
  assert.match(js, /new PlaceAutocompleteElement/);
  assert.match(js, /place\.fetchFields/);
  assert.match(html, /id="pDrawParcelBoundary"/);
  assert.match(js, /parentParcelBoundary/);
  assert.match(js, /new google\.maps\.Polygon/);
  assert.match(js, /pLocationProvince: googleAddressComponent/);
  assert.match(js, /pLocationDistrict: googleAddressComponent/);
  assert.match(js, /pLocationCorregimiento: googleAddressComponent/);
  assert.match(js, /addressInput\.hidden = false/);
  assert.doesNotMatch(js, /addressInput\.hidden = true/);
  assert.match(routes, /sanitizeParentParcelBoundary/);
  assert.match(html, /id="td-parentParcelNumber"/);
  assert.match(html, /id="td-parentParcelOwner"/);
  assert.match(html, /id="td-roadOwnership"/);
  assert.match(html, /id="td-aqueductType"/);
  assert.match(html, /id="td-wastewaterType"/);
  assert.match(html, /id="td-zoning"/);
  assert.match(html, /id="td-waterTankHas"/);
  assert.match(html, /id="createStreets"/);
  assert.match(html, /id="createLots"/);
  assert.match(js, /function collectCreateTechnicalLots/);
  assert.match(js, /if \(technicalLots\.length\) return technicalLots/);
  assert.match(js, /Cantidad unidades \(opcional\)/);
  assert.doesNotMatch(js, /new google\.maps\.places\.Autocomplete/);
  assert.match(js, /window\.gm_authFailure/);
  assert.match(js, /Activa la facturación de Google Maps Platform/);
  assert.match(routes, /GOOGLE_MAPS_BROWSER_API_KEY/);
  assert.match(routes, /router\.get\('\/config\/maps'/);
});

test('project title opens the general editor with description and map without losing a saved boundary', () => {
  const projectJs = read('public/js/project.js');
  const portfolioJs = read('public/js/portfolio.js');
  const css = read('public/css/project-unified.css');

  assert.match(projectJs, /unifiedAppbarProjectName/);
  assert.match(projectJs, /openProjectGeneralEditor/);
  assert.match(projectJs, /if \(reviewBanner\) reviewBanner\.style\.display = 'none';\s*\}\s*\}\s*const PROJECT_GENERAL_TYPES/);
  assert.match(projectJs, /id="projectGeneralDescription"/);
  assert.match(projectJs, /id="projectGeneralMap"/);
  assert.match(projectJs, /parentParcelBoundary: projectGeneralBoundaryGeoJson\(\)/);
  assert.match(projectJs, /if \(!projectGeneralMap\) return projectGeneralSavedBoundary/);
  assert.match(portfolioJs, /if \(!portfolioEditorMap\) return portfolioEditorSavedBoundary/);
  assert.match(css, /\.project-general-editor/);
  assert.match(css, /body:not\(\.light-theme\) \.modal\.project-general-editor/);
  assert.match(css, /body:not\(\.light-theme\) \.project-general-editor-grid input/);
  assert.doesNotMatch(css, /\.unified-project-name\.is-editable::before/);
});
