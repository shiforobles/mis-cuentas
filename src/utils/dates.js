/**
 * MIS CUENTAS — Fechas y claves de mes
 *
 * Todo lo que convierte una fecha en el mes donde se guarda (y al revés) vive
 * acá, sin tocar la base, para poder testearlo. La regla central: el mes de un
 * movimiento sale de SU fecha (día, mes y año), nunca del "año que estás
 * mirando" en la app. Así, el 1/1 un gasto cae en enero del año nuevo aunque la
 * app todavía esté mostrando el año anterior.
 */

import { MESES, mesKey, parseMesKey } from './constants.js';

const pad = (n) => String(n).padStart(2, '0');

/**
 * Clave de mes ("enero-2027") de una fecha.
 * @param {Date|string} date - Date o 'YYYY-MM-DD' / ISO
 * @returns {string}
 */
export function mesKeyFromDate(date) {
  const d = toLocalDate(date);
  return mesKey(MESES[d.getMonth()], d.getFullYear());
}

/**
 * Convierte un Date, un ISO o un 'YYYY-MM-DD' en un Date local. Los
 * 'YYYY-MM-DD' se interpretan en hora local (no UTC), para que el 1/1 no se
 * convierta en el 31/12 por la zona horaria.
 * @param {Date|string} date
 * @returns {Date}
 */
export function toLocalDate(date) {
  if (date instanceof Date) return date;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const parsed = new Date(date);
  return isNaN(parsed) ? new Date() : parsed;
}

/**
 * Valor para un <input type="date"> ('YYYY-MM-DD'), en hora local.
 * @param {Date|string} date
 * @returns {string}
 */
export function toDateInputValue(date) {
  const d = toLocalDate(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Fecha a guardar en la transacción a partir del valor de un <input type="date">.
 * Se guarda al mediodía local para que ningún huso horario la corra de día.
 * @param {string} value - 'YYYY-MM-DD'
 * @returns {string} ISO
 */
export function dateInputToISO(value) {
  return toLocalDate(value).toISOString();
}

/**
 * Primer y último día de un mes, como valores de <input type="date">.
 * @param {string} key - "marzo-2026"
 * @returns {{min: string, max: string}}
 */
export function monthRange(key) {
  const { mesId, año } = parseMesKey(key);
  const m = MESES.indexOf(mesId);
  const last = new Date(año, m + 1, 0).getDate();
  return { min: `${año}-${pad(m + 1)}-01`, max: `${año}-${pad(m + 1)}-${pad(last)}` };
}

/**
 * Fecha por defecto para cargar algo en un mes: hoy si cae en ese mes; si no,
 * el último día de ese mes (pasado) o el primero (futuro).
 * @param {string} key
 * @param {Date} [hoy]
 * @returns {string} 'YYYY-MM-DD'
 */
export function defaultDateForMonth(key, hoy = new Date()) {
  const { min, max } = monthRange(key);
  const h = toDateInputValue(hoy);
  if (h >= min && h <= max) return h;
  return h > max ? max : min;
}

/**
 * Corre una clave de mes n meses (n puede ser negativo).
 * @param {string} key - "enero-2027"
 * @param {number} n
 * @returns {string}
 */
export function shiftMesKey(key, n) {
  const { mesId, año } = parseMesKey(key);
  const idx = año * 12 + MESES.indexOf(mesId) + n;
  return mesKey(MESES[((idx % 12) + 12) % 12], Math.floor(idx / 12));
}

/**
 * Cantidad de meses de a hasta b (b − a). "enero-2027" − "diciembre-2026" = 1.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function mesesEntre(a, b) {
  const pa = parseMesKey(a);
  const pb = parseMesKey(b);
  return (pb.año * 12 + MESES.indexOf(pb.mesId)) - (pa.año * 12 + MESES.indexOf(pa.mesId));
}

/** Etiqueta corta de un mes: "mar 2026". */
export function labelMesKey(key) {
  const { mesId, año } = parseMesKey(key);
  return `${mesId.slice(0, 3)} ${año}`;
}
