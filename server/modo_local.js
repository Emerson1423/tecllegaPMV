/**
 * TecLlega · MODO LOCAL DE DESARROLLO (MODO_LOCAL=1 en .env).
 *
 * ¿Qué hace? Corre la MISMA base de datos (sql/tecllega_supabase.sql) en un
 * PostgreSQL embebido (PGlite: el motor real de PostgreSQL compilado a WASM)
 * y expone un cliente con la misma interfaz de @supabase/supabase-js que usa
 * el resto del servidor. Así:
 *   - El código de las rutas es EXACTAMENTE el mismo en producción y local.
 *   - Las reglas de negocio (triggers) y la seguridad (RLS) son las MISMAS,
 *     porque la base es la misma.
 *   - Se puede demostrar la interfaz sin conexión (respaldo para la feria).
 *
 * IMPORTANTE: este modo es SOLO para desarrollo/demo. En producción se usa
 * Supabase real con MODO_LOCAL=0.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

const RAIZ = path.join(__dirname, '..');
const SQL_PRINCIPAL = path.join(RAIZ, 'sql', 'tecllega_supabase.sql');
const DIR_DATOS = path.join(RAIZ, '.datos_locales');

// ---------------------------------------------------------------------------
// Utilidades de JWT (HS256 firmado localmente, equivalente al de Supabase).
// ---------------------------------------------------------------------------
function b64url(datos) {
  return Buffer.from(datos).toString('base64url');
}

function firmarJwt(claims, secreto) {
  const cuerpo = { ...claims, iat: Math.floor(Date.now() / 1000) };
  if (!cuerpo.exp) cuerpo.exp = cuerpo.iat + 8 * 3600;
  const cabecera = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const carga = b64url(JSON.stringify(cuerpo));
  const firma = crypto
    .createHmac('sha256', secreto)
    .update(`${cabecera}.${carga}`)
    .digest('base64url');
  return `${cabecera}.${carga}.${firma}`;
}

function verificarJwt(token, secreto) {
  if (!token || typeof token !== 'string') return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  const [cabecera, carga, firma] = partes;
  const esperada = crypto.createHmac('sha256', secreto).update(`${cabecera}.${carga}`).digest('base64url');
  // Comparación a prueba de tiempos.
  const a = Buffer.from(firma);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const claims = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8'));
    if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

function decodificarCarga(token) {
  // Sin verificar firma (solo para leer email de display; la base revalida).
  try {
    const carga = String(token || '').split('.')[1];
    return carga ? JSON.parse(Buffer.from(carga, 'base64url').toString('utf8')) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Contraseñas locales (scrypt, igual de válido que bcrypt para la demo).
// ---------------------------------------------------------------------------
function hashearContrasena(contrasena) {
  const sal = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(contrasena, sal, 64).toString('hex');
  return `scrypt:${sal}:${hash}`;
}

function verificarContrasena(contrasena, guardada) {
  try {
    const [, sal, hash] = String(guardada).split(':');
    const calculado = crypto.scryptSync(contrasena, sal, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(calculado, 'hex'));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Cliente "falso" con la misma interfaz del subconjunto de supabase-js que
// usa TecLlega: from().select()/insert()/update()/delete() + eq/in/order/
// limit/single/maybeSingle, y auth.signUp / auth.signInWithPassword /
// auth.admin.createUser. Cada consulta corre en una transacción con el rol
// y el JWT de la petición, para que RLS se aplique igual que en Supabase.
// ---------------------------------------------------------------------------
const REGEX_IDENTIFICADOR = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

class ConsultaLocal {
  constructor(db, claims, tabla) {
    this.db = db;
    this.claims = claims;
    this.tabla = String(tabla);
    if (!REGEX_IDENTIFICADOR.test(this.tabla)) {
      throw new Error(`Tabla no válida: ${this.tabla}`);
    }
    this._columnas = '*';
    this._donde = [];
    this._orden = [];
    this._limite = null;
    this._operacion = 'select';
    this._datos = null;
    this._quererFilaUnica = false;
    this._permitirVacia = false;
    this._parametros = [];
  }

  _param(valor) {
    this._parametros.push(valor);
    return `$${this._parametros.length}`;
  }

  _col(nombre) {
    if (!REGEX_IDENTIFICADOR.test(String(nombre))) throw new Error(`Columna no válida: ${nombre}`);
    return nombre;
  }

  select(columnas = '*') {
    if (columnas !== '*' && !String(columnas).split(',').every((c) => REGEX_IDENTIFICADOR.test(c.trim()))) {
      throw new Error(`Columnas no válidas: ${columnas}`);
    }
    this._columnas = columnas;
    return this;
  }

  eq(columna, valor) {
    this._donde.push(`${this._col(columna)} = ${this._param(valor)}`);
    return this;
  }

  in(columna, valores) {
    if (!Array.isArray(valores) || valores.length === 0) {
      // Lista vacía: ninguna fila puede coincidir (igual que PostgREST).
      this._donde.push('false');
      return this;
    }
    this._donde.push(`${this._col(columna)} = ANY(${this._param(valores)})`);
    return this;
  }

  order(columna, opciones = {}) {
    const dir = opciones.ascending === false ? 'DESC' : 'ASC';
    this._orden.push(`${this._col(columna)} ${dir}`);
    return this;
  }

  limit(n) {
    this._limite = Number(n);
    return this;
  }

  single() {
    this._quererFilaUnica = true;
    this._permitirVacia = false;
    return this;
  }

  maybeSingle() {
    this._quererFilaUnica = true;
    this._permitirVacia = true;
    return this;
  }

  insert(datos) {
    this._operacion = 'insert';
    this._datos = datos;
    return this;
  }

  update(datos) {
    this._operacion = 'update';
    this._datos = datos;
    return this;
  }

  delete() {
    this._operacion = 'delete';
    return this;
  }

  // Interfaz thenable: await consulta ✓
  then(exito, fallo) {
    return this._ejecutar().then(exito, fallo);
  }
  catch(cb) {
    return this._ejecutar().catch(cb);
  }
  finally(cb) {
    return this._ejecutar().finally(cb);
  }

  async _ejecutar() {
    const rol = this.claims && this.claims.role ? this.claims.role : 'anon';
    try {
      return await this.db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(this.claims || { role: 'anon' })]);
        await tx.query(`set local role ${rol}`);
        const filas = await this._consultar(tx);
        if (this._quererFilaUnica) {
          if (filas.length === 0) {
            if (this._permitirVacia) return { data: null, error: null };
            return { data: null, error: { message: 'No se encontró la fila (PGRST116)', code: 'PGRST116', details: null, hint: null } };
          }
          if (filas.length > 1) {
            return { data: null, error: { message: 'Se esperaba una fila y llegaron varias (PGRST116)', code: 'PGRST116', details: null, hint: null } };
          }
          return { data: filas[0], error: null };
        }
        return { data: filas, error: null };
      });
    } catch (e) {
      return { data: null, error: normalizarErrorPg(e) };
    }
  }

  async _consultar(tx) {
    const cols = this._columnas === '*' ? '*' : this._columnas;
    if (this._operacion === 'select') {
      let sql = `select ${cols} from ${this.tabla}`;
      if (this._donde.length) sql += ` where ${this._donde.join(' and ')}`;
      if (this._orden.length) sql += ` order by ${this._orden.join(', ')}`;
      if (this._limite !== null) sql += ` limit ${this._limite}`;
      const r = await tx.query(sql, this._parametros);
      return r.rows;
    }
    if (this._operacion === 'insert') {
      const filas = Array.isArray(this._datos) ? this._datos : [this._datos];
      if (filas.length === 0) return [];
      // Unión de claves de todas las filas (como PostgREST: la clave ausente
      // usa el DEFAULT de la columna).
      const claves = [...new Set(filas.flatMap((f) => Object.keys(f)))];
      claves.forEach((n) => this._col(n));
      const valoresSql = filas
        .map((fila) => `(${claves.map((n) => (fila[n] === undefined ? 'DEFAULT' : this._param(fila[n]))).join(', ')})`)
        .join(', ');
      const sql = `insert into ${this.tabla} (${claves.join(', ')}) values ${valoresSql} returning ${cols}`;
      const r = await tx.query(sql, this._parametros);
      return r.rows;
    }
    if (this._operacion === 'update') {
      if (!this._donde.length) throw new Error('TecLlega: update sin filtro prohibido');
      const asignaciones = Object.keys(this._datos)
        .map((n) => {
          this._col(n);
          return `${n} = ${this._param(this._datos[n])}`;
        })
        .join(', ');
      let sql = `update ${this.tabla} set ${asignaciones}`;
      sql += ` where ${this._donde.join(' and ')}`;
      sql += ` returning ${cols}`;
      const r = await tx.query(sql, this._parametros);
      return r.rows;
    }
    if (this._operacion === 'delete') {
      if (!this._donde.length) throw new Error('TecLlega: delete sin filtro prohibido');
      const sql = `delete from ${this.tabla} where ${this._donde.join(' and ')} returning ${cols}`;
      const r = await tx.query(sql, this._parametros);
      return r.rows;
    }
    throw new Error(`Operación no soportada: ${this._operacion}`);
  }
}

// Convierte errores de PostgreSQL a la forma {message, code} que usa la app.
function normalizarErrorPg(e) {
  const codigo = e.code || '';
  const mensaje = e.message || 'Error de base de datos';
  if (codigo === '42501') {
    // Si es un mensaje propio del guardián, pasa tal cual (ya es amable).
    if (mensaje.startsWith('TecLlega:')) return { message: mensaje, code: codigo, details: null, hint: null };
    return { message: 'No tienes permiso para esa acción.', code: codigo, details: null, hint: null };
  }
  if (codigo === '23505') return { message: 'Ese registro ya existe.', code: codigo, details: null, hint: null };
  if (codigo === '23514') return { message: 'Los datos no cumplen las reglas de negocio.', code: codigo, details: null, hint: null };
  if (codigo === '23503') return { message: 'Hay una referencia a un registro que no existe.', code: codigo, details: null, hint: null };
  if (codigo === 'P0001') return { message: mensaje, code: codigo, details: null, hint: null };
  if (mensaje.startsWith('TecLlega:')) return { message: mensaje, code: 'P0001', details: null, hint: null };
  return { message: mensaje, code: codigo || 'X00000', details: null, hint: null };
}

// ---------------------------------------------------------------------------
// Auth local (mismo contrato que Supabase Auth).
// ---------------------------------------------------------------------------
function crearAuthLocal(db, secreto) {
  async function crearSesion(usuario) {
    const token = firmarJwt({ sub: usuario.id, email: usuario.email, role: 'authenticated' }, secreto);
    return {
      access_token: token,
      refresh_token: `local-${crypto.randomBytes(16).toString('hex')}`,
      token_type: 'bearer',
      expires_in: 8 * 3600,
      expires_at: Math.floor(Date.now() / 1000) + 8 * 3600,
      user: aUsuarioPublico(usuario),
    };
  }

  function aUsuarioPublico(u) {
    return {
      id: u.id,
      email: u.email,
      role: 'authenticated',
      aud: 'authenticated',
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: u.raw_user_meta_data || {},
      created_at: u.created_at,
    };
  }

  return {
    async signUp({ email, password, options } = {}) {
      const correo = String(email || '').trim().toLowerCase();
      const meta = (options && options.data) || {};
      const existente = await db.query('select id from auth.users where email = $1', [correo]);
      if (existente.rows.length > 0) {
        return { data: { user: null, session: null }, error: { message: 'User already registered', code: '23505', name: 'AuthApiError' } };
      }
      const r = await db.query(
        `insert into auth.users (email, encrypted_password, raw_user_meta_data)
         values ($1, $2, $3::jsonb) returning *`,
        [correo, hashearContrasena(String(password || '')), JSON.stringify(meta)]
      );
      const usuario = r.rows[0];
      const sesion = await crearSesion(usuario);
      return { data: { user: sesion.user, session: sesion }, error: null };
    },

    async signInWithPassword({ email, password } = {}) {
      const correo = String(email || '').trim().toLowerCase();
      const r = await db.query('select * from auth.users where email = $1', [correo]);
      const usuario = r.rows[0];
      if (!usuario || !verificarContrasena(String(password || ''), usuario.encrypted_password)) {
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', code: '400', name: 'AuthApiError' } };
      }
      const sesion = await crearSesion(usuario);
      return { data: { user: sesion.user, session: sesion }, error: null };
    },

    admin: {
      async listUsers() {
        const r = await db.query('select * from auth.users order by created_at asc');
        return { data: { users: r.rows.map(aUsuarioPublico) }, error: null };
      },

      async createUser({ email, password, email_confirm, user_metadata } = {}) {
        const correo = String(email || '').trim().toLowerCase();
        const existente = await db.query('select id from auth.users where email = $1', [correo]);
        if (existente.rows.length > 0) {
          return { data: { user: null }, error: { message: 'User already registered', code: '23505', name: 'AuthApiError' } };
        }
        const r = await db.query(
          `insert into auth.users (email, encrypted_password, raw_user_meta_data)
           values ($1, $2, $3::jsonb) returning *`,
          [correo, hashearContrasena(String(password || '')), JSON.stringify(user_metadata || {})]
        );
        return { data: { user: aUsuarioPublico(r.rows[0]) }, error: null };
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Cliente "falso" completo.
// ---------------------------------------------------------------------------
class ClienteSupabaseLocal {
  constructor(db, jwt, secreto) {
    const claims = jwt ? verificarJwt(jwt, secreto) : null;
    if (jwt && !claims) {
      // Token inválido/expirado: las consultas fallarán con este error.
      this._errorToken = { message: 'Tu sesión expiró. Inicia sesión de nuevo.', code: 'PGRST301', details: null, hint: null };
      this.claims = { role: 'anon' };
    } else {
      this.claims = claims || { role: 'anon' };
    }
    this.db = db;
    this.auth = crearAuthLocal(db, secreto);
  }

  from(tabla) {
    if (this._errorToken) return consultaConError(this._errorToken);
    return new ConsultaLocal(this.db, this.claims, tabla);
  }
}

function consultaConError(error) {
  const promesa = Promise.resolve({ data: null, error });
  return {
    select() { return promesa; },
    eq() { return promesa; },
    in() { return promesa; },
    order() { return promesa; },
    limit() { return promesa; },
    single() { return promesa; },
    maybeSingle() { return promesa; },
    insert() { return promesa; },
    update() { return promesa; },
    delete() { return promesa; },
    then(exito, fallo) { return promesa.then(exito, fallo); },
    catch(cb) { return promesa.catch(cb); },
    finally(cb) { return promesa.finally(cb); },
  };
}

// ---------------------------------------------------------------------------
// Arranque: crea el PostgreSQL embebido y aplica el script del proyecto.
// ---------------------------------------------------------------------------
async function arrancarModoLocal(secreto) {
  if (!fs.existsSync(DIR_DATOS)) fs.mkdirSync(DIR_DATOS, { recursive: true });
  const db = new PGlite(DIR_DATOS);

  // 1) Entorno mínimo equivalente a Supabase: esquema auth + funciones + roles.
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

  // 2) El MISMO script que correría en Supabase (es idempotente).
  const script = fs.readFileSync(SQL_PRINCIPAL, 'utf8');
  await db.exec(script);

  console.log('  · Modo local: PostgreSQL embebido listo con sql/tecllega_supabase.sql');

  return {
    db,
    secreto,
    crearCliente: (jwt) => new ClienteSupabaseLocal(db, jwt, secreto),
  };
}

module.exports = {
  arrancarModoLocal,
  firmarJwt,
  verificarJwt,
  decodificarCarga,
  normalizarErrorPg,
};
