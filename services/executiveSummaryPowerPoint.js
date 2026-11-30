'use strict';

const PptxGenJS = require('pptxgenjs');

const COLORS = {
  navy: '123B6D', dark: '071D36', blue: '3B82F6', cyan: '0EA5E9',
  purple: '8B5CF6', green: '10B981', text: '172033', muted: '64748B',
  pale: 'F4F7FB', white: 'FFFFFF', line: 'D7DFEC'
};

function imageData(media) {
  const value = typeof media === 'string' ? media : media?.path;
  return /^data:image\/(png|jpeg);base64,/i.test(String(value || '')) ? value : null;
}

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatNumber(value) {
  return number(value).toLocaleString('en-US');
}

function sectionForChart(title = '') {
  const key = String(title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (key.includes('periodo')) return ['PERIODO', COLORS.blue];
  if (/minuta|legal/.test(key)) return ['RESUMEN LEGAL', COLORS.purple];
  if (/construccion|modelo|duracion|permiso/.test(key)) return ['RESUMEN TECNICO', COLORS.cyan];
  if (/fase|finanz|credito|cobertura|deuda|desembols|amortiz|composicion de usos/.test(key)) return ['RESUMEN FINANCIERO', COLORS.green];
  return ['RESUMEN COMERCIAL', COLORS.blue];
}

function addFooter(slide, projectName, page) {
  slide.addText(projectName || 'Proyecto', { x: 0.55, y: 7.15, w: 9.5, h: 0.18, fontFace: 'Aptos', fontSize: 8, color: COLORS.muted, margin: 0 });
  slide.addText(String(page), { x: 12.1, y: 7.15, w: 0.65, h: 0.18, fontFace: 'Aptos', fontSize: 8, color: COLORS.muted, align: 'right', margin: 0 });
}

function addChartSlide(pptx, { title, data, projectName, page }) {
  const slide = pptx.addSlide();
  slide.background = { color: COLORS.pale };
  const [section, accent] = sectionForChart(title);
  slide.addText(section, { x: 0.55, y: 0.35, w: 3.4, h: 0.24, fontFace: 'Aptos', fontSize: 10, bold: true, color: accent, charSpacing: 1.4, margin: 0 });
  slide.addText(title, { x: 0.55, y: 0.72, w: 12.2, h: 0.52, fontFace: 'Aptos Display', fontSize: 24, bold: true, color: COLORS.text, margin: 0, breakLine: false, fit: 'shrink' });
  slide.addImage({ data, x: 0.72, y: 1.5, w: 11.9, h: 5.25, transparency: 0 });
  addFooter(slide, projectName, page);
}

function addEvidenceSlides(pptx, evidence, projectName, startPage) {
  let page = startPage;
  for (let index = 0; index < evidence.length; index += 2) {
    const slide = pptx.addSlide();
    slide.background = { color: COLORS.pale };
    slide.addText('EVIDENCIA FOTOGRAFICA', { x: 0.55, y: 0.35, w: 4, h: 0.24, fontFace: 'Aptos', fontSize: 10, bold: true, color: COLORS.cyan, charSpacing: 1.3, margin: 0 });
    slide.addText('Antes y después', { x: 0.55, y: 0.72, w: 6, h: 0.5, fontFace: 'Aptos Display', fontSize: 24, bold: true, color: COLORS.text, margin: 0 });
    evidence.slice(index, index + 2).forEach((item, itemIndex) => {
      const x = itemIndex === 0 ? 0.7 : 6.85;
      slide.addText(item.tag === 'AFTER' ? 'DESPUES' : 'ANTES', { x, y: 1.42, w: 5.75, h: 0.28, fontFace: 'Aptos', fontSize: 11, bold: true, color: item.tag === 'AFTER' ? COLORS.green : COLORS.muted, margin: 0 });
      slide.addImage({ data: item.data, x, y: 1.82, w: 5.75, h: 4.85 });
    });
    addFooter(slide, projectName, page++);
  }
  return page;
}

async function buildExecutiveSummaryPowerPoint({ summary = {}, datasets = {}, charts = {}, beforeAfter = [] }) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'TrustForBanks';
  pptx.company = 'TrustForBanks';
  pptx.subject = 'Resumen global del proyecto';
  pptx.title = `Resumen global - ${summary.projectName || 'Proyecto'}`;
  pptx.lang = 'es-ES';
  pptx.theme = {
    headFontFace: 'Aptos Display', bodyFontFace: 'Aptos', lang: 'es-ES'
  };

  const cover = imageData(summary.coverImage);
  const logo = imageData(summary.logoImage);
  const coverSlide = pptx.addSlide();
  coverSlide.background = { color: COLORS.navy };
  if (cover) coverSlide.addImage({ data: cover, x: 0, y: 0, w: 13.333, h: 7.5, transparency: 0 });
  coverSlide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 7.5, line: { color: COLORS.dark, transparency: 100 }, fill: { color: COLORS.dark, transparency: cover ? 24 : 0 } });
  if (logo) coverSlide.addImage({ data: logo, x: 0.7, y: 0.55, w: 2.25, h: 0.9 });
  coverSlide.addText(summary.periodLabel ? 'INFORME DE AVANCES' : 'RESUMEN GLOBAL', { x: 0.72, y: 2.28, w: 5.5, h: 0.28, fontFace: 'Aptos', fontSize: 12, bold: true, color: 'BFD2E8', charSpacing: 1.8, margin: 0 });
  coverSlide.addText(summary.projectName || 'Proyecto', { x: 0.68, y: 2.72, w: 10.9, h: 0.85, fontFace: 'Aptos Display', fontSize: 34, bold: true, color: COLORS.white, margin: 0, fit: 'shrink' });
  coverSlide.addText(summary.promoterCompanyName || summary.promoterName || '', { x: 0.72, y: 3.72, w: 8.5, h: 0.35, fontFace: 'Aptos', fontSize: 16, color: 'EAF2FB', margin: 0 });
  coverSlide.addText(summary.periodLabel || `Actualizado ${summary.updatedAt ? new Date(summary.updatedAt).toLocaleDateString('es-ES') : ''}`, { x: 0.72, y: 6.68, w: 7, h: 0.28, fontFace: 'Aptos', fontSize: 11, color: 'DCEBFA', margin: 0 });

  let page = 2;
  const overview = pptx.addSlide();
  overview.background = { color: COLORS.pale };
  overview.addText('RESUMEN EJECUTIVO', { x: 0.55, y: 0.35, w: 3.2, h: 0.24, fontFace: 'Aptos', fontSize: 10, bold: true, color: COLORS.blue, charSpacing: 1.4, margin: 0 });
  overview.addText('Situación actual del proyecto', { x: 0.55, y: 0.72, w: 8, h: 0.5, fontFace: 'Aptos Display', fontSize: 26, bold: true, color: COLORS.text, margin: 0 });
  const project = datasets.project || {};
  const kpis = [
    ['Progreso global', `${formatNumber(datasets.kpis?.progressPct)}%`, COLORS.blue],
    ['Unidades', formatNumber(project.unitsTotal ?? summary.units?.total), COLORS.purple],
    ['Vendidas', formatNumber(project.unitsSold ?? summary.units?.sold), COLORS.green],
    ['Alertas', formatNumber(summary.alerts?.length), 'EF4444']
  ];
  kpis.forEach(([label, value, color], index) => {
    const x = 0.72 + index * 3.12;
    overview.addText(label, { x, y: 2.05, w: 2.7, h: 0.25, fontFace: 'Aptos', fontSize: 11, color: COLORS.muted, margin: 0, align: 'center' });
    overview.addText(value, { x, y: 2.48, w: 2.7, h: 0.65, fontFace: 'Aptos Display', fontSize: 28, bold: true, color, margin: 0, align: 'center', fit: 'shrink' });
  });
  overview.addText('El archivo refleja las gráficas y los datos visibles en el resumen al iniciar la exportación.', { x: 1.2, y: 4.25, w: 10.9, h: 0.5, fontFace: 'Aptos', fontSize: 17, color: COLORS.text, align: 'center', margin: 0 });
  addFooter(overview, summary.projectName, page++);

  Object.entries(charts || {}).forEach(([title, data]) => {
    if (!/^data:image\/(png|jpeg);base64,/i.test(String(data || ''))) return;
    addChartSlide(pptx, { title, data, projectName: summary.projectName, page: page++ });
  });

  const notes = Array.isArray(datasets.alerts?.notes) ? datasets.alerts.notes : [];
  const alerts = Array.isArray(summary.alerts) ? summary.alerts : [];
  if (notes.length || alerts.length) {
    const slide = pptx.addSlide();
    slide.background = { color: COLORS.pale };
    slide.addText('RIESGOS Y CONCLUSIONES', { x: 0.55, y: 0.35, w: 4, h: 0.24, fontFace: 'Aptos', fontSize: 10, bold: true, color: 'EF4444', charSpacing: 1.3, margin: 0 });
    slide.addText('Seguimiento ejecutivo', { x: 0.55, y: 0.72, w: 7, h: 0.5, fontFace: 'Aptos Display', fontSize: 26, bold: true, color: COLORS.text, margin: 0 });
    const riskText = alerts.slice(0, 8).map(item => `${item.name || item.type || 'Vencimiento'}: ${item.due ? new Date(item.due).toLocaleDateString('es-ES') : 'sin fecha'}`).join('\n');
    const notesText = notes.slice(0, 8).join('\n');
    slide.addText('Vencimientos', { x: 0.72, y: 1.65, w: 5.75, h: 0.32, fontFace: 'Aptos', fontSize: 15, bold: true, color: 'EF4444', margin: 0 });
    slide.addText(riskText || 'Sin vencimientos críticos', { x: 0.72, y: 2.08, w: 5.75, h: 4.5, fontFace: 'Aptos', fontSize: 14, color: COLORS.text, breakLine: false, valign: 'top', margin: 0.05, fit: 'shrink' });
    slide.addText('Conclusiones', { x: 6.85, y: 1.65, w: 5.75, h: 0.32, fontFace: 'Aptos', fontSize: 15, bold: true, color: COLORS.blue, margin: 0 });
    slide.addText(notesText || 'Sin observaciones', { x: 6.85, y: 2.08, w: 5.75, h: 4.5, fontFace: 'Aptos', fontSize: 14, color: COLORS.text, breakLine: false, valign: 'top', margin: 0.05, fit: 'shrink' });
    addFooter(slide, summary.projectName, page++);
  }

  page = addEvidenceSlides(pptx, beforeAfter.filter(item => imageData(item.data)), summary.projectName, page);
  return Buffer.from(await pptx.write({ outputType: 'nodebuffer', compression: true }));
}

module.exports = { buildExecutiveSummaryPowerPoint };
