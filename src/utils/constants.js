/**
 * MIS CUENTAS — Constantes globales
 * Meses, categorías de egreso, distribución ideal, ítems plantilla
 */

export const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

export const MESES_LABEL = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

export const MESES_SHORT = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
];

/**
 * Categorías de egreso (10 fijas con ítems plantilla).
 * Cada categoría tiene un id numérico, nombre, y lista de ítems con montos proyectados.
 */
export const CATEGORIAS_EGRESO = [
  {
    id: 1,
    nombre: 'Hogar y Facturas',
    icon: '🏠',
    items: [
      { descripcion: 'Alquiler', proyectado: 500000 },
      { descripcion: 'Expensas', proyectado: 300000 },
      { descripcion: 'Agua AYSA', proyectado: 26562 },
      { descripcion: 'Gas Metrogas', proyectado: 20000 },
      { descripcion: 'Luz Edesur', proyectado: 20000 },
      { descripcion: 'Internet Personal Flow', proyectado: 33609 },
      { descripcion: 'Celular Personal', proyectado: 30000 },
      { descripcion: 'Alimentación Hogar', proyectado: 300000 },
      { descripcion: 'AFIP', proyectado: 110000 },
    ]
  },
  {
    id: 2,
    nombre: 'Transporte',
    icon: '🚗',
    items: [
      { descripcion: 'Uber + Taxis', proyectado: 200000 },
      { descripcion: 'SUBE', proyectado: 10000 },
    ]
  },
  {
    id: 3,
    nombre: 'Productividad',
    icon: '💻',
    items: []
  },
  {
    id: 4,
    nombre: 'Crecimiento Personal',
    icon: '📚',
    items: [
      { descripcion: 'Curso Ecotransesofágico SAC 2026', proyectado: 0 },
    ]
  },
  {
    id: 5,
    nombre: 'Calidad de Vida',
    icon: '❤️',
    items: [
      { descripcion: 'Gimnasio', proyectado: 40000 },
      { descripcion: 'Farmacia', proyectado: 100000 },
      { descripcion: 'Sancord Salud VISA', proyectado: 230000 },
    ]
  },
  {
    id: 6,
    nombre: 'Bienestar',
    icon: '✨',
    items: [
      { descripcion: 'Viaje', proyectado: 0 },
      { descripcion: 'Compras ropa', proyectado: 0 },
      { descripcion: 'Peluquería y cuidado personal', proyectado: 0 },
      { descripcion: 'Almuerzo/salidas', proyectado: 150000 },
    ]
  },
  {
    id: 7,
    nombre: 'Pago de tarjetas',
    icon: '💳',
    // Pagar el resumen NO es un gasto nuevo: los consumos ya se registraron en
    // su rubro (Alimentación, Transporte…) cuando se compraron. El pago cancela
    // ese pasivo, así que es una transferencia y se muestra aparte para no
    // contar la misma plata dos veces.
    esTransferencia: true,
    tipoTransferencia: 'pago_tarjeta',
    items: [
      { descripcion: 'Cuota Tarjeta BBVA VISA', proyectado: 600000 },
      { descripcion: 'Cuota Tarjeta BBVA Mastercard', proyectado: 0 },
    ]
  },
  {
    id: 8,
    nombre: 'Inversión',
    icon: '📈',
    // Movimiento de capital: no es un gasto, se excluye de egresos/ahorro
    // y se muestra aparte (ver CATEGORIAS_TRANSFERENCIA_IDS).
    esTransferencia: true,
    tipoTransferencia: 'capital',
    items: [
      { descripcion: 'Dólar MEP', proyectado: 0 },
      { descripcion: 'Criptomonedas', proyectado: 0 },
      { descripcion: 'CEDEARS/Bonos', proyectado: 0 },
    ]
  },
  {
    id: 9,
    nombre: 'Generosidad',
    icon: '🤝',
    items: [
      { descripcion: 'Aporte ayuda Familia', proyectado: 0 },
      { descripcion: 'Regalos', proyectado: 0 },
    ]
  },
  {
    id: 10,
    nombre: 'Otros',
    icon: '📦',
    items: [
      { descripcion: 'Gastos cenas del Hospital', proyectado: 0 },
      { descripcion: 'Gastos mensuales Hospital', proyectado: 0 },
      { descripcion: 'Recitales', proyectado: 0 },
    ]
  }
];

/** IDs de categorías que NO son gasto (movimiento de capital o pago de tarjeta). */
export const CATEGORIAS_TRANSFERENCIA_IDS = CATEGORIAS_EGRESO
  .filter(c => c.esTransferencia)
  .map(c => c.id);

/** IDs de categorías de inversión / movimiento de capital. */
export const CATEGORIAS_CAPITAL_IDS = CATEGORIAS_EGRESO
  .filter(c => c.tipoTransferencia === 'capital')
  .map(c => c.id);

/** IDs de categorías de pago de resumen de tarjeta. */
export const CATEGORIAS_PAGO_TARJETA_IDS = CATEGORIAS_EGRESO
  .filter(c => c.tipoTransferencia === 'pago_tarjeta')
  .map(c => c.id);

/**
 * Medios de pago por defecto. Separan el CÓMO se pagó del QUÉ se compró (la
 * categoría). Los marcados con `esTarjeta` generan un consumo que se cancela
 * después con el pago del resumen; los `esCuenta` son billeteras o cuentas de
 * las que sale la plata en el momento (sirven para el arqueo).
 *
 * Se pueden editar en Configuración (quedan en `config.mediosPago`); estos son
 * el punto de partida. Los ids no deben cambiar: las transacciones ya cargadas
 * los referencian.
 */
export const MEDIOS_PAGO_DEFAULT = [
  { id: 'mercadopago', label: 'Mercado Pago', icon: '💙', esTarjeta: false, esCuenta: true },
  { id: 'personalpay', label: 'Personal Pay', icon: '📱', esTarjeta: false, esCuenta: true },
  { id: 'visa', label: 'Tarjeta VISA', icon: '💳', esTarjeta: true, esCuenta: false },
  { id: 'mastercard', label: 'Tarjeta Mastercard', icon: '💳', esTarjeta: true, esCuenta: false },
  { id: 'debito', label: 'Transferencia / Débito', icon: '🏦', esTarjeta: false, esCuenta: true },
  { id: 'efectivo', label: 'Efectivo', icon: '💵', esTarjeta: false, esCuenta: false },
];

/**
 * Lista viva de medios de pago. Arranca con los defaults y se reemplaza con los
 * del usuario al iniciar la app (ver aplicarMediosPago). Es un array mutable en
 * vez de una constante para que las vistas y los cálculos que ya lo importan
 * vean siempre la configuración vigente sin tener que pasarla por parámetro.
 */
export const MEDIOS_PAGO = [...MEDIOS_PAGO_DEFAULT];

/**
 * Reemplaza la lista viva por la configuración del usuario.
 * @param {Array|null} medios - lista guardada en config; si es inválida, restaura los defaults.
 */
export function aplicarMediosPago(medios) {
  const validos = Array.isArray(medios)
    ? medios.filter(m => m && typeof m.id === 'string' && m.id.trim() && typeof m.label === 'string')
    : [];
  MEDIOS_PAGO.length = 0;
  MEDIOS_PAGO.push(...(validos.length ? validos : MEDIOS_PAGO_DEFAULT));
}

/** Medio de pago asumido cuando la transacción no lo declara (datos viejos). */
export const MEDIO_PAGO_DEFAULT = 'efectivo';

/** ¿Este medio de pago es una tarjeta de crédito? */
export function esMedioTarjeta(medioId) {
  return MEDIOS_PAGO.find(m => m.id === medioId)?.esTarjeta === true;
}

/**
 * Opción única para todo lo que no es tarjeta de crédito (efectivo, débito,
 * billeteras). Para la app solo importa si un gasto va o no a un resumen de
 * tarjeta: el resto de los medios quedan guardados en los datos viejos, pero
 * ya no se eligen uno por uno.
 */
export const MEDIO_SIN_TARJETA = { id: MEDIO_PAGO_DEFAULT, label: 'Sin tarjeta', icon: '💵', esTarjeta: false };

/** Tarjetas de crédito configuradas. */
export function tarjetasConfiguradas(medios = MEDIOS_PAGO) {
  return medios.filter(m => m?.esTarjeta === true);
}

/** Opciones que se muestran al cargar o corregir un gasto: "Sin tarjeta" + cada tarjeta. */
export function opcionesMedioPago(medios = MEDIOS_PAGO) {
  return [MEDIO_SIN_TARJETA, ...tarjetasConfiguradas(medios)];
}

/**
 * Qué opción mostrar como elegida para un medio guardado: la tarjeta si es
 * tarjeta, "Sin tarjeta" para cualquier otro (Mercado Pago, débito, efectivo…).
 * Devuelve '' si no hay medio cargado.
 */
export function opcionMedioPara(medioId, medios = MEDIOS_PAGO) {
  if (!medioId) return '';
  return medios.find(m => m.id === medioId)?.esTarjeta === true ? medioId : MEDIO_SIN_TARJETA.id;
}

/**
 * Medio a guardar cuando se elige una opción: si se elige "Sin tarjeta" y el
 * gasto ya tenía un medio que no es tarjeta, se conserva el original (no se
 * pisa "Mercado Pago" con "Efectivo").
 */
export function medioAGuardar(opcion, anterior, medios = MEDIOS_PAGO) {
  if (!opcion) return null;
  if (opcion === MEDIO_SIN_TARJETA.id && anterior && medios.find(m => m.id === anterior)?.esTarjeta !== true) return anterior;
  return opcion;
}

/** Etiqueta legible de un medio de pago (con ícono). */
export function labelMedioPago(medioId) {
  const m = MEDIOS_PAGO.find(x => x.id === medioId);
  return m ? `${m.icon || ''} ${m.label}`.trim() : (medioId || '—');
}

/**
 * Distribución ideal (% objetivo por categoría).
 * Las keys son los IDs de categoría.
 * "Inversión" (cat 8) mapea contra "Ahorro" (20%).
 */
export const DISTRIBUCION_IDEAL = {
  1: { nombre: 'Hogar', percent: 30 },
  2: { nombre: 'Transporte', percent: 2 },
  3: { nombre: 'Productividad', percent: 5 },
  4: { nombre: 'Crecimiento Personal', percent: 10 },
  5: { nombre: 'Calidad de Vida', percent: 5 },
  6: { nombre: 'Bienestar', percent: 5 },
  7: { nombre: 'Deudas', percent: 10 },
  8: { nombre: 'Ahorro/Inversión', percent: 20 },
  9: { nombre: 'Generosidad', percent: 0 },
  10: { nombre: 'Otros', percent: 5 },
};

/**
 * Marca que identifica a un ingreso como renta de la cartera (dividendos,
 * cupones, intereses) en vez de ingreso por trabajo. Se detecta por el nombre
 * del ítem para no obligar a migrar los datos ya cargados.
 */
export const PATRONES_INGRESO_PASIVO = [
  'dividendo', 'dividendos', 'cupón', 'cupon', 'renta', 'interes', 'interés',
  'intereses', 'rendimiento', 'rendimientos',
];

/**
 * ¿Este ingreso es renta de la cartera (pasivo) y no trabajo?
 * @param {string} descripcion
 * @returns {boolean}
 */
export function esIngresoPasivo(descripcion) {
  const d = String(descripcion || '').toLowerCase();
  return PATRONES_INGRESO_PASIVO.some(p => d.includes(p));
}

/**
 * Ítems de ingreso plantilla (precargados para cada mes).
 */
export const INGRESOS_PLANTILLA = [
  { descripcion: 'Guardia UCO', proyectado: 1000000, horasSemanales: '24hs', horasMensuales: '96hs' },
  { descripcion: 'Consultorio HEBA', proyectado: 210000, horasSemanales: '3hs', horasMensuales: '12hs' },
  { descripcion: 'Ecocardio HEBA x2', proyectado: 500000, horasSemanales: '8hs', horasMensuales: '32hs' },
  { descripcion: 'Eco OSECAC x2', proyectado: 650000, horasSemanales: '10hs', horasMensuales: '40hs' },
  { descripcion: 'Bioimágenes x2', proyectado: 1900000, horasSemanales: '9,5hs', horasMensuales: '38hs' },
];

/**
 * Cartera vacía por defecto
 */
export const CARTERA_DEFAULT = {
  id: 'current',
  fecha: new Date().toISOString().slice(0, 10),
  liquidez: {
    fondoEmergencia: { monto: 0, moneda: 'ARS', label: 'Fondo de Emergencia' },
    pasiva: { monto: 0, moneda: 'ARS', label: 'Liquidez Pasiva', detalle: 'NaranjaX' },
    activa: { monto: 0, moneda: 'ARS', label: 'Liquidez Activa', detalle: 'MercadoLibre' },
    usdBilletes: { monto: 0, moneda: 'USD', label: 'USD Billetes' },
    usdMEP: { monto: 0, moneda: 'USD', label: 'USD MEP' },
    usdt: { monto: 0, moneda: 'USD', label: 'USDT' },
    resto: { monto: 0, moneda: 'USD', label: 'Resto' },
  },
  inversiones: {
    cedears: { monto: 0, moneda: 'ARS', label: 'Acciones / CEDEARs' },
    bonos: { monto: 0, moneda: 'ARS', label: 'Bonos / ON' },
    cripto: { monto: 0, moneda: 'ARS', label: 'Cripto' },
  },
  // Asignación objetivo para la alerta de rebalanceo.
  // inversionesPct = 100 - liquidezPct ; arsPct = 100 - usdPct
  targets: { liquidezPct: 30, usdPct: 50 },
  // Concepto de liquidez que cuenta como fondo de emergencia (cobertura en meses).
  emergenciaKey: 'fondoEmergencia',
};

/** Año por defecto */
export const AÑO_DEFAULT = 2026;

/** Rutas de navegación */
export const ROUTES = {
  QUICK_ADD: 'quick-add',
  DASHBOARD: 'dashboard',
  MONTHLY: 'mes',
  SETTINGS: 'config',
  SEARCH: 'buscar',
  COMPARE: 'comparar',
  ANUAL: 'anual',
  PROYECTOS: 'proyectos',
};

/**
 * Compone la clave de un mes en la DB: "mayo-2026"
 * @param {string} mesId - ej: 'mayo'
 * @param {number} año - ej: 2026
 * @returns {string}
 */
export function mesKey(mesId, año) {
  return `${mesId}-${año}`;
}

/**
 * Descompone una clave de mes: "mayo-2026" → { mesId: 'mayo', año: 2026 }
 * @param {string} key
 * @returns {{ mesId: string, año: number }}
 */
export function parseMesKey(key) {
  if (!key) return { mesId: '', año: AÑO_DEFAULT };
  const match = key.match(/^(.+)-(\d{4})$/);
  if (match) {
    return { mesId: match[1], año: parseInt(match[2]) };
  }
  // Fallback for old format (just month name)
  return { mesId: key, año: AÑO_DEFAULT };
}

/**
 * Cantidad de meses "visibles" (transcurridos) para un año dado, contra la
 * fecha de hoy. Sirve para no contar/mostrar meses que todavía no llegaron.
 *  - Año actual  → meses hasta el actual inclusive (1–12). Ej: junio → 6.
 *  - Años pasados → 12 (el año entero ya transcurrió).
 *  - Años futuros → 0.
 * @param {number} año
 * @returns {number} 0–12
 */
export function mesesTranscurridos(año) {
  const hoy = new Date();
  const añoActual = hoy.getFullYear();
  if (año < añoActual) return 12;
  if (año > añoActual) return 0;
  return hoy.getMonth() + 1; // getMonth() es 0-based → +1 incluye el mes actual
}

/** Pestañas del dashboard */
export const DASHBOARD_TABS = [
  { id: 'ingresos', label: 'Ingresos', icon: '💰' },
  { id: 'cartera', label: 'Cartera', icon: '💼' },
  { id: 'gastos', label: 'Gastos', icon: '💸' },
  { id: 'patrimonio', label: 'Patrimonio', icon: '📈' },
];
