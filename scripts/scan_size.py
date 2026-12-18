#!/usr/bin/env python3
# scripts/scan_size.py
# -*- coding: utf-8 -*-
"""
============================================================
ONYX · Аудит веса проекта: размер + количество строк каждого
файла, список по убыванию, итоги и агрегат по верхним папкам.

Запуск из корня проекта:
    python scripts/scan_size.py
    python scripts/scan_size.py --by lines --top 30
    python scripts/scan_size.py --bars
    python scripts/scan_size.py --source-only
    python scripts/scan_size.py --mirrors          # + www/ и android/assets
    python scripts/scan_size.py --all              # ВСЁ, включая node_modules/.git
    python scripts/scan_size.py -o size-report.txt
    python scripts/scan_size.py --json -o size-report.json
    python scripts/scan_size.py D:\\path\\to\\project

УНИФИКАЦИЯ: правила исключений (EXCLUDE_DIR_NAMES / EXCLUDE_FILE_NAMES /
ALWAYS_EXCLUDE_PREFIXES / MIRROR_PREFIXES / INCLUDE_EXT / SPECIAL_NAMES)
импортируются из scripts/collect_context.py — второго списка путей в
проекте нет. collect_context при импорте безопасен: только константы и
функции, вся работа под if __name__ == '__main__'.

ЧТО СЧИТАЕМ:
· размер — stat().st_size (точно, файл целиком в память не читается);
· строки — потоково чанками по 1 МБ: count(b'\\n') + хвост без перевода
  строки. Кодировка не важна (UTF-8/CP1251 одинаково считают '\\n'),
  память не растёт даже на многомегабайтном минифицированном файле;
· бинарник — по первым 4 КБ (эвристика collect_context): строки '—'.
  wasm/png/apk в отчёт попадают: это реальный вес репозитория.

ГРАНИЦЫ:
· зеркала www/ и android/app/src/main/assets — копии корня, по умолчанию
  исключены (иначе вес утроится и список задвоится), флаг --mirrors;
· node_modules/.git/сборочные каталоги исключены по умолчанию, --all снимает
  все исключения (будет долго и очень длинно);
· выходной файл, лежащий внутри проекта, в обход не попадает;
· нечитаемые/заблокированные файлы и каталоги не роняют обход: они уходят
  в счётчик «пропущено» и в конец отчёта.

Скрипт вне web-пайплайна: scripts/ не копируется в www/ (build-web берёт
index.html, css, js, assets) — в APK не попадает, npm run sync не нужен.
============================================================
"""

import argparse
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

# --- Общие правила обхода: единственный источник — collect_context.py ---
SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))
try:
    from collect_context import (
        INCLUDE_EXT,
        SPECIAL_NAMES,
        EXCLUDE_DIR_NAMES,
        EXCLUDE_FILE_NAMES,
        ALWAYS_EXCLUDE_PREFIXES,
        MIRROR_PREFIXES,
        is_excluded_rel,
    )
except ImportError as exc:
    print('[scan] ОШИБКА: не найден scripts/collect_context.py (%s).' % exc)
    print('[scan] Правила исключений живут там — держите оба скрипта в scripts/.')
    sys.exit(1)

CHUNK = 1024 * 1024
BINARY_SNIFF = 4096
BAR_WIDTH = 14
SCHEMA_VERSION = 1

# Тип файла по расширению (подпись в таблице). Бинарные типы тоже названы:
# «wasm 9.8 МБ» читается лучше, чем безликое «bin».
TYPE_MAP = {
    '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'js',
    '.ts': 'ts', '.mts': 'ts', '.tsx': 'ts',
    '.css': 'css', '.scss': 'css', '.less': 'css',
    '.html': 'html', '.htm': 'html',
    '.json': 'json', '.map': 'map',
    '.kt': 'kt', '.kts': 'kt', '.java': 'java',
    '.gradle': 'gradle', '.properties': 'props', '.pro': 'pro',
    '.xml': 'xml', '.yml': 'yml', '.yaml': 'yml',
    '.md': 'md', '.txt': 'txt', '.py': 'py', '.sh': 'sh', '.bat': 'sh',
    '.svg': 'svg',
    '.png': 'img', '.jpg': 'img', '.jpeg': 'img', '.webp': 'img',
    '.bmp': 'img', '.gif': 'img', '.ico': 'img',
    '.wasm': 'wasm',
    '.mp3': 'audio', '.wav': 'audio', '.ogg': 'audio', '.flac': 'audio',
    '.m4a': 'audio', '.aac': 'audio', '.opus': 'audio',
    '.woff': 'font', '.woff2': 'font', '.ttf': 'font', '.otf': 'font',
    '.apk': 'apk', '.aar': 'apk', '.jar': 'jar', '.zip': 'zip',
    '.so': 'so', '.dex': 'dex', '.pdf': 'pdf',
}

UNITS = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']


def human(n):
    """Байты → человекочитаемая подпись (тот же формат, что helpers.fmtBytes)."""
    v = float(n or 0)
    i = 0
    while v >= 1024 and i < len(UNITS) - 1:
        v /= 1024.0
        i += 1
    return ('%.0f %s' % (v, UNITS[i])) if i == 0 else ('%.1f %s' % (v, UNITS[i]))


def num(n):
    """Число с тонким пробелом-разделителем разрядов."""
    return format(int(n or 0), ',').replace(',', ' ')


def type_of(name, binary):
    ext = Path(name).suffix.lower()
    if ext in TYPE_MAP:
        return TYPE_MAP[ext]
    if binary:
        return 'bin'
    return (ext[1:7] if ext else 'text')


def measure(path):
    """
    (size, lines|None, binary). lines=None — бинарник.
    читает файл потоково; бинарные отсекаются по голове, целиком не читаются.
    """
    size = path.stat().st_size
    with path.open('rb') as f:
        head = f.read(BINARY_SNIFF)
        if b'\x00' in head:
            return size, None, True
        n = head.count(b'\n')
        last = head[-1:]
        while True:
            chunk = f.read(CHUNK)
            if not chunk:
                break
            n += chunk.count(b'\n')
            last = chunk[-1:]
    if size == 0:
        return 0, 0, False
    # последняя строка без завершающего \n тоже строка
    return size, n + (0 if last == b'\n' else 1), False


def collect(root, args, out_path):
    """Обход проекта. Возвращает (records, skipped)."""
    prefixes = []
    if not args.all:
        prefixes = list(ALWAYS_EXCLUDE_PREFIXES)
        if not args.mirrors:
            prefixes += MIRROR_PREFIXES

    out_name = out_path.name if out_path else None
    records, skipped = [], []

    def on_error(err):
        target = getattr(err, 'filename', None) or '?'
        try:
            target = Path(target).relative_to(root).as_posix()
        except Exception:
            pass
        skipped.append({'path': str(target), 'error': str(err)})

    for cur, dirs, files in os.walk(root, followlinks=False, onerror=on_error):
        rel_dir = Path(cur).relative_to(root).as_posix()
        base = '' if rel_dir == '.' else rel_dir

        # prune: в мусорные каталоги не спускаемся (node_modules огромный)
        if not args.all:
            keep = []
            for d in dirs:
                rel = (base + '/' + d) if base else d
                if d.lower() in EXCLUDE_DIR_NAMES:
                    continue
                if is_excluded_rel(rel.lower(), prefixes):
                    continue
                keep.append(d)
            dirs[:] = keep

        for name in files:
            rel = (base + '/' + name) if base else name
            path = Path(cur) / name

            # сам отчёт в обход не берём
            if out_name and name == out_name:
                try:
                    if path.resolve() == out_path:
                        continue
                except OSError:
                    pass

            if not args.all:
                nl = name.lower()
                if nl in EXCLUDE_FILE_NAMES:
                    continue
                if nl.endswith(('.d.ts', '.d.mts', '.min.js', '.min.css')):
                    continue
                if is_excluded_rel(rel.lower(), prefixes):
                    continue

            if args.source_only:
                if path.suffix.lower() not in INCLUDE_EXT and name not in SPECIAL_NAMES:
                    continue

            try:
                size, lines, binary = measure(path)
            except OSError as exc:
                skipped.append({'path': rel, 'error': str(exc)})
                continue

            records.append({
                'path': rel,
                'bytes': size,
                'lines': lines,
                'binary': binary,
                'type': type_of(name, binary),
                'top': (rel.split('/')[0] if '/' in rel else '(корень)'),
            })

    return records, skipped


def sort_records(records, by):
    if by == 'lines':
        # бинарники (lines=None) — в конец, среди них по размеру
        return sorted(records, key=lambda r: (
            -(r['lines'] if r['lines'] is not None else -1),
            -r['bytes'],
            r['path'].lower(),
        ))
    return sorted(records, key=lambda r: (-r['bytes'], r['path'].lower()))


def aggregate(records, total_bytes):
    """Агрегат по верхним папкам (сортировка по весу)."""
    folders = {}
    for r in records:
        f = folders.setdefault(r['top'], {'name': r['top'], 'bytes': 0, 'lines': 0, 'files': 0})
        f['bytes'] += r['bytes']
        f['lines'] += (r['lines'] or 0)
        f['files'] += 1
    out = list(folders.values())
    for f in out:
        f['share'] = (f['bytes'] / total_bytes) if total_bytes else 0.0
    out.sort(key=lambda f: (-f['bytes'], f['name'].lower()))
    return out


def mode_label(args):
    if args.all:
        return 'ВСЕ файлы (node_modules, .git, зеркала и артефакты включены)'
    parts = ['проект без node_modules и сборочных каталогов']
    parts.append('зеркала включены' if args.mirrors else 'зеркала www/ и android/assets исключены')
    if args.source_only:
        parts.append('только исходные расширения')
    return ' · '.join(parts)


def build_report(root, args, records, skipped, shown, totals, folders):
    """Текстовая таблица (список строк)."""
    lines = []
    lines.append('=' * 72)
    lines.append('ONYX · АУДИТ ВЕСА ПРОЕКТА')
    lines.append('Собран: %s · режим: %s' % (datetime.now().strftime('%Y-%m-%d %H:%M'), mode_label(args)))
    lines.append('Корень: %s' % root)
    lines.append('Сортировка: %s ↓' % ('по размеру' if args.by == 'size' else 'по строкам'))
    lines.append('=' * 72)
    lines.append('')

    if not shown:
        lines.append('Нечего показать — проверь корень и флаги фильтрации.')
        return lines

    rows = []
    for i, r in enumerate(shown, 1):
        rows.append({
            'i': str(i),
            'size': human(r['bytes']),
            'share': '%.1f%%' % ((r['bytes'] / totals['bytes'] * 100) if totals['bytes'] else 0.0),
            'lines': num(r['lines']) if r['lines'] is not None else '—',
            'type': r['type'],
            'path': r['path'],
            'ratio': (r['bytes'] / shown[0]['bytes']) if args.by == 'size' and shown[0]['bytes'] else 0.0,
        })

    w_i = max(len(r['i']) for r in rows)
    w_size = max([len(r['size']) for r in rows] + [len('размер')])
    w_lines = max([len(r['lines']) for r in rows] + [len('строки')])
    w_type = max([len(r['type']) for r in rows] + [len('тип')])
    w_share = 7

    head = '%s  %s  %s  %s  %s  %s' % (
        '#'.rjust(w_i), 'размер'.rjust(w_size), 'доля'.rjust(w_share),
        'строки'.rjust(w_lines), 'тип'.ljust(w_type), 'файл',
    )
    if args.bars:
        head = '%s  %s  %s  %s  %s  %s  %s' % (
            '#'.rjust(w_i), 'размер'.rjust(w_size), 'доля'.rjust(w_share),
            'вес'.ljust(BAR_WIDTH), 'строки'.rjust(w_lines), 'тип'.ljust(w_type), 'файл',
        )
    lines.append(head)
    lines.append('-' * min(len(head) + 20, 100))

    for r in rows:
        base = '%s  %s  %s  ' % (r['i'].rjust(w_i), r['size'].rjust(w_size), r['share'].rjust(w_share))
        if args.bars:
            k = int(round(r['ratio'] * BAR_WIDTH))
            bar = ('█' * k).ljust(BAR_WIDTH)
            base += bar + '  '
        base += '%s  %s  %s' % (r['lines'].rjust(w_lines), r['type'].ljust(w_type), r['path'])
        lines.append(base)

    lines.append('')
    lines.append('-' * 72)
    shown_note = '' if len(shown) == len(records) else ' (показано %d из %d)' % (len(shown), len(records))
    lines.append('Итого%s: файлов %s · вес %s · строк %s · бинарных %s · пропущено %s' % (
        shown_note, num(totals['files']), human(totals['bytes']),
        num(totals['lines']), num(totals['binary']), num(totals['skipped']),
    ))
    lines.append('')
    lines.append('По папкам:')

    f_rows = [{
        'name': f['name'],
        'size': human(f['bytes']),
        'share': '%.1f%%' % (f['share'] * 100),
        'lines': num(f['lines']),
        'files': num(f['files']),
    } for f in folders]
    if f_rows:
        w_name = max([len(r['name']) for r in f_rows] + [len('папка')])
        w_fsize = max([len(r['size']) for r in f_rows] + [len('размер')])
        w_flines = max([len(r['lines']) for r in f_rows] + [len('строки')])
        w_files = max([len(r['files']) for r in f_rows] + [len('файлов')])
        lines.append('  %s  %s  %s  %s  %s' % (
            'папка'.ljust(w_name), 'размер'.rjust(w_fsize), 'доля'.rjust(w_share),
            'строки'.rjust(w_flines), 'файлов'.rjust(w_files),
        ))
        for r in f_rows:
            lines.append('  %s  %s  %s  %s  %s' % (
                r['name'].ljust(w_name), r['size'].rjust(w_fsize), r['share'].rjust(w_share),
                r['lines'].rjust(w_flines), r['files'].rjust(w_files),
            ))

    if skipped:
        lines.append('')
        lines.append('Пропущено (нет доступа / битые):')
        for s in skipped[:20]:
            lines.append('  — %s (%s)' % (s['path'], s['error']))
        if len(skipped) > 20:
            lines.append('  … и ещё %d' % (len(skipped) - 20))

    return lines


def build_json(root, args, records, skipped, shown, totals, folders):
    return {
        'app': 'onyx',
        'kind': 'size-report',
        'version': SCHEMA_VERSION,
        'generatedAt': datetime.now().isoformat(timespec='seconds'),
        'root': str(root),
        'mode': {
            'by': args.by,
            'top': args.top,
            'all': bool(args.all),
            'mirrors': bool(args.mirrors),
            'sourceOnly': bool(args.source_only),
            'label': mode_label(args),
        },
        'totals': totals,
        'shown': len(shown),
        'folders': folders,
        'files': [{
            'path': r['path'],
            'bytes': r['bytes'],
            'lines': r['lines'],
            'binary': r['binary'],
            'type': r['type'],
            'share': (r['bytes'] / totals['bytes']) if totals['bytes'] else 0.0,
        } for r in shown],
        'skipped': skipped,
    }


def main():
    # Windows-консоль (cp1251) не печатает кириллицу таблицы и █ без этого
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

    ap = argparse.ArgumentParser(
        description='ONYX · аудит веса проекта: размер + строки, список по убыванию',
    )
    ap.add_argument('root', nargs='?', default=None,
                    help='корень проекта (по умолчанию — родитель scripts/)')
    ap.add_argument('-o', '--out', default=None,
                    help='записать отчёт в файл (иначе только консоль)')
    ap.add_argument('--by', choices=['size', 'lines'], default='size',
                    help='сортировка: по размеру (по умолчанию) или по строкам')
    ap.add_argument('--top', type=int, default=0,
                    help='показать только N первых строк (0 = все)')
    ap.add_argument('--mirrors', action='store_true',
                    help='включить зеркала www/ и android/app/src/main/assets')
    ap.add_argument('--all', action='store_true',
                    help='снять ВСЕ исключения (node_modules, .git, артефакты)')
    ap.add_argument('--source-only', action='store_true',
                    help='только исходные расширения (как у collect_context)')
    ap.add_argument('--bars', action='store_true',
                    help='рисовать полосу веса в таблице')
    ap.add_argument('--json', action='store_true',
                    help='машинный вывод JSON вместо таблицы')
    args = ap.parse_args()

    root = Path(args.root).resolve() if args.root else SCRIPTS_DIR.parent
    if not root.is_dir():
        print('[scan] Корень не найден: %s' % root)
        sys.exit(1)

    out_path = None
    if args.out:
        out_path = Path(args.out)
        if not out_path.is_absolute():
            out_path = root / out_path
        out_path = out_path.resolve()

    if args.all:
        print('[scan] режим --all: обход может занять десятки секунд (node_modules/.git)…')
    print('[scan] обход: %s' % root)

    t0 = time.perf_counter()
    try:
        records, skipped = collect(root, args, out_path)
    except KeyboardInterrupt:
        print('[scan] прервано пользователем')
        sys.exit(130)
    ms = int((time.perf_counter() - t0) * 1000)

    if not records:
        print('[scan] Нечего считать — проверь корень и флаги: %s' % root)
        sys.exit(1)

    records = sort_records(records, args.by)
    total_bytes = sum(r['bytes'] for r in records)
    totals = {
        'files': len(records),
        'bytes': total_bytes,
        'lines': sum(r['lines'] or 0 for r in records),
        'binary': sum(1 for r in records if r['binary']),
        'skipped': len(skipped),
    }
    folders = aggregate(records, total_bytes)
    shown = records[:args.top] if args.top > 0 else records

    print('[scan] файлов: %d · вес %s · строк %s · %d мс' % (
        totals['files'], human(totals['bytes']), num(totals['lines']), ms))
    if skipped:
        print('[scan] ВНИМАНИЕ: пропущено %d (нет доступа/битые) — список в конце отчёта' % len(skipped))

    if args.json:
        payload = build_json(root, args, records, skipped, shown, totals, folders)
        text = json.dumps(payload, ensure_ascii=False, indent=2)
    else:
        text = '\n'.join(build_report(root, args, records, skipped, shown, totals, folders))

    if out_path:
        try:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text + '\n')
            print('[scan] ✓ отчёт: %s (%s)' % (out_path, human(out_path.stat().st_size)))
        except OSError as exc:
            print('[scan] отчёт не записан: %s' % exc)
            sys.exit(1)

    try:
        print('')
        print(text)
    except BrokenPipeError:
        # вывод в head/less — это не ошибка
        pass


if __name__ == '__main__':
    main()