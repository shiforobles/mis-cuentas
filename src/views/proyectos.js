/**
 * MIS CUENTAS — Proyectos y viajes
 *
 * Lista de proyectos (viaje a Chile, mudanza, equipar el consultorio…) con lo
 * gastado contra su presupuesto, y el detalle de cada uno: por rubro, por
 * ítem y los movimientos. Los gastos se etiquetan al cargarlos; si el
 * proyecto tiene fechas, lo que cargues en esas fechas se propone solo.
 */

import { dbGet, dbGetAll } from '../db/database.js';
import { getDolarCCL } from '../services/dollar.js';
import { getProyectos, saveProyecto, calcResumenProyecto } from '../services/projects.js';
import { buildItemInfo } from '../services/tx-helpers.js';
import { formatARS, formatUSD, formatPercent, parseNumber } from '../utils/format.js';
import { CATEGORIAS_EGRESO } from '../utils/constants.js';
import { labelMesKey, toLocalDate } from '../utils/dates.js';
import { $, showToast, escapeHtml } from '../utils/helpers.js';
import { navigate } from '../router.js';

export async function renderProyectos(proyectoId) {
  const main = document.getElementById('app-main');
  const config = await dbGet('config', 'global');
  const categorias = (config?.categorias?.length ? config.categorias : CATEGORIAS_EGRESO).map(c => ({ ...c, id: Number(c.id) }));
  const proyectos = await getProyectos();
  const [txs, months] = await Promise.all([dbGetAll('transactions'), dbGetAll('months')]);
  const itemInfo = buildItemInfo(months);

  // CCL por mes (con caché) para pasar a USD
  const cache = new Map();
  const mesesUsados = [...new Set(txs.filter(t => t.proyectoId).map(t => t.mesId))];
  await Promise.all(mesesUsados.map(async k => cache.set(k, await getDolarCCL(k))));
  const dolarDeMes = (k) => cache.get(k) || 0;

  const resumenes = proyectos.map(p => ({ p, r: calcResumenProyecto(p, txs, itemInfo, dolarDeMes, categorias) }));
  const elegido = proyectoId ? resumenes.find(x => x.p.id === proyectoId) : null;

  main.innerHTML = `
    <div class="dashboard-view fade-in">
      <div class="dashboard-header" style="display:flex;align-items:center;justify-content:space-between;gap:var(--space-2)">
        <h1 class="dashboard-title">🧳 Proyectos y viajes</h1>
        ${elegido ? '<button class="btn btn--ghost btn--sm" id="btn-proy-volver">⬅ Todos</button>' : '<button class="btn btn--primary btn--sm" id="btn-proy-nuevo">+ Nuevo</button>'}
      </div>
      <div id="proy-form"></div>
      ${elegido ? renderDetalle(elegido.p, elegido.r) : renderLista(resumenes)}
    </div>`;

  $('#btn-proy-volver')?.addEventListener('click', () => navigate('proyectos'));
  $('#btn-proy-nuevo')?.addEventListener('click', () => renderForm(null));
  document.querySelectorAll('[data-proy]').forEach(el => el.addEventListener('click', () => navigate('proyectos', el.dataset.proy)));
  $('#btn-proy-editar')?.addEventListener('click', () => renderForm(elegido.p));
  $('#btn-proy-archivar')?.addEventListener('click', async () => {
    await saveProyecto({ ...elegido.p, activo: !(elegido.p.activo !== false) });
    showToast(elegido.p.activo !== false ? 'Proyecto archivado' : 'Proyecto reactivado', 'success');
    renderProyectos(elegido.p.id);
  });
}

function barra(r) {
  if (!r.presupuesto) return '';
  const pct = Math.min(100, r.pctUsado);
  const col = r.pctUsado > 100 ? 'var(--color-danger)' : r.pctUsado > 85 ? 'var(--color-warning, #d97706)' : 'var(--color-success)';
  return `<div style="height:8px;background:var(--color-border);border-radius:4px;overflow:hidden;margin-top:var(--space-2)"><div style="height:100%;width:${pct}%;background:${col}"></div></div>
    <div style="display:flex;justify-content:space-between;font-size:var(--font-size-xs);margin-top:4px" class="text-muted">
      <span>${formatPercent(r.pctUsado, 0)} de ${formatARS(r.presupuesto)}</span>
      <span style="color:${r.restante < 0 ? 'var(--color-danger-text)' : 'inherit'}">${r.restante < 0 ? 'Te pasaste ' + formatARS(-r.restante) : 'Quedan ' + formatARS(r.restante)}</span>
    </div>`;
}

function fechas(p) {
  if (!p.desde || !p.hasta) return '';
  const f = (d) => toLocalDate(d).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  return `${f(p.desde)} → ${f(p.hasta)}`;
}

function renderLista(resumenes) {
  if (!resumenes.length) {
    return `<div class="card section">
      <p style="margin-top:0">Un proyecto junta gastos de distintos rubros con un presupuesto propio: un viaje, la mudanza, equipar el consultorio.</p>
      <ul class="text-muted" style="font-size:var(--font-size-sm);padding-left:18px">
        <li>Cada gasto sigue contando en su rubro (el pasaje en Transporte, la cena en Bienestar).</li>
        <li>Si le ponés fechas, lo que cargues esos días se etiqueta solo.</li>
        <li>Podés etiquetar o cambiar después desde el detalle de cada ítem del mes.</li>
      </ul>
      <p style="margin-bottom:0">Tocá <b>+ Nuevo</b> para crear el primero.</p>
    </div>`;
  }
  const activos = resumenes.filter(x => x.p.activo !== false);
  const archivados = resumenes.filter(x => x.p.activo === false);
  const card = ({ p, r }) => `
    <div class="card card--interactive section" data-proy="${p.id}" style="cursor:pointer">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:var(--space-2)">
        <div style="font-weight:700">${p.icon || '🧳'} ${escapeHtml(p.nombre)}</div>
        <div style="text-align:right"><b>${formatARS(r.totalARS)}</b><div class="text-muted" style="font-size:var(--font-size-xs)">${formatUSD(r.totalUSD, false)}</div></div>
      </div>
      <div class="text-muted" style="font-size:var(--font-size-xs)">${[fechas(p), `${r.cantidad} ${r.cantidad === 1 ? 'movimiento' : 'movimientos'}`].filter(Boolean).join(' · ')}</div>
      ${barra(r)}
    </div>`;
  return `${activos.map(card).join('')}
    ${archivados.length ? `<details class="section"><summary style="cursor:pointer">Archivados (${archivados.length})</summary>${archivados.map(card).join('')}</details>` : ''}`;
}

function renderDetalle(p, r) {
  return `
    <div class="card card--accent section">
      <div style="display:flex;justify-content:space-between;align-items:baseline">
        <div style="font-size:var(--font-size-xl);font-weight:800">${p.icon || '🧳'} ${escapeHtml(p.nombre)}</div>
        <div class="text-muted" style="font-size:var(--font-size-xs)">${fechas(p)}${p.activo === false ? ' · archivado' : ''}</div>
      </div>
      <div style="font-size:var(--font-size-2xl);font-weight:800;margin-top:var(--space-2)">${formatARS(r.totalARS)}</div>
      <div class="text-muted">${formatUSD(r.totalUSD, false)} · ${r.cantidad} ${r.cantidad === 1 ? 'movimiento' : 'movimientos'}</div>
      ${barra(r)}
      <div style="display:flex;gap:var(--space-2);margin-top:var(--space-3)">
        <button class="btn btn--secondary btn--sm" id="btn-proy-editar">✏️ Editar</button>
        <button class="btn btn--ghost btn--sm" id="btn-proy-archivar">${p.activo === false ? '↩ Reactivar' : '📦 Archivar'}</button>
      </div>
    </div>
    ${r.cantidad ? `
    <div class="card section">
      <h3 class="card__title"><span class="card__title-icon">🧾</span> Por rubro</h3>
      ${r.porCategoria.map(c => `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--color-border)"><span>${c.icon} ${escapeHtml(c.nombre)}</span><span>${formatARS(c.total)} <span class="text-muted" style="font-size:var(--font-size-xs)">${formatPercent((c.total / r.totalARS) * 100, 0)}</span></span></div>`).join('')}
    </div>
    <div class="card section">
      <h3 class="card__title"><span class="card__title-icon">📋</span> Movimientos</h3>
      <div style="overflow-x:auto"><table class="data-table">
        <thead><tr><th>Fecha</th><th>Ítem</th><th>Nota</th><th class="text-right">Monto</th></tr></thead>
        <tbody>${r.movimientos.map(t => `<tr>
          <td class="text-muted" style="font-size:var(--font-size-xs)">${new Date(t.date).toLocaleDateString('es-AR')}</td>
          <td><a href="#/mes/${t.mesId.split('-')[0]}" title="${labelMesKey(t.mesId)}">${escapeHtml(t.descripcion)}</a></td>
          <td>${escapeHtml(t.note || '—')}</td>
          <td class="text-right">${formatARS(t.amount)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>` : `<div class="card section text-muted">Todavía no hay gastos en este proyecto. Al cargar un gasto vas a ver la opción “¿Es parte de un proyecto o viaje?”.</div>`}`;
}

function renderForm(p) {
  const wrap = $('#proy-form');
  if (!wrap) return;
  const iconos = ['🧳', '✈️', '🏠', '🩺', '🎓', '🚗', '🎉', '🛠️'];
  wrap.innerHTML = `
    <div class="card section" style="border:1px solid var(--color-primary)">
      <div style="font-weight:600;margin-bottom:var(--space-2)">${p ? 'Editar proyecto' : 'Nuevo proyecto'}</div>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:var(--space-2);align-items:center">
        <select id="pf-icon" class="form-field__input">${iconos.map(i => `<option ${p?.icon === i ? 'selected' : ''}>${i}</option>`).join('')}</select>
        <input id="pf-nombre" class="form-field__input" placeholder="Nombre (ej: Viaje a Iquique)" value="${escapeHtml(p?.nombre || '')}">
        <label style="font-size:var(--font-size-xs)">Presupuesto</label>
        <input id="pf-presu" class="form-field__input" inputmode="numeric" placeholder="$ (opcional)" value="${p?.presupuesto ? new Intl.NumberFormat('es-AR').format(p.presupuesto) : ''}">
        <label style="font-size:var(--font-size-xs)">Desde</label>
        <input id="pf-desde" type="date" class="form-field__input" value="${p?.desde || ''}">
        <label style="font-size:var(--font-size-xs)">Hasta</label>
        <input id="pf-hasta" type="date" class="form-field__input" value="${p?.hasta || ''}">
      </div>
      <p class="text-muted" style="font-size:var(--font-size-xs)">Con fechas, los gastos que cargues esos días se proponen en este proyecto.</p>
      <div style="display:flex;gap:var(--space-2);justify-content:flex-end">
        <button class="btn btn--ghost btn--sm" id="pf-cancel">Cancelar</button>
        <button class="btn btn--primary btn--sm" id="pf-save">Guardar</button>
      </div>
    </div>`;
  $('#pf-presu').addEventListener('input', (e) => {
    const raw = e.target.value.replace(/\D/g, '');
    e.target.value = raw ? new Intl.NumberFormat('es-AR').format(Number(raw)) : '';
  });
  $('#pf-cancel').addEventListener('click', () => { wrap.innerHTML = ''; });
  $('#pf-save').addEventListener('click', async () => {
    const nombre = $('#pf-nombre').value.trim();
    if (!nombre) { showToast('Poné un nombre', 'warning'); return; }
    const desde = $('#pf-desde').value || null;
    const hasta = $('#pf-hasta').value || null;
    if (desde && hasta && hasta < desde) { showToast('La fecha "hasta" es anterior a "desde"', 'warning'); return; }
    const guardado = await saveProyecto({ ...(p || {}), nombre, icon: $('#pf-icon').value, presupuesto: parseNumber($('#pf-presu').value), desde, hasta });
    showToast('Proyecto guardado', 'success');
    navigate('proyectos', guardado.id);
    if (p) renderProyectos(guardado.id);
  });
}
