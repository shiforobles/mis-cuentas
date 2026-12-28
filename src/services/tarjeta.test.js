import { describe, it, expect } from 'vitest';
import {
  mesResumenDeCompra, repartirCuotas, planCompraTarjeta, fechaCierreDeResumen,
  calcResumenesDelMes, calcComprometido, pagoUSDenPesos, diferenciaConBanco,
  percepcionesDelAño, suscripcionesPendientes, vaEnResumen, textoCuota, normalizarDiaCierre,
} from './tarjeta.js';

describe('mesResumenDeCompra', () => {
  it('hasta el cierre: se paga el mes siguiente', () => {
    expect(mesResumenDeCompra('2027-01-10', 26)).toBe('febrero-2027');
    expect(mesResumenDeCompra('2027-01-26', 26)).toBe('febrero-2027');
  });
  it('después del cierre: se paga dos meses después', () => {
    expect(mesResumenDeCompra('2027-01-27', 26)).toBe('marzo-2027');
  });
  it('cruza el año', () => {
    expect(mesResumenDeCompra('2026-12-20', 26)).toBe('enero-2027');
    expect(mesResumenDeCompra('2026-12-28', 26)).toBe('febrero-2027');
  });
  it('un cierre 31 en un mes corto cierra el último día', () => {
    expect(mesResumenDeCompra('2027-02-28', 31)).toBe('marzo-2027');
  });
  it('sin día de cierre usa el 26', () => {
    expect(normalizarDiaCierre(undefined)).toBe(26);
    expect(mesResumenDeCompra('2027-01-27')).toBe('marzo-2027');
  });
});

describe('cuotas', () => {
  it('reparte exacto, la última absorbe el redondeo', () => {
    expect(repartirCuotas(360000, 6)).toEqual([60000, 60000, 60000, 60000, 60000, 60000]);
    const c = repartirCuotas(100, 3);
    expect(c).toEqual([33.33, 33.33, 33.34]);
    expect(c.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6);
  });
  it('una cuota por resumen, meses seguidos', () => {
    const plan = planCompraTarjeta({ fecha: '2027-01-15', total: 900000, cuotas: 3, diaCierre: 26 });
    expect(plan.map(p => p.mesId)).toEqual(['febrero-2027', 'marzo-2027', 'abril-2027']);
    expect(plan.map(p => p.monto)).toEqual([300000, 300000, 300000]);
    expect(plan[2]).toMatchObject({ cuota: 3, de: 3 });
  });
  it('pagado en el momento: cuenta en el mes de la compra', () => {
    expect(planCompraTarjeta({ fecha: '2027-01-29', total: 80000, enElMomento: true }))
      .toEqual([{ mesId: 'enero-2027', monto: 80000, cuota: 1, de: 1 }]);
  });
});

describe('fechaCierreDeResumen', () => {
  it('es el cierre del mes anterior al pago', () => {
    expect(fechaCierreDeResumen('febrero-2027', 26)).toBe('2027-01-26');
    expect(fechaCierreDeResumen('enero-2027', 26)).toBe('2026-12-26');
    expect(fechaCierreDeResumen('marzo-2027', 31)).toBe('2027-02-28');
  });
});

const tx = (o) => ({ type: 'egreso', categoryId: 5, medioPago: 'visa', date: '2027-01-15T15:00:00.000Z', ...o });

describe('resumen del mes', () => {
  const txs = [
    tx({ id: 'a', mesId: 'febrero-2027', amount: 60000, tarjeta: { moneda: 'ARS', cuota: 1, de: 6 } }),
    tx({ id: 'b', mesId: 'febrero-2027', categoryId: 3, amount: 66000, tarjeta: { moneda: 'USD', montoUSD: 40, cuota: 1, de: 1 } }),
    tx({ id: 'c', mesId: 'febrero-2027', amount: 5000, tarjeta: { moneda: 'ARS', enElMomento: true } }),
    tx({ id: 'd', mesId: 'febrero-2027', amount: 7000 }), // cargado antes del cambio: no va al resumen
    tx({ id: 'e', mesId: 'febrero-2027', categoryId: 7, amount: 900000, tarjeta: { moneda: 'ARS' } }), // pago de tarjeta: no es gasto
    tx({ id: 'f', mesId: 'febrero-2027', medioPago: 'mastercard', amount: 12000, tarjeta: { moneda: 'ARS', cuota: 2, de: 3 } }),
    tx({ id: 'g', mesId: 'marzo-2027', amount: 60000, tarjeta: { moneda: 'ARS', cuota: 2, de: 6 } }),
  ];

  it('separa pesos y dólares por tarjeta', () => {
    const r = calcResumenesDelMes(txs, 'febrero-2027');
    expect(Object.keys(r).sort()).toEqual(['mastercard', 'visa']);
    expect(r.visa).toMatchObject({ pesos: 60000, usd: 40, pesosDeUSD: 66000, total: 126000, cantidad: 2, cuotas: 1 });
    expect(r.mastercard).toMatchObject({ pesos: 12000, cuotas: 1 });
  });

  it('vaEnResumen deja afuera lo pagado en el momento, lo viejo y los pagos de tarjeta', () => {
    expect(txs.filter(vaEnResumen).map(t => t.id)).toEqual(['a', 'b', 'f', 'g']);
  });

  it('comprometido: lo de los meses que vienen', () => {
    const c = calcComprometido(txs, 'enero-2027', 3);
    expect(c.map(f => f.mesId)).toEqual(['febrero-2027', 'marzo-2027', 'abril-2027']);
    expect(c[0]).toMatchObject({ pesos: 72000, usd: 40, cuotas: 2 });
    expect(c[1]).toMatchObject({ pesos: 60000, usd: 0, cuotas: 1 });
    expect(c[2]).toMatchObject({ pesos: 0, usd: 0 });
  });
});

describe('dólares y percepción', () => {
  it('pagado en pesos: gasto al oficial y 30% aparte', () => {
    expect(pagoUSDenPesos(40, 1645)).toEqual({ gasto: 65800, percepcion: 19740, total: 85540 });
  });
  it('percepciones del año', () => {
    const regs = { 'visa|febrero-2027': { percepcion: 19740 }, 'visa|diciembre-2026': { percepcion: 1000 }, 'mastercard|marzo-2027': { percepcion: 260 } };
    expect(percepcionesDelAño(regs, 2027)).toBe(20000);
    expect(percepcionesDelAño(regs, 2026)).toBe(1000);
  });
});

describe('cotejo con el banco', () => {
  it('diferencia positiva = el banco cobra más', () => {
    expect(diferenciaConBanco({ pesos: 360000, usd: 40 }, { bancoPesos: 375500, bancoUSD: 40 })).toEqual({ pesos: 15500, usd: 0 });
  });
  it('sin total del banco no hay diferencia', () => {
    expect(diferenciaConBanco({ pesos: 1, usd: 1 }, {})).toEqual({ pesos: null, usd: null });
  });
});

describe('suscripciones', () => {
  const subs = [
    { id: 's1', descripcion: 'Claude', medio: 'visa', moneda: 'USD', monto: 20 },
    { id: 's2', descripcion: 'ChatGPT', medio: 'visa', moneda: 'USD', monto: 20 },
    { id: 's3', descripcion: 'Spotify', medio: 'mastercard', moneda: 'ARS', monto: 5000 },
    { id: 's4', descripcion: 'Vieja', medio: 'visa', activo: false },
  ];
  it('pendientes = activas de esa tarjeta que no están en el resumen', () => {
    const txs = [tx({ mesId: 'febrero-2027', tarjeta: { suscripcionId: 's1' } })];
    expect(suscripcionesPendientes(subs, txs, 'visa', 'febrero-2027').map(s => s.id)).toEqual(['s2']);
    expect(suscripcionesPendientes(subs, txs, 'visa', 'marzo-2027').map(s => s.id)).toEqual(['s1', 's2']);
  });
});

describe('textoCuota', () => {
  it('solo para compras en cuotas', () => {
    expect(textoCuota({ tarjeta: { cuota: 2, de: 6 } })).toBe('cuota 2/6');
    expect(textoCuota({ tarjeta: { cuota: 1, de: 1 } })).toBe('');
    expect(textoCuota({})).toBe('');
  });
});
