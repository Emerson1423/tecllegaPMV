/**
 * TecLlega · Pedidos: creación, seguimiento, acciones por rol y calificación.
 *
 * NOTA DE SEGURIDAD: el servidor valida formas y estados para dar mensajes
 * claros, pero la autoridad REAL está en la base de datos (triggers + RLS).
 * Aunque alguien saltara el servidor, la base rechazaría lo prohibido.
 */
'use strict';

const express = require('express');
const { requerirSesion, requerirRol } = require('../auth');
const { validarNuevoPedido, validarCotizacion, validarCalificacion, limpiarTexto } = require('../validaciones');
const { responderError } = require('../utilidades');

const r = express.Router();
r.use(requerirSesion);

// ---------------------------------------------------------------------------
// Enriquecido: arma cada pedido con nombre del servicio, cliente, técnico,
// pago simulado y calificación (consultas por lotes, sin joins anidados).
// ---------------------------------------------------------------------------
async function enriquecer(sb, pedidos) {
  if (!pedidos || pedidos.length === 0) return [];
  const ids = pedidos.map((p) => p.id);
  const servicioIds = [...new Set(pedidos.map((p) => p.servicio_id))];
  const clienteIds = [...new Set(pedidos.map((p) => p.cliente_id))];
  const tecnicoIds = [...new Set(pedidos.filter((p) => p.tecnico_id).map((p) => p.tecnico_id))];

  const [servicios, clientes, tecnicos, pagos, calificaciones] = await Promise.all([
    sb.from('servicios_catalogo').select('id,nombre,precio').in('id', servicioIds),
    sb.from('perfiles').select('id,nombre').in('id', clienteIds),
    tecnicoIds.length ? sb.from('perfiles').select('id,nombre').in('id', tecnicoIds) : Promise.resolve({ data: [], error: null }),
    sb.from('pagos').select('pedido_id,monto_servicio,monto_reparacion,comision,monto_total,estado').in('pedido_id', ids),
    sb.from('calificaciones').select('pedido_id,puntaje,comentario').in('pedido_id', ids),
  ]);

  const porId = (lista, campo) => Object.fromEntries(((lista && lista.data) || []).map((x) => [x[campo], x]));
  const S = porId(servicios, 'id');
  const C = porId(clientes, 'id');
  const T = porId(tecnicos, 'id');
  const P = porId(pagos, 'pedido_id');
  const K = porId(calificaciones, 'pedido_id');

  return pedidos.map((p) => ({
    ...p,
    servicio: S[p.servicio_id] || null,
    cliente_nombre: (C[p.cliente_id] && C[p.cliente_id].nombre) || 'Cliente',
    tecnico_nombre: p.tecnico_id && T[p.tecnico_id] ? T[p.tecnico_id].nombre : null,
    pago: P[p.id] || null,
    calificacion: K[p.id] || null,
  }));
}

/** GET /api/pedidos — lista según el rol (RLS también filtra). */
r.get('/', async (req, res) => {
  try {
    const sb = req.sb;
    let consulta = sb.from('pedidos').select('*');
    if (req.usuario.rol === 'cliente') consulta = consulta.eq('cliente_id', req.usuario.id);
    if (req.usuario.rol === 'tecnico') consulta = consulta.eq('tecnico_id', req.usuario.id);
    const { data, error } = await consulta.order('creado_en', { ascending: false }).limit(100);
    if (error) return responderError(res, error);
    return res.json({ pedidos: await enriquecer(sb, data || []) });
  } catch (e) {
    return responderError(res, e);
  }
});

/** POST /api/pedidos — el cliente pide un servicio del catálogo. */
r.post('/', requerirRol('cliente'), async (req, res) => {
  const { errores, valores } = validarNuevoPedido(req.body || {});
  if (errores.length) return res.status(400).json({ error: errores[0], errores });

  try {
    const sb = req.sb;
    const { data: servicio, error: eServicio } = await sb
      .from('servicios_catalogo')
      .select('id,nombre,precio')
      .eq('id', valores.servicioId)
      .maybeSingle();
    if (eServicio) return responderError(res, eServicio);
    if (!servicio) return res.status(404).json({ error: 'Ese servicio no existe en el catálogo.' });

    const { data, error } = await sb
      .from('pedidos')
      .insert({
        cliente_id: req.usuario.id,
        servicio_id: valores.servicioId,
        equipo: valores.equipo,
        descripcion_falla: valores.descripcionFalla,
        direccion: valores.direccion,
        fecha_preferida: valores.fechaPreferida,
      })
      .select('id')
      .single();
    if (error) return responderError(res, error);

    const { data: pedido, error: eLeer } = await sb.from('pedidos').select('*').eq('id', data.id).maybeSingle();
    if (eLeer) return responderError(res, eLeer);
    const [enriquecido] = await enriquecer(sb, pedido ? [pedido] : []);
    return res.status(201).json({ pedido: enriquecido });
  } catch (e) {
    return responderError(res, e);
  }
});

// ---------------------------------------------------------------------------
// Acciones por rol: el mapa de transiciones que el servidor permite enviar.
// La base de datos vuelve a validar TODO (guardián de pedidos).
// ---------------------------------------------------------------------------
const ACCIONES = {
  cliente: {
    cancelar: { estados: ['solicitado', 'asignado', 'agendado'], cambios: { estado: 'cancelado' } },
    aprobar_cotizacion: { estados: ['cotizacion_enviada'], cambios: { estado: 'en_trabajo', cotizacion_aprobada: true } },
    rechazar_cotizacion: { estados: ['cotizacion_enviada'], cambios: { estado: 'cerrado_sin_reparacion', cotizacion_aprobada: false } },
  },
  tecnico: {
    confirmar_cita: { estados: ['asignado'], cambios: { estado: 'agendado' } },
    iniciar_diagnostico: { estados: ['agendado'], cambios: { estado: 'en_diagnostico' } },
    enviar_cotizacion: { estados: ['en_diagnostico'], especial: 'cotizacion' },
    proceder_servicio: { estados: ['en_diagnostico'], cambios: { estado: 'en_trabajo' } },
    completar: { estados: ['en_trabajo'], cambios: { estado: 'completado' } },
  },
  admin: {
    asignar: { estados: ['solicitado'], especial: 'asignar' },
  },
};

const ETIQUETAS = {
  solicitado: 'solicitado',
  asignado: 'asignado',
  agendado: 'agendado',
  en_diagnostico: 'en diagnóstico',
  cotizacion_enviada: 'cotización enviada',
  en_trabajo: 'en trabajo',
  completado: 'completado',
  cerrado_sin_reparacion: 'cerrado sin reparación',
  cancelado: 'cancelado',
};

/** POST /api/pedidos/:id/acciones */
r.post('/:id/acciones', async (req, res) => {
  const { accion } = req.body || {};
  const sb = req.sb;
  const rol = req.usuario.rol;

  try {
    const definicion = ACCIONES[rol] && ACCIONES[rol][accion];
    if (!definicion) {
      return res.status(403).json({ error: `Como ${rol} no puedes hacer esa acción. Verifica qué te toca en tu panel.` });
    }

    const { data: pedido, error: eLeer } = await sb.from('pedidos').select('*').eq('id', req.params.id).maybeSingle();
    if (eLeer) return responderError(res, eLeer);
    if (!pedido) return res.status(404).json({ error: 'No encontramos ese pedido (o no te corresponde).' });

    if (!definicion.estados.includes(pedido.estado)) {
      return res.status(409).json({
        error: `El pedido está "${ETIQUETAS[pedido.estado] || pedido.estado}": esa acción solo aplica cuando está en ${definicion.estados.map((e) => `"${ETIQUETAS[e] || e}"`).join(' o ')}.`,
      });
    }

    let cambios = { ...definicion.cambios };
    if (definicion.especial === 'cotizacion') {
      const { errores, valores } = validarCotizacion(req.body || {});
      if (errores.length) return res.status(400).json({ error: errores[0], errores });
      cambios = {
        estado: 'cotizacion_enviada',
        cotizacion_detalle: valores.detalle,
        cotizacion_mano_obra: valores.manoObra,
        cotizacion_repuestos: valores.repuestos,
        cotizacion_total: valores.total,
      };
    }
    if (definicion.especial === 'asignar') {
      const tecnicoId = String((req.body && req.body.tecnicoId) || '');
      const { data: tecnico, error: eTec } = await sb
        .from('tecnicos')
        .select('id,activo,verificado')
        .eq('id', tecnicoId)
        .maybeSingle();
      if (eTec) return responderError(res, eTec);
      if (!tecnico || !tecnico.activo) return res.status(404).json({ error: 'Ese técnico no existe o no está activo.' });
      cambios = { estado: 'asignado', tecnico_id: tecnicoId };
    }

    const { data, error } = await sb.from('pedidos').update(cambios).eq('id', req.params.id).select('*').single();
    if (error) return responderError(res, error);
    const [enriquecido] = await enriquecer(sb, [data]);
    return res.json({ pedido: enriquecido });
  } catch (e) {
    return responderError(res, e);
  }
});

/** PATCH /api/pedidos/:id — el cliente edita datos mientras está 'solicitado'. */
r.patch('/:id', async (req, res) => {
  const sb = req.sb;
  const cuerpo = req.body || {};

  try {
    const { data: pedido, error: eLeer } = await sb.from('pedidos').select('*').eq('id', req.params.id).maybeSingle();
    if (eLeer) return responderError(res, eLeer);
    if (!pedido) return res.status(404).json({ error: 'No encontramos ese pedido (o no te corresponde).' });
    if (pedido.estado !== 'solicitado') {
      return res.status(409).json({ error: `Los datos solo se pueden editar mientras el pedido está "solicitado" (está "${ETIQUETAS[pedido.estado]}").` });
    }

    const cambios = {};
    if (cuerpo.equipo !== undefined) cambios.equipo = limpiarTexto(cuerpo.equipo, 120);
    if (cuerpo.descripcion_falla !== undefined) cambios.descripcion_falla = limpiarTexto(cuerpo.descripcion_falla, 1000);
    if (cuerpo.direccion !== undefined) cambios.direccion = limpiarTexto(cuerpo.direccion, 200);
    if (cuerpo.fecha_preferida !== undefined) {
      const { errores, valores } = validarNuevoPedido({
        servicioId: pedido.servicio_id,
        equipo: pedido.equipo,
        descripcionFalla: pedido.descripcion_falla,
        direccion: pedido.direccion,
        fechaPreferida: cuerpo.fecha_preferida,
      });
      if (errores.length) return res.status(400).json({ error: errores[0], errores });
      cambios.fecha_preferida = valores.fechaPreferida;
    }
    if (Object.keys(cambios).length === 0) {
      return res.status(400).json({ error: 'No envió cambios para editar.' });
    }
    if (cambios.equipo !== undefined && cambios.equipo.length < 2) return res.status(400).json({ error: 'Cuéntanos qué equipo necesita ayuda.' });
    if (cambios.descripcion_falla !== undefined && cambios.descripcion_falla.length < 5) return res.status(400).json({ error: 'Describe la falla con más detalle.' });
    if (cambios.direccion !== undefined && cambios.direccion.length < 5) return res.status(400).json({ error: 'Necesitamos una dirección.' });

    const { data, error } = await sb.from('pedidos').update(cambios).eq('id', req.params.id).select('*').single();
    if (error) return responderError(res, error);
    const [enriquecido] = await enriquecer(sb, [data]);
    return res.json({ pedido: enriquecido });
  } catch (e) {
    return responderError(res, e);
  }
});

/** POST /api/pedidos/:id/calificacion — 1 a 5 estrellas al terminar. */
r.post('/:id/calificacion', requerirRol('cliente'), async (req, res) => {
  const { errores, valores } = validarCalificacion(req.body || {});
  if (errores.length) return res.status(400).json({ error: errores[0], errores });

  try {
    const sb = req.sb;
    const { data: pedido, error: eLeer } = await sb.from('pedidos').select('*').eq('id', req.params.id).maybeSingle();
    if (eLeer) return responderError(res, eLeer);
    if (!pedido || pedido.cliente_id !== req.usuario.id) {
      return res.status(404).json({ error: 'No encontramos ese pedido (o no te corresponde).' });
    }
    if (pedido.estado !== 'completado') {
      return res.status(409).json({ error: 'Solo puedes calificar pedidos completados.' });
    }
    const { data, error } = await sb
      .from('calificaciones')
      .insert({
        pedido_id: pedido.id,
        cliente_id: req.usuario.id,
        tecnico_id: pedido.tecnico_id,
        puntaje: valores.puntaje,
        comentario: valores.comentario,
      })
      .select('id,puntaje')
      .single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'Ya calificaste este pedido.' });
      return responderError(res, error);
    }
    return res.status(201).json({ calificacion: data });
  } catch (e) {
    return responderError(res, e);
  }
});

module.exports = r;
