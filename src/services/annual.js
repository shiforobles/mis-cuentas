/**
 * MIS CUENTAS — Resumen del año (funciones puras, testeadas)
 *
 * Todo lo que compara meses entre sí se mide también en dólares (al CCL de
 * cada mes). Con la inflación argentina, comparar pesos de enero con pesos de
 * diciembre engaña: un gasto que "subió 60%" en pesos puede haber bajado en
 * términos reales. Los totales del año se muestran en las dos monedas.
 */

import { CATEGORIAS_EGRESO } from '../utils/constants.js';
import { calcTotalIngresos, calcTotalEgresos, calcTotalMovimientosCapital, calcSubtotalCategoria } from './calculations.js';
import { normalizarTexto } from './tx-helpers.js';

const TRANSFERENCIA_IDS = new Set(CATEGORIAS_EGRESO.filter(c => c.esTransferencia).map(c => c.id));
const RECUPERADOS = '♻️ Recuperados';

const div = (a, b) => (b && isFinite(b) && isFinite(a) ? a / b : 0);

/** ¿El mes tiene algo real cargado? */
export function mesConDatos(m) {
  if (!m) return false;
  return calcTotalIngresos(m.ingresos, 'real') > 0 || calcTotalEgresos(m.egresos, 'real') > 0;
}

/**
 * Mes por mes y totales del año, en ARS y USD.
 * @param {Array} meses - 12 registros (o null)
 * @param {number[]} dolarPorMes - CCL de cada mes (mismo índice)
 */
export function calcResumenAnual(meses, dolarPorMes = []) {
  const filas = [];
  const tot = { ingresos: 0, gastos: 0, capital: 0, ahorro: 0, ingresosUSD: 0, gastosUSD: 0, ahorroUSD: 0, capitalUSD: 0 };
  for (let i = 0; i < 12; i++) {
    const m = meses[i];
    const dolar = dolarPorMes[i] || m?.dolarCCL || 0;
    const ingresos = calcTotalIngresos(m?.ingresos, 'real');
    const gastos = calcTotalEgresos(m?.egresos, 'real');
    const capital = calcTotalMovimientosCapital(m?.egresos, 'real');
    const ahorro = ingresos - gastos;
    const conDatos = mesConDatos(m);
    const fila = {
      idx: i, conDatos, ingresos, gastos, capital, ahorro,
      tasa: div(ahorro, ingresos) * 100,
      ingresosUSD: div(ingresos, dolar), gastosUSD: div(gastos, dolar),
      ahorroUSD: div(ahorro, dolar), capitalUSD: div(capital, dolar),
    };
    filas.push(fila);
    if (!conDatos) continue;
    for (const k of Object.keys(tot)) tot[k] += fila[k];
  }
  const conDatos = filas.filter(f => f.conDatos);
  const conIngresos = conDatos.filter(f => f.ingresos > 0);
  const ordenTasa = [...conIngresos].sort((a, b) => b.tasa - a.tasa);
  return {
    filas,
    totales: { ...tot, tasa: div(tot.ahorro, tot.ingresos) * 100 },
    mesesConDatos: conDatos.length,
    promedioGastoUSD: div(tot.gastosUSD, conDatos.length),
    promedioIngresoUSD: div(tot.ingresosUSD, conDatos.length),
    mejorMes: ordenTasa[0] || null,
    peorMes: ordenTasa.length > 1 ? ordenTasa[ordenTasa.length - 1] : null,
    mesesEnRojo: conDatos.filter(f => f.ahorro < 0).map(f => f.idx),
  };
}

/**
 * Gasto del año por categoría (sin inversión ni pago de tarjeta), con la
 * comparación primera mitad vs segunda mitad del año en USD.
 */
export function calcCategoriasAnual(meses, dolarPorMes = [], categorias = CATEGORIAS_EGRESO) {
  const resumen = calcResumenAnual(meses, dolarPorMes);
  const idxs = resumen.filas.filter(f => f.conDatos).map(f => f.idx);
  const mitad = Math.ceil(idxs.length / 2);
  const primera = new Set(idxs.slice(0, mitad));
  const segunda = new Set(idxs.slice(mitad));
  const out = [];
  for (const cat of categorias) {
    if (TRANSFERENCIA_IDS.has(Number(cat.id))) continue;
    let totalARS = 0, totalUSD = 0, usd1 = 0, usd2 = 0;
    for (const i of idxs) {
      const m = meses[i];
      const sub = calcSubtotalCategoria(m?.egresos?.[cat.id], 'real');
      const usd = div(sub, dolarPorMes[i] || m?.dolarCCL || 0);
      totalARS += sub; totalUSD += usd;
      if (primera.has(i)) usd1 += usd; else if (segunda.has(i)) usd2 += usd;
    }
    if (totalARS <= 0) continue;
    const prom1 = div(usd1, primera.size);
    const prom2 = div(usd2, segunda.size);
    out.push({
      id: cat.id, nombre: cat.nombre, icon: cat.icon,
      totalARS, totalUSD,
      pctIngresos: div(totalARS, resumen.totales.ingresos) * 100,
      pctGastos: div(totalARS, resumen.totales.gastos) * 100,
      promedioMensualUSD: div(totalUSD, idxs.length),
      variacionUSD: prom1 > 0 && segunda.size > 0 ? ((prom2 - prom1) / prom1) * 100 : null,
    });
  }
  return out.sort((a, b) => b.totalARS - a.totalARS);
}

/**
 * Ítems de gasto que más subieron y bajaron, en USD: promedio de los últimos
 * 3 meses con datos contra el promedio de los meses anteriores.
 */
export function calcItemsQueMasCambiaron(meses, dolarPorMes = [], n = 5) {
  const idxs = meses.map((m, i) => (mesConDatos(m) ? i : -1)).filter(i => i >= 0);
  if (idxs.length < 4) return { subas: [], bajas: [] };
  const recientes = new Set(idxs.slice(-3));
  const anteriores = idxs.slice(0, -3);
  const items = new Map();
  for (const i of idxs) {
    const m = meses[i];
    const dolar = dolarPorMes[i] || m?.dolarCCL || 0;
    for (const [catId, cat] of Object.entries(m.egresos || {})) {
      if (TRANSFERENCIA_IDS.has(Number(catId))) continue;
      for (const it of cat?.items || []) {
        if (!it || it.descripcion === RECUPERADOS) continue;
        const key = `${catId}|${normalizarTexto(it.descripcion)}`;
        const e = items.get(key) || { descripcion: it.descripcion, categoryId: Number(catId), rec: 0, ant: 0 };
        const usd = div(Number(it.real) || 0, dolar);
        if (recientes.has(i)) e.rec += usd; else e.ant += usd;
        items.set(key, e);
      }
    }
  }
  const lista = [...items.values()].map(e => {
    const promRec = e.rec / 3;
    const promAnt = div(e.ant, anteriores.length);
    return { ...e, promRecienteUSD: promRec, promAnteriorUSD: promAnt, difUSD: promRec - promAnt, pct: promAnt > 0 ? ((promRec - promAnt) / promAnt) * 100 : null };
  }).filter(e => Math.abs(e.difUSD) >= 1);
  return {
    subas: lista.filter(e => e.difUSD > 0).sort((a, b) => b.difUSD - a.difUSD).slice(0, n),
    bajas: lista.filter(e => e.difUSD < 0).sort((a, b) => a.difUSD - b.difUSD).slice(0, n),
  };
}

/**
 * Qué tan cerca estuvo lo real de lo proyectado, por categoría (solo meses con
 * datos). desvio > 0: gastaste más de lo que planeabas.
 */
export function calcPrecisionPresupuesto(meses, categorias = CATEGORIAS_EGRESO) {
  const idxs = meses.map((m, i) => (mesConDatos(m) ? i : -1)).filter(i => i >= 0);
  const out = [];
  for (const cat of categorias) {
    if (TRANSFERENCIA_IDS.has(Number(cat.id))) continue;
    let proy = 0, real = 0, mesesExcedido = 0;
    for (const i of idxs) {
      const c = meses[i]?.egresos?.[cat.id];
      const p = calcSubtotalCategoria(c, 'proyectado');
      const r = calcSubtotalCategoria(c, 'real');
      proy += p; real += r;
      if (p > 0 && r > p * 1.05) mesesExcedido++;
    }
    if (proy <= 0 && real <= 0) continue;
    out.push({ id: cat.id, nombre: cat.nombre, icon: cat.icon, proyectado: proy, real, desvio: proy > 0 ? ((real - proy) / proy) * 100 : null, mesesExcedido, meses: idxs.length });
  }
  return out.sort((a, b) => Math.abs(b.real - b.proyectado) - Math.abs(a.real - a.proyectado));
}

/** Ingresos del año por fuente (cada ítem de ingreso), en ARS y USD. */
export function calcIngresosPorFuente(meses, dolarPorMes = []) {
  const fuentes = new Map();
  let total = 0;
  for (let i = 0; i < 12; i++) {
    const m = meses[i];
    if (!m) continue;
    const dolar = dolarPorMes[i] || m.dolarCCL || 0;
    for (const it of m.ingresos || []) {
      const r = Number(it.real) || 0;
      if (r <= 0) continue;
      const key = normalizarTexto(it.descripcion);
      const f = fuentes.get(key) || { descripcion: it.descripcion, totalARS: 0, totalUSD: 0, meses: 0 };
      f.totalARS += r; f.totalUSD += div(r, dolar); f.meses++;
      fuentes.set(key, f);
      total += r;
    }
  }
  return [...fuentes.values()]
    .map(f => ({ ...f, pct: div(f.totalARS, total) * 100 }))
    .sort((a, b) => b.totalARS - a.totalARS);
}

/**
 * Ingresos agrupados por mes TRABAJADO (período) y por mes COBRADO. Solo
 * cuenta las transacciones de ingreso (los históricos importados sin
 * transacciones no tienen período).
 * @param {Array} txs
 * @param {number} año
 * @returns {{ porPeriodo:number[], porCobro:number[], conPeriodo:number }}
 */
export function calcIngresosPorPeriodo(txs, año) {
  const porPeriodo = new Array(12).fill(0);
  const porCobro = new Array(12).fill(0);
  let conPeriodo = 0;
  const idxDe = (key) => {
    const m = /^(.+)-(\d{4})$/.exec(key || '');
    if (!m || Number(m[2]) !== año) return -1;
    return ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'].indexOf(m[1]);
  };
  for (const t of txs || []) {
    if (t?.type !== 'ingreso') continue;
    const monto = Number(t.amount) || 0;
    const ic = idxDe(t.mesId);
    if (ic >= 0) porCobro[ic] += monto;
    const ip = idxDe(t.periodo || t.mesId);
    if (ip >= 0) porPeriodo[ip] += monto;
    if (t.periodo && t.periodo !== t.mesId) conPeriodo++;
  }
  return { porPeriodo, porCobro, conPeriodo };
}

/** Redondea a miles (los presupuestos no necesitan pesos sueltos). */
const aMiles = (v) => Math.round(v / 1000) * 1000;

/**
 * Propuesta de presupuesto para el mes siguiente: para cada ítem, el promedio
 * real de los últimos N meses con datos (si en alguno no hubo gasto, cuenta
 * como 0). Muestra al lado el proyectado actual (del último mes con datos).
 *
 * @param {Array} meses - 12 registros
 * @param {number} [n=3]
 * @returns {Array<{tipo, categoryId, descripcion, actual, sugerido}>}
 */
export function calcPropuestaPresupuesto(meses, n = 3) {
  const idxs = meses.map((m, i) => (mesConDatos(m) ? i : -1)).filter(i => i >= 0).slice(-n);
  if (!idxs.length) return [];
  const ultimo = meses[idxs[idxs.length - 1]];
  const acc = new Map();
  const sumar = (tipo, categoryId, it, i) => {
    if (!it || it.descripcion === RECUPERADOS) return;
    const key = `${tipo}|${categoryId ?? ''}|${normalizarTexto(it.descripcion)}`;
    const e = acc.get(key) || { tipo, categoryId, descripcion: it.descripcion, suma: 0, actual: 0 };
    e.suma += Number(it.real) || 0;
    if (meses[i] === ultimo) e.actual = Number(it.proyectado) || 0;
    acc.set(key, e);
  };
  for (const i of idxs) {
    const m = meses[i];
    for (const it of m.ingresos || []) sumar('ingreso', null, it, i);
    for (const [catId, cat] of Object.entries(m.egresos || {})) {
      for (const it of cat?.items || []) sumar('egreso', Number(catId), it, i);
    }
  }
  return [...acc.values()]
    .map(e => ({ tipo: e.tipo, categoryId: e.categoryId, descripcion: e.descripcion, actual: e.actual, sugerido: aMiles(e.suma / idxs.length) }))
    .filter(e => e.sugerido > 0 || e.actual > 0);
}

/**
 * Aplica una propuesta a un mes: actualiza el proyectado de los ítems que
 * coinciden por descripción y agrega los que falten. No toca lo real.
 * @param {Object} mes - registro del mes destino (se modifica y se devuelve)
 * @param {Array} propuesta - items de calcPropuestaPresupuesto (los elegidos)
 * @param {() => string} newId
 * @returns {{ mes:Object, actualizados:number, agregados:number }}
 */
export function aplicarPropuesta(mes, propuesta, newId) {
  let actualizados = 0, agregados = 0;
  for (const p of propuesta) {
    let lista;
    if (p.tipo === 'ingreso') {
      lista = mes.ingresos = mes.ingresos || [];
    } else {
      mes.egresos = mes.egresos || {};
      if (!mes.egresos[p.categoryId]) mes.egresos[p.categoryId] = { items: [] };
      lista = mes.egresos[p.categoryId].items;
    }
    const it = lista.find(x => normalizarTexto(x.descripcion) === normalizarTexto(p.descripcion));
    if (it) {
      if (it.proyectado !== p.sugerido) { it.proyectado = p.sugerido; actualizados++; }
    } else {
      const nuevo = { id: newId(), descripcion: p.descripcion, proyectado: p.sugerido, real: 0 };
      if (p.tipo === 'ingreso') Object.assign(nuevo, { horasSemanales: '', horasMensuales: '', horasTotal: '' });
      lista.push(nuevo);
      agregados++;
    }
  }
  return { mes, actualizados, agregados };
}
