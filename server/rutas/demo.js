/**
 * TecLlega · MODO FERIA (DEMO_MODE=1).
 *
 * - Cuentas de demostración (cliente, dos técnicos y admin) con un selector
 *   rápido en la pantalla de ingreso: sin escribir contraseñas.
 * - "Cargar datos de demostración" y "Reiniciar demo": pedidos en distintos
 *   estados, técnicos verificados y calificaciones de ejemplo.
 * - Sembrado inicial sin admin: si aún NO existe ningún administrador, se
 *   permite sembrar una vez (bootstrap de la feria). Después, solo admin.
 *
 * Los datos son claramente ficticios (nombres con "Demo").
 */
'use strict';

const express = require('express');
const config = require('../config');
const { requerirSesion, requerirRol, extraerToken } = require('../auth');
const { crearClienteUsuario, clienteServicio } = require('../supabase');
const { responderError } = require('../utilidades');

const r = express.Router();

// --- Cuentas de demostración (ficticias y marcadas como DEMO) -------------
const CONTRASENA_DEMO = 'Demo1234';
const CUENTAS = [
  { idLogico: 'cliente', correo: 'cliente.demo@tecllega.app', contrasena: CONTRASENA_DEMO, nombre: 'Daniela Demo Ramírez', rol: 'cliente' },
  { idLogico: 'tecnico1', correo: 'tecnico1.demo@tecllega.app', contrasena: CONTRASENA_DEMO, nombre: 'Mario Demo Portillo', rol: 'tecnico', especialidades: ['Computadoras', 'Redes'] },
  { idLogico: 'tecnico2', correo: 'tecnico2.demo@tecllega.app', contrasena: CONTRASENA_DEMO, nombre: 'Sofía Demo Hernández', rol: 'tecnico', especialidades: ['Impresoras', 'Redes'] },
  { idLogico: 'admin', correo: 'admin.demo@tecllega.app', contrasena: CONTRASENA_DEMO, nombre: 'Ada Demo Guardado', rol: 'admin' },
];

function requiereModoDemo(req, res) {
  if (!config.modoDemo) {
    res.status(404).json({ error: 'El modo feria no está activo (DEMO_MODE=0).' });
    return false;
  }
  return true;
}

/** Permite sembrar una vez cuando aún no hay admin (bootstrap). */
async function esBootstrapInicial(sr) {
  const { data } = await sr.from('perfiles').select('id').eq('rol', 'admin');
  return !(data || []).length;
}

// ---------------------------------------------------------------------------
// Crea (o reutiliza) las cuentas demo y sus perfiles/técnicos.
// Devuelve el mapa correo → id real.
// ---------------------------------------------------------------------------
async function asegurarCuentas(sr) {
  for (const c of CUENTAS) {
    const { error } = await sr.auth.admin.createUser({
      email: c.correo,
      password: c.contrasena,
      email_confirm: true,
      user_metadata: { nombre: c.nombre },
    });
    const yaExiste = error && (
      error.code === 'email_exists' ||
      /already\s+(been\s+)?registered/i.test(error.message || '')
    );
    if (error && !yaExiste) throw error;
  }
  const { data: lista, error } = await sr.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw error;
  const mapa = Object.fromEntries((lista.users || []).map((u) => [(u.email || '').toLowerCase(), u.id]));

  for (const c of CUENTAS) {
    const id = mapa[c.correo.toLowerCase()];
    if (!id) continue;
    const { error: ePerfil } = await sr.from('perfiles').update({ rol: c.rol, nombre: c.nombre }).eq('id', id);
    if (ePerfil) throw ePerfil;
    if (c.rol === 'tecnico') {
      const { data: existente } = await sr.from('tecnicos').select('id').eq('id', id).maybeSingle();
      if (!existente) {
        const { error: eTec } = await sr.from('tecnicos').insert({ id, verificado: true, especialidades: c.especialidades || [] });
        if (eTec) throw eTec;
      }
    }
  }
  // El resto del código usa mapa[c.correo]; todos los correos demo ya están en minúsculas.
  return mapa;
}

// ---------------------------------------------------------------------------
// Sembrado de pedidos demo en todos los estados, con calificaciones.
// Las fechas son RELATIVAS a ahora, para que los KPIs se vean vivos.
// ---------------------------------------------------------------------------
function construirPedidosDemo(idCliente, mapaTecnicos) {
  const ahora = Date.now();
  const hace = (minutos) => new Date(ahora - minutos * 60000).toISOString();
  const fecha = (diasDesdeHoy) => new Date(ahora + diasDesdeHoy * 86400000).toISOString().slice(0, 10);
  const T1 = mapaTecnicos.tecnico1;
  const T2 = mapaTecnicos.tecnico2;

  return [
    {
      cliente_id: idCliente, tecnico_id: T1, servicio_id: null, servicioNombre: 'Limpieza y mantenimiento de PC',
      equipo: 'PC de escritorio Dell OptiPlex', descripcion_falla: 'Se apaga de repente y el ventilador suena muy fuerte',
      direccion: 'Res. El Trapiche, Pasaje 3 #45, San Miguel', fecha_preferida: fecha(1),
      estado: 'en_trabajo', creado_en: hace(120), asignado_en: hace(95),
      cotizacion_detalle: 'Diagnóstico: mucha acumulación de polvo. Procedo con limpieza interna y cambio de pasta térmica.',
      cotizacion_mano_obra: 0, cotizacion_repuestos: [{ nombre: 'Pasta térmica', precio: 5 }], cotizacion_total: 5,
      cotizacion_aprobada: true,
    },
    {
      cliente_id: idCliente, tecnico_id: T2, servicio_id: null, servicioNombre: 'Formateo e instalación de programas',
      equipo: 'Laptop HP Pavilion', descripcion_falla: 'Va muy lenta y aparecen ventanas de publicidad solas',
      direccion: 'Barrio La Presa, Calle Principal #8, San Miguel', fecha_preferida: fecha(1),
      estado: 'cotizacion_enviada', creado_en: hace(180), asignado_en: hace(80),
      cotizacion_detalle: 'Respaldo de fotos y formateo completo. Agrego licencia de antivirus por 1 año.',
      cotizacion_mano_obra: 25, cotizacion_repuestos: [{ nombre: 'Licencia antivirus 1 año', precio: 30 }], cotizacion_total: 55,
      cotizacion_aprobada: null,
    },
    {
      cliente_id: idCliente, tecnico_id: T1, servicio_id: null, servicioNombre: 'Diagnóstico a domicilio',
      equipo: 'Impresora Epson L3250', descripcion_falla: 'Las impresiones salen con líneas y rayas',
      direccion: 'Col. San Martín, Bloque B #12, San Miguel', fecha_preferida: fecha(2),
      estado: 'en_diagnostico', creado_en: hace(60), asignado_en: hace(40),
      cotizacion_repuestos: [],
    },
    {
      cliente_id: idCliente, tecnico_id: T2, servicio_id: null, servicioNombre: 'Configuración de router y Wi-Fi',
      equipo: 'Router TP-Link Archer C6', descripcion_falla: 'El internet se corta cada pocos minutos en toda la casa',
      direccion: 'Res. Los Andes, Torre 2 #301, San Miguel', fecha_preferida: fecha(0),
      estado: 'asignado', creado_en: hace(30), asignado_en: hace(15),
      cotizacion_repuestos: [],
    },
    {
      cliente_id: idCliente, tecnico_id: null, servicio_id: null, servicioNombre: 'Limpieza y mantenimiento de PC',
      equipo: 'PC gamer armada', descripcion_falla: 'Arranca bien pero se reinicia al abrir juegos pesados',
      direccion: 'Col. San Francisco, Casa 22, San Miguel', fecha_preferida: fecha(3),
      estado: 'solicitado', creado_en: hace(10), asignado_en: null,
      cotizacion_repuestos: [],
    },
    {
      cliente_id: idCliente, tecnico_id: T1, servicio_id: null, servicioNombre: 'Diagnóstico a domicilio',
      equipo: 'Laptop Lenovo IdeaPad', descripcion_falla: 'No carga la batería y tarda mucho en encender',
      direccion: 'Barrio El Cué, Av. Central #17, San Miguel', fecha_preferida: fecha(-1),
      estado: 'completado', creado_en: hace(4320), asignado_en: hace(4280),
      cotizacion_detalle: 'Cambio de pin de carga y limpieza interna completa.',
      cotizacion_mano_obra: 60, cotizacion_repuestos: [{ nombre: 'Pin de carga compatible', precio: 15 }], cotizacion_total: 75,
      cotizacion_aprobada: true,
    },
    {
      cliente_id: idCliente, tecnico_id: T2, servicio_id: null, servicioNombre: 'Diagnóstico a domicilio',
      equipo: 'Impresora HP Ink Advantage', descripcion_falla: 'No reconoce los cartuchos nuevos',
      direccion: 'Res. La Lagunilla, Casa 9, San Miguel', fecha_preferida: fecha(-2),
      estado: 'cerrado_sin_reparacion', creado_en: hace(3000), asignado_en: hace(2970),
      cotizacion_detalle: 'Cambio de cabezal de impresión (reparación costosa).',
      cotizacion_mano_obra: 40, cotizacion_repuestos: [{ nombre: 'Cabezal compatible', precio: 50 }], cotizacion_total: 90,
      cotizacion_aprobada: false,
    },
  ];
}

async function sembrarPedidos(sr, mapa) {
  const idCliente = mapa[CUENTAS[0].correo];
  if (!idCliente) throw new Error('TecLlega: no se encontró la cuenta demo del cliente.');

  // Limpiar pedidos demo anteriores (las FK borran pagos y calificaciones).
  await sr.from('pedidos').delete().eq('cliente_id', idCliente);

  // Resolver servicios del catálogo por nombre.
  const { data: servicios, error: eServ } = await sr.from('servicios_catalogo').select('id,nombre');
  if (eServ) throw eServ;
  const porNombre = Object.fromEntries((servicios || []).map((s) => [s.nombre, s.id]));

  const filas = construirPedidosDemo(idCliente, {
    tecnico1: mapa[CUENTAS[1].correo],
    tecnico2: mapa[CUENTAS[2].correo],
  }).map((p) => {
    const { servicioNombre, ...resto } = p;
    return { ...resto, servicio_id: porNombre[servicioNombre] };
  });

  const { data: creados, error } = await sr.from('pedidos').insert(filas).select('id,equipo');
  if (error) throw error;

  // Calificaciones de ejemplo para los pedidos completados.
  const idPorEquipo = Object.fromEntries((creados || []).map((p) => [p.equipo, p.id]));
  const califs = [
    {
      pedido_id: idPorEquipo['Laptop Lenovo IdeaPad'],
      cliente_id: idCliente,
      tecnico_id: mapa[CUENTAS[1].correo],
      puntaje: 5,
      comentario: 'Muy puntual, explicó todo con calma. El equipo quedó como nuevo.',
      creado_en: new Date(Date.now() - 2 * 86400000).toISOString(),
    },
    {
      pedido_id: idPorEquipo['Impresora HP Ink Advantage'],
      cliente_id: idCliente,
      tecnico_id: mapa[CUENTAS[2].correo],
      puntaje: 4,
      comentario: 'Bien, aunque llegó 10 minutos tarde. Al menos avisó antes.',
      creado_en: new Date(Date.now() - 1 * 86400000).toISOString(),
    },
  ].filter((c) => c.pedido_id);
  if (califs.length) {
    const { error: eCal } = await sr.from('calificaciones').insert(califs);
    if (eCal) throw eCal;
  }
  return { pedidos: (creados || []).length, calificaciones: califs.length };
}

/** GET /api/demo/cuentas — selector rápido (solo modo feria). */
r.get('/cuentas', (req, res) => {
  if (!requiereModoDemo(req, res)) return;
  return res.json({
    activo: true,
    cuentas: CUENTAS.map(({ idLogico, correo, contrasena, nombre, rol }) => ({ idLogico, correo, contrasena, nombre, rol })),
  });
});

/** POST /api/demo/sembrar — carga pedidos demo si no existen. */
r.post('/sembrar', requerirSesion, async (req, res) => {
  if (!requiereModoDemo(req, res)) return;
  let sr;
  try {
    sr = clienteServicio();
  } catch (e) {
    return res.status(503).json({ error: e.message });
  }
  try {
    // Bootstrap: sin admin registrado, se permite sembrar sin ser admin.
    if (req.usuario.rol !== 'admin') {
      const inicial = await esBootstrapInicial(sr);
      if (!inicial) return res.status(403).json({ error: 'Solo un administrador puede cargar la demostración.' });
    }
    const mapa = await asegurarCuentas(sr);
    const { data: previos } = await sr.from('pedidos').select('id').eq('cliente_id', mapa[CUENTAS[0].correo]);
    if ((previos || []).length > 0) {
      return res.json({ sembrado: false, mensaje: 'La demostración ya tiene datos. Usa "Reiniciar demo" para empezar de cero.', pedidos: previos.length });
    }
    const resumen = await sembrarPedidos(sr, mapa);
    return res.json({ sembrado: true, ...resumen });
  } catch (e) {
    return responderError(res, e);
  }
});

/** POST /api/demo/reiniciar — borra y vuelve a sembrar (fechas frescas). */
r.post('/reiniciar', requerirSesion, async (req, res) => {
  if (!requiereModoDemo(req, res)) return;
  let sr;
  try {
    sr = clienteServicio();
  } catch (e) {
    return res.status(503).json({ error: e.message });
  }
  try {
    if (req.usuario.rol !== 'admin') {
      const inicial = await esBootstrapInicial(sr);
      if (!inicial) return res.status(403).json({ error: 'Solo un administrador puede reiniciar la demostración.' });
    }
    const mapa = await asegurarCuentas(sr);
    const resumen = await sembrarPedidos(sr, mapa);
    return res.json({ sembrado: true, reiniciado: true, ...resumen });
  } catch (e) {
    return responderError(res, e);
  }
});

module.exports = r;
