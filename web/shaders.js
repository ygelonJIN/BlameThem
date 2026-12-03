/* ============================================================================
   BlameThem.shop — WebGL 着色器引擎（5 页精简架构）
   第 1 页：Bayer 4x4 有序抖动暗红波浪 (dither)
   第 2 页：竖向长虹玻璃光栅百叶（由 app.js 2D Canvas 驱动）
   第 3 页：暗黑微栅纹理 + 条款联动边光 (microslats)
   第 4 页：深炭黑建筑微点阵 + 暗银/微红扫描光带 (gridvault)
   第 5 页：超高密度大号纯白 × 阵列（由 app.js 2D Canvas 驱动）
   ============================================================================ */

(() => {
  "use strict";

  const VERT = `
    attribute vec2 a_pos;
    void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
  `;

  // 第 1 页：Bayer 有序抖动暗红波浪
  const FRAG_DITHER = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;

    float bayer4(vec2 p) {
      vec2 m = mod(floor(p), 4.0);
      int idx = int(m.x) + int(m.y) * 4;
      if (idx == 0) return 0.0/16.0;  if (idx == 1) return 8.0/16.0;
      if (idx == 2) return 2.0/16.0;  if (idx == 3) return 10.0/16.0;
      if (idx == 4) return 12.0/16.0; if (idx == 5) return 4.0/16.0;
      if (idx == 6) return 14.0/16.0; if (idx == 7) return 6.0/16.0;
      if (idx == 8) return 3.0/16.0;  if (idx == 9) return 11.0/16.0;
      if (idx == 10) return 1.0/16.0; if (idx == 11) return 9.0/16.0;
      if (idx == 12) return 15.0/16.0;if (idx == 13) return 7.0/16.0;
      if (idx == 14) return 13.0/16.0;
      return 5.0/16.0;
    }

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
    }

    void main() {
      float cell = 3.0;
      vec2 pix = floor(gl_FragCoord.xy / cell);
      vec2 uv = (pix * cell) / u_res;
      vec2 aspect = vec2(u_res.x / u_res.y, 1.0);
      vec2 p = (uv - 0.5) * aspect * 2.6;
      vec2 m = (u_mouse - 0.5) * aspect * 2.6;

      float t = u_time * 0.45;
      vec2 delta = p - m;
      float dist = length(delta);

      // 鼠标引力空间微扭曲 + 有机热力聚光（替代生硬同心圆涟漪，自然融入像素点阵）
      float pull = exp(-dist * 1.45);
      vec2 warped = p - delta * pull * 0.24;

      float w = noise(warped + vec2(t, -t * 0.45));
      w += 0.55 * noise(warped * 2.1 - vec2(t * 0.7, t * 0.5) + w * 1.4);

      float thermal = pull * (0.28 + 0.16 * w);
      float field = clamp((w * 0.56 + thermal) - 0.34, 0.0, 1.0);

      float threshold = bayer4(pix);
      float lit = step(threshold, field);
      float hot = step(threshold, clamp(field * 1.32 - 0.26, 0.0, 1.0));

      vec3 bg = vec3(0.028, 0.028, 0.027);
      vec3 darkRed = vec3(0.22, 0.028, 0.014);
      vec3 brightRed = vec3(0.90, 0.14, 0.02);

      vec3 col = mix(bg, darkRed, lit * 0.88);
      col = mix(col, brightRed, hot * 0.50);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  // 第 3 页（交易条款）：暗黑微栅纹理 + 条款联动暗红光带
  const FRAG_MICROSLATS = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;
    uniform float u_focus;

    void main() {
      vec2 uv = gl_FragCoord.xy / u_res;
      float fy = 1.0 - u_focus;

      float slat = 0.5 + 0.5 * sin((gl_FragCoord.x + gl_FragCoord.y * 0.35) * 0.45);
      vec3 col = vec3(0.032, 0.032, 0.031) + vec3(0.012) * slat;

      float dy = abs(uv.y - fy);
      float band = exp(-dy * 5.8);
      col += vec3(0.32, 0.035, 0.01) * band * (0.55 + 0.45 * slat);

      float md = length((uv - u_mouse) * vec2(u_res.x / u_res.y, 1.0));
      col += vec3(0.16, 0.02, 0.008) * exp(-md * 3.2);

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  // 第 4 页（现货清单）：纯自动建筑柱面光影 + 呼吸同心弧线 + 暗红地平线柔光（不跟随鼠标，节奏稍快）
  const FRAG_GRIDVAULT = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

    void main() {
      vec2 uv = gl_FragCoord.xy / u_res;
      float aspect = u_res.x / u_res.y;
      vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
      float t = u_time;

      // 深邃暗石基底
      vec3 col = vec3(0.036, 0.035, 0.034);

      // 纯自动平稳流动的纵向建筑柱面光影（无鼠标干扰）
      float phase = t * 0.72;
      float flutes = 0.5 + 0.5 * cos(uv.x * 3.1415926 * 5.0 - phase);
      float fluteLit = pow(flutes, 1.9);
      col += vec3(0.125, 0.12, 0.112) * fluteLit * (0.48 + 0.52 * (1.0 - uv.y));

      // 顶部画廊洗墙柔白光自动呼吸
      float topPulse = 0.84 + 0.16 * sin(t * 1.15);
      float topWash = exp(-uv.y * 2.25) * topPulse;
      col += vec3(0.135, 0.13, 0.122) * topWash * 0.74;

      // 底部暗红地平线柔光自动起伏
      float horizonY = 0.13 + 0.045 * sin(t * 1.05);
      float horizon = exp(-abs(uv.y - horizonY) * 2.9);
      col += vec3(0.48, 0.062, 0.015) * horizon * (0.52 + 0.48 * fluteLit);

      // 中央大尺度暗银同心弧线纯自动外扩呼吸
      float r = length(p - vec2(0.0, -0.18));
      float r1 = 0.46 + 0.055 * sin(t * 0.95);
      float r2 = 0.72 + 0.065 * cos(t * 0.78);
      float arc1 = exp(-abs(r - r1) * 115.0);
      float arc2 = exp(-abs(r - r2) * 115.0);
      col += vec3(0.95, 0.92, 0.88) * (arc1 * 0.28 + arc2 * 0.18);

      // 微胶片颗粒
      float grain = (hash(gl_FragCoord.xy) - 0.5) * 0.018;
      col += vec3(grain);

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const SHADER_MAP = {
    dither: FRAG_DITHER,
    microslats: FRAG_MICROSLATS,
    gridvault: FRAG_GRIDVAULT,
  };

  function createShaderContext(canvas, name) {
    const fragSrc = SHADER_MAP[name];
    if (!fragSrc) return null;

    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) return null;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("[shader]", name, gl.getShaderInfoLog(sh));
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return null;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const item = {
      canvas,
      gl,
      prog,
      name,
      slideIdx: Number(canvas.dataset.slideIdx),
      uRes: gl.getUniformLocation(prog, "u_res"),
      uTime: gl.getUniformLocation(prog, "u_time"),
      uMouse: gl.getUniformLocation(prog, "u_mouse"),
      uFocus: gl.getUniformLocation(prog, "u_focus"),
    };

    item.resize = () => {
      const r = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, name === "dither" ? 1 : 1.25);
      canvas.width = Math.max(1, Math.floor(r.width * dpr));
      canvas.height = Math.max(1, Math.floor(r.height * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    item.resize();
    return item;
  }

  window.MingWebGL = { createShaderContext };
})();
