// js/utils/bytes.js
/* ============================================================
ONYX · Единые конвертеры байты ↔ base64 ↔ Blob + антикоррупция.
Раньше три копии: fileService.bytesToB64/b64ToBytes,
coverJpeg.bytesToB64, coverService.b64ToBlob. Теперь один источник.
Поведение сохранено: чанкованный btoa (0x8000), срез data:-префикса.
ИЗМЕНЕНО (партия U1): isBytes/MIN_VALID_BYTES — единая проверка
«результат обработки похож на файл» (дословные копии жили в
editor/saveFlow и trimmer/saveFlow; проводка — партия U1b).
Порог 512 Б прежний: пустой/объектный результат FFmpeg не должен
дойти до записи на диск.
============================================================ */

/** Uint8Array → base64 (чанками, чтобы не переполнить аргументы apply). */
export function bytesToB64(bytes) {
let bin = '';
const CH = 0x8000;
for (let i = 0; i < bytes.length; i += CH) {
bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
}
return btoa(bin);
}

/** base64 → Uint8Array. */
export function b64ToBytes(b64) {
const bin = atob(b64);
const u8 = new Uint8Array(bin.length);
for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
return u8;
}

/** base64 (в т.ч. dataURL) → Blob. MIME по умолчанию image/jpeg. */
export function b64ToBlob(b64, mime) {
const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '');
return new Blob([b64ToBytes(clean)], { type: mime || 'image/jpeg' });
}

/** Blob → Uint8Array. */
export async function blobToBytes(blob) {
return new Uint8Array(await blob.arrayBuffer());
}

/* Минимальный правдоподобный размер результата обработки аудио. */
export const MIN_VALID_BYTES = 512;

/** Антикоррупция записи: Uint8Array разумного размера (не мусор/объект). */
export function isBytes(b, min = MIN_VALID_BYTES) {
return (b instanceof Uint8Array) && b.byteLength >= min;
}

// TODO: Future Enhancement — стриминговый base64 для очень больших файлов.
export default { bytesToB64, b64ToBytes, b64ToBlob, blobToBytes, isBytes, MIN_VALID_BYTES };