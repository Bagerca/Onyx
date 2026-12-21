/* ============================================================
ONYX · Отчёт о РЕАЛЬНОЙ причине падения Gradle.
ЗАЧЕМ: `./gradlew --stacktrace` печатает 8000+ строк внутреннего
стека, и в хвосте лога видно только кадры HttpResourceAccessor /
DefaultCacheAwareExternalResourceAccessor. Сама причина («Could not
resolve …», «Could not GET … Received status code 403», aapt error,
ошибка Kotlin) остаётся ВЫШЕ границы экрана — по хвосту диагноз
не ставится, и следующая правка делается вслепую.
Скрипт читает ВЕСЬ лог и вытаскивает то, что нужно человеку:
· блок «* What went wrong:» целиком;
· имена упавших задач (Execution failed for task …);
· уникальные строки резолва/сети (Could not resolve / GET / HEAD,
  Received status code, timeout, reset, No cached version);
· ошибки ресурсов (aapt/AAPT2) и Kotlin/Java-компиляции;
· краткая подсказка о характере отказа по фактическим признакам.
Никогда не падает сам и всегда exit 0: код возврата задаёт workflow,
этот файл — только диагностика. Запуск:
  node scripts/ci-gradle-report.mjs android/gradle-retry.log android/gradle-build.log
============================================================ */
import fs from 'node:fs';

const MAX_LINES = 420;
const MAX_UNIQUE = 40;

/* Признаки отказа загрузки артефакта / сети. */
const RESOLVE_RE = /(Could not resolve|Could not find|Could not GET|Could not HEAD|Could not download|Received status code|No cached version|Connection reset|Read timed out|connect timed out|Temporary failure in name resolution|Name or service not known|SSLHandshakeException|peer not authenticated|Too many requests|429|502|503|504)/i;
const TASK_RE = /Execution failed for task '([^']+)'/;
const COMPILE_RE = /^\s*(e:|error:|ERROR:|AAPT:|AAPT2:|Caused by: org\.gradle\.api\.tasks\.compilation)/;
const WHAT_RE = /^\s*\* What went wrong:\s*$/;
const STOP_RE = /^\s*\* (Try|Exception is|Get more help)/;

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (e) { console.warn('[gradle-report] не прочитан', file, e && e.message); return null; }
}

/** Блоки «What went wrong» — самое ценное, их печатаем целиком. */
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

/** Характер отказа — по фактическим строкам, без домыслов. */
function hint(all) {
  const text = all.join('\n');
  const hints = [];
  if (/Received status code (401|403)/i.test(text)) {
    hints.push('Репозиторий ответил 401/403: доступ к артефакту закрыт или координата неверна. Проверьте группу/имя/версию и наличие google() в repositories.');
  }
  if (/Received status code 404/i.test(text) || /Could not find [a-z0-9.\-]+:[a-z0-9.\-]+:/i.test(text)) {
    hints.push('Артефакт не найден (404 / Could not find): такой версии нет в подключённых репозиториях. Сверьте версию с maven.google.com / repo1.maven.org.');
  }
  if (/(Read timed out|connect timed out|Connection reset|Temporary failure in name resolution|50[234]|Too many requests|429)/i.test(text)) {
    hints.push('Сетевой сбой/троттлинг при загрузке зависимостей. Повтор уже был; кэш Gradle включён в workflow — следующий запуск поднимет уже скачанное.');
  }
  if (/(AAPT:|AAPT2:|resource .* not found|error: resource)/i.test(text)) {
    hints.push('Ошибка ресурсов Android (aapt): проверьте native-res — имена, ссылки @drawable/@color и XML-комментарии без пары дефисов.');
  }
  if (/Namespace not specified/i.test(text)) {
    hints.push('У модуля не задан namespace (AGP 8). scripts/ci-prepare-android.mjs проставляет его из package манифеста плагина.');
  }
  if (/^\s*e: /m.test(text)) {
    hints.push('Ошибка компиляции Kotlin: смотрите строки с префиксом "e:" выше.');
  }
  if (/Unsupported class file major version|has been compiled by a more recent version of the Java Runtime/i.test(text)) {
    hints.push('Несовпадение Java: сборка требует JDK 21 (setup-java java-version: 21).');
  }
  return hints;
}

function main() {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.warn('[gradle-report] usage: node scripts/ci-gradle-report.mjs <log> [log2 …]');
    return;
  }
  let printed = 0;
  const say = line => { if (printed < MAX_LINES) { console.log(line); printed++; } };

  for (const file of files) {
    const raw = read(file);
    if (raw == null) continue;
    const lines = raw.split(/\r?\n/);

    say('');
    say('============================================================');
    say('[gradle-report] ' + file + '  (' + lines.length + ' строк)');
    say('============================================================');

    const blocks = whatWentWrong(lines);
    if (blocks.length) {
      say('');
      say('--- ЧТО ПОШЛО НЕ ТАК (дословно из лога) ---');
      for (const b of blocks) { say(b); say(''); }
    }

    const tasks = failedTasks(lines);
    if (tasks.length) {
      say('--- УПАВШИЕ ЗАДАЧИ ---');
      tasks.forEach(t => say('  ' + t));
      say('');
    }

    const resolve = uniqueMatches(lines, RESOLVE_RE);
    if (resolve.length) {
      say('--- РЕЗОЛВ ЗАВИСИМОСТЕЙ / СЕТЬ (уникальные строки) ---');
      resolve.forEach(l => say('  ' + l));
      say('');
    }

    const compile = uniqueMatches(lines, COMPILE_RE, 30);
    if (compile.length) {
      say('--- ОШИБКИ КОМПИЛЯЦИИ / РЕСУРСОВ ---');
      compile.forEach(l => say('  ' + l));
      say('');
    }

    const hints = hint(lines);
    if (hints.length) {
      say('--- ХАРАКТЕР ОТКАЗА ---');
      hints.forEach(h => say('  • ' + h));
      say('');
    }

    if (!blocks.length && !resolve.length && !compile.length) {
      say('---结构化 маркеры не найдены; последние 120 строк ---');
      lines.slice(-120).forEach(l => say(l));
    }
  }

  if (!printed) console.warn('[gradle-report] ни один лог не прочитан — печатать нечего');
}

try { main(); }
catch (e) { console.warn('[gradle-report] отчёт не собран:', e && e.message); }