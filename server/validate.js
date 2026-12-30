// Разбор тела запроса. Сервер не полагается на проверки в браузере.
import { config } from './config.js';
import { ApiError, invalid } from './errors.js';
import { cleanText } from '../shared/text.js';

export function objectBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'INVALID', 'Ожидается JSON-объект.');
  }
  return body;
}

/** ID назначает сервер. Чужое значение в теле запроса отклоняем целиком */
export function rejectId(body, currentId) {
  if (body.id !== undefined && body.id !== currentId) {
    throw new ApiError(400, 'ID_READONLY', 'ID назначает сервер, изменить его нельзя.', { field: 'id' });
  }
}

function text(value, field, emptyMessage) {
  if (typeof value !== 'string' || !cleanText(value)) throw invalid(field, emptyMessage);
  const clean = cleanText(value);
  if (clean.length > config.maxTextLength) {
    throw invalid(field, `Не больше ${config.maxTextLength} символов.`);
  }
  return clean;
}

function reference(value, field, message) {
  if (typeof value !== 'string' || !value) throw invalid(field, message);
  return value;
}

export const fullName = (value) => text(value, 'fullName', 'Укажите ФИО менеджера.');
export const profileName = (value) => text(value, 'name', 'Укажите название профиля.');
export const clientName = (value) => text(value, 'name', 'Укажите наименование и оргформу.');
export const profileId = (value) => reference(value, 'profileId', 'Выберите профиль из списка.');
export const managerId = (value) => reference(value, 'managerId', 'Выберите менеджера.');
