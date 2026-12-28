/**
 * MIS CUENTAS — Tarjetas de crédito: en qué resumen cae cada gasto (funciones puras)
 *
 * Modelo elegido (dic-2026): un gasto con tarjeta cuenta en el mes en que se
 * PAGA el resumen que lo cobra, no en el mes de la compra. Así cada mes
 * coincide con la plata que sale de la cuenta, como hacen las apps argentinas
 * y brasileñas (MiBalance, Mobills, Organizze).
 *
 *  - Compra hasta el día de cierre (inclusive) → entra en el resumen que cierra
 *    ese mes y se paga el mes siguiente.
 *  - Compra después del cierre → entra en el resumen del mes siguiente y se paga
 *    dos meses después.
 *  - Compra en N cuotas → una cuota por resumen, en N meses seguidos.
 *  - "Lo pagué en el momento" → cuenta en el mes de la compra, sin resumen.
 *  - Consumos en dólares: se guardan en USD (montoUSD) y se pasan a pesos con
 *    una estimación; al pagar el resumen se fija el valor según cómo se pagó:
 *    con dólares propios (dólar del mes) o en pesos (oficial + percepción).
 *
 * Todo lo de acá es puro (sin base de datos) para poder probarlo.
 */

import { mesKey, MESES, CATEGORIAS_EGRESO, esMedioTarjeta, MEDIOS_PAGO } from '../utils/constants.js';

/** Día de cierre que se asume si la tarjeta no tiene uno cargado. */
export const DIA_CIERRE_DEFAULT = 26;

/** Percepción sobre consumos en moneda extranjera pagados en pesos (dic-2026). */
export const PERCEPCION_USD = 0.30;

/** Categorías que no son gasto (inversión, pago de tarjeta). */
const TRANSFERENCIA_IDS = new Set(CATEGORIAS_EGRESO.filter(c => c.esTransferencia).map(c => c.id));

/**
 * Año, mes (0-11) y día de una fecha, en hora local. Acepta 'YYYY-MM-DD',
 * un ISO completo o un Date.
 */
export function partesFecha(fecha) {
  if (typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    const [y, m, d] = fecha.split('-').map(Number);
    return { y, m: m - 1, d };
  }
  const f = fecha instanceof Date ? fecha : new Date(fecha);
  return { y: f.getFullYear(), m: f.getMonth(), d: f.getDate() };
}

/** Clave de mes ("febrero-2027") desplazando `n` meses desde (y, m). */
function claveMes(y, m, n = 0) {
  const total = y * 12 + m + n;
  const año = Math.floor(total / 12);
  const mes = ((total % 12) + 12) % 12;
  return mesKey(MESES[mes], año);
}

/** Día de cierre válido (1-31) o el de por defecto. */
export function normalizarDiaCierre(dia) {
  const n = Math.round(Number(dia));
  return n >= 1 && n <= 31 ? n : DIA_CIERRE_DEFAULT;
}

/**
 * Mes en que se paga el resumen que incluye una compra.
 * @param {string|Date} fecha - fecha de la compra
 * @param {number} diaCierre - día del mes en que cierra la tarjeta
 * @returns {string} clave de mes, ej: 'febrero-2027'
 */
export function mesResumenDeCompra(fecha, diaCierre = DIA_CIERRE_DEFAULT) {
  const { y, m, d } = partesFecha(fecha);
  const ultimoDia = new Date(y, m + 1, 0).getDate();
  const cierre = Math.min(normalizarDiaCierre(diaCierre), ultimoDia);
  // Cierra este mes si la compra es hasta el cierre; si no, el que viene.
  // El resumen siempre se paga el mes siguiente al cierre.
  return claveMes(y, m, d <= cierre ? 1 : 2);
}

/**
 * Reparte un total en N cuotas iguales (a centavos); la última absorbe el
 * redondeo para que la suma dé exacto el total.
 * @returns {number[]}
 */
export function repartirCuotas(total, n) {
  const cuotas = Math.max(1, Math.round(Number(n)) || 1);
  const t = Math.round((Number(total) || 0) * 100);
  const base = Math.floor(t / cuotas);
  const montos = Array.from({ length: cuotas }, () => base);
  montos[cuotas - 1] = t - base * (cuotas - 1);
  return montos.map(c => c / 100);
}

/**
 * Plan de una compra con tarjeta: en qué mes cuenta cada cuota y cuánto.
 * @param {Object} p
 * @param {string|Date} p.fecha - fecha de compra
 * @param {number} p.total - monto total (en la moneda de la compra)
 * @param {number} [p.cuotas=1]
 * @param {number} [p.diaCierre]
 * @param {boolean} [p.enElMomento=false] - pagado ya: cuenta en el mes de compra
 * @returns {Array<{mesId:string, monto:number, cuota:number, de:number}>}
 */
export function planCompraTarjeta({ fecha, total, cuotas = 1, diaCierre = DIA_CIERRE_DEFAULT, enElMomento = false }) {
  if (enElMomento) {
    const { y, m } = partesFecha(fecha);
    return [{ mesId: claveMes(y, m), monto: Math.round((Number(total) || 0) * 100) / 100, cuota: 1, de: 1 }];
  }
  const montos = repartirCuotas(total, cuotas);
  const primero = mesResumenDeCompra(fecha, diaCierre);
  const { y, m } = (() => {
    const [mesNombre, año] = [primero.slice(0, primero.lastIndexOf('-')), Number(primero.slice(primero.lastIndexOf('-') + 1))];
    return { y: año, m: MESES.indexOf(mesNombre) };
  })();
  return montos.map((monto, i) => ({ mesId: claveMes(y, m, i), monto, cuota: i + 1, de: montos.length }));
}

/**
 * Fecha de cierre (YYYY-MM-DD) del resumen que se paga en `mesId`: el día de
 * cierre del mes anterior.
 */
export function fechaCierreDeResumen(mesId, diaCierre = DIA_CIERRE_DEFAULT) {
  const i = mesId.lastIndexOf('-');
  const año = Number(mesId.slice(i + 1));
  const m = MESES.indexOf(mesId.slice(0, i));
  const total = año * 12 + m - 1;
  const y = Math.floor(total / 12);
  const mm = ((total % 12) + 12) % 12;
  const dia = Math.min(normalizarDiaCierre(diaCierre), new Date(y, mm + 1, 0).getDate());
  return `${y}-${String(mm + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** ¿La transacción es un gasto que va en un resumen de tarjeta (modelo nuevo)? */
export function vaEnResumen(t) {
  return t?.type === 'egreso'
    && !!t.tarjeta
    && !t.tarjeta.enElMomento
    && !TRANSFERENCIA_IDS.has(Number(t.categoryId))
    && esMedioTarjeta(t.medioPago);
}

/**
 * Totales del resumen de cada tarjeta para un mes (el mes en que se paga).
 * Solo cuenta lo cargado con el modelo nuevo (las transacciones con `tarjeta`).
 *
 * @param {Array} txs - transacciones (de ese mes o de todos: se filtra por mesId)
 * @param {string} mesId
 * @returns {Object<string, {medio, pesos:number, usd:number, pesosDeUSD:number, total:number, cantidad:number, cuotas:number, items:Array}>}
 */
export function calcResumenesDelMes(txs, mesId) {
  const out = {};
  for (const t of txs || []) {
    if (t.mesId !== mesId || !vaEnResumen(t)) continue;
    const r = out[t.medioPago] || (out[t.medioPago] = { medio: t.medioPago, pesos: 0, usd: 0, pesosDeUSD: 0, total: 0, cantidad: 0, cuotas: 0, items: [] });
    const monto = Number(t.amount) || 0;
    if (t.tarjeta.moneda === 'USD') {
      r.usd += Number(t.tarjeta.montoUSD) || 0;
      r.pesosDeUSD += monto;
    } else {
      r.pesos += monto;
    }
    r.total += monto;
    r.cantidad++;
    if ((t.tarjeta.de || 1) > 1) r.cuotas++;
    r.items.push(t);
  }
  for (const r of Object.values(out)) {
    r.usd = Math.round(r.usd * 100) / 100;
    r.items.sort((a, b) => new Date(a.date) - new Date(b.date));
  }
  return out;
}

/**
 * Lo ya comprometido en los próximos resúmenes (cuotas y consumos cargados
 * para meses que vienen), por mes.
 * @param {Array} txs - todas las transacciones
 * @param {string} desdeMesId - mes actual (no incluido)
 * @param {number} [meses=6]
 * @returns {Array<{mesId:string, pesos:number, usd:number, cuotas:number}>}
 */
export function calcComprometido(txs, desdeMesId, meses = 6) {
  const i = desdeMesId.lastIndexOf('-');
  const año = Number(desdeMesId.slice(i + 1));
  const m = MESES.indexOf(desdeMesId.slice(0, i));
  const filas = [];
  for (let k = 1; k <= meses; k++) {
    const mesId = claveMes(año, m, k);
    const res = calcResumenesDelMes(txs, mesId);
    let pesos = 0, usd = 0, cuotas = 0;
    for (const r of Object.values(res)) { pesos += r.pesos; usd += r.usd; cuotas += r.cuotas; }
    filas.push({ mesId, pesos, usd: Math.round(usd * 100) / 100, cuotas });
  }
  return filas;
}

/** Clave del registro de pago de un resumen en config.resumenesTarjeta. */
export function claveResumen(medio, mesId) {
  return `${medio}|${mesId}`;
}

/**
 * Valor en pesos de un consumo en dólares pagado en pesos: el gasto al dólar
 * oficial y la percepción aparte (se recupera en ARCA o en Ganancias, por eso
 * no se cuenta como gasto).
 */
export function pagoUSDenPesos(usd, dolarOficial) {
  const gasto = Math.round((Number(usd) || 0) * (Number(dolarOficial) || 0) * 100) / 100;
  const percepcion = Math.round(gasto * PERCEPCION_USD * 100) / 100;
  return { gasto, percepcion, total: Math.round((gasto + percepcion) * 100) / 100 };
}

/**
 * Diferencia entre lo que calcula la app y el total del resumen del banco.
 * Positiva = el banco cobra más de lo que cargaste (te falta cargar algo).
 */
export function diferenciaConBanco(calc, registro) {
  const res = { pesos: null, usd: null };
  if (registro?.bancoPesos != null && registro.bancoPesos !== '') {
    res.pesos = Math.round(((Number(registro.bancoPesos) || 0) - (calc?.pesos || 0)) * 100) / 100;
  }
  if (registro?.bancoUSD != null && registro.bancoUSD !== '') {
    res.usd = Math.round(((Number(registro.bancoUSD) || 0) - (calc?.usd || 0)) * 100) / 100;
  }
  return res;
}

/** Total de percepciones registradas en los resúmenes pagados de un año. */
export function percepcionesDelAño(resumenes, año) {
  let total = 0;
  for (const [clave, r] of Object.entries(resumenes || {})) {
    const mesId = clave.slice(clave.indexOf('|') + 1);
    if (Number(mesId.slice(mesId.lastIndexOf('-') + 1)) !== Number(año)) continue;
    total += Number(r?.percepcion) || 0;
  }
  return Math.round(total * 100) / 100;
}

/**
 * Débitos automáticos (suscripciones) de una tarjeta que todavía no están
 * cargados en el resumen de `mesId`.
 */
export function suscripcionesPendientes(suscripciones, txs, medio, mesId) {
  const cargadas = new Set(
    (txs || []).filter(t => t.mesId === mesId && t.tarjeta?.suscripcionId).map(t => t.tarjeta.suscripcionId)
  );
  return (suscripciones || []).filter(s => s && s.activo !== false && s.medio === medio && !cargadas.has(s.id));
}

/** Día de cierre configurado para un medio de pago (o el de por defecto). */
export function diaCierreDe(medioId, medios = MEDIOS_PAGO) {
  return normalizarDiaCierre(medios.find(m => m.id === medioId)?.diaCierre);
}

/** Texto corto de las cuotas de una transacción ("cuota 2/6"), o ''. */
export function textoCuota(t) {
  const de = t?.tarjeta?.de || 1;
  return de > 1 ? `cuota ${t.tarjeta.cuota}/${de}` : '';
}
