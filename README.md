# TecLlega · MVP funcional

**"Tu técnico llega. Tu problema se va."**

Plataforma web que conecta hogares y pequeñas oficinas de San Miguel, El Salvador
con técnicos verificados que dan mantenimiento a computadoras, redes e impresoras
a domicilio. Técnicos verificados + calificaciones reales + precio claro antes de
cualquier reparación.

Proyecto para demostrarse en vivo en feria universitaria (móvil primero: la gente
escanea un QR). Pagos **simulados**; nunca se piden datos de tarjeta.

---

## Índice
1. [Qué incluye el proyecto](#1-qué-incluye-el-proyecto)
2. [Requisitos](#2-requisitos)
3. [Paso 1 · Crear el proyecto en Supabase](#paso-1--crear-el-proyecto-en-supabase)
4. [Paso 2 · Ejecutar el SQL](#paso-2--ejecutar-el-sql)
5. [Paso 3 · Configurar el .env](#paso-3--configurar-el-env)
6. [Paso 4 · Correr en local (Windows)](#paso-4--correr-en-local-windows)
7. [Paso 5 · Pruebas automatizadas](#paso-5--pruebas-automatizadas)
8. [Paso 6 · Desplegar en Render (URL pública)](#paso-6--desplegar-en-render-url-pública)
9. [Paso 7 · Ping para que Supabase no se pause](#paso-7--ping-para-que-supabase-no-se-pause)
10. [Paso 8 · QR para la feria](#paso-8--qr-para-la-feria)
11. [Paso 9 · Modo feria (demo)](#paso-9--modo-feria-demo)
12. [Arquitectura y decisiones importantes](#arquitectura-y-decisiones-importantes)
13. [Seguridad implementada](#seguridad-implementada)
14. [Estructura de carpetas](#estructura-de-carpetas)
15. [Solución de problemas](#solución-de-problemas)

---

## 1. Qué incluye el proyecto

| Pieza | Dónde | Qué hace |
|---|---|---|
| Servidor Node.js + Express | `server/` | Sirve la interfaz y una API REST. Crea **un cliente de Supabase por petición** con el JWT del usuario para que RLS se aplique siempre. La clave `service_role` solo vive en el servidor. |
| Interfaz (HTML/CSS/JS sin frameworks) | `public/` | Landing con catálogo, ingreso/registro, panel del cliente, panel del técnico, panel del administrador (3 KPIs) y pantalla de proyección. |
| Base de datos | `sql/tecllega_supabase.sql` | Tablas, **reglas de negocio como triggers**, seguridad RLS, vistas de KPIs y precios semilla. Se ejecuta tal cual en Supabase. |
| Pruebas automatizadas | `tests/` | `npm test` recorre el flujo completo contra el servidor (incluye intentos que DEBEN fallar). `npm run test:sql` valida el SQL en PostgreSQL embebido. |
| Modo feria | rutas `/api/demo/*` + panel admin | "Cargar datos de demostración", "Reiniciar demo", selector rápido de cuentas y pantalla de proyección con texto grande. |
| Documento de evidencias | `docs/evidencias_tec_llega.docx` | Diagrama Mermaid del flujo, tabla de proveedores con SLA y plan de contingencia, definición de los 3 KPIs. |
| QR | `scripts/generar_qr.js` | Genera `docs/qr_feria.png` con la URL pública. |

**Flujo del pedido (estados):**
`solicitado → asignado → agendado → en_diagnostico → cotizacion_enviada → en_trabajo → completado`
Salidas alternas: `cerrado_sin_reparacion` (el cliente rechaza la cotización: solo se
cobra el servicio inicial) y `cancelado` (solo antes del diagnóstico).

**Cotización en dos etapas:** pides un servicio de catálogo con precio fijo (o el
diagnóstico a domicilio). Si el diagnóstico detecta una reparación, el técnico envía
una cotización adicional (mano de obra + repuestos) que el cliente aprueba o rechaza
**antes de empezar**. El total lo calcula y valida la base de datos, nadie más.

**Pagos simulados:** al entrar el pedido en trabajo se crea un pago **retenido**;
al completarse se **libera**. Comisión de TecLlega: 20% del servicio inicial y 15%
de la reparación (valores editables en el trigger `pedidos_pago` del SQL).

---

## 2. Requisitos

- **Node.js 18 o superior** (probado con Node 20/24). Descarga: <https://nodejs.org> → botón LTS.
- Cuenta gratuita de **GitHub** (para desplegar en Render).
- Cuenta gratuita de **Supabase** (<https://supabase.com>) para la base de datos.
- Cuenta gratuita de **Render** (<https://render.com>) para la URL pública.
- (Opcional para la feria) cuenta en **cron-job.org** o **UptimeRobot** para el ping.

Windows: abre "Símbolo del sistema" (cmd) o PowerShell para todos los comandos.

---

## Paso 1 · Crear el proyecto en Supabase

1. Entra a <https://supabase.com> → **Start your project** → crea cuenta.
2. **New project** → nombre: `tecllega` → contraseña de base de datos (guárdala,
   aunque no la usarás en la app) → región cercana (Virginia/East US) → **Create**.
   Espera ~2 minutos mientras aprovisiona.
3. Cuando esté listo: **Settings → General** (ahí está la **Project URL**).
4. **Settings → API** (o "API Keys"): copia la **anon public** y la **service_role**.
5. IMPORTANTE para la demo: **Authentication → Providers → Email** y en
   **Authentication → Settings** desactiva **"Confirm email"** (con eso el registro
   funciona al instante en la feria; actívalo de nuevo para producción).
6. (Opcional) **Authentication → Policies**: password mínimo 8.

> La `anon key` es pública (va en el navegador). La `service_role` es SECRETA:
> solo va en tu `.env` del servidor. **Nunca la subas a GitHub ni la pegues en chats.**

## Paso 2 · Ejecutar el SQL

1. En Supabase, menú lateral → **SQL Editor** → **New query**.
2. Abre el archivo `sql/tecllega_supabase.sql` de este proyecto con el Bloc de notas,
   **copia TODO** su contenido y pégalo en el editor.
3. **Run** (Ctrl+Enter). Debe decir "Success. No rows returned".
4. Verifica: **Table Editor** → verás `perfiles`, `tecnicos`, `servicios_catalogo`,
   `pedidos`, `calificaciones`, `pagos` y en el catálogo los 5 servicios con precios
   ($12 diagnóstico, $20 limpieza, $25 formateo, $15 router, $15 impresora).

El script es idempotente: puedes ejecutarlo de nuevo sin romper nada.

## Paso 3 · Configurar el .env

1. Copia `.env.example` y renómbralo a **`.env`** (en Windows: clic derecho → Abrir
   con → Bloc de notas → Guardar como → `.env` con "Todos los archivos").
2. Llena tus valores:

```ini
SUPABASE_URL=https://TU-PROYECTO.supabase.co
SUPABASE_ANON_KEY=eyJ... (anon public)
SUPABASE_SERVICE_ROLE=eyJ... (service_role)
PORT=3000
ORIGENES_PERMITIDOS=http://localhost:3000,https://tecllega.onrender.com
APP_URL_PUBLICA=https://tecllega.onrender.com
DEMO_MODE=1
LOGIN_MAX_INTENTOS=20
MODO_LOCAL=0
```

`DEMO_MODE=1` activa el modo feria (cuentas demo + botones). Para producción real
pónlo en `0`. Para desplegar, ORIGENES_PERMITIDOS y APP_URL_PUBLICA deben llevar tu
URL real de Render.

## Paso 4 · Correr en local (Windows)

```bat
cd ruta\a\tecllega
npm install
npm start
```

- Abre `http://localhost:3000` → landing con catálogo.
- `http://localhost:3000/salud` → debe decir `"base_datos":"conectada"`.
- Botones npm: `npm start` (normal), `npm run dev` (reinicia al guardar), `npm test`
  (pruebas E2E), `npm run test:sql` (pruebas de la base), `npm run qr` (genera el QR).

**Sin internet o sin Supabase aún?** `MODO_LOCAL=1` en `.env` corre con PostgreSQL
embebido y el MISMO script SQL (misma seguridad RLS, mismos triggers). Útil para
ensayar la demo offline como plan de respaldo. Es SOLO desarrollo: en producción usa
Supabase real (`MODO_LOCAL=0`).

## Paso 5 · Pruebas automatizadas

Con el servidor corriendo (`npm start` en otra ventana):

```bat
npm test
```

Recorre **el flujo completo** contra la API: registro → pedido → asignación → cita →
diagnóstico → cotización → aprobación → trabajo → completado → calificación → pago
retenido/liberado; rutas alternas (rechazo y cancelación); y los intentos que **deben
fallar**: cliente saltándose la cotización, técnico aprobando su propia cotización,
usuario viendo pedidos ajenos, intento de ascenderse a admin, calificaciones
duplicadas o de pedidos no completados. Termina con un resumen y código 0/1.

```bat
npm run test:sql
```

Valida el script SQL en PostgreSQL embebido (PGlite): RLS, guardianes de transición,
cotización íntegra, pagos y las 3 vistas de KPIs. No necesita configurar nada.

## Paso 6 · Desplegar en Render (URL pública)

1. Sube el proyecto a un repositorio de **GitHub** (sin el `.env` — está en
   `.gitignore`):

```bat
git init
git add .
git commit -m "TecLlega MVP"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/tecllega.git
git push -u origin main
```

2. En <https://render.com> → **New +** → **Web Service** → conecta tu GitHub →
   elige el repositorio `tecllega`.
3. Configuración:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
4. **Environment Variables** → agrega las mismas del `.env`
   (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE`,
   `ORIGENES_PERMITIDOS=https://TU-URL.onrender.com`,
   `APP_URL_PUBLICA=https://TU-URL.onrender.com`, `DEMO_MODE=1`).
5. **Create Web Service** → espera el build (~3-5 min) → tu URL será
   `https://tecllega-xxxx.onrender.com`.
6. Prueba `https://TU-URL.onrender.com/salud` → `"base_datos":"conectada"`.

> Render Free "duerme" tras 15 min de inactividad y tarda ~50 s en el primer
> arranque (el primer visitante espera). El ping del paso 7 lo evita.

## Paso 7 · Ping para que Supabase no se pause

Los proyectos gratis de Supabase se pausan tras ~1 semana de inactividad; Render
Free apaga el servicio tras 15 min sin tráfico. Un ping cada 5-10 minutos a tu
`/salud` mantiene todo vivo:

1. Crea cuenta gratis en **cron-job.org** → **Create cronjob**:
   - URL: `https://TU-URL.onrender.com/salud`
   - Intervalo: **every 5 minutes**
   - Notificaciones: si falla, te avisa por correo (servirá de alarma).
2. También puedes usar UptimeRobot (HTTP monitor cada 5 min, gratis).
3. Verifica en Supabase → **Reports** que hay actividad continua.

**Plan de contingencia para la feria** (detalle completo en `docs/evidencias_tec_llega.docx`):
si en plena demo la nube falla, cambia a `MODO_LOCAL=1` en la laptop y sirves la demo
desde `localhost` con un hotspot; el QR alternativo apunta a la IP local de la laptop.

## Paso 8 · QR para la feria

```bat
npm run qr
```

- Si ya definiste `APP_URL_PUBLICA` en `.env`, genera `docs/qr_feria.png` listo
  para imprimir. También acepta la URL directa:

```bat
npm run qr -- https://tecllega-xxxx.onrender.com
```

Imprime el PNG a mínimo 4×4 cm y pruébalo con 2-3 celulares antes de la feria.

## Paso 9 · Modo feria (demo)

Con `DEMO_MODE=1`:

1. En **Ingresar** aparece el bloque **"Modo feria: cambia de rol sin contraseñas"**
   con 4 botones: Cliente · Técnico 1 · Técnico 2 · Admin (cuentas
   `cliente.demo@tecllega.app`, `tecnico1.demo@tecllega.app`,
   `tecnico2.demo@tecllega.app`, `admin.demo@tecllega.app`, todas con clave
   `Demo1234`). **Para producción, pon `DEMO_MODE=0`** y esas rutas se apagan.
2. Primera vez: entra como **Admin** → botón **"Cargar datos de demostración"** →
   crea 7 pedidos en distintos estados, 2 técnicos verificados con calificaciones
   y pagos con tiempos relativos a "ahora" (los KPIs se ven vivos).
   **"Reiniciar demo"** borra y siembra de nuevo con fechas frescas.
3. Secuencia recomendada en el escenario:
   - Proyector: `https://TU-URL/proyeccion.html` (texto grande, se actualiza solo cada 3 s).
   - El público escanea el QR → registra su cuenta → pide un servicio.
   - Admin asigna técnico → el celular del cliente lo muestra **sin recargar**
     (consulta automática cada 5 s).
   - Técnico confirma cita → diagnostica → envía cotización → el cliente aprueba
     → en trabajo → completado → pago liberado → calificación con estrellas.

## Arquitectura y decisiones importantes

- **Node.js + Express** sirve la interfaz y la API REST. Sin frameworks pesados en
  el frontend (HTML/CSS/JS puro) para cargar rápido en celular con QR.
- **Supabase (PostgreSQL + Auth)** guarda TODO. El servidor crea **un cliente de
  Supabase por petición** con el JWT del usuario → Row Level Security se aplica
  SIEMPRE, incluso si alguien manipula la API.
- **Las reglas de negocio viven en la base** (triggers): transiciones de estado por
  rol, cotización con total validado, pagos retenidos/liberados, protección del rol.
  Ni el cliente ni el frontend pueden decidir precios ni saltarse pasos: si lo
  intentan, la base lo rechaza con mensajes claros en español.
- **La seguridad vive en RLS**: cliente ve solo sus pedidos, técnico solo los suyos,
  admin todo. El `service_role` solo se usa en el servidor para tareas admin
  (crear cuentas demo/técnicos). Nunca llega al navegador.
- **El rol nunca lo elige el usuario**: todo registro crea "cliente". El ascenso a
  técnico/admin solo lo puede hacer el servidor con `service_role`.
- **Actualización casi en vivo por consulta cada 5 s** (3 s en la proyección):
  simple, funciona en Render Free y no requiere conexiones extras. (Mejora futura:
  Supabase Realtime por websocket.)
- **Modo local de desarrollo** (`MODO_LOCAL=1`): PostgreSQL embebido con el MISMO
  SQL para ensayar sin conexión. Respaldado como plan de contingencia de la feria.
- **Tipografía Play** y paleta de la marca (`#E71017`, `#490001`, `#180002`,
  `#B7B7B7`, `#FAFAFA`), diseño oscuro y sobrio, con la **línea de progreso por
  pedido** como elemento distintivo de "cómo llega el técnico".

## Seguridad implementada

- Contraseñas gestionadas por **Supabase Auth** (la app nunca las ve ni las guarda).
- **RLS activo en todas las tablas** + políticas por rol (verificado por las pruebas).
- El **precio y el estado nunca los decide el cliente**: triggers en la base.
- Validación y saneamiento de entradas en el servidor (`server/validaciones.js`)
  **y de nuevo en la base** (checks + guardianes).
- **Escape de HTML** de todo dato de usuario al mostrarlo (`esc()` en `comun.js`) →
  sin XSS. CSP de helmet bloquea scripts externos.
- **Cabeceras de seguridad** con `helmet` y **CORS restringido** por `.env`.
- **Límite de intentos en login** (20 por IP cada 15 min, configurable) y límite
  general por IP para la API.
- **Sin secretos en el repositorio**: `.env` en `.gitignore`; `.env.example` como
  plantilla. El `service_role` jamás se sirve al navegador.

## Estructura de carpetas

```
tecllega/
├─ server/            # Express + Supabase
│  ├─ index.js        # punto de entrada
│  ├─ app.js          # seguridad, rutas, estáticos
│  ├─ config.js       # lee el .env
│  ├─ supabase.js     # cliente por petición / service_role
│  ├─ auth.js         # middleware de sesión y roles
│  ├─ validaciones.js # saneamiento y validación
│  ├─ modo_local.js   # PostgreSQL embebido (solo desarrollo)
│  └─ rutas/          # auth, pedidos, kpis, tecnicos, demo, públicas
├─ public/            # interfaz (HTML/CSS/JS puro)
│  ├─ index.html      # landing + catálogo
│  ├─ ingresar.html   # login/registro + selector demo
│  ├─ cliente.html · tecnico.html · admin.html · proyeccion.html
│  └─ css/ · js/ · assets/
├─ sql/tecllega_supabase.sql   # TODO el esquema + reglas + RLS + KPIs
├─ tests/             # pruebas E2E (flujo completo) y pruebas del SQL
├─ docs/              # evidencias para la tarea + QR
├─ scripts/           # generar QR
├─ .env.example       # plantilla de configuración
└─ package.json       # scripts npm: start · dev · test · test:sql · qr
```

## Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `/salud` dice "sin conexión" | `.env` mal copiado o proyecto Supabase pausado | Revisa URL/keys en Settings → API; si estaba pausado, abre el proyecto para despertarlo. |
| "No pudimos conectar con Supabase…" en pantalla | Internet del evento o Supabase caído | Usa el plan de contingencia: `MODO_LOCAL=1` + hotspot. |
| El registro dice "revisa tu correo" | "Confirm email" activo en Supabase | Desactívalo en Authentication → Settings (paso 1.5). |
| `npm test` falla con "No se pudo conectar" | Servidor apagado | Primero `npm start` en otra ventana. |
| 429 "Demasiadas peticiones" | Límite por IP alcanzado (feria, mismo wifi) | Sube `LOGIN_MAX_INTENTOS` y avisa al equipo; espera 1 min. |
| El QR no abre en el celular | URL mal escrita en el QR | Vuelve a generar: `npm run qr -- https://TU-URL.onrender.com` |
| La primera carga tarda ~50 s | Render Free "despertando" | El ping cada 5 min lo mantiene despierto (paso 7). |
| Cambios del técnico no se ven en el cliente | La ventana dejó de refrescar (pestaña oculta) | La consulta corre cada 5 s mientras la pestaña esté visible; reabrirla refresca al instante. |

---

Hecho por estudiantes de la Universidad Gerardo Barrios para la asignatura de
Emprendimiento · TecLlega, San Miguel, El Salvador · Pagos simulados para la demo.
