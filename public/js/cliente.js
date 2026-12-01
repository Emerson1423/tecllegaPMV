/**
 * TecLlega · Panel del cliente.
 * - Lista de pedidos con la línea de progreso (actualización cada 5 s).
 * - Nuevo pedido con validación en el navegador.
 * - Aprobar/rechazar cotización, cancelar antes del diagnóstico, calificar.
 */
'use strict';

(function iniciar() {
  const usuario = TL.protegido(['cliente']);
  if (!usuario) return;

  TL.cabecera('Panel del cliente');
  let servicios = [];
  let pedidoCalificando = null;
  let puntajeSel = 0;

  const lista = document.getElementById('lista-pedidos');
  const form = document.getElementById('form-nuevo-pedido');
  const formPedido = document.getElementById('form-pedido');
  const errorNuevo = document.getElementById('error-nuevo-pedido');

  // ----- Formulario nuevo pedido -----
  const hoy = new Date();
  hoy.setMinutes(hoy.getMinutes() - hoy.getTimezoneOffset());
  document.getElementById('fecha').min = hoy.toISOString().slice(0, 10);

  document.getElementById('boton-nuevo-pedido').addEventListener('click', () => {
    form.hidden = !form.hidden;
    if (!form.hidden) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.getElementById('cancelar-form').addEventListener('click', () => { form.hidden = true; });

  async function cargarServicios() {
    try {
      const datos = await TL.api('/servicios');
      servicios = datos.servicios || [];
      const select = document.getElementById('servicio');
      select.innerHTML = servicios.map((s) => `
        <option value="${TL.esc(s.id)}">${TL.esc(s.nombre)} — ${TL.dinero(s.precio)}</option>
      `).join('');
    } catch (e) {
      TL.toast('No pudimos cargar el catálogo para el nuevo pedido.', 'error');
    }
  }

  formPedido.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorNuevo.classList.add('banner-oculto');
    const cuerpo = {
      servicioId: Number(document.getElementById('servicio').value),
      equipo: document.getElementById('equipo').value,
      descripcionFalla: document.getElementById('falla').value,
      direccion: document.getElementById('direccion').value,
      fechaPreferida: document.getElementById('fecha').value,
    };
    if (!cuerpo.servicioId) return mostrarErrorNuevo('Elige un servicio del catálogo.');
    if (cuerpo.equipo.trim().length < 2) return mostrarErrorNuevo('Cuéntanos qué equipo necesita ayuda.');
    if (cuerpo.descripcionFalla.trim().length < 5) return mostrarErrorNuevo('Describe la falla con un poco más de detalle.');
    if (cuerpo.direccion.trim().length < 5) return mostrarErrorNuevo('Necesitamos tu dirección.');
    if (!cuerpo.fechaPreferida) return mostrarErrorNuevo('Elige la fecha en que te conviene.');

    const boton = formPedido.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      await TL.api('/pedidos', { metodo: 'POST', cuerpo });
      TL.toast('¡Pedido listo! Un administrador lo asignará a un técnico verificado.', 'ok');
      formPedido.reset();
      form.hidden = true;
      actualizar();
    } catch (e) {
      mostrarErrorNuevo(e.message);
    } finally {
      boton.disabled = false;
    }
  });

  function mostrarErrorNuevo(mensaje) {
    errorNuevo.textContent = mensaje;
    errorNuevo.classList.remove('banner-oculto');
  }

  // ----- Render de pedidos -----
  function cotizacionHTML(p) {
    if (p.estado === 'cotizacion_enviada' && p.cotizacion_total) {
      const repuestos = (p.cotizacion_repuestos || [])
        .map((r) => `<li>${TL.esc(r.nombre)} — ${TL.dinero(r.precio)}</li>`).join('');
      return `
        <div class="cotizacion-caja">
          <h4>Cotización pendiente de tu decisión</h4>
          <p>${TL.esc(p.cotizacion_detalle)}</p>
          ${p.cotizacion_mano_obra ? `<p class="texto-suave">Mano de obra: ${TL.dinero(p.cotizacion_mano_obra)}</p>` : ''}
          ${repuestos ? `<ul>${repuestos}</ul>` : ''}
          <div class="total">Total: ${TL.dinero(p.cotizacion_total)}</div>
        </div>`;
    }
    if (['en_trabajo', 'completado'].includes(p.estado) && p.cotizacion_total) {
      const repuestos = (p.cotizacion_repuestos || [])
        .map((r) => `<li>${TL.esc(r.nombre)} — ${TL.dinero(r.precio)}</li>`).join('');
      return `
        <div class="cotizacion-caja" style="border-color:var(--vino)">
          <h4>Cotización ${p.cotizacion_aprobada ? 'aprobada' : 'rechazada'}</h4>
          <p>${TL.esc(p.cotizacion_detalle)}</p>
          ${repuestos ? `<ul>${repuestos}</ul>` : ''}
          <div class="total">Total: ${TL.dinero(p.cotizacion_total)}</div>
        </div>`;
    }
    return '';
  }

  function pagoHTML(p) {
    if (!p.pago) return '';
    const estado = p.pago.estado === 'retenido' ? 'retenido hasta completar' : 'liberado al técnico';
    return `<span class="pago-chip ${TL.esc(p.pago.estado)}">Pago simulado ${TL.dinero(p.pago.monto_total)} · ${TL.esc(estado)}</span>`;
  }

  function accionesHTML(p) {
    const botones = [];
    if (['solicitado', 'asignado', 'agendado'].includes(p.estado)) {
      botones.push(`<button class="boton boton-peligroso" data-accion="cancelar" data-id="${TL.esc(p.id)}">Cancelar pedido</button>`);
    }
    if (p.estado === 'cotizacion_enviada') {
      botones.push(`<button class="boton" data-accion="aprobar_cotizacion" data-id="${TL.esc(p.id)}">Aprobar cotización</button>`);
      botones.push(`<button class="boton boton-peligroso" data-accion="rechazar_cotizacion" data-id="${TL.esc(p.id)}">Rechazar (solo se cobra la visita)</button>`);
    }
    if (p.estado === 'completado' && !p.calificacion) {
      botones.push(`<button class="boton" data-accion="calificar" data-id="${TL.esc(p.id)}" data-tecnico="${TL.esc(p.tecnico_nombre || 'tu técnico')}">Calificar de 1 a 5</button>`);
    }
    if (p.estado === 'completado' && p.calificacion) {
      botones.push(`<span class="pago-chip liberado">Tu calificación: ${'★'.repeat(p.calificacion.puntaje)}${'☆'.repeat(5 - p.calificacion.puntaje)}</span>`);
    }
    return botones.length ? `<div class="pedido-acciones">${botones.join('')}</div>` : '';
  }

  function pedidoHTML(p) {
    return `
      <article class="tarjeta pedido">
        <div class="pedido-cabecera">
          <h3>${TL.esc(p.servicio ? p.servicio.nombre : 'Servicio')} · ${TL.dinero(p.servicio ? p.servicio.precio : 0)}</h3>
          <span class="estado ${TL.esc(p.estado)}">${TL.esc(TL.ETIQUETAS[p.estado] || p.estado)}</span>
        </div>
        ${TL.progresoHTML(p.estado)}
        <div class="pedido-datos">
          <span><strong>Equipo:</strong> ${TL.esc(p.equipo)}</span>
          <span><strong>Falla:</strong> ${TL.esc(p.descripcion_falla)}</span>
          <span><strong>Dirección:</strong> ${TL.esc(p.direccion)}</span>
          <span><strong>Fecha preferida:</strong> ${TL.esc(TL.fechaCorta(p.fecha_preferida))}</span>
          ${p.tecnico_nombre ? `<span><strong>Tu técnico:</strong> ${TL.esc(p.tecnico_nombre)} (verificado ✓)</span>` : ''}
          <span class="texto-pequeno">Pedido ${TL.haceMinutos(p.creado_en)} · el pago se procesa cuando el trabajo empieza</span>
        </div>
        ${cotizacionHTML(p)}
        <div style="margin-top:10px">${pagoHTML(p)}</div>
        ${accionesHTML(p)}
      </article>`;
  }

  // ----- Acciones delegadas (la lista se re-renderiza cada 5 s) -----
  lista.addEventListener('click', async (ev) => {
    const boton = ev.target.closest('button[data-accion]');
    if (!boton) return;
    const accion = boton.dataset.accion;
    const id = boton.dataset.id;

    if (accion === 'calificar') {
      pedidoCalificando = id;
      puntajeSel = 0;
      document.getElementById('calificar-subtitulo').textContent = `Técnico: ${boton.dataset.tecnico}`;
      pintarEstrellas();
      document.getElementById('modal-calificar').classList.remove('banner-oculto');
      return;
    }

    boton.disabled = true;
    try {
      const mensajes = {
        cancelar: 'Pedido cancelado. La visita no se cobra si nadie salió.',
        aprobar_cotizacion: '¡Cotización aprobada! El técnico ya puede empezar.',
        rechazar_cotizacion: 'Cotización rechazada. Solo se cobra el servicio inicial.',
      };
      await TL.api(`/pedidos/${id}/acciones`, { metodo: 'POST', cuerpo: { accion } });
      TL.toast(mensajes[accion] || 'Listo.', 'ok');
      actualizar();
    } catch (e) {
      TL.toast(e.message, 'error');
      boton.disabled = false;
    }
  });

  // ----- Modal de calificación -----
  function pintarEstrellas() {
    const estrellas = document.getElementById('estrellas');
    estrellas.innerHTML = [1, 2, 3, 4, 5].map((n) => `
      <button data-puntaje="${n}" class="${n <= puntajeSel ? 'sel' : ''}" aria-label="${n} ${n === 1 ? 'estrella' : 'estrellas'}">★</button>
    `).join('');
  }
  document.getElementById('estrellas').addEventListener('click', (ev) => {
    const boton = ev.target.closest('button[data-puntaje]');
    if (!boton) return;
    puntajeSel = Number(boton.dataset.puntaje);
    pintarEstrellas();
  });
  document.getElementById('cerrar-calificar').addEventListener('click', () => {
    document.getElementById('modal-calificar').classList.add('banner-oculto');
  });
  document.getElementById('enviar-calificacion').addEventListener('click', async () => {
    if (!puntajeSel) return TL.toast('Elige de 1 a 5 estrellas primero.', 'error');
    const boton = document.getElementById('enviar-calificacion');
    boton.disabled = true;
    try {
      await TL.api(`/pedidos/${pedidoCalificando}/calificacion`, {
        metodo: 'POST',
        cuerpo: { puntaje: puntajeSel, comentario: document.getElementById('comentario').value },
      });
      TL.toast('¡Gracias! Tu calificación ayuda a otros clientes.', 'ok');
      document.getElementById('modal-calificar').classList.add('banner-oculto');
      document.getElementById('comentario').value = '';
      actualizar();
    } catch (e) {
      TL.toast(e.message, 'error');
    } finally {
      boton.disabled = false;
    }
  });

  // ----- Actualización casi en vivo (cada 5 segundos) -----
  let pedidosAnteriores = '';
  async function actualizar() {
    const datos = await TL.api('/pedidos');
    const pedidos = datos.pedidos || [];
    const html = pedidos.length
      ? pedidos.map(pedidoHTML).join('')
      : '<div class="tarjeta texto-suave">Aún no tienes pedidos. ¡Pide tu primer técnico con el botón de arriba!</div>';
    // Evita re-render innecesario (no parpadea si nada cambió).
    if (html !== pedidosAnteriores) {
      lista.innerHTML = html;
      pedidosAnteriores = html;
    }
  }

  TL.iniciarCiclo(5, actualizar);
  cargarServicios();
})();
