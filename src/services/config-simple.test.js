import { describe, it, expect } from 'vitest';
import { opcionesMedioPago, opcionMedioPara, medioAGuardar, tarjetasConfiguradas, MEDIO_SIN_TARJETA } from '../utils/constants.js';

const medios = [
  { id: 'mercadopago', label: 'Mercado Pago', esTarjeta: false },
  { id: 'visa', label: 'Tarjeta VISA', esTarjeta: true, diaCierre: 26 },
  { id: 'mastercard', label: 'Tarjeta Mastercard', esTarjeta: true },
  { id: 'efectivo', label: 'Efectivo', esTarjeta: false },
  { id: 'vieja', label: 'Tarjeta vieja', esTarjeta: false, oculta: true },
];

describe('Config simple: con o sin tarjeta', () => {
  it('ofrece "Sin tarjeta" y cada tarjeta, nada más', () => {
    expect(opcionesMedioPago(medios).map(m => m.id)).toEqual([MEDIO_SIN_TARJETA.id, 'visa', 'mastercard']);
    expect(tarjetasConfiguradas(medios).map(m => m.id)).toEqual(['visa', 'mastercard']);
  });

  it('muestra los medios viejos que no son tarjeta como "Sin tarjeta"', () => {
    expect(opcionMedioPara('mercadopago', medios)).toBe(MEDIO_SIN_TARJETA.id);
    expect(opcionMedioPara('vieja', medios)).toBe(MEDIO_SIN_TARJETA.id);
    expect(opcionMedioPara('desconocido', medios)).toBe(MEDIO_SIN_TARJETA.id);
    expect(opcionMedioPara('visa', medios)).toBe('visa');
    expect(opcionMedioPara(null, medios)).toBe('');
  });

  it('no pisa el medio viejo al guardar "Sin tarjeta"', () => {
    expect(medioAGuardar(MEDIO_SIN_TARJETA.id, 'mercadopago', medios)).toBe('mercadopago');
    expect(medioAGuardar(MEDIO_SIN_TARJETA.id, 'visa', medios)).toBe(MEDIO_SIN_TARJETA.id);
    expect(medioAGuardar(MEDIO_SIN_TARJETA.id, null, medios)).toBe(MEDIO_SIN_TARJETA.id);
    expect(medioAGuardar('visa', 'mercadopago', medios)).toBe('visa');
    expect(medioAGuardar('', 'visa', medios)).toBe(null);
  });
});
