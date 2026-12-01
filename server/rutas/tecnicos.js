/**
 * TecLlega · Lista de técnicos para el panel de administrador.
 */
'use strict';

const express = require('express');
const { requerirSesion, requerirRol } = require('../auth');
const { responderError } = require('../utilidades');

const r = express.Router();

r.get('/tecnicos', requerirSesion, requerirRol('admin'), async (req, res) => {
  try {
    const sb = req.sb;
    const [tecnicos, perfiles] = await Promise.all([
      sb.from('tecnicos')
        .select('id,verificado,especialidades,activo,calificacion_promedio,total_calificaciones')
        .eq('activo', true),
      sb.from('perfiles').select('id,nombre,rol').eq('rol', 'tecnico'),
    ]);
    if (tecnicos.error) return responderError(res, tecnicos.error);
    if (perfiles.error) return responderError(res, perfiles.error);

    const nombres = Object.fromEntries((perfiles.data || []).map((p) => [p.id, p.nombre]));
    const lista = (tecnicos.data || []).map((t) => ({
      id: t.id,
      nombre: nombres[t.id] || 'Técnico',
      verificado: t.verificado,
      especialidades: t.especialidades || [],
      calificacion_promedio: t.calificacion_promedio,
      total_calificaciones: t.total_calificaciones,
    }));
    return res.json({ tecnicos: lista });
  } catch (e) {
    return responderError(res, e);
  }
});

module.exports = r;
