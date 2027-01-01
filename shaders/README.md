# shaders/ — источник правды переходов обложки

Одна папка = один эффект. Имя папки = ключ реестра (`glitch/` → `shader.setEffect('glitch')`).

## Workflow
1. правите `shaders/<id>/fragment.glsl` и/или `meta.json`;
2. `npm run shaders:build` — пересобирает `js/components/shaderTransition/effects.js`;
3. `npm run shaders:check` — проверяет, что реестр синхронен;
4. `npm run sync` — сборка (shaders:build входит в неё автоматически).

`js/components/shaderTransition/effects.js` — ГЕНЕРИРУЕМЫЙ файл, вручную его не правят.
Скелет (преамбула GLSL, контракт эффекта, фабрика реестра) —
`js/components/shaderTransition/core.js`, пишется руками.

## Новый эффект
1. создайте `shaders/myFx/fragment.glsl` (тело: `void main() { … }`, можно свои хелперы до main)
   и `shaders/myFx/meta.json` (`labelKey`, `descKey`, `icon`, `duration` 200…4000);
2. добавьте пару ключей `coverFx.effect.myFx` / `coverFx.effect.myFxDesc` в `js/i18n/ru.js`;
3. `npm run shaders:build` — эффект сам появится в чипах настроек, превью и персисте
   (движок и карточку менять не нужно); при желании впишите id в `manifest.json` (порядок).

## Правила тела (проверяются сборщиком)
- `void main()` обязателен; скобки сбалансированы;
- `uniform`, `precision`, `#version` объявлять НЕЛЬЗЯ — их владеет преамбула `core.js`;
- доступны: `uFrom/uTo`, `uFromRes/uToRes`, `uProgress`, `uTime`, `uIntensity`, `vUv`
  и хелперы `coverUv / hash21 / liquidNoise / rot2 / luma`;
- КРАЯ: при `uProgress = -0.5` кадр = чистый from, при `1.5` = чистый to
  (окно фронта указывайте в комментарии, как у существующих эффектов);
- точность mediump: шум только из `liquidNoise` с аргументом малого порядка (< ~15).

Папка не попадает в APK: build-web копирует только index.html, css, js, assets.
Runtime остаётся ОДНИМ модулем (без бандлера N импортов = N запросов в WebView).