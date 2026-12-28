/**
 * MIS CUENTAS — Proyectos y viajes
 *
 * Un proyecto (un viaje, la mudanza, armar el consultorio) es una ETIQUETA que
 * cruza categorías: el pasaje sigue contando en Transporte y la cena en
 * Bienestar, pero además los ves juntos con su presupuesto. Es el modelo de
 * "tags" de Monarch o YNAB y de los presupuestos por viaje de TravelSpend, en
 * vez de una categoría aparte que sacaría esos gastos de su rubro.
 *
 * Si un proyecto tiene fechas, los movimientos que cargás dentro de esas
 * fechas se proponen etiquetados solos (modo viaje).
 *
 * Se guardan en config.proyectos (se sincroniza con el resto de la config).
 */

import { dbGet, dbPut } from '../db/database.js';
import { generateId } from '../utils/helpers.js';
import { toDateInputValue, toLocalDate } from '../utils/dates.js';

/** @returns {Promise<Array>} */
export async function getProyectos() {
  const config = await dbGet('config', 'global');
  return Array.isArray(config?.proyectos) ? config.proyectos : [];
}

/** Guarda (crea o actualiza) un proyecto. */
export async function saveProyecto(p) {
  const config = await dbGet('config', 'global');
  if (!config) return null;
  const lista = Array.isArray(config.proyectos) ? config.proyectos : [];
  const proyecto = {
    id: p.id || generateId(),
    nombre: String(p.nombre || '').trim() || 'Proyecto',
    icon: p.icon || '🧳',
    presupuesto: Number(p.presupuesto) || 0,
    desde: p.desde || null,
    hasta: p.hasta || null,
    activo: p.activo !== false,
  };
  const i = lista.findIndex(x => x.id === proyecto.id);
  if (i >= 0) lista[i] = proyecto; else lista.push(proyecto);
  config.proyectos = lista;
  await dbPut('config', config);
  return proyecto;
}

/**
 * Proyecto activo cuyas fechas incluyen el día dado (para etiquetar solo).
 * @param {Array} proyectos
 * @param {Date|string} fecha
 * @returns {Object|null}
 */
export function proyectoParaFecha(proyectos, fecha) {
  const d = toDateInputValue(fecha);
  return (proyectos || []).find(p =>
    p && p.activo !== false && p.desde && p.hasta && d >= p.desde && d <= p.hasta) || null;
}

/**
 * Resumen de un proyecto a partir de sus transacciones.
 * @param {Object} proyecto
 * @param {Array} txs - todas las transacciones
 * @param {Map} itemInfo - itemId → { descripcion, categoryId }
 * @param {(mesId:string)=>number} dolarDeMes - CCL de cada mes (para USD)
 * @param {Array} categorias - [{id, nombre, icon}]
 */
export function calcResumenProyecto(proyecto, txs, itemInfo, dolarDeMes, categorias = []) {
  const propias = (txs || []).filter(t => t?.proyectoId === proyecto.id && t.type === 'egreso');
  let totalARS = 0;
  let totalUSD = 0;
  const porCategoria = new Map();
  const porItem = new Map();
  for (const t of propias) {
    const monto = Number(t.amount) || 0;
    const dolar = dolarDeMes(t.mesId) || 0;
    totalARS += monto;
    totalUSD += dolar > 0 ? monto / dolar : 0;
    const info = itemInfo.get(t.itemId) || { descripcion: '—', categoryId: t.categoryId };
    const cat = categorias.find(c => c.id === Number(info.categoryId ?? t.categoryId));
    const ck = cat ? cat.id : 'otros';
    const prevC = porCategoria.get(ck) || { nombre: cat?.nombre || 'Otros', icon: cat?.icon || '📦', total: 0 };
    prevC.total += monto;
    porCategoria.set(ck, prevC);
    const ik = info.descripcion;
    porItem.set(ik, (porItem.get(ik) || 0) + monto);
  }
  const presupuesto = Number(proyecto.presupuesto) || 0;
  return {
    totalARS,
    totalUSD,
    cantidad: propias.length,
    presupuesto,
    pctUsado: presupuesto > 0 ? (totalARS / presupuesto) * 100 : 0,
    restante: presupuesto > 0 ? presupuesto - totalARS : 0,
    porCategoria: [...porCategoria.values()].sort((a, b) => b.total - a.total),
    porItem: [...porItem.entries()].map(([descripcion, total]) => ({ descripcion, total })).sort((a, b) => b.total - a.total),
    movimientos: propias
      .map(t => ({ ...t, descripcion: itemInfo.get(t.itemId)?.descripcion || '—' }))
      .sort((a, b) => toLocalDate(b.date) - toLocalDate(a.date)),
  };
}
