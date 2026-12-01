/**
 * TecLlega · Validaciones y saneamiento de entradas.
 * Se aplica en el SERVIDOR a todo lo que llega del navegador. La base de
 * datos vuelve a validar (defensa en profundidad).
 */
'use strict';

// Quita caracteres de control y espacios de sobra (saneamiento básico).
function limpiarTexto(valor, max = 500) {
  if (typeof valor !== 'string') return '';
  return valor
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const REGEX_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarRegistro({ nombre, correo, contrasena, telefono }) {
  const errores = [];
  const nombreLimpio = limpiarTexto(nombre, 80);
  const telefonoLimpio = limpiarTexto(telefono, 20);

  if (nombreLimpio.length < 2) errores.push('Tu nombre debe tener al menos 2 caracteres.');
  if (nombreLimpio.length > 80) errores.push('Tu nombre no puede tener más de 80 caracteres.');
  if (!REGEX_CORREO.test(String(correo || ''))) errores.push('El correo no parece válido (ejemplo: ana@gmail.com).');
  const clave = String(contrasena || '');
  if (clave.length < 8) errores.push('La contraseña debe tener al menos 8 caracteres.');
  if (clave.length > 72) errores.push('La contraseña no puede tener más de 72 caracteres.');
  if (telefonoLimpio && !/^[+\d][\d\s-]{7,19}$/.test(telefonoLimpio)) {
    errores.push('El teléfono solo debe tener números (ejemplo: 7123-4567).');
  }

  return {
    errores,
    valores: { nombre: nombreLimpio, correo: String(correo).trim().toLowerCase(), contrasena: clave, telefono: telefonoLimpio || null },
  };
}

function validarNuevoPedido({ servicioId, equipo, descripcionFalla, direccion, fechaPreferida }) {
  const errores = [];
  const valores = {
    servicioId: Number(servicioId),
    equipo: limpiarTexto(equipo, 120),
    descripcionFalla: limpiarTexto(descripcionFalla, 1000),
    direccion: limpiarTexto(direccion, 200),
    fechaPreferida: String(fechaPreferida || '').trim(),
  };

  if (!Number.isInteger(valores.servicioId) || valores.servicioId <= 0) errores.push('Elige un servicio del catálogo.');
  if (valores.equipo.length < 2) errores.push('Cuéntanos qué equipo necesita ayuda (mínimo 2 caracteres).');
  if (valores.descripcionFalla.length < 5) errores.push('Describe la falla con un poco más de detalle (mínimo 5 caracteres).');
  if (valores.direccion.length < 5) errores.push('Necesitamos una dirección de entrega (mínimo 5 caracteres).');
  if (!REGEX_FECHA.test(valores.fechaPreferida)) errores.push('La fecha debe tener formato AAAA-MM-DD.');
  if (REGEX_FECHA.test(valores.fechaPreferida)) {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const fecha = new Date(`${valores.fechaPreferida}T00:00:00`);
    if (Number.isNaN(fecha.getTime())) errores.push('La fecha no es válida.');
    else if (fecha < hoy) errores.push('La fecha no puede ser de un día que ya pasó.');
  }
  return { errores, valores };
}

function validarCotizacion({ detalle, manoObra, repuestos }) {
  const errores = [];
  const detalleLimpio = limpiarTexto(detalle, 1000);
  const mano = Number(manoObra);
  let lista = repuestos;

  if (detalleLimpio.length < 5) errores.push('Describe el trabajo a realizar (mínimo 5 caracteres).');
  if (!Number.isFinite(mano) || mano < 0 || mano > 99999) errores.push('La mano de obra debe ser un monto entre 0 y 99999.');
  if (!Array.isArray(lista)) errores.push('Los repuestos deben ir en una lista.');
  if (!Array.isArray(lista)) lista = [];
  if (lista.length > 20) errores.push('Máximo 20 repuestos por cotización.');

  const repuestosLimpios = [];
  for (const r of lista) {
    const nombre = limpiarTexto(r && r.nombre, 100);
    const precio = Number(r && r.precio);
    if (nombre.length < 1) { errores.push('Cada repuesto necesita un nombre.'); break; }
    if (!Number.isFinite(precio) || precio < 0 || precio > 99999) {
      errores.push(`El precio del repuesto "${nombre}" debe estar entre 0 y 99999.`); break;
    }
    repuestosLimpios.push({ nombre, precio: Math.round(precio * 100) / 100 });
  }

  const total = Math.round((mano + repuestosLimpios.reduce((s, r) => s + r.precio, 0)) * 100) / 100;
  return { errores, valores: { detalle: detalleLimpio, manoObra: Math.round(mano * 100) / 100, repuestos: repuestosLimpios, total } };
}

function validarCalificacion({ puntaje, comentario }) {
  const errores = [];
  const puntos = Number(puntaje);
  const comentarioLimpio = limpiarTexto(comentario, 500);
  if (!Number.isInteger(puntos) || puntos < 1 || puntos > 5) errores.push('La calificación debe ser de 1 a 5 estrellas.');
  return { errores, valores: { puntaje: puntos, comentario: comentarioLimpio } };
}

function esUuid(valor) {
  return REGEX_UUID.test(String(valor || ''));
}

module.exports = {
  limpiarTexto,
  validarRegistro,
  validarNuevoPedido,
  validarCotizacion,
  validarCalificacion,
  esUuid,
};
