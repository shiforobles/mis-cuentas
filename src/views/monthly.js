/**
 * MIS CUENTAS — Vista Mensual (Presupuesto del Mes)
 * Contiene: selector de meses, toggle proy/real, ingresos, egresos,
 * distribución ideal, resultado, copiar mes anterior, toggle recurrentes.
 */

import { dbGet, dbPut, dbGetAll, dbGetTransactionsByMonth } from '../db/database.js';
import { getDolarCCL, setDolarManualForMonth, getMonthDolarInfo } from '../services/dollar.js';
import {
  calcTotalIngresos, calcTotalEgresos, calcSubtotalCategoria,
  calcRestante, calcIngresosUSD, calcDistribucionIdeal, calcTotalHoras,
  calcTotalMovimientosCapital, calcTotalPagosTarjeta
} from '../services/calculations.js';
import { getTransactionsForItem, deleteTransaction, saveTransaction, findDuplicatesFor } from '../services/transactions.js';
import { pendienteDeItem, defaultPeriodo, buildItemInfo, puedePasarAReal, itemsParaPasarAReal } from '../services/tx-helpers.js';
import { getProyectos } from '../services/projects.js';
import { calcResumenesDelMes, calcComprometido, diferenciaConBanco, suscripcionesPendientes, diaCierreDe, fechaCierreDeResumen, textoCuota, pagoUSDenPesos } from '../services/tarjeta.js';
import { getRegistrosResumenes, guardarTotalesBanco, pagarResumen, deshacerPagoResumen, getSuscripciones, cargarSuscripcionesEnResumen, cuotasDelGrupo, borrarCompraCompleta } from '../services/tarjeta-store.js';
import { monthRange, defaultDateForMonth, toDateInputValue, dateInputToISO, shiftMesKey, labelMesKey } from '../utils/dates.js';
import { formatARS, formatUSD, formatPercent, formatHours, parseNumber, parseHours } from '../utils/format.js';
import { MESES, MESES_LABEL, MESES_SHORT, CATEGORIAS_EGRESO, MEDIOS_PAGO, mesKey, parseMesKey, opcionesMedioPago, opcionMedioPara, medioAGuardar } from '../utils/constants.js';
import { copiarDesdeMes } from '../db/month-template.js';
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

  // Meses de origen posibles: los 24 anteriores a este (cruzando el año, así
  // en enero 2027 aparece diciembre 2026) y los que siguen en el año. Solo los
  // que existen; se marca cuáles tienen algo real cargado.
  const claves = [
    ...Array.from({ length: 24 }, (_, i) => shiftMesKey(currentMonthKey, -(i + 1))),
    ...Array.from({ length: 11 - MESES.indexOf(currentMonth) }, (_, i) => shiftMesKey(currentMonthKey, i + 1)),
  ];
  const opciones = [];
  for (const k of claves) {
    const m = await dbGet('months', k);
    if (!m) continue;
    const conReal = calcTotalIngresos(m.ingresos, 'real') > 0 || calcTotalEgresos(m.egresos, 'real') > 0;
    opciones.push({ k, conReal });
  }
  if (!opciones.length) { showToast('No hay otros meses cargados para copiar', 'info'); return; }
  // Por defecto: el mes anterior (aunque sea del año pasado).
  const porDefecto = opciones.find(o => o.k === shiftMesKey(currentMonthKey, -1))?.k || opciones[0].k;
  const etiqueta = (k) => { const { mesId, año } = parseMesKey(k); return `${MESES_LABEL[MESES.indexOf(mesId)]} ${año}`; };
  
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
            ${opciones.map(o => `<option value="${o.k}" ${o.k === porDefecto ? 'selected' : ''}>${etiqueta(o.k)}${o.conReal ? '' : ' (sin reales)'}</option>`).join('')}
          </select>
        </div>
        <div class="form-field" style="margin-bottom:var(--space-4)">
          <label class="form-field__label">¿Qué copiar?</label>
          <div style="display:flex;flex-direction:column;gap:var(--space-2)">
            <label style="display:flex;align-items:center;gap:var(--space-2);cursor:pointer">
              <input type="radio" name="copy-mode" value="reales" checked> Lo real de ese mes → proyectado de este mes
            </label>
            <label style="display:flex;align-items:center;gap:var(--space-2);cursor:pointer">
              <input type="radio" name="copy-mode" value="projected"> Ítems + proyectados
            </label>
            <label style="display:flex;align-items:center;gap:var(--space-2);cursor:pointer">
              <input type="radio" name="copy-mode" value="structure"> Solo los ítems (descripciones)
            </label>
          </div>
        </div>
        <div class="form-field__hint" id="copy-mode-hint"></div>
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
  const actualizarHint = () => {
    const modo = document.querySelector('input[name="copy-mode"]:checked')?.value;
    const hint = $('#copy-mode-hint');
    if (!hint) return;
    hint.textContent = modo === 'reales'
      ? `El proyectado de cada ítem de ${etiqueta(currentMonthKey)} pasa a ser lo que realmente cobraste o gastaste en ${etiqueta($('#copy-source-month').value)}. Si un ítem no tuvo nada real, conserva su proyectado. Los que falten se agregan. Lo real de este mes no se toca.`
      : 'Se agregan los ítems que no existan. No se cambia nada de los que ya están.';
  };
  modal.querySelectorAll('input[name="copy-mode"]').forEach(r => r.addEventListener('change', actualizarHint));
  $('#copy-source-month').addEventListener('change', actualizarHint);
  actualizarHint();

  $('#btn-confirm-copy').addEventListener('click', async () => {
    const sourceKey = $('#copy-source-month').value;
    const mode = document.querySelector('input[name="copy-mode"]:checked').value;
    const sourceData = await dbGet('months', sourceKey);

    if (!sourceData) {
      showToast('No hay datos en el mes origen', 'warning');
      return;
    }

    const { agregados, actualizados } = copiarDesdeMes(monthData, sourceData, mode, generateId);

    await saveMonthData();
    modal.remove();
    const parts = [];
    if (agregados) parts.push(`${agregados} ítem(s) agregados`);
    if (actualizados) parts.push(`${actualizados} proyectado(s) actualizados`);
    showToast(`✓ ${parts.length ? parts.join(', ') : 'Sin cambios'} desde ${etiqueta(sourceKey)}`, parts.length ? 'success' : 'info');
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
      const displayReal = createElement('div', { className: 'editable-cell__display cell-real', style: { cursor: 'pointer', color: 'var(--color-info-text)' } }, [formatARS(item.real)]);
      displayReal.addEventListener('click', () => openTransactionModal(item, null, 'ingreso'));
      tdReal.appendChild(displayReal);
      tr.appendChild(tdReal);
    }
    const td = createElement('td', { className: f.className });
    const cell = buildEditableCell(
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
    );
    td.appendChild(f.field === 'proyectado' ? conFlechaPasarAReal(cell, item, null, 'ingreso') : cell);
    tr.appendChild(td);
    colIndex++;
  }
  
  // Delete button
  const tdActions = createElement('td', { style: { whiteSpace: 'nowrap' } });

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
    <div id="tarjeta-resumenes"></div>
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
        No suma a los egresos: lo que pagás con tarjeta ya cuenta en su rubro, en el mes en que pagás el resumen. No hace falta cargarlo acá: el resumen de arriba lo arma la app.
      </div>
      <div class="expenses-section expenses-section--capital" id="expenses-tarjeta-container"></div>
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
  }
  renderResumenesTarjeta();
}

/**
 * Resúmenes de tarjeta del mes. Con tarjeta, cada gasto cuenta en el mes en
 * que pagás su resumen (ver services/tarjeta.js), así que acá se ve lo que
 * vas a pagar de cada tarjeta este mes, para cotejarlo con el resumen del
 * banco y marcarlo pagado (en pesos o con dólares propios).
 */
async function renderResumenesTarjeta() {
  const box = $('#tarjeta-resumenes');
  if (!box) return;

  const [txs, registros, subs] = await Promise.all([dbGetAll('transactions'), getRegistrosResumenes(), getSuscripciones()]);
  const resumenes = calcResumenesDelMes(txs, currentMonthKey);
  const tarjetas = MEDIOS_PAGO.filter(m => m.esTarjeta);
  const viejos = txs.filter(t => t.mesId === currentMonthKey && t.type === 'egreso' && !t.tarjeta && tarjetas.some(m => m.id === t.medioPago)).length;
  const comprometido = calcComprometido(txs, currentMonthKey, 6).filter(f => f.pesos || f.usd);
  const oficialHoy = Number(configData?.dolarTodas?.oficial?.venta) || '';

  const tarjetasConAlgo = tarjetas.filter(m =>
    resumenes[m.id] || registros[`${m.id}|${currentMonthKey}`] || suscripcionesPendientes(subs, txs, m.id, currentMonthKey).length);

  if (!tarjetasConAlgo.length && !viejos && !comprometido.length) { box.innerHTML = ''; return; }

  const filaTx = (t) => {
    const usd = t.tarjeta.moneda === 'USD';
    const cat = CATEGORIAS_EGRESO.find(c => c.id === Number(t.categoryId));
    const item = (monthData.egresos[t.categoryId]?.items || []).find(i => i.id === t.itemId);
    const extra = [textoCuota(t), `compra ${new Date(t.tarjeta.compra || t.date).toLocaleDateString('es-AR')}`].filter(Boolean).join(' · ');
    return `<div style="display:flex;justify-content:space-between;gap:var(--space-2);padding:4px 0;border-bottom:1px solid var(--color-border);font-size:var(--font-size-xs)">
      <span>${cat?.icon || ''} ${escapeHtml(item?.descripcion || '')}${t.note ? ` · ${escapeHtml(t.note)}` : ''}<br><span class="text-muted">${extra}</span></span>
      <span style="white-space:nowrap;text-align:right"><strong>${usd ? formatUSD(t.tarjeta.montoUSD) : formatARS(t.amount)}</strong>${usd ? `<br><span class="text-muted">≈ ${formatARS(t.amount)}</span>` : ''}</span>
    </div>`;
  };

  const bloque = (m) => {
    const r = resumenes[m.id] || { pesos: 0, usd: 0, pesosDeUSD: 0, total: 0, cantidad: 0, cuotas: 0, items: [] };
    const reg = registros[`${m.id}|${currentMonthKey}`] || {};
    const pend = suscripcionesPendientes(subs, txs, m.id, currentMonthKey);
    const dif = diferenciaConBanco(r, reg);
    const cierre = fechaCierreDeResumen(currentMonthKey, diaCierreDe(m.id));
    const [cy, cm, cd] = cierre.split('-');
    const textoDif = (v, fmt) => v == null ? '' : (Math.abs(v) < 1
      ? `<span class="text-success">✓ coincide</span>`
      : v > 0 ? `<span class="text-warning">el banco cobra ${fmt(v)} más: puede faltar cargar algo, comisiones o impuestos</span>`
              : `<span class="text-warning">cargaste ${fmt(-v)} más que el banco</span>`);
    const venc = m.diaVencimiento ? ` · vence el ${m.diaVencimiento}` : '';

    let pago;
    if (reg.pagado) {
      const detalle = reg.forma === 'pesos'
        ? `en pesos${r.usd ? ` (dólar oficial ${formatARS(reg.dolarOficial)}; percepción ${formatARS(reg.percepcion)} a recuperar)` : ''}`
        : (r.usd ? 'los dólares con dólares propios' : '');
      pago = `<div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);margin-top:var(--space-2);font-size:var(--font-size-sm)">
        <span class="text-success">✓ Pagado ${detalle}</span>
        <button class="btn btn--ghost btn--sm res-deshacer" data-medio="${m.id}">Deshacer</button></div>`;
    } else if (r.usd) {
      pago = `<div style="margin-top:var(--space-2);font-size:var(--font-size-sm)">
        <div style="font-weight:600;margin-bottom:4px">¿Cómo pagaste los ${formatUSD(r.usd)}?</div>
        <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:center">
          <button class="btn btn--secondary btn--sm res-pagar" data-medio="${m.id}" data-forma="usd">Con mis dólares</button>
          <span>o en pesos, dólar oficial $</span>
          <input type="text" inputmode="decimal" class="form-field__input res-oficial" data-medio="${m.id}" value="${oficialHoy}" placeholder="1645" style="width:80px;padding:4px">
          <button class="btn btn--secondary btn--sm res-pagar" data-medio="${m.id}" data-forma="pesos">En pesos</button>
        </div>
        <div class="text-muted" style="font-size:var(--font-size-xs);margin-top:4px">En pesos se suma la percepción del 30%: queda aparte como "a recuperar", no como gasto.</div>
      </div>`;
    } else if (r.cantidad) {
      pago = `<div style="text-align:right;margin-top:var(--space-2)"><button class="btn btn--secondary btn--sm res-pagar" data-medio="${m.id}" data-forma="pesos">Marcar pagado</button></div>`;
    } else pago = '';

    return `<div class="card" style="margin-top:var(--space-3)">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:var(--space-2)">
        <div style="font-weight:600">${m.icon || '💳'} ${escapeHtml(m.label)}</div>
        <div class="text-muted" style="font-size:var(--font-size-xs)">cerró el ${cd}/${cm}${venc}</div>
      </div>
      <div style="display:flex;gap:var(--space-4);margin:var(--space-2) 0;flex-wrap:wrap">
        <div><div class="text-muted" style="font-size:var(--font-size-xs)">En pesos</div><div style="font-size:var(--font-size-lg);font-weight:700">${formatARS(r.pesos)}</div></div>
        <div><div class="text-muted" style="font-size:var(--font-size-xs)">En dólares</div><div style="font-size:var(--font-size-lg);font-weight:700">${formatUSD(r.usd)}</div>${r.usd ? `<div class="text-muted" style="font-size:var(--font-size-xs)">≈ ${formatARS(r.pesosDeUSD)}</div>` : ''}</div>
      </div>
      ${r.cantidad ? `<details><summary style="cursor:pointer;font-size:var(--font-size-xs);color:var(--color-text-secondary)">${r.cantidad} consumo${r.cantidad === 1 ? '' : 's'}${r.cuotas ? `, ${r.cuotas} en cuotas` : ''}</summary>${r.items.map(filaTx).join('')}</details>` : ''}
      ${pend.length ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);margin-top:var(--space-2);font-size:var(--font-size-xs)">
        <span>Débitos automáticos sin cargar: ${pend.map(p => `${escapeHtml(p.descripcion)} ${p.moneda === 'USD' ? formatUSD(p.monto) : formatARS(p.monto)}`).join(', ')}</span>
        <button class="btn btn--primary btn--sm res-subs" data-medio="${m.id}">Cargar</button></div>` : ''}
      <div style="margin-top:var(--space-3);font-size:var(--font-size-xs)">
        <div style="font-weight:600;margin-bottom:4px">Total del resumen del banco</div>
        <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:center">
          <span>$</span><input type="text" inputmode="decimal" class="form-field__input res-banco" data-medio="${m.id}" data-campo="bancoPesos" value="${reg.bancoPesos ?? ''}" placeholder="pesos" style="width:110px;padding:4px">
          <span>US$</span><input type="text" inputmode="decimal" class="form-field__input res-banco" data-medio="${m.id}" data-campo="bancoUSD" value="${reg.bancoUSD ?? ''}" placeholder="dólares" style="width:80px;padding:4px">
        </div>
        ${dif.pesos != null ? `<div style="margin-top:4px">Pesos: ${textoDif(dif.pesos, formatARS)}</div>` : ''}
        ${dif.usd != null ? `<div>Dólares: ${textoDif(dif.usd, formatUSD)}</div>` : ''}
      </div>
      ${pago}
    </div>`;
  };

  box.innerHTML = `
    <div class="section__header" style="margin-top:var(--space-5)">
      <h2 class="section__title"><span>💳</span> Resúmenes de tarjeta que pagás este mes</h2>
    </div>
    <div class="form-field__hint">Lo que compraste con tarjeta cuenta acá, en el mes en que pagás el resumen; cada cuota, en su mes.</div>
    ${tarjetasConAlgo.map(bloque).join('')}
    ${viejos ? `<div class="form-field__hint" style="margin-top:var(--space-2)">${viejos} gasto${viejos === 1 ? '' : 's'} con tarjeta de este mes ${viejos === 1 ? 'se cargó' : 'se cargaron'} antes del cambio y ${viejos === 1 ? 'sigue' : 'siguen'} contando en el mes de compra.</div>` : ''}
    ${comprometido.length ? `<div class="card" style="margin-top:var(--space-3);font-size:var(--font-size-sm)">
      <div style="font-weight:600;margin-bottom:var(--space-2)">Ya comprometido en los próximos resúmenes</div>
      ${comprometido.map(f => `<div style="display:flex;justify-content:space-between"><span>${labelMesKey(f.mesId)}</span><span>${formatARS(f.pesos)}${f.usd ? ` + ${formatUSD(f.usd)}` : ''}</span></div>`).join('')}
    </div>` : ''}`;

  const refrescarTodo = () => renderMonthlyView(currentMonth);

  box.querySelectorAll('.res-banco').forEach(inp => {
    inp.addEventListener('change', async () => {
      const medio = inp.dataset.medio;
      const campos = {};
      box.querySelectorAll(`.res-banco[data-medio="${medio}"]`).forEach(i => {
        campos[i.dataset.campo] = i.value.trim() === '' ? null : parseNumber(i.value);
      });
      await guardarTotalesBanco(medio, currentMonthKey, campos);
      renderResumenesTarjeta();
    });
  });
  box.querySelectorAll('.res-pagar').forEach(btn => {
    btn.addEventListener('click', async () => {
      const medio = btn.dataset.medio;
      const forma = btn.dataset.forma;
      let dolarOficial = null;
      const r = resumenes[medio];
      if (forma === 'pesos' && r?.usd) {
        dolarOficial = parseNumber(box.querySelector(`.res-oficial[data-medio="${medio}"]`)?.value || '');
        if (!(dolarOficial > 0)) { showToast('Cargá el dólar oficial con el que te cobraron', 'warning'); return; }
        const v = pagoUSDenPesos(r.usd, dolarOficial);
        if (!(await confirmar(`Los ${formatUSD(r.usd)} quedan en ${formatARS(v.gasto)} de gasto y ${formatARS(v.percepcion)} de percepción a recuperar.`, { ok: 'Confirmar' }))) return;
      }
      btn.disabled = true;
      await pagarResumen(medio, currentMonthKey, { forma, dolarOficial });
      showToast('Resumen marcado como pagado', 'success');
      refrescarTodo();
    });
  });
  box.querySelectorAll('.res-deshacer').forEach(btn => {
    btn.addEventListener('click', async () => {
      await deshacerPagoResumen(btn.dataset.medio, currentMonthKey);
      renderResumenesTarjeta();
    });
  });
  box.querySelectorAll('.res-subs').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const pend = suscripcionesPendientes(subs, txs, btn.dataset.medio, currentMonthKey);
      await cargarSuscripcionesEnResumen(pend, currentMonthKey);
      showToast(`✓ ${pend.length} débito${pend.length === 1 ? '' : 's'} cargado${pend.length === 1 ? '' : 's'}`, 'success');
      refrescarTodo();
    });
  });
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
      <th class="col-amount text-right"><span class="th-proyectado">Proyectado</span></th>
      <th class="col-amount text-right">Real</th>
      <th class="col-actions"></th>
    </tr>
  `;
  table.appendChild(thead);

  // "→ todo": pasa a real, de una vez, los renglones de la categoría que
  // siguen en $0 (por ejemplo, todas las suscripciones del mes).
  if (admitePasarAReal(category)) {
    const todoBtn = createElement('button', {
      className: 'pasar-real-todo',
      type: 'button',
    }, ['→ todo']);
    todoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      pasarCategoriaAReal(category, section);
    });
    thead.querySelector('.th-proyectado').parentElement.appendChild(todoBtn);
  }
  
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
  actualizarBotonTodo(section, category.id);
  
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
  
  // Proyectado (+ flecha para pasarlo a real con un toque)
  const tdProy = createElement('td', { className: 'text-right' });
  const proyCell = buildEditableCell(
    formatARS(item.proyectado),
    'number',
    (val) => {
      item.proyectado = parseNumber(val);
      debouncedSave();
      refreshAfterEdit();
    },
    item.proyectado
  );
  const category = CATEGORIAS_EGRESO.find(c => c.id === Number(categoryId));
  tdProy.appendChild(admitePasarAReal(category)
    ? conFlechaPasarAReal(proyCell, item, categoryId, 'egreso')
    : proyCell);
  tr.appendChild(tdProy);
  
  // Real (no es inline editable, abre modal de transacciones)
  const tdReal = createElement('td', { className: 'text-right' });
  const displayReal = createElement('div', { 
    className: 'editable-cell__display cell-real', 
    style: { cursor: 'pointer', color: 'var(--color-info-text)' } 
  }, [formatARS(item.real)]);
  displayReal.addEventListener('click', () => openTransactionModal(item, categoryId, 'egreso'));
  tdReal.appendChild(displayReal);
  tr.appendChild(tdReal);
  
  // Actions: Delete
  const tdActions = createElement('td', { style: { whiteSpace: 'nowrap' } });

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
  // Mostrar u ocultar las flechas "pasar a real" según cómo quedó cada renglón
  actualizarFlechasPasarAReal();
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
            <option value="">¿Con tarjeta?…</option>
            ${opcionesMedioPago().map(m => `<option value="${m.id}" ${opcionMedioPara(tx?.medioPago) === m.id ? 'selected' : ''}>${m.icon} ${m.label}</option>`).join('')}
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
      medioPago: medioAGuardar($('#txf-medio')?.value || '', tx?.medioPago),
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
  await sincronizarRealesDesdeDB();
  const lista = type === 'ingreso' ? monthData.ingresos : (monthData.egresos[categoryId]?.items || []);
  const fresco = lista.find(i => i.id === item.id);
  item.real = fresco ? fresco.real : 0;

  const form = $('#tx-modal-form');
  if (form) form.innerHTML = '';
  const total = $('#tx-modal-total');
  if (total) total.textContent = `Total: ${formatARS(item.real)}`;
  renderTxProgress(item, categoryId, type);
  await loadTransactionsInModal(item, categoryId, type);
  mostrarRealEnFila(item);
  refreshAfterEdit();
}

/** Escribe el real actualizado en la celda "Real" de la fila del ítem. */
function mostrarRealEnFila(item) {
  const tr = document.querySelector(`tr[data-id="${item.id}"]`);
  const display = tr?.querySelector('.cell-real');
  if (display) display.textContent = formatARS(item.real);
}

/**
 * Trae de la base los `real` del mes (los calcula el sistema de
 * transacciones) y los copia en los ítems que tiene la vista, SIN reemplazar
 * los objetos: las filas guardan referencias a ellos, y reemplazarlos hacía
 * que una edición posterior del proyectado en esa fila no se guardara.
 */
async function sincronizarRealesDesdeDB() {
  const db = await dbGet('months', currentMonthKey);
  if (!db || !monthData) return;
  const ingById = new Map((db.ingresos || []).map(i => [i.id, i.real]));
  for (const it of monthData.ingresos || []) {
    if (ingById.has(it.id)) it.real = ingById.get(it.id);
  }
  for (const [catId, cat] of Object.entries(db.egresos || {})) {
    const mem = monthData.egresos?.[catId];
    if (!mem?.items) continue;
    const byId = new Map((cat.items || []).map(i => [i.id, i.real]));
    for (const it of mem.items) {
      if (byId.has(it.id)) it.real = byId.get(it.id);
    }
  }
}

// ─── PASAR LO PROYECTADO A REAL ─────────────────────────
/*
 * Cuando un gasto (o un ingreso) salió igual a lo previsto, la flecha → al
 * lado del proyectado lo registra como real con un toque: crea el mismo
 * movimiento que "Pagué lo que falta" del detalle (fecha de hoy si es el mes
 * en curso; si es un mes pasado, el último día), así que cuenta igual que
 * una carga a mano y se puede editar o borrar tocando Real.
 *
 * No aparece: en Inversión (hay que elegir a qué parte de la cartera va) ni en
 * Pago de tarjetas (lo arma el resumen), en los débitos automáticos de Config
 * (entran solos con el resumen de la tarjeta), en meses futuros, ni cuando ya
 * hay algo real cargado.
 */

/** Categorías de gasto donde tiene sentido la flecha (no las transferencias). */
function admitePasarAReal(category) {
  return !!category && !category.esTransferencia;
}

/** ¿El mes que se está mirando es posterior al de hoy? */
function esMesFuturo() {
  const { min } = monthRange(currentMonthKey);
  return min > toDateInputValue(new Date());
}

function ctxPasarAReal(categoryId) {
  return {
    categoryId,
    suscripciones: configData?.suscripcionesTarjeta || [],
    mesFuturo: esMesFuturo(),
  };
}

/** Envuelve la celda del proyectado con la flecha → al costado. */
function conFlechaPasarAReal(cell, item, categoryId, type) {
  const wrap = createElement('div', { className: 'proy-con-flecha' });
  wrap.appendChild(cell);
  const btn = createElement('button', {
    className: 'pasar-real',
    type: 'button',
    dataset: { itemId: item.id, categoryId: categoryId == null ? '' : String(categoryId), type },
  }, ['→']);
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    btn.disabled = true;
    const ok = await pasarItemAReal(item, categoryId, type);
    btn.disabled = false;
    if (ok) {
      mostrarRealEnFila(item);
      refreshAfterEdit();
      showToast(`${item.descripcion || 'Renglón'}: ${formatARS(item.real)} pasado a Real`, 'success');
    }
  });
  wrap.appendChild(btn);
  actualizarFlecha(btn, item);
  return wrap;
}

function actualizarFlecha(btn, item) {
  const categoryId = btn.dataset.categoryId ? Number(btn.dataset.categoryId) : null;
  const visible = puedePasarAReal(item, ctxPasarAReal(categoryId));
  btn.hidden = !visible;
  const label = `Pasar ${formatARS(item.proyectado)} a Real`;
  btn.title = label;
  btn.setAttribute('aria-label', `${label}${item.descripcion ? ` (${item.descripcion})` : ''}`);
}

function itemDeFlecha(btn) {
  if (btn.dataset.type === 'ingreso') return (monthData.ingresos || []).find(i => i.id === btn.dataset.itemId);
  return (monthData.egresos?.[btn.dataset.categoryId]?.items || []).find(i => i.id === btn.dataset.itemId);
}

function actualizarFlechasPasarAReal() {
  $$('.pasar-real').forEach(btn => {
    const item = itemDeFlecha(btn);
    if (item) actualizarFlecha(btn, item);
  });
  $$('.collapsible[data-cat-id]').forEach(sec => actualizarBotonTodo(sec, Number(sec.dataset.catId)));
}

/** "→ todo" visible solo si hay 2 o más renglones para pasar. */
function actualizarBotonTodo(section, categoryId) {
  const btn = section.querySelector('.pasar-real-todo');
  if (!btn) return;
  const { items, total } = itemsParaPasarAReal(monthData.egresos?.[categoryId]?.items, ctxPasarAReal(categoryId));
  btn.hidden = items.length < 2;
  const label = `Pasar a Real los ${items.length} renglones que siguen en $0 (${formatARS(total)})`;
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

/**
 * Registra el proyectado del ítem como real. Antes relee el mes de la base:
 * si mientras tanto se cargó algo real (en otra pestaña o el teléfono), no lo
 * duplica.
 * @returns {Promise<boolean>} true si guardó
 */
async function pasarItemAReal(item, categoryId, type) {
  await sincronizarRealesDesdeDB();
  if (!puedePasarAReal(item, ctxPasarAReal(categoryId))) {
    refreshAfterEdit();
    mostrarRealEnFila(item);
    showToast('Ese renglón ya tiene algo cargado en Real', 'info');
    return false;
  }
  await saveTransaction({
    mesId: currentMonthKey,
    type,
    categoryId,
    itemId: item.id,
    amount: Number(item.proyectado),
    date: dateInputToISO(defaultDateForMonth(currentMonthKey)),
    note: '',
    periodo: type === 'ingreso' ? await periodoPropuesto(item) : null,
  });
  await sincronizarRealesDesdeDB();
  return true;
}

/** "→ todo": pasa a real los renglones de la categoría que siguen en $0. */
async function pasarCategoriaAReal(category, section) {
  await sincronizarRealesDesdeDB();
  const { items, total } = itemsParaPasarAReal(monthData.egresos?.[category.id]?.items, ctxPasarAReal(category.id));
  if (!items.length) { refreshAfterEdit(); return; }
  const nombres = items.map(i => i.descripcion || 'sin nombre').join(', ');
  if (!(await confirmar(`¿Paso a Real lo proyectado de ${items.length} renglones de ${category.nombre} (${formatARS(total)})?\n\n${nombres}`, { ok: 'Pasar a Real' }))) return;
  let n = 0;
  for (const item of items) {
    if (await pasarItemAReal(item, category.id, 'egreso')) {
      mostrarRealEnFila(item);
      n++;
    }
  }
  refreshAfterEdit();
  actualizarBotonTodo(section, category.id);
  if (n) showToast(`${n} renglones de ${category.nombre} pasados a Real`, 'success');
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
            textoCuota(t) ? `<span class="badge" style="font-size:10px">${textoCuota(t)}</span>` : '',
            t.tarjeta?.moneda === 'USD' ? `<span class="badge" style="font-size:10px">${formatUSD(t.tarjeta.montoUSD)}</span>` : '',
          ].filter(Boolean).join(' ');
          return `
          <tr>
            <td class="text-muted" style="font-size:var(--font-size-xs)">${new Date(t.date).toLocaleDateString('es-AR')}</td>
            <td>${escapeHtml(t.note || '—')} ${extra}</td>
            ${esGasto ? `<td>
              <select class="form-field__input sel-medio" data-id="${t.id}" style="padding:2px 4px;font-size:var(--font-size-xs);width:auto">
                <option value="">— sin cargar —</option>
                ${opcionesMedioPago().map(m => `<option value="${m.id}" ${opcionMedioPara(t.medioPago) === m.id ? 'selected' : ''}>${m.icon} ${m.label}</option>`).join('')}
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
      tx.medioPago = medioAGuardar(sel.value || '', tx.medioPago);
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
      const tx = txs.find(t => t.id === btn.dataset.id);
      if (!tx) return;
      // Una compra en cuotas: se puede borrar esta cuota o la compra entera.
      if (tx.tarjeta?.grupo && (tx.tarjeta.de || 1) > 1) {
        const cuotas = await cuotasDelGrupo(tx.tarjeta.grupo);
        if (await confirmar(`Es la ${textoCuota(tx)} de una compra. ¿Borrar las ${cuotas.length} cuotas de todos los meses?`, { ok: 'Borrar la compra entera', peligro: true })) {
          btn.textContent = '...';
          await borrarCompraCompleta(tx.tarjeta.grupo);
          await refrescarItemDesdeDB(item, categoryId, type);
          renderEgresos();
          return;
        }
        if (!(await confirmar(`¿Borrar solo la ${textoCuota(tx)}?`, { ok: 'Borrar esta cuota', peligro: true }))) return;
        btn.textContent = '...';
        await deleteTransaction(tx);
        await refrescarItemDesdeDB(item, categoryId, type);
        return;
      }
      if (await confirmar('¿Eliminar esta transacción?', { ok: 'Eliminar', peligro: true })) {
        btn.textContent = '...';
        await deleteTransaction(tx);
        await refrescarItemDesdeDB(item, categoryId, type);
      }
    });
  });
}
