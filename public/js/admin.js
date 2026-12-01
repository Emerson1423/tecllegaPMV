/**
 * TecLlega · Panel del administrador.
 * - 3 KPIs en vivo (vistas de la base de datos).
 * - Asignar técnicos verificados a pedidos solicitados.
 * - Botones del modo feria: cargar demo y reiniciar demo.
 */
'use strict';

(function iniciar() {
  const usuario = TL.protegido(['admin']);
  if (!usuario) return;

  TL.cabecera('Panel del administrador');
  const lista = document.getElementById('lista-pedidos');
  let tecnicos = [];

  // ----- Demo (modo feria) -----
  document.getElementById('sembrar-demo').addEventListener('click', async () => {
    try {
      const r = await TL.api('/demo/sembrar', { metodo: 'POST' });
      TL.toast(r.sembrado ? `Demo cargada: ${r.pedidos} pedidos y ${r.calificaciones} calificaciones.` : (r.mensaje || 'La demo ya tenía datos.'), 'ok');
      actualizar();
    } catch (e) { TL.toast(e.message, 'error'); }
  });
  document.getElementById('reiniciar-demo').addEventListener('click', async () => {
    if (!confirm('¿Reiniciar la demo? Se borran los pedidos demo y se crean frescos con fechas nuevas.')) return;
    try {
      const r = await TL.api('/demo/reiniciar', { metodo: 'POST' });
      TL.toast(`Demo reiniciada: ${r.pedidos} pedidos frescos.`, 'ok');
      actualizar();
    } catch (e) { TL.toast(e.message, 'error'); }
  });

  // ----- KPIs -----
  function kpisHTML(k) {
    const minutos = k.minutos_asignacion || {};
    const cot = k.cotizaciones || {};
    const estados = k.pedidos_por_estado || [];
    const maximo = Math.max(1, ...estados.map((e) => Number(e.total)));
    const porcentaje = cot.porcentaje_aprobadas == null ? '—' : `${Number(cot.porcentaje_aprobadas).toFixed(1)}%`;
    const minutosValor = minutos.minutos_promedio == null ? '—' : Number(minutos.minutos_promedio).toFixed(1);

    const barras = estados.map((e) => `
      <div class="barra-estado">
        <span class="nombre">${TL.esc(TL.ETIQUETAS[e.estado] || e.estado)}</span>
        <span class="relleno" style="width:${Math.round((Number(e.total) / maximo) * 100)}%"></span>
        <span class="numero">${TL.esc(String(e.total))}</span>
      </div>`).join('');

    return `
      <div class="kpi">
        <h3>Minutos promedio hasta asignar</h3>
        <div class="valor">${TL.esc(minutosValor)}</div>
        <div class="detalle">${TL.esc(String(minutos.pedidos_asignados || 0))} pedidos asignados · creado_en → asignado_en</div>
      </div>
      <div class="kpi">
        <h3>Cotizaciones aprobadas</h3>
        <div class="valor">${TL.esc(porcentaje)}</div>
        <div class="detalle">${TL.esc(String(cot.aprobadas || 0))} aprobadas / ${TL.esc(String(cot.enviadas || 0))} enviadas (${TL.esc(String(cot.rechazadas || 0))} rechazadas)</div>
      </div>
      <div class="kpi">
        <h3>Pedidos por estado</h3>
        <div class="valor" style="font-size:1.4rem">${TL.esc(String(estados.reduce((s, e) => s + Number(e.total), 0)))} total</div>
        <div class="barras-estado">${barras || '<div class="detalle">Sin pedidos todavía.</div>'}</div>
      </div>`;
  }

  // ----- Asignación -----
  lista.addEventListener('click', async (ev) => {
    const boton = ev.target.closest('button[data-accion="asignar"]');
    if (!boton) return;
    const id = boton.dataset.id;
    const select = document.getElementById(`tecnico-${id}`);
    if (!select || !select.value) return TL.toast('Elige un técnico verificado primero.', 'error');
    boton.disabled = true;
    try {
      await TL.api(`/pedidos/${id}/acciones`, { metodo: 'POST', cuerpo: { accion: 'asignar', tecnicoId: select.value } });
      TL.toast('Técnico asignado. El cliente ya ve el cambio en su línea de progreso.', 'ok');
      actualizar();
    } catch (e) {
      TL.toast(e.message, 'error');
      boton.disabled = false;
    }
  });

  function pedidoHTML(p) {
    const opciones = tecnicos.map((t) => `
      <option value="${TL.esc(t.id)}">${TL.esc(t.nombre)} ${t.verificado ? '✓' : ''} ${t.calificacion_promedio ? `(${Number(t.calificacion_promedio).toFixed(1)}★)` : ''}</option>
    `).join('');
    const asignacion = p.estado === 'solicitado'
      ? `<div class="pedido-acciones">
           <select id="tecnico-${TL.esc(p.id)}" style="flex:1;min-width:200px">
             <option value="">— Elegir técnico verificado —</option>${opciones}
           </select>
           <button class="boton" data-accion="asignar" data-id="${TL.esc(p.id)}">Asignar</button>
         </div>`
      : '';
    const info = `
      <div class="pedido-datos">
        <span><strong>Cliente:</strong> ${TL.esc(p.cliente_nombre)}</span>
        <span><strong>Servicio:</strong> ${TL.esc(p.servicio ? p.servicio.nombre : '')} · ${TL.dinero(p.servicio ? p.servicio.precio : 0)}</span>
        <span><strong>Equipo:</strong> ${TL.esc(p.equipo)} · <strong>Fecha:</strong> ${TL.esc(TL.fechaCorta(p.fecha_preferida))}</span>
        <span><strong>Dirección:</strong> ${TL.esc(p.direccion)}</span>
        ${p.tecnico_nombre ? `<span><strong>Técnico asignado:</strong> ${TL.esc(p.tecnico_nombre)}</span>` : ''}
        <span class="texto-pequeno">Creado ${TL.haceMinutos(p.creado_en)}${p.asignado_en ? ` · asignado en ${TL.esc(String(Math.round((new Date(p.asignado_en) - new Date(p.creado_en)) / 60000)))} min` : ''}</span>
      </div>`;
    return `
      <article class="tarjeta pedido">
        <div class="pedido-cabecera">
          <h3>#${TL.esc(String(p.id).slice(0, 8))} · ${TL.esc(p.cliente_nombre)}</h3>
          <span class="estado ${TL.esc(p.estado)}">${TL.esc(TL.ETIQUETAS[p.estado] || p.estado)}</span>
        </div>
        ${info}
        ${asignacion}
      </article>`;
  }

  let htmlAnterior = '';
  let kpisAnteriores = '';

  async function actualizar() {
    const [datosPedidos, datosKpis] = await Promise.all([
      TL.api('/pedidos'),
      TL.api('/kpis'),
    ]);
    const pedidos = datosPedidos.pedidos || [];
    const html = pedidos.length
      ? pedidos.map(pedidoHTML).join('')
      : '<div class="tarjeta texto-suave">Sin pedidos. Usa "Cargar datos de demostración" para la feria.</div>';
    if (html !== htmlAnterior) { lista.innerHTML = html; htmlAnterior = html; }

    const htmlK = kpisHTML(datosKpis.kpis || {});
    const contenedor = document.getElementById('kpis');
    if (htmlK !== kpisAnteriores) { contenedor.innerHTML = htmlK; kpisAnteriores = htmlK; }
  }

  async function cargarTecnicos() {
    try {
      const datos = await TL.api('/tecnicos');
      tecnicos = datos.tecnicos || [];
      actualizar();
    } catch (e) {
      TL.toast('No pudimos cargar la lista de técnicos.', 'error');
    }
  }

  TL.iniciarCiclo(5, actualizar);
  cargarTecnicos();
})();
