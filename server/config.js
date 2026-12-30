// Параметры отдела задаются один раз здесь. Клиент получает их через GET /api/config.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = Object.freeze({
  /** N: сколько юрлиц может вести один менеджер */
  maxClientsPerManager: 5,
  maxTextLength: 160,
});

export const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'bank.db');
