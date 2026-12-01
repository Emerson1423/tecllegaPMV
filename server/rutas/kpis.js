/**
 * TecLlega · Panel de KPIs (solo administrador).
 * Los 3 KPIs del proyecto leídos de las vistas de la base de datos:
 *   1. Minutos promedio hasta asignar técnico.
 *   2. Porcentaje de cotizaciones aprobadas.
 *   3. Pedidos por estado.
 */
'use strict';

const express = require('express');
const { requerirSesion, requerirRol } = require('../auth');
const { responderError } = require('../utilidades');

const r = express.Router();

r.get('/kpis', requerirSesion, requerirRol('admin'), async (req, res) => {
  try {
    const sb = req.sb;
    const [minutos, cotizaciones, estados] = await Promise.all([
      sb.from('vista_kpi_minutos_asignacion').select('*'),
      sb.from('vista_kpi_cotizaciones').select('*'),
      sb.from('vista_kpi_pedidos_estado').select('*').order('total', { ascending: false }),
    ]);
    const error = minutos.error || cotizaciones.error || estados.error;
    if (error) return responderError(res, error);

    return res.json({
      kpis: {
        minutos_asignacion: (minutos.data && minutos.data[0]) || { minutos_promedio: null, pedidos_asignados: 0, espera_maxima_minutos: null },
        cotizaciones: (cotizaciones.data && cotizaciones.data[0]) || { enviadas: 0, aprobadas: 0, rechazadas: 0, porcentaje_aprobadas: null },
        pedidos_por_estado: estados.data || [],
      },
    });
  } catch (e) {
    return responderError(res, e);
  }
});

module.exports = r;
