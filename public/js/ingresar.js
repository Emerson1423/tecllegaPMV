/**
 * TecLlega · Ingreso y registro + selector rápido del modo feria.
 */
'use strict';

(function iniciar() {
  const errorBox = document.getElementById('error-formulario');

  function mostrarError(mensaje) {
    errorBox.textContent = mensaje;
    errorBox.classList.remove('banner-oculto');
  }
  function limpiarError() {
    errorBox.textContent = '';
    errorBox.classList.add('banner-oculto');
  }

  // ----- Pestañas -----
  const pEntrar = document.getElementById('pestana-entrar');
  const pCrear = document.getElementById('pestana-crear');
  const fEntrar = document.getElementById('form-entrar');
  const fCrear = document.getElementById('form-crear');

  function activar(tab) {
    const entrar = tab === 'entrar';
    pEntrar.classList.toggle('activa', entrar);
    pCrear.classList.toggle('activa', !entrar);
    pEntrar.setAttribute('aria-selected', String(entrar));
    pCrear.setAttribute('aria-selected', String(!entrar));
    fEntrar.hidden = !entrar;
    fCrear.hidden = entrar;
    limpiarError();
  }
  pEntrar.addEventListener('click', () => activar('entrar'));
  pCrear.addEventListener('click', () => activar('crear'));

  // ----- Validación en el navegador (el servidor vuelve a validar) -----
  function validarEntrar(correo, clave) {
    if (!correo.includes('@') || correo.length < 5) return 'Escribe un correo válido.';
    if (!clave) return 'Escribe tu contraseña.';
    return null;
  }
  function validarCrear(nombre, correo, clave, telefono) {
    if (nombre.trim().length < 2) return 'Tu nombre debe tener al menos 2 caracteres.';
    if (!correo.includes('@') || correo.length < 5) return 'Escribe un correo válido.';
    if (clave.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
    if (telefono && !/^[+\d][\d\s-]{7,19}$/.test(telefono)) return 'El teléfono solo debe tener números (ej. 7123-4567).';
    return null;
  }

  function guardarYRedirigir(datos) {
    TL.guardarSesion(datos.token, datos.usuario);
    TL.toast(`¡Hola, ${datos.usuario.nombre.split(' ')[0]}!`, 'ok');
    setTimeout(() => TL.irSegunRol(datos.usuario.rol), 400);
  }

  // ----- Iniciar sesión -----
  fEntrar.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    limpiarError();
    const correo = document.getElementById('entrar-correo').value.trim();
    const clave = document.getElementById('entrar-clave').value;
    const problema = validarEntrar(correo, clave);
    if (problema) return mostrarError(problema);

    const boton = fEntrar.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      const datos = await TL.api('/auth/login', { metodo: 'POST', cuerpo: { correo, contrasena: clave } });
      guardarYRedirigir(datos);
    } catch (e) {
      mostrarError(e.message);
      TL.toast(e.message, 'error');
    } finally {
      boton.disabled = false;
    }
  });

  // ----- Registro -----
  fCrear.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    limpiarError();
    const nombre = document.getElementById('crear-nombre').value;
    const correo = document.getElementById('crear-correo').value.trim();
    const telefono = document.getElementById('crear-telefono').value.trim();
    const clave = document.getElementById('crear-clave').value;
    const problema = validarCrear(nombre, correo, clave, telefono);
    if (problema) return mostrarError(problema);

    const boton = fCrear.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      const datos = await TL.api('/auth/registro', {
        metodo: 'POST',
        cuerpo: { nombre, correo, contrasena: clave, telefono: telefono || null },
      });
      if (datos.requiereConfirmacion) {
        TL.toast(datos.mensaje, 'ok');
        mostrarError(datos.mensaje);
        activar('entrar');
        return;
      }
      guardarYRedirigir(datos);
    } catch (e) {
      mostrarError(e.message);
      TL.toast(e.message, 'error');
    } finally {
      boton.disabled = false;
    }
  });

  // ----- Selector rápido del modo feria -----
  (async () => {
    const demo = await TL.cargarModoDemo();
    if (!demo || !demo.activo) return;
    const zona = document.getElementById('zona-demo');
    const lista = document.getElementById('cuentas-demo');
    const etiquetas = { cliente: 'Cliente', tecnico1: 'Técnico 1', tecnico2: 'Técnico 2', admin: 'Admin' };
    lista.innerHTML = demo.cuentas.map((c) => `
      <button class="boton boton-borde" data-demo-correo="${TL.esc(c.correo)}" data-demo-clave="${TL.esc(c.contrasena)}">
        ${TL.esc(etiquetas[c.idLogico] || c.rol)}<br><span class="texto-pequeno texto-suave">${TL.esc(c.nombre.split(' ')[0])}</span>
      </button>
    `).join('');
    zona.hidden = false;

    lista.addEventListener('click', async (ev) => {
      const boton = ev.target.closest('button[data-demo-correo]');
      if (!boton) return;
      boton.disabled = true;
      try {
        const datos = await TL.api('/auth/login', {
          metodo: 'POST',
          cuerpo: { correo: boton.dataset.demoCorreo, contrasena: boton.dataset.demoClave },
        });
        guardarYRedirigir(datos);
      } catch (e) {
        TL.toast(e.message, 'error');
        mostrarError(e.message);
        boton.disabled = false;
      }
    });
  })();

  // Cabecera.
  TL.cabecera('Tu técnico llega. Tu problema se va.');
})();
