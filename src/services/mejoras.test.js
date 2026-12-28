/**
 * Tests de las mejoras de fin de 2026: fechas y año nuevo, duplicados,
 * sugerencias por nota, período trabajado, meses que arrancan como el
 * anterior, proyectos y resumen anual. Todo con datos ficticios.
 */

import { describe, it, expect } from 'vitest';
import {
  mesKeyFromDate, toDateInputValue, monthRange, defaultDateForMonth,
  shiftMesKey, mesesEntre, dateInputToISO,
} from '../utils/dates.js';
import {
  findPossibleDuplicates, suggestItemsFromNote, defaultPeriodo,
  pendienteDeItem, buildItemInfo, normalizarTexto,
} from './tx-helpers.js';
import { buildMonthItems, copiarDesdeMes } from '../db/month-template.js';
import {
  calcResumenAnual, calcCategoriasAnual, calcItemsQueMasCambiaron,
  calcPrecisionPresupuesto, calcIngresosPorFuente, calcIngresosPorPeriodo,
  calcPropuestaPresupuesto, aplicarPropuesta,
} from './annual.js';

let seq = 0;
const newId = () => `id${++seq}`;

describe('fechas y claves de mes', () => {
  it('el mes sale de la fecha, con su año (año nuevo)', () => {
    expect(mesKeyFromDate('2027-01-01')).toBe('enero-2027');
    expect(mesKeyFromDate('2026-12-31')).toBe('diciembre-2026');
    expect(mesKeyFromDate(new Date(2027, 0, 1, 0, 5))).toBe('enero-2027');
  });

  it('un YYYY-MM-DD no se corre de día por la zona horaria', () => {
    expect(toDateInputValue('2027-01-01')).toBe('2027-01-01');
    expect(toDateInputValue(dateInputToISO('2027-01-01'))).toBe('2027-01-01');
  });

  it('rango y fecha por defecto de un mes', () => {
    expect(monthRange('febrero-2028')).toEqual({ min: '2028-02-01', max: '2028-02-29' });
    const hoy = new Date(2026, 11, 28);
    expect(defaultDateForMonth('diciembre-2026', hoy)).toBe('2026-12-28');
    expect(defaultDateForMonth('marzo-2026', hoy)).toBe('2026-03-31');
    expect(defaultDateForMonth('enero-2027', hoy)).toBe('2027-01-01');
  });

  it('correr y restar meses cruzando el año', () => {
    expect(shiftMesKey('enero-2027', -1)).toBe('diciembre-2026');
    expect(shiftMesKey('noviembre-2026', 3)).toBe('febrero-2027');
    expect(mesesEntre('diciembre-2026', 'febrero-2027')).toBe(2);
  });
});

describe('ayudas de carga', () => {
  const txs = [
    { id: 'a', itemId: 'super', amount: 25000, date: '2026-12-10T15:00:00Z', type: 'egreso', note: 'Coto', medioPago: 'visa', mesId: 'diciembre-2026' },
    { id: 'b', itemId: 'super', amount: 25000, date: '2026-12-20T15:00:00Z', type: 'egreso', note: 'super coto', mesId: 'diciembre-2026' },
    { id: 'c', itemId: 'uber', amount: 8000, date: '2026-12-11T15:00:00Z', type: 'egreso', note: 'uber al hospital', mesId: 'diciembre-2026' },
  ];

  it('avisa duplicados: mismo ítem y monto a pocos días', () => {
    const d = findPossibleDuplicates(txs, { itemId: 'super', amount: 25000, date: '2026-12-11T12:00:00Z' });
    expect(d.map(t => t.id)).toEqual(['a']);
    expect(findPossibleDuplicates(txs, { itemId: 'super', amount: 26000, date: '2026-12-11' })).toEqual([]);
    // al editar, no se compara consigo misma
    expect(findPossibleDuplicates(txs, { id: 'a', itemId: 'super', amount: 25000, date: '2026-12-10' })).toEqual([]);
  });

  it('sugiere el ítem por las palabras de la nota', () => {
    const info = new Map([
      ['super', { descripcion: 'Alimentación Hogar', categoryId: 1 }],
      ['uber', { descripcion: 'Uber + Taxis', categoryId: 2 }],
    ]);
    const s = suggestItemsFromNote(txs, info, 'COTO Almagro', 'egreso');
    expect(s[0]).toMatchObject({ descripcion: 'Alimentación Hogar', categoryId: 1, veces: 2 });
    expect(suggestItemsFromNote(txs, info, 'ab', 'egreso')).toEqual([]);
    expect(normalizarTexto('Café  Martínez!')).toBe('cafe martinez');
  });

  it('propone el período trabajado según cómo se cobró antes', () => {
    const info = new Map([['osecac-mar', { descripcion: 'Eco OSECAC' }]]);
    const hist = [{ type: 'ingreso', itemId: 'osecac-mar', mesId: 'marzo-2026', periodo: 'febrero-2026', date: '2026-03-10' }];
    expect(defaultPeriodo(hist, info, 'Eco OSECAC', 'enero-2027')).toBe('diciembre-2026');
    expect(defaultPeriodo(hist, info, 'Otra cosa', 'enero-2027')).toBe('enero-2027');
  });

  it('pendiente = proyectado − real, nunca negativo', () => {
    expect(pendienteDeItem({ proyectado: 100, real: 30 })).toBe(70);
    expect(pendienteDeItem({ proyectado: 100, real: 130 })).toBe(0);
  });
});

describe('mes nuevo arranca como el anterior', () => {
  const plantilla = { ingresos: [{ descripcion: 'Plantilla', proyectado: 1 }], categorias: [{ id: 1, items: [{ descripcion: 'P', proyectado: 1 }] }, { id: 2, items: [] }] };

  it('copia ítems y proyectados, real en cero, sin "Recuperados"', () => {
    const prev = {
      ingresos: [{ id: 'x', descripcion: 'Guardia', proyectado: 900, real: 950, horasMensuales: '96hs' }],
      egresos: { 1: { items: [{ id: 'y', descripcion: 'Alquiler', proyectado: 500, real: 500 }, { id: 'z', descripcion: '♻️ Recuperados', proyectado: 0, real: 10 }] } },
    };
    const r = buildMonthItems(prev, plantilla, [], newId);
    expect(r.ingresos).toHaveLength(1);
    expect(r.ingresos[0]).toMatchObject({ descripcion: 'Guardia', proyectado: 900, real: 0, horasMensuales: '96hs' });
    expect(r.ingresos[0].id).not.toBe('x');
    expect(r.egresos[1].items.map(i => i.descripcion)).toEqual(['Alquiler']);
    expect(r.egresos[2]).toEqual({ items: [] }); // categoría de la plantilla que faltaba
  });

  it('sin mes anterior usa la plantilla y suma recurrentes', () => {
    const r = buildMonthItems(null, plantilla, [{ tipo: 'egreso', categoryId: 2, descripcion: 'Gimnasio', proyectado: 40 }], newId);
    expect(r.ingresos[0].descripcion).toBe('Plantilla');
    expect(r.egresos[2].items[0]).toMatchObject({ descripcion: 'Gimnasio', proyectado: 40, real: 0 });
  });
});

describe('resumen del año', () => {
  // Datos ficticios: 6 meses, dólar 1000 → 1500.
  const mes = (ing, alim, uber, inv, pAlim = 300) => ({
    ingresos: [{ id: newId(), descripcion: 'Guardia', proyectado: ing, real: ing }],
    egresos: {
      1: { items: [{ id: newId(), descripcion: 'Alimentación', proyectado: pAlim, real: alim }] },
      2: { items: [{ id: newId(), descripcion: 'Uber', proyectado: 50, real: uber }] },
      8: { items: [{ id: newId(), descripcion: 'CEDEARs', proyectado: 0, real: inv }] },
    },
  });
  const meses = [mes(1000, 300, 50, 100), mes(1000, 300, 50, 0), mes(1100, 330, 60, 0), mes(1200, 500, 60, 200), mes(1200, 600, 60, 0), mes(1300, 700, 70, 0), null, null, null, null, null, null];
  const dolar = [1000, 1000, 1100, 1200, 1200, 1300, 0, 0, 0, 0, 0, 0];

  it('totales y tasa de ahorro (la inversión no es gasto)', () => {
    const r = calcResumenAnual(meses, dolar);
    expect(r.mesesConDatos).toBe(6);
    expect(r.totales.ingresos).toBe(6800);
    expect(r.totales.gastos).toBe(2730 + 350);
    expect(r.totales.capital).toBe(300);
    expect(r.filas[0].tasa).toBeCloseTo(65, 5);
    expect(r.mejorMes.idx).toBe(0);
    expect(r.peorMes.idx).toBe(5);
    expect(r.mesesEnRojo).toEqual([]);
  });

  it('categorías: primera mitad vs segunda en USD', () => {
    const c = calcCategoriasAnual(meses, dolar);
    const alim = c.find(x => x.id === 1);
    expect(alim.totalARS).toBe(2730);
    // 1ra mitad: 0.3, 0.3, 0.3 USD → 0.3 ; 2da: 500/1200, 600/1200, 700/1300
    expect(alim.variacionUSD).toBeGreaterThan(50);
    expect(c.find(x => x.id === 8)).toBeUndefined();
  });

  it('ítems que más cambiaron (en USD)', () => {
    const big = meses.map(m => m && JSON.parse(JSON.stringify(m)));
    big.forEach((m, i) => { if (m) m.egresos[1].items[0].real *= 10 * (i + 1); });
    const r = calcItemsQueMasCambiaron(big, dolar);
    expect(r.subas[0].descripcion).toBe('Alimentación');
  });

  it('precisión del presupuesto', () => {
    const p = calcPrecisionPresupuesto(meses);
    const alim = p.find(x => x.id === 1);
    expect(alim.proyectado).toBe(1800);
    expect(alim.real).toBe(2730);
    expect(alim.mesesExcedido).toBe(4);
  });

  it('ingresos por fuente', () => {
    const f = calcIngresosPorFuente(meses, dolar);
    expect(f[0]).toMatchObject({ descripcion: 'Guardia', totalARS: 6800, meses: 6 });
    expect(f[0].pct).toBeCloseTo(100);
  });

  it('ingresos por mes trabajado vs cobrado', () => {
    const txs = [
      { type: 'ingreso', amount: 100, mesId: 'marzo-2026', periodo: 'febrero-2026' },
      { type: 'ingreso', amount: 50, mesId: 'marzo-2026' },
      { type: 'ingreso', amount: 70, mesId: 'enero-2026', periodo: 'diciembre-2025' },
    ];
    const r = calcIngresosPorPeriodo(txs, 2026);
    expect(r.porCobro[2]).toBe(150);
    expect(r.porPeriodo[1]).toBe(100);
    expect(r.porPeriodo[2]).toBe(50);
    expect(r.porPeriodo[0]).toBe(0); // el de dic-2025 cae en el año anterior
    expect(r.conPeriodo).toBe(2);
  });

  it('propuesta de presupuesto: promedio de los últimos 3 meses, a miles', () => {
    const m = (alim) => ({ ingresos: [{ descripcion: 'Guardia', proyectado: 900000, real: 1000000 }], egresos: { 1: { items: [{ descripcion: 'Alimentación', proyectado: 250000, real: alim }] } } });
    const ms = [m(100000), m(200000), m(301000), m(402000), null];
    const p = calcPropuestaPresupuesto(ms);
    const alim = p.find(x => x.descripcion === 'Alimentación');
    expect(alim.sugerido).toBe(301000);
    expect(alim.actual).toBe(250000);
    const destino = { ingresos: [], egresos: { 1: { items: [{ id: 'k', descripcion: 'alimentacion', proyectado: 1, real: 5 }] } } };
    const r = aplicarPropuesta(destino, p, newId);
    expect(r.actualizados).toBe(1);
    expect(r.agregados).toBe(1); // Guardia
    expect(destino.egresos[1].items[0]).toMatchObject({ proyectado: 301000, real: 5 });
  });
});

describe('buildItemInfo', () => {
  it('mapea ítems de ingresos y gastos con su categoría', () => {
    const info = buildItemInfo([{ id: 'enero-2026', ingresos: [{ id: 'i', descripcion: 'G' }], egresos: { 3: { items: [{ id: 'e', descripcion: 'X' }] } } }]);
    expect(info.get('i')).toMatchObject({ categoryId: null, mesId: 'enero-2026' });
    expect(info.get('e')).toMatchObject({ categoryId: 3 });
  });
});

describe('copiar desde otro mes', () => {
  const origen = () => ({
    ingresos: [{ descripcion: 'Guardias', proyectado: 900, real: 1100, horasMensuales: '96hs' }, { descripcion: 'Bono', proyectado: 0, real: 300 }],
    egresos: {
      1: { items: [{ descripcion: 'Alquiler', proyectado: 500, real: 520 }, { descripcion: 'Luz', proyectado: 20, real: 0 }, { descripcion: '♻️ Recuperados', proyectado: 0, real: 9 }] },
      6: { items: [{ descripcion: 'Regalos fiestas', proyectado: 0, real: 250 }] },
    },
  });
  const destino = () => ({
    ingresos: [{ id: 'g', descripcion: 'guardias', proyectado: 900, real: 50 }],
    egresos: { 1: { items: [{ id: 'a', descripcion: 'Alquiler', proyectado: 500, real: 0 }, { id: 'l', descripcion: 'Luz', proyectado: 22, real: 0 }] } },
  });

  it('reales → proyectado (dic 2026 → ene 2027), sin tocar lo real del destino', () => {
    const d = destino();
    const r = copiarDesdeMes(d, origen(), 'reales', newId);
    expect(d.ingresos[0]).toMatchObject({ proyectado: 1100, real: 50 });
    expect(d.egresos[1].items.find(i => i.descripcion === 'Alquiler').proyectado).toBe(520);
    expect(d.egresos[1].items.find(i => i.descripcion === 'Luz').proyectado).toBe(22); // sin real: queda
    expect(d.ingresos.find(i => i.descripcion === 'Bono')).toMatchObject({ proyectado: 300, real: 0 });
    expect(d.egresos[6].items[0]).toMatchObject({ descripcion: 'Regalos fiestas', proyectado: 250, real: 0 });
    expect(d.egresos[1].items.some(i => i.descripcion === '♻️ Recuperados')).toBe(false);
    expect(r).toEqual({ agregados: 2, actualizados: 2 });
  });

  it('proyectados y solo estructura no pisan lo existente', () => {
    const d = destino();
    copiarDesdeMes(d, origen(), 'projected', newId);
    expect(d.egresos[1].items.find(i => i.descripcion === 'Alquiler').proyectado).toBe(500);
    expect(d.egresos[6].items[0].proyectado).toBe(0);
    const e = destino();
    const r = copiarDesdeMes(e, origen(), 'structure', newId);
    expect(e.ingresos.find(i => i.descripcion === 'Bono').proyectado).toBe(0);
    expect(r.actualizados).toBe(0);
  });
});
