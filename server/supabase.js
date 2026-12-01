/**
 * TecLlega · Fábrica de clientes de Supabase.
 *
 * REGLA DE ORO (seguridad):
 *   - Cada PETICIÓN recibe su propio cliente con el JWT del usuario, para
 *     que Row Level Security (RLS) se aplique SIEMPRE.
 *   - La clave service_role solo vive en el servidor y solo se usa para
 *     tareas administrativas (crear técnicos/demo). NUNCA llega al navegador.
 */
'use strict';

const { createClient } = require('@supabase/supabase-js');
const config = require('./config');
const modoLocal = require('./modo_local');

let instanciaLocal = null;

/** Arranca el modo local (PGlite) si está activado; devuelve el modo. */
async function arranque() {
  if (config.modoLocal) {
    instanciaLocal = await modoLocal.arrancarModoLocal(config.secretoLocal);
    return 'local';
  }
  return 'supabase';
}

function modoActual() {
  return instanciaLocal ? 'local' : 'supabase';
}

/**
 * Cliente por petición con el JWT del usuario (RLS activo).
 * En modo local devuelve el cliente embebido equivalente.
 */
function crearClienteUsuario(jwt) {
  if (instanciaLocal) return instanciaLocal.crearCliente(jwt || null);
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: jwt ? { headers: { Authorization: `Bearer ${jwt}` } } : {},
  });
}

/** Cliente anónimo (catálogo público, signup/login). */
function clienteAnon() {
  return crearClienteUsuario(null);
}

/** Cliente administrativo (service_role). SOLO servidor, SOLO tareas admin. */
function clienteServicio() {
  if (instanciaLocal) {
    const token = modoLocal.firmarJwt({ role: 'service_role', sub: 'servidor-tecllega' }, instanciaLocal.secreto);
    return instanciaLocal.crearCliente(token);
  }
  if (!config.serviceRoleDisponible) {
    const err = new Error('TecLlega: falta SUPABASE_SERVICE_ROLE en .env para tareas administrativas.');
    err.code = 'CONFIG';
    throw err;
  }
  return createClient(config.supabaseUrl, config.supabaseServiceRole, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

module.exports = { arranque, crearClienteUsuario, clienteAnon, clienteServicio, modoActual, decodificarCarga: modoLocal.decodificarCarga };
