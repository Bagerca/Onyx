// scripts/shaders-build.mjs
/* ============================================================
ONYX · Сборка реестра шейдеров перехода обложки из папок-исходников.
Запуск: npm run shaders:build   ·   проверка: npm run shaders:check
Входит в npm run sync — правка shaders/<id>/ доезжает до APK сама.

ИСТОЧНИК ПРАВДЫ — shaders/ (паттерн icons/):
· shaders/<id>/fragment.glsl — тело эффекта (main + свои хелперы);
· shaders/<id>/meta.json     — labelKey/descKey/icon/duration;
· shaders/manifest.json      — порядок ключей (стабильный diff).

РЕЗУЛЬТАТ — js/components/shaderTransition/effects.js: генерируемый
ОДИН runtime-модуль (без бандлера N импортов = N запросов в WebView —
тот же аргумент, что у реестра иконок). Скелет — core.js рядом
(преамбула GLSL + контракт + фабрика реестра), пишется руками.

Валидация ДО записи: id-идентификатор (не 'none'/зарезервированные),
поля meta и диапазон duration из core.js, наличие void main(),
запрет #version/uniform в теле (их владеет преамбула), баланс скобок,
существование i18n-ключей (warn, словарь может отстать).
--check сравнивает побайтово и НЕ пишет файл (страховка от рассинхрона).
Вывод ДЕТЕРМИНИРОВАН (без дат/случайностей) — иначе --check бессмыслен.

БЕЗОПАСНОСТЬ SYNC: нет папки shaders/ или в ней нет эффектов →
скрипт ничего не пишет и выходит с кодом 0 (как icons-build).
============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const DIR = path.join(root, 'shaders');
const MANIFEST = path.join(DIR, 'manifest.json');
const OUT = path.join(root, 'js', 'components', 'shaderTransition', 'effects.js');
const CORE = path.join(root, 'js', 'components', 'shaderTransition', 'core.js');
const RU = path.join(root, 'js', 'i18n', 'ru.js');
const CHECK = process.argv.includes('--check');
const RESERVED = new Set(['none', 'default', '__proto__', 'constructor', 'prototype']);

function fail(msg) { console.error('[shaders-build] ' + msg); process.exit(1); }

function readOrder() {
  try {
    const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    if (m && Array.isArray(m.order)) return m.order.filter(n => typeof n === 'string');
  } catch (_) { /* манифеста нет — соберём по алфавиту */ }
  return [];
}

/* Комментарии долой: проверки идут по коду, а не по тексту заметок. */
const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

function balanced(src) {
  const open = { '{': '}', '(': ')', '[': ']' };
  const stack = [];
  for (const ch of src) {
    if (open[ch]) stack.push(open[ch]);
    else if (ch === '}' || ch === ')' || ch === ']') {
      if (stack.pop() !== ch) return false;
    }
  }
  return stack.length === 0;
}

function fragmentErrors(src) {
  const code = stripComments(src);
  const errs = [];
  if (!/void\s+main\s*\(/.test(code)) errs.push('нет void main()');
  if (/#version/.test(code)) errs.push('#version запрещён: WebGL1, GLSL ES 1.00');
  if (/\buniform\b/.test(code)) errs.push('uniform объявляет преамбула core.js — в теле их быть не должно');
  if (!balanced(code)) errs.push('несбалансированные скобки');
  return errs;
}

/* Строковый литерал JS в одинарных кавычках (мета-поля). */
const jsStr = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n') + "'";
/* Тело — template literal: многострочно, читаемо, экранирование полное. */
const tplStr = s => '`' + String(s).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`';

function emit(names, data) {
  const lines = [
    '// js/components/shaderTransition/effects.js',
    '/* ============================================================',
    'ONYX · Shader Image Transition · РЕЕСТР ЭФФЕКТОВ.',
    'СГЕНЕРИРОВАНО scripts/shaders-build.mjs — ВРУЧНУЮ НЕ РЕДАКТИРОВАТЬ.',
    'Источник правды: shaders/<id>/fragment.glsl + shaders/<id>/meta.json,',
    'порядок — shaders/manifest.json. Скелет (преамбула GLSL, контракт',
    'эффекта, фабрика реестра) — shaderTransition/core.js, пишется руками.',
    'Правка эффекта: shaders/<id>/ → npm run shaders:build.',
    'Новый эффект: папка с двумя файлами → сборка; движок, карточка',
    'настроек и персист подхватывают его сами (реестр любой длины).',
    'Проверка синхронности: npm run shaders:check.',
    '============================================================ */',
    "import { VERT, FRAG_HEAD, DEFAULT_EFFECT, NO_EFFECT, createRegistry } from './core.js';",
    '',
  ];
  for (const id of names) {
    const { body } = data.get(id);
    lines.push('/* --- ' + id + ' --- */');
    lines.push('const ' + id.toUpperCase() + '_BODY = ' + tplStr(body) + ';');
    lines.push('');
  }
  lines.push('export const SHADER_EFFECTS = {');
  for (const id of names) {
    const m = data.get(id).meta;
    lines.push('  ' + id + ': { labelKey: ' + jsStr(m.labelKey) + ', descKey: ' + jsStr(m.descKey) +
      ', icon: ' + jsStr(m.icon) + ', duration: ' + Number(m.duration) +
      ', fragment: ' + id.toUpperCase() + '_BODY },');
  }
  lines.push('};');
  lines.push('');
  lines.push('/* Привязка к скелету: контракт lookup-функций прежний (1:1). */');
  lines.push('const registry = createRegistry(SHADER_EFFECTS);');
  lines.push('export const effectMeta = registry.effectMeta;');
  lines.push('export const selectableEffects = registry.selectableEffects;');
  lines.push('export const isSelectable = registry.isSelectable;');
  lines.push('');
  lines.push('export { VERT, FRAG_HEAD, DEFAULT_EFFECT, NO_EFFECT };');
  lines.push('');
  lines.push('export default {');
  lines.push('  DEFAULT_EFFECT, NO_EFFECT, VERT, FRAG_HEAD, SHADER_EFFECTS,');
  lines.push('  effectMeta, selectableEffects, isSelectable,');
  lines.push('};');
  return lines.join('\n') + '\n';
}

async function main() {
  if (!fs.existsSync(DIR)) {
    console.warn('[shaders-build] папки shaders/ нет — effects.js оставлен как есть');
    return;
  }
  let core;
  try { core = await import(pathToFileURL(CORE).href); }
  catch (e) { fail('не загружен скелет core.js: ' + (e && e.message)); return; }

  const folders = fs.readdirSync(DIR, { withFileTypes: true })
    .filter(e => e.isDirectory()).map(e => e.name);
  if (!folders.length) {
    console.warn('[shaders-build] в shaders/ нет папок эффектов — effects.js оставлен как есть');
    return;
  }

  const data = new Map();
  for (const id of folders) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(id) || RESERVED.has(id)) fail('негодное имя эффекта: ' + id);
    const dir = path.join(DIR, id);
    const errs = [];
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); }
    catch (e) { errs.push('meta.json не прочитан: ' + (e && e.message)); }
    if (meta && typeof meta === 'object') {
      if (typeof meta.labelKey !== 'string' || !meta.labelKey) errs.push('meta.labelKey обязателен');
      if (typeof meta.descKey !== 'string' || !meta.descKey) errs.push('meta.descKey обязателен');
      if (typeof meta.icon !== 'string' || !meta.icon) errs.push('meta.icon обязателен');
      const d = Number(meta.duration);
      if (!Number.isFinite(d) || d < core.DURATION_MIN || d > core.DURATION_MAX) {
        errs.push('meta.duration вне ' + core.DURATION_MIN + '…' + core.DURATION_MAX);
      }
    } else if (!errs.length) {
      errs.push('meta.json должен быть объектом');
    }
    let body = '';
    try { body = fs.readFileSync(path.join(dir, 'fragment.glsl'), 'utf8').trim(); }
    catch (e) { errs.push('fragment.glsl не прочитан: ' + (e && e.message)); }
    if (body) errs.push(...fragmentErrors(body));
    if (errs.length) fail(id + ': ' + errs.join('; '));
    if (/\bprecision\b/.test(stripComments(body))) {
      console.warn('[shaders-build] ' + id + ': precision в теле — преамбула уже объявляет mediump');
    }
    data.set(id, { meta, body });
  }

  const order = readOrder();
  const names = [
    ...order.filter(n => data.has(n)),
    ...[...data.keys()].filter(n => !order.includes(n)).sort(),
  ];
  const missing = order.filter(n => !data.has(n));
  if (missing.length) console.warn('[shaders-build] в манифесте есть имена без папки (пропущены):', missing.join(', '));
  const added = names.filter(n => !order.includes(n));
  if (added.length) console.log('[shaders-build] новые эффекты дописаны в конец:', added.join(', '));

  /* i18n-ключи: предупреждение, не отказ (словарь может отстать). */
  try {
    const ru = (await import(pathToFileURL(RU).href)).default || {};
    for (const id of names) {
      const m = data.get(id).meta;
      for (const k of [m.labelKey, m.descKey]) {
        if (!(k in ru)) console.warn('[shaders-build] нет ключа i18n:', k, '(эффект ' + id + ')');
      }
    }
  } catch (_) { /* словарь не прочитан — не критично */ }

  const content = emit(names, data);
  if (CHECK) {
    let cur = '';
    try { cur = fs.readFileSync(OUT, 'utf8'); } catch (_) { cur = ''; }
    if (cur === content) {
      console.log('[shaders-build] синхронно: ' + names.length + ' эффектов');
      return;
    }
    fail('РАССИНХРОН: js/components/shaderTransition/effects.js не совпадает с shaders/. Выполните: npm run shaders:build');
    return;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, content, 'utf8');
  console.log('[shaders-build] effects.js собран: ' + names.length + ' эффектов (' + names.join(', ') + ')');
}

main().catch(e => fail((e && e.message) || String(e)));