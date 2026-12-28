/**
 * MIS CUENTAS — Aviso de versión nueva
 *
 * Cuando se publica un cambio (push a main → GitHub Pages), la app instalada
 * en el teléfono descarga la versión nueva en segundo plano y, en vez de
 * cambiarla de golpe mientras estás cargando algo, muestra un aviso:
 * "Hay una versión nueva · Actualizar". Al tocarlo se recarga con la nueva.
 *
 * Además de al abrir la app, busca versiones nuevas cada vez que la app vuelve
 * a primer plano y cada una hora (en el celular la app suele quedar abierta
 * en segundo plano días enteros).
 */

import { registerSW } from 'virtual:pwa-register';

const UNA_HORA = 60 * 60 * 1000;

export function initPwaUpdate() {
  if (!('serviceWorker' in navigator)) return;

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      mostrarAviso(() => updateSW(true));
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const buscar = () => {
        if (navigator.onLine === false) return;
        registration.update().catch(() => { /* sin red: se reintenta después */ });
      };
      setInterval(buscar, UNA_HORA);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') buscar();
      });
    },
  });
}

function mostrarAviso(onActualizar) {
  if (document.getElementById('pwa-update-banner')) return;
  const el = document.createElement('div');
  el.id = 'pwa-update-banner';
  el.className = 'pwa-update-banner';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <span>✨ Hay una versión nueva de Mis Cuentas</span>
    <button type="button" class="btn btn--primary btn--sm" id="pwa-update-btn">Actualizar</button>
    <button type="button" class="pwa-update-banner__close" id="pwa-update-later" aria-label="Más tarde">✕</button>
  `;
  document.body.appendChild(el);
  el.querySelector('#pwa-update-btn').addEventListener('click', () => {
    el.querySelector('#pwa-update-btn').textContent = 'Actualizando…';
    onActualizar();
  });
  el.querySelector('#pwa-update-later').addEventListener('click', () => el.remove());
}
