// Общие правила для строк и числительных: сервер и браузер сравнивают и склоняют одинаково.

/** Убирает крайние и повторные пробелы, регистр оставляет как ввели */
export const cleanText = (value) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Ключ сравнения. Регистр и вид кавычек не важны: ООО "Ромб" и ООО «РОМБ» это одно юрлицо */
export const textKey = (value) => cleanText(value).toLocaleLowerCase('ru').replace(/[«»„“”"]/gu, '"');

export function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export const clientsCount = (n) => `${n} ${plural(n, 'клиент', 'клиента', 'клиентов')}`;
export const managersCount = (n) => `${n} ${plural(n, 'менеджер', 'менеджера', 'менеджеров')}`;

/** Иванов Иван Иванович → Иванов И. И. */
export function shortName(fullName) {
  const [last, ...rest] = fullName.split(' ');
  return [last, ...rest.map((word) => `${word[0].toLocaleUpperCase('ru')}.`)].join(' ');
}
