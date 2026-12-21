// js/views/player/criticalCss.js
/* ============================================================
ONYX · Критические стили экрана «Сейчас играет» + добор листов.
Выделено из views/player/dom.js (рефакторинг, партия C · шов 5).
Здесь ТОЛЬКО стили: список листов, инжект критикала, добор.
ФИКС «ПЕРВЫЕ СЕКУНДЫ ВИСТЯТ ИКОНКИ» (перенесён дословно):
листы плеера грузятся ВМЕСТЕ с документом (index.html, те же id),
а не в момент монтирования экрана. ensureStyles() только добирает
лист, которого нет (dev/hot-reload), существующий не переподключает.
ИНВАРИАНТЫ ПЕРЕЕЗДА:
· порядок CSS_FILES = порядок <link> в index.html = каскад;
· инлайн-критикал вставляется СТРОГО ПЕРЕД первым листом плеера;
· id 'onyx-pv-critical' прежний — повторный инжект не плодится;
· сравнение href без query: повторная запись href = повторный
запрос и мигание.
ИЗМЕНЕНО: ГЕОМЕТРИЯ КОНЧИКА ПОЛЗУНКОВ ЗДЕСЬ БОЛЬШЕ НЕ ДУБЛИРУЕТСЯ.
Прежде критикал повторял .pv-seek-soft/-soft-carrier/-trail/-spill/
-halo/-cap и .pv-vol-soft/-soft-carrier/-cap «значение в значение»
с player-controls.css. Теперь владелец кожи — ОДИН статический
блок .onyx-tip* в css/components/controls.css, который подключён
в index.html вместе с документом и потому присутствует уже в
первом кадре. Копия стала бы вторым источником правды и разъехалась
бы при первой же правке (именно так пропали стили головки хотбара).
Здесь остались только каркас дорожек, fill и бусина.
Потребитель: screenTemplate.js (buildScreen/buildEmpty зовут
ensureStyles ПЕРЕД созданием разметки).
============================================================ */
/* id → путь. Совпадают со статическими <link> в index.html.
Порядок = порядок каскада. */
const CSS_FILES = [
  ['onyx-pv-screen-css', 'css/player-screen.css'],
  ['onyx-pv-cover-css', 'css/player-cover.css'],
  ['onyx-pv-info-css', 'css/player-info.css'],
  ['onyx-pv-controls-css', 'css/player-controls.css'],
  ['onyx-pv-sheet-css', 'css/player-sheet.css']
];

/* Сравнение без query: статический лист и наш href — один файл. */
function sameHref(link, href) {
  const cur = String(link.getAttribute('href') || '').split('?')[0];
  return cur === String(href).split('?')[0];
}

export function ensureStyles() {
  try {
    if (!document.getElementById('onyx-pv-critical')) {
      const st = document.createElement('style');
      st.id = 'onyx-pv-critical';
      st.textContent = [
        '.pv-root{position:fixed;left:0;right:0;top:0;bottom:var(--pv-bottom,calc(var(--nav-h) + var(--safe-b)));display:flex;flex-direction:column;overflow:hidden;z-index:45}',
        '.pv-bg{position:absolute;inset:0;overflow:hidden;pointer-events:none}',
        '.pv-bg img{position:absolute;top:50%;left:50%;right:auto;bottom:auto;width:100%;height:100%;min-width:100%!important;min-height:100%!important;max-width:none!important;max-height:none!important;object-fit:cover;object-position:center;transform:translate(-50%,-50%) scale(1.2)}',
        '.pv-bg img.is-raw{transform:translate(-50%,-50%) scale(1.34)}',
        '.pv-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}',
        '.pv-scroll::-webkit-scrollbar{width:0;height:0;display:none}',
        '.pv-head{display:flex;align-items:center;justify-content:space-between}',
        '.pv-stage{width:100%;max-width:460px;margin:0 auto;display:flex;flex-direction:column}',
        /* safe-зона эффекта: значения совпадают с player-cover.css */
        '.pv-cover-wrap{--pv-pulse-outset:clamp(13px,3.8vw,18px);--pv-safe:calc(var(--pv-pulse-outset) + 15px);width:100%;max-width:calc(var(--player-cover) + var(--pv-safe) * 2);padding:var(--pv-safe);align-self:center}',
        '.pv-cover-pulse{position:relative;width:100%;isolation:isolate}',
        '.pv-cover{position:relative;z-index:1;width:100%;aspect-ratio:1;overflow:hidden}',
        '.pv-cover img{max-width:none!important;max-height:none!important;object-fit:cover}',
        '.pv-cover-ph{position:absolute;inset:0;display:grid;place-items:center}',
        '.pv-cover-ph svg{width:30%;height:30%}',
        '.pv-pulse-rim{position:absolute;inset:0;z-index:2;border-radius:var(--radius-xl);opacity:0;pointer-events:none}',
        '.pv-pulse-glow{position:absolute;inset:0;z-index:3;border-radius:var(--radius-xl);background:transparent;opacity:0;pointer-events:none}',
        '.pv-pulse{position:absolute;inset:calc(-1 * var(--pv-pulse-outset,15px));width:calc(100% + var(--pv-pulse-outset,15px) * 2);height:calc(100% + var(--pv-pulse-outset,15px) * 2);z-index:4;pointer-events:none}',
        '.pv-icon-btn{display:grid;place-items:center;width:var(--tap);height:var(--tap);flex:none}',
        '.pv-icon-btn svg{width:var(--icon);height:var(--icon)}',
        '.pv-transport{display:flex;align-items:center;justify-content:center}',
        '.pv-tbtn{display:grid;place-items:center;flex:none}',
        '.pv-tbtn svg{width:var(--icon);height:var(--icon)}',
        '.pv-tbtn--mode{width:var(--tap);height:var(--tap)}',
        '.pv-tbtn--main{width:var(--ctrl-btn);height:var(--ctrl-btn)}',
        '.pv-tbtn--play{width:var(--play-btn);height:var(--play-btn)}',
        '.pv-progress{display:flex;flex-direction:column}',
        /* дорожка-пилюля + fill: геометрия первого кадра.
           Кончик (.onyx-tip*) красит статический controls.css. */
        '.pv-seek-wrap{--pv-track-h:4px;--tip-h:var(--pv-track-h);--tip-p:var(--pv-p,0);--tip-in:var(--pv-tip,0);position:relative;height:var(--tap-s)}',
        '.pv-seek-track,.pv-vol-track{position:absolute;left:0;right:0;top:50%;height:var(--pv-track-h);transform:translateY(-50%);border-radius:999px;overflow:hidden}',
        '.pv-seek-fill,.pv-vol-fill{position:absolute;inset:0;transform-origin:left center}',
        '.pv-seek-fill{transform:scaleX(var(--pv-p,0))}',
        '.pv-vol-fill{transform:scaleX(var(--pv-v,.5))}',
        '.pv-seek-thumb-carrier{position:absolute;left:calc(var(--pv-track-h)/2);right:calc(var(--pv-track-h)/2);top:50%;height:0;pointer-events:none;transform:translateX(calc(var(--pv-p,0) * 100%))}',
        '.pv-volume{display:flex;align-items:center}',
        '.pv-vol-wrap{--pv-track-h:4px;--tip-h:var(--pv-track-h);--tip-p:var(--pv-v,.5);--tip-in:var(--pv-vtip,0);position:relative;height:var(--tap-s);min-width:0}',
        '.pv-actions{display:grid;grid-template-columns:1fr 1fr}',
        '.pv-chip{display:flex;align-items:center;justify-content:center;min-height:var(--tap)}',
        '.pv-chip svg{width:var(--icon-s);height:var(--icon-s)}',
        '.pv-info{display:flex;flex-direction:column;align-items:center;text-align:center}',
        '.pv-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}',
        '.pv-empty-art svg{width:clamp(48px,16vw,72px);height:clamp(48px,16vw,72px)}'
      ].join('');
      /* СТРОГО до листов плеера: иначе критикал перебивает канон
         равной спецификой (десктопная сетка .pv-stage и др.). */
      const first = document.getElementById(CSS_FILES[0][0]);
      if (first && first.parentNode === document.head) document.head.insertBefore(st, first);
      else document.head.appendChild(st);
    }
    for (const [id, href] of CSS_FILES) {
      const link = document.getElementById(id);
      if (link) {
        /* Лист уже в документе (index.html) — ничего не трогаем,
           повторная запись href = повторный запрос и мигание. */
        if (!sameHref(link, href)) link.setAttribute('href', href);
        continue;
      }
      const fallback = document.createElement('link');
      fallback.id = id;
      fallback.rel = 'stylesheet';
      fallback.href = href;
      fallback.onerror = () => console.warn('[PlayerScreen] ' + href + ' не загружен — работает инлайн-критикал');
      document.head.appendChild(fallback);
      console.warn('[PlayerScreen] лист не найден в index.html, добран на месте:', href);
    }
  } catch (e) {
    console.warn('[PlayerScreen] стили не подключены:', e && e.message);
  }
}
// TODO: Future Enhancement — вынести критикал в статический css-файл,
// когда исчезнет dev-режим без <link> в index.html.
export default { ensureStyles };