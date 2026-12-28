/**
 * MIS CUENTAS — Resumen del año
 *
 * Una sola pantalla para cerrar el año con tus propios datos (todo se calcula
 * en el teléfono, nada sale de la app):
 *  - Cuánto entró, cuánto gastaste, cuánto ahorraste e invertiste (ARS y USD).
 *  - Mes por mes, mejor y peor mes, meses en rojo.
 *  - En qué se fue la plata y qué rubros subieron en dólares.
 *  - Qué ítems más cambiaron (en USD, para no confundir inflación con gasto).
 *  - Qué tan bien proyectás (proyectado vs real).
 *  - De dónde vino la plata (por fuente) y por mes trabajado vs cobrado.
 *  - Propuesta de presupuesto para el año que viene, aplicable en un toque.
 */

import { dbGet, dbGetAll, dbPut } from '../db/database.js';
import { seedYear } from '../db/seed.js';
import { getDolarCCL } from '../services/dollar.js';
import {
  calcResumenAnual, calcCategoriasAnual, calcItemsQueMasCambiaron, calcPrecisionPresupuesto,
  calcIngresosPorFuente, calcIngresosPorPeriodo, calcPropuestaPresupuesto, aplicarPropuesta, mesConDatos,
} from '../services/annual.js';
import { formatARS, formatUSD, formatPercent } from '../utils/format.js';
import { MESES, MESES_LABEL, MESES_SHORT, CATEGORIAS_EGRESO, mesKey } from '../utils/constants.js';
import { $, showToast, escapeHtml, generateId, confirmar } from '../utils/helpers.js';
import { navigate } from '../router.js';
import { percepcionesDelAño } from '../services/tarjeta.js';

let chart = null;

const pctTxt = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${formatPercent(v, 0)}`);
const color = (v, invert = false) => {
  if (v == null || Math.abs(v) < 0.5) return 'var(--color-text-muted)';
  const malo = invert ? v < 0 : v > 0;
  return malo ? 'var(--color-danger-text)' : 'var(--color-success-text)';
};

export async function renderAnual() {
  const main = document.getElementById('app-main');
  const config = await dbGet('config', 'global');
  const año = config?.año || new Date().getFullYear();
  const categorias = (config?.categorias?.length ? config.categorias : CATEGORIAS_EGRESO).map(c => ({ ...c, id: Number(c.id) }));

  const meses = await Promise.all(MESES.map(m => dbGet('months', mesKey(m, año))));
  const dolar = await Promise.all(MESES.map(m => getDolarCCL(mesKey(m, año))));
  const txs = await dbGetAll('transactions');

  const r = calcResumenAnual(meses, dolar);
  if (!r.mesesConDatos) {
    main.innerHTML = `<div class="empty-state"><div class="empty-state__icon">📭</div><div class="empty-state__text">Todavía no hay datos reales cargados en ${año}.</div></div>`;
    return;
  }
  const cats = calcCategoriasAnual(meses, dolar, categorias);
  const cambios = calcItemsQueMasCambiaron(meses, dolar);
  const precision = calcPrecisionPresupuesto(meses, categorias);
  const fuentes = calcIngresosPorFuente(meses, dolar);
  const periodo = calcIngresosPorPeriodo(txs, año);
  const propuesta = calcPropuestaPresupuesto(meses, 3);
  const t = r.totales;
  const idxConDatos = r.filas.filter(f => f.conDatos).map(f => f.idx);
  const rango = `${MESES_SHORT[idxConDatos[0]]}–${MESES_SHORT[idxConDatos[idxConDatos.length - 1]]}`;
  const catNombre = (id) => categorias.find(c => c.id === id);
  const percepciones = percepcionesDelAño(config?.resumenesTarjeta, año);

  main.innerHTML = `
    <div class="dashboard-view fade-in">
      <div class="dashboard-header" style="display:flex;align-items:center;justify-content:space-between;gap:var(--space-2)">
        <h1 class="dashboard-title">📅 Resumen ${año}</h1>
        <button class="btn btn--ghost btn--sm" id="btn-anual-dash">📊 Dashboard</button>
      </div>
      <p class="text-muted" style="font-size:var(--font-size-xs);margin:0 0 var(--space-4)">${r.mesesConDatos} meses con datos (${rango}). Los dólares se calculan al CCL de cada mes.</p>

      <div class="dashboard-grid">
        ${kpi('ENTRÓ', formatARS(t.ingresos), formatUSD(t.ingresosUSD, false), 'var(--color-success-text)')}
        ${kpi('GASTASTE', formatARS(t.gastos), formatUSD(t.gastosUSD, false), 'var(--color-danger-text)')}
        ${kpi('AHORRASTE', formatARS(t.ahorro), `${formatUSD(t.ahorroUSD, false)} · ${formatPercent(t.tasa, 0)} de lo que entró`, t.ahorro >= 0 ? 'var(--color-success-text)' : 'var(--color-danger-text)')}
        ${kpi('INVERTISTE', formatARS(t.capital), `${formatUSD(t.capitalUSD, false)} · ${formatPercent(t.ingresos > 0 ? (t.capital / t.ingresos) * 100 : 0, 0)} de lo que entró`, 'var(--color-info-text)')}
      </div>

      ${percepciones > 0 ? `<div class="card section" style="font-size:var(--font-size-sm)">
        💳 Percepciones del 30% por consumos en dólares pagados en pesos en ${año}: <b>${formatARS(percepciones)}</b>. No están contadas como gasto: se recuperan en ARCA o en Ganancias.
      </div>` : ''}

      <div class="card section">
        <h3 class="card__title"><span class="card__title-icon">📆</span> Mes por mes (USD)</h3>
        <div class="chart-container" style="height:260px"><canvas id="chart-anual"></canvas></div>
        <div style="display:flex;flex-wrap:wrap;gap:var(--space-3);margin-top:var(--space-3);font-size:var(--font-size-sm)">
          ${r.mejorMes ? `<span>🏆 Mejor mes: <b>${MESES_LABEL[r.mejorMes.idx]}</b> (ahorraste el ${formatPercent(r.mejorMes.tasa, 0)})</span>` : ''}
          ${r.peorMes ? `<span>🧯 Más ajustado: <b>${MESES_LABEL[r.peorMes.idx]}</b> (${formatPercent(r.peorMes.tasa, 0)})</span>` : ''}
          ${r.mesesEnRojo.length ? `<span style="color:var(--color-danger-text)">🔴 Gastaste más de lo que entró en ${r.mesesEnRojo.map(i => MESES_LABEL[i]).join(', ')}</span>` : '<span style="color:var(--color-success-text)">✅ Ningún mes en rojo</span>'}
        </div>
        <details style="margin-top:var(--space-3)">
          <summary style="cursor:pointer;font-size:var(--font-size-sm)">Ver la tabla</summary>
          <div style="overflow-x:auto"><table class="data-table" style="margin-top:var(--space-2)">
            <thead><tr><th>Mes</th><th class="text-right">Entró</th><th class="text-right">Gastos</th><th class="text-right">Ahorro</th><th class="text-right">%</th><th class="text-right">Ahorro USD</th></tr></thead>
            <tbody>
              ${r.filas.filter(f => f.conDatos).map(f => `<tr>
                <td><a href="#/mes/${MESES[f.idx]}">${MESES_SHORT[f.idx]}</a></td>
                <td class="text-right">${formatARS(f.ingresos)}</td>
                <td class="text-right">${formatARS(f.gastos)}</td>
                <td class="text-right" style="color:${f.ahorro >= 0 ? 'var(--color-success-text)' : 'var(--color-danger-text)'}">${formatARS(f.ahorro)}</td>
                <td class="text-right">${formatPercent(f.tasa, 0)}</td>
                <td class="text-right">${formatUSD(f.ahorroUSD, false)}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </details>
      </div>

      <div class="card section">
        <h3 class="card__title"><span class="card__title-icon">🧾</span> En qué se fue la plata</h3>
        <p class="text-muted" style="font-size:var(--font-size-xs);margin-top:0">“Variación” compara el promedio mensual en dólares de la segunda mitad de tus meses con el de la primera.</p>
        <div style="overflow-x:auto"><table class="data-table">
          <thead><tr><th>Rubro</th><th class="text-right">Total</th><th class="text-right">% de lo que entró</th><th class="text-right">Por mes (USD)</th><th class="text-right">Variación</th></tr></thead>
          <tbody>
            ${cats.map(c => `<tr>
              <td>${c.icon || ''} ${escapeHtml(c.nombre)}</td>
              <td class="text-right">${formatARS(c.totalARS)}</td>
              <td class="text-right">${formatPercent(c.pctIngresos, 1)}</td>
              <td class="text-right">${formatUSD(c.promedioMensualUSD, false)}</td>
              <td class="text-right" style="color:${color(c.variacionUSD)}">${pctTxt(c.variacionUSD)}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>
      </div>

      ${cambios.subas.length || cambios.bajas.length ? `
      <div class="card section">
        <h3 class="card__title"><span class="card__title-icon">🔎</span> Lo que más cambió (últimos 3 meses vs antes, en USD por mes)</h3>
        <div class="dashboard-grid">
          <div>
            <div style="font-weight:600;margin-bottom:var(--space-2);color:var(--color-danger-text)">⬆ Subió</div>
            ${cambios.subas.map(e => itemCambio(e, catNombre(e.categoryId))).join('') || '<div class="text-muted">Nada relevante</div>'}
          </div>
          <div>
            <div style="font-weight:600;margin-bottom:var(--space-2);color:var(--color-success-text)">⬇ Bajó</div>
            ${cambios.bajas.map(e => itemCambio(e, catNombre(e.categoryId))).join('') || '<div class="text-muted">Nada relevante</div>'}
          </div>
        </div>
      </div>` : ''}

      <div class="card section">
        <h3 class="card__title"><span class="card__title-icon">🎯</span> ¿Qué tan bien proyectaste?</h3>
        <p class="text-muted" style="font-size:var(--font-size-xs);margin-top:0">Proyectado contra real en los meses con datos. “Meses pasado” cuenta los meses en que lo real superó lo proyectado en más de 5%.</p>
        <div style="overflow-x:auto"><table class="data-table">
          <thead><tr><th>Rubro</th><th class="text-right">Proyectado</th><th class="text-right">Real</th><th class="text-right">Desvío</th><th class="text-right">Meses pasado</th></tr></thead>
          <tbody>
            ${precision.map(p => `<tr>
              <td>${p.icon || ''} ${escapeHtml(p.nombre)}</td>
              <td class="text-right">${formatARS(p.proyectado)}</td>
              <td class="text-right">${formatARS(p.real)}</td>
              <td class="text-right" style="color:${color(p.desvio)}">${p.proyectado > 0 ? pctTxt(p.desvio) : 'sin proyectar'}</td>
              <td class="text-right">${p.mesesExcedido} de ${p.meses}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>
      </div>

      <div class="card section">
        <h3 class="card__title"><span class="card__title-icon">💼</span> De dónde vino la plata</h3>
        ${fuentes.map(f => `
          <div style="margin-bottom:var(--space-2)">
            <div style="display:flex;justify-content:space-between;font-size:var(--font-size-sm)">
              <span>${escapeHtml(f.descripcion)} <span class="text-muted">· ${f.meses} ${f.meses === 1 ? 'mes' : 'meses'}</span></span>
              <span><b>${formatARS(f.totalARS)}</b> <span class="text-muted">${formatUSD(f.totalUSD, false)}</span></span>
            </div>
            <div style="height:6px;background:var(--color-border);border-radius:3px;overflow:hidden;margin-top:3px"><div style="height:100%;width:${Math.min(100, f.pct)}%;background:var(--color-success)"></div></div>
          </div>`).join('')}
        ${periodo.conPeriodo > 0 ? `
          <details style="margin-top:var(--space-3)">
            <summary style="cursor:pointer;font-size:var(--font-size-sm)">Por mes trabajado vs mes cobrado (${periodo.conPeriodo} cobros de otro mes)</summary>
            <div style="overflow-x:auto"><table class="data-table" style="margin-top:var(--space-2)">
              <thead><tr><th>Mes</th><th class="text-right">Trabajaste (lo que generó)</th><th class="text-right">Cobraste</th></tr></thead>
              <tbody>${MESES.map((m, i) => (periodo.porPeriodo[i] || periodo.porCobro[i]) ? `<tr><td>${MESES_SHORT[i]}</td><td class="text-right">${formatARS(periodo.porPeriodo[i])}</td><td class="text-right">${formatARS(periodo.porCobro[i])}</td></tr>` : '').join('')}</tbody>
            </table></div>
            <p class="text-muted" style="font-size:var(--font-size-xs)">Solo incluye los cobros cargados como movimientos (no los totales importados a mano).</p>
          </details>` : `<p class="text-muted" style="font-size:var(--font-size-xs);margin-bottom:0">Cuando cargues un cobro, podés indicar de qué mes es el trabajo; acá vas a ver cuánto generó cada mes trabajado aunque se cobre después.</p>`}
      </div>

      ${propuesta.length ? renderPropuesta(propuesta, año, categorias, idxConDatos) : ''}
    </div>
  `;

  $('#btn-anual-dash')?.addEventListener('click', () => navigate('dashboard'));
  bindPropuesta(propuesta, año, meses);
  dibujarGrafico(r);
}

function kpi(titulo, valor, sub, col) {
  return `<div class="section"><div class="card card--accent">
    <div style="font-size:var(--font-size-xs);color:var(--color-text-tertiary);margin-bottom:var(--space-1)">${titulo}</div>
    <div style="font-size:var(--font-size-2xl);font-weight:800;color:${col}">${valor}</div>
    <div style="font-size:var(--font-size-sm);color:var(--color-text-secondary);margin-top:2px">${sub}</div>
  </div></div>`;
}

function itemCambio(e, cat) {
  return `<div style="display:flex;justify-content:space-between;font-size:var(--font-size-sm);padding:4px 0;border-bottom:1px solid var(--color-border)">
    <span>${cat?.icon || ''} ${escapeHtml(e.descripcion)}</span>
    <span>${formatUSD(e.promAnteriorUSD, false)} → <b>${formatUSD(e.promRecienteUSD, false)}</b> <span style="color:${color(e.difUSD)}">${e.pct != null ? pctTxt(e.pct) : 'nuevo'}</span></span>
  </div>`;
}

function renderPropuesta(propuesta, año, categorias, idxConDatos) {
  const ult = idxConDatos.slice(-3).map(i => MESES_SHORT[i]).join(', ');
  const fila = (p, i) => {
    const cat = p.tipo === 'ingreso' ? { icon: '💰', nombre: 'Ingresos' } : categorias.find(c => c.id === p.categoryId);
    const dif = p.sugerido - p.actual;
    return `<tr>
      <td><input type="checkbox" class="prop-check" data-i="${i}" ${p.sugerido !== p.actual ? 'checked' : ''}></td>
      <td>${cat?.icon || ''} ${escapeHtml(p.descripcion)}</td>
      <td class="text-right text-muted">${formatARS(p.actual)}</td>
      <td class="text-right"><b>${formatARS(p.sugerido)}</b></td>
      <td class="text-right" style="color:${color(p.tipo === 'ingreso' ? -dif : dif)}">${dif === 0 ? '=' : (dif > 0 ? '+' : '') + formatARS(dif)}</td>
    </tr>`;
  };
  return `
    <div class="card section" id="card-propuesta">
      <h3 class="card__title"><span class="card__title-icon">🧭</span> Presupuesto para ${año + 1}</h3>
      <p class="text-muted" style="font-size:var(--font-size-xs);margin-top:0">Propuesta = lo que realmente gastaste o cobraste en promedio en tus últimos 3 meses (${ult}), redondeado a miles. Destildá lo que no quieras cambiar. No toca nada real: solo los proyectados de los meses de ${año + 1} que todavía no tienen movimientos.</p>
      <div style="overflow-x:auto;max-height:420px;overflow-y:auto"><table class="data-table">
        <thead><tr><th></th><th>Ítem</th><th class="text-right">Proyectado hoy</th><th class="text-right">Propuesto</th><th class="text-right">Dif.</th></tr></thead>
        <tbody>${propuesta.map(fila).join('')}</tbody>
      </table></div>
      <button class="btn btn--primary" id="btn-aplicar-propuesta" style="width:100%;margin-top:var(--space-3)">Usar como presupuesto de ${año + 1}</button>
    </div>`;
}

function bindPropuesta(propuesta, año) {
  const btn = $('#btn-aplicar-propuesta');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const elegidos = [...document.querySelectorAll('.prop-check')].filter(c => c.checked).map(c => propuesta[Number(c.dataset.i)]);
    if (!elegidos.length) { showToast('No elegiste ningún ítem', 'info'); return; }
    const sig = año + 1;
    if (!(await confirmar(`Se van a actualizar ${elegidos.length} proyectados en los meses de ${sig} que todavía no tienen movimientos. Lo real no se toca. ¿Seguimos?`, { ok: 'Aplicar' }))) return;
    btn.disabled = true;
    await seedYear(sig);
    let mesesTocados = 0;
    for (const m of MESES) {
      const key = mesKey(m, sig);
      const mes = await dbGet('months', key);
      if (!mes || mesConDatos(mes)) continue; // los meses ya empezados no se tocan
      const { actualizados, agregados } = aplicarPropuesta(mes, elegidos, generateId);
      if (actualizados || agregados) { await dbPut('months', mes); mesesTocados++; }
    }
    showToast(`✓ Presupuesto aplicado a ${mesesTocados} ${mesesTocados === 1 ? 'mes' : 'meses'} de ${sig}`, 'success');
    btn.textContent = `✓ Aplicado a ${sig}`;
  });
}

async function dibujarGrafico(r) {
  const ctx = document.getElementById('chart-anual')?.getContext('2d');
  if (!ctx) return;
  const { Chart, registerables } = await import('chart.js');
  Chart.register(...registerables);
  chart?.destroy?.();
  const css = getComputedStyle(document.documentElement);
  const fontColor = css.getPropertyValue('--color-text-secondary').trim() || '#94a3b8';
  const gridColor = css.getPropertyValue('--color-border').trim() || '#2d3a4f';
  const filas = r.filas.filter(f => f.conDatos);
  chart = new Chart(ctx, {
    data: {
      labels: filas.map(f => MESES_SHORT[f.idx]),
      datasets: [
        { type: 'bar', label: 'Entró', data: filas.map(f => Math.round(f.ingresosUSD)), backgroundColor: 'rgba(34,197,94,0.55)', borderRadius: 4 },
        { type: 'bar', label: 'Gastos', data: filas.map(f => Math.round(f.gastosUSD)), backgroundColor: 'rgba(239,68,68,0.55)', borderRadius: 4 },
        { type: 'line', label: 'Ahorro', data: filas.map(f => Math.round(f.ahorroUSD)), borderColor: '#60a5fa', backgroundColor: '#60a5fa', tension: 0.3, pointRadius: 3 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: fontColor } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: US$${c.parsed.y.toLocaleString('es-AR')}` } } },
      scales: {
        x: { ticks: { color: fontColor }, grid: { color: gridColor } },
        y: { ticks: { color: fontColor, callback: (v) => `US$${Number(v).toLocaleString('es-AR')}` }, grid: { color: gridColor } },
      },
    },
  });
}
