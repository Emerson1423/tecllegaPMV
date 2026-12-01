/**
 * TecLlega · Pantalla de proyección para la feria.
 * Texto grande con el pedido y su línea de progreso; se actualiza cada 3 s.
 * Solo para administradores (la información de pedidos no es pública).
 */
'use strict';

(function iniciar() {
  const usuario = TL.protegido(['admin']);
  if (!usuario) return;

  TL.cabecera('Proyección en vivo');
  let pedidoElegido = new URLSearchParams(location.search).get('pedido') || '';

  const selector = document.getElementById('elegir-pedido');
  const vista = document.getElementById('vista-pedido');

  selector.addEventListener('change', () => {
    pedidoElegido = selector.value;
    const url = new URL(location.href);
    if (pedidoElegido) url.searchParams.set('pedido', pedidoElegido);
    else url.searchParams.delete('pedido');
    history.replaceState(null, '', url);
  });

  function seleccionarHTML(pedidos) {
    const opciones = pedidos.map((p) => `
      <option value="${TL.esc(p.id)}">${TL.esc(p.cliente_nombre)} · ${TL.esc(p.servicio ? p.servicio.nombre : '')} · ${TL.esc(TL.ETIQUETAS[p.estado] || p.estado)}</option>
    `).join('');
    return `<option value="" ${!pedidoElegido ? 'selected' : ''}>— Elegir pedido —</option>${opciones}`;
  }

  function vistaHTML(p) {
    return `
      <div class="centro">
        <div class="servicio-grande">${TL.esc(p.servicio ? p.servicio.nombre : 'Servicio')} · ${TL.dinero(p.servicio ? p.servicio.precio : 0)}</div>
        <div class="dato-grande" style="margin-top:6px">Cliente: <strong style="color:var(--hueso)">${TL.esc(p.cliente_nombre)}</strong> · Equipo: ${TL.esc(p.equipo)}</div>
        <div class="estado-grande">${TL.esc(TL.ETIQUETAS[p.estado] || p.estado)}</div>
        ${TL.progresoHTML(p.estado, true)}
        <div class="dato-grande" style="margin-top:10px">
          ${p.tecnico_nombre ? `Técnico verificado en camino: <strong style="color:var(--hueso)">${TL.esc(p.tecnico_nombre)}</strong>` : 'Esperando asignación de técnico verificado…'}
        </div>
        <div class="dato-grande">Solicitado ${TL.haceMinutos(p.creado_en)}${p.asignado_en ? ` · asignado en ${TL.esc(String(Math.round((new Date(p.asignado_en) - new Date(p.creado_en)) / 60000)))} minutos` : ''}</div>
        ${p.cotizacion_total ? `<div class="dato-grande">Cotización: <strong style="color:var(--rojo)">${TL.dinero(p.cotizacion_total)}</strong> ${p.cotizacion_aprobada === null ? '(esperando decisión del cliente)' : p.cotizacion_aprobada ? '(aprobada)' : '(rechazada)'}</div>` : ''}
        ${p.pago ? `<div class="pago-chip ${TL.esc(p.pago.estado)}" style="font-size:1rem;margin-top:10px">Pago simulado ${TL.dinero(p.pago.monto_total)} · ${TL.esc(p.pago.estado === 'retenido' ? 'retenido hasta completar' : 'liberado')}</div>` : ''}
      </div>`;
  }

  let htmlAnterior = '';
  async function actualizar() {
    const datos = await TL.api('/pedidos');
    const pedidos = datos.pedidos || [];
    selector.innerHTML = seleccionarHTML(pedidos);
    if (!pedidoElegido && pedidos.length) pedidoElegido = pedidos[0].id;
    const pedido = pedidos.find((p) => p.id === pedidoElegido);
    const html = pedido
      ? vistaHTML(pedido)
      : '<div class="texto-suave centro">No hay pedidos para proyectar. Carga la demo desde el panel del administrador.</div>';
    if (html !== htmlAnterior) { vista.innerHTML = html; htmlAnterior = html; }
  }

  TL.iniciarCiclo(3, actualizar);
})();
