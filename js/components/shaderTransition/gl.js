// js/components/shaderTransition/gl.js
/* ============================================================
ONYX · Shader Image Transition · WEBGL-РЕНДЕРЕР.
Выделено из components/shaderTransition.js (декомпозиция):
здесь ТОЛЬКО графика — контекст, программы, буфер, текстуры,
resize и отрисовка кадра. Драйвер перехода (rAF, easing, свип,
finish/cancel) живёт в фасаде и не знает внутренностей GL.

Контракт: createGlRenderer(host, { onLost }) → {
  ensure(name) → имя собранного эффекта | null (ленивая инициализация;
    при отказе компиляции пробует DEFAULT_EFFECT — как в исходнике),
  rebuild(name) — пересборка программы, БРОСАЕТ при отказе
    (старая программа остаётся живой — откат решает фасад),
  makeTexture(img, unit) / dropTexture(t), size(), draw(...),
  show() / hide() — канвас в хосте только на время перехода,
  markLost(), destroy(), геттеры ready / lost }.

ИНВАРИАНТЫ (перенесены дословно):
· NPOT-текстуры: CLAMP_TO_EDGE + LINEAR, без мипов; UNPACK_FLIP_Y;
· DPR ≤ 2; размер канваса = бокс хоста (cover-кроп в шейдере);
· SecurityError на texImage2D (чужой origin) бросается наверх —
  фасад делает честный кроссфейд;
· webglcontextlost: preventDefault, lost=true, колбэк фасада;
· destroy: снятие слушателя, удаление программы/буфера, канвас
  вон из DOM. loseContext НЕ зовём синхронно — финиш-колбэк может
  проявлять img в этом же кадре, контекст освободит GC.
Логи '[ShaderCover]' сохранены (grep-совместимость).
============================================================ */
import { VERT, FRAG_HEAD, SHADER_EFFECTS, DEFAULT_EFFECT } from './effects.js';

const DPR_CAP = 2;

export function createGlRenderer(host, { onLost = () => {} } = {}) {
  let canvas = null;
  let gl = null;
  let buffer = null;
  let prog = null;
  let builtName = null;
  let lost = false;

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error('shader: ' + log);
    }
    return sh;
  }

  function buildProgram(name) {
    const def = SHADER_EFFECTS[name];
    if (!def) throw new Error('unknown effect: ' + name);
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_HEAD + '\n' + def.fragment);
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p);
      gl.deleteProgram(p);
      throw new Error('link: ' + log);
    }
    return {
      prog: p,
      uFrom: gl.getUniformLocation(p, 'uFrom'),
      uTo: gl.getUniformLocation(p, 'uTo'),
      uFromRes: gl.getUniformLocation(p, 'uFromRes'),
      uToRes: gl.getUniformLocation(p, 'uToRes'),
      uProgress: gl.getUniformLocation(p, 'uProgress'),
      uTime: gl.getUniformLocation(p, 'uTime'),
      uIntensity: gl.getUniformLocation(p, 'uIntensity'),
    };
  }

  function handleLost(e) {
    try { e.preventDefault(); } catch (_) { /* noop */ }
    lost = true;
    try { onLost(); } catch (e2) { console.warn('[ShaderCover] onLost', e2 && e2.message); }
  }

  /** Ленивая инициализация. Возвращает имя СОБРАННОГО эффекта
      (может отличаться от запрошенного при fallback) или null. */
  function ensure(name) {
    if (gl && !lost) return builtName;
    if (lost) return null;   // контекст потерян — до конца жизни экрана fallback
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'pv-cover-shader';
      canvas.setAttribute('aria-hidden', 'true');
      gl = canvas.getContext('webgl', {
        alpha: false, antialias: false, depth: false, stencil: false,
        premultipliedAlpha: true, preserveDrawingBuffer: false,
        powerPreference: 'low-power',
      }) || canvas.getContext('experimental-webgl');
      if (!gl) {
        console.warn('[ShaderCover] WebGL недоступен в этом WebView — обычный кроссфейд');
        canvas = null;
        lost = true;
        return null;
      }
      canvas.addEventListener('webglcontextlost', handleLost, false);
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.disable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 1);
      try {
        prog = buildProgram(name);
        builtName = name;
      } catch (e) {
        console.warn('[ShaderCover] эффект не собрался, пробую дефолтный:', name, e && e.message);
        prog = buildProgram(DEFAULT_EFFECT);
        builtName = DEFAULT_EFFECT;
      }
      console.log('[ShaderCover] WebGL готов · эффект:', builtName);
      return builtName;
    } catch (e) {
      console.warn('[ShaderCover] инициализация не удалась — кроссфейд:', e && e.message);
      try { if (canvas) canvas.remove(); } catch (_) { /* noop */ }
      canvas = null;
      gl = null;
      lost = true;
      return null;
    }
  }

  /** Пересборка программы живого контекста. Бросает при отказе —
      старая программа не удаляется, откат решает фасад. */
  function rebuild(name) {
    const next = buildProgram(name);
    if (prog && prog.prog) { try { gl.deleteProgram(prog.prog); } catch (_) { /* noop */ } }
    prog = next;
    builtName = name;
  }

  function makeTexture(img, unit) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    return t;
  }

  function dropTexture(t) {
    if (t && gl && !lost) { try { gl.deleteTexture(t); } catch (_) { /* noop */ } }
  }

  function size() {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
  }

  function draw(p, timeSec, bell, resA, resB) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(prog.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(prog.uFrom, 0);
    gl.uniform1i(prog.uTo, 1);
    gl.uniform2f(prog.uFromRes, resA[0], resA[1]);
    gl.uniform2f(prog.uToRes, resB[0], resB[1]);
    gl.uniform1f(prog.uProgress, p);
    gl.uniform1f(prog.uTime, timeSec);
    gl.uniform1f(prog.uIntensity, bell);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function show() { if (canvas) host.appendChild(canvas); }
  function hide() { try { if (canvas && canvas.parentNode) canvas.remove(); } catch (_) { /* noop */ } }

  function destroy() {
    try { if (canvas) canvas.removeEventListener('webglcontextlost', handleLost); } catch (_) { /* noop */ }
    if (gl && !lost) {
      try { if (prog && prog.prog) gl.deleteProgram(prog.prog); } catch (_) { /* noop */ }
      try { if (buffer) gl.deleteBuffer(buffer); } catch (_) { /* noop */ }
    }
    prog = null;
    buffer = null;
    builtName = null;
    try { if (canvas) canvas.remove(); } catch (_) { /* noop */ }
    canvas = null;
    gl = null;
  }

  return {
    ensure,
    rebuild,
    makeTexture,
    dropTexture,
    size,
    draw,
    show,
    hide,
    destroy,
    markLost() { lost = true; },
    get ready() { return !!gl && !lost; },
    get lost() { return lost; },
  };
}

export default { createGlRenderer };