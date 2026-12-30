// Сквозной сценарий в настоящем браузере. Каждый шаг выполняется через интерфейс,
// итог сверяется со строками в файле SQLite. Нужен установленный Google Chrome.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { chromium } from 'playwright-core';
import { startServer } from './helpers.js';

const PERSON = 'Семенов Семен Семенович';
const COMPANY = 'ООО «Бумеранг»';

let browser;
let api;
let page;
let problems;

before(async () => { browser = await chromium.launch({ channel: 'chrome' }); });
after(async () => { await browser.close(); });
beforeEach(async () => {
  api = await startServer({ seed: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15000);
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(api.url);
  await manager('Иванов').click();
  await client('Стройинвест').waitFor();
});
afterEach(async () => {
  await page.close();
  await api.stop();
  assert.deepEqual(problems, [], 'ошибки JavaScript на странице');
});

const manager = (name) => page.locator('.manager', { hasText: name });
const client = (name) => page.locator('.client', { hasText: name });
const button = (name) => page.getByRole('button', { name, exact: true });
const dialog = () => page.getByRole('dialog');
const load = (name, text) => manager(name).locator('.load-text', { hasText: text }).waitFor();
const managerRow = (name) => api.snapshot().managers.find((row) => row.full_name === name);
const clientRow = (name) => api.snapshot().clients.find((row) => row.name === name);
const profileId = (name) => api.snapshot().profiles.find((row) => row.name === name).id;

async function choose(scope, label, option) {
  await scope.getByRole('combobox', { name: label }).click();
  await scope.getByRole('option', { name: option, exact: true }).click();
}
async function addClient(name, profile) {
  await page.getByLabel('Наименование и оргформа').fill(name);
  if (profile) await choose(page, 'Требуемый профиль', profile);
  await button('Добавить клиента').click();
}
/** Выполняет отказ и проверяет, что в базе ничего не изменилось */
async function refused(action, text) {
  const saved = api.snapshot();
  await action();
  await page.getByRole('alert').filter({ hasText: text }).waitFor();
  assert.deepEqual(api.snapshot(), saved);
}

describe('кабинет в браузере', () => {
  test('сценарий: профиль, менеджер, клиент, отказы, перевод, удаление', async () => {
    const initial = api.snapshot();
    await button('Профили').click();
    await dialog().getByLabel('Новый профиль').fill('Лизинг');
    await dialog().getByRole('button', { name: 'Добавить' }).click();
    await dialog().getByText('Лизинг', { exact: true }).waitFor();
    await dialog().getByLabel('Новый профиль').fill('лизинг');
    await refused(() => dialog().getByRole('button', { name: 'Добавить' }).click(), 'Профиль «Лизинг» уже есть');
    await button('Закрыть').click();

    await button('Новый менеджер').click();
    await dialog().getByLabel('ФИО').fill(PERSON);
    await choose(dialog(), 'Профиль обслуживания', 'Лизинг');
    await button('Добавить менеджера').click();
    await load('Семенов', '0 из 5');
    const { id } = managerRow(PERSON);
    assert.equal(managerRow(PERSON).profile_id, profileId('Лизинг'));

    await button('Изменить менеджера').click();
    assert.equal(await dialog().locator('output').innerText(), id);
    await choose(dialog(), 'Профиль обслуживания', 'Кредитование');
    await button('Сохранить').click();
    await dialog().waitFor({ state: 'detached' });
    assert.deepEqual([managerRow(PERSON).id, managerRow(PERSON).profile_id], [id, profileId('Кредитование')]);

    await refused(() => addClient(COMPANY, 'Страхование имущества'), 'Семенов С. С. ведёт профиль «Кредитование», а клиенту нужен «Страхование имущества».');
    assert.equal(await page.getByLabel('Наименование и оргформа').inputValue(), COMPANY, 'введённое осталось в форме');
    await choose(page, 'Требуемый профиль', 'Кредитование');
    await button('Добавить клиента').click();
    await client('Бумеранг').waitFor();
    await load('Семенов', '1 из 5');
    const { id: clientId } = clientRow(COMPANY);

    await button('Изменить менеджера').click();
    await choose(dialog(), 'Профиль обслуживания', 'Лизинг');
    await refused(() => button('Сохранить').click(), 'Профиль сменить нельзя: 1 клиент обслуживается');
    await button('Отмена').click();

    await button(`Изменить клиента: ${COMPANY}`).click();
    assert.equal(await dialog().locator('output').innerText(), clientId);
    await choose(dialog(), 'Требуемый профиль', 'Зарплатные проекты');
    await refused(() => button('Сохранить').click(), 'а клиенту нужен «Зарплатные проекты»');
    await button('Николаев Н. Н., свободно 4').waitFor();
    await button('Отмена').click();
    await dialog().waitFor({ state: 'detached' });

    await button(`Перевести другому менеджеру: ${COMPANY}`).click();
    assert.deepEqual(await dialog().locator('.option .grow').allInnerTexts(), ['Иванов Иван Иванович', 'Петров Петр Петрович']);
    await dialog().getByLabel('Петров').check();
    await refused(() => button('Перевести').click(), 'Перевод отклонён. Петров П. П. уже ведёт 5 клиентов');
    await dialog().getByLabel('Иванов').check();
    await button('Перевести').click();
    await load('Семенов', '0 из 5');
    await load('Иванов', '5 из 5');
    assert.deepEqual([clientRow(COMPANY).id, clientRow(COMPANY).manager_id], [clientId, managerRow('Иванов Иван Иванович').id]);

    await manager('Иванов').click();
    await button(`Удалить клиента: ${COMPANY}`).click();
    await dialog().getByRole('button', { name: 'Удалить клиента' }).click();
    await load('Иванов', '4 из 5');
    await manager('Семенов').click();
    await page.getByText('Клиентов пока нет').waitFor();
    await button('Удалить менеджера').click();
    await dialog().getByRole('button', { name: 'Удалить менеджера' }).click();
    await manager('Семенов').waitFor({ state: 'detached' });
    await page.reload();
    await load('Иванов', '4 из 5');
    const { managers, clients } = api.snapshot();
    assert.deepEqual({ managers, clients }, { managers: initial.managers, clients: initial.clients });
  });

  test('лимит, пустой ввод и повтор клиента', async () => {
    await refused(() => button('Добавить клиента').click(), 'Укажите наименование и оргформу');
    await refused(() => addClient('ооо "северный ВЕТЕР"'), 'уже на обслуживании по профилю «Кредитование», менеджер Иванов И. И.');
    await addClient(COMPANY);
    await load('Иванов', '5 из 5');
    await refused(() => addClient('ООО «Шестой»'), 'Иванов И. И. уже ведёт 5 клиентов. Больше 5 на одного менеджера нельзя.');
    await button('Новый менеджер').click();
    await refused(() => button('Добавить менеджера').click(), 'Укажите ФИО');
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });
  });

  test('назначение подходящему менеджеру из отказа', async () => {
    await addClient(COMPANY, 'Страхование имущества');
    await button('Федоров Ф. Ф., свободно 2').click();
    await load('Федоров', '4 из 5');
    await client('Бумеранг').waitFor();
    assert.equal(clientRow(COMPANY).manager_id, managerRow('Федоров Федор Федорович').id);
    await button(`Изменить клиента: ${COMPANY}`).click();
    await choose(dialog(), 'Требуемый профиль', 'Зарплатные проекты');
    await button('Сохранить').click();
    await button('Николаев Н. Н., свободно 4').click();
    await load('Николаев', '2 из 5');
    assert.equal(clientRow(COMPANY).profile_id, profileId('Зарплатные проекты'));
  });

  test('текст, введённый во время обновления экрана, не пропадает', async () => {
    await manager('Николаев').click();
    await button('Удалить клиента: АО «Приборостроитель»').click();
    await dialog().getByRole('button', { name: 'Удалить клиента' }).click();
    await load('Николаев', '0 из 5');
    await button('Изменить менеджера').click();
    await choose(dialog(), 'Профиль обслуживания', 'Кредитование');
    await page.route('**/api/managers?*', async (route) => {
      await new Promise((resolve) => { setTimeout(resolve, 600); });
      await route.continue();
    });
    await button('Сохранить').click();
    await dialog().waitFor({ state: 'detached' });
    await page.getByLabel('Наименование и оргформа').fill(COMPANY);
    await page.locator('.head-profile', { hasText: 'Кредитование' }).waitFor();
    assert.equal(await page.getByLabel('Наименование и оргформа').inputValue(), COMPANY);
    assert.equal(await page.getByRole('combobox', { name: 'Требуемый профиль' }).innerText(), 'Кредитование');
  });

  test('удаление менеджера с клиентами: отмена и подтверждение', async () => {
    await manager('Федоров').click();
    await client('Уютный дом').waitFor();
    await button('Удалить менеджера').click();
    await dialog().getByText('Вместе с менеджером удалятся 3 клиента').waitFor();
    await button('Отмена').click();
    assert.equal(api.snapshot().managers.length, 6);
    await button('Удалить менеджера').click();
    await button('Удалить менеджера и 3 клиентов').click();
    await manager('Федоров').waitFor({ state: 'detached' });
    assert.deepEqual([api.snapshot().managers.length, api.snapshot().clients.length], [5, 16]);
    assert.deepEqual(api.integrity(), { foreignKeys: [], check: 'ok' });
  });

  test('поиск, фильтр, новый профиль прямо из формы, длинные строки', async () => {
    await page.getByLabel('Поиск менеджера или клиента').fill('уютный');
    await manager('Иванов').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.manager').count(), 1);
    await client('Уютный дом').waitFor();
    await page.getByLabel('Поиск менеджера или клиента').fill('нет такого');
    await button('Сбросить фильтр').click();
    await manager('Иванов').waitFor();
    await choose(page, 'Профиль в списке', 'Кредитование');
    await manager('Николаев').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.manager').count(), 2);

    await button('Новый менеджер').click();
    await dialog().getByLabel('ФИО').fill('Константинопольская-Преображенская Александра-Виктория Максимилиановна');
    await choose(dialog(), 'Профиль обслуживания', 'Новый профиль');
    const nested = page.locator('dialog.narrow');
    await nested.getByLabel('Название').fill('Банковские гарантии и сопровождение внешнеэкономических контрактов');
    await nested.getByRole('button', { name: 'Добавить профиль' }).click();
    await nested.waitFor({ state: 'detached' });
    await button('Добавить менеджера').click();
    await load('Константинопольская', '0 из 5');
    await addClient('ООО «Научно-производственное объединение по разработке и внедрению автоматизированных систем»');
    await client('Научно-производственное').waitFor();
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight]);
    assert.deepEqual([size[0], size[2]], [size[1], size[3]], 'лишней прокрутки нет');
  });

  test('ошибка загрузки и повтор, работа с клавиатуры', async () => {
    await page.route('**/api/managers/*/clients', (route) => route.abort());
    await manager('Сергеев').click();
    await page.getByRole('alert').filter({ hasText: 'Не удалось загрузить клиентов' }).waitFor();
    await page.unroute('**/api/managers/*/clients');
    await button('Повторить').click();
    await client('Городское такси').waitFor();
    await manager('Павлов').focus();
    await page.keyboard.press('Enter');
    await client('Текстиль').waitFor();
    const profile = page.getByRole('combobox', { name: 'Требуемый профиль' });
    await profile.focus();
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
    assert.equal(await profile.innerText(), 'Зарплатные проекты');
    await button('Изменить клиента: ООО «Текстиль»').focus();
    await page.keyboard.press('Enter');
    await dialog().waitFor();
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });
  });
});
