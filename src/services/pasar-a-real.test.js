/**
 * Flecha "pasar lo proyectado a real": cuándo aparece y qué pasa el "→ todo".
 * Datos ficticios.
 */
import { describe, it, expect } from 'vitest';
import { puedePasarAReal, itemsParaPasarAReal, esDebitoAutomatico } from './tx-helpers.js';

const subs = [
  { id: 's1', descripcion: 'Streaming Uno', categoryId: 3, medio: 'visa', moneda: 'USD', monto: 10, activo: true },
  { id: 's2', descripcion: 'Viejo servicio', categoryId: 3, medio: 'visa', moneda: 'ARS', monto: 500, activo: false },
];

describe('puedePasarAReal', () => {
  it('aparece con proyectado y real en 0', () => {
    expect(puedePasarAReal({ descripcion: 'Gimnasio', proyectado: 20000, real: 0 }, { categoryId: 3 })).toBe(true);
    expect(puedePasarAReal({ descripcion: 'Gimnasio', proyectado: 20000 }, { categoryId: 3 })).toBe(true);
  });

  it('no aparece sin proyectado, con algo real cargado o en un mes futuro', () => {
    expect(puedePasarAReal({ proyectado: 0, real: 0 })).toBe(false);
    expect(puedePasarAReal({ proyectado: 20000, real: 5000 })).toBe(false);
    expect(puedePasarAReal({ proyectado: 20000, real: 20000 })).toBe(false);
    expect(puedePasarAReal({ proyectado: 20000, real: 0 }, { mesFuturo: true })).toBe(false);
    expect(puedePasarAReal(null)).toBe(false);
  });

  it('no aparece en un débito automático activo del mismo rubro', () => {
    const item = { descripcion: 'streaming uno ', proyectado: 15000, real: 0 };
    expect(esDebitoAutomatico(item, 3, subs)).toBe(true);
    expect(puedePasarAReal(item, { categoryId: 3, suscripciones: subs })).toBe(false);
    // Otro rubro u otro nombre: sí aparece
    expect(puedePasarAReal(item, { categoryId: 4, suscripciones: subs })).toBe(true);
    // Débito automático dado de baja: sí aparece
    const viejo = { descripcion: 'Viejo servicio', proyectado: 500, real: 0 };
    expect(puedePasarAReal(viejo, { categoryId: 3, suscripciones: subs })).toBe(true);
    // Ingresos (sin rubro) nunca son débitos automáticos
    expect(esDebitoAutomatico(item, null, subs)).toBe(false);
  });
});

describe('itemsParaPasarAReal ("→ todo")', () => {
  it('toma solo los renglones pendientes y suma sus proyectados', () => {
    const items = [
      { id: 'a', descripcion: 'Servicio A', proyectado: 20000, real: 0 },
      { id: 'b', descripcion: 'Servicio B', proyectado: 20000, real: 18000 },
      { id: 'c', descripcion: 'Streaming Uno', proyectado: 15000, real: 0 },
      { id: 'd', descripcion: 'Servicio D', proyectado: 0, real: 0 },
      { id: 'e', descripcion: 'Servicio E', proyectado: 3500, real: 0 },
    ];
    const r = itemsParaPasarAReal(items, { categoryId: 3, suscripciones: subs });
    expect(r.items.map(i => i.id)).toEqual(['a', 'e']);
    expect(r.total).toBe(23500);
  });

  it('en un mes futuro no pasa nada', () => {
    const r = itemsParaPasarAReal([{ proyectado: 100, real: 0 }], { mesFuturo: true });
    expect(r).toEqual({ items: [], total: 0 });
  });
});
