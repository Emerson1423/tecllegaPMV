/**
 * TecLlega · Middleware de sesión y roles.
 * - requerirSesion: valida el JWT, carga el perfil y arma el cliente por petición.
 * - requerirRol: restringe rutas por rol (cliente / tecnico / admin).
 */
'use strict';

const { crearClienteUsuario, decodificarCarga } = require('./supabase');

function extraerToken(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

async function requerirSesion(req, res, next) {
  const token = extraerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  }
  const carga = decodificarCarga(token);
  if (!carga || !carga.sub) {
    return res.status(401).json({ error: 'Tu sesión no es válida. Inicia sesión de nuevo.' });
  }
  try {
    const sb = crearClienteUsuario(token);
    const { data, error } = await sb.from('perfiles').select('id,nombre,rol').eq('id', carga.sub).maybeSingle();
    if (error) {
      if (error.code === 'PGRST301' || /expir/i.test(error.message || '')) {
        return res.status(401).json({ error: 'Tu sesión expiró. Inicia sesión de nuevo.' });
      }
      return res.status(503).json({ error: 'No pudimos conectar con la base de datos. Intenta de nuevo en unos segundos.' });
    }
    if (!data) {
      return res.status(401).json({ error: 'No encontramos tu perfil. Inicia sesión de nuevo.' });
    }
    req.token = token;
    req.sb = sb; // cliente de Supabase POR PETICIÓN, con RLS del usuario
    req.usuario = { id: data.id, nombre: data.nombre, rol: data.rol };
    return next();
  } catch {
    return res.status(503).json({ error: 'No pudimos conectar con la base de datos. Intenta de nuevo en unos segundos.' });
  }
}

function requerirRol(...roles) {
  return (req, res, next) => {
    if (!req.usuario) {
      return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    }
    if (!roles.includes(req.usuario.rol)) {
      const bonito = roles.includes('admin') ? 'administradores' : roles.join(' o ');
      return res.status(403).json({ error: `Esta acción es solo para ${bonito}. Tu rol es: ${req.usuario.rol}.` });
    }
    return next();
  };
}

module.exports = { extraerToken, requerirSesion, requerirRol };
