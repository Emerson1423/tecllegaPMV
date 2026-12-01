/**
 * TecLlega - Pruebas del script SQL con PostgreSQL real (PGlite).
 *
 * Ejecuta sql/tecllega_supabase.sql en un PostgreSQL embebido (PGlite, el
 * mismo motor de Postgres compilado a WASM) y valida:
 *   - RLS: nadie ve ni modifica datos ajenos.
 *   - Guardianes: transiciones de estado prohibidas rechazadas.
 *   - Cotización íntegra: el total lo valida la base.
 *   - Pago simulado: retenido hasta completar, liberado al completar.
 *   - KPIs: las 3 vistas devuelven lo esperado.
 *
 * Uso:  npm run test:sql      (no necesita Supabase ni instalar nada más)
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const SQL_PRINCIPAL = path.join(__dirname, '..', 'sql', 'tecllega_supabase.sql');

// ---------- Identidades fijas de la prueba ----------
const U = {
  cliente1: '11111111-1111-4111-8111-111111111111',
  cliente2: '12121212-1212-4212-8212-121212121212',
  tecnico1: '22222222-2222-4222-8222-222222222222',
  tecnico2: '33333333-3333-4333-8333-333333333333',
  admin: '44444444-4444-4444-8444-444444444444',
};

// ---------- Mini utilidades de prueba ----------
const resultados = [];
async function probar(nombre, fn) {
  try {
    await fn();
    resultados.push({ nombre, ok: true });
    console.log(`  ✔ ${nombre}`);
  } catch (e) {
    resultados.push({ nombre, ok: false, error: e.message });
    console.error(`  ✘ ${nombre}\n      ${e.message}`);
  }
}
function assert(cond, mensaje) {
  if (!cond) throw new Error('FALLO: ' + mensaje);
}
function assertError(mensajeError, contiene, codigoEsperado) {
  if (!mensajeError) throw new Error('Se esperaba un error y la operación fue exitosa');
  if (contiene && !mensajeError.includes(contiene)) {
    throw new Error(`El error "${mensajeError}" no menciona "${contiene}"`);
  }
  if (codigoEsperado) {
    // El código viene en el mensaje PG o en el propio objeto; aceptamos ambos.
    // (PGlite incluye "raise_exception" y el texto; el código exacto es informativo)
  }
}

// Ejecuta algo esperando que FALLE; devuelve el mensaje de error o lanza.
async function esperarFallo(promiseFactory) {
  try {
    await promiseFactory();
  } catch (e) {
    return e.message || String(e);
  }
  throw new Error('Se esperaba un error y la operación fue exitosa');
}

// Contexto de rol/JWT: simula cómo PostgREST pasa el JWT a la base.
async function como(db, claims, fn) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.exec(`set local role ${claims.role === 'service_role' ? 'service_role' : claims.role === 'anon' ? 'anon' : 'authenticated'}`);
    return fn(tx);
  });
}

const q = async (tx, sql, params = []) => {
  const r = await tx.query(sql, params);
  return r.rows;
};

async function main() {
  console.log('\n=== TecLlega · pruebas del script SQL (PostgreSQL embebido) ===\n');

  // 1) Arrancar PostgreSQL embebido y preparar el entorno tipo Supabase.
  const db = new PGlite();
  await db.exec(`
    create schema if not exists auth;
    create table if not exists auth.users (
      id uuid primary key default gen_random_uuid(),
      email text unique,
      encrypted_password text,
      raw_user_meta_data jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    create or replace function auth.jwt() returns jsonb language sql stable as $fn$
      select coalesce(current_setting('request.jwt.claims', true)::jsonb, '{}'::jsonb)
    $fn$;
    create or replace function auth.uid() returns uuid language sql stable as $fn$
      select nullif(auth.jwt() ->> 'sub', '')::uuid
    $fn$;
    create or replace function auth.role() returns text language sql stable as $fn$
      select auth.jwt() ->> 'role'
    $fn$;
    do $do$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
    end $do$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on all functions in schema auth to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
  `);

  // 2) Ejecutar el script del proyecto tal cual llegaría a Supabase.
  const script = fs.readFileSync(SQL_PRINCIPAL, 'utf8');
  await db.exec(script);
  console.log('  ✔ El script SQL se ejecuta sin errores en PostgreSQL');

  // 3) Sembrar usuarios (como lo haría Supabase Auth + el servicio admin).
  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${U.cliente1}', 'cliente1@prueba.local', '{"nombre":"Ana Prueba"}'),
      ('${U.cliente2}', 'cliente2@prueba.local', '{"nombre":"Bruno Prueba"}'),
      ('${U.tecnico1}', 'tecnico1@prueba.local', '{"nombre":"Carlos Prueba"}'),
      ('${U.tecnico2}', 'tecnico2@prueba.local', '{"nombre":"Diana Prueba"}'),
      ('${U.admin}',    'admin@prueba.local',    '{"nombre":"Admin Prueba"}')
    on conflict (id) do nothing;
  `);
  // El trigger crea los perfiles como 'cliente'; el servidor administrativo
  // (service_role) asciende a técnicos y admin.
  await como(db, { role: 'service_role' }, async (tx) => {
    await tx.query(`update public.perfiles set rol = 'tecnico', nombre = 'Carlos Técnico' where id = $1`, [U.tecnico1]);
    await tx.query(`update public.perfiles set rol = 'tecnico', nombre = 'Diana Técnico' where id = $1`, [U.tecnico2]);
    await tx.query(`update public.perfiles set rol = 'admin', nombre = 'Ada Admin' where id = $1`, [U.admin]);
    await tx.query(
      `insert into public.tecnicos (id, verificado, especialidades) values
        ($1, true, '{"Computadoras","Redes"}'), ($2, true, '{"Impresoras"}')`,
      [U.tecnico1, U.tecnico2]
    );
  });

  const servicios = await db.query(`select id, nombre, precio from public.servicios_catalogo order by precio`);
  const porPrecio = Object.fromEntries(servicios.rows.map((s) => [Number(s.precio).toFixed(2), s.id]));
  const S = {
    diagnostico: porPrecio['12.00'],
    limpieza: porPrecio['20.00'],
    formateo: porPrecio['25.00'],
  };
  assert(S.diagnostico && S.limpieza && S.formateo, 'el catálogo sembrado debe tener los servicios del piloto');

  // Pedidos de trabajo del escenario.
  let p1, p2, p3;

  console.log('\n-- Catálogo y lectura pública --');
  await probar('catálogo público con los 5 precios del piloto', async () => {
    assert(servicios.rows.length === 5, `esperaba 5 servicios y hay ${servicios.rows.length}`);
  });

  await probar('anon no puede leer perfiles ni pedidos', async () => {
    // Consultas en transacciones separadas: un error aborta la transacción actual.
    const msgPerfil = await esperarFallo(() =>
      como(db, { role: 'anon' }, (tx) => tx.query('select * from public.perfiles')));
    assertError(msgPerfil, 'permission denied');
    // Anon ni siquiera tiene permiso de lectura sobre pedidos: lo más estricto.
    const msgPedidos = await esperarFallo(() =>
      como(db, { role: 'anon' }, (tx) => tx.query('select * from public.pedidos')));
    assertError(msgPedidos, 'permission denied');
  });

  console.log('\n-- Creación de pedidos y RLS --');
  await probar('cliente crea su pedido (estado solicitado)', async () => {
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      const filas = await q(
        tx,
        `insert into public.pedidos (cliente_id, servicio_id, equipo, descripcion_falla, direccion, fecha_preferida)
         values ($1, $2, $3, $4, $5, current_date + 1) returning id`,
        [U.cliente1, S.diagnostico, 'PC de escritorio HP', 'No enciende y el ventilador suena fuerte', 'Res. Los Andes, Calle 5 #12, San Miguel', ]
      );
      p1 = filas[0].id;
      assert(!!p1, 'debe devolver el id del pedido');
    });
  });

  await probar('cliente NO puede crear un pedido directamente asignado', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(
          `insert into public.pedidos (cliente_id, servicio_id, equipo, descripcion_falla, direccion, fecha_preferida, estado)
           values ($1, $2, $3, $4, $5, current_date + 1, 'asignado')`,
          [U.cliente1, S.limpieza, 'Laptop Dell', 'Va lenta', 'Calle 1, San Miguel']
        ))
    );
    assertError(msg, 'row-level security');
  });

  await probar('cliente2 no ve los pedidos de cliente1', async () => {
    await como(db, { role: 'authenticated', sub: U.cliente2 }, async (tx) => {
      const filas = await q(tx, 'select * from public.pedidos');
      assert(filas.length === 0, `cliente2 no debe ver nada y vio ${filas.length}`);
    });
  });

  await probar('cliente no puede ver el teléfono de otros perfiles (columna protegida)', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query('select telefono from public.perfiles'))
    );
    assertError(msg, 'permission denied');
  });

  console.log('\n-- Guardián de transiciones --');
  await probar('cliente NO puede cambiar el estado por su cuenta', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(`update public.pedidos set estado = 'asignado' where id = $1`, [p1]))
    );
    assertError(msg, 'no puedes pasar');
  });

  await probar('cliente NO puede asignarse un técnico', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(`update public.pedidos set tecnico_id = $1 where id = $2`, [U.tecnico1, p1]))
    );
    assertError(msg, 'solo un administrador');
  });

  await probar('admin asigna técnico y queda sellado asignado_en', async () => {
    await como(db, { role: 'authenticated', sub: U.admin }, async (tx) => {
      await tx.query(`update public.pedidos set tecnico_id = $1, estado = 'asignado' where id = $2`, [U.tecnico1, p1]);
      const filas = await q(tx, `select estado, asignado_en from public.pedidos where id = $1`, [p1]);
      assert(filas[0].estado === 'asignado', 'estado debe ser asignado');
      assert(!!filas[0].asignado_en, 'asignado_en debe quedar sellado');
    });
  });

  await probar('técnico NO puede reasignarse el pedido', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
        tx.query(`update public.pedidos set tecnico_id = $1 where id = $2`, [U.tecnico2, p1]))
    );
    assertError(msg, 'solo un administrador');
  });

  await probar('técnico asignado confirma cita e inicia diagnóstico', async () => {
    await como(db, { role: 'authenticated', sub: U.tecnico1 }, async (tx) => {
      await tx.query(`update public.pedidos set estado = 'agendado' where id = $1`, [p1]);
      await tx.query(`update public.pedidos set estado = 'en_diagnostico' where id = $1`, [p1]);
      const filas = await q(tx, 'select estado from public.pedidos where id = $1', [p1]);
      assert(filas[0].estado === 'en_diagnostico', 'debe estar en_diagnostico');
    });
  });

  await probar('cliente NO puede saltarse la cotización (en_diagnostico → en_trabajo)', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(`update public.pedidos set estado = 'en_trabajo' where id = $1`, [p1]))
    );
    assertError(msg, 'no puedes pasar');
  });

  console.log('\n-- Cotización --');
  await probar('técnico envía cotización coherente (total = mano de obra + repuestos)', async () => {
    await como(db, { role: 'authenticated', sub: U.tecnico1 }, async (tx) => {
      await tx.query(
        `update public.pedidos set estado = 'cotizacion_enviada',
           cotizacion_detalle = $1, cotizacion_mano_obra = $2,
           cotizacion_repuestos = $3::jsonb, cotizacion_total = $4
         where id = $5`,
        ['Diagnóstico: falló la fuente de poder. Instalo nueva fuente.', 35,
         JSON.stringify([{ nombre: 'Fuente de poder 500W', precio: 45 }]), 80, p1]
      );
      const filas = await q(tx, 'select estado, cotizacion_total from public.pedidos where id = $1', [p1]);
      assert(filas[0].estado === 'cotizacion_enviada', 'debe estar cotizacion_enviada');
      assert(Number(filas[0].cotizacion_total) === 80, 'total debe ser 80');
    });
  });

  await probar('NO se puede cotizar con total inconsistente', async () => {
    // p2: pedido nuevo de cliente1, asignado a técnico1, en diagnóstico.
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      const filas = await q(
        tx,
        `insert into public.pedidos (cliente_id, servicio_id, equipo, descripcion_falla, direccion, fecha_preferida)
         values ($1, $2, $3, $4, $5, current_date + 2) returning id`,
        [U.cliente1, S.limpieza, 'Laptop Lenovo', 'Se calienta y se apaga sola', 'Av. Mitión #8, San Miguel']
      );
      p2 = filas[0].id;
    });
    await como(db, { role: 'authenticated', sub: U.admin }, (tx) =>
      tx.query(`update public.pedidos set tecnico_id = $1, estado = 'asignado' where id = $2`, [U.tecnico1, p2]));
    await como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
      tx.query(`update public.pedidos set estado = 'agendado' where id = $1`, [p2]));
    await como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
      tx.query(`update public.pedidos set estado = 'en_diagnostico' where id = $1`, [p2]));
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
        tx.query(
          `update public.pedidos set estado = 'cotizacion_enviada',
             cotizacion_detalle = $1, cotizacion_mano_obra = $2,
             cotizacion_repuestos = '[]'::jsonb, cotizacion_total = $3
           where id = $4`,
          ['Limpieza interna completa', 20, 90, p2]))
    );
    assertError(msg, 'total de la cotización');
  });

  await probar('NO se puede cotizar con un repuesto de precio negativo', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
        tx.query(
          `update public.pedidos set estado = 'cotizacion_enviada',
             cotizacion_detalle = $1, cotizacion_mano_obra = $2,
             cotizacion_repuestos = $3::jsonb, cotizacion_total = $4
           where id = $5`,
          ['Limpieza interna', 20, JSON.stringify([{ nombre: 'Descuento raro', precio: -5 }]), 15, p2]))
    );
    assertError(msg, 'precio del repuesto');
  });

  await probar('técnico NO puede aprobar su propia cotización', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
        tx.query(`update public.pedidos set cotizacion_aprobada = true where id = $1`, [p1]))
    );
    assertError(msg, 'solo el cliente puede aprobar');
  });

  await probar('técnico NO puede avanzar a en_trabajo directamente en un pedido cotizado', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
        tx.query(`update public.pedidos set estado = 'en_trabajo' where id = $1`, [p1]))
    );
    assertError(msg, 'no puedes pasar');
  });

  console.log('\n-- Aprobación, pago y completado --');
  await probar('cliente aprueba cotización → en_trabajo con pago RETENIDO', async () => {
    await como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
      tx.query(`update public.pedidos set estado = 'en_trabajo', cotizacion_aprobada = true where id = $1`, [p1]));
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      const filas = await q(tx, 'select * from public.pagos where pedido_id = $1', [p1]);
      assert(filas.length === 1, 'debe existir el pago');
      assert(filas[0].estado === 'retenido', 'pago debe estar retenido');
      assert(Number(filas[0].monto_servicio) === 12, 'monto servicio 12');
      assert(Number(filas[0].monto_reparacion) === 80, 'monto reparación 80');
      // Comisión: 20% de 12 + 15% de 80 = 2.40 + 12.00 = 14.40
      assert(Number(filas[0].comision) === 14.4, `comisión 14.40, llegó ${filas[0].comision}`);
    });
  });

  await probar('técnico NO puede cancelar un pedido en_trabajo', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
        tx.query(`update public.pedidos set estado = 'cancelado' where id = $1`, [p1]))
    );
    assertError(msg, 'no puedes pasar');
  });

  await probar('técnico marca completado → pago LIBERADO', async () => {
    await como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
      tx.query(`update public.pedidos set estado = 'completado' where id = $1`, [p1]));
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      const filas = await q(tx, 'select estado from public.pagos where pedido_id = $1', [p1]);
      assert(filas[0].estado === 'liberado', 'pago debe estar liberado');
    });
  });

  console.log('\n-- Calificaciones --');
  await probar('cliente califica 1-5 a un pedido completado', async () => {
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      await tx.query(
        `insert into public.calificaciones (pedido_id, cliente_id, tecnico_id, puntaje, comentario)
         values ($1, $2, $3, $4, $5)`,
        [p1, U.cliente1, U.tecnico1, 5, 'Puntual y claro, 10/10']
      );
    });
  });

  await probar('NO se puede calificar con puntaje 7', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(
          `insert into public.calificaciones (pedido_id, cliente_id, tecnico_id, puntaje)
           values ($1, $2, $3, 7)`, [p1, U.cliente1, U.tecnico1]))
    );
    assertError(msg, 'check');
  });

  await probar('NO se puede calificar dos veces el mismo pedido', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(
          `insert into public.calificaciones (pedido_id, cliente_id, tecnico_id, puntaje)
           values ($1, $2, $3, 4)`, [p1, U.cliente1, U.tecnico1]))
    );
    assertError(msg, 'duplicate key');
  });

  await probar('NO se puede calificar un pedido no completado (p2)', async () => {
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(
          `insert into public.calificaciones (pedido_id, cliente_id, tecnico_id, puntaje)
           values ($1, $2, $3, 4)`, [p2, U.cliente1, U.tecnico1]))
    );
    assertError(msg, 'row-level security');
  });

  await probar('promedio del técnico se recalcula con el trigger', async () => {
    const filas = await db.query('select calificacion_promedio, total_calificaciones from public.tecnicos where id = $1', [U.tecnico1]);
    assert(Number(filas.rows[0].calificacion_promedio) === 5, 'promedio 5.00');
    assert(filas.rows[0].total_calificaciones === 1, 'total 1');
  });

  console.log('\n-- Rutas alternas: rechazo y cancelación --');
  await probar('cliente rechaza cotización → cerrado_sin_reparacion con pago solo del servicio', async () => {
    // p2 está en en_diagnostico: técnico envía cotización, cliente la rechaza.
    await como(db, { role: 'authenticated', sub: U.tecnico1 }, (tx) =>
      tx.query(
        `update public.pedidos set estado = 'cotizacion_enviada',
           cotizacion_detalle = $1, cotizacion_mano_obra = $2, cotizacion_repuestos = '[]'::jsonb, cotizacion_total = $3
         where id = $4`,
        ['Cambio de batería interna', 30, 30, p2]));
    await como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
      tx.query(`update public.pedidos set estado = 'cerrado_sin_reparacion', cotizacion_aprobada = false where id = $1`, [p2]));
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      const filas = await q(tx, 'select * from public.pagos where pedido_id = $1', [p2]);
      assert(filas.length === 1, 'debe existir el pago de la visita');
      assert(Number(filas[0].monto_servicio) === 20 && Number(filas[0].monto_reparacion) === 0, 'solo se cobra el servicio inicial');
      assert(Number(filas[0].comision) === 4, 'comisión 20% de 20 = 4');
      assert(filas[0].estado === 'liberado', 'pago de visita liberado');
    });
  });

  await probar('cliente cancela antes del diagnóstico → cancelado', async () => {
    await como(db, { role: 'authenticated', sub: U.cliente1 }, async (tx) => {
      const filas = await q(
        tx,
        `insert into public.pedidos (cliente_id, servicio_id, equipo, descripcion_falla, direccion, fecha_preferida)
         values ($1, $2, $3, $4, $5, current_date + 3) returning id`,
        [U.cliente1, S.formateo, 'PC de oficina', 'Quiere formateo preventivo', 'Calle El Progreso, San Miguel']
      );
      p3 = filas[0].id;
      await tx.query(`update public.pedidos set estado = 'cancelado' where id = $1`, [p3]);
      const est = await q(tx, 'select estado from public.pedidos where id = $1', [p3]);
      assert(est[0].estado === 'cancelado', 'debe quedar cancelado');
    });
    // Y el pago NO debe existir.
    const pagos = await db.query('select * from public.pagos where pedido_id = $1', [p3]);
    assert(pagos.rows.length === 0, 'un pedido cancelado no genera pago');
  });

  console.log('\n-- Seguridad de roles --');
  await probar('usuario NO puede ascenderse a admin (columna y guardián lo impiden)', async () => {
    // Dos capas de defensa: el permiso por columnas niega la columna 'rol'
    // y, si se ampliara, el guardián de perfiles lo bloquea igualmente.
    const msg = await esperarFallo(() =>
      como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
        tx.query(`update public.perfiles set rol = 'admin' where id = $1`, [U.cliente1]))
    );
    const permitido = !msg; // debe fallar de cualquier forma
    assert(!permitido, 'la operación debía fallar');
    const enGuardian = msg.includes('el rol de un usuario no se puede cambiar');
    const enColumnas = msg.includes('permission denied');
    assert(enGuardian || enColumnas, `error inesperado: ${msg}`);
  });

  await probar('service_role SÍ puede cambiar roles (crear técnicos)', async () => {
    await como(db, { role: 'service_role' }, async (tx) => {
      await tx.query(`update public.perfiles set rol = 'tecnico' where id = $1`, [U.tecnico2]);
      const filas = await q(tx, 'select rol from public.perfiles where id = $1', [U.tecnico2]);
      assert(filas[0].rol === 'tecnico', 'service_role debe poder crear técnicos');
    });
  });

  await probar('técnico ve solo SUS pedidos asignados', async () => {
    await como(db, { role: 'authenticated', sub: U.tecnico2 }, async (tx) => {
      const filas = await q(tx, 'select id from public.pedidos');
      // tecnico2 no tiene pedidos asignados en este escenario.
      assert(filas.length === 0, `tecnico2 no debe ver pedidos ajenos y vio ${filas.length}`);
    });
  });

  await probar('KPI: minutos promedio hasta asignar (vista)', async () => {
    // Sembramos dos pedidos con tiempos conocidos para el admin.
    await como(db, { role: 'service_role' }, async (tx) => {
      await tx.query(
        `insert into public.pedidos (cliente_id, tecnico_id, servicio_id, equipo, descripcion_falla, direccion,
            fecha_preferida, estado, asignado_en, creado_en)
         values ($1, $2, $3, $4, $5, $6, current_date, 'asignado', now() - interval '35 minutes', now() - interval '60 minutes')`,
        [U.cliente2, U.tecnico1, S.diagnostico, 'Impresora Epson', 'Imprime rayado', 'Calle 2, San Miguel']
      );
    });
    const filas = await como(db, { role: 'authenticated', sub: U.admin }, (tx) =>
      q(tx, 'select minutos_promedio, pedidos_asignados from public.vista_kpi_minutos_asignacion'));
    // p1 asignado ~25 min (creado antes, asignado en la prueba) + el sembrado 25 min.
    assert(filas.length === 1 && Number(filas[0].pedidos_asignados) >= 2, 'debe contar pedidos asignados');
    assert(Number(filas[0].minutos_promedio) > 0, 'minutos promedio mayor que 0');
  });

  await probar('KPI: porcentaje de cotizaciones aprobadas (vista)', async () => {
    const filas = await como(db, { role: 'authenticated', sub: U.admin }, (tx) =>
      q(tx, 'select enviadas, aprobadas, rechazadas, porcentaje_aprobadas from public.vista_kpi_cotizaciones'));
    const k = filas[0];
    // p1 aprobada + p2 rechazada → enviadas 2, aprobadas 1, rechazadas 1 → 50.0%
    assert(Number(k.enviadas) === 2, `enviadas 2, llegó ${k.enviadas}`);
    assert(Number(k.aprobadas) === 1 && Number(k.rechazadas) === 1, 'aprobadas 1 y rechazadas 1');
    assert(Number(k.porcentaje_aprobadas) === 50, `porcentaje 50.0, llegó ${k.porcentaje_aprobadas}`);
  });

  await probar('KPI: pedidos por estado (vista)', async () => {
    const filas = await como(db, { role: 'authenticated', sub: U.admin }, (tx) =>
      q(tx, 'select estado, total from public.vista_kpi_pedidos_estado'));
    const mapa = Object.fromEntries(filas.map((f) => [f.estado, Number(f.total)]));
    assert(mapa.completado >= 1, 'debe haber completados');
    assert(mapa.cerrado_sin_reparacion === 1, 'cerrado_sin_reparacion 1');
    assert(mapa.cancelado === 1, 'cancelado 1');
  });

  await probar('la vista KPI respeta RLS: cliente ve solo sus números', async () => {
    const filas = await como(db, { role: 'authenticated', sub: U.cliente1 }, (tx) =>
      q(tx, 'select enviadas, aprobadas from public.vista_kpi_cotizaciones'));
    // cliente1: p1 aprobada + p2 rechazada → enviadas 2; pero cliente2 no aparece.
    assert(Number(filas[0].enviadas) === 2, 'cliente1 ve sus 2 cotizaciones, no las ajenas');
  });

  // ---------- Resumen ----------
  const ok = resultados.filter((r) => r.ok).length;
  const fallo = resultados.length - ok;
  console.log(`\n=== Resultado SQL: ${ok} pruebas OK, ${fallo} fallidas ===\n`);
  if (fallo > 0) process.exit(1);
}

main().catch((e) => {
  console.error('\nERROR FATAL:', e);
  process.exit(1);
});
