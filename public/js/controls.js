// Поля форм: подпись с полем и список выбора.
import { h, icon } from './dom.js';

let nextId = 0;
export const uid = (prefix) => `${prefix}-${(nextId += 1)}`;

export function field(label, control, { input = control } = {}) {
  input.id ||= uid('field');
  return h('div', { class: 'field' }, h('label', { for: input.id }, label), control);
}

/** Короткая цветная карта: её цвет обозначает профиль обслуживания */
export const chip = (tone) => h('span', { class: `chip tone-${tone}`, 'aria-hidden': 'true' });

/**
 * Список выбора. Работает мышью и с клавиатуры: стрелки, Enter, Escape, первая буква.
 * @param options функция, возвращает [{ value, label, tone }]
 * @param action необязательный последний пункт { label, run }
 */
export function picker({ options, value, onchange, action, label }) {
  const list = h('ul', { class: 'picker-list', role: 'listbox', id: uid('list'), hidden: true });
  const button = h('button', {
    type: 'button', class: 'picker', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false',
    'aria-controls': list.id, 'aria-label': label,
  });
  let current = value;
  let active = -1;

  const items = () => [...list.children];
  function draw() {
    const option = options().find((item) => item.value === current) ?? options()[0];
    current = option?.value;
    button.replaceChildren(...[option?.tone !== undefined && chip(option.tone), h('span', { class: 'picker-text' }, option?.label ?? ''), icon('down')].filter(Boolean));
  }
  function highlight(index) {
    active = index;
    items().forEach((item, i) => item.classList.toggle('active', i === index));
    if (items()[index]) {
      button.setAttribute('aria-activedescendant', items()[index].id);
      items()[index].scrollIntoView({ block: 'nearest' });
    }
  }
  function close() {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-activedescendant');
  }
  function open() {
    const row = (props, ...content) => h('li', {
      role: 'option', id: uid('option'),
      // mousedown раньше blur: иначе список закроется до выбора
      onmousedown: (event) => event.preventDefault(),
      ...props,
    }, ...content);
    list.replaceChildren(
      ...options().map((item) => row({ 'aria-selected': String(item.value === current), onclick: () => choose(item.value) },
        item.tone !== undefined && chip(item.tone), h('span', {}, item.label), item.value === current && icon('check'))),
      ...(action ? [row({ class: 'picker-action', 'aria-selected': 'false', onclick: () => { close(); action.run(); } }, icon('plus'), h('span', {}, action.label))] : []),
    );
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    highlight(options().findIndex((item) => item.value === current));
  }
  function choose(next) {
    close();
    const changed = next !== current;
    current = next;
    draw();
    button.focus();
    if (changed) {
      button.dispatchEvent(new Event('input', { bubbles: true }));
      onchange?.(current);
    }
  }
  button.addEventListener('click', () => (list.hidden ? open() : close()));
  button.addEventListener('blur', close);
  button.addEventListener('keydown', (event) => {
    const { key } = event;
    if (list.hidden) {
      if (key === 'ArrowDown' || key === 'ArrowUp') { event.preventDefault(); open(); }
      return;
    }
    const count = items().length;
    if (key === 'ArrowDown') highlight((active + 1) % count);
    else if (key === 'ArrowUp') highlight((active - 1 + count) % count);
    else if (key === 'Enter' || key === ' ') items()[active]?.click();
    else if (key === 'Escape') close();
    else if (key.length === 1) {
      const found = items().findIndex((item) => item.textContent.toLocaleLowerCase('ru').startsWith(key.toLocaleLowerCase('ru')));
      if (found >= 0) highlight(found);
      return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  draw();
  return {
    element: h('div', { class: 'picker-box' }, button, list),
    input: button,
    value: () => current,
    set(next) { current = next; draw(); },
  };
}
