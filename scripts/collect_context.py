#!/usr/bin/env python3
# scripts/collect_context.py
# -*- coding: utf-8 -*-
"""
============================================================
ONYX · Сборщик исходников проекта в один текстовый файл
(для передачи LLM, ревью или архива контекста).
Запуск из корня проекта:
    python scripts/collect_context.py
    python scripts/collect_context.py -o context.txt --max-kb 300
    python scripts/collect_context.py path/to/project
    python scripts/collect_context.py --with-mirrors   # + www/ и android/assets (x3 размер)
Формат совместим с _llm_context.txt:
    - START OF FILE <относительный/путь> -
    <содержимое файла>
    - END OF FILE <путь> -
Исключаются: node_modules, vendor (сторонние либы), сборочные
артефакты, бинарники, lock-файлы, зеркала веба (по умолчанию).

ИЗМЕНЕНО (ФИКС SyntaxError: unmatched ')'): docstring содержал
последовательность r"", которая закрывала строку раньше времени,
а путь D:\\path\\to\\project давал невалидный escape. Оба дефекта
устранены: docstring обычный (без r), путь заменён на path/to/project.

ВАЖНО: этот модуль — ЕДИНСТВЕННЫЙ источник правил обхода.
scripts/scan_size.py импортирует отсюда INCLUDE_EXT / SPECIAL_NAMES /
EXCLUDE_* / *_PREFIXES / is_excluded_rel, поэтому при импорте здесь
не должно быть побочных эффектов: вся работа живёт под
if __name__ == '__main__'.
============================================================
"""
import argparse
import os
import sys
from datetime import datetime
from pathlib import Path

# Какие расширения считаем исходниками
INCLUDE_EXT = {
    '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.mts',
    '.json', '.md', '.kt', '.kts', '.gradle', '.xml', '.yml', '.yaml',
    '.properties', '.pro', '.svg', '.sh', '.bat', '.py',
    '.glsl',  # шейдеры Onyx: shaders/<id>/fragment.glsl
}

# Файлы без расширения, которые всё равно нужны
SPECIAL_NAMES = {'.gitignore', '.gitattributes', '.editorconfig'}

# Папки, вырезаемые на любой глубине
EXCLUDE_DIR_NAMES = {
    'node_modules', '.git', '.gradle', '.idea', '.vscode', '__pycache__',
    'build', 'intermediates', 'outputs', 'generated', '.cxx', '.kotlin',
    'captures', 'vendor', 'dist',
}

# Конкретные файлы-шумы
EXCLUDE_FILE_NAMES = {
    'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'local.properties',
    'gradlew', 'gradlew.bat', '_llm_context.txt', 'onyx_context.txt',
}

# Префиксы путей (от корня), исключаемые всегда
ALWAYS_EXCLUDE_PREFIXES = [
    'assets/ffmpeg',                              # wasm + минифицированное ядро
    'android/capacitor-cordova-android-plugins',  # генерируемые заглушки
]

# Зеркала веба: копии корня, включаются только флагом --with-mirrors
MIRROR_PREFIXES = ['www', 'android/app/src/main/assets']

# Порядок секций в выходном файле: важное — в начале
PRIORITY = {'': 0, 'css': 1, 'js': 2, 'scripts': 3, 'plugins': 4, 'android': 5, '.github': 6}


def is_excluded_rel(rel_lower, prefixes):
    return any(rel_lower == p or rel_lower.startswith(p + '/') for p in prefixes)


def read_text(path):
    """UTF-8 (с BOM и без) -> cp1251 (русские Windows-комментарии) -> replace."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    if b'\x00' in raw[:4096]:  # бинарный файл
        return None
    for enc in ('utf-8-sig', 'cp1251'):
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            pass
    return raw.decode('utf-8', errors='replace')


def collect(root, max_bytes, prefixes):
    included, skipped_big, skipped_read = [], [], 0
    for cur, dirs, files in os.walk(root):
        rel_dir = Path(cur).relative_to(root).as_posix()
        base = '' if rel_dir == '.' else rel_dir

        # prune: не спускаемся в мусорные папки (node_modules огромный)
        keep = []
        for d in dirs:
            rel = (base + '/' + d) if base else d
            if d.lower() in EXCLUDE_DIR_NAMES or is_excluded_rel(rel.lower(), prefixes):
                continue
            keep.append(d)
        dirs[:] = keep

        for name in files:
            nl = name.lower()
            if nl in EXCLUDE_FILE_NAMES:
                continue
            if nl.endswith(('.d.ts', '.d.mts', '.min.js', '.min.css')):
                continue
            p = Path(cur) / name
            if p.suffix.lower() not in INCLUDE_EXT and name not in SPECIAL_NAMES:
                continue
            rel = (base + '/' + name) if base else name
            if is_excluded_rel(rel.lower(), prefixes):
                continue
            try:
                size = p.stat().st_size
            except OSError:
                skipped_read += 1
                continue
            if size > max_bytes:
                skipped_big.append((rel, size))
                continue
            text = read_text(p)
            if text is None:
                skipped_read += 1
                continue
            included.append((rel, size, text))

    def sort_key(item):
        rel = item[0]
        top = rel.split('/')[0].lower() if '/' in rel else ''
        return (PRIORITY.get(top, 9), rel.lower())

    included.sort(key=sort_key)
    return included, skipped_big, skipped_read


def main():
    # Windows-консоль (cp1251) не печатает часть символов без этого
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

    ap = argparse.ArgumentParser(description='ONYX: сборка исходников в один txt')
    ap.add_argument('root', nargs='?', default=None,
                    help='корень проекта (по умолчанию - родитель scripts/)')
    ap.add_argument('-o', '--out', default='onyx_context.txt', help='выходной файл')
    ap.add_argument('--max-kb', type=int, default=400, help='лимит размера одного файла, КБ')
    ap.add_argument('--with-mirrors', action='store_true',
                    help='включить зеркала www/ и android/assets')
    args = ap.parse_args()

    root = Path(args.root).resolve() if args.root else Path(__file__).resolve().parent.parent
    if not root.is_dir():
        print('[collect] Корень не найден:', root)
        sys.exit(1)

    out = Path(args.out)
    if not out.is_absolute():
        out = root / out
    out = out.resolve()

    prefixes = list(ALWAYS_EXCLUDE_PREFIXES)
    if args.with_mirrors:
        prefixes += ['www/assets/ffmpeg', 'android/app/src/main/assets/public/assets/ffmpeg']
    else:
        prefixes += MIRROR_PREFIXES

    included, skipped_big, skipped_read = collect(root, args.max_kb * 1024, prefixes)

    # не включаем сам выходной файл (при кастомном -o внутри проекта)
    included = [e for e in included if (root / e[0]).resolve() != out]

    if not included:
        print('[collect] Нечего собирать - проверь корень:', root)
        sys.exit(1)

    total_kb = sum(len(t) for _, _, t in included) // 1024
    lines = []
    lines.append('=' * 60)
    lines.append('ONYX: КОНТЕКСТ ПРОЕКТА')
    lines.append('Собран: ' + datetime.now().strftime('%Y-%m-%d %H:%M') +
                 ' : файлов: ' + str(len(included)) + ' : ~' + str(total_kb) + ' КБ')
    lines.append('Корень: ' + str(root))
    mirror_note = '' if args.with_mirrors else ' : зеркала www/ и android/assets исключены (копии корня)'
    lines.append('Исключены: node_modules, vendor, бинарники, lock-файлы' + mirror_note)
    lines.append('=' * 60)
    lines.append('')
    lines.append('СОСТАВ:')
    for rel, size, _ in included:
        lines.append('  ' + rel + ' (' + f'{size / 1024:.1f}' + ' КБ)')
    lines.append('')
    for rel, _, text in included:
        lines.append('- START OF FILE ' + rel + ' -')
        lines.append(text.rstrip('\n'))
        lines.append('- END OF FILE ' + rel + ' -')
        lines.append('')

    with open(out, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines))

    out_kb = out.stat().st_size / 1024
    print('[collect] OK: ' + str(out))
    print('[collect] файлов: ' + str(len(included)) + ' : размер: ' + f'{out_kb / 1024:.2f}' + ' МБ')
    if skipped_big:
        print('[collect] пропущено по лимиту ' + str(args.max_kb) + ' КБ: ' + str(len(skipped_big)))
        for rel, size in skipped_big[:10]:
            print('  - ' + rel + ' (' + str(size // 1024) + ' КБ)')
    if skipped_read:
        print('[collect] не прочитано/бинарных: ' + str(skipped_read))
    if out_kb > 6 * 1024:
        print('[collect] ВНИМАНИЕ: файл > 6 МБ - для LLM уменьши --max-kb или сузь список.')


if __name__ == '__main__':
    main()