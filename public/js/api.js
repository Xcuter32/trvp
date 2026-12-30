export class RequestError extends Error {
  constructor(message, { code = 'NETWORK', field, details } = {}) {
    super(message);
    Object.assign(this, { code, field, details });
  }
}

async function request(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError('Нет связи с сервером. Проверьте, что он запущен, и повторите.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(data?.error?.message ?? 'Сервер ответил с ошибкой. Повторите запрос.', data?.error);
  }
  return data;
}

const e = encodeURIComponent;
export const api = {
  config: () => request('GET', '/config'),
  profiles: () => request('GET', '/profiles'),
  createProfile: (data) => request('POST', '/profiles', data),
  managers: (filter) => request('GET', `/managers?${new URLSearchParams(filter)}`),
  manager: (id) => request('GET', `/managers/${e(id)}`),
  createManager: (data) => request('POST', '/managers', data),
  updateManager: (id, data) => request('PATCH', `/managers/${e(id)}`, data),
  deleteManager: (id, clients) => request('DELETE', `/managers/${e(id)}?confirmClients=${clients}`),
  clients: (managerId) => request('GET', `/managers/${e(managerId)}/clients`),
  addClient: (managerId, data) => request('POST', `/managers/${e(managerId)}/clients`, data),
  updateClient: (id, data) => request('PATCH', `/clients/${e(id)}`, data),
  deleteClient: (id) => request('DELETE', `/clients/${e(id)}`),
  transferOptions: (id) => request('GET', `/clients/${e(id)}/transfer-options`),
};
