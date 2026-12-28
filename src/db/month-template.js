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
