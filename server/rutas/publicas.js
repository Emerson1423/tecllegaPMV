/**
 * TecLlega · Rutas de salud y servicios.
 */
'use strict';

const express = require('express');
const config = require('../config');
const { clienteAnon, modoActual } = require('../supabase');

const r = express.Router();

/** GET /salud — ping mínimo (evita que el proyecto gratis se pause). */
r.get('/salud', async (_req, res) => {
  const inicio = Date.now();
  let baseDatos = 'sin conexión';
  try {
    const { error } = await clienteAnon().from('servicios_catalogo').select('id').limit(1);
    baseDatos = error ? 'sin conexión' : 'conectada';
  } catch {
    baseDatos = 'sin conexión';
  }
  res.status(200).json({
    ok: baseDatos === 'conectada',
    servicio: 'tecllega',
    base_datos: baseDatos,
    modo: modoActual(),
    modo_demo: config.modoDemo,
    tiempo_ms: Date.now() - inicio,
    hora: new Date().toISOString(),
    url_publica: config.urlPublica || null,
  });
});

/** GET /api/servicios — catálogo público (la landing lo muestra sin login). */
r.get('/servicios', async (_req, res) => {
  try {
    const { data, error } = await clienteAnon()
      .from('servicios_catalogo')
      .select('id,nombre,descripcion,precio')
      .eq('activo', true)
      .order('precio', { ascending: true });
    if (error) return res.status(503).json({ error: 'No pudimos leer el catálogo. Intenta de nuevo en unos segundos.' });
    return res.json({ servicios: data || [] });
  } catch {
    return res.status(503).json({ error: 'No pudimos conectar con la base de datos. Intenta de nuevo en unos segundos.' });
  }
});

module.exports = r;
