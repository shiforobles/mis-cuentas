/**
 * MIS CUENTAS — Vista de Captura Rápida (Mobile)
 * Flujo de carga de gastos/ingresos optimizado para celular.
 *
 * Pasos: monto (+ qué fue) → categoría (con sugerencia por la nota) → ítem,
 * fecha, cómo se pagó, proyecto y guardar.
 *
 * El mes donde se guarda sale de la FECHA del movimiento (por defecto hoy),
 * no del año que esté mirando la app: el 1/1 cae en enero del año nuevo y un
 * gasto de ayer que te olvidaste el 31/12 sigue cayendo en diciembre.
 */

import { dbGet, dbGetAll, dbPut } from '../db/database.js';
import { ensureMonth } from '../db/seed.js';
import { saveTransaction, findDuplicatesFor } from '../services/transactions.js';
import { calcTotalIngresos, calcTotalEgresos } from '../services/calculations.js';
import { suggestItemsFromNote, defaultPeriodo, pendienteDeItem, buildItemInfo, normalizarTexto } from '../services/tx-helpers.js';
import { getProyectos, proyectoParaFecha } from '../services/projects.js';
import { formatARS, formatUSD, parseNumber } from '../utils/format.js';
import { mesKeyFromDate, toDateInputValue, dateInputToISO, shiftMesKey, labelMesKey } from '../utils/dates.js';
import { CATEGORIAS_EGRESO, MEDIO_PAGO_DEFAULT, CATEGORIAS_TRANSFERENCIA_IDS, esMedioTarjeta, opcionesMedioPago, opcionMedioPara } from '../utils/constants.js';
import { planCompraTarjeta, diaCierreDe } from '../services/tarjeta.js';
import { guardarCompraTarjeta } from '../services/tarjeta-store.js';
import { $, showToast, generateId, escapeHtml, confirmar, pedirTexto } from '../utils/helpers.js';

let currentMonthKey = null; // mes donde se va a guardar (según la fecha elegida)
let monthData = null;
let proyectos = [];
let historia = null; // { txs, itemInfo } para sugerencias (se carga una vez por vista)

/** Categoría "Inversión" (ver CATEGORIAS_EGRESO en constants.js). */
const CATEGORIA_INVERSION_ID = 8;

/** Medio de pago recordado entre cargas (lo más habitual se repite). */
function readUltimoMedioPago() {
  try {
    const v = localStorage.getItem('misCuentas.ultimoMedioPago');
    return opcionMedioPara(v) || MEDIO_PAGO_DEFAULT;
  } catch { return MEDIO_PAGO_DEFAULT; }
}

function estadoInicial(type = null) {
  return {
    type, // 'egreso' | 'ingreso'
    step: 0, // 0: home, 1: monto, 2: categoria, 3: item
    amount: 0,
    categoryId: null,
    itemId: null,
    itemDesc: null, // para conservar la elección si cambia la fecha (y el mes)
    note: '',
    fecha: toDateInputValue(new Date()),
    periodo: null,
    proyectoId: null,
    proyectoTocado: false,
    medioPago: readUltimoMedioPago(), // cómo se pagó (separado del rubro)
    carteraLink: null, // { section, key } destino del aporte en la cartera
    // Tarjeta de crédito: moneda del consumo, cuotas y si ya se pagó.
    moneda: 'ARS',
    cuotas: 1,
    enElMomento: false,
  };
}

let flowState = estadoInicial();

/**
 * @param {{tipo?: string}} [query] - atajos del ícono: ?tipo=gasto|ingreso
 */
export async function renderQuickAdd(query = {}) {
  const main = document.getElementById('app-main');

  // El "Restante" de arriba es siempre el del mes calendario de HOY.
  const hoyKey = mesKeyFromDate(new Date());
  const mesHoy = await ensureMonth(hoyKey);
  proyectos = (await getProyectos()).filter(p => p.activo !== false);
  historia = null;

  if (!mesHoy) {
    main.innerHTML = `<div class="empty-state">Error: No se encontraron datos para el mes en curso.</div>`;
    return;
  }

  const ingresosReales = calcTotalIngresos(mesHoy.ingresos, 'real');
  const egresosReales = calcTotalEgresos(mesHoy.egresos, 'real');
  const restante = ingresosReales - egresosReales;

  main.innerHTML = `
    <div class="quick-add-view fade-in">

      <div id="quick-add-home" class="quick-add-step active">
        <div class="quick-add-header">
          <h2 style="font-size:var(--font-size-sm);color:var(--color-text-secondary);text-transform:uppercase;letter-spacing:1px;margin-bottom:var(--space-2)">Restante de ${labelMesKey(hoyKey)}</h2>
          <div class="quick-add-restante ${restante >= 0 ? 'text-success' : 'text-danger'}" style="font-size:var(--font-size-3xl);font-weight:800;line-height:1">
            ${formatARS(restante)}
          </div>
          <div style="font-size:var(--font-size-xs);color:var(--color-text-muted);margin-top:var(--space-2)">
            Gastado: ${formatARS(egresosReales)}
          </div>
        </div>

        <div class="quick-add-actions" style="display:flex;flex-direction:column;gap:var(--space-4);margin-top:var(--space-8)">
          <button id="btn-start-egreso" class="btn btn--danger" style="padding:var(--space-4);font-size:var(--font-size-xl);border-radius:16px;box-shadow:0 10px 25px rgba(239, 68, 68, 0.2)">
            ➖ NUEVO GASTO
          </button>
          <button id="btn-start-ingreso" class="btn btn--success" style="padding:var(--space-4);font-size:var(--font-size-xl);border-radius:16px;box-shadow:0 10px 25px rgba(34, 197, 94, 0.2)">
            ➕ NUEVO INGRESO
          </button>
        </div>
      </div>

      <!-- Paso 1: Monto -->
      <div id="quick-add-amount" class="quick-add-step" style="display:none">
        <div style="display:flex;align-items:center;margin-bottom:var(--space-6)">
          <button id="btn-back-1" class="btn btn--ghost" style="padding:var(--space-2)">⬅ Volver</button>
          <h2 style="flex:1;text-align:center;font-size:var(--font-size-lg)" id="qa-amount-title">Ingresá el monto</h2>
        </div>
        <div style="text-align:center;margin-bottom:var(--space-4)">
          <span style="font-size:var(--font-size-3xl);font-weight:800;color:var(--color-text-secondary)">$</span>
          <input type="text" id="qa-amount-input" inputmode="numeric" placeholder="0"
                 style="font-size:var(--font-size-3xl);font-weight:800;background:transparent;border:none;color:var(--color-text);width:60%;text-align:center;outline:none;border-bottom:2px solid var(--color-primary)">
        </div>
        <input type="text" id="qa-note-input" class="form-field__input" placeholder="¿Qué fue? (opcional, ej: super Coto)" style="width:100%;margin-bottom:var(--space-4)" autocomplete="off">
        <button id="btn-next-amount" class="btn btn--primary" style="width:100%;padding:var(--space-4);font-size:var(--font-size-lg)">Siguiente ➡</button>
      </div>

      <!-- Paso 2: Categoría (solo egresos) -->
      <div id="quick-add-category" class="quick-add-step" style="display:none">
        <div style="display:flex;align-items:center;margin-bottom:var(--space-4)">
          <button id="btn-back-2" class="btn btn--ghost" style="padding:var(--space-2)">⬅ Volver</button>
          <h2 style="flex:1;text-align:center;font-size:var(--font-size-lg)">Elegí Categoría</h2>
        </div>
        <div id="qa-suggest" style="display:none;margin-bottom:var(--space-3)"></div>
        <div class="qa-category-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:var(--space-3)">
          ${CATEGORIAS_EGRESO.map(cat => `
            <button class="btn btn--secondary qa-cat-btn" data-id="${cat.id}" style="padding:var(--space-4) var(--space-2);display:flex;flex-direction:column;gap:var(--space-2);height:100px;justify-content:center;border-radius:12px">
              <span style="font-size:var(--font-size-xl)">${cat.icon}</span>
              <span style="font-size:var(--font-size-xs);white-space:normal;line-height:1.2">${cat.nombre}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <!-- Paso 3: Ítem y Guardar -->
      <div id="quick-add-item" class="quick-add-step" style="display:none">
        <div style="display:flex;align-items:center;margin-bottom:var(--space-3)">
          <button id="btn-back-3" class="btn btn--ghost" style="padding:var(--space-2)">⬅ Volver</button>
          <h2 style="flex:1;text-align:center;font-size:var(--font-size-lg)">Seleccioná el ítem</h2>
        </div>

        <div style="display:flex;gap:var(--space-2);align-items:center;margin-bottom:var(--space-3);flex-wrap:wrap">
          <label for="qa-fecha" style="font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary)">📅 Fecha</label>
          <input type="date" id="qa-fecha" class="form-field__input" style="flex:1;min-width:140px">
          <span id="qa-mes-destino" class="text-muted" style="font-size:var(--font-size-xs)"></span>
        </div>

        <div id="qa-item-list" style="display:flex;flex-direction:column;gap:var(--space-2);max-height:42vh;overflow-y:auto;margin-bottom:var(--space-4)">
          <!-- Lista generada dinámicamente -->
        </div>

        <!-- Período trabajado (solo ingresos) -->
        <div id="qa-periodo" style="display:none;margin-bottom:var(--space-4)"></div>

        <!-- Proyecto / viaje (solo si hay proyectos activos) -->
        <div id="qa-proyecto" style="display:none;margin-bottom:var(--space-4)"></div>

        <!-- Selector de destino en cartera (solo categoría Inversión) -->
        <div id="qa-cartera-link" style="display:none;margin-bottom:var(--space-4)"></div>

        <!-- Medio de pago (solo egresos): separa el CÓMO del QUÉ -->
        <div id="qa-medio-pago" style="display:none;margin-bottom:var(--space-4)">
          <label style="display:block;font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary);margin-bottom:var(--space-2)">
            ¿Con tarjeta de crédito?
          </label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--space-2)" id="qa-medio-grid">
            ${opcionesMedioPago().map(m => `
              <button type="button" class="btn btn--secondary qa-medio-btn" data-medio="${m.id}"
                      style="padding:var(--space-2);display:flex;align-items:center;gap:var(--space-2);justify-content:center;font-size:var(--font-size-xs)">
                <span>${m.icon}</span><span>${m.label}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Tarjeta de crédito: moneda, cuotas, pagado en el momento -->
        <div id="qa-tarjeta" style="display:none;margin-bottom:var(--space-4);padding:var(--space-3);border:1px solid var(--color-border);border-radius:12px">
          <div style="display:flex;gap:var(--space-2);align-items:center;flex-wrap:wrap;margin-bottom:var(--space-2)">
            <span style="font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary)">Moneda</span>
            <button type="button" class="btn btn--secondary btn--sm qa-moneda-btn" data-moneda="ARS">$ Pesos</button>
            <button type="button" class="btn btn--secondary btn--sm qa-moneda-btn" data-moneda="USD">US$ Dólares</button>
          </div>
          <div id="qa-cuotas-wrap" style="display:flex;gap:var(--space-2);align-items:center;margin-bottom:var(--space-2)">
            <label for="qa-cuotas" style="font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary)">Cuotas</label>
            <select id="qa-cuotas" class="form-field__input" style="width:auto">
              ${[1, 2, 3, 4, 5, 6, 9, 10, 12, 18, 24].map(n => `<option value="${n}">${n === 1 ? '1 pago' : n + ' cuotas'}</option>`).join('')}
            </select>
          </div>
          <label style="display:flex;align-items:center;gap:var(--space-2);font-size:var(--font-size-sm);cursor:pointer">
            <input type="checkbox" id="qa-en-el-momento"> Ya lo pagué (no va al resumen)
          </label>
          <div id="qa-tarjeta-info" style="font-size:var(--font-size-xs);color:var(--color-text-secondary);margin-top:var(--space-2)"></div>
        </div>

        <button id="btn-save-tx" class="btn btn--primary" style="width:100%;padding:var(--space-4);font-size:var(--font-size-lg)" disabled>Guardar $0</button>
      </div>

    </div>
  `;

  bindEvents();

  // Atajos del ícono de la app ("+ Gasto" / "+ Ingreso").
  if (query?.tipo === 'gasto') startFlow('egreso');
  else if (query?.tipo === 'ingreso') startFlow('ingreso');
}

/** Transacciones e ítems de todos los meses (para sugerencias). */
async function getHistoria() {
  if (historia) return historia;
  const [txs, months] = await Promise.all([dbGetAll('transactions'), dbGetAll('months')]);
  historia = { txs, itemInfo: buildItemInfo(months) };
  return historia;
}

/** Carga el mes que corresponde a la fecha elegida (creándolo si hace falta). */
async function cargarMesDeFecha() {
  currentMonthKey = mesKeyFromDate(flowState.fecha);
  monthData = await ensureMonth(currentMonthKey);
  const destino = $('#qa-mes-destino');
  const hoyKey = mesKeyFromDate(new Date());
  if (destino) {
    destino.textContent = currentMonthKey === hoyKey ? '' : `→ se guarda en ${labelMesKey(currentMonthKey)}`;
    destino.style.color = currentMonthKey === hoyKey ? '' : 'var(--color-warning-text, #d97706)';
  }
}

function bindEvents() {
  // Flujo Home
  $('#btn-start-egreso').addEventListener('click', () => startFlow('egreso'));
  $('#btn-start-ingreso').addEventListener('click', () => startFlow('ingreso'));

  // Back buttons
  $('#btn-back-1').addEventListener('click', () => showStep(0));
  $('#btn-back-2').addEventListener('click', () => showStep(1));
  $('#btn-back-3').addEventListener('click', () => {
    if (flowState.type === 'egreso') showStep(2);
    else showStep(1); // Ingreso saltea categoría
  });

  // Amount input format — sin límite de dígitos, formato de miles en vivo
  const amountInput = $('#qa-amount-input');
  amountInput.addEventListener('input', (e) => {
    let raw = e.target.value.replace(/\D/g, '');
    e.target.value = raw ? new Intl.NumberFormat('es-AR').format(Number(raw)) : '';
  });
  amountInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-next-amount').click(); });
  $('#qa-note-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-next-amount').click(); });

  // Amount Next
  $('#btn-next-amount').addEventListener('click', async () => {
    const val = parseNumber(amountInput.value);
    if (val <= 0) {
      showToast('Ingresá un monto válido', 'warning');
      return;
    }
    flowState.amount = val;
    flowState.note = $('#qa-note-input').value.trim();
    $('#btn-save-tx').textContent = `Guardar ${formatARS(val)}`;

    if (flowState.type === 'egreso') {
      await renderSuggestions();
      showStep(2); // ir a categorías
    } else {
      await goToItemStep(null);
    }
  });

  // Categorías
  document.querySelectorAll('.qa-cat-btn').forEach(btn => {
    btn.addEventListener('click', () => goToItemStep(parseInt(btn.dataset.id, 10)));
  });

  // Fecha: si cambia de mes, se recarga la lista de ítems de ese mes.
  $('#qa-fecha').addEventListener('change', async (e) => {
    if (!e.target.value) return;
    flowState.fecha = e.target.value;
    const mesAntes = currentMonthKey;
    await cargarMesDeFecha();
    if (mesAntes !== currentMonthKey) {
      await loadItems(flowState.categoryId);
      if (flowState.type === 'ingreso') await renderPeriodoSelector();
    }
    if (!flowState.proyectoTocado) renderProyectoSelector();
    renderTarjetaInfo();
  });

  // Medio de pago
  document.querySelectorAll('.qa-medio-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flowState.medioPago = btn.dataset.medio;
      try { localStorage.setItem('misCuentas.ultimoMedioPago', flowState.medioPago); } catch { /* ignore */ }
      marcarMedioActivo();
      renderTarjetaInfo();
    });
  });

  // Tarjeta: moneda, cuotas, pagado en el momento
  document.querySelectorAll('.qa-moneda-btn').forEach(btn => {
    btn.addEventListener('click', () => { flowState.moneda = btn.dataset.moneda; renderTarjetaInfo(); });
  });
  $('#qa-cuotas').addEventListener('change', (e) => { flowState.cuotas = Number(e.target.value) || 1; renderTarjetaInfo(); });
  $('#qa-en-el-momento').addEventListener('change', (e) => { flowState.enElMomento = e.target.checked; renderTarjetaInfo(); });

  // Guardar
  $('#btn-save-tx').addEventListener('click', handleSave);
}

async function goToItemStep(categoryId) {
  flowState.categoryId = categoryId;
  $('#qa-fecha').value = flowState.fecha;
  await cargarMesDeFecha();
  await loadItems(categoryId);
  await renderCarteraLinkSelector();
  await renderPeriodoSelector();
  renderProyectoSelector();
  actualizarVisibilidadMedioPago();
  showStep(3);
}

/**
 * Sugerencia de ítem según la nota ("coto" → Alimentación Hogar), aprendida de
 * tus cargas anteriores. Un toque y va directo al ítem.
 */
async function renderSuggestions() {
  const wrap = $('#qa-suggest');
  if (!wrap) return;
  wrap.style.display = 'none';
  wrap.innerHTML = '';
  if (!flowState.note) return;
  const { txs, itemInfo } = await getHistoria();
  const sugs = suggestItemsFromNote(txs, itemInfo, flowState.note, 'egreso').slice(0, 3);
  if (!sugs.length) return;
  wrap.style.display = 'block';
  wrap.innerHTML = `
    <div style="font-size:var(--font-size-xs);color:var(--color-text-secondary);margin-bottom:var(--space-2)">Por lo que cargaste antes con “${escapeHtml(flowState.note)}”:</div>
    <div style="display:flex;flex-direction:column;gap:var(--space-2)">
      ${sugs.map((s, i) => {
        const cat = CATEGORIAS_EGRESO.find(c => c.id === s.categoryId);
        return `<button type="button" class="btn btn--secondary qa-sug" data-i="${i}" style="justify-content:space-between;display:flex;border:1px solid var(--color-primary)">
          <span>${cat?.icon || '📦'} ${escapeHtml(s.descripcion)}</span>
          <span class="text-muted" style="font-size:var(--font-size-xs)">${s.veces} ${s.veces === 1 ? 'vez' : 'veces'}</span>
        </button>`;
      }).join('')}
    </div>`;
  wrap.querySelectorAll('.qa-sug').forEach(btn => {
    btn.addEventListener('click', async () => {
      const s = sugs[Number(btn.dataset.i)];
      flowState.itemDesc = s.descripcion;
      if (s.ultimoMedioPago) flowState.medioPago = opcionMedioPara(s.ultimoMedioPago) || flowState.medioPago;
      await goToItemStep(s.categoryId);
    });
  });
}

/** Resalta el medio de pago elegido. */
function marcarMedioActivo() {
  document.querySelectorAll('.qa-medio-btn').forEach(b => {
    const activo = b.dataset.medio === flowState.medioPago;
    b.style.borderColor = activo ? 'var(--color-primary)' : 'transparent';
    b.style.fontWeight = activo ? '700' : '400';
    b.style.opacity = activo ? '1' : '0.65';
  });
}

/**
 * Muestra el selector de medio de pago solo cuando aplica: en egresos que son
 * gasto real. No aplica en ingresos ni en las categorías de transferencia
 * (pagar el resumen o invertir sale de una cuenta, no genera consumo nuevo).
 */
function actualizarVisibilidadMedioPago() {
  const wrap = $('#qa-medio-pago');
  if (!wrap) return;
  const esTransferencia = CATEGORIAS_TRANSFERENCIA_IDS.includes(flowState.categoryId);
  const aplica = flowState.type === 'egreso' && !esTransferencia;
  wrap.style.display = aplica ? 'block' : 'none';
  if (aplica) marcarMedioActivo();
  renderTarjetaInfo();
}

/** ¿El gasto que se está cargando es con tarjeta de crédito (y es gasto)? */
function esCompraConTarjeta() {
  return flowState.type === 'egreso'
    && !CATEGORIAS_TRANSFERENCIA_IDS.includes(flowState.categoryId)
    && esMedioTarjeta(flowState.medioPago);
}

/**
 * Bloque de tarjeta: moneda, cuotas y en qué resumen cae. Con tarjeta, el
 * gasto cuenta en el mes en que pagás el resumen (cierre configurado en
 * Config), y cada cuota en su mes.
 */
function renderTarjetaInfo() {
  const wrap = $('#qa-tarjeta');
  if (!wrap) return;
  const aplica = esCompraConTarjeta();
  wrap.style.display = aplica ? 'block' : 'none';
  if (!aplica) {
    flowState.moneda = 'ARS';
    actualizarBotonGuardar();
    return;
  }
  document.querySelectorAll('.qa-moneda-btn').forEach(b => {
    const activo = b.dataset.moneda === flowState.moneda;
    b.style.borderColor = activo ? 'var(--color-primary)' : 'transparent';
    b.style.fontWeight = activo ? '700' : '400';
  });
  $('#qa-cuotas').value = String(flowState.cuotas);
  $('#qa-cuotas-wrap').style.display = flowState.enElMomento ? 'none' : 'flex';
  $('#qa-en-el-momento').checked = flowState.enElMomento;

  const plan = planCompraTarjeta({
    fecha: flowState.fecha,
    total: flowState.amount,
    cuotas: flowState.cuotas,
    diaCierre: diaCierreDe(flowState.medioPago),
    enElMomento: flowState.enElMomento,
  });
  const fmt = (v) => (flowState.moneda === 'USD' ? formatUSD(v) : formatARS(v));
  let texto;
  if (flowState.enElMomento) {
    texto = `Cuenta en ${labelMesKey(plan[0].mesId)}, el mes de la compra.`;
  } else if (plan.length === 1) {
    texto = `Va al resumen que pagás en <strong>${labelMesKey(plan[0].mesId)}</strong> (cierra el ${diaCierreDe(flowState.medioPago)}).`;
  } else {
    texto = `${plan.length} cuotas de ${fmt(plan[0].monto)}: de <strong>${labelMesKey(plan[0].mesId)}</strong> a ${labelMesKey(plan[plan.length - 1].mesId)}.`;
  }
  if (flowState.moneda === 'USD') texto += ' En pesos se fija cuando pagás el resumen.';
  $('#qa-tarjeta-info').innerHTML = texto;
  const destino = $('#qa-mes-destino');
  if (destino) destino.textContent = '';
  actualizarBotonGuardar();
}

function actualizarBotonGuardar() {
  const btn = $('#btn-save-tx');
  if (!btn || btn.textContent === 'Guardando...') return;
  const usd = esCompraConTarjeta() && flowState.moneda === 'USD';
  btn.textContent = `Guardar ${usd ? formatUSD(flowState.amount) : formatARS(flowState.amount)}`;
}

function startFlow(type) {
  flowState = estadoInicial(type);
  flowState.step = 1;
  $('#qa-amount-input').value = '';
  $('#qa-note-input').value = '';
  $('#btn-save-tx').disabled = true;
  $('#qa-amount-title').textContent = type === 'egreso' ? 'Ingresá el gasto' : 'Ingresá el ingreso';
  $('#qa-amount-title').style.color = type === 'egreso' ? 'var(--color-danger)' : 'var(--color-success)';
  $('#qa-note-input').placeholder = type === 'egreso' ? '¿Qué fue? (opcional, ej: super Coto)' : 'Nota (opcional, ej: liquidación noviembre)';

  showStep(1);
  setTimeout(() => $('#qa-amount-input')?.focus(), 100);
}

function showStep(stepNum) {
  document.querySelectorAll('.quick-add-step').forEach(el => el.style.display = 'none');
  const steps = ['quick-add-home', 'quick-add-amount', 'quick-add-category', 'quick-add-item'];
  $('#' + steps[stepNum]).style.display = 'block';
  flowState.step = stepNum;
}

function seleccionarItem(container, id) {
  container.querySelectorAll('.qa-item-row').forEach(r => r.style.borderColor = 'transparent');
  const row = container.querySelector(`[data-id="${id}"]`);
  if (!row) return;
  row.style.borderColor = 'var(--color-primary)';
  flowState.itemId = id;
  flowState.itemDesc = row.dataset.desc;
  $('#btn-save-tx').disabled = false;
  if (flowState.type === 'ingreso') renderPeriodoSelector();
}

async function loadItems(categoryId) {
  const container = $('#qa-item-list');
  let items = [];

  if (flowState.type === 'ingreso') {
    items = [...(monthData.ingresos || [])];
  } else {
    items = [...(monthData.egresos?.[categoryId]?.items || [])];
  }

  // Orden por uso en el mes
  try {
    const { dbGetTransactionsByMonth } = await import('../db/database.js');
    const txs = await dbGetTransactionsByMonth(currentMonthKey);
    const freq = {};
    txs.forEach(tx => { freq[tx.itemId] = (freq[tx.itemId] || 0) + 1; });
    items.sort((a, b) => (freq[b.id] || 0) - (freq[a.id] || 0));
  } catch { /* fallback: original order */ }

  container.innerHTML = items.map(item => {
    const pend = pendienteDeItem(item);
    const extra = flowState.type === 'ingreso' && pend > 0
      ? `Falta cobrar: ${formatARS(pend)}`
      : `Real: ${formatARS(item.real)}`;
    return `
    <div class="card card--interactive qa-item-row" data-id="${item.id}" data-desc="${escapeHtml(item.descripcion)}" style="padding:var(--space-3);display:flex;justify-content:space-between;gap:var(--space-2)">
      <span style="font-weight:600">${escapeHtml(item.descripcion)}</span>
      <span class="text-muted" style="font-size:var(--font-size-xs);white-space:nowrap">${extra}</span>
    </div>`;
  }).join('');

  container.innerHTML += `
    <div class="card card--interactive qa-item-row qa-item-new" data-new="true" style="padding:var(--space-3);border:1px dashed var(--color-primary);color:var(--color-primary);text-align:center">
      ➕ Agregar nuevo ítem...
    </div>
  `;

  // Bind items
  container.querySelectorAll('.qa-item-row:not(.qa-item-new)').forEach(row => {
    row.addEventListener('click', () => seleccionarItem(container, row.dataset.id));
  });

  // Conservar la elección (por descripción) si cambió el mes, o la sugerida.
  flowState.itemId = null;
  $('#btn-save-tx').disabled = true;
  if (flowState.itemDesc) {
    const match = items.find(i => normalizarTexto(i.descripcion) === normalizarTexto(flowState.itemDesc));
    if (match) seleccionarItem(container, match.id);
  }

  // Bind new item
  container.querySelector('.qa-item-new').addEventListener('click', async () => {
    const name = await pedirTexto('Nombre del nuevo ítem:', { ok: 'Agregar' });
    if (name && name.trim()) {
      const newItem = {
        id: generateId(),
        descripcion: name.trim(),
        proyectado: 0,
        real: 0
      };
      if (flowState.type === 'ingreso') {
        Object.assign(newItem, { horasSemanales: '', horasMensuales: '', horasTotal: '' });
        monthData.ingresos.push(newItem);
      } else {
        if (!monthData.egresos[categoryId]) monthData.egresos[categoryId] = { items: [] };
        monthData.egresos[categoryId].items.push(newItem);
      }

      // Persistir el ítem ANTES de que se guarde la transacción: si no se
      // espera (await), recalculateItemReal puede leer el mes sin el ítem y
      // dejar el "real" en 0 (la transacción queda guardada pero no suma).
      await dbPut('months', monthData);

      flowState.itemDesc = newItem.descripcion;
      await loadItems(categoryId); // re-render list (y lo selecciona)
    }
  });
}

/**
 * Ingresos: ¿de qué mes es el trabajo que estás cobrando? Propone lo mismo que
 * la última vez para ese trabajo (ej: si OSECAC te paga a mes vencido, propone
 * el mes anterior).
 */
async function renderPeriodoSelector() {
  const wrap = $('#qa-periodo');
  if (!wrap) return;
  if (flowState.type !== 'ingreso') { wrap.style.display = 'none'; flowState.periodo = null; return; }
  let propuesto = currentMonthKey;
  if (flowState.itemDesc) {
    const { txs, itemInfo } = await getHistoria();
    propuesto = defaultPeriodo(txs, itemInfo, flowState.itemDesc, currentMonthKey);
  }
  flowState.periodo = propuesto;
  const opciones = [0, -1, -2, -3].map(n => shiftMesKey(currentMonthKey, n));
  wrap.style.display = 'block';
  wrap.innerHTML = `
    <label style="display:block;font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary);margin-bottom:var(--space-2)">
      🗓️ ¿De qué mes es este trabajo?
    </label>
    <select id="qa-periodo-select" class="form-field__input" style="width:100%">
      ${opciones.map((k, i) => `<option value="${k}" ${k === propuesto ? 'selected' : ''}>${labelMesKey(k)}${i === 0 ? ' (el mismo mes)' : ''}</option>`).join('')}
    </select>`;
  $('#qa-periodo-select').addEventListener('change', (e) => { flowState.periodo = e.target.value; });
}

/** Proyecto o viaje (solo si hay alguno activo). Se elige solo por fecha. */
function renderProyectoSelector() {
  const wrap = $('#qa-proyecto');
  if (!wrap) return;
  if (flowState.type !== 'egreso' || !proyectos.length) { wrap.style.display = 'none'; flowState.proyectoId = null; return; }
  if (!flowState.proyectoTocado) {
    flowState.proyectoId = proyectoParaFecha(proyectos, flowState.fecha)?.id || null;
  }
  wrap.style.display = 'block';
  wrap.innerHTML = `
    <label style="display:block;font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary);margin-bottom:var(--space-2)">
      🧳 ¿Es parte de un proyecto o viaje?
    </label>
    <select id="qa-proyecto-select" class="form-field__input" style="width:100%">
      <option value="">No</option>
      ${proyectos.map(p => `<option value="${p.id}" ${p.id === flowState.proyectoId ? 'selected' : ''}>${p.icon || '🧳'} ${escapeHtml(p.nombre)}</option>`).join('')}
    </select>`;
  $('#qa-proyecto-select').addEventListener('change', (e) => {
    flowState.proyectoId = e.target.value || null;
    flowState.proyectoTocado = true;
  });
}

/**
 * Renderiza el selector "¿A qué parte de tu cartera va este aporte?".
 * Solo aparece para la categoría Inversión. Ofrece TODAS las líneas de la
 * cartera (Inversiones primero, luego Liquidez), sin importar la moneda: si la
 * línea está en USD, el aporte ARS se convierte con el CCL del mes al guardar
 * (ver buildCarteraLink en transactions.js). Por defecto suma a la primera
 * línea de inversión; se puede elegir "No sumar a cartera".
 */
async function renderCarteraLinkSelector() {
  const wrap = $('#qa-cartera-link');
  if (!wrap) return;

  if (flowState.type !== 'egreso' || flowState.categoryId !== CATEGORIA_INVERSION_ID) {
    wrap.style.display = 'none';
    wrap.innerHTML = '';
    flowState.carteraLink = null;
    return;
  }

  const portfolio = await dbGet('portfolio', 'current');
  const opts = [];
  const collect = (section) => {
    Object.entries(portfolio?.[section] || {}).forEach(([key, item]) => {
      const moneda = item.moneda === 'USD' ? 'US$' : 'ARS';
      opts.push({ section, key, label: `${item.label || key} · ${moneda}` });
    });
  };
  collect('inversiones'); // inversiones primero (lo más usado)
  collect('liquidez');

  flowState.carteraLink = opts.length ? { section: opts[0].section, key: opts[0].key } : null;

  wrap.style.display = 'block';
  wrap.innerHTML = `
    <label style="display:block;font-size:var(--font-size-sm);font-weight:600;color:var(--color-text-secondary);margin-bottom:var(--space-2)">
      💼 ¿A qué parte de tu cartera va este aporte?
    </label>
    <select id="qa-cartera-select" class="form-field__input" style="width:100%">
      ${opts.map((o, i) => `
        <option value="${o.section}:${o.key}" ${i === 0 ? 'selected' : ''}>${escapeHtml(o.label)}</option>
      `).join('')}
      <option value="">No sumar a cartera</option>
    </select>
  `;

  $('#qa-cartera-select').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) { flowState.carteraLink = null; return; }
    const [section, key] = v.split(':');
    flowState.carteraLink = { section, key };
  });
}

async function handleSave() {
  if (!flowState.itemId || flowState.amount <= 0) return;

  const btn = $('#btn-save-tx');
  const fechaISO = dateInputToISO(flowState.fecha);

  if (esCompraConTarjeta()) {
    await guardarConTarjeta(btn, fechaISO);
    return;
  }

  // ¿Ya cargaste esto? (mismo ítem, mismo monto, a ±3 días)
  const dups = await findDuplicatesFor({ itemId: flowState.itemId, amount: flowState.amount, date: fechaISO });
  if (dups.length) {
    const d = dups[0];
    const cuando = new Date(d.date).toLocaleDateString('es-AR');
    if (!(await confirmar(`Ya cargaste ${formatARS(d.amount)} en este ítem el ${cuando}${d.note ? ` (“${d.note}”)` : ''}.\n\n¿Lo guardo igual?`, { ok: 'Guardar igual' }))) return;
  }

  btn.textContent = 'Guardando...';
  btn.disabled = true;

  try {
    await saveTransaction({
      mesId: currentMonthKey,
      type: flowState.type,
      categoryId: flowState.categoryId,
      itemId: flowState.itemId,
      amount: flowState.amount,
      date: fechaISO,
      note: flowState.note,
      medioPago: flowState.type === 'egreso' ? flowState.medioPago : null,
      periodo: flowState.type === 'ingreso' && flowState.periodo !== currentMonthKey ? flowState.periodo : null,
      proyectoId: flowState.type === 'egreso' ? flowState.proyectoId : null,
      carteraLink: flowState.carteraLink,
    });

    const hoyKey = mesKeyFromDate(new Date());
    const enOtroMes = currentMonthKey !== hoyKey ? ` en ${labelMesKey(currentMonthKey)}` : '';
    if (flowState.carteraLink) {
      showToast(`✓ Aporte guardado${enOtroMes} y sumado a tu cartera`, 'success');
    } else {
      showToast(`✓ Guardado${enOtroMes}`, 'success');
    }
    renderQuickAdd(); // Reload home view to show updated totals
  } catch (error) {
    console.error(error);
    showToast('Error al guardar', 'error');
    btn.textContent = 'Reintentar';
    btn.disabled = false;
  }
}

/** Guarda un gasto con tarjeta: cada cuota en el mes de su resumen. */
async function guardarConTarjeta(btn, fechaISO) {
  // Duplicados: solo para un pago en pesos (lo más común de repetir sin querer).
  if (flowState.moneda === 'ARS' && (flowState.enElMomento || flowState.cuotas === 1)) {
    const plan = planCompraTarjeta({ fecha: flowState.fecha, total: flowState.amount, diaCierre: diaCierreDe(flowState.medioPago), enElMomento: flowState.enElMomento });
    if (plan[0].mesId === currentMonthKey) {
      const dups = await findDuplicatesFor({ itemId: flowState.itemId, amount: flowState.amount, date: fechaISO });
      if (dups.length) {
        const d = dups[0];
        if (!(await confirmar(`Ya cargaste ${formatARS(d.amount)} en este ítem el ${new Date(d.date).toLocaleDateString('es-AR')}${d.note ? ` (“${d.note}”)` : ''}.\n\n¿Lo guardo igual?`, { ok: 'Guardar igual' }))) return;
      }
    }
  }
  btn.textContent = 'Guardando...';
  btn.disabled = true;
  try {
    const txs = await guardarCompraTarjeta({
      fechaISO,
      categoryId: flowState.categoryId,
      itemDesc: flowState.itemDesc,
      total: flowState.amount,
      moneda: flowState.moneda,
      cuotas: flowState.cuotas,
      enElMomento: flowState.enElMomento,
      medioPago: flowState.medioPago,
      note: flowState.note,
      proyectoId: flowState.proyectoId,
    });
    const primero = txs[0].mesId;
    const ultimo = txs[txs.length - 1].mesId;
    if (flowState.enElMomento) showToast(`✓ Guardado en ${labelMesKey(primero)}`, 'success');
    else if (txs.length === 1) showToast(`✓ Va al resumen de ${labelMesKey(primero)}`, 'success');
    else showToast(`✓ ${txs.length} cuotas, de ${labelMesKey(primero)} a ${labelMesKey(ultimo)}`, 'success');
    renderQuickAdd();
  } catch (error) {
    console.error(error);
    showToast('Error al guardar', 'error');
    btn.textContent = 'Reintentar';
    btn.disabled = false;
  }
}
