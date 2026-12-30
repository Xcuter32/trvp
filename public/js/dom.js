// Небольшие помощники для DOM. Текст всегда вставляется как текст, а не как разметка.
const ICONS = {
  plus: '<path d="M5 12h14M12 5v14"/>',
  edit: '<path d="M13.5 6.5l4 4M4 20l5-1 11-11a2.8 2.8 0 0 0-4-4L5 15z"/>',
  trash: '<path d="M3.5 6h17M9 6V3h6v3m-9 0 1 14h10l1-14m-8 4v6m4-6v6"/>',
  transfer: '<path d="M4 8h16l-4-4m4 12H4l4 4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5m0 3v.01"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  company: '<path d="M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3m-3 4h3m-3 4h3"/>',
  waves: '<path d="M6 9.5a5 5 0 0 1 0 5M9.5 7a9 9 0 0 1 0 10M13 4.5a13 13 0 0 1 0 15"/>',
};

export function icon(name) {
  const holder = document.createElement('template');
  holder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return holder.content.firstChild;
}

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key in element && typeof value !== 'string') element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

/** Кнопка с одной иконкой: подпись получает скринридер, она же всплывает подсказкой */
export const iconButton = (name, label, onclick, props = {}) =>
  h('button', { type: 'button', class: 'icon-button', 'aria-label': label, 'data-tip': label.split(':')[0], onclick, ...props }, icon(name));

export function notice(message, tone = 'error') {
  return h('p', { class: `notice ${tone}`, role: tone === 'error' ? 'alert' : 'status' }, icon('warning'), h('span', {}, message));
}

// Одна подсказка на страницу: она не обрезается прокручиваемыми списками.
export function setupTooltips() {
  const tip = h('div', { class: 'tip', role: 'presentation' });
  let owner = null;
  const hide = () => { owner = null; tip.remove(); };
  const show = (event) => {
    const target = event.target.closest?.('[data-tip]');
    if (target === owner) return;
    hide();
    if (!target) return;
    owner = target;
    tip.textContent = target.dataset.tip;
    (target.closest('dialog') ?? document.body).append(tip);
    const box = target.getBoundingClientRect();
    const left = Math.min(Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8);
    const above = box.top - tip.offsetHeight - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above > 4 ? above : box.bottom + 8}px`;
  };
  document.addEventListener('mouseover', show);
  document.addEventListener('focusin', (event) => { if (event.target.matches(':focus-visible')) show(event); });
  for (const type of ['focusout', 'click', 'scroll']) document.addEventListener(type, hide, true);
}

let toastTimer;
export function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('shown'), 3200);
}
