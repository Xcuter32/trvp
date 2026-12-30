// REST-like API и раздача клиента с одного адреса.
import path from 'node:path';
import express from 'express';
import { config, ROOT } from './config.js';
import { ApiError, invalid } from './errors.js';
import { createStore } from './store.js';
import * as check from './validate.js';

/** Читает известные поля. При partial отсутствующие поля пропускаются */
function readBody(body, fields, { partial = false, currentId } = {}) {
  check.objectBody(body);
  check.rejectId(body, currentId);
  const input = {};
  for (const [field, parse] of Object.entries(fields)) {
    if (!partial || body[field] !== undefined) input[field] = parse(body[field]);
  }
  return input;
}

const MANAGER = { fullName: check.fullName, profileId: check.profileId };
const CLIENT = { name: check.clientName, profileId: check.profileId };

export function createApp(db) {
  const store = createStore(db);
  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use(express.json({ limit: '20kb' }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  api.get('/config', (req, res) => res.json(config));

  api.get('/profiles', (req, res) => res.json(store.listProfiles()));
  api.post('/profiles', (req, res) => {
    const { name } = readBody(req.body, { name: check.profileName });
    res.status(201).json(store.createProfile(name));
  });

  api.get('/managers', (req, res) => {
    const text = (value) => (typeof value === 'string' ? value : '');
    res.json(store.listManagers({ profileId: text(req.query.profileId), search: text(req.query.search) }));
  });
  api.post('/managers', (req, res) => {
    const manager = store.createManager(readBody(req.body, MANAGER));
    res.status(201).location(`/api/managers/${manager.id}`).json(manager);
  });
  api.get('/managers/:id', (req, res) => res.json(store.getManager(req.params.id)));
  api.patch('/managers/:id', (req, res) => {
    const { id } = req.params;
    res.json(store.updateManager(id, readBody(req.body, MANAGER, { partial: true, currentId: id })));
  });
  api.delete('/managers/:id', (req, res) => {
    const confirmed = req.query.confirmClients ?? '0';
    if (!/^\d{1,6}$/.test(confirmed)) throw invalid('confirmClients', 'Укажите число клиентов.');
    res.json(store.deleteManager(req.params.id, Number(confirmed)));
  });

  api.get('/managers/:id/clients', (req, res) => res.json(store.listClients(req.params.id)));
  api.post('/managers/:id/clients', (req, res) => {
    const result = store.addClient(req.params.id, readBody(req.body, CLIENT));
    res.status(201).location(`/api/clients/${result.client.id}`).json(result);
  });

  api.get('/clients/:id', (req, res) => res.json(store.getClient(req.params.id)));
  api.patch('/clients/:id', (req, res) => {
    const { id } = req.params;
    const fields = { ...CLIENT, managerId: check.managerId };
    res.json(store.updateClient(id, readBody(req.body, fields, { partial: true, currentId: id })));
  });
  api.delete('/clients/:id', (req, res) => res.json(store.deleteClient(req.params.id)));
  api.get('/clients/:id/transfer-options', (req, res) => res.json(store.transferOptions(req.params.id)));

  api.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Такого адреса в API нет.' } });
  });
  // Express отличает обработчик ошибок по четырём аргументам.
  api.use((error, req, res, _next) => {
    if (error instanceof ApiError) {
      const { status, code, message, field, details } = error;
      return res.status(status).json({ error: { code, message, field, details } });
    }
    if (error.type?.startsWith('entity.') || error.type?.startsWith('encoding.')) {
      return res.status(400).json({ error: { code: 'INVALID', message: 'Тело запроса не удалось прочитать как JSON.' } });
    }
    console.error(error);
    return res.status(500).json({ error: { code: 'INTERNAL', message: 'Сервер не смог выполнить запрос. Данные не изменены.' } });
  });

  app.use('/api', api);
  app.use('/shared', express.static(path.join(ROOT, 'shared')));
  app.use(express.static(path.join(ROOT, 'public')));
  return app;
}
