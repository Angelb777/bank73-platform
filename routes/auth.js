// routes/auth.js
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Tenant = require('../models/Tenant');
const LegalAcceptance = require('../models/LegalAcceptance');
const { ROLES } = User;
const { REQUESTABLE_ROLES } = User;
const { promoterProfileCompletion } = User;
const auth = require('../middleware/auth');
const requireLegalAcceptance = require('../middleware/legalAcceptance');
const { hashPassword, isHashedPassword, verifyPassword } = require('../utils/passwords');
const audit = require('../utils/audit');
const { assignedTenantList, activeAvaluatorBankTenants, tenantKeyFromBankName } = require('../utils/tenants');
const { sanitizePromoterProfile, promoterVerificationReadiness } = require('../utils/promoterProfile');
const { syncPromoterCompaniesToProjects, assertReferencedCompaniesPreserved } = require('../services/promoterCompanySync');
const { loadLegalBundle } = require('../services/legalDocuments');

const router = express.Router();
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const isProd = process.env.NODE_ENV === 'production';
const MIN_PASSWORD_LENGTH = 12;

// ROLE-SEP: helper para firmar tokens incluyendo status
function signToken(user) {
  return jwt.sign(
    { userId: user._id.toString(), role: user.role, status: user.status, tenantKey: user.tenantKey },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );
}

// POST /api/auth/mobile-login
// Acceso exclusivo de avaluadores, independiente del tenant seleccionado en web.
router.post('/mobile-login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email y password requeridos' });
    }

    const norm = String(email).trim().toLowerCase();
    const users = await User.find({
      role: 'avaluador',
      email: { $regex: `^${esc(norm)}$`, $options: 'i' }
    }).limit(2);
    if (users.length !== 1 || !verifyPassword(password, users[0].password)) {
      return res.status(401).json({ error: 'Credenciales invalidas' });
    }

    const user = users[0];
    if (!isHashedPassword(user.password)) {
      user.password = hashPassword(password);
      await user.save();
    }
    if (user.status !== 'active') {
      return res.status(403).json({
        error: user.status === 'pending'
          ? 'Cuenta pendiente de activacion por un banco.'
          : 'Cuenta bloqueada.'
      });
    }

    const bankTenantKeys = activeAvaluatorBankTenants(user);
    if (!bankTenantKeys.length) {
      return res.status(403).json({ error: 'No tienes bancos activos asignados.' });
    }
    const activeTenantKey = bankTenantKeys[0];
    const token = jwt.sign(
      {
        userId: user._id.toString(),
        role: 'avaluador',
        status: user.status,
        tenantKey: activeTenantKey,
        tenantKeys: bankTenantKeys
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.MOBILE_JWT_EXPIRES_IN || '30d' }
    );

    await audit(req, 'auth.mobile_login_success', {
      tenantKey: activeTenantKey,
      actorUserId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      message: 'Login movil de avaluador correcto'
    });

    res.json({
      token,
      role: user.role,
      status: user.status,
      userId: user._id.toString(),
      tenantKey: activeTenantKey,
      tenantKeys: bankTenantKeys,
      name: user.name,
      email: user.email
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/auth/login
// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    // 👇 unifica cómo obtenemos tenantKey
    const tenantKey =
      req.tenant?.key || req.tenant?.tenantKey || req.tenantKey ||
      req.headers['x-tenant-key'] || req.headers['x-tenant'];

    if (!tenantKey) {
      return res.status(400).json({ error: 'Falta tenantKey en la petición' });
    }

    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email y password requeridos' });

    const norm = String(email).trim().toLowerCase();
    let user = await User.findOne({
      tenantKey,                                  // <-- usa el mismo tenantKey
      email: { $regex: `^${esc(norm)}$`, $options: 'i' }
    });

    // Bootstrap admin opcional
    if (!isProd && process.env.ALLOW_ADMIN_BOOTSTRAP === '1') {
      const admEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
      const admPass  = String(process.env.ADMIN_PASSWORD || '');
      const bootstrapConfigured = admEmail && admPass.length >= MIN_PASSWORD_LENGTH;
      if (bootstrapConfigured && norm === admEmail && password === admPass) {
        user = await User.findOneAndUpdate(
          { tenantKey, email: admEmail },         // <-- usa el mismo tenantKey
          {
            $set: {
              name: 'Administrador',
              password: hashPassword(admPass),
              role: 'admin',
              status: 'active',
              tenantKeys: [tenantKey]
            },
            $setOnInsert: { tenantKey, email: admEmail }
          },
          { new: true, upsert: true }
        );
      }
    }

    if (!user || !verifyPassword(password, user.password)) {
      if (!isProd) {
        console.warn('[LOGIN 401]', { tenantKey, email: norm, found: !!user });
      }
      await audit(req, 'auth.login_failed', {
        tenantKey,
        actorEmail: norm,
        status: 'failure',
        message: 'Credenciales inválidas',
        metadata: { email: norm, foundUser: !!user }
      });
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    if (!isHashedPassword(user.password)) {
      user.password = hashPassword(password);
      await user.save();
    }

    if (user.status !== 'active') {
      const reason = user.status === 'pending'
        ? 'Cuenta pendiente de aprobación por un administrador.'
        : 'Cuenta bloqueada por un administrador.';
      await audit(req, 'auth.login_blocked', {
        tenantKey,
        actorUserId: user._id,
        actorEmail: user.email,
        actorRole: user.role,
        targetType: 'user',
        targetId: user._id,
        status: 'blocked',
        message: reason,
        metadata: { userStatus: user.status }
      });
      return res.status(403).json({ error: reason, status: user.status });
    }

    // 👇 FIRMA el token con el mismo tenantKey calculado
    const allowedTenantKeys = assignedTenantList(user);
    const activeTenantKey = allowedTenantKeys.includes(String(tenantKey))
      ? tenantKey
      : allowedTenantKeys[0];

    if (!activeTenantKey) {
      return res.status(403).json({ error: 'No tienes tenants asignados.' });
    }

    const token = jwt.sign(
      {
        userId: user._id.toString(),
        role: user.role,
        status: user.status,
        tenantKey: activeTenantKey,
        tenantKeys: allowedTenantKeys
      },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    await audit(req, 'auth.login_success', {
      tenantKey: activeTenantKey,
      actorUserId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      message: 'Login correcto'
    });

    res.json({
      token,
      role: user.role,
      status: user.status,
      userId: user._id.toString(),
      tenantKey: activeTenantKey,
      tenantKeys: allowedTenantKeys,
      name: user.name,
      email: user.email
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/auth/register
// ROLE-SEP: crea usuario en estado 'pending' y guarda roleRequested (bank|promoter|commercial)
// No inicia sesión automáticamente.
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, roleRequested } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email y password son requeridos' });
    }
    if (String(password).length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.` });
    }

    const legalBundle = loadLegalBundle();
    if (!legalBundle.acceptanceEnabled) {
      return res.status(503).json({ error: 'Los documentos legales no están disponibles para aceptación.' });
    }
    if (String(req.body?.legalVersion || '') !== legalBundle.version) {
      return res.status(409).json({ error: 'La versión de los documentos legales ha cambiado. Revísalos de nuevo.', legalVersion: legalBundle.version });
    }
    if (req.body?.termsAccepted !== true || req.body?.ndaAccepted !== true || req.body?.privacyAcknowledged !== true) {
      return res.status(400).json({ error: 'Debes aceptar los términos y el NDA y confirmar la lectura de la política de privacidad.' });
    }

    // Validar roleRequested (acepta todos los nuevos menos 'admin')
const requested = String(roleRequested || '').trim().toLowerCase();

const allowedRequested = Array.isArray(REQUESTABLE_ROLES)
  ? REQUESTABLE_ROLES
  : ['bank','promoter','commercial','gerencia','socios','contable','financiero','legal','tecnico','avaluador'];

if (!allowedRequested.includes(requested)) {
  return res.status(400).json({ error: 'roleRequested inválido' });
}

    const bankName = String(req.body?.bankName || req.body?.banco || '').trim().slice(0, 180);
    if (requested === 'bank' && !bankName) {
      return res.status(400).json({ error: 'Selecciona el banco.' });
    }

    const normEmail = String(email).trim().toLowerCase();
    const exists = await User.findOne({ tenantKey: req.tenantKey, email: normEmail });
    if (exists) return res.status(409).json({ error: 'El email ya está registrado' });

    const userPayload = {
      tenantKey: req.tenantKey,
      name,
      email: normEmail,
      password: hashPassword(password),
      role: 'bank',               // ROLE-SEP: valor por defecto del schema, no habilita acceso
      status: 'pending',          // ROLE-SEP: pendiente hasta aprobación de admin
      roleRequested: requested,    // ROLE-SEP
      tenantKeys: [req.tenantKey],
      bankName: requested === 'bank' ? bankName : '',
      bankTenantKey: requested === 'bank' ? tenantKeyFromBankName(bankName) : ''
    };

    if (requested === 'promoter') {
      userPayload.promoterProfile = sanitizePromoterProfile(req.body?.promoterProfile || req.body?.perfilPromotor || {}, { requireAny: true });
      const readiness = promoterVerificationReadiness(userPayload.promoterProfile || {});
      if (!readiness.ready) {
        return res.status(400).json({
          error: `Completa los datos obligatorios del promotor: ${readiness.missing.map(item => item.label).join(', ')}.`,
          code: 'promoter_verification_data_incomplete',
          missingFields: readiness.missing
        });
      }
    }

    const tenant = req.tenantKey
      ? await Tenant.findOne({ tenantKey: req.tenantKey }).select('name').lean()
      : null;
    const user = await User.create(userPayload);
    const forwarded = req.headers['x-forwarded-for'];
    const documentHashes = {
      terms: legalBundle.documents.terms.hash,
      privacy: legalBundle.documents.privacy.hash,
      legalNotice: legalBundle.documents.legal_notice.hash
    };
    try {
      await LegalAcceptance.create({
        userId: user._id,
        version: legalBundle.version,
        termsAccepted: true,
        ndaAccepted: true,
        privacyAcknowledged: true,
        acceptedAt: new Date(),
        tenantKeyAtAcceptance: String(req.tenantKey || ''),
        tenantNameAtAcceptance: String(tenant?.name || ''),
        documentHashes,
        ip: forwarded ? String(forwarded).split(',')[0].trim() : (req.ip || req.socket?.remoteAddress || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 1000),
        channel: String(req.body?.legalChannel || '').toLowerCase() === 'mobile' ? 'mobile' : 'web'
      });
    } catch (error) {
      await User.deleteOne({ _id: user._id });
      throw error;
    }

    await audit(req, 'auth.register_requested', {
      tenantKey: req.tenantKey,
      actorUserId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      status: 'info',
      message: 'Registro pendiente de aprobación',
      metadata: { roleRequested: user.roleRequested, name: user.name }
    });

    // ROLE-SEP: no devolvemos token: cuenta pendiente
    return res.status(201).json({
      message: 'Registro recibido. Tu cuenta está pendiente de aprobación por un administrador.',
      status: 'pending',
      roleRequested: user.roleRequested,
      legalVersion: legalBundle.version
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Lista de roles (si la UI la pide)
router.get('/roles', (_req, res) => res.json({ roles: ROLES })); // ROLE-SEP

// Quién soy
router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findOne(
      { _id: req.user.userId },
      { password: 0 }
    );
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
    const allowedTenantKeys = assignedTenantList(user);
    const activeTenantKey = allowedTenantKeys.includes(String(req.user.tenantKey))
      ? req.user.tenantKey
      : allowedTenantKeys[0];
    const tenant = activeTenantKey
      ? await Tenant.findOne({ tenantKey: activeTenantKey }).select('name').lean()
      : null;
    res.json({
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,       // ROLE-SEP
      status: user.status,   // ROLE-SEP
      tenantKey: activeTenantKey,
      tenantKeys: allowedTenantKeys,
      tenantName: tenant?.name || '',
      bankName: user.bankName || '',
      promoterProfile: user.promoterProfile || null,
      promoterCategory: user.promoterCategory || 'No definido',
      promoterProfileCompletion: promoterProfileCompletion(user.promoterProfile || {})
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Eliminación voluntaria de la cuenta autenticada. Los registros operativos
// conservan su trazabilidad, pero dejan de estar vinculados a una cuenta activa.
router.post('/account-deletion', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
    if (user.role === 'admin') {
      const otherActiveAdmins = await User.countDocuments({
        tenantKey: user.tenantKey,
        role: 'admin',
        status: 'active',
        _id: { $ne: user._id }
      });
      if (!otherActiveAdmins) {
        return res.status(409).json({ error: 'No puedes eliminar la única cuenta administradora. Crea o activa otro administrador primero.' });
      }
    }

    const password = String(req.body?.password || '');
    const confirmation = String(req.body?.confirmation || '').trim().toUpperCase();
    if (confirmation !== 'ELIMINAR') {
      return res.status(400).json({ error: 'Escribe ELIMINAR para confirmar.' });
    }
    if (!password || !verifyPassword(password, user.password)) {
      return res.status(400).json({ error: 'La contraseña no es correcta.' });
    }

    await audit(req, 'auth.account_deleted', {
      tenantKey: user.tenantKey,
      actorUserId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      message: 'Cuenta eliminada por el propio usuario'
    });

    await LegalAcceptance.deleteMany({ userId: user._id });
    await User.deleteOne({ _id: user._id });

    return res.json({ ok: true, message: 'Tu cuenta ha sido eliminada.' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

router.get('/promoter-profile', auth, requireLegalAcceptance, async (req, res) => {
  try {
    const user = await User.findOne({ _id: req.user.userId, tenantKey: req.user.tenantKey }, { password: 0 });
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
    if (user.role !== 'promoter') return res.status(403).json({ error: 'Solo disponible para promotores.' });
    res.json({
      promoterProfile: user.promoterProfile || null,
      promoterCategory: user.promoterCategory || 'No definido',
      promoterProfileCompletion: promoterProfileCompletion(user.promoterProfile || {})
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.patch('/promoter-profile', auth, requireLegalAcceptance, async (req, res) => {
  try {
    const user = await User.findOne({ _id: req.user.userId, tenantKey: req.user.tenantKey });
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
    if (user.role !== 'promoter') return res.status(403).json({ error: 'Solo disponible para promotores.' });

    const nextProfile = sanitizePromoterProfile(req.body?.promoterProfile || req.body?.perfilPromotor || req.body || {}, { requireAny: true });
    await assertReferencedCompaniesPreserved(user, nextProfile);
    user.promoterProfile = nextProfile;
    await user.save();
    await syncPromoterCompaniesToProjects(user);

    await audit(req, 'auth.promoter_profile_updated', {
      targetType: 'user',
      targetId: user._id,
      message: 'Perfil de promotora actualizado por el promotor',
      metadata: { promoterCategory: user.promoterCategory }
    });

    res.json({
      ok: true,
      promoterProfile: user.promoterProfile || null,
      promoterCategory: user.promoterCategory || 'No definido',
      promoterProfileCompletion: promoterProfileCompletion(user.promoterProfile || {})
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

/* ======== DEV ONLY: diagnóstico útil ======== */
if (!isProd) {
  router.get('/dev/users', async (req, res) => {
    const users = await User.find({ tenantKey: req.tenantKey }, { password: 0 }).sort({ createdAt: -1 });
    res.json({ tenantKey: req.tenantKey, count: users.length, users });
  });
}

module.exports = router;
