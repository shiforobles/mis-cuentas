/**
 * Dashboard Tab 3 — GASTOS
 * Análisis de gastos: dona por categoría, ideal vs real, top gastos, tendencias.
 */
import { allMonths, dolarCCL, chartInstances, getChartDefaults, configData } from './dashboard.js';
import { calcTotalEgresos, calcSubtotalCategoria, calcDistribucionIdeal, calcTopGastos, calcTendenciaGastos, calcGastosPorMedioPago } from '../services/calculations.js';
import { dbGetTransactionsByMonth } from '../db/database.js';
import { formatARS, formatPercent } from '../utils/format.js';
import { MESES, MESES_SHORT, CATEGORIAS_EGRESO, ROUTES, labelMedioPago, mesKey, opcionMedioPara, MEDIO_SIN_TARJETA } from '../utils/constants.js';
import { $ } from '../utils/helpers.js';
import { navigate } from '../router.js';

/**
 * Panel "En qué billetera se fue la plata": desglosa las salidas del mes por
 * medio de pago. Sirve de arqueo — el total de cada billetera debería parecerse
 * al movimiento real de esa app; si no, hay gastos sin registrar.
 * @param {number} idx - índice del mes (0-11)
 */
async function renderMediosPagoPanel(idx) {
  const cont = document.getElementById('medios-pago-panel');
  if (!cont) return;

  const año = configData?.año || 2026;
  const txs = await dbGetTransactionsByMonth(mesKey(MESES[idx], año));
  // Lo que no es tarjeta (efectivo, débito, billeteras) se junta en "Sin tarjeta".
  const agrupadas = txs.map(t => (t.medioPago ? { ...t, medioPago: opcionMedioPara(t.medioPago) } : t));
  const { total, porMedio, sinMedio } = calcGastosPorMedioPago(agrupadas);
  const etiqueta = (id) => (id === MEDIO_SIN_TARJETA.id ? `${MEDIO_SIN_TARJETA.icon} ${MEDIO_SIN_TARJETA.label}` : labelMedioPago(id));
  if (!total) { cont.innerHTML = ''; return; }

  cont.innerHTML = `
    <div class="card section">
      <h3 class="card__title"><span class="card__title-icon">👛</span> Salidas con y sin tarjeta</h3>
      <div style="font-size:var(--font-size-xs);color:var(--color-text-muted);margin-bottom:var(--space-3)">
        Incluye gastos, inversiones y pagos de resumen. Lo de cada tarjeta se paga en su resumen; lo demás salió en el momento.
      </div>
      ${porMedio.map(m => {
        const pct = total > 0 ? (m.total / total) * 100 : 0;
        return `
          <div style="margin-bottom:var(--space-3)">
            <div style="display:flex;justify-content:space-between;align-items:baseline;gap:var(--space-2);margin-bottom:4px">
              <span style="font-weight:600;font-size:var(--font-size-sm)">${etiqueta(m.medio)}${m.esTarjeta ? ' <span class="text-muted" style="font-weight:400;font-size:var(--font-size-xs)">(se paga en el resumen)</span>' : ''}</span>
              <span style="white-space:nowrap"><strong>${formatARS(m.total)}</strong> <span class="text-muted" style="font-size:var(--font-size-xs)">· ${m.cantidad} mov.</span></span>
            </div>
            <div style="position:relative;height:6px;background:var(--color-bg-tertiary, rgba(255,255,255,.08));border-radius:999px;overflow:hidden">
              <div style="position:absolute;inset:0 auto 0 0;width:${pct}%;background:${m.esTarjeta ? 'var(--color-capital-text, #a855f7)' : 'var(--color-info-text, #3b82f6)'};border-radius:999px"></div>
            </div>
          </div>`;
      }).join('')}
      <div style="display:flex;justify-content:space-between;padding-top:var(--space-2);border-top:1px solid var(--color-border);font-weight:700">
        <span>Total salidas</span><span>${formatARS(total)}</span>
      </div>
      ${sinMedio.cantidad > 0 ? `
        <div style="margin-top:var(--space-2);font-size:var(--font-size-xs);color:var(--color-text-muted)">
          ${sinMedio.cantidad} movimiento(s) por ${formatARS(sinMedio.total)} sin medio cargado: se cuentan como sin tarjeta. Podés corregirlos desde el detalle de cada ítem en la vista Mes.
        </div>` : ''}
    </div>`;
}

export function renderTabGastos(panel) {
  const mesActualIdx = new Date().getMonth();

  panel.innerHTML = `
    <div class="card section" style="display:flex;align-items:center;gap:var(--space-3);flex-wrap:wrap">
      <label style="font-weight:600;font-size:var(--font-size-sm)">Mes:</label>
      <select id="gastos-mes-select" class="form-field__input" style="width:auto;padding:var(--space-2) var(--space-3)">
        ${MESES.map((m, i) => `<option value="${i}" ${i === mesActualIdx ? 'selected' : ''}>${MESES_SHORT[i]}</option>`).join('')}
      </select>
      <button class="btn btn--secondary btn--sm" id="btn-compare-months" style="margin-left:auto">📊 Comparar meses</button>
    </div>
    <div id="gastos-content"></div>
    <div class="card section">
      <h3 class="card__title"><span class="card__title-icon">📉</span> Tendencia por Categoría (año)</h3>
      <div class="chart-container" style="height:300px"><canvas id="chart-tendencia"></canvas></div>
    </div>
  `;

  const renderMonth = (idx) => {
    const m = allMonths[idx];
    const container = $('#gastos-content');
    if (!container) return;
    if (!m) { container.innerHTML = '<div class="empty-state"><div class="empty-state__text">Sin datos para este mes</div></div>'; return; }

    const dist = calcDistribucionIdeal(m.egresos, configData?.distribucionIdeal || {}, 'real', m.ingresos);
    const topG = calcTopGastos(m.egresos, 5, CATEGORIAS_EGRESO);
    const totalEg = calcTotalEgresos(m.egresos, 'real');

    // Alerts: gastos pasados de rosca y, aparte, ahorro por debajo del objetivo
    // (en inversión el semáforo mide quedarse corto, no excederse).
    const alertas = dist.filter(d => d.semaforo === 'danger' && !d.esInversion);
    const ahorroBajo = dist.filter(d => d.esInversion && d.semaforo !== 'ok');

    // Ritmo de gasto: solo para el mes calendario en curso
    const hoy = new Date();
    const esMesEnCurso = idx === hoy.getMonth();
    let ritmoHTML = '';
    if (esMesEnCurso) {
      const diaHoy = hoy.getDate();
      const diasMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
      const diasRestantes = diasMes - diaHoy;
      const presupuesto = calcTotalEgresos(m.egresos, 'proyectado');
      const porDia = diaHoy > 0 ? totalEg / diaHoy : 0;
      const proyeccionFinMes = porDia * diasMes;
      const restantePresu = presupuesto - totalEg;
      const disponiblePorDia = diasRestantes > 0 ? restantePresu / diasRestantes : restantePresu;
      const pasado = presupuesto > 0 && proyeccionFinMes > presupuesto;
      const pctProyeccion = presupuesto > 0 ? (proyeccionFinMes / presupuesto) * 100 : 0;
      ritmoHTML = `
        <div class="card section" ${pasado ? 'style="border-color:var(--color-warning, #d97706)"' : ''}>
          <h3 class="card__title"><span class="card__title-icon">⏳</span> Ritmo del mes (día ${diaHoy} de ${diasMes})</h3>
          <div class="dashboard-grid">
            <div>
              <div style="font-size:var(--font-size-xs);color:var(--color-text-tertiary)">GASTÁS POR DÍA</div>
              <div style="font-size:var(--font-size-xl);font-weight:800">${formatARS(porDia)}</div>
              <div style="font-size:var(--font-size-xs);color:var(--color-text-muted)">Llevás ${formatARS(totalEg)} de ${formatARS(presupuesto)} presupuestados</div>
            </div>
            <div>
              <div style="font-size:var(--font-size-xs);color:var(--color-text-tertiary)">A ESTE RITMO TERMINÁS EN</div>
              <div style="font-size:var(--font-size-xl);font-weight:800;color:${pasado ? 'var(--color-danger-text)' : 'var(--color-success-text)'}">${formatARS(proyeccionFinMes)}</div>
              <div style="font-size:var(--font-size-xs);color:${pasado ? 'var(--color-danger-text)' : 'var(--color-text-muted)'}">${presupuesto > 0 ? `${formatPercent(pctProyeccion, 0)} del presupuesto${pasado ? ' ⚠️' : ' ✓'}` : 'Sin presupuesto cargado'}</div>
            </div>
            <div>
              <div style="font-size:var(--font-size-xs);color:var(--color-text-tertiary)">PARA CUMPLIR EL PRESUPUESTO</div>
              <div style="font-size:var(--font-size-xl);font-weight:800;color:${disponiblePorDia >= 0 ? 'var(--color-text)' : 'var(--color-danger-text)'}">${disponiblePorDia >= 0 ? formatARS(disponiblePorDia) + '/día' : 'Excedido'}</div>
              <div style="font-size:var(--font-size-xs);color:var(--color-text-muted)">${disponiblePorDia >= 0 ? `te quedan ${formatARS(restantePresu)} para ${diasRestantes} día${diasRestantes !== 1 ? 's' : ''}` : `ya pasaste el presupuesto por ${formatARS(Math.abs(restantePresu))}`}</div>
            </div>
          </div>
        </div>`;
    }

    container.innerHTML = `
      ${ritmoHTML}
      <div id="medios-pago-panel"></div>
      ${alertas.length > 0 ? `<div class="card section" style="border-color:var(--color-danger);background:var(--color-danger-subtle)">
        <div style="font-weight:600;color:var(--color-danger-text);margin-bottom:var(--space-2)">⚠️ Categorías excedidas</div>
        ${alertas.map(a => `<div style="font-size:var(--font-size-sm)">• <strong>${a.nombre}</strong>: ${formatPercent(a.percentActual)} (ideal: ${formatPercent(a.percentIdeal)})</div>`).join('')}
      </div>` : ''}
      ${ahorroBajo.length > 0 ? `<div class="card section" style="border-color:var(--color-warning, #d97706)">
        <div style="font-weight:600;color:var(--color-warning-text, #d97706);margin-bottom:var(--space-2)">💰 Ahorro por debajo del objetivo</div>
        ${ahorroBajo.map(a => `<div style="font-size:var(--font-size-sm)">• <strong>${a.nombre}</strong>: ${formatPercent(a.percentActual)} de tus ingresos (objetivo mínimo: ${formatPercent(a.percentIdeal)} = ${formatARS(a.montoIdeal)})</div>`).join('')}
      </div>` : ''}

      <div class="dashboard-grid">
        <div class="section"><div class="card">
          <h3 class="card__title"><span class="card__title-icon">🍩</span> Gastos por Categoría</h3>
          <div class="chart-container"><canvas id="chart-gastos-cat"></canvas></div>
        </div></div>
        <div class="section"><div class="card">
          <h3 class="card__title"><span class="card__title-icon">🔥</span> Top Gastos</h3>
          ${topG.length > 0 ? `<div class="top-gastos-list">
            ${topG.map((g, i) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:var(--space-2) 0;${i < topG.length - 1 ? 'border-bottom:1px solid var(--color-border)' : ''}">
              <div><span style="margin-right:var(--space-2)">${g.catIcon}</span><strong>${g.descripcion}</strong><br><span class="text-muted" style="font-size:var(--font-size-xs)">${g.catNombre}</span></div>
              <div style="font-weight:700;white-space:nowrap">${formatARS(g.real)}</div>
            </div>`).join('')}
          </div>` : '<div class="empty-state"><div class="empty-state__text">Sin gastos reales</div></div>'}
        </div></div>
      </div>

      <div class="card section">
        <h3 class="card__title"><span class="card__title-icon">🎯</span> Distribución Ideal vs Real</h3>
        <div style="font-size:var(--font-size-xs);color:var(--color-text-muted);margin-bottom:var(--space-3)">
          ${dist[0]?.sobreIngresos ? `Sobre tus ingresos reales del mes (${formatARS(dist[0].base)})` : `Sobre los egresos del mes (${formatARS(dist[0]?.base || 0)}) — sin ingresos cargados`}
        </div>
        <div class="annual-table-wrap">
          <table class="data-table"><thead><tr>
            <th>Categoría</th><th class="text-right">% Ideal</th><th class="text-right">Monto Real</th><th class="text-right">% Real</th><th>Estado</th>
          </tr></thead><tbody>
            ${dist.map(d => {
              const sColor = d.semaforo === 'ok' ? 'var(--color-success)' : d.semaforo === 'warning' ? 'var(--color-warning)' : 'var(--color-danger)';
              return `<tr${d.esInversion ? ' style="background:var(--color-capital-subtle)"' : ''}>
                <td style="font-weight:500">${d.esInversion ? '💰 ' : ''}${d.nombre}</td>
                <td class="text-right text-muted">${formatPercent(d.percentIdeal)}${d.esInversion ? ' mín.' : ''}</td>
                <td class="text-right">${formatARS(d.montoReal)}</td>
                <td class="text-right" style="font-weight:600">${formatPercent(d.percentActual)}</td>
                <td><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${sColor}"></span></td>
              </tr>`;
            }).join('')}
          </tbody></table>
        </div>
      </div>
    `;

    renderMediosPagoPanel(idx);

    // Dona gastos por categoría
    import('chart.js').then(({ Chart, registerables }) => {
      Chart.register(...registerables);
      const { colors, options } = getChartDefaults();
      const labels = [], vals = [];
      CATEGORIAS_EGRESO.filter(cat => !cat.esTransferencia).forEach(cat => {
        const sub = calcSubtotalCategoria(m.egresos[cat.id], 'real');
        if (sub > 0) { labels.push(cat.icon + ' ' + cat.nombre); vals.push(sub); }
      });
      const ctx = document.getElementById('chart-gastos-cat')?.getContext('2d');
      if (ctx && labels.length) {
        if (chartInstances.gastosCat) chartInstances.gastosCat.destroy();
        chartInstances.gastosCat = new Chart(ctx, {
          type: 'doughnut',
          data: { labels, datasets: [{ data: vals, backgroundColor: colors.slice(0, labels.length), borderWidth: 0, cutout: '55%' }] },
          options: { ...options, plugins: { ...options.plugins, legend: { position: 'bottom', labels: { ...options.plugins.legend.labels, padding: 8, font: { size: 10 } } } } }
        });
      }
    });
  };

  renderMonth(mesActualIdx);

  // Month selector
  $('#gastos-mes-select')?.addEventListener('change', (e) => {
    renderMonth(parseInt(e.target.value));
  });

  // Compare button (F3)
  $('#btn-compare-months')?.addEventListener('click', () => {
    navigate(ROUTES.COMPARE);
  });

  // Tendencia anual
  import('chart.js').then(({ Chart, registerables }) => {
    Chart.register(...registerables);
    const { fontColor, gridColor, colors, options } = getChartDefaults();
    const tendencia = calcTendenciaGastos(allMonths, 'real');
    const datasets = [];
    CATEGORIAS_EGRESO.filter(cat => !cat.esTransferencia).forEach((cat, i) => {
      const data = tendencia[cat.id];
      if (data && data.some(v => v > 0)) {
        datasets.push({ label: cat.nombre, data, borderColor: colors[i % colors.length], backgroundColor: 'transparent', tension: 0.3, pointRadius: 3, borderWidth: 2 });
      }
    });
    const ctx = document.getElementById('chart-tendencia')?.getContext('2d');
    if (ctx && datasets.length) {
      chartInstances.tendencia = new Chart(ctx, {
        type: 'line',
        data: { labels: MESES_SHORT, datasets },
        options: { ...options, scales: { x: { ticks: { color: fontColor }, grid: { display: false } }, y: { ticks: { color: fontColor }, grid: { color: gridColor } } } }
      });
    }
  });
}
