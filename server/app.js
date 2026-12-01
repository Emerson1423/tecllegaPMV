/**
 * TecLlega · Aplicación Express.
 * Seguridad: helmet, CORS restringido, límites de tasa, validación de
 * entradas y escape de HTML en el frontend. Sin secretos en el navegador.
 */
'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');
const { responderError } = require('./utilidades');

const RAIZ = path.join(__dirname, '..');

function crearApp() {
  const app = express();

  app.set('trust proxy', 1); // Render/proxies: IP real para los límites

  // Cabeceras de seguridad (helmet) con CSP para la fuente Play de Google.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  // CORS restringido a los orígenes configurados (.env).
  app.use(
    cors({
      origin: (origen, cb) => {
        // Sin origen = misma página/curl: permitido.
        if (!origen) return cb(null, true);
        if (config.origenesPermitidos.includes(origen)) return cb(null, true);
        return cb(null, false); // bloqueado silenciosamente
      },
    })
  );

  // Límite de tasa general para la API.
  const limiteApi = rateLimit({
    windowMs: 60 * 1000,
    limit: 240,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Demasiadas peticiones seguidas. Espera unos segundos.' },
  });

  app.use(express.json({ limit: '32kb' }));

  // Rutas API.
  const rutas = {
    publicas: require('./rutas/publicas'),
    auth: require('./rutas/auth'),
    pedidos: require('./rutas/pedidos'),
    kpis: require('./rutas/kpis'),
    tecnicos: require('./rutas/tecnicos'),
    demo: require('./rutas/demo'),
  };

  app.use(rutas.publicas); // /salud (ping directo)
  app.use('/api', limiteApi, rutas.publicas); // /api/servicios
  app.use('/api/auth', limiteApi, rutas.auth);
  app.use('/api/pedidos', limiteApi, rutas.pedidos);
  app.use('/api', limiteApi, rutas.kpis);
  app.use('/api', limiteApi, rutas.tecnicos);
  app.use('/api/demo', limiteApi, rutas.demo);

  // Archivos estáticos (interfaz). HTML sin caché para ver cambios al instante.
  app.use(
    express.static(path.join(RAIZ, 'public'), {
      setHeaders(res, rutaArchivo) {
        if (rutaArchivo.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
        else res.setHeader('Cache-Control', 'public, max-age=3600');
      },
    })
  );

  // 404 amable.
  app.use((req, res) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'Esa ruta no existe en la API de TecLlega.' });
    }
    return res
      .status(404)
      .send(
        '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>TecLlega</title>' +
          '<meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
          '<body style="background:#180002;color:#FAFAFA;font-family:sans-serif;text-align:center;padding:3rem">' +
          '<h1 style="color:#E71017">404</h1><p>Esta página no existe.</p>' +
          '<a style="color:#B7B7B7" href="/">Volver a TecLlega</a></body></html>'
      );
  });

  // Errores no capturados: respuesta amable, detalle solo en el log.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'El cuerpo de la petición no es JSON válido.' });
    }
    if (err && err.code === 'CONFIG') {
      return res.status(503).json({ error: err.message });
    }
    console.error('[tecllega] error:', err && err.message);
    return res.status(500).json({ error: 'Algo salió mal de nuestro lado. Intenta de nuevo en unos segundos.' });
  });

  return app;
}

module.exports = { crearApp };
