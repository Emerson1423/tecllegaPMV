/**
 * TecLlega · Configuración central.
 * Lee las variables del archivo .env (nunca se sube al repositorio).
 */
'use strict';

require('dotenv').config();

const config = {
  puerto: Number(process.env.PORT || 3000),

  // Credenciales de Supabase (proyecto → Settings → API).
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  supabaseServiceRole: process.env.SUPABASE_SERVICE_ROLE || '',

  // Orígenes (dominios) que pueden llamar a la API. Separados por coma.
  origenesPermitidos: (process.env.ORIGENES_PERMITIDOS || 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),

  // URL pública de la feria (para el código QR y las respuestas de /salud).
  urlPublica: process.env.APP_URL_PUBLICA || '',

  // MODO FERIA: activa las cuentas de demostración y los botones de demo.
  modoDemo: String(process.env.DEMO_MODE || '0') === '1',

  // MODO LOCAL (solo desarrollo): corre con PostgreSQL embebido (PGlite)
  // usando el MISMO script SQL. Útil para probar sin conexión.
  modoLocal: String(process.env.MODO_LOCAL || '0') === '1',
  secretoLocal: process.env.MODO_LOCAL_SECRETO || 'secreto-local-desarrollo',

  // Límites del login (protección contra intentos repetidos).
  loginMaxIntentos: Number(process.env.LOGIN_MAX_INTENTOS || 20),
};

// Advertencia amable si falta la configuración de Supabase.
config.supabaseConfigurado = Boolean(config.supabaseUrl && config.supabaseAnonKey);
config.serviceRoleDisponible = Boolean(config.supabaseUrl && config.supabaseServiceRole);

module.exports = config;
