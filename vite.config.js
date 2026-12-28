import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';

// Versión visible en Config ("Versión a1b2c3d · 28/12/2026"): el commit del
// build y la fecha. Sirve para comprobar en el celular qué versión está.
function appVersion() {
  let sha = (process.env.GITHUB_SHA || '').slice(0, 7);
  if (!sha) {
    try { sha = execSync('git rev-parse --short HEAD').toString().trim(); } catch { sha = 'local'; }
  }
  const fecha = new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
  return `${sha} · ${fecha}`;
}

// Base path para GitHub Pages (repo "mis-cuentas" → shiforobles.github.io/mis-cuentas/).
// En dev (mode 'development') Vite sirve desde '/'; el subpath solo aplica al build.
export default defineConfig(({ mode }) => {
// Modo demo (npm run build:demo): datos ficticios, rutas relativas para poder
// servirla desde cualquier lado (la vista previa privada), sin service worker.
const DEMO = mode === 'demo';
const BASE = DEMO ? './' : (mode === 'production' ? '/mis-cuentas/' : '/');

return {
  base: BASE,
  plugins: [
    // En la demo: título y descripción propios de la vista previa.
    DEMO && {
      name: 'mis-cuentas-demo-html',
      transformIndexHtml(html) {
        return html
          .replace('<title>Mis Cuentas</title>', '<title>Mis Cuentas (demo)</title>\n  <meta name="claude:search" content="Vista previa de Mis Cuentas, una app de finanzas personales para el celular, con datos ficticios. Se cargan gastos e ingresos por mes, se ven tableros, un resumen anual y proyectos o viajes con presupuesto. Interfaz oscura tipo app móvil." />');
      },
    },
    VitePWA({
      disable: DEMO,
      // 'prompt': la versión nueva se descarga sola, pero se aplica recién
      // cuando tocás "Actualizar" en el aviso (ver src/pwa-update.js). Así no
      // cambia de golpe mientras estás cargando un gasto.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        name: 'Mis Cuentas — Finanzas Personales',
        short_name: 'Mis Cuentas',
        description: 'App de finanzas personales. Controlá tus ingresos, egresos e inversiones.',
        theme_color: '#0a0f1c',
        background_color: '#0a0f1c',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'es-AR',
        start_url: BASE,
        scope: BASE,
        icons: [
          { src: `${BASE}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ],
        shortcuts: [
          { name: '+ Gasto', short_name: 'Gasto', url: `${BASE}#/quick-add?tipo=gasto`, icons: [{ src: `${BASE}icons/icon-192.png`, sizes: '192x192' }] },
          { name: '+ Ingreso', short_name: 'Ingreso', url: `${BASE}#/quick-add?tipo=ingreso`, icons: [{ src: `${BASE}icons/icon-192.png`, sizes: '192x192' }] }
        ],
        categories: ['finance', 'productivity']
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        cleanupOutdatedCaches: true,
      },
      devOptions: {
        enabled: false
      }
    })
  ],
  build: DEMO ? { outDir: 'dist-demo' } : {},
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  server: {
    port: 5174,
    host: true
  }
};
});
