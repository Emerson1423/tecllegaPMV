/**
 * TecLlega · Generador del código QR para la feria.
 *
 * Uso:
 *   npm run qr                                  → usa APP_URL_PUBLICA del .env
 *   npm run qr -- https://tecllega-xxxx.onrender.com   → usa la URL indicada
 *
 * Guarda el PNG en docs/qr_feria.png listo para imprimir (mínimo 4×4 cm).
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
require('dotenv').config();
const QRCode = require('qrcode');

const urlArg = process.argv[2];
const url = (urlArg || process.env.APP_URL_PUBLICA || '').trim();

if (!url) {
  console.error('\nTecLlega · QR\n-------------');
  console.error('Falta la URL pública. Dos opciones:');
  console.error('  1) Define APP_URL_PUBLICA en tu .env y corre: npm run qr');
  console.error('  2) Pásala directo:  npm run qr -- https://tu-url.onrender.com\n');
  process.exit(1);
}

const salida = path.join(__dirname, '..', 'docs', 'qr_feria.png');

QRCode.toFile(
  salida,
  url,
  {
    width: 900,                       // alta resolución para imprimir
    margin: 3,
    color: { dark: '#180002', light: '#FAFAFA' }, // colores de la marca
    errorCorrectionLevel: 'M',
  },
  (err) => {
    if (err) {
      console.error('No se pudo generar el QR:', err.message);
      process.exit(1);
    }
    console.log('\nTecLlega · QR listo');
    console.log(`  URL:  ${url}`);
    console.log(`  PNG:  ${salida}`);
    console.log('  Imprime en mínimo 4×4 cm y pruébalo con 2-3 celulares antes de la feria.\n');
  }
);
