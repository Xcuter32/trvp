// Диалоги: профили, менеджер, клиент, перевод, подтверждение удаления.
import { api } from './api.js';
import { chip, field, picker, uid } from './controls.js';
import { h, iconButton, notice } from './dom.js';
import { cleanText, clientsCount, managersCount, plural, shortName } from '/shared/text.js';

/** Показывает диалог и возвращает результат отправки или null, если его закрыли */
function openDialog({ title, className = '', build }) {
  return new Promise((resolve) => {
    const titleId = uid('dialog');
    const message = h('div', { class: 'dialog-message' });
    let result = null;
    let busy = false;
    const dialog = h('dialog', { class: `dialog ${className}`, 'aria-labelledby': titleId });
    const close = (value = null) => { result = value; dialog.close(); };
    const tell = (...nodes) => message.replaceChildren(...nodes.filter(Boolean));
    let view;
    /** Общий путь отправки: показывает ошибку рядом с действием и отмечает поле */
    async function send(action) {
      if (busy) return;
      busy = true;
      view.submitButton.setAttribute('aria-busy', 'true');
      try {
        const value = await action();
        if (value !== undefined) close(value);
      } catch (error) {
        if (view.onerror?.(error) !== true) tell(notice(error.message));
        const input = view.fields?.[error.field];
        input?.setAttribute('aria-invalid', 'true');
        input?.focus();
      } finally {
        busy = false;
        view.submitButton.removeAttribute('aria-busy');
      }
    }
    view = build({ close, tell, send });
    dialog.append(h('form', {
      novalidate: true, method: 'dialog', onsubmit: (event) => { event.preventDefault(); send(view.onsubmit); },
    },
    h('div', { class: 'dialog-head' }, h('h2', { id: titleId }, title), iconButton('close', 'Закрыть', () => close())),
    view.body, message,
    view.actions ?? h('div', { class: 'dialog-actions' },
      h('button', { type: 'button', class: 'plain', onclick: () => close() }, 'Отмена'), view.submitButton)));
    dialog.addEventListener('input', (event) => event.target.removeAttribute('aria-invalid'));
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
    view.opened?.();
  });
}

const primary = (label, props = {}) => h('button', { type: 'submit', class: 'cta', ...props }, label);
const readonlyId = (id) => h('div', { class: 'readonly' }, h('span', {}, 'ID'), h('output', {}, id));

class FormError extends Error {
  constructor(name, message) { super(message); this.field = name; }
}
function required(input, name, message) {
  if (!cleanText(input.value)) throw new FormError(name, message);
  return input.value;
}

/** Кнопки «назначить подходящему менеджеру» под отказом по профилю или загрузке */
export function suitableButtons(error, assign) {
  const suitable = error.details?.suitable ?? [];
  if (!suitable.length) return null;
  return h('div', { class: 'suitable' }, h('span', {}, 'Можно назначить:'),
    suitable.slice(0, 3).map((manager) => h('button', { type: 'button', onclick: () => assign(manager) },
      `${shortName(manager.fullName)}, свободно ${manager.freeSlots}`)));
}

/** Поле профиля с пунктом «Новый профиль». profiles: общий список приложения, его пополняет addProfile */
export function profileField(app, value, props = {}) {
  const control = picker({
    options: () => app.profiles.map((profile) => ({ value: profile.id, label: profile.name, tone: profile.tone })),
    value,
    action: {
      label: 'Новый профиль',
      run: async () => {
        const created = await newProfileDialog(app);
        if (!created) { control.input.focus(); return; }
        control.set(created.id);
        control.input.dispatchEvent(new Event('input', { bubbles: true }));
        control.input.focus();
      },
    },
    ...props,
  });
  return control;
}

const nameInput = (app, placeholder, value = '') =>
  h('input', { type: 'text', autocomplete: 'off', maxlength: String(app.config.maxTextLength), placeholder, value });

function newProfileDialog(app) {
  return openDialog({
    title: 'Новый профиль',
    className: 'narrow',
    build: () => {
      const name = nameInput(app, 'Например, лизинг');
      return {
        submitButton: primary('Добавить профиль'),
        fields: { name },
        body: h('div', { class: 'form' }, field('Название', name)),
        opened: () => name.focus(),
        async onsubmit() {
          const created = await api.createProfile({ name: required(name, 'name', 'Укажите название профиля.') });
          await app.loadProfiles();
          return created;
        },
      };
    },
  });
}

export function profilesDialog(app) {
  return openDialog({
    title: 'Профили обслуживания',
    build: ({ tell }) => {
      const name = nameInput(app, 'Название нового профиля');
      name.setAttribute('aria-label', 'Новый профиль');
      const list = h('ul', { class: 'profiles' });
      const draw = (addedId) => {
        list.replaceChildren(...app.profiles.map((profile) => h('li', { class: profile.id === addedId ? 'changed' : '' },
          chip(profile.tone), h('span', { class: 'grow' }, profile.name),
          h('small', {}, profile.managerCount ? `${managersCount(profile.managerCount)}, ${clientsCount(profile.clientCount)}` : 'менеджеров нет'))));
        if (addedId) list.lastElementChild.scrollIntoView({ block: 'nearest' });
      };
      draw();
      const submitButton = primary('Добавить');
      return {
        submitButton,
        fields: { name },
        body: h('div', { class: 'form' }, list, h('div', { class: 'row-add' }, name, submitButton)),
        actions: h('span'),
        opened: () => name.focus(),
        async onsubmit() {
          tell();
          const created = await api.createProfile({ name: required(name, 'name', 'Укажите название профиля.') });
          name.value = '';
          await app.loadProfiles();
          draw(created.id);
        },
      };
    },
  });
}

export function managerDialog(app, manager) {
  return openDialog({
    title: manager ? 'Изменить менеджера' : 'Новый менеджер',
    build: ({ tell }) => {
      const name = nameInput(app, 'Фамилия, имя, отчество', manager?.fullName);
      const profile = profileField(app, manager?.profileId ?? app.profileFilter);
      for (const input of [name, profile.input]) input.addEventListener('input', () => tell());
      return {
        submitButton: primary(manager ? 'Сохранить' : 'Добавить менеджера'),
        fields: { fullName: name, profileId: profile.input },
        body: h('div', { class: 'form' }, manager && readonlyId(manager.id), field('ФИО', name),
          field('Профиль обслуживания', profile.element, { input: profile.input })),
        opened: () => name.focus(),
        onsubmit() {
          const data = { fullName: required(name, 'fullName', 'Укажите ФИО менеджера.'), profileId: profile.value() };
          return manager ? api.updateManager(manager.id, data) : api.createManager(data);
        },
      };
    },
  });
}

export function clientDialog(app, client) {
  return openDialog({
    title: 'Изменить клиента',
    build: ({ tell, send }) => {
      const name = nameInput(app, 'ООО «Название»', client.name);
      const profile = profileField(app, client.profileId);
      for (const input of [name, profile.input]) input.addEventListener('input', () => tell());
      const save = (managerId) => api.updateClient(client.id, {
        name: required(name, 'name', 'Укажите наименование и оргформу.'), profileId: profile.value(), managerId,
      });
      return {
        submitButton: primary('Сохранить'),
        fields: { name, profileId: profile.input },
        body: h('div', { class: 'form' }, readonlyId(client.id), field('Наименование и оргформа', name),
          field('Требуемый профиль', profile.element, { input: profile.input })),
        opened: () => name.focus(),
        onsubmit: () => save(client.managerId),
        onerror(error) {
          if (!error.details?.suitable) return false;
          tell(notice(error.message), suitableButtons(error, (manager) => send(() => save(manager.id))));
          return true;
        },
      };
    },
  });
}

export function transferDialog(app, { client, manager, options }) {
  const { maxClientsPerManager: limit } = app.config;
  return openDialog({
    title: 'Перевести клиента',
    build: ({ tell }) => {
      const submitButton = primary('Перевести', { disabled: true });
      const group = uid('target');
      let selected = null;
      const rows = options.map((option) => h('label', { class: `option ${option.freeSlots ? '' : 'full'}` },
        h('input', {
          type: 'radio', name: group, value: option.id,
          onchange: () => {
            selected = option;
            submitButton.disabled = false;
            tell(!option.freeSlots && notice(`${shortName(option.fullName)} уже ведёт ${clientsCount(option.clientCount)}, это предел.`, 'warn'));
          },
        }),
        h('span', { class: 'grow' }, option.fullName),
        h('span', { class: 'load-text' }, `${option.clientCount} из ${limit}`)));
      return {
        submitButton,
        body: h('div', { class: 'form' },
          h('p', { class: 'lead' }, h('strong', {}, client.name), ` Сейчас: ${shortName(manager.fullName)}`),
          options.length
            ? h('fieldset', { class: 'options' }, h('legend', {}, `Менеджеры с профилем «${client.profileName}»`), rows)
            : h('p', { class: 'muted' }, `Других менеджеров с профилем «${client.profileName}» нет. Добавьте менеджера, чтобы перевести клиента.`)),
        onsubmit: () => api.updateClient(client.id, { managerId: selected.id }),
        onerror(error) { tell(notice(`Перевод отклонён. ${error.message}`)); return true; },
      };
    },
  });
}

function confirmDialog({ title, text, action, run, onerror }) {
  return openDialog({
    title,
    className: 'narrow',
    build: ({ tell }) => {
      const submitButton = primary(action, { class: 'cta danger' });
      const body = h('p', { class: 'confirm-text' }, text);
      return { submitButton, body, onsubmit: run, onerror: (error) => onerror?.(error, { tell, body, submitButton }) ?? false };
    },
  });
}

export function deleteManagerDialog(manager) {
  let count = manager.clientCount;
  const text = (n) => (n
    ? `${manager.fullName}. Вместе с менеджером ${plural(n, 'удалится', 'удалятся', 'удалятся')} ${clientsCount(n)}. Чтобы сохранить клиентов, сначала переведите их.`
    : `${manager.fullName}. Клиентов у менеджера нет.`);
  const label = (n) => (n ? `Удалить менеджера и ${plural(n, `${n} клиента`, `${n} клиентов`, `${n} клиентов`)}` : 'Удалить менеджера');
  return confirmDialog({
    title: 'Удалить менеджера?',
    text: text(count),
    action: label(count),
    run: () => api.deleteManager(manager.id, count),
    onerror(error, { tell, body, submitButton }) {
      if (error.code !== 'CONFIRM_CLIENTS') return false;
      // Пока окно было открыто, клиентов стало другое число. Показываем новое и просим подтвердить ещё раз.
      count = error.details.clientCount;
      body.textContent = text(count);
      submitButton.textContent = label(count);
      tell(notice('Список клиентов изменился. Проверьте число и подтвердите ещё раз.', 'warn'));
      return true;
    },
  });
}

export const deleteClientDialog = (client) => confirmDialog({
  title: 'Удалить клиента?',
  text: `${client.name}, профиль «${client.profileName}». Место у менеджера освободится.`,
  action: 'Удалить клиента',
  run: () => api.deleteClient(client.id),
});
