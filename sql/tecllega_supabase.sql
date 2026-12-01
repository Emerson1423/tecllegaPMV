-- ============================================================================
--  TecLlega - Script SQL para Supabase (PostgreSQL)
--  "Tu técnico llega. Tu problema se va."
--
--  QUÉ CONTIENE:
--    1. Tablas: perfiles, tecnicos, servicios_catalogo, pedidos,
--       calificaciones, pagos.
--    2. Reglas de negocio como TRIGGERS (viven en la base, no en la app):
--       - transiciones de estado válidas por rol,
--       - cotización íntegra (el total lo calcula/valida la base),
--       - pago simulado retenido hasta completar el servicio,
--       - protección del rol de usuario.
--    3. Seguridad RLS: cada usuario solo ve/modifica lo suyo.
--    4. Vistas de los 3 KPIs del panel de administrador.
--    5. Datos iniciales: catálogo de servicios con los precios del piloto.
--
--  CÓMO USARLO (Windows):
--    Supabase → tu proyecto → SQL Editor → New query → pegar TODO este
--    archivo → Run. Es idempotente: puedes ejecutarlo varias veces sin
--    romper nada (usa IF NOT EXISTS / ON CONFLICT).
--
--  SUPUESTOS EDITABLES (documentados, por validar en el piloto):
--    - Tasas de comisión: 20% sobre el servicio inicial del catálogo y
--      15% sobre la reparación cotizada (función trg_pedidos_pago).
--    - La visita/servicio inicial se cobra aunque el cliente rechace la
--      cotización (estado cerrado_sin_reparacion).
--    - El pago se SIMULA: nunca se piden datos de tarjeta.
-- ============================================================================


-- ============================================================================
-- 1. TABLAS
-- ============================================================================

-- Perfiles de usuario. El id es el mismo de Supabase Auth.
-- El rol NUNCA lo elige el usuario: se crea como 'cliente' y solo el
-- servidor con clave service_role puede cambiarlo (ver trigger abajo).
create table if not exists public.perfiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nombre      text        not null check (char_length(btrim(nombre)) between 2 and 80),
  telefono    text                check (telefono is null or char_length(btrim(telefono)) between 8 and 20),
  rol         text        not null default 'cliente' check (rol in ('cliente', 'tecnico', 'admin')),
  creado_en   timestamptz not null default now()
);

-- Datos propios de los técnicos (el perfil vive en perfiles).
create table if not exists public.tecnicos (
  id                     uuid primary key references public.perfiles (id) on delete cascade,
  verificado             boolean     not null default false,
  especialidades         text[]      not null default '{}',
  activo                 boolean     not null default true,
  calificacion_promedio  numeric(3,2)         check (calificacion_promedio is null or calificacion_promedio between 1 and 5),
  total_calificaciones   integer     not null default 0 check (total_calificaciones >= 0)
);

-- Catálogo de servicios con precio fijo (lo ve la landing sin login).
create table if not exists public.servicios_catalogo (
  id          bigint generated always as identity primary key,
  nombre      text         not null unique check (char_length(btrim(nombre)) between 3 and 80),
  descripcion text         not null default '' check (char_length(descripcion) <= 300),
  precio      numeric(10,2) not null check (precio >= 0),
  activo      boolean      not null default true
);

-- Pedidos. Estados del flujo principal:
--   solicitado -> asignado -> agendado -> en_diagnostico -> cotizacion_enviada
--              -> en_trabajo -> completado
-- Salidas alternas:
--   cerrado_sin_reparacion (el cliente rechaza la cotización: solo se cobra
--   el servicio inicial) y cancelado (solo antes del diagnóstico).
create table if not exists public.pedidos (
  id                    uuid primary key default gen_random_uuid(),
  cliente_id            uuid not null references public.perfiles (id),
  tecnico_id            uuid references public.tecnicos (id),
  servicio_id           bigint not null references public.servicios_catalogo (id),
  equipo                text not null check (char_length(btrim(equipo)) between 2 and 120),
  descripcion_falla     text not null check (char_length(btrim(descripcion_falla)) between 5 and 1000),
  direccion             text not null check (char_length(btrim(direccion)) between 5 and 200),
  fecha_preferida       date not null,
  estado                text not null default 'solicitado'
                        check (estado in (
                          'solicitado', 'asignado', 'agendado', 'en_diagnostico',
                          'cotizacion_enviada', 'en_trabajo', 'completado',
                          'cerrado_sin_reparacion', 'cancelado'
                        )),
  -- Momento en que el admin asignó técnico (alimenta el KPI de minutos).
  asignado_en           timestamptz,
  -- Cotización adicional (solo la crea el técnico asignado).
  cotizacion_detalle    text    check (cotizacion_detalle is null or char_length(btrim(cotizacion_detalle)) between 5 and 1000),
  cotizacion_mano_obra  numeric(10,2) check (cotizacion_mano_obra is null or cotizacion_mano_obra >= 0),
  cotizacion_repuestos  jsonb   not null default '[]'::jsonb,  -- [{"nombre": "...", "precio": 0}]
  cotizacion_total      numeric(10,2) check (cotizacion_total is null or cotizacion_total > 0),
  -- La decide el cliente: true aprueba, false rechaza.
  cotizacion_aprobada   boolean,
  creado_en             timestamptz not null default now(),
  actualizado_en        timestamptz not null default now()
);

-- Calificación 1 a 5 del cliente al terminar. Una sola por pedido.
create table if not exists public.calificaciones (
  id          uuid primary key default gen_random_uuid(),
  pedido_id   uuid not null unique references public.pedidos (id) on delete cascade,
  cliente_id  uuid not null references public.perfiles (id),
  tecnico_id  uuid not null references public.tecnicos (id),
  puntaje     smallint not null check (puntaje between 1 and 5),
  comentario  text not null default '' check (char_length(comentario) <= 500),
  creado_en   timestamptz not null default now()
);

-- Pago SIMULADO. Se crea al entrar en trabajo y queda 'retenido'
-- hasta que el servicio se marca como completado.
create table if not exists public.pagos (
  id                uuid primary key default gen_random_uuid(),
  pedido_id         uuid not null unique references public.pedidos (id) on delete cascade,
  monto_servicio    numeric(10,2) not null default 0,
  monto_reparacion  numeric(10,2) not null default 0,
  comision          numeric(10,2) not null default 0,
  monto_total       numeric(10,2) not null default 0,
  estado            text not null default 'retenido' check (estado in ('retenido', 'liberado')),
  metodo            text not null default 'simulado',
  creado_en         timestamptz not null default now()
);

create index if not exists idx_pedidos_cliente  on public.pedidos (cliente_id);
create index if not exists idx_pedidos_tecnico  on public.pedidos (tecnico_id);
create index if not exists idx_calif_tecnico    on public.calificaciones (tecnico_id);


-- ============================================================================
-- 2. FUNCIONES Y TRIGGERS DE NEGOCIO
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 2.1 es_admin(): helper para las políticas RLS.
-- security definer evita la recursión de RLS sobre la tabla perfiles.
-- ---------------------------------------------------------------------------
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.perfiles p
    where p.id = auth.uid() and p.rol = 'admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- 2.2 Crear el perfil automáticamente cuando alguien se registra en Supabase
-- Auth. Todo usuario nuevo nace como 'cliente'.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_nuevo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  nombre_final text;
begin
  nombre_final := coalesce(
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'nombre', '')), ''),
    split_part(new.email, '@', 1)
  );
  -- El nombre debe cumplir la restricción de la tabla (2 a 80 caracteres).
  if char_length(btrim(nombre_final)) < 2 then
    nombre_final := 'Usuario TecLlega';
  end if;
  if char_length(nombre_final) > 80 then
    nombre_final := left(nombre_final, 80);
  end if;
  insert into public.perfiles (id, nombre, telefono)
  values (
    new.id,
    nombre_final,
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'telefono', '')), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.registrar_nuevo_usuario();

-- ---------------------------------------------------------------------------
-- 2.3 Guardián de perfiles: el rol no se puede cambiar desde la aplicación.
-- Solo pasa si el JWT tiene role = service_role (el servidor administrativo).
-- También evita el "intento de ascenderse a admin".
-- ---------------------------------------------------------------------------
create or replace function public.perfiles_guardian() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.id is distinct from old.id then
    raise exception 'TecLlega: el identificador del perfil no se puede cambiar.'
      using errcode = '42501';
  end if;
  if new.rol is distinct from old.rol then
    if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
      raise exception 'TecLlega: el rol de un usuario no se puede cambiar desde la aplicación (% → %).',
        old.rol, new.rol
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_perfiles_guardian on public.perfiles;
create trigger trg_perfiles_guardian
  before update on public.perfiles
  for each row execute function public.perfiles_guardian();

-- ---------------------------------------------------------------------------
-- 2.4 Sello de tiempo: actualizado_en siempre, asignado_en al asignar.
-- ---------------------------------------------------------------------------
create or replace function public.pedidos_sellos() returns trigger
language plpgsql as $$
begin
  new.actualizado_en := now();
  if new.estado = 'asignado' and old.estado is distinct from 'asignado' and new.asignado_en is null then
    new.asignado_en := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_pedidos_sellos on public.pedidos;
create trigger trg_pedidos_sellos
  before update on public.pedidos
  for each row execute function public.pedidos_sellos();

-- ---------------------------------------------------------------------------
-- 2.5 EL GUARDIÁN DE PEDIDOS (regla de negocio central).
-- Valida cada actualización: quién puede hacer qué transición y qué campos
-- puede tocar. El cliente NUNCA decide precio ni avanza el trabajo; el
-- técnico solo actúa sobre SUS pedidos; el admin solo asigna.
-- ---------------------------------------------------------------------------
create or replace function public.pedidos_guardian() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor        uuid := auth.uid();
  actor_rol    text;
  es_dueno     boolean;
  es_tecnico   boolean;
  suma_rep     numeric(10,2);
  total_ok     numeric(10,2);
  rep          jsonb;
begin
  if actor is null then
    raise exception 'TecLlega: necesitas iniciar sesión para modificar un pedido.'
      using errcode = '42501';
  end if;

  select rol into actor_rol from public.perfiles where id = actor;
  es_dueno   := new.cliente_id = actor;
  es_tecnico := new.tecnico_id = actor;

  -- a) El cliente y el servicio contratado son inmutables.
  if new.cliente_id is distinct from old.cliente_id then
    raise exception 'TecLlega: el cliente de un pedido no se puede cambiar.'
      using errcode = '42501';
  end if;
  if new.servicio_id is distinct from old.servicio_id then
    raise exception 'TecLlega: el servicio contratado no se puede cambiar; cancela este pedido y pide uno nuevo.'
      using errcode = '42501';
  end if;

  -- b) El técnico asignado solo lo cambia un admin, y solo al asignar.
  if new.tecnico_id is distinct from old.tecnico_id then
    if not (actor_rol = 'admin' and old.estado = 'solicitado' and new.estado = 'asignado') then
      raise exception 'TecLlega: solo un administrador puede asignar técnico, y solo a un pedido solicitado.'
        using errcode = '42501';
    end if;
  end if;

  -- c) Los datos del pedido solo los edita el dueño mientras está 'solicitado'.
  if (new.equipo, new.descripcion_falla, new.direccion, new.fecha_preferida)
     is distinct from (old.equipo, old.descripcion_falla, old.direccion, old.fecha_preferida) then
    if not (es_dueno and old.estado = 'solicitado' and new.estado = 'solicitado') then
      raise exception 'TecLlega: los datos del pedido ya no se pueden editar en el estado "%".', old.estado
        using errcode = '42501';
    end if;
  end if;

  -- d) La cotización solo la crea el técnico asignado, al enviarla desde el diagnóstico.
  if (new.cotizacion_detalle, new.cotizacion_mano_obra, new.cotizacion_repuestos, new.cotizacion_total)
     is distinct from (old.cotizacion_detalle, old.cotizacion_mano_obra, old.cotizacion_repuestos, old.cotizacion_total) then
    if not (es_tecnico and old.estado = 'en_diagnostico' and new.estado = 'cotizacion_enviada') then
      raise exception 'TecLlega: solo el técnico asignado puede crear la cotización, al enviarla desde el diagnóstico.'
        using errcode = '42501';
    end if;

    if new.cotizacion_detalle is null or char_length(btrim(new.cotizacion_detalle)) < 5 then
      raise exception 'TecLlega: la cotización necesita una descripción del trabajo (mínimo 5 caracteres).';
    end if;
    if new.cotizacion_mano_obra is null or new.cotizacion_mano_obra < 0 then
      raise exception 'TecLlega: la mano de obra debe ser 0 o un monto positivo.';
    end if;

    -- Cada repuesto debe traer nombre y precio válidos.
    suma_rep := 0;
    if jsonb_typeof(new.cotizacion_repuestos) <> 'array' then
      raise exception 'TecLlega: los repuestos deben venir en una lista.';
    end if;
    for rep in select * from jsonb_array_elements(new.cotizacion_repuestos) loop
      if coalesce(btrim(coalesce(rep ->> 'nombre', '')), '') = '' then
        raise exception 'TecLlega: cada repuesto necesita un nombre.';
      end if;
      begin
        if (rep ->> 'precio')::numeric < 0 or (rep ->> 'precio')::numeric > 99999 then
          raise exception 'TecLlega: el precio del repuesto "%" debe estar entre 0 y 99999.', rep ->> 'nombre';
        end if;
        suma_rep := suma_rep + round((rep ->> 'precio')::numeric, 2);
      exception when others then
        raise exception 'TecLlega: el precio del repuesto "%" no es un número válido.', rep ->> 'nombre';
      end;
    end loop;

    -- El total lo calcula la base: mano de obra + repuestos. Nadie lo impone.
    total_ok := round(new.cotizacion_mano_obra, 2) + suma_rep;
    if new.cotizacion_total is null or new.cotizacion_total <> total_ok then
      raise exception 'TecLlega: el total de la cotización debe ser $% (mano de obra + repuestos); llegaron $%.',
        total_ok, coalesce(new.cotizacion_total, 0);
    end if;
  end if;

  -- e) La aprobación solo la decide el cliente dueño, al aprobar o rechazar.
  if new.cotizacion_aprobada is distinct from old.cotizacion_aprobada then
    if not (es_dueno and old.estado = 'cotizacion_enviada'
            and new.estado in ('en_trabajo', 'cerrado_sin_reparacion')) then
      raise exception 'TecLlega: solo el cliente puede aprobar o rechazar una cotización enviada.'
        using errcode = '42501';
    end if;
  end if;

  -- f) Transiciones de estado permitidas, por rol.
  if new.estado is distinct from old.estado then
    if not (
      case
        -- Admin asigna técnico.
        when old.estado = 'solicitado' and new.estado = 'asignado'
             and actor_rol = 'admin' and new.tecnico_id is not null then true
        -- Cliente cancela: solo antes del diagnóstico.
        when old.estado = 'solicitado' and new.estado = 'cancelado' and es_dueno then true
        when old.estado = 'asignado'   and new.estado = 'cancelado' and es_dueno then true
        when old.estado = 'agendado'   and new.estado = 'cancelado' and es_dueno then true
        -- Técnico asignado mueve el trabajo.
        when old.estado = 'asignado'   and new.estado = 'agendado'         and es_tecnico then true
        when old.estado = 'agendado'   and new.estado = 'en_diagnostico'   and es_tecnico then true
        when old.estado = 'en_diagnostico' and new.estado = 'cotizacion_enviada' and es_tecnico then true
        -- El diagnóstico dice que basta el servicio pactado: sin reparación adicional.
        when old.estado = 'en_diagnostico' and new.estado = 'en_trabajo'   and es_tecnico then true
        -- Cliente aprueba cotización (true) o la rechaza (false).
        when old.estado = 'cotizacion_enviada' and new.estado = 'en_trabajo'
             and es_dueno and new.cotizacion_aprobada = true then true
        when old.estado = 'cotizacion_enviada' and new.estado = 'cerrado_sin_reparacion'
             and es_dueno and new.cotizacion_aprobada = false then true
        -- El técnico marca el trabajo completado.
        when old.estado = 'en_trabajo' and new.estado = 'completado' and es_tecnico then true
        else false
      end
    ) then
      raise exception 'TecLlega: no puedes pasar un pedido de "%" a "%" con tu rol (%).',
        old.estado, new.estado, coalesce(actor_rol, 'desconocido')
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_pedidos_guardian on public.pedidos;
create trigger trg_pedidos_guardian
  before update on public.pedidos
  for each row execute function public.pedidos_guardian();

-- ---------------------------------------------------------------------------
-- 2.6 Pago simulado: se crea al entrar en trabajo (retenido) y se libera al
-- completar. Si el cliente rechaza la cotización, solo se cobra el servicio
-- inicial y se libera de inmediato.
-- COMISIÓN (editable): 20% del servicio inicial + 15% de la reparación.
-- ---------------------------------------------------------------------------
create or replace function public.pedidos_pago() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  precio_servicio numeric(10,2);
begin
  select precio into precio_servicio from public.servicios_catalogo where id = new.servicio_id;
  precio_servicio := coalesce(precio_servicio, 0);

  if new.estado = 'en_trabajo' and not exists (select 1 from public.pagos where pedido_id = new.id) then
    insert into public.pagos (pedido_id, monto_servicio, monto_reparacion, comision, monto_total, estado)
    values (
      new.id,
      precio_servicio,
      coalesce(new.cotizacion_total, 0),
      round(precio_servicio * 0.20 + coalesce(new.cotizacion_total, 0) * 0.15, 2),
      precio_servicio + coalesce(new.cotizacion_total, 0),
      'retenido'
    );
  elsif new.estado = 'completado' then
    update public.pagos set estado = 'liberado' where pedido_id = new.id and estado = 'retenido';
  elsif new.estado = 'cerrado_sin_reparacion'
        and not exists (select 1 from public.pagos where pedido_id = new.id) then
    insert into public.pagos (pedido_id, monto_servicio, monto_reparacion, comision, monto_total, estado)
    values (
      new.id,
      precio_servicio,
      0,
      round(precio_servicio * 0.20, 2),
      precio_servicio,
      'liberado'
    );
  end if;
  return null;
end;
$$;

drop trigger if exists trg_pedidos_pago on public.pedidos;
create trigger trg_pedidos_pago
  after insert or update of estado on public.pedidos
  for each row execute function public.pedidos_pago();

-- ---------------------------------------------------------------------------
-- 2.7 Calificaciones: recalcula el promedio del técnico tras cada nueva.
-- ---------------------------------------------------------------------------
create or replace function public.calificaciones_actualizar_promedio() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  nuevo_promedio numeric;
  total integer;
begin
  select round(avg(puntaje)::numeric, 2), count(*)
    into nuevo_promedio, total
    from public.calificaciones where tecnico_id = new.tecnico_id;
  update public.tecnicos
    set calificacion_promedio = nuevo_promedio, total_calificaciones = total
    where id = new.tecnico_id;
  return null;
end;
$$;

drop trigger if exists trg_calif_promedio on public.calificaciones;
create trigger trg_calif_promedio
  after insert on public.calificaciones
  for each row execute function public.calificaciones_actualizar_promedio();


-- ============================================================================
-- 3. SEGURIDAD RLS (row level security)
-- ============================================================================

alter table public.perfiles           enable row level security;
alter table public.tecnicos           enable row level security;
alter table public.servicios_catalogo enable row level security;
alter table public.pedidos            enable row level security;
alter table public.calificaciones     enable row level security;
alter table public.pagos              enable row level security;

-- perfiles: cada usuario ve su perfil; los técnicos son visibles para
-- mostrar nombres en los pedidos; el admin ve todo. El teléfono queda
-- fuera del alcance de usuarios normales (ver GRANT de columnas).
drop policy if exists "perfiles_leer" on public.perfiles;
create policy "perfiles_leer" on public.perfiles
  for select to authenticated
  using (id = auth.uid() or rol = 'tecnico' or public.es_admin());

drop policy if exists "perfiles_editar_propio" on public.perfiles;
create policy "perfiles_editar_propio" on public.perfiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- tecnicos: la lista técnica (verificado, promedio) es visible a usuarios
-- autenticados; solo el servidor administrativo la crea o edita.
drop policy if exists "tecnicos_leer" on public.tecnicos;
create policy "tecnicos_leer" on public.tecnicos
  for select to authenticated using (true);

-- servicios_catalogo: lectura pública de servicios activos (landing sin login).
drop policy if exists "servicios_leer_publico" on public.servicios_catalogo;
create policy "servicios_leer_publico" on public.servicios_catalogo
  for select to anon, authenticated using (activo = true);

-- pedidos: cliente ve los suyos, técnico los asignados, admin todo.
drop policy if exists "pedidos_leer" on public.pedidos;
create policy "pedidos_leer" on public.pedidos
  for select to authenticated
  using (cliente_id = auth.uid() or tecnico_id = auth.uid() or public.es_admin());

drop policy if exists "pedidos_crear" on public.pedidos;
create policy "pedidos_crear" on public.pedidos
  for insert to authenticated
  with check (cliente_id = auth.uid() and estado = 'solicitado' and tecnico_id is null);

drop policy if exists "pedidos_actualizar" on public.pedidos;
create policy "pedidos_actualizar" on public.pedidos
  for update to authenticated
  using (cliente_id = auth.uid() or tecnico_id = auth.uid() or public.es_admin())
  with check (cliente_id = auth.uid() or tecnico_id = auth.uid() or public.es_admin());

-- calificaciones: el cliente califica su pedido completado; lectura para
-- las partes involucradas y el admin.
drop policy if exists "calif_leer" on public.calificaciones;
create policy "calif_leer" on public.calificaciones
  for select to authenticated
  using (cliente_id = auth.uid() or tecnico_id = auth.uid() or public.es_admin());

drop policy if exists "calif_crear" on public.calificaciones;
create policy "calif_crear" on public.calificaciones
  for insert to authenticated
  with check (
    cliente_id = auth.uid()
    and exists (
      select 1 from public.pedidos p
      where p.id = pedido_id
        and p.cliente_id = auth.uid()
        and p.tecnico_id = calificaciones.tecnico_id
        and p.estado = 'completado'
    )
  );

-- pagos: solo lectura para las partes del pedido; los crea la base.
drop policy if exists "pagos_leer" on public.pagos;
create policy "pagos_leer" on public.pagos
  for select to authenticated
  using (
    es_admin()
    or exists (
      select 1 from public.pedidos p
      where p.id = pedido_id
        and (p.cliente_id = auth.uid() or p.tecnico_id = auth.uid())
    )
  );

-- Permisos de columnas: el teléfono de los perfiles solo se ve desde el
-- servidor (service_role). En Supabase hay que quitar el permiso general
-- primero y devolverlo por columnas.
revoke all on public.perfiles from anon, authenticated;
grant select (id, nombre, rol)                 on public.perfiles to authenticated;
grant update (nombre, telefono)                on public.perfiles to authenticated;
grant all on public.perfiles                   to service_role;
grant select on public.tecnicos                to authenticated;
grant all on public.tecnicos                   to service_role;
grant select on public.servicios_catalogo      to anon, authenticated;
grant select, insert, update on public.pedidos to authenticated;
grant all on public.pedidos                    to service_role;
grant select, insert on public.calificaciones  to authenticated;
grant all on public.calificaciones             to service_role;
grant select on public.pagos                   to authenticated;
grant all on public.pagos                      to service_role;
grant all on public.servicios_catalogo         to service_role;


-- ============================================================================
-- 4. VISTAS DE LOS 3 KPIs (panel de administrador)
--    security_invoker = on: la vista respeta el RLS de quien consulta.
--    El admin ve los números globales; un cliente solo vería lo suyo.
-- ============================================================================

-- KPI 1: minutos promedio desde que se solicita hasta que el admin asigna técnico.
create or replace view public.vista_kpi_minutos_asignacion with (security_invoker = on) as
  select
    round((avg(extract(epoch from (asignado_en - creado_en)) / 60.0))::numeric, 1) as minutos_promedio,
    count(*) as pedidos_asignados,
    max(extract(epoch from (asignado_en - creado_en)) / 60.0) as espera_maxima_minutos
  from public.pedidos
  where asignado_en is not null;

-- KPI 2: porcentaje de cotizaciones aprobadas por los clientes.
create or replace view public.vista_kpi_cotizaciones with (security_invoker = on) as
  select
    count(*) filter (where cotizacion_aprobada is not null or estado = 'cotizacion_enviada') as enviadas,
    count(*) filter (where cotizacion_aprobada = true)  as aprobadas,
    count(*) filter (where cotizacion_aprobada = false) as rechazadas,
    case
      when count(*) filter (where cotizacion_aprobada is not null or estado = 'cotizacion_enviada') = 0 then null
      else round(
        100.0 * count(*) filter (where cotizacion_aprobada = true)
        / count(*) filter (where cotizacion_aprobada is not null or estado = 'cotizacion_enviada'), 1)
    end as porcentaje_aprobadas
  from public.pedidos;

-- KPI 3: cuántos pedidos hay en cada estado (detecta cuellos de botella).
create or replace view public.vista_kpi_pedidos_estado with (security_invoker = on) as
  select estado, count(*) as total
  from public.pedidos
  group by estado
  order by total desc;

grant select on public.vista_kpi_minutos_asignacion to authenticated;
grant select on public.vista_kpi_cotizaciones       to authenticated;
grant select on public.vista_kpi_pedidos_estado     to authenticated;


-- ============================================================================
-- 5. DATOS INICIALES: catálogo de servicios (precios del piloto, editables)
-- ============================================================================
insert into public.servicios_catalogo (nombre, descripcion, precio) values
  ('Diagnóstico a domicilio',
   'Revisión completa del equipo en tu casa u oficina para identificar qué está fallando.', 12.00),
  ('Limpieza y mantenimiento de PC',
   'Limpieza interna, cambio de pasta térmica y optimización para que no se cuelgue.', 20.00),
  ('Formateo e instalación de programas',
   'Respaldo de tus datos, instalación limpia del sistema y programas básicos.', 25.00),
  ('Configuración de router y Wi-Fi',
   'Instalación del router, red limpia, nombre y contraseña como te gustan.', 15.00),
  ('Configuración de impresora',
   'Instalación de drivers, configuración de escáner y prueba de impresión.', 15.00)
on conflict (nombre) do nothing;

-- ============================================================================
-- FIN. Recuerda: en Supabase → Authentication → Settings, desactiva
-- "Confirm email" para que la demo funcione al instante.
-- ============================================================================
