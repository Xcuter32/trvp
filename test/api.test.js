// Проверки API на настоящем файле SQLite. Для каждого отказа сравниваем строки базы до и после.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startServer } from './helpers.js';
import { ROOT } from '../server/config.js';

const PERSON = 'Семенов Семен Семенович';
let api;
let credit;
let property;

before(async () => { api = await startServer(); });
after(async () => { await api.stop(); });
beforeEach(async () => {
  api.db.exec('DELETE FROM clients; DELETE FROM managers;');
  [credit, property] = (await api.get('/profiles')).body;
});

async function ok(request) {
  const result = await request;
  assert.ok(result.status < 300, JSON.stringify(result.body));
  return result.body;
}
const manager = (fullName = PERSON, profile = credit) => ok(api.post('/managers', { fullName, profileId: profile.id }));
const client = async (owner, name, profile = credit) =>
  (await ok(api.post(`/managers/${owner.id}/clients`, { name, profileId: profile.id }))).client;
async function load(owner, count, profile = credit) {
  for (let i = 1; i <= count; i += 1) await client(owner, `ООО «${owner.id} № ${i}»`, profile);
}
const free = async (owner) => (await ok(api.get(`/managers/${owner.id}`))).freeSlots;

async function refused(request, status, code, message) {
  const snapshot = api.snapshot();
  const result = await request();
  assert.equal(result.status, status, JSON.stringify(result.body));
  assert.equal(result.body.error.code, code);
  if (message) assert.match(result.body.error.message, message);
  assert.deepEqual(api.snapshot(), snapshot, 'после отказа база изменилась');
  return result.body.error;
}

describe('профили', () => {
  test('перечень задан изначально и дополняется, повтор отклонён', async () => {
    assert.ok((await ok(api.get('/profiles'))).length >= 5);
    const added = await ok(api.post('/profiles', { name: '  Торговый   эквайринг ' }));
    assert.equal(added.name, 'Торговый эквайринг');
    assert.equal((await ok(api.get('/profiles'))).at(-1).id, added.id);
    await refused(() => api.post('/profiles', { name: 'торговый ЭКВАЙРИНГ' }), 409, 'DUPLICATE', /уже есть/);
    await refused(() => api.post('/profiles', { name: '  ' }), 400, 'INVALID');
    assert.equal((await manager(PERSON, added)).profileName, 'Торговый эквайринг');
  });
});

describe('менеджеры', () => {
  test('создание и изменение, ID подменить нельзя', async () => {
    const created = await manager(`  ${PERSON.replace(' ', '   ')} `);
    assert.equal(created.fullName, PERSON);
    assert.match(created.id, /^M-\d{4}-\d{4}$/);
    const changed = await ok(api.patch(`/managers/${created.id}`, { fullName: 'Семенова Анна Семеновна', profileId: property.id }));
    assert.deepEqual(changed, { ...created, fullName: 'Семенова Анна Семеновна', profileId: property.id, profileName: property.name });
    await refused(() => api.patch(`/managers/${created.id}`, { id: 'M-1' }), 400, 'ID_READONLY');
    await refused(() => api.post('/managers', { id: 'M-1', fullName: PERSON, profileId: credit.id }), 400, 'ID_READONLY');
    assert.throws(() => api.db.exec("UPDATE managers SET id = 'M-1'"), /менять нельзя/);
  });

  test('пустое ФИО и чужой профиль отклонены', async () => {
    for (const body of [{ fullName: ' ', profileId: credit.id }, { profileId: credit.id }, { fullName: 7, profileId: credit.id },
      { fullName: PERSON }, { fullName: PERSON, profileId: 'P-net' }, { fullName: 'Я'.repeat(161), profileId: credit.id }]) {
      await refused(() => api.post('/managers', body), 400, 'INVALID');
    }
  });

  test('профиль менеджера с клиентами сменить нельзя, ФИО можно', async () => {
    const owner = await manager();
    await load(owner, 2);
    await refused(() => api.patch(`/managers/${owner.id}`, { profileId: property.id }), 409, 'PROFILE_IN_USE',
      /2 клиента обслуживаются по профилю «Кредитование»/);
    await ok(api.patch(`/managers/${owner.id}`, { fullName: 'Семенов С. С.', profileId: credit.id }));
  });

  test('удаление с клиентами требует точного числа', async () => {
    const owner = await manager();
    await load(owner, 3);
    const error = await refused(() => api.del(`/managers/${owner.id}`), 409, 'CONFIRM_CLIENTS', /3 клиента/);
    assert.equal(error.details.clientCount, 3);
    await refused(() => api.del(`/managers/${owner.id}?confirmClients=2`), 409, 'CONFIRM_CLIENTS');
    await refused(() => api.del(`/managers/${owner.id}?confirmClients=x`), 400, 'INVALID');
    assert.throws(() => api.db.exec('DELETE FROM managers'), /FOREIGN KEY/);
    assert.deepEqual(await ok(api.del(`/managers/${owner.id}?confirmClients=3`)), { deletedClients: 3 });
    const { managers, clients } = api.snapshot();
    assert.deepEqual([managers, clients], [[], []]);
    assert.deepEqual(api.integrity(), { foreignKeys: [], check: 'ok' });
    assert.equal((await api.del(`/managers/${owner.id}`)).status, 404);
  });

  test('фильтр по профилю и поиск по ФИО или клиенту', async () => {
    const owner = await manager();
    const other = await manager('Федоров Федор Федорович', property);
    await client(other, 'ООО «Уютный дом»', property);
    const ids = async (query) => (await ok(api.get(`/managers?${new URLSearchParams(query)}`))).map((m) => m.id);
    assert.deepEqual(await ids({}), [owner.id, other.id]);
    assert.deepEqual(await ids({ profileId: credit.id }), [owner.id]);
    assert.deepEqual(await ids({ search: 'СЕМЕНОВ' }), [owner.id]);
    assert.deepEqual(await ids({ search: 'уютный' }), [other.id]);
    assert.deepEqual(await ids({ search: 'уютный', profileId: credit.id }), []);
  });
});

describe('клиенты', () => {
  test('пять клиентов проходят, шестой отклонён', async () => {
    const owner = await manager();
    await load(owner, 5);
    assert.equal(await free(owner), 0);
    const error = await refused(() => api.post(`/managers/${owner.id}/clients`, { name: 'ООО «Шестой»', profileId: credit.id }),
      409, 'CLIENT_LIMIT', /Семенов С\. С\. уже ведёт 5 клиентов.*Свободных менеджеров/);
    assert.deepEqual(error.details.suitable, []);
  });

  test('чужой профиль отклонён, подсказаны подходящие менеджеры', async () => {
    const owner = await manager();
    const busy = await manager('Занятая Анна', property);
    const spare = await manager('Свободная Ольга Ивановна', property);
    await load(busy, 5, property);
    const error = await refused(() => api.post(`/managers/${owner.id}/clients`, { name: 'ООО «Склад»', profileId: property.id }),
      409, 'PROFILE_MISMATCH');
    assert.equal(error.message, 'Семенов С. С. ведёт профиль «Кредитование», а клиенту нужен «Страхование имущества».');
    assert.equal(error.field, 'profileId');
    assert.deepEqual(error.details.suitable, [{ id: spare.id, fullName: spare.fullName, freeSlots: 5 }]);
  });

  test('пустое наименование, неизвестный профиль, чужой ID', async () => {
    const owner = await manager();
    const saved = await client(owner, 'ООО «Ромб»');
    const add = (body) => () => api.post(`/managers/${owner.id}/clients`, body);
    await refused(add({ name: '  ', profileId: credit.id }), 400, 'INVALID', /наименование/);
    await refused(add({ name: 'ООО «А»' }), 400, 'INVALID', /профиль/);
    await refused(add({ name: 'ООО «А»', profileId: 'P-net' }), 400, 'INVALID');
    await refused(add({ id: 'C-1', name: 'ООО «А»', profileId: credit.id }), 400, 'ID_READONLY');
    await refused(() => api.patch(`/clients/${saved.id}`, { id: 'C-1' }), 400, 'ID_READONLY');
    assert.throws(() => api.db.exec("UPDATE clients SET id = 'C-1'"), /менять нельзя/);
  });

  test('одно юрлицо по одному профилю второй раз не добавить, по другому можно', async () => {
    const owner = await manager();
    const other = await manager('Федоров Федор Федорович', property);
    await client(owner, 'ООО «Ромб»');
    await refused(() => api.post(`/managers/${owner.id}/clients`, { name: 'ооо "РОМБ"', profileId: credit.id }), 409, 'DUPLICATE', /Семенов С\. С\./);
    await client(other, 'ООО «Ромб»', property);
  });

  test('изменение: наименование можно, профиль без перевода нельзя, вместе с переводом можно', async () => {
    const owner = await manager();
    const other = await manager('Федоров Федор Федорович', property);
    await load(owner, 4);
    const saved = await client(owner, 'ООО «Ромб»');
    const renamed = await ok(api.patch(`/clients/${saved.id}`, { name: 'АО «Ромб»', profileId: credit.id }));
    assert.deepEqual(renamed.client, { ...saved, name: 'АО «Ромб»' }, 'полная загрузка не мешает менять своего клиента');
    const error = await refused(() => api.patch(`/clients/${saved.id}`, { profileId: property.id }), 409, 'PROFILE_MISMATCH');
    assert.deepEqual(error.details.suitable.map((m) => m.id), [other.id]);
    const moved = await ok(api.patch(`/clients/${saved.id}`, { profileId: property.id, managerId: other.id }));
    assert.equal(moved.client.id, saved.id);
    assert.equal(moved.client.managerId, other.id);
    assert.deepEqual([moved.from.freeSlots, moved.manager.freeSlots], [1, 4]);
  });
});

describe('перевод', () => {
  test('другой профиль и полная загрузка: отказы без потери клиента, затем перевод с тем же ID', async () => {
    const owner = await manager();
    const full = await manager('Петров Петр Петрович');
    const spare = await manager('Иванов Иван Иванович');
    const alien = await manager('Федоров Федор Федорович', property);
    await load(full, 5);
    await load(spare, 4);
    const saved = await client(owner, 'ООО «Ромб»');
    const move = (managerId) => () => api.patch(`/clients/${saved.id}`, { managerId });
    await refused(move(alien.id), 409, 'PROFILE_MISMATCH');
    const error = await refused(move(full.id), 409, 'CLIENT_LIMIT', /Петров П\. П\. уже ведёт 5 клиентов/);
    assert.equal(error.field, 'managerId');
    await refused(move('M-net'), 404, 'NOT_FOUND');
    const options = await ok(api.get(`/clients/${saved.id}/transfer-options`));
    assert.deepEqual(options.map((m) => [m.id, m.freeSlots]), [[spare.id, 1], [full.id, 0]]);
    const moved = await ok(api.patch(`/clients/${saved.id}`, { managerId: spare.id }));
    assert.deepEqual(moved.client, { ...saved, managerId: spare.id });
    assert.deepEqual([await free(owner), await free(spare)], [5, 0]);
    await ok(api.del(`/clients/${saved.id}`));
    assert.equal(await free(spare), 1);
    assert.equal((await api.del(`/clients/${saved.id}`)).status, 404);
  });

  test('неверный JSON и неизвестный адрес', async () => {
    const response = await fetch(`${api.url}/api/managers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    assert.equal(response.status, 400);
    assert.equal((await api.post('/managers', [])).status, 400);
    assert.equal((await api.get('/net')).status, 404);
  });
});

describe('процессы', () => {
  /** Настоящий сервер отдельным процессом, как при npm start */
  async function spawnServer(dbFile) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server/index.js')],
      { env: { ...process.env, DB_PATH: dbFile, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
    await once(child.stdout, 'data');
    return {
      url: `http://localhost:${port}/api`,
      async stop() { const exit = once(child, 'exit'); child.kill('SIGTERM'); await exit; },
    };
  }

  test('два сервера на одном файле: последнее место достаётся одному запросу', async () => {
    const owner = await manager();
    await load(owner, 4);
    const servers = await Promise.all([spawnServer(api.dbFile), spawnServer(api.dbFile)]);
    try {
      for (let round = 0; round < 10; round += 1) {
        const statuses = (await Promise.all(servers.map((server, i) => fetch(`${server.url}/managers/${owner.id}/clients`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: `Последний ${i}`, profileId: credit.id }),
        })))).map((response) => response.status).sort();
        assert.deepEqual(statuses, [201, 409]);
        assert.equal(await free(owner), 0);
        api.db.exec("DELETE FROM clients WHERE name LIKE 'Последний%'");
      }
    } finally {
      await Promise.all(servers.map((server) => server.stop()));
    }
  });

  test('данные переживают перезапуск, начальные данные добавляются один раз', async () => {
    const seeded = await startServer({ seed: true });
    try {
      const list = (await seeded.get('/managers')).body;
      assert.deepEqual(list.map((m) => m.clientCount), [4, 1, 4, 5, 2, 3]);
      await seeded.del(`/managers/${list[5].id}?confirmClients=3`);
      const saved = seeded.snapshot();
      const again = await spawnServer(seeded.dbFile);
      assert.equal((await (await fetch(`${again.url}/managers`)).json()).length, 5);
      await again.stop();
      assert.deepEqual(seeded.snapshot(), saved);
      assert.deepEqual(seeded.integrity(), { foreignKeys: [], check: 'ok' });
    } finally {
      await seeded.stop();
    }
  });
});
