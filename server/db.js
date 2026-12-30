// Открытие файла SQLite, создание схемы и однократное заполнение.
import { randomInt } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MANAGERS, PROFILES } from './seed.js';
import { cleanText, textKey } from '../shared/text.js';

const SCHEMA_VERSION = 1;

/** Строковый ID вида M-7781-2046. Создаёт только сервер */
export function newId(prefix) {
  const part = () => String(randomInt(10_000)).padStart(4, '0');
  return `${prefix}-${part()}-${part()}`;
}

/** BEGIN IMMEDIATE сразу берёт блокировку записи: проверка и запись неделимы даже для двух процессов */
export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* транзакция уже закрыта самой SQLite */ }
    throw error;
  }
}

function seedProfiles(db) {
  const add = db.prepare('INSERT INTO profiles (id, name, name_key) VALUES (?, ?, ?)');
  for (const name of PROFILES) add.run(newId('P'), name, textKey(name));
}

function seedDepartment(db) {
  const profile = db.prepare('SELECT id FROM profiles WHERE name_key = ?');
  const addManager = db.prepare('INSERT INTO managers (id, full_name, profile_id, full_name_key) VALUES (?, ?, ?, ?)');
  const addClient = db.prepare('INSERT INTO clients (id, manager_id, name, profile_id, name_key) VALUES (?, ?, ?, ?, ?)');
  for (const [fullName, profileName, clients] of MANAGERS) {
    const managerId = newId('M');
    const profileId = profile.get(textKey(profileName)).id;
    addManager.run(managerId, cleanText(fullName), profileId, textKey(fullName));
    for (const name of clients) addClient.run(newId('C'), managerId, cleanText(name), profileId, textKey(name));
  }
}

/**
 * @param {string} file путь к файлу базы
 * @param {{ seed?: boolean }} options seed: добавить в новую базу менеджеров и клиентов. Профили есть всегда
 */
export function openDatabase(file, { seed = true } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');

  transaction(db, () => {
    // Версия схемы хранится в самом файле, поэтому повторный запуск данные не трогает.
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version === SCHEMA_VERSION) return;
    if (version !== 0) throw new Error(`Неизвестная версия базы ${version}: ${file}`);
    db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    seedProfiles(db);
    if (seed) seedDepartment(db);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
  return db;
}
