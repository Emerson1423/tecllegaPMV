/**
 * TecLlega · Utilidades compartidas del servidor:
 * mapeo de errores de la base/Supabase a mensajes claros en español.
 */
'use strict';

/**
 * Convierte un error de la base o de Supabase en { estado, mensaje }.
 * Los mensajes que empiezan con "TecLlega:" vienen de los triggers y ya
 * son amables, así que se muestran tal cual.
 */
function mapearError(error) {
  const e = error || {};
  const codigo = e.code || e.error_code || '';
  const mensaje = e.message || '';
  const esRed = /fetch failed|network|ENOTFOUND|ECONNREFUSED|Failed to fetch/i.test(`${mensaje} ${e.name || ''}`);

  if (esRed) {
    return { estado: 503, mensaje: 'No pudimos conectar con la base de datos. Respira: intenta de nuevo en unos segundos.' };
  }
  if (mensaje.startsWith('TecLlega:')) {
    return { estado: codigo === '42501' ? 403 : 400, mensaje };
  }
  switch (codigo) {
    case '42501':
      return { estado: 403, mensaje: 'No tienes permiso para esa acción (la base de datos lo bloqueó).' };
    case '23505':
      return { estado: 409, mensaje: 'Ese registro ya existe.' };
    case '23514':
      return { estado: 400, mensaje: 'Los datos no cumplen las reglas de negocio de TecLlega.' };
    case '23503':
      return { estado: 400, mensaje: 'Hay una referencia a un registro que no existe.' };
    case '23502':
      return { estado: 400, mensaje: 'Faltan datos obligatorios.' };
    case 'P0001':
      return { estado: 400, mensaje };
    case 'PGRST116':
      return { estado: 404, mensaje: 'No encontramos ese registro (o no te corresponde).' };
    case 'PGRST301':
      return { estado: 401, mensaje: 'Tu sesión expiró. Inicia sesión de nuevo.' };
    default:
      return { estado: 500, mensaje: 'Algo salió mal de nuestro lado. Intenta de nuevo en unos segundos.' };
  }
}

function responderError(res, error) {
  const { estado, mensaje } = mapearError(error);
  if (estado >= 500) {
    console.error('[TecLlega][error]', JSON.stringify({
      mensaje: (error && error.message) || String(error),
      codigo: (error && (error.code || error.error_code)) || null,
      estado_http: (error && error.status) || null,
      detalles: (error && (error.details || error.hint)) || null,
    }));
  }
  return res.status(estado).json({ error: mensaje });
}

/** Mapea errores de Supabase Auth a mensajes claros. */
function mapearErrorAuth(error) {
  const mensaje = (error && error.message) || '';
  const esRed = /fetch failed|network|ENOTFOUND|ECONNREFUSED/i.test(mensaje);
  if (esRed) return { estado: 503, mensaje: 'No pudimos conectar con Supabase. Intenta de nuevo en unos segundos.' };
  if (/already registered/i.test(mensaje)) return { estado: 409, mensaje: 'Ese correo ya tiene una cuenta. Inicia sesión con él.' };
  if (/Invalid login credentials/i.test(mensaje)) return { estado: 401, mensaje: 'Correo o contraseña incorrectos. Respira, revisa y prueba otra vez.' };
  if (/Email not confirmed/i.test(mensaje)) return { estado: 403, mensaje: 'Confirma tu correo (te llegó un mensaje de Supabase) y vuelve a entrar.' };
  if (/Password should be at least/i.test(mensaje)) return { estado: 400, mensaje: 'La contraseña es muy corta. Usa al menos 8 caracteres.' };
  if (/only request this once/i.test(mensaje)) return { estado: 429, mensaje: 'Demasiados intentos seguidos. Espera un minuto y prueba otra vez.' };
  if (/rate limit|too many/i.test(mensaje)) return { estado: 429, mensaje: 'Demasiados intentos. Espera un momento y prueba otra vez.' };
  if (/unable to validate email/i.test(mensaje)) return { estado: 400, mensaje: 'El correo no parece válido.' };
  return { estado: 400, mensaje: 'No pudimos completar la operación. Revisa los datos e intenta otra vez.' };
}

module.exports = { mapearError, responderError, mapearErrorAuth };
