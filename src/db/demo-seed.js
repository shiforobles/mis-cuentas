/**
 * MIS CUENTAS — Datos ficticios para la demo (npm run build:demo)
 *
 * Solo corre en el build de demostración, sobre su propia base
 * ('mis-cuentas-demo'), y solo si está vacía. Arma 2026 completo con montos
 * inventados para poder probar todas las pantallas sin datos reales.
 */

import { dbGet, dbPut } from './database.js';
import { MESES, CATEGORIAS_EGRESO, DISTRIBUCION_IDEAL, CARTERA_DEFAULT, mesKey, aplicarMediosPago } from '../utils/constants.js';
// Importados de forma estática a propósito: con un import() dinámico de un
// módulo que ya está en el paquete principal, el build (Vite 8) pedía los
// nombres originales en vez de los abreviados y llegaban como undefined
// ("c is not a function" al abrir la demo por primera vez).
import { guardarCompraTarjeta, guardarSuscripciones, cargarSuscripcionesEnResumen, guardarTotalesBanco } from '../services/tarjeta-store.js';
import { deepClone } from '../utils/helpers.js';

const AÑO = 2026;

// Generador pseudoaleatorio con semilla: la demo sale igual cada vez.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const INGRESOS = [
  { descripcion: 'Guardias (ficticio)', base: 1200000, lag: 0, horas: '96hs' },
  { descripcion: 'Consultorio (ficticio)', base: 450000, lag: 0, horas: '16hs' },
  { descripcion: 'Ecocardiogramas clínica A (ficticio)', base: 900000, lag: 1, horas: '40hs' },
  { descripcion: 'Ecos clínica B (ficticio)', base: 1600000, lag: 1, horas: '38hs' },
  { descripcion: 'Dividendos (ficticio)', base: 60000, lag: 0, horas: '' },
];

// [categoría, ítem, proyectado base, notas típicas, veces por mes, medio]
const GASTOS = [
  [1, 'Alquiler', 520000, ['alquiler'], 1, 'debito'],
  [1, 'Expensas', 260000, ['expensas'], 1, 'debito'],
  [1, 'Luz', 22000, ['luz'], 1, 'debito'],
  [1, 'Internet y celular', 60000, ['internet'], 1, 'visa'],
  [1, 'Alimentación Hogar', 320000, ['super coto', 'verdulería', 'carnicería', 'super día'], 6, 'mercadopago'],
  [2, 'Uber + Taxis', 150000, ['uber al hospital', 'uber', 'taxi'], 7, 'visa'],
  [2, 'SUBE', 12000, ['sube'], 1, 'mercadopago'],
  [4, 'Cursos', 90000, ['curso eco'], 1, 'visa'],
  [5, 'Gimnasio', 45000, ['gimnasio'], 1, 'debito'],
  [5, 'Farmacia', 40000, ['farmacia'], 2, 'mercadopago'],
  [6, 'Almuerzo/salidas', 140000, ['cena con amigos', 'café', 'almuerzo'], 4, 'visa'],
  [6, 'Ropa', 60000, ['ropa'], 1, 'mastercard'],
  [8, 'CEDEARS/Bonos', 400000, ['compra cedears'], 1, null],
  [9, 'Regalos', 30000, ['regalo'], 1, 'mercadopago'],
];

export async function seedDemoIfEmpty() {
  const existente = await dbGet('config', 'global');
  if (existente) {
    // Demo ya abierta antes en este navegador: suma solo las compras con
    // tarjeta si todavía no estaban (una vez).
    if (!existente.demoTarjetas) await seedDemoTarjetas();
    if (!existente.demoPasarReal) await seedDemoPasarReal();
    return false;
  }
  const rand = rng(20261228);
  const hoy = new Date();
  const mesesHasta = hoy.getFullYear() > AÑO ? 12 : (hoy.getFullYear() === AÑO ? hoy.getMonth() + 1 : 0);

  await dbPut('config', {
    id: 'global', año: AÑO, dolarCCL: 1650, dolarCCLManual: null, dolarCCLFechaUpdate: null, dolarTodas: null,
    distribucionIdeal: deepClone(DISTRIBUCION_IDEAL),
    categorias: CATEGORIAS_EGRESO.map(c => ({ id: c.id, nombre: c.nombre, icon: c.icon })),
    mapeoIdealInversion: 'ahorro', dolarHistorico: {}, dolarCapturas: {}, dolarManualPorMes: {},
    theme: 'dark', dbMigrated: 3, ultimoAñoAutoAvance: AÑO,
    proyectos: [
      { id: 'demo-viaje', nombre: 'Viaje a Iquique', icon: '✈️', presupuesto: 1800000, desde: `${AÑO}-10-10`, hasta: `${AÑO}-10-20`, activo: true },
      { id: 'demo-consultorio', nombre: 'Equipar el consultorio', icon: '🩺', presupuesto: 2500000, desde: null, hasta: null, activo: true },
    ],
  });

  let n = 0;
  const id = () => `demo${(++n).toString(36)}`;
  const txs = [];

  for (let mi = 0; mi < 12; mi++) {
    const key = mesKey(MESES[mi], AÑO);
    const inflacion = Math.pow(1.025, mi); // precios que suben 2,5% por mes
    const dolar = Math.round(1200 * Math.pow(1.028, mi));
    const conDatos = mi < mesesHasta;
    const diasMes = new Date(AÑO, mi + 1, 0).getDate();
    const ultimoDia = conDatos && mi === hoy.getMonth() && hoy.getFullYear() === AÑO ? hoy.getDate() : diasMes;
    const fecha = (d) => new Date(AÑO, mi, Math.min(d, ultimoDia), 12).toISOString();

    const ingresos = INGRESOS.map(i => ({
      id: id(), descripcion: i.descripcion, proyectado: Math.round(i.base * inflacion / 1000) * 1000, real: 0,
      horasSemanales: '', horasMensuales: i.horas, horasTotal: '',
    }));
    const egresos = {};
    for (const c of CATEGORIAS_EGRESO) egresos[c.id] = { items: [] };
    const itemsGasto = GASTOS.map(([cat, desc, base]) => {
      const it = { id: id(), descripcion: desc, proyectado: Math.round(base * Math.pow(1.02, mi) / 1000) * 1000, real: 0 };
      egresos[cat].items.push(it);
      return it;
    });

    if (conDatos) {
      ingresos.forEach((it, k) => {
        const def = INGRESOS[k];
        if (def.lag && mi === 0) return; // el de diciembre del año anterior no está
        const monto = Math.round(def.base * inflacion * (0.85 + rand() * 0.3) / 1000) * 1000;
        const periodo = def.lag ? mesKey(MESES[(mi - def.lag + 12) % 12], mi - def.lag < 0 ? AÑO - 1 : AÑO) : null;
        txs.push({ id: id(), mesId: key, type: 'ingreso', categoryId: null, itemId: it.id, amount: monto, date: fecha(5 + k * 3), createdAt: fecha(5 + k * 3), note: def.lag ? 'liquidación' : '', medioPago: null, periodo, proyectoId: null, carteraLink: null });
        it.real += monto;
      });
      GASTOS.forEach(([cat, , base, notas, veces, medio], k) => {
        const it = itemsGasto[k];
        // Delivery/salidas que crecen más que la inflación en la 2da mitad
        const extra = cat === 6 && mi >= 6 ? 1.35 : 1;
        for (let v = 0; v < veces; v++) {
          const monto = Math.round(base * inflacion * extra / veces * (0.7 + rand() * 0.6) / 100) * 100;
          const dia = 1 + Math.floor(rand() * 27);
          txs.push({ id: id(), mesId: key, type: 'egreso', categoryId: cat, itemId: it.id, amount: monto, date: fecha(dia), createdAt: fecha(dia), note: notas[v % notas.length], medioPago: medio, periodo: null, proyectoId: null, carteraLink: null });
          it.real += monto;
        }
      });
      // Viaje en octubre
      if (mi === 9) {
        const viaje = [[2, 'Pasajes', 650000, 'vuelo a Iquique'], [6, 'Hotel', 480000, 'hotel'], [6, 'Almuerzo/salidas', 210000, 'cenas del viaje']];
        for (const [cat, desc, monto, nota] of viaje) {
          let it = egresos[cat].items.find(x => x.descripcion === desc);
          if (!it) { it = { id: id(), descripcion: desc, proyectado: 0, real: 0 }; egresos[cat].items.push(it); }
          txs.push({ id: id(), mesId: key, type: 'egreso', categoryId: cat, itemId: it.id, amount: monto, date: fecha(12), createdAt: fecha(12), note: nota, medioPago: 'visa', periodo: null, proyectoId: 'demo-viaje', carteraLink: null });
          it.real += monto;
        }
      }
      // Consultorio en noviembre
      if (mi === 10) {
        let it = { id: id(), descripcion: 'Equipamiento consultorio', proyectado: 0, real: 0 };
        egresos[3].items.push(it);
        for (const [monto, nota] of [[780000, 'camilla'], [350000, 'escritorio'], [120000, 'tensiómetro']]) {
          txs.push({ id: id(), mesId: key, type: 'egreso', categoryId: 3, itemId: it.id, amount: monto, date: fecha(15), createdAt: fecha(15), note: nota, medioPago: 'mastercard', periodo: null, proyectoId: 'demo-consultorio', carteraLink: null });
          it.real += monto;
        }
      }
    }

    await dbPut('months', { id: key, año: AÑO, dolarCCL: conDatos ? dolar : null, ingresos, egresos });
  }

  for (const t of txs) await dbPut('transactions', t);

  const cartera = deepClone(CARTERA_DEFAULT);
  if (cartera.liquidez?.fondoEmergencia) cartera.liquidez.fondoEmergencia.monto = 3500000;
  await dbPut('portfolio', cartera);

  await seedDemoTarjetas();
  await seedDemoPasarReal();
  return true;
}

/**
 * Suscripciones del mes con lo proyectado y todavía nada real, para probar la
 * flecha → que pasa lo proyectado a real (y el "→ todo" de la categoría).
 */
async function seedDemoPasarReal() {
  const hoy = new Date();
  const key = hoy.getFullYear() === AÑO ? mesKey(MESES[hoy.getMonth()], AÑO) : mesKey('diciembre', AÑO);
  const mes = await dbGet('months', key);
  if (mes) {
    if (!mes.egresos[3]) mes.egresos[3] = { items: [] };
    let n = 0;
    for (const [descripcion, proyectado] of [['Streaming (ficticio)', 12000], ['Música (ficticio)', 6000], ['Nube para fotos (ficticio)', 4000]]) {
      if (mes.egresos[3].items.some(i => i.descripcion === descripcion)) continue;
      mes.egresos[3].items.push({ id: `demo-pr-${++n}-${key}`, descripcion, proyectado, real: 0 });
    }
    await dbPut('months', mes);
  }
  const config = await dbGet('config', 'global');
  config.demoPasarReal = true;
  await dbPut('config', config);
}

/**
 * Compras con tarjeta con el modelo por resumen (cierre el 26): cuotas que
 * siguen en 2027, débitos automáticos en dólares y un resumen con el total
 * del banco cargado, para probar la pantalla de resúmenes del mes.
 */
async function seedDemoTarjetas() {
  const config = await dbGet('config', 'global');
  config.mediosPago = [
    { id: 'mercadopago', label: 'Mercado Pago', icon: '💙', esTarjeta: false, esCuenta: true },
    { id: 'visa', label: 'Tarjeta VISA', icon: '💳', esTarjeta: true, esCuenta: false, diaCierre: 26, diaVencimiento: 8 },
    { id: 'mastercard', label: 'Tarjeta Mastercard', icon: '💳', esTarjeta: true, esCuenta: false, diaCierre: 26, diaVencimiento: 8 },
    { id: 'debito', label: 'Transferencia / Débito', icon: '🏦', esTarjeta: false, esCuenta: true },
    { id: 'efectivo', label: 'Efectivo', icon: '💵', esTarjeta: false, esCuenta: false },
  ];
  await dbPut('config', config);
  aplicarMediosPago(config.mediosPago);

  const iso = (f) => new Date(`${f}T12:00:00`).toISOString();
  const compras = [
    { fecha: '2026-11-10', categoryId: 5, itemDesc: 'Gimnasio', total: 360000, cuotas: 6, medioPago: 'visa', note: 'pase anual (ficticio)' },
    { fecha: '2026-12-05', categoryId: 2, itemDesc: 'Pasajes', total: 900000, cuotas: 3, medioPago: 'visa', note: 'vuelo de vacaciones (ficticio)' },
    { fecha: '2026-11-20', categoryId: 1, itemDesc: 'Alimentación Hogar', total: 80000, cuotas: 1, medioPago: 'mastercard', note: 'super mayorista' },
    { fecha: '2026-12-27', categoryId: 4, itemDesc: 'Cursos', total: 35, moneda: 'USD', cuotas: 1, medioPago: 'mastercard', note: 'libro digital' },
  ];
  for (const c of compras) await guardarCompraTarjeta({ ...c, fechaISO: iso(c.fecha) });

  const subs = [
    { id: 'demo-claude', descripcion: 'Claude', categoryId: 3, medio: 'visa', moneda: 'USD', monto: 20, activo: true },
    { id: 'demo-chatgpt', descripcion: 'ChatGPT', categoryId: 3, medio: 'visa', moneda: 'USD', monto: 20, activo: true },
  ];
  await guardarSuscripciones(subs);
  await cargarSuscripcionesEnResumen(subs, 'diciembre-2026');
  await guardarTotalesBanco('mastercard', 'diciembre-2026', { bancoPesos: 83500, bancoUSD: null });
  // Marca al final: si algo falla a mitad de camino, se reintenta al reabrir.
  const cfg = await dbGet('config', 'global');
  cfg.demoTarjetas = true;
  await dbPut('config', cfg);
}

/** Franja fija "MODO DEMO" arriba de todo. */
export function mostrarBannerDemo() {
  if (document.getElementById('demo-banner')) return;
  const b = document.createElement('div');
  b.id = 'demo-banner';
  b.className = 'demo-banner';
  b.textContent = 'MODO DEMO · DATOS FICTICIOS · NO SE SINCRONIZA';
  document.body.prepend(b);
}
