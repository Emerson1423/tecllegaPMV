/**
 * TecLlega · Landing: catálogo de servicios leído de la base de datos.
 */
'use strict';

(async function iniciar() {
  const contenedor = document.getElementById('catalogo');

  async function cargarCatalogo() {
    contenedor.innerHTML = '<div class="tarjeta texto-suave">Cargando el catálogo…</div>';
    try {
      const datos = await TL.api('/servicios');
      const servicios = datos.servicios || [];
      if (!servicios.length) {
        contenedor.innerHTML = '<div class="tarjeta texto-suave">El catálogo está vacío por ahora. Vuelve pronto.</div>';
        return;
      }
      contenedor.innerHTML = servicios.map((s) => `
        <article class="tarjeta servicio-card">
          <h3>${TL.esc(s.nombre)}</h3>
          <p>${TL.esc(s.descripcion || '')}</p>
          <div class="servicio-precio">${TL.dinero(s.precio)}</div>
        </article>
      `).join('');
    } catch (e) {
      contenedor.innerHTML = `
        <div class="tarjeta">
          <h3>No pudimos cargar el catálogo</h3>
          <p class="texto-suave">${TL.esc(e.message)} Puedes pedir un técnico igual: el precio está en el catálogo impreso de la feria.</p>
          <button class="boton boton-borde" id="reintentar-catalogo">Intentar de nuevo</button>
        </div>`;
      const boton = document.getElementById('reintentar-catalogo');
      if (boton) boton.addEventListener('click', cargarCatalogo);
      TL.bannerConexion(true, e.message);
    }
  }

  await cargarCatalogo();

  // Si ya hay sesión, la cabecera ofrece ir directo al panel.
  const u = TL.usuario();
  if (u && TL.token()) {
    const acciones = document.querySelector('.cabecera-acciones');
    if (acciones) {
      acciones.innerHTML = `
        <span class="texto-suave texto-pequeno">Hola, ${TL.esc(u.nombre.split(' ')[0])}</span>
        <a class="boton boton-pequeno" href="${u.rol === 'admin' ? 'admin.html' : u.rol === 'tecnico' ? 'tecnico.html' : 'cliente.html'}">Mi panel</a>`;
    }
  }
})();
