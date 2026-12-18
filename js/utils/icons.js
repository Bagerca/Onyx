/* ============================================================
ONYX · Единый источник SVG. currentColor → наследуют тему.
Язык форм: скругленные квадраты, без кругов.
НОВОЕ: locate — прицел для кнопки «найти играющий трек»
(скруглённый квадрат + центральный квадрат + 4 риски).
НОВОЕ (адаптивная тема): eyedropper — пипетка (выбор цвета
с обложки), palette — палитра (пустой свотч цвета трека).
Точки палитры — скруглённые квадраты, язык форм соблюдён.
============================================================ */
const S = (inner, filled = false) =>
`<svg viewBox="0 0 24 24" ${filled ? 'fill="currentColor" stroke="none"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'} aria-hidden="true">${inner}</svg>`;
export const icons = {
logo: S('<rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor"/><rect x="9" y="9" width="6" height="6" rx="2" fill="var(--bg)"/>', true),
play: S('<path d="M8 5.5v13a1 1 0 0 0 1.5.87l11-6.5a1 1 0 0 0 0-1.74l-11-6.5A1 1 0 0 0 8 5.5z"/>', true),
pause: S('<rect x="6" y="5" width="4.5" height="14" rx="1.5"/><rect x="13.5" y="5" width="4.5" height="14" rx="1.5"/>', true),
prev: S('<rect x="5" y="5" width="3" height="14" rx="1"/><path d="M19 6.2v11.6a1 1 0 0 1-1.5.87l-9-5.8a1 1 0 0 1 0-1.74l9-5.8a1 1 0 0 1 1.5.87z"/>', true),
next: S('<rect x="16" y="5" width="3" height="14" rx="1"/><path d="M5 6.2v11.6a1 1 0 0 0 1.5.87l9-5.8a1 1 0 0 0 0-1.74l-9-5.8A1 1 0 0 0 5 6.2z"/>', true),
shuffle: S('<path d="M3 7h4l10 10h4"/><path d="M3 17h4l2.5-2.5"/><path d="M14.5 9.5 17 7h4"/><path d="M18 4l3 3-3 3"/><path d="M18 14l3 3-3 3"/>'),
repeat: S('<path d="M4 12V9a3 3 0 0 1 3-3h13"/><path d="M17 3l3 3-3 3"/><path d="M20 12v3a3 3 0 0 1-3 3H4"/><path d="M7 21l-3-3 3-3"/>'),
volume: S('<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>'),
mute: S('<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l5 6"/><path d="M22 9l-5 6"/>'),
music: S('<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M10 16V8l6-1.5V14"/><rect x="7.5" y="14" width="3" height="3" rx="1"/><rect x="13.5" y="12.5" width="3" height="3" rx="1"/>'),
folder: S('<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>'),
folderPlus: S('<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M12 10v6"/><path d="M9 13h6"/>'),
search: S('<rect x="4" y="4" width="12" height="12" rx="4"/><path d="M15 15l5 5"/>'),
locate: S('<rect x="4" y="4" width="16" height="16" rx="5"/><rect x="10" y="10" width="4" height="4" rx="1.5"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M2 12h2"/><path d="M20 12h2"/>'),
settings: S('<path d="M4 7h10"/><path d="M18 7h2"/><rect x="14" y="5" width="4" height="4" rx="1.5"/><path d="M4 17h2"/><path d="M10 17h10"/><rect x="6" y="15" width="4" height="4" rx="1.5"/><path d="M4 12h16"/>'),
sun: S('<rect x="8" y="8" width="8" height="8" rx="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2"/>'),
moon: S('<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>'),
system: S('<rect x="3" y="4" width="18" height="13" rx="3"/><path d="M9 21h6"/><path d="M12 17v4"/>'),
close: S('<path d="M6 6l12 12"/><path d="M18 6L6 18"/>'),
back: S('<path d="M14 6l-6 6 6 6"/>'),
more: S('<rect x="10.5" y="4" width="3" height="3" rx="1"/><rect x="10.5" y="10.5" width="3" height="3" rx="1"/><rect x="10.5" y="17" width="3" height="3" rx="1"/>', true),
queue: S('<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h7"/><path d="M17 14v6"/><path d="M17 14l4 1.5"/>'),
disc: S('<rect x="3" y="3" width="18" height="18" rx="5"/><rect x="9.5" y="9.5" width="5" height="5" rx="1.5"/>'),
user: S('<rect x="8" y="4" width="8" height="8" rx="3"/><path d="M4 20a8 8 0 0 1 16 0"/>'),
grid: S('<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'),
clock: S('<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M12 8v4l3 2"/>'),
check: S('<path d="M4 12.5l5 5L20 6.5"/>'),
alert: S('<path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4"/><path d="M12 17.5v.5"/>'),
info: S('<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M12 11v5"/><path d="M12 8v.5"/>'),
trash: S('<path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M10 11v6M14 11v6"/>'),
refresh: S('<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4h-4"/>'),
download: S('<path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>'),
share: S('<rect x="4" y="12" width="7" height="8" rx="2"/><path d="M12 15V4"/><path d="M8 7l4-4 4 4"/><path d="M17 12h1a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2"/>'),
sparkle: S('<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z"/>'),
plus: S('<path d="M12 5v14"/><path d="M5 12h14"/>'),
chevronRight: S('<path d="M10 6l6 6-6 6"/>'),
arrowUp: S('<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>'),
arrowDown: S('<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>'),
edit: S('<path d="M4 20h4L20 8l-4-4L4 16v4z"/><path d="M13 7l4 4"/>'),
scissors: S('<rect x="3" y="4" width="5" height="5" rx="2"/><rect x="3" y="15" width="5" height="5" rx="2"/><path d="M8 7l12 10"/><path d="M8 17L20 7"/>'),
wave: S('<path d="M3 12h2"/><path d="M7 8v8"/><path d="M11 5v14"/><path d="M15 9v6"/><path d="M19 7v10"/><path d="M22 12h-1"/>'),
tag: S('<path d="M3 5a2 2 0 0 1 2-2h6l10 10-8 8L3 11V5z"/><rect x="7" y="7" width="3" height="3" rx="1"/>'),
copy: S('<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
eyedropper: S('<path d="M2 22l1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4z"/>'),
palette: S('<path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.2 0-1.1.9-2 2-2h2.2A3.8 3.8 0 0 0 21 10.7C20.5 6.4 16.6 3 12 3z"/><rect x="6.5" y="10" width="2.6" height="2.6" rx="0.9"/><rect x="10.7" y="6.5" width="2.6" height="2.6" rx="0.9"/><rect x="14.9" y="10" width="2.6" height="2.6" rx="0.9"/>')
};
export function icon(name, cls = '') {
const svg = icons[name] || icons.info;
return cls ? svg.replace('<svg ', `<svg class="${cls}" `) : svg;
}