// Менеджеры, профили и клиенты: правила задания и запросы к SQLite.
// Каждое изменение проверяет условия и пишет данные внутри одной транзакции.
import { config } from './config.js';
import { newId, transaction } from './db.js';
import { ApiError, notFound } from './errors.js';
import { clientsCount, plural, shortName, textKey } from '../shared/text.js';

const N = config.maxClientsPerManager;

const MANAGER_SQL = `
  SELECT m.id, m.full_name, m.profile_id, p.name AS profile_name, COUNT(c.id) AS client_count
  FROM managers m
  JOIN profiles p ON p.id = m.profile_id
  LEFT JOIN clients c ON c.manager_id = m.id`;

const CLIENT_SQL = `
  SELECT c.id, c.manager_id, c.name, c.profile_id, p.name AS profile_name
  FROM clients c JOIN profiles p ON p.id = c.profile_id`;

const toManager = (row) => ({
  id: row.id,
  fullName: row.full_name,
  profileId: row.profile_id,
  profileName: row.profile_name,
  clientCount: row.client_count,
  freeSlots: N - row.client_count,
});

const toClient = (row) => ({
  id: row.id, managerId: row.manager_id, name: row.name, profileId: row.profile_id, profileName: row.profile_name,
});

const byName = (field) => (a, b) => a[field].localeCompare(b[field], 'ru');

export function createStore(db) {
  const sql = {
    profiles: db.prepare(`SELECT p.id, p.name,
        (SELECT COUNT(*) FROM managers WHERE profile_id = p.id) AS manager_count,
        (SELECT COUNT(*) FROM clients WHERE profile_id = p.id) AS client_count
      FROM profiles p ORDER BY p.rowid`),
    profile: db.prepare('SELECT id, name FROM profiles WHERE id = ?'),
    profileByName: db.prepare('SELECT id, name FROM profiles WHERE name_key = ?'),
    addProfile: db.prepare('INSERT INTO profiles (id, name, name_key) VALUES (?, ?, ?)'),

    manager: db.prepare(`${MANAGER_SQL} WHERE m.id = ? GROUP BY m.id`),
    managers: db.prepare(`${MANAGER_SQL}
      WHERE (:profileId = '' OR m.profile_id = :profileId)
        AND (:search = '' OR instr(m.full_name_key, :search) > 0
          OR EXISTS (SELECT 1 FROM clients f WHERE f.manager_id = m.id AND instr(f.name_key, :search) > 0))
      GROUP BY m.id`),
    addManager: db.prepare('INSERT INTO managers (id, full_name, profile_id, full_name_key) VALUES (?, ?, ?, ?)'),
    updateManager: db.prepare('UPDATE managers SET full_name = ?, profile_id = ?, full_name_key = ? WHERE id = ?'),
    deleteManager: db.prepare('DELETE FROM managers WHERE id = ?'),

    client: db.prepare(`${CLIENT_SQL} WHERE c.id = ?`),
    clients: db.prepare(`${CLIENT_SQL} WHERE c.manager_id = ?`),
    sameClient: db.prepare(`${CLIENT_SQL} WHERE c.name_key = ? AND c.profile_id = ? AND c.id <> ?`),
    addClient: db.prepare('INSERT INTO clients (id, manager_id, name, profile_id, name_key) VALUES (?, ?, ?, ?, ?)'),
    updateClient: db.prepare('UPDATE clients SET manager_id = ?, name = ?, profile_id = ?, name_key = ? WHERE id = ?'),
    deleteClient: db.prepare('DELETE FROM clients WHERE id = ?'),
    deleteManagerClients: db.prepare('DELETE FROM clients WHERE manager_id = ?'),
  };

  const change = (action) => transaction(db, action);
  const getManager = (id) => {
    const row = sql.manager.get(id);
    if (!row) throw notFound('Менеджер не найден. Возможно, его уже удалили.');
    return toManager(row);
  };
  const getClient = (id) => {
    const row = sql.client.get(id);
    if (!row) throw notFound('Клиент не найден. Возможно, его уже удалили.');
    return toClient(row);
  };
  const getProfile = (id) => {
    const row = sql.profile.get(id);
    if (!row) throw new ApiError(400, 'INVALID', 'Выберите профиль из списка.', { field: 'profileId' });
    return row;
  };
  const findManagers = ({ profileId = '', search = '' } = {}) => sql.managers
    .all({ ':profileId': profileId, ':search': textKey(search) }).map(toManager).sort(byName('fullName'));

  // --- Профили ---

  function createProfile(name) {
    return change(() => {
      const same = sql.profileByName.get(textKey(name));
      if (same) throw new ApiError(409, 'DUPLICATE', `Профиль «${same.name}» уже есть в списке.`, { field: 'name' });
      const id = newId('P');
      sql.addProfile.run(id, name, textKey(name));
      return { id, name, managerCount: 0, clientCount: 0 };
    });
  }

  // --- Проверка условий обслуживания ---

  /** Менеджеры с нужным профилем и свободным местом, сначала наименее загруженные */
  function suitableManagers(profileId, exceptId) {
    return findManagers({ profileId })
      .filter((manager) => manager.id !== exceptId && manager.freeSlots > 0)
      .sort((a, b) => b.freeSlots - a.freeSlots)
      .map(({ id, fullName, freeSlots }) => ({ id, fullName, freeSlots }));
  }

  /**
   * Может ли менеджер вести клиента с таким профилем.
   * currentId: клиент, которого меняем. Себя самого он в загрузке не занимает.
   */
  function checkService(manager, profile, { currentId, field }) {
    const refuse = (code, reason) => {
      const suitable = suitableManagers(profile.id, manager.id);
      const advice = suitable.length
        ? ''
        : ` Свободных менеджеров с профилем «${profile.name}» нет.`;
      throw new ApiError(409, code, reason + advice, { field, details: { suitable } });
    };
    if (manager.profileId !== profile.id) {
      refuse('PROFILE_MISMATCH',
        `${shortName(manager.fullName)} ведёт профиль «${manager.profileName}», а клиенту нужен «${profile.name}».`);
    }
    const others = sql.clients.all(manager.id).filter((row) => row.id !== currentId).length;
    if (others >= N) {
      refuse('CLIENT_LIMIT', `${shortName(manager.fullName)} уже ведёт ${clientsCount(others)}. Больше ${N} на одного менеджера нельзя.`);
    }
  }

  function checkDuplicate(name, profile, currentId = '') {
    const same = sql.sameClient.get(textKey(name), profile.id, currentId);
    if (!same) return;
    const manager = getManager(same.manager_id);
    throw new ApiError(409, 'DUPLICATE',
      `${same.name} уже на обслуживании по профилю «${profile.name}», менеджер ${shortName(manager.fullName)}.`, { field: 'name' });
  }

  // --- Менеджеры ---

  function createManager({ fullName, profileId }) {
    return change(() => {
      const profile = getProfile(profileId);
      const id = newId('M');
      sql.addManager.run(id, fullName, profile.id, textKey(fullName));
      return getManager(id);
    });
  }

  function updateManager(id, patch) {
    return change(() => {
      const current = getManager(id);
      const fullName = patch.fullName ?? current.fullName;
      const profile = getProfile(patch.profileId ?? current.profileId);
      if (profile.id !== current.profileId && current.clientCount) {
        const n = current.clientCount;
        throw new ApiError(409, 'PROFILE_IN_USE',
          `Профиль сменить нельзя: ${clientsCount(n)} ${plural(n, 'обслуживается', 'обслуживаются', 'обслуживаются')} по профилю «${current.profileName}». `
          + `Сначала переведите ${plural(n, 'его', 'их', 'их')} другому менеджеру.`,
          { field: 'profileId', details: { clientCount: n } });
      }
      sql.updateManager.run(fullName, profile.id, textKey(fullName), id);
      return getManager(id);
    });
  }

  /** Удаление вместе с клиентами требует, чтобы руководитель подтвердил их точное число */
  function deleteManager(id, confirmedClients = 0) {
    return change(() => {
      const { clientCount: n } = getManager(id);
      if (n !== confirmedClients) {
        throw new ApiError(409, 'CONFIRM_CLIENTS', n
          ? `У менеджера ${clientsCount(n)}. Подтвердите удаление вместе с клиентами.`
          : 'Клиентов у менеджера больше нет. Проверьте и повторите удаление.', { details: { clientCount: n } });
      }
      sql.deleteManagerClients.run(id);
      sql.deleteManager.run(id);
      return { deletedClients: n };
    });
  }

  // --- Клиенты ---

  function listClients(managerId) {
    getManager(managerId);
    return sql.clients.all(managerId).map(toClient).sort(byName('name'));
  }

  function addClient(managerId, { name, profileId }) {
    return change(() => {
      const manager = getManager(managerId);
      const profile = getProfile(profileId);
      checkDuplicate(name, profile);
      checkService(manager, profile, { field: manager.profileId === profile.id ? 'name' : 'profileId' });
      const id = newId('C');
      sql.addClient.run(id, manager.id, name, profile.id, textKey(name));
      return { client: getClient(id), manager: getManager(manager.id) };
    });
  }

  /** Меняет наименование, профиль и менеджера. Условия проверяются для итогового состояния */
  function updateClient(id, patch) {
    return change(() => {
      const current = getClient(id);
      const manager = getManager(patch.managerId ?? current.managerId);
      const profile = getProfile(patch.profileId ?? current.profileId);
      const name = patch.name ?? current.name;
      checkDuplicate(name, profile, id);
      checkService(manager, profile, { currentId: id, field: manager.id === current.managerId ? 'profileId' : 'managerId' });
      sql.updateClient.run(manager.id, name, profile.id, textKey(name), id);
      return { client: getClient(id), from: getManager(current.managerId), manager: getManager(manager.id) };
    });
  }

  function deleteClient(id) {
    return change(() => {
      const client = getClient(id);
      sql.deleteClient.run(id);
      return { manager: getManager(client.managerId) };
    });
  }

  return {
    listProfiles: () => sql.profiles.all().map((row) => ({
      id: row.id, name: row.name, managerCount: row.manager_count, clientCount: row.client_count,
    })),
    createProfile,
    listManagers: findManagers, getManager, createManager, updateManager, deleteManager,
    listClients, addClient, getClient, updateClient, deleteClient,
    /** Кому можно предложить перевод: другие менеджеры с тем же профилем, в том числе занятые */
    transferOptions(id) {
      const client = getClient(id);
      return findManagers({ profileId: client.profileId }).filter((manager) => manager.id !== client.managerId);
    },
  };
}
