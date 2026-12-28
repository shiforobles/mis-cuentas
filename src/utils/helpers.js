/**
 * MIS CUENTAS — Utilidades del DOM y helpers generales
 */

/**
 * Atajo para querySelector
 * @param {string} selector
 * @param {Element} [parent=document]
 * @returns {Element|null}
 */
export function $(selector, parent = document) {
  return parent.querySelector(selector);
}

/**
 * Atajo para querySelectorAll
 * @param {string} selector
 * @param {Element} [parent=document]
 * @returns {NodeListOf<Element>}
 */
export function $$(selector, parent = document) {
  return parent.querySelectorAll(selector);
}

/**
 * Crea un elemento HTML con propiedades
 * @param {string} tag
 * @param {Object} [props]
 * @param {(string|Element)[]} [children]
 * @returns {HTMLElement}
 */
export function createElement(tag, props = {}, children = []) {
  const el = document.createElement(tag);
  
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') {
      el.className = value;
    } else if (key === 'dataset') {
      Object.assign(el.dataset, value);
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(el.style, value);
    } else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'innerHTML') {
      el.innerHTML = value;
    } else {
      el.setAttribute(key, value);
    }
  }
  
  for (const child of children) {
    if (typeof child === 'string' || typeof child === 'number') {
      el.appendChild(document.createTextNode(String(child)));
    } else if (child instanceof Node) {
      el.appendChild(child);
    }
  }
  
  return el;
}

/**
 * Debounce: retrasa la ejecución de fn hasta que pasen ms sin ser invocada.
 * @param {Function} fn
 * @param {number} ms
 * @returns {Function}
 */
export function debounce(fn, ms = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/**
 * Genera un ID único (pseudo-random).
 * @returns {string}
 */
export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/**
 * Escapa un string para insertarlo de forma segura en HTML
 * (texto o valores de atributo). Evita romper el markup y XSS
 * cuando el contenido es editable por el usuario.
 * @param {*} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Muestra un toast de notificación.
 * @param {string} message
 * @param {'success'|'error'|'info'} [type='success']
 */
export function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  
  const icons = { success: '✓', error: '✕', info: 'ℹ' };
  
  const toast = createElement('div', {
    className: `toast toast--${type}`,
    innerHTML: `<span>${icons[type] || ''}</span> ${message}`
  });
  
  container.appendChild(toast);
  
  setTimeout(() => {
    toast.remove();
  }, 3200);
}

/**
 * Limpia el contenido de un elemento.
 * @param {Element} el
 */
export function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * Deep clone de un objeto (structuredClone polyfill seguro).
 * @param {*} obj
 * @returns {*}
 */
export function deepClone(obj) {
  if (typeof structuredClone === 'function') {
    return structuredClone(obj);
  }
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Pregunta de sí/no dentro de la app (reemplaza a confirm(), que en algunos
 * contextos, como la vista previa, está bloqueado y en el celular se ve
 * como un cartel del sistema).
 * @param {string} mensaje - texto (se escapa; los \n se respetan)
 * @param {{ok?: string, cancelar?: string, peligro?: boolean}} [opts]
 * @returns {Promise<boolean>}
 */
export function confirmar(mensaje, opts = {}) {
  return dialogo(mensaje, { ...opts, conTexto: false }).then(r => r !== null);
}

/**
 * Pide un texto dentro de la app (reemplaza a prompt()).
 * @param {string} mensaje
 * @param {{ok?: string, cancelar?: string, placeholder?: string, valor?: string}} [opts]
 * @returns {Promise<string|null>} null si cancela
 */
export function pedirTexto(mensaje, opts = {}) {
  return dialogo(mensaje, { ...opts, conTexto: true });
}

function dialogo(mensaje, { ok = 'Aceptar', cancelar = 'Cancelar', peligro = false, conTexto = false, placeholder = '', valor = '' }) {
  return new Promise(resolve => {
    const modal = document.createElement('div');
    modal.className = 'modal fade-in';
    modal.style.zIndex = '1100';
    modal.innerHTML = `
      <div class="modal__content" style="max-width:380px;width:92%" role="dialog" aria-modal="true">
        <div class="modal__body">
          <p style="white-space:pre-line;margin:0 0 var(--space-3)">${escapeHtml(mensaje)}</p>
          ${conTexto ? `<input type="text" class="form-field__input" id="dlg-input" style="width:100%" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(valor)}">` : ''}
        </div>
        <div class="modal__footer" style="display:flex;gap:var(--space-2);justify-content:flex-end">
          <button type="button" class="btn btn--ghost" data-r="no">${escapeHtml(cancelar)}</button>
          <button type="button" class="btn ${peligro ? 'btn--danger' : 'btn--primary'}" data-r="si">${escapeHtml(ok)}</button>
        </div>
      </div>`;
    const cerrar = (r) => { modal.remove(); resolve(r); };
    const input = () => modal.querySelector('#dlg-input');
    modal.querySelector('[data-r="no"]').addEventListener('click', () => cerrar(null));
    modal.querySelector('[data-r="si"]').addEventListener('click', () => {
      if (conTexto) { const v = input().value.trim(); cerrar(v || null); } else cerrar('');
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) cerrar(null); });
    modal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') cerrar(null);
      if (e.key === 'Enter') modal.querySelector('[data-r="si"]').click();
    });
    document.body.appendChild(modal);
    (conTexto ? input() : modal.querySelector('[data-r="si"]'))?.focus();
  });
}
