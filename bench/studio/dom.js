// A tiny DOM helper: h('button', { class: 'big', onclick: f }, 'Текст', child...).
// Attributes starting with "on" become listeners (the page's CSP forbids inline handlers); "hidden", "disabled" and
// "checked" are booleans; null/undefined/false children are skipped.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    Object.keys(attrs).forEach((k) => {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'hidden' || k === 'disabled' || k === 'checked') el[k] = !!v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    });
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  kids.forEach((c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  });
}

/** Replaces an element's children. */
export function fill(el, ...kids) {
  while (el.firstChild) el.removeChild(el.firstChild);
  append(el, kids);
  return el;
}

export const $ = (sel, root) => (root || document).querySelector(sel);

/**
 * A modal question. buttons: [{ key, label, kind: 'primary'|'danger'|undefined }]. body: text or nodes.
 * Resolves with the key of the button pressed (Esc: null).
 */
export function ask(title, body, buttons) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dlg' });
    const done = (key) => { dlg.close(); dlg.remove(); resolve(key); };
    fill(dlg,
      h('h3', null, title),
      h('div', { class: 'dlg-body' }, body),
      h('div', { class: 'dlg-buttons' }, buttons.map((b) => h('button', { class: b.kind || '', onclick: () => done(b.key) }, b.label))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    document.body.appendChild(dlg);
    dlg.showModal();
    const first = dlg.querySelector('.dlg-buttons button.primary') || dlg.querySelector('.dlg-buttons button');
    if (first) first.focus();
  });
}
