import { api } from './api.js';
import { chip, field, picker } from './controls.js';
import {
  clientDialog, deleteClientDialog, deleteManagerDialog, managerDialog, profileField, profilesDialog, suitableButtons, transferDialog,
} from './dialogs.js';
import { h, icon, iconButton, notice, setupTooltips, toast } from './dom.js';
import { cleanText, clientsCount, shortName } from '/shared/text.js';

const $ = (id) => document.getElementById(id);
const TONES = 6;
const params = new URLSearchParams(location.search);

const app = {
  config: null,
  profiles: [],
  managers: [],
  clients: [],
  profileFilter: params.get('profile') ?? '',
  search: '',
  selectedId: params.get('manager'),
  /** Цвет карты закреплён за профилем по порядку в списке */
  async loadProfiles() {
    app.profiles = (await api.profiles()).map((profile, i) => ({ ...profile, tone: i % TONES }));
  },
};
const toneOf = (profileId) => app.profiles.find((profile) => profile.id === profileId)?.tone ?? 0;
const selected = () => app.managers.find((manager) => manager.id === app.selectedId);

/** Адрес запоминает только, что открыто на экране. Сами данные хранит сервер */
function rememberView() {
  const query = new URLSearchParams();
  if (app.profileFilter) query.set('profile', app.profileFilter);
  if (app.selectedId) query.set('manager', app.selectedId);
  history.replaceState(null, '', query.size ? `?${query}` : '/');
}

// Что сейчас нарисовано в блоке. Если данные те же, элементы не пересоздаются:
// иначе щелчок, начатый на старой кнопке, терялся бы при обновлении экрана.
const drawn = new WeakMap();
function alreadyDrawn(node, data) {
  const key = JSON.stringify(data);
  if (drawn.get(node) === key) return true;
  drawn.set(node, key);
  return false;
}
/** Заменяет содержимое блока заглушкой или ошибкой */
function placeholder(node, ...children) {
  drawn.delete(node);
  node.replaceChildren(...children);
}
const failure = (title, error, retry) => h('div', { class: 'empty', role: 'alert' },
  h('strong', {}, title), h('p', {}, error.message), h('button', { type: 'button', onclick: retry }, 'Повторить'));

// --- Шапка и фильтры ---

function renderTools() {
  $('tools').replaceChildren(
    h('span', { class: 'rule' }, `До ${app.config.maxClientsPerManager} клиентов у менеджера`),
    h('button', { type: 'button', class: 'link', onclick: openProfiles }, 'Профили'),
    h('button', { type: 'button', class: 'cta', id: 'new-manager', onclick: openNewManager }, 'Новый менеджер'),
  );
}

let profileFilter;
function renderFilters() {
  const search = h('input', { type: 'search', placeholder: 'ФИО или клиент', 'aria-label': 'Поиск менеджера или клиента', autocomplete: 'off' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { app.search = search.value; loadManagers({ quiet: true }); }, 180);
  });
  profileFilter = picker({
    label: 'Профиль в списке',
    value: app.profileFilter,
    options: () => [{ value: '', label: 'Все профили' }, ...app.profiles.map((p) => ({ value: p.id, label: p.name, tone: p.tone }))],
    onchange: (value) => { app.profileFilter = value; loadManagers({ quiet: true }); },
  });
  $('filters').replaceChildren(h('div', { class: 'search' }, icon('search'), search), profileFilter.element);
}

function resetFilters() {
  app.search = '';
  app.profileFilter = '';
  renderFilters();
}

// --- Список менеджеров ---

/** Загрузка менеджера: занятые места закрашены */
function load(manager) {
  const { maxClientsPerManager: limit } = app.config;
  return h('span', { class: `load ${manager.freeSlots ? '' : 'full'}` },
    h('span', { class: 'load-text' }, `${manager.clientCount} из ${limit}`),
    h('span', { class: 'slots', 'aria-hidden': 'true' }, Array.from({ length: limit }, (_, i) => h('i', { class: i < manager.clientCount ? 'on' : '' }))));
}

function markSelected() {
  for (const row of $('managers').querySelectorAll('.manager')) {
    row.setAttribute('aria-pressed', String(row.dataset.id === app.selectedId));
  }
}

function renderManagers() {
  const list = $('managers');
  if (alreadyDrawn(list, [app.managers, app.profiles.length])) { markSelected(); return; }
  if (!app.managers.length) {
    const filtered = app.search || app.profileFilter;
    list.replaceChildren(h('div', { class: 'empty' },
      h('strong', {}, filtered ? 'Никого не нашли' : 'Менеджеров пока нет'),
      h('p', {}, filtered ? 'Измените запрос или сбросьте фильтр.' : 'Добавьте первого, чтобы назначать ему клиентов.'),
      filtered && h('button', { type: 'button', onclick: () => { resetFilters(); loadManagers(); } }, 'Сбросить фильтр')));
    return;
  }
  const focusedId = document.activeElement?.closest?.('.manager')?.dataset.id;
  const { scrollTop } = list;
  list.replaceChildren(...app.managers.map((manager) => h('button', {
    type: 'button', class: 'manager', 'data-id': manager.id, 'aria-pressed': String(manager.id === app.selectedId),
    onclick: () => selectManager(manager.id),
  },
  chip(toneOf(manager.profileId)),
  h('span', { class: 'who' }, h('span', { class: 'name' }, manager.fullName), h('span', { class: 'muted' }, manager.profileName)),
  load(manager))));
  list.scrollTop = scrollTop;
  if (focusedId) list.querySelector(`[data-id="${focusedId}"]`)?.focus({ preventScroll: true });
}

function selectManager(id) {
  app.selectedId = id;
  markSelected();
  rememberView();
  return loadClients();
}

let managersRequest = 0;
/** Перечитывает список с сервера: загрузка менеджеров всегда берётся из базы */
async function loadManagers({ quiet = false, changedId } = {}) {
  const request = (managersRequest += 1);
  const list = $('managers');
  if (!quiet) placeholder(list, ...Array.from({ length: 6 }, () => h('div', { class: 'manager skeleton', 'aria-hidden': 'true' })));
  try {
    const managers = await api.managers({ profileId: app.profileFilter, search: app.search });
    if (request !== managersRequest) return;
    app.managers = managers;
    if (!selected()) app.selectedId = managers[0]?.id ?? null;
    renderManagers();
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    rememberView();
    await loadClients({ quiet, changedId });
  } catch (error) {
    if (request !== managersRequest) return;
    app.managers = [];
    desk.managerId = null;
    placeholder(list, failure('Не удалось загрузить менеджеров', error, () => loadManagers()));
    $('desk').replaceChildren();
  }
}

// --- Выбранный менеджер ---

const desk = { managerId: null, profileId: null, profile: null, message: null, head: null, list: null, count: null, clearForm: null };

/** Банковская карта менеджера: ID вместо номера, ФИО вместо держателя */
function bankCard(manager) {
  return h('div', { class: 'cards', 'aria-hidden': 'true' },
    h('div', { class: `bank-card back tone-${(toneOf(manager.profileId) + 1) % TONES}` }),
    h('div', { class: `bank-card tone-${toneOf(manager.profileId)}` },
      h('div', { class: 'card-top' }, h('b', {}, 'РК6 Банк'), icon('waves')),
      h('div', { class: 'card-number' }, manager.id),
      h('div', { class: 'card-bottom' },
        h('span', {}, h('small', {}, 'Менеджер'), shortName(manager.fullName)),
        h('span', {}, h('small', {}, 'Клиенты'), `${manager.clientCount}/${app.config.maxClientsPerManager}`))));
}

function renderHead(manager) {
  if (alreadyDrawn(desk.head, [manager, toneOf(manager.profileId)])) return;
  desk.head.replaceChildren(
    h('div', { class: 'head-text' },
      h('h2', { title: manager.fullName }, manager.fullName),
      h('p', { class: 'head-profile' }, manager.profileName),
      h('div', { class: 'head-actions' },
        h('button', { type: 'button', 'aria-label': 'Изменить менеджера', onclick: () => openEditManager(manager) }, 'Изменить'),
        h('button', { type: 'button', class: 'link quiet', 'aria-label': 'Удалить менеджера', onclick: () => openDeleteManager(manager) }, 'Удалить'))),
    bankCard(manager));
}

function buildDesk(manager) {
  const name = h('input', { type: 'text', autocomplete: 'off', placeholder: 'ООО «Название»', maxlength: String(app.config.maxTextLength) });
  const profile = profileField(app, manager.profileId);
  const submit = h('button', { type: 'submit', class: 'cta' }, 'Добавить клиента');
  const message = h('div', { class: 'form-message' });
  const clear = () => {
    message.replaceChildren();
    for (const input of [name, profile.input]) input.removeAttribute('aria-invalid');
  };
  for (const input of [name, profile.input]) input.addEventListener('input', clear);
  const refuse = (input, ...nodes) => {
    clear();
    input.setAttribute('aria-invalid', 'true');
    message.replaceChildren(...nodes.filter(Boolean));
    input.focus();
  };

  async function add(managerId) {
    if (submit.hasAttribute('aria-busy')) return;
    if (!cleanText(name.value)) { refuse(name, notice('Укажите наименование и оргформу.')); return; }
    submit.setAttribute('aria-busy', 'true');
    try {
      const result = await api.addClient(managerId, { name: name.value, profileId: profile.value() });
      name.value = '';
      profile.set(desk.profileId);
      clear();
      if (managerId !== app.selectedId) await showManager(result.manager, result.client.id);
      else await loadManagers({ quiet: true, changedId: result.client.id });
      toast(`${result.client.name}: менеджер ${shortName(result.manager.fullName)}`);
    } catch (error) {
      refuse(error.field === 'profileId' ? profile.input : name, notice(error.message),
        suitableButtons(error, (target) => add(target.id)));
      if (error.code === 'NOT_FOUND') loadManagers({ quiet: true });
    } finally {
      submit.removeAttribute('aria-busy');
    }
  }

  Object.assign(desk, {
    managerId: manager.id,
    profileId: manager.profileId,
    profile,
    message,
    head: h('div', { class: 'head' }),
    list: h('div', { class: 'clients' }),
    count: h('span', { class: 'muted' }),
    clearForm: clear,
  });
  $('desk').replaceChildren(desk.head,
    h('form', { class: 'new-client', novalidate: true, onsubmit: (event) => { event.preventDefault(); add(manager.id); } },
      h('div', { class: 'fields' },
        field('Наименование и оргформа', name),
        field('Требуемый профиль', profile.element, { input: profile.input }),
        submit),
      message),
    h('div', { class: 'list-head' }, h('h3', {}, 'Клиенты'), desk.count),
    desk.list);
}

function renderClients(changedId) {
  const manager = selected();
  if (alreadyDrawn(desk.list, app.clients) && !changedId) return;
  desk.count.textContent = app.clients.length ? clientsCount(app.clients.length) : '';
  if (!app.clients.length) {
    desk.list.replaceChildren(h('p', { class: 'empty-inline' }, 'Клиентов пока нет. Добавьте первого в форме выше.'));
    return;
  }
  desk.list.replaceChildren(...app.clients.map((client) => h('div', {
    class: `client ${client.id === changedId ? 'changed' : ''}`, 'data-id': client.id,
  },
  h('span', { class: `client-icon tone-${toneOf(client.profileId)}`, 'aria-hidden': 'true' }, icon('company')),
  h('span', { class: 'who' }, h('span', { class: 'name', title: client.name }, client.name), h('span', { class: 'muted' }, client.profileName)),
  h('span', { class: 'client-id' }, client.id),
  h('div', { class: 'row-actions' },
    iconButton('edit', `Изменить клиента: ${client.name}`, () => openEditClient(client)),
    iconButton('transfer', `Перевести другому менеджеру: ${client.name}`, () => openTransfer(client, manager)),
    iconButton('trash', `Удалить клиента: ${client.name}`, () => openDeleteClient(client))))));
  desk.list.querySelector('.changed')?.scrollIntoView({ block: 'nearest' });
}

let clientsRequest = 0;
async function loadClients({ quiet = false, changedId } = {}) {
  const request = (clientsRequest += 1);
  const manager = selected();
  if (!manager) {
    desk.managerId = null;
    $('desk').replaceChildren(h('div', { class: 'empty' }, h('strong', {}, 'Менеджер не выбран'), h('p', {}, 'Выберите его в списке слева.')));
    return;
  }
  const same = desk.managerId === manager.id;
  if (!same) {
    buildDesk(manager);
  } else if (desk.profileId !== manager.profileId) {
    // Сменился профиль менеджера. Форму не пересоздаём: в ней могут уже печатать.
    if (desk.profile.value() === desk.profileId) desk.profile.set(manager.profileId);
    desk.profileId = manager.profileId;
  }
  const oldRefusal = desk.message.firstChild;
  renderHead(manager);
  if (!(quiet && same)) {
    desk.count.textContent = '';
    placeholder(desk.list, ...Array.from({ length: 3 }, () => h('div', { class: 'client skeleton', 'aria-hidden': 'true' })));
  }
  try {
    const clients = await api.clients(manager.id);
    if (request !== clientsRequest) return;
    const changed = JSON.stringify(clients) !== JSON.stringify(app.clients);
    app.clients = clients;
    renderClients(changedId);
    // Клиенты изменились, прежний отказ мог устареть. Отказ, пришедший за время загрузки, оставляем.
    if (changed && oldRefusal && desk.message.firstChild === oldRefusal) desk.clearForm();
  } catch (error) {
    if (request !== clientsRequest) return;
    app.clients = [];
    placeholder(desk.list, failure('Не удалось загрузить клиентов', error, () => loadClients()));
  }
}

// --- Действия ---

async function withData(action) {
  try {
    await action();
  } catch (error) {
    toast(error.message);
    await loadManagers({ quiet: true });
  }
}

/** Открывает менеджера, даже если фильтр его скрывал */
async function showManager(manager, changedId) {
  app.selectedId = manager.id;
  if (app.search || (app.profileFilter && app.profileFilter !== manager.profileId)) resetFilters();
  await loadManagers({ quiet: true, changedId });
}

const openProfiles = () => withData(async () => {
  await app.loadProfiles();
  await profilesDialog(app);
  profileFilter.set(app.profileFilter);
});

const openNewManager = () => withData(async () => {
  const manager = await managerDialog(app, null);
  if (!manager) return;
  await showManager(manager);
  toast(`Менеджер добавлен: ${manager.fullName}`);
});

const openEditManager = ({ id }) => withData(async () => {
  const manager = await managerDialog(app, await api.manager(id));
  if (!manager) return;
  await showManager(manager);
  toast(`Сохранено: ${shortName(manager.fullName)}, ${manager.profileName}`);
});

const openDeleteManager = ({ id }) => withData(async () => {
  const manager = await api.manager(id);
  const done = await deleteManagerDialog(manager);
  if (done) app.selectedId = null;
  await loadManagers({ quiet: true });
  if (done) toast(`Менеджер удалён: ${manager.fullName}`);
});

const openEditClient = (client) => withData(async () => {
  const result = await clientDialog(app, client);
  if (!result) return;
  if (result.manager.id !== client.managerId) await showManager(result.manager, client.id);
  else await loadManagers({ quiet: true, changedId: client.id });
  toast(`Сохранено: ${result.client.name}`);
});

const openTransfer = (client, manager) => withData(async () => {
  const options = await api.transferOptions(client.id);
  const result = await transferDialog(app, { client, manager, options });
  if (!result) return;
  await loadManagers({ quiet: true });
  toast(`${client.name}: ${shortName(result.from.fullName)} → ${shortName(result.manager.fullName)}`);
});

const openDeleteClient = (client) => withData(async () => {
  if (!await deleteClientDialog(client)) return;
  await loadManagers({ quiet: true });
  toast(`Клиент удалён: ${client.name}`);
});

// --- Запуск ---

async function start() {
  try {
    [app.config] = await Promise.all([api.config(), app.loadProfiles()]);
  } catch (error) {
    placeholder($('managers'), failure('Кабинет не загрузился', error, start));
    return;
  }
  if (!app.profiles.some((profile) => profile.id === app.profileFilter)) app.profileFilter = '';
  renderTools();
  renderFilters();
  await loadManagers();
}

setupTooltips();
start();
