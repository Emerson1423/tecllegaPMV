/**
 * TecLlega · Autenticación (Supabase Auth, correo y contraseña).
 * Todo usuario nuevo nace como "cliente"; el rol nunca lo elige el usuario.
 */
'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const config = require('../config');
const { clienteAnon, crearClienteUsuario, decodificarCarga } = require('../supabase');
const { requerirSesion } = require('../auth');
const { validarRegistro } = require('../validaciones');
const { mapearErrorAuth } = require('../utilidades');

const r = express.Router();

// Límite de intentos de login (protección contra fuerza bruta).
const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.loginMaxIntentos,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de inicio de sesión. Espera 15 minutos y prueba otra vez.' },
});

/** POST /api/auth/registro */
r.post('/registro', limiteLogin, async (req, res) => {
  const { errores, valores } = validarRegistro(req.body || {});
  if (errores.length) return res.status(400).json({ error: errores[0], errores });

  try {
    const { data, error } = await clienteAnon().auth.signUp({
      email: valores.correo,
      password: valores.contrasena,
      options: { data: { nombre: valores.nombre, telefono: valores.telefono } },
    });
    if (error) {
      const m = mapearErrorAuth(error);
      return res.status(m.estado).json({ error: m.mensaje });
    }
    if (!data.session) {
      // El proyecto pide confirmar el correo (configurable en Supabase).
      return res.status(201).json({
        requiereConfirmacion: true,
        mensaje: '¡Cuenta creada! Revisa tu correo para confirmar y luego inicia sesión.',
      });
    }
    const sb = crearClienteUsuario(data.session.access_token);
    const { data: perfil } = await sb.from('perfiles').select('id,nombre,rol').eq('id', data.user.id).maybeSingle();
    return res.status(201).json({
      token: data.session.access_token,
      usuario: {
        id: data.user.id,
        correo: data.user.email,
        nombre: (perfil && perfil.nombre) || valores.nombre,
        rol: (perfil && perfil.rol) || 'cliente',
      },
    });
  } catch {
    return res.status(503).json({ error: 'No pudimos conectar con Supabase. Intenta de nuevo en unos segundos.' });
  }
});

/** POST /api/auth/login */
r.post('/login', limiteLogin, async (req, res) => {
  const { correo, contrasena } = req.body || {};
  if (!correo || !contrasena) {
    return res.status(400).json({ error: 'Escribe tu correo y tu contraseña.' });
  }
  try {
    const { data, error } = await clienteAnon().auth.signInWithPassword({
      email: String(correo).trim().toLowerCase(),
      password: String(contrasena),
    });
    if (error) {
      const m = mapearErrorAuth(error);
      return res.status(m.estado).json({ error: m.mensaje });
    }
    const sb = crearClienteUsuario(data.session.access_token);
    const { data: perfil } = await sb.from('perfiles').select('id,nombre,rol').eq('id', data.user.id).maybeSingle();
    return res.json({
      token: data.session.access_token,
      usuario: {
        id: data.user.id,
        correo: data.user.email,
        nombre: (perfil && perfil.nombre) || 'Usuario TecLlega',
        rol: (perfil && perfil.rol) || 'cliente',
      },
    });
  } catch {
    return res.status(503).json({ error: 'No pudimos conectar con Supabase. Intenta de nuevo en unos segundos.' });
  }
});

/** GET /api/auth/yo — datos de la sesión actual. */
r.get('/yo', requerirSesion, (req, res) => {
  const carga = decodificarCarga(req.token);
  return res.json({ usuario: { ...req.usuario, correo: (carga && carga.email) || null } });
});

module.exports = r;
