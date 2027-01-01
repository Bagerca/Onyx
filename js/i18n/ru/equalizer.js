// js/i18n/ru/equalizer.js
/* ============================================================
ONYX · Словарь RU · ЭКВАЛАЙЗЕР (#/equalizer).
Режимы движка (системный DSP / Web Audio), пресеты, полосы,
бас-буст, живой спектр и разрешение RECORD_AUDIO, интенсивность
пульса обложки, пользовательские пресеты.
Потребители: views/equalizerView.js, settings/sections/equalizerSection.
============================================================ */
export default {
'eq.title': 'Эквалайзер',
'eq.enable': 'Эквалайзер', 'eq.enableDesc': 'Обработка звука на уровне системы',
'eq.mode.native': 'Системный DSP · полос: {n}', 'eq.mode.web': 'Web Audio · 5 полос (браузер)', 'eq.mode.off': 'Включится при воспроизведении',
'eq.presets': 'Пресеты',
'eq.preset.flat': 'Ровный', 'eq.preset.bass': 'Бас', 'eq.preset.vocal': 'Вокал', 'eq.preset.rock': 'Рок',
'eq.preset.pop': 'Поп', 'eq.preset.electronic': 'Электро', 'eq.preset.classical': 'Классика', 'eq.preset.custom': 'Свой',
'eq.bands': 'Полосы', 'eq.hz': '{v} Гц', 'eq.khz': '{v} кГц',
'eq.bass': 'Усиление баса', 'eq.bassDesc': 'Низкие частоты, системный BassBoost',
'eq.spectrum': 'Живой спектр', 'eq.spectrumDesc': 'Реальные полосы у играющего трека вместо анимации',
'eq.spectrumHint': 'Android спросит разрешение «Запись аудио» — оно нужно только для чтения спектра. Звук не записывается.',
'eq.pulse': 'Интенсивность пульса', 'eq.pulseDesc': 'Насколько сильно контур и обложка реагируют на бас',
'eq.pulse.calm': 'Спокойно', 'eq.pulse.normal': 'Обычно', 'eq.pulse.strong': 'Мощно',
'eq.hint': 'Настройки сохраняются и применяются ко всем трекам.',
'eq.fail': 'Не удалось применить эквалайзер',
/* --- Пользовательские пресеты --- */
'eq.savePreset': 'Сохранить пресет',
'eq.savePresetPh': 'Название…',
'eq.managePresets': 'Управление пресетами',
'eq.renamePreset': 'Переименовать…',
'eq.deletePreset': 'Удалить…',
'eq.deletePresetConfirm': 'Удалить пресет «{name}»?',
'eq.presetSaved': 'Пресет «{name}» сохранён',
'eq.presetRenamed': 'Пресет переименован',
'eq.presetDeleted': 'Пресет «{name}» удалён',
'eq.presetNeedName': 'Введите название',
'eq.presetExists': 'Пресет с таким именем уже существует',
'eq.presetReserved': 'Это имя зарезервировано системным пресетом',
};