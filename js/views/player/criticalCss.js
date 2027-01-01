// js/views/player/criticalCss.js
/* ============================================================
ONYX · Подключение листов экрана «Сейчас играет» (dev-страховка).
ИЗМЕНЕНО (ФИКС «КВАДРАТНЫЙ ЛЕВЫЙ КРАЙ, ЛОМАЕТСЯ ПОСЛЕ СМЕНЫ
ТРЕКА/ПЕРЕЗАГРУЗКИ»): ИНЛАЙН-КРИТИКАЛ УДАЛЁН ЦЕЛИКОМ.
Прежняя версия при КАЖДОМ монтировании инжектила
<style id="onyx-pv-critical"> с layout-скелетом, где дорожки
получали transform: translateY(-50%) — композитный слой со
скруглённым overflow, который Android WebView не умеет клипать.
Это был второй владелец геометрии: он спорил порядком инжекта
со статическими листами, и после каждого remount (смена трека,
перезагрузка, возврат на экран) побеждала то новая, то старая
конструкция — ровно то, что наблюдалось на устройстве.
Теперь геометрия живёт ТОЛЬКО в css/player-sliders.css (v5):
заполнение — жёсткая остановка linear-gradient в фоне САМОЙ
дорожки, скругление — её собственный border-radius, критичные
объявления защищены !important. JS не описывает стили вовсе.
ensureStyles() сохранена по сигнатуре (buildScreen/buildEmpty
зовут её ПЕРВОЙ строкой) и делает только три дешёвых дела:
· снимает осиротевший #onyx-pv-critical прежних версий
  (hot-reload/dev — старый скелет не должен переживать монтирование);
· добирает <link>, которого нет в документе (dev без index);
· одноразовая ДИАГНОСТИКА в консоли: версия листа (--pv-sliders-ver),
  радиус и градиент дорожки. Если устройство показывает старую
  геометрию — warn с точной причиной (кэш WebView/зеркало) и
  командой пересборки, а не гадание по скриншотам.
ИНВАРИАНТЫ:
· порядок CSS_FILES = порядок <link> в index.html = каскад;
· сравнение href без query: существующий лист не
  переподключается (повторная запись href = повторный запрос
  и мигание), cache-bust ?v=N из index.html сохраняется;
· id листов прежние — индекс и этот модуль видят одни узлы.
progress.js/transport.js НЕ менялись: они пишут те же --pv-p/
--pv-v, что красят градиент и кончик.
============================================================ */

/* id → путь. Совпадают со статическими <link> в index.html.
   Порядок = порядок каскада. */
const CSS_FILES = [
  ['onyx-pv-screen-css', 'css/player-screen.css'],
  ['onyx-pv-cover-css', 'css/player-cover.css'],
  ['onyx-pv-info-css', 'css/player-info.css'],
  ['onyx-pv-controls-css', 'css/player-controls.css'],
  ['onyx-pv-sliders-css', 'css/player-sliders.css'],
  ['onyx-pv-sheet-css', 'css/player-sheet.css']
];

/* Сравнение без query: статический лист и наш href — один файл. */
function sameHref(link, href) {
  const cur = String(link.getAttribute('href') || '').split('?')[0];
  return cur === String(href).split('?')[0];
}

/* Одноразовый лог здорового состояния; нездоровое — warn каждый раз. */
let healthyLogged = false;

/* Диагностика ПОСЛЕ монтирования: читает реальные computed-стили,
   а не исходники — видно, какой лист реально победил на устройстве. */
function diagnose() {
  requestAnimationFrame(() => {
    try {
      const prog = document.querySelector('.pv-progress');
      if (!prog) return;   // пустое состояние плеера — дорожек нет
      const ver = getComputedStyle(prog).getPropertyValue('--pv-sliders-ver').trim();
      const track = prog.querySelector('.pv-seek-track');
      const cs = track ? getComputedStyle(track) : null;
      const radius = cs ? cs.borderTopLeftRadius : '—';
      const gradient = cs ? cs.backgroundImage.indexOf('linear-gradient') !== -1 : false;
      const transform = cs ? cs.transform : '—';
      if (ver === '5' && gradient && radius !== '0px' && (transform === 'none' || transform === '')) {
        if (!healthyLogged) {
          healthyLogged = true;
          console.log('[PlayerSliders] v5 активен: радиус ' + radius + ' · градиентная дорожка · transform none');
        }
      } else {
        console.warn('[PlayerSliders] СТАРАЯ геометрия победила (ver=' + (ver || 'нет') +
          ', radius=' + radius + ', gradient=' + gradient + ', transform=' + transform +
          ') — кэш WebView или зеркало www/android-assets. Пересобрать: ' +
          'npm run build:web && npx cap sync android; в dev — жёсткий refresh.');
      }
      const legacy = document.getElementById('onyx-pv-critical');
      if (legacy) console.warn('[PlayerSliders] #onyx-pv-critical всё ещё в документе — источник инжекта не устранён');
    } catch (e) {
      console.warn('[PlayerSliders] диагностика не удалась:', e && e.message);
    }
  });
}

export function ensureStyles() {
  try {
    /* Наследие: инлайн-скелет прежних версий не должен переживать
       монтирование — единственный владелец геометрии теперь листы. */
    const legacy = document.getElementById('onyx-pv-critical');
    if (legacy) {
      legacy.remove();
      console.log('[PlayerScreen] снят устаревший инлайн-критикал — геометрия только в css/player-*.css');
    }
    for (const [id, href] of CSS_FILES) {
      const link = document.getElementById(id);
      if (link) {
        /* Лист уже в документе (index.html) — ничего не трогаем:
           повторная запись href = повторный запрос и мигание. */
        if (!sameHref(link, href)) link.setAttribute('href', href);
        continue;
      }
      const fallback = document.createElement('link');
      fallback.id = id;
      fallback.rel = 'stylesheet';
      fallback.href = href;
      fallback.onerror = () => console.warn('[PlayerScreen] ' + href + ' не загружен — экран без этого листа');
      document.head.appendChild(fallback);
      console.warn('[PlayerScreen] лист не найден в index.html, добран на месте:', href);
    }
    diagnose();
  } catch (e) {
    console.warn('[PlayerScreen] стили не подключены:', e && e.message);
  }
}

export default { ensureStyles };