/**
 * MIS CUENTAS — Ayudas para cargar movimientos (funciones puras, testeadas)
 *
 *  - Aviso de posibles duplicados.
 *  - Sugerencia de ítem a partir de la nota ("coto" → Alimentación Hogar),
 *    aprendida de lo que ya cargaste.
 *  - Período trabajado por defecto para un cobro, según cómo cobraste antes
 *    ese mismo trabajo (ej: OSECAC paga en marzo lo de febrero).
 *  - Lo pendiente de cobrar o pagar de un ítem (proyectado − real).
 */

import { shiftMesKey, mesesEntre, toLocalDate } from '../utils/dates.js';

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Busca transacciones que parezcan la misma carga repetida: mismo ítem, mismo
 * monto y fechas a pocos días. Excluye la propia transacción (al editar).
 *
 * @param {Array} txs - transacciones candidatas (p. ej. las del ítem)
 * @param {{id?:string, itemId:string, amount:number, date:string}} nueva
 * @param {number} [dias=3]
 * @returns {Array} transacciones parecidas, la más cercana primero
 */
export function findPossibleDuplicates(txs, nueva, dias = 3) {
  if (!Array.isArray(txs) || !nueva) return [];
  const monto = Number(nueva.amount) || 0;
  if (monto <= 0) return [];
  const t0 = toLocalDate(nueva.date || new Date()).getTime();
  return txs
    .filter(t => t && t.id !== nueva.id && t.itemId === nueva.itemId)
    .filter(t => Math.abs((Number(t.amount) || 0) - monto) < 0.5)
    .map(t => ({ t, dist: Math.abs(toLocalDate(t.date).getTime() - t0) }))
    .filter(x => x.dist <= dias * DIA_MS)
    .sort((a, b) => a.dist - b.dist)
    .map(x => x.t);
}

/** Normaliza un texto para comparar notas: minúsculas, sin tildes ni signos. */
export function normalizarTexto(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sugiere en qué ítem va un movimiento a partir de su nota, mirando las notas
 * de lo que ya cargaste. Una nota anterior coincide si comparte alguna palabra
 * de 3 letras o más con la nueva. Devuelve los ítems (por descripción y
 * categoría, porque los ids cambian de mes a mes) ordenados por cuántas veces
 * los usaste con esas palabras.
 *
 * @param {Array} txs - todas las transacciones
 * @param {Map<string,{descripcion:string, categoryId:number|null}>} itemInfo -
 *   itemId → descripción y categoría (de los meses)
 * @param {string} nota
 * @param {'egreso'|'ingreso'} [tipo]
 * @returns {Array<{descripcion:string, categoryId:number|null, veces:number, ultimoMedioPago:string|null}>}
 */
export function suggestItemsFromNote(txs, itemInfo, nota, tipo) {
  const palabras = normalizarTexto(nota).split(' ').filter(p => p.length >= 3);
  if (!palabras.length || !Array.isArray(txs)) return [];
  const acc = new Map();
  const ordenadas = [...txs].sort((a, b) => toLocalDate(a.date) - toLocalDate(b.date));
  for (const t of ordenadas) {
    if (tipo && t.type !== tipo) continue;
    const n = normalizarTexto(t.note);
    if (!n) continue;
    const pal = n.split(' ');
    if (!palabras.some(p => pal.includes(p))) continue;
    const info = itemInfo.get(t.itemId);
    if (!info) continue;
    const key = `${info.categoryId ?? ''}|${normalizarTexto(info.descripcion)}`;
    const prev = acc.get(key) || { descripcion: info.descripcion, categoryId: info.categoryId ?? null, veces: 0, ultimoMedioPago: null };
    prev.veces++;
    if (t.medioPago) prev.ultimoMedioPago = t.medioPago;
    acc.set(key, prev);
  }
  return [...acc.values()].sort((a, b) => b.veces - a.veces);
}

/**
 * Período trabajado que conviene proponer para un cobro: si la última vez que
 * cobraste ese mismo trabajo (misma descripción) lo cobraste N meses después,
 * propone el mismo desfasaje. Sin historia, propone el mismo mes del cobro.
 *
 * @param {Array} txs - todas las transacciones
 * @param {Map<string,{descripcion:string}>} itemInfo
 * @param {string} descripcion - del ítem de ingreso
 * @param {string} mesCobro - clave del mes en que se cobra
 * @returns {string} clave del mes trabajado
 */
export function defaultPeriodo(txs, itemInfo, descripcion, mesCobro) {
  const d = normalizarTexto(descripcion);
  let ultima = null;
  for (const t of txs || []) {
    if (t.type !== 'ingreso' || !t.periodo) continue;
    const info = itemInfo.get(t.itemId);
    if (!info || normalizarTexto(info.descripcion) !== d) continue;
    if (!ultima || toLocalDate(t.date) > toLocalDate(ultima.date)) ultima = t;
  }
  if (!ultima) return mesCobro;
  const lag = mesesEntre(ultima.periodo, ultima.mesId);
  return shiftMesKey(mesCobro, -Math.max(0, Math.min(lag, 12)));
}

/**
 * Lo que falta cobrar (ingreso) o pagar (gasto) de un ítem: proyectado − real,
 * nunca negativo.
 * @param {{proyectado?:number, real?:number}} item
 * @returns {number}
 */
export function pendienteDeItem(item) {
  const p = Number(item?.proyectado) || 0;
  const r = Number(item?.real) || 0;
  return Math.max(0, p - r);
}

/**
 * Mapa itemId → { descripcion, categoryId, mesId } a partir de los meses.
 * @param {Array} months
 * @returns {Map}
 */
export function buildItemInfo(months) {
  const map = new Map();
  for (const m of months || []) {
    if (!m) continue;
    for (const it of m.ingresos || []) map.set(it.id, { descripcion: it.descripcion, categoryId: null, mesId: m.id });
    for (const [catId, cat] of Object.entries(m.egresos || {})) {
      for (const it of cat?.items || []) map.set(it.id, { descripcion: it.descripcion, categoryId: Number(catId), mesId: m.id });
    }
  }
  return map;
}

// ─── Pasar lo proyectado a real con un toque ────────────

/**
 * ¿El ítem es un débito automático cargado en Config? (mismo rubro y misma
 * descripción, sin importar mayúsculas ni tildes). Esos entran solos con el
 * resumen de la tarjeta, así que no se pasan a mano.
 * @param {{descripcion?:string}} item
 * @param {number|string|null} categoryId
 * @param {Array} suscripciones - config.suscripcionesTarjeta
 * @returns {boolean}
 */
export function esDebitoAutomatico(item, categoryId, suscripciones) {
  if (categoryId == null) return false;
  const desc = normalizarTexto(item?.descripcion);
  if (!desc) return false;
  return (suscripciones || []).some(s => s && s.activo !== false
    && Number(s.categoryId) === Number(categoryId)
    && normalizarTexto(s.descripcion) === desc);
}

/**
 * ¿Se muestra la flecha para pasar el proyectado a real?
 * Solo si hay proyectado, todavía no se cargó nada real, el mes no es futuro
 * y no es un débito automático (que entra solo con el resumen de la tarjeta).
 * @param {{proyectado?:number, real?:number, descripcion?:string}} item
 * @param {{categoryId?:number|string|null, suscripciones?:Array, mesFuturo?:boolean}} [ctx]
 * @returns {boolean}
 */
export function puedePasarAReal(item, ctx = {}) {
  if (!item) return false;
  if (ctx.mesFuturo) return false;
  if ((Number(item.proyectado) || 0) <= 0) return false;
  if ((Number(item.real) || 0) !== 0) return false;
  return !esDebitoAutomatico(item, ctx.categoryId ?? null, ctx.suscripciones);
}

/**
 * Los ítems de una categoría que el "→ todo" pasaría a real, y cuánto suman.
 * @param {Array} items
 * @param {Object} ctx - igual que puedePasarAReal
 * @returns {{items:Array, total:number}}
 */
export function itemsParaPasarAReal(items, ctx = {}) {
  const lista = (items || []).filter(i => puedePasarAReal(i, ctx));
  return { items: lista, total: lista.reduce((s, i) => s + (Number(i.proyectado) || 0), 0) };
}
