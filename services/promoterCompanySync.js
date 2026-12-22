const Project = require('../models/Project');

function plainShareholders(items = []) {
  return (Array.isArray(items) ? items : []).map(item => ({
    name: String(item?.name || '').trim(),
    cedula: String(item?.cedula || '').trim(),
    percentage: Number(item?.percentage) || 0
  }));
}

function plainBoardMembers(items = []) {
  return (Array.isArray(items) ? items : []).map(item => ({
    name: String(item?.name || '').trim(),
    cedula: String(item?.cedula || '').trim(),
    position: String(item?.position || '').trim()
  }));
}

async function syncPromoterCompaniesToProjects(user) {
  const companies = Array.isArray(user?.promoterProfile?.companies)
    ? user.promoterProfile.companies
    : [];
  const tenantKey = String(user?.tenantKey || '').trim();
  if (!user?._id || !tenantKey || !companies.length) return;

  const operations = companies.map(company => {
    const companyId = String(company?.companyId || company?._id || '').trim();
    if (!companyId) return null;
    const escapeRegex = value => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const legacyMatches = [];
    if (String(company.ruc || '').trim()) {
      legacyMatches.push({ 'legalData.promoterRuc': new RegExp(`^${escapeRegex(String(company.ruc).trim())}$`, 'i') });
    }
    if (String(company.name || '').trim()) {
      legacyMatches.push({ 'legalData.promoterLegalName': new RegExp(`^${escapeRegex(String(company.name).trim())}$`, 'i') });
    }
    return {
      updateMany: {
        filter: {
          tenantKey,
          assignedPromoters: user._id,
          $or: [
            { 'legalData.promoterCompanyId': companyId },
            {
              'legalData.promoterCompanyId': { $in: ['', null] },
              $or: legacyMatches.length ? legacyMatches : [{ _id: null }]
            }
          ]
        },
        update: {
          $set: {
            'legalData.promoterEntryMode': 'registered',
            'legalData.promoterCompanyId': companyId,
            'legalData.promoterName': user.name || user.email || '',
            'legalData.promoterLegalName': company.name || '',
            'legalData.promoterRuc': company.ruc || '',
            'legalData.legalRepresentative': {
              name: company.legalRepresentative?.name || '',
              cedula: company.legalRepresentative?.cedula || ''
            },
            'legalData.boardMembers': plainBoardMembers(company.boardMembers),
            'legalData.shareholders': plainShareholders(company.shareholders)
          }
        }
      }
    };
  }).filter(Boolean);

  if (operations.length) await Project.bulkWrite(operations, { ordered: false });
}

async function assertReferencedCompaniesPreserved(user, nextProfile = {}) {
  const previous = Array.isArray(user?.promoterProfile?.companies) ? user.promoterProfile.companies : [];
  const nextIds = new Set((Array.isArray(nextProfile?.companies) ? nextProfile.companies : [])
    .map(company => String(company?.companyId || company?._id || '').trim()).filter(Boolean));
  const removedIds = previous.map(company => String(company?.companyId || company?._id || '').trim())
    .filter(companyId => companyId && !nextIds.has(companyId));
  if (!removedIds.length) return;
  const linkedProject = await Project.findOne({
    tenantKey: user.tenantKey,
    assignedPromoters: user._id,
    'legalData.promoterEntryMode': 'registered',
    'legalData.promoterCompanyId': { $in: removedIds }
  }).select('name').lean();
  if (linkedProject) {
    const err = new Error(`No puedes eliminar una sociedad vinculada al proyecto "${linkedProject.name}".`);
    err.status = 409;
    throw err;
  }
}

module.exports = { syncPromoterCompaniesToProjects, assertReferencedCompaniesPreserved };
