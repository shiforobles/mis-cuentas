/**
 * MIS CUENTAS — Armado de un mes nuevo (función pura, testeada)
 *
 * Un mes nuevo arranca como el anterior: mismos ítems y mismos proyectados,
 * con lo real en cero. Es lo que hacen YNAB o Monarch al pasar de mes: el
 * presupuesto se arrastra y vos ajustás lo que cambió. Sin mes anterior (primer
 * uso), se usa la plantilla fija.
 *
 * No se arrastran los ítems "♻️ Recuperados" (son técnicos, de una reparación).
 */

const RECUPERADOS = '♻️ Recuperados';

/**
 * @param {Object|null} prevMonth - registro del mes anterior (o null)
 * @param {Object} plantilla - { ingresos: [...], categorias: [{id, items:[...]}] }
 * @param {Array} recurrentes - ítems recurrentes activos
 * @param {() => string} newId
 * @returns {{ ingresos: Array, egresos: Object }}
 */
export function buildMonthItems(prevMonth, plantilla, recurrentes, newId) {
  const usarAnterior = prevMonth && Array.isArray(prevMonth.ingresos) && prevMonth.egresos &&
    (prevMonth.ingresos.length > 0 || Object.values(prevMonth.egresos).some(c => c?.items?.length));

  const ingresos = [];
  const egresos = {};

  if (usarAnterior) {
    for (const it of prevMonth.ingresos) {
      if (!it || it.descripcion === RECUPERADOS) continue;
      ingresos.push({
        id: newId(),
        descripcion: it.descripcion,
        proyectado: Number(it.proyectado) || 0,
        real: 0,
        horasSemanales: it.horasSemanales || '',
        horasMensuales: it.horasMensuales || '',
        horasTotal: '',
      });
    }
    for (const [catId, cat] of Object.entries(prevMonth.egresos)) {
      egresos[catId] = {
        items: (cat?.items || [])
          .filter(it => it && it.descripcion !== RECUPERADOS)
          .map(it => ({ id: newId(), descripcion: it.descripcion, proyectado: Number(it.proyectado) || 0, real: 0 })),
      };
    }
    // Categorías que existan en la plantilla pero no en el mes anterior.
    for (const cat of plantilla.categorias) {
      if (!egresos[cat.id]) egresos[cat.id] = { items: [] };
    }
  } else {
    for (const item of plantilla.ingresos) {
      ingresos.push({
        id: newId(),
        descripcion: item.descripcion,
        proyectado: item.proyectado,
        real: 0,
        horasSemanales: item.horasSemanales || '',
        horasMensuales: item.horasMensuales || '',
        horasTotal: item.horasTotal || '',
      });
    }
    for (const cat of plantilla.categorias) {
      egresos[cat.id] = {
        items: cat.items.map(item => ({ id: newId(), descripcion: item.descripcion, proyectado: item.proyectado, real: 0 })),
      };
    }
  }

  // Recurrentes que todavía no estén.
  const existe = (lista, desc) => lista.some(i => i.descripcion.toLowerCase() === String(desc).toLowerCase());
  for (const rec of recurrentes || []) {
    if (!rec?.descripcion) continue;
    if (rec.tipo === 'ingreso') {
      if (!existe(ingresos, rec.descripcion)) {
        ingresos.push({ id: newId(), descripcion: rec.descripcion, proyectado: rec.proyectado || 0, real: 0, horasSemanales: rec.horasSemanales || '', horasMensuales: rec.horasMensuales || '', horasTotal: '' });
      }
    } else if (rec.tipo === 'egreso' && rec.categoryId != null) {
      if (!egresos[rec.categoryId]) egresos[rec.categoryId] = { items: [] };
      const items = egresos[rec.categoryId].items;
      if (!existe(items, rec.descripcion)) {
        items.push({ id: newId(), descripcion: rec.descripcion, proyectado: rec.proyectado || 0, real: 0 });
      }
    }
  }

  return { ingresos, egresos };
}

/**
 * Copia ítems de otro mes (de cualquier año) al mes destino.
 *  - 'structure': agrega los ítems que falten, con proyectado 0.
 *  - 'projected': agrega los que falten con el proyectado del origen.
 *  - 'reales': el REAL del origen pasa a ser el proyectado del destino. Los
 *    ítems que ya existen se actualizan (si el origen tuvo algo real); los
 *    que faltan se agregan. Lo real del destino nunca se toca.
 * Los ítems se emparejan por descripción (los ids cambian de mes a mes).
 *
 * @param {Object} destino - registro del mes destino (se modifica)
 * @param {Object} origen - registro del mes origen
 * @param {'structure'|'projected'|'reales'} modo
 * @param {() => string} newId
 * @returns {{ agregados:number, actualizados:number }}
 */
export function copiarDesdeMes(destino, origen, modo, newId) {
  let agregados = 0;
  let actualizados = 0;
  const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const proyectadoDe = (it) => {
    if (modo === 'projected') return Number(it.proyectado) || 0;
    if (modo === 'reales') return Number(it.real) || 0;
    return 0;
  };
  const copiar = (lista, src, esIngreso) => {
    if (!src || src.descripcion === RECUPERADOS) return;
    const existente = lista.find(i => igual(i.descripcion, src.descripcion));
    if (existente) {
      const real = Number(src.real) || 0;
      if (modo === 'reales' && real > 0 && existente.proyectado !== real) {
        existente.proyectado = real;
        actualizados++;
      }
      return;
    }
    const nuevo = { id: newId(), descripcion: src.descripcion, proyectado: proyectadoDe(src), real: 0 };
    if (esIngreso) Object.assign(nuevo, { horasSemanales: src.horasSemanales || '', horasMensuales: src.horasMensuales || '', horasTotal: '' });
    lista.push(nuevo);
    agregados++;
  };

  destino.ingresos = destino.ingresos || [];
  destino.egresos = destino.egresos || {};
  for (const src of origen?.ingresos || []) copiar(destino.ingresos, src, true);
  for (const [catId, cat] of Object.entries(origen?.egresos || {})) {
    if (!destino.egresos[catId]) destino.egresos[catId] = { items: [] };
    for (const src of cat?.items || []) copiar(destino.egresos[catId].items, src, false);
  }
  return { agregados, actualizados };
}
