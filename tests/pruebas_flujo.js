/**
 * TecLlega · PRUEBAS AUTOMATIZADAS DEL FLUJO COMPLETO (E2E).
 *
 * Recorre la vida de un pedido contra el SERVIDOR en marcha (API real):
 *   pedido → asignación → cita → diagnóstico → cotización → aprobación →
 *   trabajo → completado → calificación → pago retenido/liberado.
 * Incluye los intentos que DEBEN FALLAR:
 *   - cliente saltándose la cotización,
 *   - técnico aprobando su propia cotización,
 *   - usuario viendo pedidos ajenos,
 *   - intento de ascenderse a admin,
 *   - calificaciones duplicadas o de pedidos no completados.
 *
 * REQUISITOS:
 *   1. El servidor debe estar corriendo:  npm start   (o npm run dev)
 *   2. Base de datos configurada (Supabase real, o MODO_LOCAL=1 para
 *      probar sin conexión). Con DEMO_MODE=1 el script auto-semilla las
 *      cuentas de demostración para el primer arranque.
 *
 * Uso:    BASE_URL=http://localhost:3000 npm test
 * Salida: lista de pruebas ✔/✘ y código de salida 0/1.
 */
'use strict';

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

// ---------------------------------------------------------------------------
// Utilidades de prueba
// ---------------------------------------------------------------------------
const resultados = [];
function registrar(nombre, ok, detalle = '') {
  resultados.push({ nombre, ok, detalle });
  console.log(`  ${ok ? '✔' : '✘'} ${nombre}${ok ? '' : `\n      ${detalle}`}`);
}
function assert(cond, mensaje) {
  if (!cond) throw new Error('FALLO: ' + mensaje);
}

class ClienteApi {
  constructor(nombre) {
    this.nombre = nombre;
    this.token = '';
  }
  async pedir(ruta, metodo = 'GET', cuerpo = null) {
    const resp = await fetch(`${BASE_URL}/api${ruta}`, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    let datos = null;
    try { datos = await resp.json(); } catch { /* sin cuerpo */ }
    return { estado: resp.status, datos };
  }
  async registrar(nombre, correo, contrasena) {
    const r = await this.pedir('/auth/registro', 'POST', { nombre, correo, contrasena });
    if (r.estado !== 201 || !r.datos.token) {
      throw new Error(`Registro de ${correo} falló: ${JSON.stringify(r.datos)}`);
    }
    this.token = r.datos.token;
    this.usuario = r.datos.usuario;
    return r.datos;
  }
  async login(correo, contrasena) {
    const r = await this.pedir('/auth/login', 'POST', { correo, contrasena });
    if (r.estado !== 200 || !r.datos.token) {
      throw new Error(`Login de ${correo} falló: ${JSON.stringify(r.datos)}`);
    }
    this.token = r.datos.token;
    this.usuario = r.datos.usuario;
    return r.datos;
  }
  /** ID del usuario con sesión: del login, o de /auth/yo si el login no lo trae. */
  async obtenerId() {
    if (this.usuario && this.usuario.id) return this.usuario.id;
    const r = await this.pedir('/auth/yo');
    const id = r.datos && r.datos.usuario && r.datos.usuario.id;
    if (!id) throw new Error(`No se pudo obtener el id de ${this.nombre}: ${JSON.stringify(r.datos)}`);
    return id;
  }
}

/** Ejecuta una llamada que DEBE fallar y verifica el código y el texto. */
async function esperarFallo(cliente, ruta, metodo, cuerpo, estadoEsperado, contiene) {
  const r = await cliente.pedir(ruta, metodo, cuerpo);
  if (r.estado === estadoEsperado) {
    if (contiene && !JSON.stringify(r.datos || {}).toLowerCase().includes(contiene.toLowerCase())) {
      throw new Error(`Esperaba error con "${contiene}" y llegó: ${JSON.stringify(r.datos)}`);
    }
    return r;
  }
  throw new Error(`Esperaba estado ${estadoEsperado} y llegó ${r.estado}: ${JSON.stringify(r.datos)}`);
}

async function main() {
  console.log('\n=== TecLlega · pruebas del flujo completo (E2E) ===');
  console.log(`    Servidor: ${BASE_URL}\n`);

  // 0) El servidor responde.
  let salud;
  try {
    const r = await fetch(`${BASE_URL}/salud`);
    salud = await r.json();
  } catch {
    console.error('✘ No se pudo conectar con el servidor.');
    console.error('  Arranca TecLlega primero:  npm start   (o npm run dev)');
    console.error('  y vuelve a ejecutar:       npm test\n');
    process.exit(1);
  }
  registrar('GET /salud responde', Boolean(salud && salud.servicio === 'tecllega'), JSON.stringify(salud));
  registrar('Base de datos conectada', salud.base_datos === 'conectada', `base_datos=${salud.base_datos} (si dice "sin conexión", revisa .env o activa MODO_LOCAL=1)`);
  if (salud.base_datos !== 'conectada') process.exit(1);

  // Clientes de la prueba.
  const cliente1 = new ClienteApi('cliente1');
  const cliente2 = new ClienteApi('cliente2');
  const admin = new ClienteApi('admin');
  const tecnico1 = new ClienteApi('tecnico1');
  const tecnico2 = new ClienteApi('tecnico2');

  // 1) Catálogo público.
  const rCat = await cliente1.pedir('/servicios');
  registrar('Catálogo público con los 5 servicios del piloto', rCat.estado === 200 && rCat.datos.servicios.length === 5, JSON.stringify(rCat.datos).slice(0, 120));
  const catalogo = Object.fromEntries((rCat.datos.servicios || []).map((s) => [s.nombre, s]));

  // 2) Registro de dos clientes nuevos.
  const sello = Date.now();
  const datosC1 = await cliente1.registrar('Elena Prueba', `elena.${sello}@prueba.test`, 'Clave12345');
  registrar('Registro de cliente nuevo (sesión y rol cliente)', datosC1.usuario.rol === 'cliente', JSON.stringify(datosC1.usuario));
  await cliente2.registrar('Fernando Prueba', `fernando.${sello}@prueba.test`, 'Clave12345');

  // 3) El rol no lo elige el usuario: campo "rol" ignorado.
  const intentoAscenso = new ClienteApi('ascenso');
  const rAsc = await intentoAscenso.pedir('/auth/registro', 'POST', { nombre: 'Trueno Prueba', correo: `trueno.${sello}@prueba.test`, contrasena: 'Clave12345', rol: 'admin' });
  registrar('Intento de ascenderse a admin en el registro → rol queda "cliente"',
    rAsc.estado === 201 && rAsc.datos.usuario.rol === 'cliente', JSON.stringify(rAsc.datos.usuario));
  intentoAscenso.token = rAsc.datos.token;
  const rYo = await intentoAscenso.pedir('/auth/yo');
  registrar('Perfil confirma rol cliente después del intento', rYo.estado === 200 && rYo.datos.usuario.rol === 'cliente', JSON.stringify(rYo.datos));

  // 4) Cliente pide un servicio (flujo principal: diagnóstico + reparación).
  const rPedido = await cliente1.pedir('/pedidos', 'POST', {
    servicioId: Number(catalogo['Diagnóstico a domicilio'].id),
    equipo: 'PC de escritorio HP',
    descripcionFalla: 'No enciende y el ventilador suena como motor de avión',
    direccion: 'Res. Los Andes, Calle 5 #12, San Miguel',
    fechaPreferida: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  });
  registrar('Cliente crea pedido (estado solicitado)', rPedido.estado === 201 && rPedido.datos.pedido.estado === 'solicitado', JSON.stringify(rPedido.datos).slice(0, 160));
  const pedidoId = rPedido.datos.pedido.id;

  // 5) Validación del servidor en la creación.
  const rInvalido = await esperarFallo(cliente1, '/pedidos', 'POST', {
    servicioId: 1, equipo: 'x', descripcionFalla: 'abc', direccion: '', fechaPreferida: '2001-01-01',
  }, 400, 'fecha');
  registrar('Fecha pasada o datos inválidos rechazados con mensaje claro', rInvalido.estado === 400, JSON.stringify(rInvalido.datos));

  // 6) INTENTO QUE DEBE FALLAR: cliente asigna técnico.
  const rAuto = await esperarFallo(cliente1, `/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'asignar', tecnicoId: '00000000-0000-0000-0000-000000000000' }, 403, 'cliente');
  registrar('Cliente NO puede asignarse un técnico', rAuto.estado === 403, JSON.stringify(rAuto.datos));

  // 7) INTENTO QUE DEBE FALLAR: cliente se salta la cotización.
  const rSalto = await esperarFallo(cliente1, `/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'aprobar_cotizacion' }, 409, 'cotización enviada');
  registrar('Cliente NO puede saltarse la cotización (aprobar sin cotización)', rSalto.estado === 409, JSON.stringify(rSalto.datos));

  // 8) PRIVACIDAD: cliente2 no ve el pedido de cliente1.
  const rPriv = await cliente2.pedir('/pedidos');
  const ajeno = (rPriv.datos.pedidos || []).some((p) => p.id === pedidoId);
  registrar('Otro cliente NO ve el pedido ajeno', rPriv.estado === 200 && !ajeno, JSON.stringify((rPriv.datos.pedidos || []).map((p) => p.id)));

  // 9) Obtener cuentas de técnico y admin (demo o credenciales de .env).
  let demoActivo = false;
  const rDemo = await fetch(`${BASE_URL}/api/demo/cuentas`).then((r) => r.json()).catch(() => null);
  const correoAdmin = (rDemo && rDemo.activo ? rDemo.cuentas.find((c) => c.rol === 'admin')?.correo : null) || process.env.ADMIN_CORREO;
  const claveAdmin = (rDemo && rDemo.activo ? rDemo.cuentas.find((c) => c.rol === 'admin')?.contrasena : null) || process.env.ADMIN_CONTRASENA;
  const correoT1 = (rDemo && rDemo.activo ? rDemo.cuentas.find((c) => c.idLogico === 'tecnico1')?.correo : null) || process.env.TECNICO1_CORREO;
  const claveT1 = (rDemo && rDemo.activo ? rDemo.cuentas.find((c) => c.idLogico === 'tecnico1')?.contrasena : null) || process.env.TECNICO1_CONTRASENA;
  const correoT2 = (rDemo && rDemo.activo ? rDemo.cuentas.find((c) => c.idLogico === 'tecnico2')?.correo : null) || process.env.TECNICO2_CORREO;
  const claveT2 = (rDemo && rDemo.activo ? rDemo.cuentas.find((c) => c.idLogico === 'tecnico2')?.contrasena : null) || process.env.TECNICO2_CONTRASENA;
  if (correoAdmin && claveAdmin && correoT1 && claveT1 && correoT2 && claveT2) demoActivo = true;

  if (demoActivo) {
    // Sembrar demo (bootstrap si no hay admin; después requiere admin).
    const rSembrar = await cliente1.pedir('/demo/sembrar', 'POST');
    const yaExistia = rSembrar.estado === 403 && /administrador/.test(JSON.stringify(rSembrar.datos));
    registrar('Carga de datos de demostración (o demo ya cargada por el admin)',
      rSembrar.estado === 200 || yaExistia,
      yaExistia ? 'La demo ya existía (correcto: después del primer bootstrap solo el admin siembra).' : JSON.stringify(rSembrar.datos).slice(0, 140));
  } else {
    registrar('Cuentas de admin/técnicos disponibles (demo o .env)', false,
      'Define ADMIN_CORREO/ADMIN_CONTRASENA y TECNICO1/TECNICO2 en .env, o activa DEMO_MODE=1');
    // Sin cuentas no se puede seguir: terminamos con el resumen en vez de lanzar un error confuso.
    return terminar();
  }

  await admin.login(correoAdmin, claveAdmin);
  await tecnico1.login(correoT1, claveT1);
  await tecnico2.login(correoT2, claveT2);
  registrar('Login de admin y dos técnicos (cuentas demo)', true, '');

  // IDs REALES de los técnicos que hicieron login (no depender del orden de la lista).
  const idT1 = await tecnico1.obtenerId();
  const idT2 = await tecnico2.obtenerId();

  // 10) Lista de técnicos para asignar.
  const rTecnicos = await admin.pedir('/tecnicos');
  registrar('Admin ve la lista de técnicos verificados',
    rTecnicos.estado === 200 && rTecnicos.datos.tecnicos.length >= 1 && rTecnicos.datos.tecnicos.every((t) => t.verificado),
    JSON.stringify(rTecnicos.datos).slice(0, 140));
  const listaIds = (rTecnicos.datos.tecnicos || []).map((t) => t.id);
  registrar('tecnico1 y tecnico2 aparecen en la lista de verificados',
    listaIds.includes(idT1) && listaIds.includes(idT2),
    `ids de login: ${idT1}, ${idT2} | ids en la lista: ${listaIds.join(', ')}`);

  const rClienteKpi = await esperarFallo(cliente1, '/kpis', 'GET', null, 403, 'administradores');
  registrar('Cliente NO puede ver los KPIs del admin', rClienteKpi.estado === 403, JSON.stringify(rClienteKpi.datos));
  const rTecnicoKpi = await esperarFallo(tecnico1, '/kpis', 'GET', null, 403, 'administradores');
  registrar('Técnico NO puede ver los KPIs del admin', rTecnicoKpi.estado === 403, JSON.stringify(rTecnicoKpi.datos));

  // 11) Admin asigna técnico1.
  const rAsignar = await admin.pedir(`/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'asignar', tecnicoId: idT1 });
  registrar('Admin asigna técnico (estado asignado)', rAsignar.estado === 200 && rAsignar.datos.pedido.estado === 'asignado' && rAsignar.datos.pedido.tecnico_nombre, JSON.stringify(rAsignar.datos).slice(0, 140));

  // 12) INTENTO QUE DEBE FALLAR: técnico1 quiere actuar sobre un pedido ajeno.
  //     Creamos un pedido de cliente2 y verificamos que técnico1 no lo ve.
  const rP2 = await cliente2.pedir('/pedidos', 'POST', {
    servicioId: Number(catalogo['Limpieza y mantenimiento de PC'].id),
    equipo: 'Laptop Lenovo',
    descripcionFalla: 'Se calienta mucho y hace ruido el abanico',
    direccion: 'Av. Central #20, San Miguel',
    fechaPreferida: new Date(Date.now() + 172800000).toISOString().slice(0, 10),
  });
  const pedido2Id = rP2.datos.pedido.id;
  const rVisT1 = await tecnico1.pedir('/pedidos');
  registrar('Técnico solo ve SUS pedidos asignados (no los ajenos)', rVisT1.estado === 200 && !(rVisT1.datos.pedidos || []).some((p) => p.id === pedido2Id), JSON.stringify((rVisT1.datos.pedidos || []).map((p) => p.id)));
  const rAccAjeno = await esperarFallo(tecnico1, `/pedidos/${pedido2Id}/acciones`, 'POST', { accion: 'iniciar_diagnostico' }, 404, 'corresponde');
  registrar('Técnico NO puede actuar sobre pedidos ajenos', rAccAjeno.estado === 404, JSON.stringify(rAccAjeno.datos));

  // 13) Flujo del técnico asignado: cita → diagnóstico → cotización.
  const rCita = await tecnico1.pedir(`/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'confirmar_cita' });
  registrar('Técnico confirma cita (agendado)', rCita.estado === 200 && rCita.datos.pedido.estado === 'agendado', JSON.stringify(rCita.datos).slice(0, 120));
  const rDiag = await tecnico1.pedir(`/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'iniciar_diagnostico' });
  registrar('Técnico inicia diagnóstico', rDiag.estado === 200 && rDiag.datos.pedido.estado === 'en_diagnostico', JSON.stringify(rDiag.datos).slice(0, 120));

  // 14) INTENTO QUE DEBE FALLAR: repuesto con precio negativo.
  const rNegativo = await esperarFallo(tecnico1, `/pedidos/${pedidoId}/acciones`, 'POST', {
    accion: 'enviar_cotizacion',
    detalle: 'Falló la fuente de poder, instalo una nueva',
    manoObra: 35,
    repuestos: [{ nombre: 'Fuente 500W', precio: -5 }],
  }, 400, 'precio');
  registrar('Cotización con repuesto de precio negativo rechazada', rNegativo.estado === 400, JSON.stringify(rNegativo.datos));

  // 15) INTENTO QUE DEBE FALLAR: técnico aprueba su propia cotización (antes de enviarla).
  const rAutocotiza = await esperarFallo(tecnico1, `/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'aprobar_cotizacion' }, 403, 'tecnico');
  registrar('Técnico NO puede aprobar su propia cotización', rAutocotiza.estado === 403, JSON.stringify(rAutocotiza.datos));

  // 16) Cotización correcta: mano de obra 35 + repuesto 45 = 80.
  const rCotiza = await tecnico1.pedir(`/pedidos/${pedidoId}/acciones`, 'POST', {
    accion: 'enviar_cotizacion',
    detalle: 'Falló la fuente de poder. Instalo una nueva de 500W.',
    manoObra: 35,
    repuestos: [{ nombre: 'Fuente de poder 500W', precio: 45 }],
  });
  const cotizacionOk = rCotiza.estado === 200 && Number(rCotiza.datos.pedido.cotizacion_total) === 80;
  registrar('Técnico envía cotización coherente (35 mano de obra + 45 repuestos = 80)', cotizacionOk, JSON.stringify(rCotiza.datos).slice(0, 160));

  // 17) Cliente aprueba → en_trabajo con pago retenido.
  const rAprobada = await cliente1.pedir(`/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'aprobar_cotizacion' });
  registrar('Cliente aprueba cotización (en_trabajo)', rAprobada.estado === 200 && rAprobada.datos.pedido.estado === 'en_trabajo', JSON.stringify(rAprobada.datos).slice(0, 120));
  const rPago1 = await cliente1.pedir('/pedidos');
  const pedidoPrincipal = (rPago1.datos.pedidos || []).find((p) => p.id === pedidoId);
  const pagoOk = pedidoPrincipal && pedidoPrincipal.pago && Number(pedidoPrincipal.pago.monto_total) === 92
    && Number(pedidoPrincipal.pago.comision) === 14.4 && pedidoPrincipal.pago.estado === 'retenido';
  registrar('Pago simulado RETENIDO: 12 servicio + 80 reparación, comisión 14.40 (20% + 15%)', Boolean(pagoOk), JSON.stringify(pedidoPrincipal && pedidoPrincipal.pago));

  // 18) INTENTO QUE DEBE FALLAR: técnico cancela un pedido en trabajo.
  const rCancelar = await esperarFallo(tecnico1, `/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'cancelar' }, 403, 'tecnico');
  registrar('Técnico NO puede cancelar un pedido en trabajo', rCancelar.estado === 403, JSON.stringify(rCancelar.datos));

  // 19) Completado → pago liberado.
  const rCompletado = await tecnico1.pedir(`/pedidos/${pedidoId}/acciones`, 'POST', { accion: 'completar' });
  registrar('Técnico marca completado', rCompletado.estado === 200 && rCompletado.datos.pedido.estado === 'completado', JSON.stringify(rCompletado.datos).slice(0, 120));
  const rPago2 = await cliente1.pedir('/pedidos');
  const pedidoLiberado = (rPago2.datos.pedidos || []).find((p) => p.id === pedidoId);
  registrar('Pago LIBERADO al completar el servicio', Boolean(pedidoLiberado && pedidoLiberado.pago && pedidoLiberado.pago.estado === 'liberado'), JSON.stringify(pedidoLiberado && pedidoLiberado.pago));

  // 20) Calificación del cliente.
  const rCalif = await cliente1.pedir(`/pedidos/${pedidoId}/calificacion`, 'POST', { puntaje: 5, comentario: 'Puntual y muy claro.' });
  registrar('Cliente califica 5 estrellas al pedido completado', rCalif.estado === 201 && rCalif.datos.calificacion.puntaje === 5, JSON.stringify(rCalif.datos));
  const rDoble = await esperarFallo(cliente1, `/pedidos/${pedidoId}/calificacion`, 'POST', { puntaje: 4 }, 409, 'Ya calificaste');
  registrar('Calificación duplicada rechazada', rDoble.estado === 409, JSON.stringify(rDoble.datos));
  const rCalifP2 = await esperarFallo(cliente1, `/pedidos/${pedido2Id}/calificacion`, 'POST', { puntaje: 5 }, 404, 'corresponde');
  registrar('Cliente NO puede calificar un pedido ajeno', rCalifP2.estado === 404, JSON.stringify(rCalifP2.datos));

  // 21) Ruta alterna: rechazo de cotización (solo se cobra la visita).
  //     El pedido se asigna a tecnico2 (el mismo que luego actúa sobre él).
  const rA2 = await admin.pedir(`/pedidos/${pedido2Id}/acciones`, 'POST', { accion: 'asignar', tecnicoId: idT2 });
  registrar('Admin asigna el segundo pedido a tecnico2', rA2.estado === 200 && rA2.datos.pedido.estado === 'asignado', JSON.stringify(rA2.datos).slice(0, 140));
  await tecnico2.pedir(`/pedidos/${pedido2Id}/acciones`, 'POST', { accion: 'confirmar_cita' });
  await tecnico2.pedir(`/pedidos/${pedido2Id}/acciones`, 'POST', { accion: 'iniciar_diagnostico' });
  await tecnico2.pedir(`/pedidos/${pedido2Id}/acciones`, 'POST', {
    accion: 'enviar_cotizacion', detalle: 'Cambio de batería interna', manoObra: 30,
    repuestos: [{ nombre: 'Batería compatible', precio: 40 }],
  });
  const rRechazo = await cliente2.pedir(`/pedidos/${pedido2Id}/acciones`, 'POST', { accion: 'rechazar_cotizacion' });
  registrar('Cliente rechaza cotización (cerrado_sin_reparacion)', rRechazo.estado === 200 && rRechazo.datos.pedido.estado === 'cerrado_sin_reparacion', JSON.stringify(rRechazo.datos).slice(0, 120));
  const rPago3 = await cliente2.pedir('/pedidos');
  const p2 = (rPago3.datos.pedidos || []).find((p) => p.id === pedido2Id);
  const visitaOk = p2 && p2.pago && Number(p2.pago.monto_servicio) === 20 && Number(p2.pago.monto_reparacion) === 0 && p2.pago.estado === 'liberado';
  registrar('Al rechazar solo se cobra el servicio inicial ($20, liberado)', Boolean(visitaOk), JSON.stringify(p2 && p2.pago));

  // 22) Ruta alterna: cancelación antes del diagnóstico.
  const rP3 = await cliente1.pedir('/pedidos', 'POST', {
    servicioId: Number(catalogo['Configuración de router y Wi-Fi'].id),
    equipo: 'Router TP-Link',
    descripcionFalla: 'El internet se corta cada pocos minutos',
    direccion: 'Col. San Francisco #22, San Miguel',
    fechaPreferida: new Date(Date.now() + 259200000).toISOString().slice(0, 10),
  });
  const rCancelar2 = await cliente1.pedir(`/pedidos/${rP3.datos.pedido.id}/acciones`, 'POST', { accion: 'cancelar' });
  registrar('Cliente cancela antes del diagnóstico (cancelado)', rCancelar2.estado === 200 && rCancelar2.datos.pedido.estado === 'cancelado', JSON.stringify(rCancelar2.datos).slice(0, 100));
  const rCalifCancelado = await esperarFallo(cliente1, `/pedidos/${rP3.datos.pedido.id}/calificacion`, 'POST', { puntaje: 5 }, 409, 'completados');
  registrar('NO se puede calificar un pedido cancelado', rCalifCancelado.estado === 409, JSON.stringify(rCalifCancelado.datos));
  const pagoCancelado = (await cliente1.pedir('/pedidos')).datos.pedidos.find((p) => p.id === rP3.datos.pedido.id);
  registrar('Un pedido cancelado no genera pago', Boolean(pagoCancelado && !pagoCancelado.pago), JSON.stringify(pagoCancelado && pagoCancelado.pago));

  // 23) Edición de datos mientras está solicitado.
  const rP4 = await cliente1.pedir('/pedidos', 'POST', {
    servicioId: Number(catalogo['Configuración de impresora'].id),
    equipo: 'Impresora Epson L3250',
    descripcionFalla: 'Las impresiones salen con rayas negras',
    direccion: 'Res. La Lagunilla #9, San Miguel',
    fechaPreferida: new Date(Date.now() + 345600000).toISOString().slice(0, 10),
  });
  const rEdita = await cliente1.pedir(`/pedidos/${rP4.datos.pedido.id}`, 'PATCH', { direccion: 'Res. La Lagunilla, Casa 9, San Miguel' });
  registrar('Cliente edita dirección mientras el pedido está solicitado', rEdita.estado === 200 && rEdita.datos.pedido.direccion.includes('Casa 9'), JSON.stringify(rEdita.datos).slice(0, 120));

  // 24) KPIs del admin (3 vistas).
  const rKpis = await admin.pedir('/kpis');
  const k = (rKpis.datos && rKpis.datos.kpis) || {};
  const kpisOk = rKpis.estado === 200 && k.minutos_asignacion && k.cotizaciones && Array.isArray(k.pedidos_por_estado);
  registrar('Admin ve los 3 KPIs (minutos, cotizaciones, estados)', kpisOk, JSON.stringify(rKpis.datos).slice(0, 200));
  // Nota: contra una base con datos previos (demo, corridas anteriores) el porcentaje global
  // puede no ser 50%. Aquí solo verificamos que sea un número válido y que haya cotizaciones.
  const porcentaje = k.cotizaciones && k.cotizaciones.porcentaje_aprobadas;
  registrar('KPI de cotizaciones coherente (hay enviadas y el porcentaje está entre 0 y 100)',
    porcentaje != null && Number(porcentaje) >= 0 && Number(porcentaje) <= 100 && Number(k.cotizaciones.enviadas) >= 2,
    `porcentaje=${porcentaje}, enviadas=${k.cotizaciones && k.cotizaciones.enviadas}`);

  // 25) Reinicio de la demo (modo feria).
  if (demoActivo) {
    const rReinicio = await admin.pedir('/demo/reiniciar', 'POST');
    registrar('Reinicio de la demo (pedidos frescos con fechas nuevas)', rReinicio.estado === 200 && rReinicio.datos.sembrado, JSON.stringify(rReinicio.datos).slice(0, 120));
  }

  terminar();
}

// Resumen.
function terminar() {
  const ok = resultados.filter((r) => r.ok).length;
  const fallidas = resultados.length - ok;
  console.log(`\n=== Resultado: ${ok} pruebas OK, ${fallidas} fallidas de ${resultados.length} ===`);
  if (fallidas > 0) {
    console.log('\nPruebas fallidas:');
    resultados.filter((r) => !r.ok).forEach((r) => console.log(`  ✘ ${r.nombre}\n      ${r.detalle}`));
  }
  console.log('');
  process.exit(fallidas > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('\nERROR FATAL en las pruebas:', e && e.message);
  process.exit(1);
});