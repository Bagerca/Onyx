/* ============================================================
ONYX · Отчёт о РЕАЛЬНОЙ причине падения Gradle + вердикт для CI.

ЗАЧЕМ: `./gradlew --stacktrace` печатает тысячи строк внутреннего
стека, и в хвосте лога видны только кадры HttpResourceAccessor /
DefaultCacheAwareExternalResourceAccessor. Сама причина («Could not
resolve …», «Received status code 403», aapt2 error, ошибка Kotlin)
остаётся ВЫШЕ границы экрана — по хвосту диагноз не ставится.
Прежняя версия скрипта только печатала отчёт в свёрнутый шаг, и
причину всё равно приходилось искать вручную.

Теперь скрипт:
· читает ВЕСЬ лог и вытаскивает блок «* What went wrong:» целиком,
  имена упавших задач, ошибки ресурсов (aapt2) и компиляции, а также
  уникальные строки резолва/сети;
· КЛАССИФИЦИРУЕТ отказ: сетевой (транзиентный) или детерминированный.
  Повтор сборки имеет смысл ТОЛЬКО для сетевого; детерминированный
  (ресурсы, компиляция, отсутствующая версия) повтор не лечит и
  зря жжёт минуты CI;
· пишет причину в $GITHUB_STEP_SUMMARY (видно на странице запуска
  без раскрытия шагов) и в ::error:: аннотацию;
· отдаёт в $GITHUB_OUTPUT поля transient и cause — workflow решает,
  повторять ли сборку, и чем объяснить падение джоба.

Никогда не падает сам и всегда exit 0: код возврата задаёт workflow.
Запуск: node scripts/ci-gradle-report.mjs --log android/gradle-build.log
============================================================ */
import fs from 'node:fs';

const MAX_UNIQUE = 40;
const CAUSE_MAX = 280;

const RESOLVE_RE = /(Could not resolve|Could not find|Could not GET|Could not HEAD|Could not download|Received status code|No cached version|Connection reset|Read timed out|connect timed out|Temporary failure in name resolution|Name or service not known|SSLHandshakeException|peer not authenticated|Too many requests|429|502|503|504)/i;
const NETWORK_RE = /(Read timed out|connect timed out|Connection reset|Temporary failure in name resolution|Name or service not known|SSLHandshakeException|peer not authenticated|Too many requests|429|502|503|504|Received status code 5\d\d)/i;
const HARD_RE = /(error:|AAPT:|AAPT2:|Android resource linking failed|resource .* not found|style attribute|^\s*e: |Execution failed for task|Namespace not specified|Unsupported class file major version|has been compiled by a more recent version)/im;
const TASK_RE = /Execution failed for task '([^']+)'/;
const WHAT_RE = /^\s*\* What went wrong:\s*$/;
const STOP_RE = /^\s*\* (Try|Exception is|Get more help)/;

function argOf(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (e) { console.warn('[gradle-report] не прочитан', file, e && e.message); return null; }
}

function whatWentWrong(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!WHAT_RE.test(lines[i])) continue;
    const block = [lines[i]];
    for (let j = i + 1; j < lines.length && j < i + 60; j++) {
      if (STOP_RE.test(lines[j])) break;
      block.push(lines[j]);
    }
    out.push(block.join('\n').trimEnd());
    i += block.length;
  }
  return out;
}

function uniqueMatches(lines, re, cap = MAX_UNIQUE) {
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    if (!re.test(line)) continue;
    const key = line.trim().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line.trimEnd());
    if (out.length >= cap) break;
  }
  return out;
}

function failedTasks(lines) {
  const seen = new Set();
  for (const line of lines) {
    const m = line.match(TASK_RE);
    if (m) seen.add(m[1]);
  }
  return [...seen];
}

/** Первая осмысленная строка причины — она уйдёт в аннотацию джоба. */
function firstCause(blocks, hard, resolve) {
  for (const b of blocks) {
    const body = b.split('\n').slice(1).map(s => s.trim()).filter(Boolean);
    const line = body.find(s => !/^>/.test(s) || s.length > 3);
    if (line) return line.replace(/^>\s*/, '');
  }
  if (hard.length) return hard[0].trim();
  if (resolve.length) return resolve[0].trim();
  return 'Причина не распознана — смотрите артефакт gradle-build-log';
}

function classify(text, hard, resolve) {
  /* Детерминированные признаки важнее сетевых: линковка ресурсов и
     компиляция не лечатся повтором, даже если рядом есть таймауты. */
  if (/Android resource linking failed|AAPT2?:|style attribute|resource .* not found|Namespace not specified|^\s*e: /im.test(text)) return false;
  if (/Could not find [a-z0-9.\-]+:[a-z0-9.\-]+:/i.test(text)) return false;
  if (/Received status code (401|403|404)/i.test(text)) return false;
  if (NETWORK_RE.test(text)) return true;
  if (resolve.length && !hard.length) return true;
  return false;
}

function hints(text) {
  const out = [];
  if (/Android resource linking failed|style attribute|resource style\/Theme\./i.test(text)) {
    out.push('Линковка ресурсов (aapt2). Стиль или атрибут не найден: тема зависит от библиотеки, которой нет у модуля app. Ровное стартовое окно Onyx опирается только на AppCompat и android:windowSplashScreen* в values-v31.');
  }
  if (/Received status code (401|403)/i.test(text)) out.push('Репозиторий ответил 401/403: доступ закрыт или координата неверна.');
  if (/Received status code 404/i.test(text) || /Could not find [a-z0-9.\-]+:[a-z0-9.\-]+:/i.test(text)) {
    out.push('Артефакт не найден (404 / Could not find): такой версии нет в подключённых репозиториях.');
  }
  if (NETWORK_RE.test(text)) out.push('Сетевой сбой при загрузке зависимостей — повтор имеет смысл, кэш Gradle включён.');
  if (/Namespace not specified/i.test(text)) out.push('У модуля не задан namespace (AGP 8) — его проставляет ci-prepare-android.mjs.');
  if (/^\s*e: /m.test(text)) out.push('Ошибка компиляции Kotlin — строки с префиксом "e:" выше.');
  if (/Unsupported class file major version|more recent version of the Java Runtime/i.test(text)) out.push('Несовпадение Java: сборка требует JDK 21.');
  return out;
}

function ghEscape(s) {
  return String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}
function oneLine(s) {
  return String(s).replace(/["'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, CAUSE_MAX);
}
function appendOutput(name, value) {
  const f = process.env.GITHUB_OUTPUT;
  if (!f) return;
  try { fs.appendFileSync(f, `${name}=${oneLine(value)}\n`); }
  catch (e) { console.warn('[gradle-report] GITHUB_OUTPUT:', e && e.message); }
}
function appendSummary(md) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (!f) return;
  try { fs.appendFileSync(f, md + '\n'); }
  catch (e) { console.warn('[gradle-report] GITHUB_STEP_SUMMARY:', e && e.message); }
}

function main() {
  const file = argOf('--log', 'android/gradle-build.log');
  const raw = read(file);
  if (raw == null) {
    appendOutput('transient', 'false');
    appendOutput('cause', 'Лог сборки не найден: ' + file);
    console.warn('[gradle-report] лог не найден — повтор не планируется');
    return;
  }
  const lines = raw.split(/\r?\n/);
  const blocks = whatWentWrong(lines);
  const tasks = failedTasks(lines);
  const resolve = uniqueMatches(lines, RESOLVE_RE);
  const hard = uniqueMatches(lines, /^\s*(e:|error:|ERROR:|AAPT:|AAPT2:)/, 30);
  const cause = firstCause(blocks, hard, resolve);
  const transient = classify(raw, hard, resolve);
  const tips = hints(raw);

  console.log('');
  console.log('============================================================');
  console.log('[gradle-report] ' + file + '  (' + lines.length + ' строк)');
  console.log('ВЕРДИКТ: ' + (transient ? 'сетевой сбой — повтор имеет смысл' : 'детерминированный отказ — повтор бесполезен'));
  console.log('ПРИЧИНА: ' + cause);
  console.log('============================================================');

  if (blocks.length) {
    console.log('');
    console.log('--- ЧТО ПОШЛО НЕ ТАК (дословно из лога) ---');
    blocks.forEach(b => { console.log(b); console.log(''); });
  }
  if (tasks.length) {
    console.log('--- УПАВШИЕ ЗАДАЧИ ---');
    tasks.forEach(t => console.log('  ' + t));
  }
  if (hard.length) {
    console.log('');
    console.log('--- ОШИБКИ РЕСУРСОВ / КОМПИЛЯЦИИ ---');
    hard.forEach(l => console.log('  ' + l));
  }
  if (resolve.length) {
    console.log('');
    console.log('--- РЕЗОЛВ ЗАВИСИМОСТЕЙ / СЕТЬ ---');
    resolve.forEach(l => console.log('  ' + l));
  }
  if (tips.length) {
    console.log('');
    console.log('--- ХАРАКТЕР ОТКАЗА ---');
    tips.forEach(h => console.log('  • ' + h));
  }
  if (!blocks.length && !hard.length && !resolve.length) {
    console.log('');
    console.log('--- Маркеры не найдены; последние 120 строк ---');
    lines.slice(-120).forEach(l => console.log(l));
  }

  /* Аннотация видна на странице запуска без раскрытия шагов. */
  console.log('::error title=Gradle failure::' + ghEscape(oneLine(cause)));

  const md = [
    '## ❌ Gradle: реальная причина падения',
    '',
    '**Вердикт:** ' + (transient ? 'сетевой сбой (повтор имеет смысл)' : 'детерминированный отказ (повтор бесполезен)'),
    '',
    '**Причина:** ' + oneLine(cause),
    '',
    tasks.length ? '**Упавшие задачи:** ' + tasks.map(t => '`' + t + '`').join(', ') : '',
    '',
    blocks.length ? '```text\n' + blocks.join('\n\n').slice(0, 4000) + '\n```' : '',
    hard.length ? '### Ресурсы / компиляция\n```text\n' + hard.slice(0, 20).join('\n') + '\n```' : '',
    resolve.length ? '### Зависимости / сеть\n```text\n' + resolve.slice(0, 20).join('\n') + '\n```' : '',
    tips.length ? '### Что это значит\n' + tips.map(h => '- ' + h).join('\n') : '',
    '',
    'Полный лог — в артефакте `gradle-build-log`.',
  ].filter(Boolean).join('\n');
  appendSummary(md);

  appendOutput('transient', transient ? 'true' : 'false');
  appendOutput('cause', cause);
}

try { main(); }
catch (e) {
  console.warn('[gradle-report] отчёт не собран:', e && e.message);
  appendOutput('transient', 'false');
  appendOutput('cause', 'Отчёт не собран: ' + (e && e.message));
}