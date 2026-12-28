/**
 * MIS CUENTAS — Vista Mensual (Presupuesto del Mes)
 * Contiene: selector de meses, toggle proy/real, ingresos, egresos,
 * distribución ideal, resultado, copiar mes anterior, toggle recurrentes.
 */

import { dbGet, dbPut, dbGetAll, dbDelete, dbGetTransactionsByMonth } from '../db/database.js';
import { getDolarCCL, setDolarManualForMonth, getMonthDolarInfo } from '../services/dollar.js';
import {
  calcTotalIngresos, calcTotalEgresos, calcSubtotalCategoria,
  calcRestante, calcIngresosUSD, calcDistribucionIdeal, calcTotalHoras,
  calcTotalMovimientosCapital, calcTotalPagosTarjeta, calcConsumosTarjeta
} from '../services/calculations.js';
import { getTransactionsForItem, deleteTransaction, saveTransaction, findDuplicatesFor } from '../services/transactions.js';
import { pendienteDeItem, defaultPeriodo, buildItemInfo } from '../services/tx-helpers.js';
import { getProyectos } from '../services/projects.js';
import { monthRange, defaultDateForMonth, toDateInputValue, dateInputToISO, shiftMesKey, labelMesKey } from '../utils/dates.js';
import { formatARS, formatUSD, formatPercent, formatHours, parseNumber, parseHours } from '../utils/format.js';
import { MESES, MESES_LABEL, MESES_SHORT, CATEGORIAS_EGRESO, MEDIOS_PAGO, mesKey } from '../utils/constants.js';
import { $, $$, createElement, debounce, generateId, showToast, clearElement, escapeHtml, confirmar } from '../utils/helpers.js';
import { navigate } from '../router.js';

let currentMonth = null; // mesId sin año (ej: 'mayo')
let currentMonthKey = null; // mesKey con año (ej: 'mayo-2026')
let currentAño = 2026;
let monthData = null;
let configData = null;
let dolarCCL = 0;
let dolarInfo = null; // { valor, fuente:'manual'|'promedio'|'estimado', dias }
// Modo de la vista. Se recuerda entre recargas (localStorage) y arranca en
// 'real' para que los gastos cargados se vean de inmediato en los totales
// (en 'proyectado' el total no refleja lo real y parece que "no suma").
let viewMode = readViewMode(); // 'proyectado' | 'real'

function readViewMode() {
  try {
    const v = localStorage.getItem('misCuentas.viewMode');
    return v === 'proyectado' || v === 'real' ? v : 'real';
  } catch {
    return 'real';
  }
}

// Debounced save
const debouncedSave = debounce(saveMonthData, 500);

/**
 * Renderiza la vista mensual completa.
 * @param {string} mesId - ID del mes (ej: 'enero')
 */
export async function renderMonthlyView(mesId) {
  currentMonth = mesId;
  const main = document.getElementById('app-main');
  
  // Cargar datos
  configData = await dbGet('config', 'global');
  currentAño = configData?.año || 2026;
  currentMonthKey = mesKey(mesId, currentAño);
  
  monthData = await dbGet('months', currentMonthKey);
  dolarCCL = await getDolarCCL(currentMonthKey);
  dolarInfo = await getMonthDolarInfo(currentMonthKey);
  
  if (!monthData) {
    main.innerHTML = `<div class="empty-state">
      <div class="empty-state__icon">📭</div>
      <div class="empty-state__text">No hay datos para este mes.</div>
    </div>`;
    return;
  }
  
  const mesIndex = MESES.indexOf(mesId);
  const mesLabel = MESES_LABEL[mesIndex];
  
  main.innerHTML = `
    <div class="monthly-view fade-in">
      <!-- Header del mes -->
      <div class="monthly-header">
        <div class="monthly-header__top">
          <h1 class="monthly-title">
            <span class="monthly-title__month">${mesLabel}</span>
            <span class="monthly-title__year">${currentAño}</span>
          </h1>
          <div style="display:flex;gap:var(--space-2);align-items:center">
            <button class="btn btn--ghost btn--sm" id="btn-copy-month" title="Copiar desde otro mes">📋</button>
            <div class="toggle-group" id="toggle-mode">
              <button class="toggle-group__btn ${viewMode === 'proyectado' ? 'toggle-group__btn--active' : ''}" data-mode="proyectado">
                Proyectado
              </button>
              <button class="toggle-group__btn ${viewMode === 'real' ? 'toggle-group__btn--active' : ''}" data-mode="real">
                Real
              </button>
            </div>
          </div>
        </div>
        <!-- Tabs de meses -->
        <div class="month-tabs" id="month-tabs"></div>
      </div>
      
      <!-- Resultado del mes (arriba para visibilidad) -->
      <div class="section" id="section-result"></div>
      
      <!-- Ingresos -->
      <div class="section" id="section-ingresos"></div>
      
      <!-- Egresos -->
      <div class="section" id="section-egresos"></div>
      
      <!-- Distribución Ideal -->
      <div class="section" id="section-distribucion"></div>
    </div>
  `;
  
  // Renderizar sub-componentes
  renderMonthTabs(mesId);
  renderToggle();
  renderResult();
  renderIngresos();
  renderEgresos();
  renderDistribucion();
  
  // Bind copy month button (F1)
  $('#btn-copy-month')?.addEventListener('click', openCopyMonthModal);
}

// ─── COPY MONTH MODAL (F1) ─────────────────────────────
async function openCopyMonthModal() {
  const existingModal = document.getElementById('copy-month-modal');
  if (existingModal) existingModal.remove();
  
  const modal = createElement('div', {
    id: 'copy-month-modal',
    className: 'modal fade-in',
  });
  
  const currentIdx = MESES.indexOf(currentMonth);
  const defaultSource = currentIdx > 0 ? currentIdx - 1 : 11;
  
  modal.innerHTML = `
    <div class="modal__content" style="max-width:400px;width:95%">
      <div class="modal__header">
        <h3 class="modal__title">📋 Copiar desde otro mes</h3>
        <button class="modal__close" id="btn-close-copy">✕</button>
      </div>
      <div class="modal__body">
        <div class="form-field" style="margin-bottom:var(--space-4)">
          <label class="form-field__label">Mes origen</label>
          <select class="form-field__input" id="copy-source-month">
            ${MESES.map((m, i) => `<option value="${m}" ${i === defaultSource ? 'selected' : ''}>${MESES_LABEL[i]}</option>`).join('')}
          </select>
        </div>
        <div class="form-field" style="margin-bottom:var(--space-4)">
          <label class="form-field__label">¿Qué copiar?</label>
          <div style="display:flex;flex-direction:column;gap:var(--space-2)">
            <label style="display:flex;align-items:center;gap:var(--space-2);cursor:pointer">
              <input type="radio" name="copy-mode" value="structure" checked> Solo estructura (descripciones)
            </label>
            <label style="display:flex;align-items:center;gap:var(--space-2);cursor:pointer">
              <input type="radio" name="copy-mode" value="projected"> Estructura + proyectados
            </label>
            <label style="display:flex;align-items:center;gap:var(--space-2);cursor:pointer">
              <input type="radio" name="copy-mode" value="reales"> Reales del origen → proyectado de este mes
            </label>
          </div>
        </div>
        <div class="form-field__hint" id="copy-mode-hint">Se agregarán los ítems que no existan. No se sobrescriben ítems existentes.</div>
      </div>
      <div class="modal__footer">
        <button class="btn btn--secondary" id="btn-cancel-copy">Cancelar</button>
        <button class="btn btn--primary" id="btn-confirm-copy">Copiar</button>
      </div>
    </div>
  `;
  
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  $('#btn-close-copy').addEventListener('click', () => modal.remove());
  $('#btn-cancel-copy').addEventListener('click', () => modal.remove());

  // El hint cambia según el modo: el modo "reales" SÍ pisa proyectados.
  modal.querySelectorAll('input[name="copy-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const hint = $('#copy-mode-hint');
      if (!hint) return;
      hint.textContent = radio.value === 'reales'
        ? 'El proyectado de cada ítem de este mes se reemplaza por el REAL del mes origen (los ítems que falten se agregan). Los reales de este mes no se tocan.'
        : 'Se agregarán los ítems que no existan. No se sobrescriben ítems existentes.';
    });
  });

  $('#btn-confirm-copy').addEventListener('click', async () => {
    const sourceMes = $('#copy-source-month').value;
    const mode = document.querySelector('input[name="copy-mode"]:checked').value;
    const sourceKey = mesKey(sourceMes, currentAño);
    const sourceData = await dbGet('months', sourceKey);

    if (!sourceData) {
      showToast('No hay datos en el mes origen', 'warning');
      return;
    }

    let added = 0;
    let updated = 0;
    // Valor proyectado que corresponde copiar según el modo elegido.
    const proyectadoDe = (srcItem) => {
      if (mode === 'projected') return srcItem.proyectado || 0;
      if (mode === 'reales') return srcItem.real || 0;
      return 0;
    };

    // Copiar ingresos
    for (const srcItem of sourceData.ingresos) {
      const existing = monthData.ingresos.find(i => i.descripcion.toLowerCase() === srcItem.descripcion.toLowerCase());
      if (existing) {
        // Modo "reales": actualizar el proyectado del ítem ya existente.
        if (mode === 'reales' && (srcItem.real || 0) > 0 && existing.proyectado !== srcItem.real) {
          existing.proyectado = srcItem.real;
          updated++;
        }
      } else {
        monthData.ingresos.push({
          id: generateId(),
          descripcion: srcItem.descripcion,
          proyectado: proyectadoDe(srcItem),
          real: 0,
          horasSemanales: srcItem.horasSemanales || '',
          horasMensuales: srcItem.horasMensuales || '',
          horasTotal: '',
        });
        added++;
      }
    }

    // Copiar egresos
    for (const [catId, catData] of Object.entries(sourceData.egresos)) {
      if (!monthData.egresos[catId]) monthData.egresos[catId] = { items: [] };
      for (const srcItem of (catData.items || [])) {
        const existing = monthData.egresos[catId].items.find(i => i.descripcion.toLowerCase() === srcItem.descripcion.toLowerCase());
        if (existing) {
          if (mode === 'reales' && (srcItem.real || 0) > 0 && existing.proyectado !== srcItem.real) {
            existing.proyectado = srcItem.real;
            updated++;
          }
        } else {
          monthData.egresos[catId].items.push({
            id: generateId(),
            descripcion: srcItem.descripcion,
            proyectado: proyectadoDe(srcItem),
            real: 0,
          });
          added++;
        }
      }
    }

    await saveMonthData();
    modal.remove();
    const parts = [];
    if (added) parts.push(`${added} ítem(s) agregados`);
    if (updated) parts.push(`${updated} proyectado(s) actualizados`);
    showToast(`✓ ${parts.length ? parts.join(', ') : 'Sin cambios'} desde ${MESES_LABEL[MESES.indexOf(sourceMes)]}`, parts.length ? 'success' : 'info');
    renderMonthlyView(currentMonth); // Re-render
  });
}

// ─── MONTH TABS ─────────────────────────────────────────
function renderMonthTabs(activeMes) {
  const container = $('#month-tabs');
  if (!container) return;
  
  container.innerHTML = MESES.map((mes, i) => {
    const isActive = mes === activeMes;
    return `<button class="month-tab ${isActive ? 'month-tab--active' : ''}" 
                    data-mes="${mes}">${MESES_SHORT[i]}</button>`;
  }).join('');
  
  // Event listeners
  container.querySelectorAll('.month-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('mes', btn.dataset.mes);
    });
  });
  
  // Scroll al tab activo
  const activeTab = container.querySelector('.month-tab--active');
  if (activeTab) {
    activeTab.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }
}

// ─── TOGGLE PROYECTADO / REAL ───────────────────────────
function renderToggle() {
  const toggle = $('#toggle-mode');
  if (!toggle) return;
  
  toggle.querySelectorAll('.toggle-group__btn').forEach(btn => {
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.mode;
      try { localStorage.setItem('misCuentas.viewMode', viewMode); } catch { /* ignore */ }
      toggle.querySelectorAll('.toggle-group__btn').forEach(b => {
        b.classList.toggle('toggle-group__btn--active', b.dataset.mode === viewMode);
      });
      // Re-renderizar las secciones que dependen del modo
      renderResult();
      renderIngresos();
      renderEgresos();
      renderDistribucion();
    });
  });
}

// ─── RESULTADO DEL MES ──────────────────────────────────
function renderResult() {
  const container = $('#section-result');
  if (!container) return;
  
  const totalIngresos = calcTotalIngresos(monthData.ingresos, viewMode);
  const totalEgresos = calcTotalEgresos(monthData.egresos, viewMode);
  const totalInversion = calcTotalMovimientosCapital(monthData.egresos, viewMode);
  const totalPagoTarjeta = calcTotalPagosTarjeta(monthData.egresos, viewMode);
  const restante = calcRestante(totalIngresos, totalEgresos, dolarCCL);
  const isPositive = restante.ars >= 0;
  const formatDolarLocal = (v) => `$${Number(v||0).toLocaleString('es-AR', {minimumFractionDigits:2})}`;

  // Indicador de la fuente del dólar del mes (Cambio 3)
  let dolarTag = '';
  let dolarBadge = '';
  if (dolarInfo?.fuente === 'manual') {
    dolarTag = 'Valor manual (fijado por vos)';
    dolarBadge = '<span class="badge badge--warning" style="font-size:9px;padding:1px 5px">manual</span>';
  } else if (dolarInfo?.fuente === 'promedio') {
    const n = dolarInfo.dias;
    dolarTag = `Promedio de ${n} día${n !== 1 ? 's' : ''}`;
  } else {
    dolarTag = 'Estimado (sin capturas del mes)';
  }
  
  container.innerHTML = `
    <div class="result-card">
      <div class="result-card__item">
        <div class="result-card__label" title="${dolarTag}">Dólar CCL ${dolarBadge}</div>
        <div class="result-card__value" style="color:var(--color-info-text);font-size:var(--font-size-lg)">${formatDolarLocal(dolarCCL)}</div>
        <div class="result-card__sub" style="font-size:var(--font-size-xs);color:var(--color-text-muted)">${dolarTag}</div>
        <button class="btn btn--ghost btn--sm" id="btn-edit-dolar-mes" style="font-size:var(--font-size-xs);padding:2px 8px;margin-top:4px">✏️ Editar</button>
      </div>
      <div class="result-card__item">
        <div class="result-card__label">Ingresos</div>
        <div class="result-card__value text-success">${formatARS(totalIngresos)}</div>
        <div class="result-card__sub">${formatUSD(calcIngresosUSD(totalIngresos, dolarCCL))}</div>
      </div>
      <div class="result-card__item">
        <div class="result-card__label">Egresos</div>
        <div class="result-card__value text-danger">${formatARS(totalEgresos)}</div>
      </div>
      <div class="result-card__item">
        <div class="result-card__label">💰 Inversión</div>
        <div class="result-card__value" style="color:var(--color-capital-text)">${formatARS(totalInversion)}</div>
        <div class="result-card__sub">${formatUSD(calcIngresosUSD(totalInversion, dolarCCL))}</div>
      </div>
      <div class="result-card__item">
        <div class="result-card__label">Restante</div>
        <div class="result-card__value ${isPositive ? 'result-card__value--positive' : 'result-card__value--negative'}">
          ${formatARS(restante.ars)}
        </div>
        <div class="result-card__sub">${formatUSD(restante.usd)}</div>
        ${totalInversion > 0 ? `<div class="result-card__sub" style="opacity:.75">líquido ${formatARS(restante.ars - totalInversion)} + inversión ${formatARS(totalInversion)}</div>` : ''}
        ${totalPagoTarjeta > 0 ? `<div class="result-card__sub" style="opacity:.75">💳 pago de tarjetas: ${formatARS(totalPagoTarjeta)} (ya contado en los rubros)</div>` : ''}
      </div>
    </div>
  `;

  // Override manual del dólar de este mes (Cambio 3)
  $('#btn-edit-dolar-mes')?.addEventListener('click', async () => {
    const mesLabel = MESES_LABEL[MESES.indexOf(currentMonth)];
    const actual = dolarInfo?.fuente === 'manual' ? dolarCCL : '';
    const val = prompt(
      `Dólar manual para ${mesLabel}\n(vacío = usar el promedio automático del mes):`,
      actual
    );
    if (val === null) return;
    const trimmed = String(val).trim();
    if (trimmed === '') {
      await setDolarManualForMonth(currentMonthKey, null);
      showToast(`${mesLabel}: vuelve al promedio automático`, 'success');
    } else {
      const n = parseNumber(val);
      if (!(n > 0)) return;
      await setDolarManualForMonth(currentMonthKey, n);
      showToast(`Dólar manual de ${mesLabel}: $${n.toLocaleString('es-AR', {minimumFractionDigits:2})}`, 'success');
    }
    dolarCCL = await getDolarCCL(currentMonthKey);
    dolarInfo = await getMonthDolarInfo(currentMonthKey);
    renderResult();
  });
}

// ─── INGRESOS ───────────────────────────────────────────
function renderIngresos() {
  const container = $('#section-ingresos');
  if (!container) return;
  
  const totalProy = calcTotalIngresos(monthData.ingresos, 'proyectado');
  const totalReal = calcTotalIngresos(monthData.ingresos, 'real');
  const totalHoras = calcTotalHoras(monthData.ingresos);
  const total = viewMode === 'proyectado' ? totalProy : totalReal;
  
  container.innerHTML = `
    <div class="card">
      <div class="section__header">
        <h2 class="section__title">
          <span>💼</span> Ingresos
        </h2>
        <div style="display:flex;align-items:center;gap:var(--space-3)">
          ${totalHoras > 0 ? `<span class="hours-summary">🕐 ${formatHours(totalHoras)}</span>` : ''}
          <span class="badge badge--success">${formatUSD(calcIngresosUSD(total, dolarCCL))}</span>
        </div>
      </div>
      <div class="income-table-wrap">
        <table class="data-table income-table" id="income-table">
          <thead>
            <tr>
              <th class="col-desc">Descripción</th>
              <th class="col-amount text-right">Proyectado</th>
              <th class="col-amount text-right">Real</th>
              <th class="col-hours text-right">Hs/sem</th>
              <th class="col-hours text-right">Hs/mes</th>
              <th class="col-actions"></th>
            </tr>
          </thead>
          <tbody id="income-tbody"></tbody>
          <tfoot>
            <tr class="data-table--total">
              <td><strong>TOTAL</strong></td>
              <td class="text-right"><strong>${formatARS(totalProy)}</strong></td>
              <td class="text-right"><strong>${formatARS(totalReal)}</strong></td>
              <td class="text-right" colspan="2"><strong>${formatHours(totalHoras)}</strong></td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <button class="add-item-btn" id="btn-add-income">
        <span>+</span> Agregar ingreso
      </button>
    </div>
  `;
  
  // Renderizar filas
  const tbody = $('#income-tbody');
  monthData.ingresos.forEach((item) => {
    tbody.appendChild(buildIncomeRowDOM(item));
  });
  
  // Agregar ingreso
  $('#btn-add-income').addEventListener('click', () => {
    const newItem = {
      id: generateId(),
      descripcion: '',
      proyectado: 0,
      real: 0,
      horasSemanales: '',
      horasMensuales: '',
      horasTotal: '',
    };
    monthData.ingresos.push(newItem);
    tbody.appendChild(buildIncomeRowDOM(newItem));
    debouncedSave();
    // Focus en la descripción del nuevo ítem
    const lastRow = tbody.lastElementChild;
    const firstCell = lastRow.querySelector('.editable-cell__display');
    if (firstCell) firstCell.click();
  });
}

function buildIncomeRowDOM(item) {
  const tr = createElement('tr', { dataset: { id: item.id } });
  
  const fields = [
    { value: item.descripcion, type: 'text', field: 'descripcion', format: v => v || '', className: '' },
    { value: item.proyectado, type: 'number', field: 'proyectado', format: v => formatARS(v), className: 'text-right' },
    { value: item.horasSemanales, type: 'text', field: 'horasSemanales', format: v => v || '—', className: 'text-right' },
    { value: item.horasMensuales, type: 'text', field: 'horasMensuales', format: v => v || '—', className: 'text-right' },
  ];
  
  let colIndex = 0;
  for (const f of fields) {
    if (colIndex === 2) {
      // Insert "Real" cell before horasSemanales
      const tdReal = createElement('td', { className: 'text-right' });
      const displayReal = createElement('div', { className: 'editable-cell__display', style: { cursor: 'pointer', color: 'var(--color-info-text)' } }, [formatARS(item.real)]);
      displayReal.addEventListener('click', () => openTransactionModal(item, null, 'ingreso'));
      tdReal.appendChild(displayReal);
      tr.appendChild(tdReal);
    }
    const td = createElement('td', { className: f.className });
    td.appendChild(buildEditableCell(
      f.format(f.value),
      f.type,
      (val) => {
        if (f.type === 'number') {
          item[f.field] = parseNumber(val);
        } else {
          item[f.field] = val;
        }
        debouncedSave();
        refreshAfterEdit();
      },
      f.type === 'number' ? item[f.field] : f.value
    ));
    tr.appendChild(td);
    colIndex++;
  }
  
  // Recurrente + Delete buttons
  const tdActions = createElement('td', { style: { whiteSpace: 'nowrap' } });
  
  // Recurrente toggle (F5)
  const recBtn = createElement('button', {
    className: 'row-action',
    title: 'Marcar como recurrente',
    'aria-label': 'Toggle recurrente',
    style: { opacity: '0.4', cursor: 'pointer', background: 'none', border: 'none', fontSize: 'var(--font-size-sm)', padding: '2px' },
  }, ['🔄']);
  checkRecurringState(item.id, 'ingreso', null, recBtn);
  recBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleRecurring(item, 'ingreso', null, recBtn);
  });
  tdActions.appendChild(recBtn);
  
  const delBtn = createElement('button', {
    className: 'row-delete',
    title: 'Eliminar',
    'aria-label': 'Eliminar ingreso',
  }, ['✕']);
  delBtn.addEventListener('click', () => {
    const idx = monthData.ingresos.findIndex(i => i.id === item.id);
    if (idx > -1) {
      monthData.ingresos.splice(idx, 1);
      tr.remove();
      debouncedSave();
      refreshAfterEdit();
      showToast('Ingreso eliminado', 'info');
    }
  });
  tdActions.appendChild(delBtn);
  tr.appendChild(tdActions);
  
  return tr;
}

// ─── EGRESOS ────────────────────────────────────────────
function renderEgresos() {
  const container = $('#section-egresos');
  if (!container) return;

  const totalEgresos = calcTotalEgresos(monthData.egresos, viewMode);
  const totalInversion = calcTotalMovimientosCapital(monthData.egresos, viewMode);
  const totalPagoTarjeta = calcTotalPagosTarjeta(monthData.egresos, viewMode);
  const categoriasGasto = CATEGORIAS_EGRESO.filter(c => !c.esTransferencia);
  const categoriasCapital = CATEGORIAS_EGRESO.filter(c => c.tipoTransferencia === 'capital');
  const categoriasTarjeta = CATEGORIAS_EGRESO.filter(c => c.tipoTransferencia === 'pago_tarjeta');

  container.innerHTML = `
    <div class="section__header">
      <h2 class="section__title">
        <span>🏷️</span> Egresos
      </h2>
      <span class="badge badge--danger">${formatARS(totalEgresos)}</span>
    </div>
    <div class="expenses-section" id="expenses-container"></div>
    ${categoriasCapital.length ? `
      <div class="section__header" style="margin-top:var(--space-5)">
        <h2 class="section__title">
          <span>💰</span> Inversión / Movimiento de Capital
        </h2>
        <span class="badge" id="badge-inversion" style="background:var(--color-capital-subtle);color:var(--color-capital-text)">${formatARS(totalInversion)}</span>
      </div>
      <div class="expenses-section expenses-section--capital" id="expenses-capital-container"></div>
    ` : ''}
    ${categoriasTarjeta.length ? `
      <div class="section__header" style="margin-top:var(--space-5)">
        <h2 class="section__title">
          <span>💳</span> Pago de tarjetas
        </h2>
        <span class="badge" id="badge-tarjeta" style="background:var(--color-capital-subtle);color:var(--color-capital-text)">${formatARS(totalPagoTarjeta)}</span>
      </div>
      <div class="form-field__hint" style="margin-bottom:var(--space-2)">
        No suma a los egresos: los consumos ya se contaron en su rubro cuando compraste. Pagar el resumen solo cancela esa deuda.
      </div>
      <div class="expenses-section expenses-section--capital" id="expenses-tarjeta-container"></div>
      <div id="tarjeta-control"></div>
    ` : ''}
  `;

  const expContainer = $('#expenses-container');

  // Renderizar cada categoría de gasto como sección colapsable
  for (const cat of categoriasGasto) {
    const catData = monthData.egresos[cat.id] || { items: [] };
    expContainer.appendChild(buildCategorySection(cat, catData));
  }

  // Categorías de movimiento de capital: aparte, no cuentan como gasto
  const capitalContainer = $('#expenses-capital-container');
  if (capitalContainer) {
    for (const cat of categoriasCapital) {
      const catData = monthData.egresos[cat.id] || { items: [] };
      capitalContainer.appendChild(buildCategorySection(cat, catData));
    }
  }

  // Pago de resúmenes de tarjeta: también aparte
  const tarjetaContainer = $('#expenses-tarjeta-container');
  if (tarjetaContainer) {
    for (const cat of categoriasTarjeta) {
      const catData = monthData.egresos[cat.id] || { items: [] };
      tarjetaContainer.appendChild(buildCategorySection(cat, catData));
    }
    renderControlTarjeta();
  }
}

/**
 * Panel de control de tarjeta: concilia lo que consumiste con tarjeta ESTE mes
 * contra lo que pagaste de resumen. Sirve para detectar consumos sin registrar
 * o pagos cargados de más (el clásico doble conteo).
 */
async function renderControlTarjeta() {
  const box = $('#tarjeta-control');
  if (!box) return;

  const txs = await dbGetTransactionsByMonth(currentMonthKey);
  const { total: consumos, porTarjeta } = calcConsumosTarjeta(txs);
  const pagos = calcTotalPagosTarjeta(monthData.egresos, 'real');
  const sinMedio = (txs || []).filter(t => t.type === 'egreso' && !t.medioPago).length;

  if (!consumos && !pagos) { box.innerHTML = ''; return; }

  const label = (id) => MEDIOS_PAGO.find(m => m.id === id)?.label || id;
  const detalle = Object.entries(porTarjeta)
    .map(([m, v]) => `${label(m)}: ${formatARS(v)}`).join(' · ');

  box.innerHTML = `
    <div class="card" style="margin-top:var(--space-3)">
      <div style="font-weight:600;font-size:var(--font-size-sm);margin-bottom:var(--space-2)">🔍 Control de tarjeta</div>
      <div style="display:flex;justify-content:space-between;font-size:var(--font-size-sm);margin-bottom:4px">
        <span>Consumos con tarjeta este mes</span><strong>${formatARS(consumos)}</strong>
      </div>
      ${detalle ? `<div style="font-size:var(--font-size-xs);color:var(--color-text-muted);margin-bottom:var(--space-2)">${detalle}</div>` : ''}
      <div style="display:flex;justify-content:space-between;font-size:var(--font-size-sm)">
        <span>Resúmenes pagados este mes</span><strong>${formatARS(pagos)}</strong>
      </div>
      <div style="font-size:var(--font-size-xs);color:var(--color-text-muted);margin-top:var(--space-2)">
        Lo que consumís este mes se paga en el resumen del mes que viene, así que no tienen por qué coincidir.
        ${sinMedio > 0 ? `<br><strong>${sinMedio} gasto(s) de este mes no tienen medio de pago cargado</strong> — los gastos viejos se cuentan como efectivo hasta que los edites.` : ''}
      </div>
    </div>`;
}

function buildCategorySection(category, catData) {
  const subtotal = calcSubtotalCategoria(catData, viewMode);
  
  const section = createElement('div', {
    className: 'collapsible',
    dataset: { catId: category.id },
  });
  
  // Header
  const header = createElement('div', { className: 'collapsible__header' });
  header.innerHTML = `
    <div class="collapsible__header-left">
      <span class="collapsible__category-num">${category.id}</span>
      <span class="collapsible__title">${category.icon} ${category.nombre}</span>
    </div>
    <span class="collapsible__subtotal">${formatARS(subtotal)}</span>
    <span class="collapsible__chevron">▼</span>
  `;
  
  header.addEventListener('click', () => {
    section.classList.toggle('collapsible--open');
  });
  
  // Body
  const body = createElement('div', { className: 'collapsible__body' });
  const content = createElement('div', { className: 'collapsible__content' });
  
  // Table
  const tableWrap = createElement('div', { style: { overflowX: 'auto' } });
  const table = createElement('table', { className: 'data-table expense-category-table' });
  
  const thead = createElement('thead');
  thead.innerHTML = `
    <tr>
      <th class="col-num">Nº</th>
      <th class="col-desc">Descripción</th>
      <th class="col-amount text-right">Proyectado</th>
      <th class="col-amount text-right">Real</th>
      <th class="col-actions"></th>
    </tr>
  `;
  table.appendChild(thead);
  
  const tbody = createElement('tbody');
  catData.items.forEach((item, idx) => {
    tbody.appendChild(buildExpenseRowDOM(item, idx + 1, category.id));
  });
  table.appendChild(tbody);
  
  tableWrap.appendChild(table);
  content.appendChild(tableWrap);
  
  // Add item button
  const addBtn = createElement('button', { className: 'add-item-btn' }, ['+  Agregar gasto']);
  addBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const newItem = {
      id: generateId(),
      descripcion: '',
      proyectado: 0,
      real: 0,
    };
    // Asegurar que la categoría existe en los datos
    if (!monthData.egresos[category.id]) {
      monthData.egresos[category.id] = { items: [] };
    }
    monthData.egresos[category.id].items.push(newItem);
    const newRow = buildExpenseRowDOM(newItem, monthData.egresos[category.id].items.length, category.id);
    tbody.appendChild(newRow);
    debouncedSave();
    // Focus en descripción
    const firstCell = newRow.querySelector('.editable-cell__display');
    if (firstCell) firstCell.click();
  });
  content.appendChild(addBtn);
  
  body.appendChild(content);
  section.appendChild(header);
  section.appendChild(body);
  
  return section;
}

function buildExpenseRowDOM(item, num, categoryId) {
  const tr = createElement('tr', { dataset: { id: item.id } });
  
  // Nº
  const tdNum = createElement('td', { className: 'text-muted' }, [String(num)]);
  tr.appendChild(tdNum);
  
  // Descripción
  const tdDesc = createElement('td');
  tdDesc.appendChild(buildEditableCell(
    item.descripcion || '',
    'text',
    (val) => {
      item.descripcion = val;
      debouncedSave();
    },
    item.descripcion
  ));
  tr.appendChild(tdDesc);
  
  // Proyectado
  const tdProy = createElement('td', { className: 'text-right' });
  tdProy.appendChild(buildEditableCell(
    formatARS(item.proyectado),
    'number',
    (val) => {
      item.proyectado = parseNumber(val);
      debouncedSave();
      refreshAfterEdit();
    },
    item.proyectado
  ));
  tr.appendChild(tdProy);
  
  // Real (no es inline editable, abre modal de transacciones)
  const tdReal = createElement('td', { className: 'text-right' });
  const displayReal = createElement('div', { 
    className: 'editable-cell__display', 
    style: { cursor: 'pointer', color: 'var(--color-info-text)' } 
  }, [formatARS(item.real)]);
  displayReal.addEventListener('click', () => openTransactionModal(item, categoryId, 'egreso'));
  tdReal.appendChild(displayReal);
  tr.appendChild(tdReal);
  
  // Actions: Recurrente + Delete
  const tdActions = createElement('td', { style: { whiteSpace: 'nowrap' } });
  
  // Recurrente toggle (F5)
  const recBtn = createElement('button', {
    className: 'row-action',
    title: 'Marcar como recurrente',
    style: { opacity: '0.4', cursor: 'pointer', background: 'none', border: 'none', fontSize: 'var(--font-size-sm)', padding: '2px' },
  }, ['🔄']);
  checkRecurringState(item.id, 'egreso', categoryId, recBtn);
  recBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleRecurring(item, 'egreso', categoryId, recBtn);
  });
  tdActions.appendChild(recBtn);
  
  const delBtn = createElement('button', {
    className: 'row-delete',
    title: 'Eliminar',
  }, ['✕']);
  delBtn.addEventListener('click', () => {
    const items = monthData.egresos[categoryId]?.items;
    if (items) {
      const idx = items.findIndex(i => i.id === item.id);
      if (idx > -1) {
        items.splice(idx, 1);
        tr.remove();
        debouncedSave();
        refreshAfterEdit();
        showToast('Gasto eliminado', 'info');
      }
    }
  });
  tdActions.appendChild(delBtn);
  tr.appendChild(tdActions);
  
  return tr;
}

// ─── RECURRING TOGGLE (F5) ─────────────────────────────
async function checkRecurringState(itemId, tipo, categoryId, btn) {
  try {
    const all = await dbGetAll('recurring');
    const found = all.find(r => r.sourceDesc === itemId || r.id === `rec-${itemId}`);
    if (found && found.activo !== false) {
      btn.style.opacity = '1';
      btn.title = 'Recurrente activo';
    }
  } catch { /* ignore */ }
}

async function toggleRecurring(item, tipo, categoryId, btn) {
  const recId = `rec-${item.id}`;
  const existing = await dbGet('recurring', recId);
  
  if (existing) {
    // Remove recurring
    await dbDelete('recurring', recId);
    btn.style.opacity = '0.4';
    btn.title = 'Marcar como recurrente';
    showToast(`"${item.descripcion}" ya no es recurrente`, 'info');
  } else {
    // Add recurring
    const rec = {
      id: recId,
      sourceDesc: item.id,
      tipo,
      categoryId: categoryId || null,
      descripcion: item.descripcion,
      proyectado: item.proyectado || 0,
      horasSemanales: item.horasSemanales || '',
      horasMensuales: item.horasMensuales || '',
      activo: true,
    };
    await dbPut('recurring', rec);
    btn.style.opacity = '1';
    btn.title = 'Recurrente activo';
    showToast(`"${item.descripcion}" marcado como recurrente 🔄`, 'success');
  }
}

// ─── DISTRIBUCIÓN IDEAL ─────────────────────────────────
function renderDistribucion() {
  const container = $('#section-distribucion');
  if (!container) return;
  
  const distribucion = configData?.distribucionIdeal;
  if (!distribucion) return;
  
  const rows = calcDistribucionIdeal(monthData.egresos, distribucion, viewMode, monthData.ingresos);
  const base = rows[0]?.base || 0;
  const sobreIngresos = rows[0]?.sobreIngresos;
  const asignado = rows.reduce((s, r) => s + (viewMode === 'real' ? r.montoReal : r.montoProyectado), 0);
  const sinAsignar = base - asignado;

  container.innerHTML = `
    <div class="card">
      <h2 class="card__title">
        <span class="card__title-icon">🎯</span>
        Distribución Ideal
      </h2>
      <div class="form-field__hint" style="margin-bottom:var(--space-3)">
        Porcentajes sobre ${sobreIngresos ? `tus ingresos ${viewMode === 'real' ? 'reales' : 'proyectados'} del mes (${formatARS(base)})` : `los egresos del mes (${formatARS(base)}) — cargá ingresos para medirlo sobre lo que ganás`}.
      </div>
      <div class="distribution-wrap">
        <table class="ideal-table">
          <thead>
            <tr>
              <th>Categoría</th>
              <th class="text-right">% Ideal</th>
              <th class="text-right">Monto Proy.</th>
              <th class="text-right">Monto Real</th>
              <th class="text-right">% Proy.</th>
              <th class="text-right">% Real</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(r => `
              <tr${r.esInversion ? ' style="background:var(--color-capital-subtle)"' : ''}>
                <td style="font-weight:500">${r.esInversion ? '💰 ' : ''}${r.nombre}</td>
                <td class="text-right text-muted">${formatPercent(r.percentIdeal, 0)}${r.esInversion ? ' mín.' : ''}</td>
                <td class="text-right">${formatARS(r.montoProyectado)}</td>
                <td class="text-right">${formatARS(r.montoReal)}</td>
                <td class="text-right">${formatPercent(r.percentProyectado)}</td>
                <td class="text-right">${formatPercent(r.percentReal)}</td>
                <td>
                  <div class="semaforo semaforo--${r.semaforo}">
                    <span class="semaforo__dot"></span>
                    <span style="font-size:var(--font-size-xs)">
                      ${r.semaforo === 'ok' ? 'OK' : r.semaforo === 'warning' ? 'Alerta' : (r.esInversion ? 'Bajo' : 'Excedido')}
                    </span>
                  </div>
                </td>
              </tr>
            `).join('')}
            ${sobreIngresos ? `
            <tr class="data-table--total">
              <td><strong>Sin asignar</strong></td>
              <td class="text-right text-muted">—</td>
              <td class="text-right" colspan="2"><strong style="color:${sinAsignar >= 0 ? 'var(--color-success-text)' : 'var(--color-danger-text)'}">${formatARS(sinAsignar)}</strong></td>
              <td class="text-right" colspan="2"><strong>${formatPercent(base > 0 ? (sinAsignar / base) * 100 : 0)}</strong></td>
              <td></td>
            </tr>` : ''}
          </tbody>
        </table>
      </div>
      ${sobreIngresos ? `<div class="form-field__hint" style="margin-top:var(--space-2)">
        "Sin asignar" es lo que te queda del mes después de gastos e inversión. Si es negativo, gastaste más de lo que entró.
      </div>` : ''}
    </div>
  `;
}

// ─── EDITABLE CELL (componente inline) ──────────────────
function buildEditableCell(displayValue, type, onChange, rawValue) {
  const wrapper = createElement('div', { className: 'editable-cell' });
  
  const display = createElement('div', {
    className: 'editable-cell__display',
    tabindex: '0',
  }, [String(displayValue || '—')]);
  
  wrapper.appendChild(display);
  
  const startEdit = () => {
    // Crear input
    const input = createElement('input', {
      type: type === 'number' ? 'text' : 'text',
      className: 'editable-cell__input',
      value: type === 'number' ? (rawValue || 0) : (rawValue || ''),
    });
    
    // Reemplazar display con input
    display.style.display = 'none';
    wrapper.appendChild(input);
    input.focus();
    input.select();
    
    const finishEdit = () => {
      const newVal = input.value;
      if (onChange) onChange(newVal);
      
      // Actualizar display
      if (type === 'number') {
        display.textContent = formatARS(parseNumber(newVal));
        rawValue = parseNumber(newVal);
      } else {
        display.textContent = newVal || '—';
        rawValue = newVal;
      }
      
      display.style.display = '';
      input.remove();
    };
    
    input.addEventListener('blur', finishEdit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
      if (e.key === 'Escape') {
        display.style.display = '';
        input.remove();
      }
    });
  };
  
  display.addEventListener('click', startEdit);
  display.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      startEdit();
    }
  });
  
  return wrapper;
}

// ─── HELPERS ────────────────────────────────────────────

/**
 * Refresca los totales y la distribución después de una edición.
 */
function refreshAfterEdit() {
  renderResult();
  renderDistribucion();
  // Actualizar subtotales de las categorías
  updateCategorySubtotals();
  // Actualizar badge total de egresos
  updateEgresosTotal();
  // Actualizar badge total de ingresos
  updateIngresosTotal();
}

function updateCategorySubtotals() {
  const sections = $$('.collapsible[data-cat-id]');
  sections.forEach(section => {
    const catId = section.dataset.catId;
    const catData = monthData.egresos[catId];
    if (catData) {
      const subtotal = calcSubtotalCategoria(catData, viewMode);
      const subtotalEl = section.querySelector('.collapsible__subtotal');
      if (subtotalEl) {
        subtotalEl.textContent = formatARS(subtotal);
      }
    }
  });
}

function updateEgresosTotal() {
  const totalEgresos = calcTotalEgresos(monthData.egresos, viewMode);
  const badge = document.querySelector('#section-egresos .badge');
  if (badge) {
    badge.textContent = formatARS(totalEgresos);
  }
  const badgeInversion = document.getElementById('badge-inversion');
  if (badgeInversion) {
    badgeInversion.textContent = formatARS(calcTotalMovimientosCapital(monthData.egresos, viewMode));
  }
  const badgeTarjeta = document.getElementById('badge-tarjeta');
  if (badgeTarjeta) {
    badgeTarjeta.textContent = formatARS(calcTotalPagosTarjeta(monthData.egresos, viewMode));
  }
}

function updateIngresosTotal() {
  const total = viewMode === 'proyectado' 
    ? calcTotalIngresos(monthData.ingresos, 'proyectado')
    : calcTotalIngresos(monthData.ingresos, 'real');
  const badge = document.querySelector('#section-ingresos .badge');
  if (badge) {
    badge.textContent = formatUSD(calcIngresosUSD(total, dolarCCL));
  }
}

/**
 * Guarda los datos del mes en IndexedDB.
 *
 * La vista Mes sólo edita campos "proyectado", descripciones y estructura.
 * Los campos derivados `real` (que son propiedad del sistema de transacciones)
 * y `dolarCCL` (propiedad del servicio de dólar) NO deben pisarse con la copia
 * en memoria, que puede estar desactualizada si una transacción o la captura
 * del dólar promedio se guardaron mientras esta vista estaba abierta.
 * Por eso, antes de escribir, releemos el mes de la DB y conservamos esos
 * valores autoritativos.
 */
async function saveMonthData() {
  if (!monthData || !currentMonthKey) return;

  const dbMonth = await dbGet('months', currentMonthKey);
  if (dbMonth) {
    // Preservar dólar promedio capturado por el servicio de dólar.
    if (dbMonth.dolarCCL != null) {
      monthData.dolarCCL = dbMonth.dolarCCL;
    }

    // Preservar `real` de ingresos (match por id).
    if (Array.isArray(monthData.ingresos) && Array.isArray(dbMonth.ingresos)) {
      const realById = new Map(dbMonth.ingresos.map(i => [i.id, i.real]));
      for (const item of monthData.ingresos) {
        if (realById.has(item.id)) item.real = realById.get(item.id);
      }
    }

    // Preservar `real` de egresos (por categoría, match por id de ítem).
    if (monthData.egresos && dbMonth.egresos) {
      for (const catId of Object.keys(monthData.egresos)) {
        const dbCat = dbMonth.egresos[catId];
        const memCat = monthData.egresos[catId];
        if (!dbCat || !Array.isArray(dbCat.items) || !Array.isArray(memCat?.items)) continue;
        const realById = new Map(dbCat.items.map(i => [i.id, i.real]));
        for (const item of memCat.items) {
          if (realById.has(item.id)) item.real = realById.get(item.id);
        }
      }
    }
  }

  await dbPut('months', monthData);
}

// ─── MODAL DE TRANSACCIONES ──────────────────────────────
/**
 * Detalle de lo real de un ítem: lista de movimientos, editar, borrar y
 * cargar uno nuevo EN ESTE MES (antes "Agregar +" mandaba a la carga rápida,
 * que siempre guardaba en el mes actual).
 *
 * Si el ítem tiene proyectado, muestra cuánto falta cobrar/pagar y permite
 * registrarlo en un toque, o cargar un pago parcial.
 */
async function openTransactionModal(item, categoryId, type) {
  const existingModal = document.getElementById('tx-modal');
  if (existingModal) existingModal.remove();
  
  const modal = createElement('div', {
    id: 'tx-modal',
    className: 'modal fade-in',
  });
  
  modal.innerHTML = `
    <div class="modal__content" style="max-width:520px;width:95%">
      <div class="modal__header">
        <h3 class="modal__title">Detalle Real: ${escapeHtml(item.descripcion)}</h3>
        <button class="modal__close" id="btn-close-tx">✕</button>
      </div>
      <div class="modal__body">
        <div id="tx-modal-progress"></div>
        <div id="tx-modal-form"></div>
        <div id="tx-modal-body">
          <div style="text-align:center;padding:var(--space-4)">Cargando transacciones...</div>
        </div>
      </div>
      <div class="modal__footer" style="display:flex;justify-content:space-between;align-items:center">
        <div style="font-weight:600" id="tx-modal-total">Total: ${formatARS(item.real)}</div>
        <button class="btn btn--primary" id="btn-add-tx-modal">Agregar +</button>
      </div>
    </div>
  `;
  
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });
  $('#btn-close-tx').addEventListener('click', () => modal.remove());
  $('#btn-add-tx-modal').addEventListener('click', () => renderTxForm(item, categoryId, type, null));
  
  renderTxProgress(item, categoryId, type);
  await loadTransactionsInModal(item, categoryId, type);
}

/** Barra "cobrado/pagado X de Y" + botón para registrar lo pendiente. */
function renderTxProgress(item, categoryId, type) {
  const wrap = $('#tx-modal-progress');
  if (!wrap) return;
  const proy = Number(item.proyectado) || 0;
  if (proy <= 0) { wrap.innerHTML = ''; return; }
  const real = Number(item.real) || 0;
  const pend = pendienteDeItem(item);
  const pct = Math.min(100, Math.round((real / proy) * 100));
  const verbo = type === 'ingreso' ? 'Cobrado' : 'Pagado';
  wrap.innerHTML = `
    <div style="margin-bottom:var(--space-4)">
      <div style="display:flex;justify-content:space-between;font-size:var(--font-size-sm);margin-bottom:var(--space-1)">
        <span>${verbo} ${formatARS(real)} de ${formatARS(proy)}</span>
        <span class="text-muted">${pct}%</span>
      </div>
      <div style="height:8px;background:var(--color-border);border-radius:4px;overflow:hidden">
        <div style="height:100%;width:${pct}%;background:${pct >= 100 ? 'var(--color-success)' : 'var(--color-primary)'}"></div>
      </div>
      ${pend > 0 ? `
        <div style="display:flex;gap:var(--space-2);margin-top:var(--space-3)">
          <button class="btn btn--success btn--sm" id="btn-tx-pendiente" style="flex:1">
            ✓ ${type === 'ingreso' ? 'Cobré' : 'Pagué'} lo que falta (${formatARS(pend)})
          </button>
          <button class="btn btn--secondary btn--sm" id="btn-tx-parcial">Parcial…</button>
        </div>` : ''}
    </div>`;
  $('#btn-tx-pendiente')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    await guardarDesdeModal(item, categoryId, type, {
      amount: pend,
      date: dateInputToISO(defaultDateForMonth(currentMonthKey)),
      note: '',
      periodo: type === 'ingreso' ? await periodoPropuesto(item) : null,
    });
  });
  $('#btn-tx-parcial')?.addEventListener('click', () => renderTxForm(item, categoryId, type, null, pend));
}

/** Período trabajado propuesto para un ingreso (según cobros anteriores). */
async function periodoPropuesto(item) {
  const [txs, months] = await Promise.all([dbGetAll('transactions'), dbGetAll('months')]);
  const p = defaultPeriodo(txs, buildItemInfo(months), item.descripcion, currentMonthKey);
  return p === currentMonthKey ? null : p;
}

/**
 * Formulario para cargar (tx = null) o editar un movimiento de este ítem.
 * La fecha queda limitada al mes que estás mirando.
 */
async function renderTxForm(item, categoryId, type, tx, montoSugerido = null) {
  const wrap = $('#tx-modal-form');
  if (!wrap) return;
  const { min, max } = monthRange(currentMonthKey);
  const fecha = tx ? toDateInputValue(tx.date) : defaultDateForMonth(currentMonthKey);
  const proyectos = (await getProyectos()).filter(p => p.activo !== false || p.id === tx?.proyectoId);
  const periodo = type === 'ingreso'
    ? (tx ? (tx.periodo || currentMonthKey) : ((await periodoPropuesto(item)) || currentMonthKey))
    : null;
  const opcionesPeriodo = [0, -1, -2, -3].map(n => shiftMesKey(currentMonthKey, n));
  if (periodo && !opcionesPeriodo.includes(periodo)) opcionesPeriodo.push(periodo);
  const monto = tx ? tx.amount : (montoSugerido || '');

  wrap.innerHTML = `
    <div class="card" style="padding:var(--space-3);margin-bottom:var(--space-4);border:1px solid var(--color-primary)">
      <div style="font-weight:600;margin-bottom:var(--space-2)">${tx ? '✏️ Editar movimiento' : `➕ Nuevo movimiento en ${MESES_LABEL[MESES.indexOf(currentMonth)]}`}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--space-2)">
        <input type="text" inputmode="numeric" id="txf-monto" class="form-field__input" placeholder="Monto" value="${monto ? new Intl.NumberFormat('es-AR').format(monto) : ''}">
        <input type="date" id="txf-fecha" class="form-field__input" min="${min}" max="${max}" value="${fecha}">
        <input type="text" id="txf-nota" class="form-field__input" placeholder="Nota (opcional)" value="${escapeHtml(tx?.note || '')}" style="grid-column:1 / -1">
        ${type === 'egreso' ? `
          <select id="txf-medio" class="form-field__input">
            <option value="">Medio de pago…</option>
            ${MEDIOS_PAGO.map(m => `<option value="${m.id}" ${tx?.medioPago === m.id ? 'selected' : ''}>${m.icon} ${m.label}</option>`).join('')}
          </select>
          ${proyectos.length ? `<select id="txf-proyecto" class="form-field__input">
            <option value="">Sin proyecto</option>
            ${proyectos.map(p => `<option value="${p.id}" ${tx?.proyectoId === p.id ? 'selected' : ''}>${p.icon || '🧳'} ${escapeHtml(p.nombre)}</option>`).join('')}
          </select>` : ''}
        ` : `
          <label style="grid-column:1 / -1;font-size:var(--font-size-xs);color:var(--color-text-secondary)">¿De qué mes es este trabajo?
            <select id="txf-periodo" class="form-field__input" style="width:100%;margin-top:4px">
              ${opcionesPeriodo.map(k => `<option value="${k}" ${k === periodo ? 'selected' : ''}>${labelMesKey(k)}${k === currentMonthKey ? ' (el mismo mes)' : ''}</option>`).join('')}
            </select>
          </label>
        `}
      </div>
      <div style="display:flex;gap:var(--space-2);justify-content:flex-end;margin-top:var(--space-3)">
        <button class="btn btn--ghost btn--sm" id="txf-cancel">Cancelar</button>
        <button class="btn btn--primary btn--sm" id="txf-save">${tx ? 'Guardar cambios' : 'Guardar'}</button>
      </div>
    </div>`;

  const montoInput = $('#txf-monto');
  montoInput.addEventListener('input', (e) => {
    const raw = e.target.value.replace(/\D/g, '');
    e.target.value = raw ? new Intl.NumberFormat('es-AR').format(Number(raw)) : '';
  });
  if (!tx) montoInput.focus();
  $('#txf-cancel').addEventListener('click', () => { wrap.innerHTML = ''; });
  $('#txf-save').addEventListener('click', async () => {
    const amount = parseNumber(montoInput.value);
    if (amount <= 0) { showToast('Ingresá un monto válido', 'warning'); return; }
    const f = $('#txf-fecha').value || fecha;
    if (f < min || f > max) { showToast(`La fecha tiene que ser de ${MESES_LABEL[MESES.indexOf(currentMonth)]}`, 'warning'); return; }
    const per = $('#txf-periodo')?.value || null;
    await guardarDesdeModal(item, categoryId, type, {
      id: tx?.id,
      amount,
      date: dateInputToISO(f),
      note: $('#txf-nota').value.trim(),
      medioPago: $('#txf-medio')?.value || null,
      proyectoId: $('#txf-proyecto')?.value || null,
      periodo: per && per !== currentMonthKey ? per : null,
      carteraLink: tx?.carteraLink ? { section: tx.carteraLink.section, key: tx.carteraLink.key } : null,
      createdAt: tx?.createdAt,
    });
  });
}

/** Guarda (alta o edición) un movimiento del ítem en el mes que se está viendo. */
async function guardarDesdeModal(item, categoryId, type, datos) {
  const dups = await findDuplicatesFor({ id: datos.id, itemId: item.id, amount: datos.amount, date: datos.date });
  if (dups.length) {
    const d = dups[0];
    if (!(await confirmar(`Ya hay ${formatARS(d.amount)} cargado en este ítem el ${new Date(d.date).toLocaleDateString('es-AR')}${d.note ? ` (“${d.note}”)` : ''}.\n\n¿Lo guardo igual?`, { ok: 'Guardar igual' }))) return;
  }
  await saveTransaction({
    ...datos,
    mesId: currentMonthKey,
    type,
    categoryId,
    itemId: item.id,
  });
  showToast(datos.id ? 'Movimiento actualizado' : 'Movimiento guardado', 'success');
  await refrescarItemDesdeDB(item, categoryId, type);
}

/** Relee el ítem de la base y actualiza el modal, la fila y los totales. */
async function refrescarItemDesdeDB(item, categoryId, type) {
  monthData = await dbGet('months', currentMonthKey);
  const lista = type === 'ingreso' ? monthData.ingresos : (monthData.egresos[categoryId]?.items || []);
  const fresco = lista.find(i => i.id === item.id);
  item.real = fresco ? fresco.real : 0;

  const form = $('#tx-modal-form');
  if (form) form.innerHTML = '';
  const total = $('#tx-modal-total');
  if (total) total.textContent = `Total: ${formatARS(item.real)}`;
  renderTxProgress(item, categoryId, type);
  await loadTransactionsInModal(item, categoryId, type);
  refreshAfterEdit();
  const tr = document.querySelector(`tr[data-id="${item.id}"]`);
  if (tr) {
    const display = tr.querySelector('.editable-cell__display[style*="cursor: pointer"]');
    if (display) display.textContent = formatARS(item.real);
  }
}

async function loadTransactionsInModal(item, categoryId, type) {
  const body = $('#tx-modal-body');
  if (!body) return;
  
  const txs = await getTransactionsForItem(item.id);
  
  if (txs.length === 0) {
    body.innerHTML = `
      <div class="empty-state" style="padding:var(--space-6) 0">
        <div class="empty-state__text">No hay transacciones registradas.</div>
      </div>
    `;
    return;
  }
  
  const esGasto = type === 'egreso';
  const proyectos = await getProyectos();
  body.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Fecha</th>
          <th>Nota</th>
          ${esGasto ? '<th>Pagado con</th>' : ''}
          <th class="text-right">Monto</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${txs.map(t => {
          const proy = t.proyectoId ? proyectos.find(p => p.id === t.proyectoId) : null;
          const extra = [
            t.periodo && t.periodo !== t.mesId ? `<span class="badge" style="font-size:10px">trabajo de ${labelMesKey(t.periodo)}</span>` : '',
            proy ? `<span class="badge" style="font-size:10px">${proy.icon || '🧳'} ${escapeHtml(proy.nombre)}</span>` : '',
          ].filter(Boolean).join(' ');
          return `
          <tr>
            <td class="text-muted" style="font-size:var(--font-size-xs)">${new Date(t.date).toLocaleDateString('es-AR')}</td>
            <td>${escapeHtml(t.note || '—')} ${extra}</td>
            ${esGasto ? `<td>
              <select class="form-field__input sel-medio" data-id="${t.id}" style="padding:2px 4px;font-size:var(--font-size-xs);width:auto">
                <option value="">— sin cargar —</option>
                ${MEDIOS_PAGO.map(m => `<option value="${m.id}" ${t.medioPago === m.id ? 'selected' : ''}>${m.icon} ${m.label}</option>`).join('')}
              </select>
            </td>` : ''}
            <td class="text-right font-semibold">${formatARS(t.amount)}</td>
            <td class="text-right" style="white-space:nowrap">
              <button class="row-delete btn-edit-tx" data-id="${t.id}" title="Editar" style="opacity:1">✏️</button>
              <button class="row-delete btn-delete-tx" data-id="${t.id}" title="Eliminar">✕</button>
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;

  // Cambiar el medio de pago de una transacción ya cargada (para corregir el
  // histórico sin tener que borrarla y volver a crearla).
  body.querySelectorAll('.sel-medio').forEach(sel => {
    sel.addEventListener('change', async () => {
      const tx = txs.find(t => t.id === sel.dataset.id);
      if (!tx) return;
      tx.medioPago = sel.value || null;
      await dbPut('transactions', tx);
      showToast('Medio de pago actualizado', 'success');
      renderEgresos(); // refresca el panel de control de tarjeta
    });
  });

  body.querySelectorAll('.btn-edit-tx').forEach(btn => {
    btn.addEventListener('click', () => {
      const tx = txs.find(t => t.id === btn.dataset.id);
      if (tx) renderTxForm(item, categoryId, type, tx);
    });
  });
  
  body.querySelectorAll('.btn-delete-tx').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (await confirmar('¿Eliminar esta transacción?', { ok: 'Eliminar', peligro: true })) {
        const tx = txs.find(t => t.id === btn.dataset.id);
        if (tx) {
          btn.textContent = '...';
          await deleteTransaction(tx);
          await refrescarItemDesdeDB(item, categoryId, type);
        }
      }
    });
  });
}
