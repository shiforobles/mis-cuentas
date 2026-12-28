/**
 * MIS CUENTAS — Tarjetas de crédito: guardar compras, débitos automáticos y
 * pagos de resumen (la parte que toca la base; la lógica está en tarjeta.js).
 *
 * Registros nuevos, todos dentro de lo que ya se sincroniza:
 *  - transacción.tarjeta = { compra, moneda, montoUSD, cuota, de, grupo,
 *      enElMomento, suscripcionId, dolarUsado }
 *  - config.resumenesTarjeta['visa|febrero-2027'] = { bancoPesos, bancoUSD,
 *      pagado, forma: 'pesos'|'usd', dolarOficial, percepcion, fechaPago }
 *  - config.suscripcionesTarjeta = [{ id, descripcion, categoryId, medio,
 *      moneda, monto, activo }]
 */

import { dbGet, dbPut, dbGetAll } from '../db/database.js';
import { ensureMonth } from '../db/seed.js';
import { saveTransaction, deleteTransaction } from './transactions.js';
import { getDolarCCL } from './dollar.js';
import { normalizarTexto } from './tx-helpers.js';
import { generateId } from '../utils/helpers.js';
import {
  planCompraTarjeta, calcResumenesDelMes, claveResumen, pagoUSDenPesos,
  fechaCierreDeResumen, diaCierreDe,
} from './tarjeta.js';

/**
 * Busca un ítem de gasto por nombre en un mes (creando el mes y el ítem si
 * hace falta). Las cuotas caen en meses futuros, que puede que todavía no
 * tengan ese ítem.
 * @returns {Promise<Object>} el ítem
 */
export async function ensureItemEnMes(mesId, categoryId, descripcion) {
  const month = await ensureMonth(mesId);
  if (!month.egresos[categoryId]) month.egresos[categoryId] = { items: [] };
  const items = month.egresos[categoryId].items;
  let item = items.find(i => normalizarTexto(i.descripcion) === normalizarTexto(descripcion));
  if (!item) {
    item = { id: generateId(), descripcion, proyectado: 0, real: 0 };
    items.push(item);
    await dbPut('months', month);
  }
  return item;
}

/** Pesos estimados de un monto en dólares para un mes (dólar del mes). */
async function estimarPesos(usd, mesId) {
  const dolar = await getDolarCCL(mesId);
  return { pesos: Math.round(usd * dolar * 100) / 100, dolar };
}

/**
 * Guarda una compra con tarjeta repartida en sus resúmenes.
 * @param {Object} c
 * @param {string} c.fechaISO - fecha de compra
 * @param {number} c.categoryId
 * @param {string} c.itemDesc - nombre del ítem (se busca en cada mes)
 * @param {number} c.total - en la moneda de la compra
 * @param {'ARS'|'USD'} [c.moneda]
 * @param {number} [c.cuotas]
 * @param {boolean} [c.enElMomento]
 * @param {string} c.medioPago
 * @param {string} [c.note]
 * @param {string|null} [c.proyectoId]
 * @param {string|null} [c.suscripcionId]
 * @returns {Promise<Array>} transacciones guardadas (una por cuota)
 */
export async function guardarCompraTarjeta(c) {
  const moneda = c.moneda === 'USD' ? 'USD' : 'ARS';
  const plan = planCompraTarjeta({
    fecha: c.fechaISO,
    total: c.total,
    cuotas: c.enElMomento ? 1 : c.cuotas,
    diaCierre: diaCierreDe(c.medioPago),
    enElMomento: !!c.enElMomento,
  });
  const grupo = plan.length > 1 ? generateId() : null;
  const guardadas = [];
  for (const p of plan) {
    const item = await ensureItemEnMes(p.mesId, c.categoryId, c.itemDesc);
    let amount = p.monto;
    let montoUSD = null;
    let dolarUsado = null;
    if (moneda === 'USD') {
      montoUSD = p.monto;
      const est = await estimarPesos(p.monto, p.mesId);
      amount = est.pesos;
      dolarUsado = est.dolar;
    }
    guardadas.push(await saveTransaction({
      mesId: p.mesId,
      type: 'egreso',
      categoryId: c.categoryId,
      itemId: item.id,
      amount,
      date: c.fechaISO,
      note: c.note || '',
      medioPago: c.medioPago,
      proyectoId: c.proyectoId || null,
      carteraLink: null,
      tarjeta: {
        compra: c.fechaISO,
        moneda,
        montoUSD,
        dolarUsado,
        cuota: p.cuota,
        de: p.de,
        grupo,
        enElMomento: !!c.enElMomento,
        suscripcionId: c.suscripcionId || null,
      },
    }));
  }
  return guardadas;
}

/** Todas las cuotas de una compra (mismo grupo), ordenadas. */
export async function cuotasDelGrupo(grupo) {
  if (!grupo) return [];
  const todas = await dbGetAll('transactions');
  return todas.filter(t => t.tarjeta?.grupo === grupo).sort((a, b) => (a.tarjeta.cuota || 0) - (b.tarjeta.cuota || 0));
}

/** Borra todas las cuotas de una compra. */
export async function borrarCompraCompleta(grupo) {
  const cuotas = await cuotasDelGrupo(grupo);
  for (const t of cuotas) await deleteTransaction(t);
  return cuotas.length;
}

// ─── Resúmenes ──────────────────────────────────────────

async function getConfig() {
  return (await dbGet('config', 'global')) || { id: 'global' };
}

/** Registro de pago/cotejo de un resumen (o {} si no hay). */
export async function getRegistroResumen(medio, mesId) {
  const config = await getConfig();
  return config.resumenesTarjeta?.[claveResumen(medio, mesId)] || {};
}

/** Todos los registros de resúmenes. */
export async function getRegistrosResumenes() {
  return (await getConfig()).resumenesTarjeta || {};
}

async function guardarRegistro(medio, mesId, cambios) {
  const config = await getConfig();
  config.resumenesTarjeta = config.resumenesTarjeta || {};
  const k = claveResumen(medio, mesId);
  config.resumenesTarjeta[k] = { ...(config.resumenesTarjeta[k] || {}), ...cambios };
  await dbPut('config', config);
  return config.resumenesTarjeta[k];
}

/** Guarda el total que dice el resumen del banco (para cotejar). */
export async function guardarTotalesBanco(medio, mesId, { bancoPesos, bancoUSD }) {
  return guardarRegistro(medio, mesId, {
    bancoPesos: bancoPesos === '' || bancoPesos == null ? null : Number(bancoPesos),
    bancoUSD: bancoUSD === '' || bancoUSD == null ? null : Number(bancoUSD),
  });
}

/**
 * Marca un resumen como pagado y fija el valor en pesos de sus consumos en
 * dólares según cómo se pagaron:
 *  - 'usd': con dólares propios → al dólar del mes; sin percepción.
 *  - 'pesos': en pesos → al dólar oficial; la percepción del 30% va aparte
 *    (registro.percepcion), no como gasto.
 * @param {string} medio
 * @param {string} mesId
 * @param {{forma:'pesos'|'usd', dolarOficial?:number}} pago
 */
export async function pagarResumen(medio, mesId, { forma, dolarOficial }) {
  const txs = await dbGetAll('transactions');
  const res = calcResumenesDelMes(txs, mesId)[medio];
  const usdTxs = (res?.items || []).filter(t => t.tarjeta.moneda === 'USD');
  let percepcion = 0;
  const dolarMes = await getDolarCCL(mesId);
  for (const t of usdTxs) {
    const usd = Number(t.tarjeta.montoUSD) || 0;
    let amount;
    let dolar;
    if (forma === 'pesos') {
      const v = pagoUSDenPesos(usd, dolarOficial);
      amount = v.gasto;
      percepcion += v.percepcion;
      dolar = Number(dolarOficial) || 0;
    } else {
      amount = Math.round(usd * dolarMes * 100) / 100;
      dolar = dolarMes;
    }
    await saveTransaction({ ...t, amount, tarjeta: { ...t.tarjeta, dolarUsado: dolar } });
  }
  return guardarRegistro(medio, mesId, {
    pagado: true,
    forma,
    dolarOficial: forma === 'pesos' ? Number(dolarOficial) || null : null,
    percepcion: Math.round(percepcion * 100) / 100,
    fechaPago: new Date().toISOString(),
  });
}

/** Vuelve un resumen a "sin pagar" (no toca los montos ya fijados). */
export async function deshacerPagoResumen(medio, mesId) {
  return guardarRegistro(medio, mesId, { pagado: false, percepcion: 0, forma: null, dolarOficial: null, fechaPago: null });
}

// ─── Débitos automáticos (suscripciones) ────────────────

export async function getSuscripciones() {
  return (await getConfig()).suscripcionesTarjeta || [];
}

export async function guardarSuscripciones(lista) {
  const config = await getConfig();
  config.suscripcionesTarjeta = lista;
  await dbPut('config', config);
}

/**
 * Carga en el resumen de `mesId` los débitos automáticos indicados. La fecha
 * de cada uno es la del cierre de ese resumen (cae seguro dentro del ciclo).
 */
export async function cargarSuscripcionesEnResumen(subs, mesId) {
  const guardadas = [];
  for (const s of subs) {
    const fecha = fechaCierreDeResumen(mesId, diaCierreDe(s.medio));
    const fechaISO = new Date(`${fecha}T12:00:00`).toISOString();
    const [tx] = await guardarCompraTarjeta({
      fechaISO,
      categoryId: Number(s.categoryId),
      itemDesc: s.descripcion,
      total: Number(s.monto) || 0,
      moneda: s.moneda,
      cuotas: 1,
      medioPago: s.medio,
      note: 'débito automático',
      suscripcionId: s.id,
    });
    guardadas.push(tx);
  }
  return guardadas;
}
