/**
 * TecLlega · Utilidades compartidas del frontend.
 * Sin frameworks: JS puro. Todo contenido de usuarios se escapa (esc)
 * antes de insertarse en el HTML (protección XSS).
 */
'use strict';

const TL = {
  API: '/api',

  // Flujo principal de estados del pedido.
  ESTADOS: ['solicitado', 'asignado', 'agendado', 'en_diagnostico', 'cotizacion_enviada', 'en_trabajo', 'completado'],
  ETIQUETAS: {
    solicitado: 'Solicitado',
    asignado: 'Asignado',
    agendado: 'Agendado',
    en_diagnostico: 'En diagnóstico',
    cotizacion_enviada: 'Cotización enviada',
    en_trabajo: 'En trabajo',
    completado: 'Completado',
    cerrado_sin_reparacion: 'Cerrado sin reparación',
    cancelado: 'Cancelado',
  },

  // ----- Sesión -----
  token() {
    return localStorage.getItem('tecllega_token') || '';
  },
  usuario() {
    try { return JSON.parse(localStorage.getItem('tecllega_usuario') || 'null'); } catch { return null; }
  },
  guardarSesion(token, usuario) {
    localStorage.setItem('tecllega_token', token);
    localStorage.setItem('tecllega_usuario', JSON.stringify(usuario));
  },
  limpiarSesion() {
    localStorage.removeItem('tecllega_token');
    localStorage.removeItem('tecllega_usuario');
  },

  // ----- Llamadas a la API -----
  async api(ruta, opciones = {}) {
    const { metodo = 'GET', cuerpo = null } = opciones;
    const cabeceras = { 'Content-Type': 'application/json' };
    const t = TL.token();
    if (t) cabeceras.Authorization = `Bearer ${t}`;
    let resp;
    try {
      resp = await fetch(`${TL.API}${ruta}`, {
        method: metodo,
        headers: cabeceras,
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      });
    } catch {
      const e = new Error('No pudimos conectar con el servidor. Verifica tu internet.');
      e.estado = 0;
      throw e;
    }
    let datos = null;
    try { datos = await resp.json(); } catch { /* sin cuerpo */ }
    if (!resp.ok) {
      const e = new Error((datos && datos.error) || 'Algo salió mal. Intenta de nuevo en unos segundos.');
      e.estado = resp.status;
      throw e;
    }
    return datos;
  },

  // ----- Formato y escape -----
  esc(texto) {
    return String(texto == null ? '' : texto)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },
  dinero(monto) {
    const n = Number(monto);
    return Number.isFinite(n) ? `$${n.toFixed(2)}` : '$0.00';
  },
  fecha(fechaISO) {
    if (!fechaISO) return '';
    const d = new Date(fechaISO);
    if (Number.isNaN(d.getTime())) return String(fechaISO);
    return d.toLocaleDateString('es-SV', { day: 'numeric', month: 'short', year: 'numeric' });
  },
  horaCorta(fechaISO) {
    const d = new Date(fechaISO);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  },
  fechaCorta(fechaAAAA) {
    if (!fechaAAAA) return '';
    const d = new Date(`${String(fechaAAAA).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(d.getTime())) return String(fechaAAAA);
    return d.toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long' });
  },
  haceMinutos(fechaISO) {
    const d = new Date(fechaISO);
    if (Number.isNaN(d.getTime())) return '';
    const min = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    if (min < 60) return `hace ${min} min`;
    const horas = Math.round(min / 60);
    if (horas < 24) return `hace ${horas} h`;
    return `hace ${Math.round(horas / 24)} día(s)`;
  },

  // ----- Mensajes -----
  toast(mensaje, tipo = 'info') {
    let el = document.getElementById('tl-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tl-toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = mensaje;
    if (tipo === 'error') el.style.borderColor = '#E71017';
    else if (tipo === 'ok') el.style.borderColor = '#3fae5a';
    else el.style.borderColor = 'rgba(183,183,183,.4)';
    el.classList.add('visible');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('visible'), 3400);
  },

  bannerConexion(mostrar, mensaje) {
    let el = document.getElementById('tl-banner-conexion');
    if (!el) return;
    if (mostrar) {
      el.innerHTML = `<strong>Sin conexión con la base de datos.</strong><span> ${TL.esc(
        mensaje || 'Respira: seguimos intentando automáticamente. Si el problema continúa, avísale al encargado de la demo.'
      )}</span>`;
      el.classList.remove('banner-oculto');
    } else {
      el.classList.add('banner-oculto');
    }
  },

  // ----- Línea de progreso (elemento distintivo de TecLlega) -----
  progresoHTML(estado, grande = false) {
    const finales = ['cancelado', 'cerrado_sin_reparacion'];
    if (finales.includes(estado)) {
      const clase = estado === 'cancelado' ? 'cancelado' : 'cerrado_sin_reparacion';
      return `<div class="estado ${clase}" style="margin-top:12px">Finalizado: ${TL.esc(TL.ETIQUETAS[estado])}</div>`;
    }
    const indice = TL.ESTADOS.indexOf(estado);
    const pasos = TL.ESTADOS.map((e, i) => {
      const clase = i < indice ? 'hecho' : i === indice ? 'ahora' : '';
      return `<div class="progreso-paso ${clase}"><span class="punto"></span><span class="progreso-etiqueta">${TL.esc(TL.ETIQUETAS[e])}</span></div>`;
    }).join('');
    return `<div class="progreso${grande ? ' progreso-grande' : ''}" aria-label="Progreso del pedido">${pasos}</div>`;
  },

  // ----- Navegación y protección de páginas -----
  irSegunRol(rol) {
    const destino = { cliente: 'cliente.html', tecnico: 'tecnico.html', admin: 'admin.html' }[rol] || 'cliente.html';
    location.href = destino;
  },
  protegido(rolesPermitidos) {
    const u = TL.usuario();
    if (!TL.token() || !u) {
      location.href = 'ingresar.html';
      return null;
    }
    if (rolesPermitidos && rolesPermitidos.length && !rolesPermitidos.includes(u.rol)) {
      TL.toast('Esa sección no es para tu rol. Te llevamos a tu panel.', 'error');
      setTimeout(() => TL.irSegunRol(u.rol), 900);
      return null;
    }
    return u;
  },

  // ----- Encabezado común -----
  cabecera(textoDerecha = '') {
    const el = document.getElementById('tl-cabecera');
    if (!el) return;
    const u = TL.usuario();
    el.innerHTML = `
      <div class="cabecera-interna">
        <a class="marca" href="index.html" aria-label="TecLlega inicio">
          ${TL.logoSVG()}
          <span class="marca-nombre">Tec<span class="ll">Ll</span>ega</span>
        </a>
        <div class="cabecera-acciones">
          ${textoDerecha ? `<span class="texto-pequeno">${TL.esc(textoDerecha)}</span>` : ''}
          ${u ? `<span class="nombre-sesion">${TL.esc(u.nombre)} · ${TL.esc(u.rol)}</span>` : ''}
          ${u ? '<button class="boton boton-fantasma boton-pequeno" id="tl-salir">Salir</button>' : '<a class="boton boton-pequeno" href="ingresar.html">Ingresar</a>'}
        </div>
      </div>`;
    const salir = document.getElementById('tl-salir');
    if (salir) salir.addEventListener('click', () => { TL.limpiarSesion(); location.href = 'index.html'; });
  },

  logoSVG() {
    return `<svg viewBox="0 0 128 108" aria-hidden="true">
      <path d="M64 14 L118 54 L10 54 Z" fill="#E71017"/>
      <path d="M16 54 h96 v52 h-96 Z" fill="#E71017"/>
      <path d="M52 70 h24 v36 h-24 Z" fill="#180002"/>
      <rect x="26" y="62" width="26" height="15" rx="5" fill="#180002"/>
      <rect x="76" y="62" width="26" height="15" rx="5" fill="#180002"/>
      <rect x="50" y="66" width="28" height="5" rx="2" fill="#180002"/>
      <path d="M20 46 C20 22 40 10 64 10 C88 10 108 22 108 46" stroke="#B7B7B7" stroke-width="7" fill="none" stroke-linecap="round"/>
      <rect x="12" y="44" width="14" height="24" rx="7" fill="#B7B7B7"/>
      <rect x="102" y="44" width="14" height="24" rx="7" fill="#B7B7B7"/>
      <path d="M109 70 C109 84 98 90 88 90" stroke="#B7B7B7" stroke-width="4" fill="none" stroke-linecap="round"/>
      <circle cx="86" cy="90" r="5" fill="#B7B7B7"/>
    </svg>`;
  },

  // ----- Actualización casi en vivo (consulta cada 5 segundos) -----
  iniciarCiclo(segundos, fn) {
    let actualizadoEl = document.getElementById('tl-actualizado');
    let temporizador = null;

    async function tick() {
      try {
        await fn();
        TL.bannerConexion(false);
        if (actualizadoEl) {
          actualizadoEl.textContent = `Actualizado: ${TL.horaCorta(new Date().toISOString())}`;
        }
      } catch (e) {
        if (e.estado === 0 || e.estado === 503 || e.estado >= 500) {
          TL.bannerConexion(true, e.message);
        } else if (e.estado === 401) {
          TL.limpiarSesion();
          location.href = 'ingresar.html';
        }
      }
    }

    function arrancar() {
      if (!temporizador) {
        tick();
        temporizador = setInterval(tick, Math.max(2, segundos) * 1000);
      }
    }
    function pausar() {
      clearInterval(temporizador);
      temporizador = null;
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pausar(); else arrancar();
    });
    arrancar();
    return { tick };
  },

  async cargarModoDemo() {
    try {
      const r = await fetch('/api/demo/cuentas');
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; }
  },
};

window.TL = TL;
