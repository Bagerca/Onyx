/* ============================================================
   ONYX · i18n-ядро. Контракт: t(key, params), plural(key, n).
   Fallback-цепочка: активная локаль → ru → сам ключ (виден в UI
   и логируется, чтобы дырки перевода были заметны).
   ============================================================ */
import ru from '../i18n/ru.js';

const locales = { ru };           // TODO: Future Enhancement — en.js и др. одной записью
const names = { ru: 'lang.ru' };
let current = 'ru';
let pluralRules = new Intl.PluralRules('ru');

export function setLocale(id) {
  if (!locales[id]) { console.warn(`[i18n] неизвестная локаль: ${id}`); return false; }
  current = id;
  pluralRules = new Intl.PluralRules(id);
  document.documentElement.lang = id;
  console.log(`[i18n] локаль: ${id}`);
  return true;
}
export function getLocale() { return current; }
export function localeList() { return Object.keys(locales).map(id => ({ id, nameKey: names[id] || id })); }

function lookup(key) {
  return (locales[current] && locales[current][key]) ?? locales.ru[key];
}
function interpolate(str, params) {
  return str.replace(/\{(\w+)\}/g, (m, k) => (params && params[k] != null ? String(params[k]) : m));
}
export function t(key, params) {
  const v = lookup(key);
  if (v == null) { console.warn(`[i18n] нет ключа: ${key}`); return key; }
  if (typeof v === 'object') return v.other ?? key;
  return interpolate(v, params);
}
export function plural(key, n) {
  const v = lookup(key);
  if (!v || typeof v !== 'object') return t(key);
  const form = v[pluralRules.select(n)] ?? v.other ?? '';
  return interpolate(form, { n });
}
export function fmtNum(n) { return new Intl.NumberFormat(current).format(n); }