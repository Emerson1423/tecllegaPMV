/**
 * TecLlega · Panel del técnico.
 * - Confirmar cita, iniciar diagnóstico, enviar cotización, proceder o completar.
 * - El total de la cotización se calcula en el navegador y LA BASE lo vuelve
 *   a validar (nadie puede imponer un total incorrecto).
 */
'use strict';

(function iniciar() {
  const usuario = TL.protegido(['tecnico']);
  if (!usuario) return;

  TL.cabecera('Panel del técnico');
  const lista = document.getElementById('lista-pedidos');

  // ----- Acciones simples -----
  lista.addEventListener('click', async (ev) => {
    const boton = ev.target.closest('button[data-accion]');
    if (!boton) return;
    const accion = boton.dataset.accion;
    const id = boton.dataset.id;

    if (accion === 'mostrar-cotizacion') {
      const caja = document.getElementById(`cotizacion-form-${id}`);
      if (caja) {
        caja.hidden = !caja.hidden;
        caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (accion === 'agregar-repuesto') {
      const cuerpo = document.getElementById(`repuestos-${id}`);
      if (cuerpo) agregarFilaRepuesto(cuerpo);
      return;
    }

    boton.disabled = true;
    try {
      const mensajes = {
        confirmar_cita: 'Cita confirmada. El cliente ya ve "Agendado".',
        iniciar_diagnostico: 'Diagnóstico iniciado. Éxitos con el equipo.',
        proceder_servicio: 'Perfecto: sin reparación adicional, procedes con el servicio pactado.',
        completar: 'Trabajo completado. El pago retenido se libera.',
      };
      await TL.api(`/pedidos/${id}/acciones`, { metodo: 'POST', cuerpo: { accion } });
      TL.toast(mensajes[accion] || 'Listo.', 'ok');
      actualizar();
    } catch (e) {
      TL.toast(e.message, 'error');
      boton.disabled = false;
    }
  });

  // ----- Envío de cotización -----
  lista.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form[data-cotizacion]');
    if (!form) return;
    ev.preventDefault();
    const id = form.dataset.id;
    const repuestos = [...form.querySelectorAll('.fila-repuesto')].map((fila) => ({
      nombre: fila.querySelector('.rep-nombre').value,
      precio: Number(fila.querySelector('.rep-precio').value),
    })).filter((r) => r.nombre.trim() !== '');

    const cuerpo = {
      accion: 'enviar_cotizacion',
      detalle: form.querySelector('.cot-detalle').value,
      manoObra: Number(form.querySelector('.cot-mano').value || 0),
      repuestos,
    };
    if (cuerpo.detalle.trim().length < 5) return TL.toast('Describe el trabajo (mínimo 5 caracteres).', 'error');

    const boton = form.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      await TL.api(`/pedidos/${id}/acciones`, { metodo: 'POST', cuerpo });
      TL.toast('Cotización enviada. El cliente la aprueba o la rechaza.', 'ok');
      actualizar();
    } catch (e) {
      TL.toast(e.message, 'error');
      boton.disabled = false;
    }
  });

  lista.addEventListener('input', (ev) => {
    if (!ev.target.closest('.cot-mano') && !ev.target.closest('.rep-precio')) return;
    const form = ev.target.closest('form[data-cotizacion]');
    if (!form) return;
    recalcularTotal(form);
  });

  function agregarFilaRepuesto(cuerpo) {
    const fila = document.createElement('div');
    fila.className = 'fila-repuesto';
    fila.innerHTML = `
      <input class="rep-nombre" type="text" placeholder="Repuesto (ej. Memoria RAM 8GB)">
      <input class="rep-precio" type="number" min="0" step="0.01" placeholder="$ 0">
      <button class="quitar" type="button" aria-label="Quitar repuesto">×</button>`;
    fila.querySelector('.quitar').addEventListener('click', () => {
      fila.remove();
      const form = cuerpo.closest('form');
      if (form) recalcularTotal(form);
    });
    cuerpo.appendChild(fila);
  }

  function recalcularTotal(form) {
    const mano = Number(form.querySelector('.cot-mano').value || 0);
    const repuestos = [...form.querySelectorAll('.fila-repuesto')]
      .map((f) => Number(f.querySelector('.rep-precio').value || 0))
      .reduce((s, p) => s + p, 0);
    form.querySelector('.cot-total').textContent = `Total: ${(mano + repuestos).toFixed(2)}`;
  }

  // ----- Render -----
  function cotizacionFormHTML(p) {
    return `
      <div id="cotizacion-form-${TL.esc(p.id)}" class="cotizacion-caja" hidden>
        <h4>Nueva cotización de reparación</h4>
        <form data-cotizacion data-id="${TL.esc(p.id)}">
          <div class="campo">
            <label>¿Qué encontraste y qué vas a hacer?</label>
            <input class="cot-detalle" type="text" placeholder="Ej. falló la fuente de poder, instalo una nueva">
          </div>
          <div class="campo">
            <label>Mano de obra ($)</label>
            <input class="cot-mano" type="number" min="0" step="0.01" placeholder="0" value="0">
          </div>
          <div class="campo">
            <label>Repuestos</label>
            <div id="repuestos-${TL.esc(p.id)}"></div>
            <button class="boton boton-borde boton-pequeno" type="button" data-accion="agregar-repuesto" data-id="${TL.esc(p.id)}">+ Agregar repuesto</button>
          </div>
          <p class="cot-total" style="font-weight:700">Total: 0.00</p>
          <button class="boton" type="submit">Enviar cotización al cliente</button>
        </form>
      </div>`;
  }

  function accionesHTML(p) {
    const b = [];
    if (p.estado === 'asignado') b.push(`<button class="boton" data-accion="confirmar_cita" data-id="${TL.esc(p.id)}">Confirmar cita</button>`);
    if (p.estado === 'agendado') b.push(`<button class="boton" data-accion="iniciar_diagnostico" data-id="${TL.esc(p.id)}">Iniciar diagnóstico</button>`);
    if (p.estado === 'en_diagnostico') {
      b.push(`<button class="boton" data-accion="mostrar-cotizacion" data-id="${TL.esc(p.id)}">Cotizar reparación</button>`);
      b.push(`<button class="boton boton-borde" data-accion="proceder_servicio" data-id="${TL.esc(p.id)}">No requiere reparación: proceder</button>`);
    }
    if (p.estado === 'en_trabajo') b.push(`<button class="boton" data-accion="completar" data-id="${TL.esc(p.id)}">Marcar completado</button>`);
    return b.length ? `<div class="pedido-acciones">${b.join('')}</div>` : '';
  }

  function cotizacionActualHTML(p) {
    if (!p.cotizacion_total) return '';
    const repuestos = (p.cotizacion_repuestos || []).map((r) => `<li>${TL.esc(r.nombre)} — ${TL.dinero(r.precio)}</li>`).join('');
    const estados = { true: 'aprobada por el cliente', false: 'rechazada por el cliente', null: 'esperando decisión del cliente' };
    const estadoCot = String(p.cotizacion_aprobada);
    return `
      <div class="cotizacion-caja">
        <h4>Cotización ${TL.esc(estados[estadoCot] || '')}</h4>
        <p>${TL.esc(p.cotizacion_detalle)}</p>
        ${repuestos ? `<ul>${repuestos}</ul>` : ''}
        <div class="total">Total: ${TL.dinero(p.cotizacion_total)}</div>
      </div>`;
  }

  function pagoHTML(p) {
    if (!p.pago) return '';
    const estado = p.pago.estado === 'retenido' ? 'retenido hasta completar' : 'liberado';
    return `<span class="pago-chip ${TL.esc(p.pago.estado)}">Pago simulado ${TL.dinero(p.pago.monto_total)} · ${TL.esc(estado)} · tu ganancia ${TL.dinero(Number(p.pago.monto_total) - Number(p.pago.comision))}</span>`;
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
          <span><strong>Cliente:</strong> ${TL.esc(p.cliente_nombre)}</span>
          <span><strong>Equipo:</strong> ${TL.esc(p.equipo)}</span>
          <span><strong>Falla contada por el cliente:</strong> ${TL.esc(p.descripcion_falla)}</span>
          <span><strong>Ir a:</strong> ${TL.esc(p.direccion)}</span>
          <span><strong>Fecha acordada:</strong> ${TL.esc(TL.fechaCorta(p.fecha_preferida))}</span>
        </div>
        ${p.estado === 'en_diagnostico' ? cotizacionFormHTML(p) : cotizacionActualHTML(p)}
        <div style="margin-top:10px">${pagoHTML(p)}</div>
        ${accionesHTML(p)}
      </article>`;
  }

  let htmlAnterior = '';
  async function actualizar() {
    const datos = await TL.api('/pedidos');
    const pedidos = datos.pedidos || [];
    const html = pedidos.length
      ? pedidos.map(pedidoHTML).join('')
      : '<div class="tarjeta texto-suave">Sin pedidos asignados todavía. El administrador te asignará el siguiente.</div>';
    if (html !== htmlAnterior) {
      lista.innerHTML = html;
      htmlAnterior = html;
    }
  }

  TL.iniciarCiclo(5, actualizar);
})();
