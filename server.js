// server.js
require('dotenv').config();
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env.local'), override: true });
const fs = require('fs');
const express = require('express');
const mongoose = require('mongoose');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const morgan = require('morgan');
const cron = require('node-cron');
const jwt = require('jsonwebtoken');

// Middlewares propios
const authMw = require('./middleware/auth');
const { requireActiveUser } = require('./middleware/auth');
const requireLegalAcceptance = require('./middleware/legalAcceptance');
const errorMw = require('./middleware/error');
const bankReadOnly = require('./middleware/bankReadOnly');
const denyAvaluatorBackoffice = require('./middleware/avaluatorBackoffice');
const { requireDeletePin } = require('./utils/deletePin');
const audit = require('./utils/audit');

// Rutas
const authRoutes = require('./routes/auth');
const legalRoutes = require('./routes/legal');
const projectRoutes = require('./routes/projects');
const milestoneRoutes = require('./routes/milestones');
const documentRoutes = require('./routes/documents');
const loanRoutes = require('./routes/loans');
const budgetRoutes = require('./routes/budget');
const inventoryRoutes = require('./routes/inventory');
const financeRoutes = require('./routes/finance');
const adminRoutes = require('./routes/admin');
const processRoutes = require('./routes/process');

const unitsRoutes = require('./routes/units');
const commercialFolderRoutes = require('./routes/commercialFolders');
const unitDocFolderRoutes = require('./routes/unitDocFolders');
const exportRoutes = require('./routes/export');
const ventasRoutes = require('./routes/ventas');
const importWordRoutes = require('./routes/import-word.routes');
const providerRoutes = require('./routes/providers');

const permitRoutes = require('./routes/permits');
const chatRoutes = require('./routes/chat');
const bankRoutes = require('./routes/bank');
const fundingRoutes = require('./routes/funding');
const mobileAvaluatorRoutes = require('./routes/mobileAvaluator');
const crmRoutes = require('./routes/crm');
const crmPublicRoutes = require('./routes/crmPublic');

const app = express();

const exportPdfRoutes = require('./routes/export.routes');

// ------- Safety nets de proceso -------
process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err);
});

/* =========================================================================
   Seguridad / middlewares base
   ========================================================================= */
const isProd = process.env.NODE_ENV === 'production';
const jsonLimit = process.env.JSON_BODY_LIMIT || '25mb';
const allowedOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

app.use(cors({
  credentials: true,
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (!isProd) return cb(null, true);
    if (allowedOrigins.length === 0) return cb(null, false);
    return cb(null, allowedOrigins.includes(origin));
  }
}));
app.use(compression({ threshold: 1024 }));
if (!isProd) {
  app.use(morgan('dev'));
}
app.use(express.json({ limit: jsonLimit }));
app.use(express.urlencoded({ extended: true, limit: jsonLimit }));

function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, value] of hits) {
      if (!value || value.resetAt <= now) hits.delete(key);
    }
  }, Math.max(60 * 1000, windowMs));
  cleanup.unref?.();

  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip}:${req.method}:${req.baseUrl || ''}${req.path || ''}`;
    const current = hits.get(key);

    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    current.count += 1;

    if (current.count > max) {
      const retryAfter = Math.ceil((current.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      audit(req, 'security.rate_limited', {
        tenantKey: req.tenantKey,
        status: 'blocked',
        message: message || 'Demasiadas peticiones',
        metadata: { path: req.originalUrl, method: req.method, retryAfter, count: current.count }
      });
      return res.status(429).json({ error: message || 'Demasiadas peticiones. Inténtalo de nuevo en unos minutos.' });
    }

    return next();
  };
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.'
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 80,
  message: 'Demasiadas subidas en poco tiempo. Espera unos minutos.'
});

// En desarrollo no cacheamos nada. En produccion permitimos revalidacion
// de JS/CSS para no descargar project.js completo en cada visita.
app.use((req, res, next) => {
  const isHtml = ['/', '/dashboard', '/portfolio', '/project', '/login', '/register'].includes(req.path) ||
    req.path.endsWith('.html');
  const isAsset = req.path.endsWith('.css') || req.path.endsWith('.js');
  if (isHtml || (!isProd && isAsset)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
  }
  next();
});

/* =========================================================================
   Static
   ========================================================================= */
const staticMaxAge = process.env.STATIC_MAX_AGE || '1h';
const staticOptions = isProd
  ? { etag: true, lastModified: true, maxAge: staticMaxAge }
  : {};
const builtAssetRoutes = {
  '/js/project.js': 'project.min.js',
  '/js/project-unified.js': 'project-unified.min.js',
  '/css/theme.css': 'theme.min.css',
  '/css/project-unified.css': 'project-unified.min.css'
};
if (isProd) {
  Object.entries(builtAssetRoutes).forEach(([routePath, filename]) => {
    const builtPath = path.join(__dirname, 'public', 'dist', filename);
    app.get(routePath, (req, res, next) => {
      if (!fs.existsSync(builtPath)) return next();
      res.sendFile(builtPath);
    });
  });
}
app.use('/assets', express.static(path.join(__dirname, 'assets'), staticOptions));
app.use(express.static(path.join(__dirname, 'public'), staticOptions));

/* =========================================================================
   Mongo
   ========================================================================= */
const { MONGO_URI, PORT = 3000 } = process.env;

if (!MONGO_URI) {
  console.error('[Mongo] Falta MONGO_URI (Render env var).');
}

mongoose.set('strictQuery', true);
const mongoReady = mongoose.connect(MONGO_URI, {})
  .then(() => {
    console.log('[Mongo] Conectado');
    console.log('[Mongo] DB NAME =>', mongoose.connection.db.databaseName);
  })
  .catch((err) => {
    console.error('[Mongo] Error de conexión:', err.message);
  });

/* =========================================================================
   Health
   ========================================================================= */
app.get('/health', (req, res) => {
  const state = mongoose.connection.readyState; // 1 connected
  res.json({ status: 'ok', mongo: state === 1 ? 'connected' : state });
});

/* =========================================================================
   TENANT middleware ROBUSTO (para /api)
   ========================================================================= */
function tenantMw(req, _res, next) {
  let t =
    req.headers['x-tenant-key'] ||
    req.headers['x-tenant'] ||
    req.query?.tenantKey ||
    req.body?.tenantKey ||
    req.tenantKey;

  // fallback JWT
  if (!t) {
    const authHeader = req.header('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (token && process.env.JWT_SECRET) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        t = decoded?.tenantKey || t;
      } catch (_) {}
    }
  }

  req.tenantKey = t || req.tenantKey;
  req.tenant = req.tenant || { key: req.tenantKey, tenantKey: req.tenantKey };
  next();
}

// Prefijo API con tenantMw (AFECTA a todo /api)
app.use('/api', tenantMw);

/* =========================================================================
   Rutas públicas AUTH
   ========================================================================= */
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/legal', legalRoutes);
app.use('/api/crm-public', crmPublicRoutes);

// API movil del avaluador: autenticacion comun y superficie propia.
// Se monta antes del bloqueo explicito del backoffice para este rol.
app.use('/api/mobile/v1/inspections/:inspectionId/evidence', uploadLimiter);
app.use('/api/mobile/v1', authMw, requireActiveUser, requireLegalAcceptance, mobileAvaluatorRoutes);

/* =========================================================================
   Rutas protegidas
   ========================================================================= */
const guard = [authMw, requireActiveUser, requireLegalAcceptance, denyAvaluatorBackoffice, requireDeletePin];

// ✅ 1) Projects primero
app.use('/api/projects', ...guard, bankReadOnly, projectRoutes);

// ✅ 2) IMPORTANTÍSIMO: monta processRoutes también bajo /api/projects
//    para que /api/projects/:id/process/apply-template NO se quede atrapado en projectRoutes
app.use('/api/projects', ...guard, processRoutes);

// Resto igual
app.use('/api/milestones', ...guard, bankReadOnly, milestoneRoutes);
app.use('/api/documents/upload', uploadLimiter);
app.use('/api/documents', ...guard, bankReadOnly, documentRoutes);
app.use('/api/loans', ...guard, bankReadOnly, loanRoutes);
app.use('/api/budget', ...guard, budgetRoutes);
app.use('/api/inventory', ...guard, bankReadOnly, inventoryRoutes);

// Finanzas
app.use('/api', ...guard, financeRoutes);

// Admin
app.use('/api/admin', ...guard, adminRoutes);
app.use('/api/funding', ...guard, fundingRoutes);

// Proveedores generales Bank73 (lectura autenticada)
app.use('/api/providers', ...guard, providerRoutes);

// Bank dashboard read-only
app.use('/api/bank', ...guard, bankRoutes);

// Permisos
app.use('/api/permits', ...guard, bankReadOnly, permitRoutes);

// ✅ 3) Mantén processRoutes también en /api para /api/process/templates/active
app.use('/api', ...guard, processRoutes);

// Comercial
app.use('/api/units', ...guard, bankReadOnly, unitsRoutes);
app.use('/api/commercial-folders', ...guard, bankReadOnly, commercialFolderRoutes);

// ✅ NUEVO: subcarpetas documentales por unidad
app.use('/api/unit-doc-folders', ...guard, bankReadOnly, unitDocFolderRoutes);

app.use('/api/export', ...guard, bankReadOnly, exportRoutes);
app.use('/api/export-pdf', ...guard, exportPdfRoutes);
app.use('/api/ventas', ...guard, bankReadOnly, ventasRoutes);
app.use('/api/crm', ...guard, crmRoutes);
app.use('/api/import-word', uploadLimiter, ...guard, bankReadOnly, importWordRoutes);

// Chat
app.use('/api/chat', ...guard, chatRoutes);

/* =========================================================================
   SPA routes
   ========================================================================= */
app.get('/register', (_req, res) => res.sendFile(path.join(__dirname, 'public/register.html')));
app.get('/login', (_req, res) => res.sendFile(path.join(__dirname, 'public/login.html')));
app.get('/pending.html', (_req, res) => res.sendFile(path.join(__dirname, 'public/lib/pending.html')));
app.get('/legal/terms', (_req, res) => res.sendFile(path.join(__dirname, 'public/legal.html')));
app.get('/legal/privacy', (_req, res) => res.sendFile(path.join(__dirname, 'public/legal.html')));
app.get('/legal/legal-notice', (_req, res) => res.sendFile(path.join(__dirname, 'public/legal.html')));

app.get('/', (req, res) => {
  const file = path.join(__dirname, 'public/index.html');
  res.sendFile(file);
});

// White-label frontend aliases: serve the same pages; branding is selected client-side.
app.get('/cajadeahorros', (_req, res) => res.sendFile(path.join(__dirname, 'public/login.html')));
app.get('/cajadeahorros/login', (_req, res) => res.sendFile(path.join(__dirname, 'public/login.html')));
app.get('/cajadeahorros/register', (_req, res) => res.sendFile(path.join(__dirname, 'public/register.html')));
app.get('/cajadeahorros/dashboard', (_req, res) => res.sendFile(path.join(__dirname, 'public/dashboard.html')));
app.get('/cajadeahorros/portfolio', (_req, res) => res.sendFile(path.join(__dirname, 'public/portfolio.html')));
app.get('/cajadeahorros/project', (_req, res) => res.sendFile(path.join(__dirname, 'public/project.html')));

app.get('/dashboard', (_req, res) => res.sendFile(path.join(__dirname, 'public/dashboard.html')));
app.get('/portfolio', (_req, res) => res.sendFile(path.join(__dirname, 'public/portfolio.html')));
app.get('/project', (_req, res) => res.sendFile(path.join(__dirname, 'public/project.html')));
app.get('/crm-form', (_req, res) => res.sendFile(path.join(__dirname, 'public/crm-form.html')));

/* =========================================================================
   Cron diario (documentos próximos a expirar)
   ========================================================================= */
const Document = require('./models/Document');
cron.schedule('0 2 * * *', async () => {
  try {
    const now = new Date();
    const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const expiring = await Document.find({ expiryDate: { $gte: now, $lte: in30 } }).limit(50);
    if (expiring.length) {
      console.warn(`[CRON] Documentos próximos a expirar (${expiring.length}):`);
      expiring.forEach(d =>
        console.warn(` - ${d.originalname} (project ${d.projectId}) expira ${d.expiryDate?.toISOString()?.slice(0,10)}`)
      );
    }
  } catch (e) {
    console.error('[CRON] Error revisando expiraciones:', e.message);
  }
});

/* =========================================================================
   Error handlers (AL FINAL)
   ========================================================================= */
app.use(errorMw);

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('[ERROR FALLBACK]', err);

  if (err?.name === 'ValidationError') {
    return res.status(400).json({
      error: 'validation_error',
      details: Object.fromEntries(
        Object.entries(err.errors || {}).map(([k, v]) => [k, v?.message || String(v)])
      )
    });
  }

  if (err?.name === 'CastError') {
    return res.status(400).json({ error: 'bad_request', detail: 'ID inválido' });
  }

  if (err?.status === 401) return res.status(401).json({ error: 'unauthorized' });
  if (err?.status === 403) return res.status(403).json({ error: 'forbidden' });

  return res.status(500).json({ error: 'server_error' });
});

// 404 FINAL (después de rutas + error handlers)
app.use((req, res) => {
  if (!isProd) console.warn('[404]', req.method, req.originalUrl);
  res.status(404).send('Not Found');
});


/* =========================================================================
   Listen
   ========================================================================= */
mongoReady.then(() => {
  if (mongoose.connection.readyState !== 1) {
    process.exitCode = 1;
    return;
  }

  // Las rutas protegidas dependen de Mongo (incluida la comprobacion legal).
  // No se aceptan peticiones hasta que la conexion este realmente lista.
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[HTTP] Listening on 0.0.0.0:${PORT}`);
  });
});
