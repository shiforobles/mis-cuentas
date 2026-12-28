/**
 * MIS CUENTAS — Seed (datos iniciales)
 * Carga datos por defecto la primera vez que se abre la app.
 */

import { dbGet, dbPut } from './database.js';
import {
  MESES,
  CATEGORIAS_EGRESO,
  DISTRIBUCION_IDEAL,
  INGRESOS_PLANTILLA,
  CARTERA_DEFAULT,
  AÑO_DEFAULT,
  mesKey,
  parseMesKey,
} from '../utils/constants.js';
import { shiftMesKey } from '../utils/dates.js';
import { buildMonthItems } from './month-template.js';
import { generateId, deepClone } from '../utils/helpers.js';

/**
 * Inicializa la base de datos con datos por defecto si está vacía.
 * @returns {Promise<void>}
 */
export async function seedDatabase() {
  // 1. Configuración global
  const existingConfig = await dbGet('config', 'global');
  let año = AÑO_DEFAULT;

  if (!existingConfig) {
    const config = {
      id: 'global',
      año: AÑO_DEFAULT,
      dolarCCL: 1488.8,
      dolarCCLManual: null,
      dolarCCLFechaUpdate: null,
      dolarTodas: null,
      distribucionIdeal: deepClone(DISTRIBUCION_IDEAL),
      categorias: CATEGORIAS_EGRESO.map(c => ({
        id: c.id,
        nombre: c.nombre,
        icon: c.icon,
      })),
      mapeoIdealInversion: 'ahorro',
      dolarHistorico: {},
      dolarCapturas: {},
      dolarManualPorMes: {},
      theme: 'dark',
      dbMigrated: 3, // New installs start at v3
    };
    await dbPut('config', config);
    console.log('✓ Config global inicializada');
  } else {
    año = existingConfig.año || AÑO_DEFAULT;
  }

  // 2. Meses (12 registros con ingresos y egresos plantilla)
  let mesesCreados = 0;
  for (const mes of MESES) {
    const key = mesKey(mes, año);
    const existingMonth = await dbGet('months', key);
    if (!existingMonth) {
      const monthData = await createMonthData(mes, año);
      await dbPut('months', monthData);
      mesesCreados++;
    }
  }
  if (mesesCreados > 0) {
    console.log(`✓ ${mesesCreados} meses inicializados para ${año}`);
  }

  // 3. Cartera
  const existingPortfolio = await dbGet('portfolio', 'current');
  if (!existingPortfolio) {
    await dbPut('portfolio', deepClone(CARTERA_DEFAULT));
    console.log('✓ Cartera inicializada');
  }
}

/**
 * Seed solo los meses de un año nuevo (al cambiar de año).
 * @param {number} nuevoAño
 */
export async function seedYear(nuevoAño) {
  let mesesCreados = 0;
  for (const mes of MESES) {
    const key = mesKey(mes, nuevoAño);
    const existing = await dbGet('months', key);
    if (!existing) {
      const monthData = await createMonthData(mes, nuevoAño);
      await dbPut('months', monthData);
      mesesCreados++;
    }
  }
  console.log(`✓ ${mesesCreados} meses inicializados para ${nuevoAño}`);
}

/**
 * Crea los datos de un mes nuevo. Arranca como el mes anterior (mismos ítems y
 * proyectados, real en cero); si no hay mes anterior, usa la plantilla fija.
 * @param {string} mesId - ID del mes (ej: 'enero')
 * @param {number} año
 * @returns {Promise<Object>}
 */
export async function createMonthData(mesId, año = AÑO_DEFAULT) {
  // Los "gastos recurrentes" de Config ya no se usan: el mes nuevo arranca
  // como el anterior (y se puede pasar lo real del mes pasado a proyectado),
  // que ya trae esos ítems. Los guardados quedan en la base, sin usarse.
  const recurringItems = [];

  const key = mesKey(mesId, año);
  let prevMonth = null;
  try {
    prevMonth = await dbGet('months', shiftMesKey(key, -1));
  } catch { /* sin mes anterior */ }

  const { ingresos, egresos } = buildMonthItems(
    prevMonth,
    { ingresos: INGRESOS_PLANTILLA, categorias: CATEGORIAS_EGRESO },
    recurringItems,
    generateId,
  );

  return {
    id: key,
    año,
    dolarCCL: null,
    ingresos,
    egresos,
  };
}

/**
 * Se asegura de que exista el mes de una clave (y, si es de un año nuevo, el
 * año completo). Devuelve el registro del mes.
 * @param {string} key - "enero-2027"
 * @returns {Promise<Object>}
 */
export async function ensureMonth(key) {
  let month = await dbGet('months', key);
  if (month) return month;
  const { año } = parseMesKey(key);
  await seedYear(año);
  month = await dbGet('months', key);
  return month;
}
