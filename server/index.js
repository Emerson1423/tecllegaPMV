/**
 * TecLlega · Punto de entrada del servidor.
 * "Tu técnico llega. Tu problema se va."
 */
'use strict';

const config = require('./config');
const supabase = require('./supabase');
const { crearApp } = require('./app');

async function main() {
  console.log('\n TecLlega · técnicos a domicilio en San Miguel, El Salvador');
  console.log(' ---------------------------------------------------------');

  const modo = await supabase.arranque();

  if (modo === 'supabase') {
    if (!config.supabaseConfigurado) {
      console.log('  ! FALTA CONFIGURAR SUPABASE: copia .env.example a .env y llena');
      console.log('    SUPABASE_URL y SUPABASE_ANON_KEY (README, paso 3).');
      console.log('    El servidor arrancará igual y /salud mostrará "sin conexión".');
    } else {
      console.log('  · Supabase configurado (RLS activo por petición).');
    }
    if (!config.serviceRoleDisponible) {
      console.log('  · Sin SUPABASE_SERVICE_ROLE: el modo feria (sembrar demo) no podrá crear cuentas.');
    }
  }
  if (config.modoDemo) console.log('  · MODO FERIA activo (DEMO_MODE=1): cuentas demo y selector rápido.');

  const app = crearApp();
  const servidor = app.listen(config.puerto, () => {
    console.log(`  · Servidor listo en http://localhost:${config.puerto}`);
    console.log(`  · Salud: http://localhost:${config.puerto}/salud`);
    console.log(' ---------------------------------------------------------\n');
  });

  // Apagado amable (Ctrl+C / Render reinicios).
  const apagar = () => {
    console.log('\n  · Apagando TecLlega con calma...');
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', apagar);
  process.on('SIGTERM', apagar);
}

main().catch((e) => {
  console.error('No se pudo arrancar TecLlega:', e);
  process.exit(1);
});
