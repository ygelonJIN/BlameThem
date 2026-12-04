/* ============================================================================
   BlameThem.shop — 7 页整屏翻页与动效核心脚本 (GSAP 3.15)
   ============================================================================ */

(() => {
  "use strict";

  // 刷新永远回到第 1 页
  if ("scrollRestoration" in history) {
    history.scrollRestoration = "manual";
  }
  if (location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
  }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const hasGSAP = typeof window.gsap !== "undefined";
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (hasGSAP) {
    const plugins = [window.SplitText, window.Flip, window.CustomEase].filter(Boolean);
    gsap.registerPlugin(...plugins);
    if (window.CustomEase) {
      CustomEase.create("deckEase", "0.76, 0, 0.24, 1");
      CustomEase.create("brutal", "0.16, 1, 0.3, 1");
    }
  }

  /* --------------------------------------------------------------------------
     1. 常量与状态
     -------------------------------------------------------------------------- */
  const STORAGE = {
    GATE: "va_gate_cn_v6",
    RESTOCK: "va_restock_v1",
    LAST_ORDER: "va_last_order",
    ORDER_KEY: (no) => `va_order_${no}`,
  };

  const GATE_PHRASE = "后果自负";

  const BADGE_MAP = {
    HOT: { label: "热门", cls: "card__badge--hot" },
    BULK: { label: "批发", cls: "card__badge--bulk" },
  };

  const slides = $$(".slide");
  const totalSlides = slides.length;

  const state = {
    accepted: localStorage.getItem(STORAGE.GATE) === "1",
    skus: [],
    wallet: null,
    cardLinksMeta: null,
    filter: "all",
    pendingSku: null,
    current: 0,
    mfsIndex: 0,
    isAnimating: false,
    wheelLockUntil: 0,
    stockEdge: { dir: 0, armedAt: 0, lastEventAt: 0, prevAbsDy: 0, expireTimer: null },
    termsFocusY: 0.35,
    pollTimer: null,
    countdownTimer: null,
    toastTimer: null,
  };

  /* --------------------------------------------------------------------------
     2. 工具函数
     -------------------------------------------------------------------------- */
  function escapeHTML(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  }

  function formatMoney(val) {
    return Number(val || 0).toFixed(2);
  }

  function formatPriceShort(val) {
    const num = Number(val || 0);
    return Number.isInteger(num) ? String(num) : num.toFixed(2);
  }

  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-on");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("is-on"), 2400);
  }

  function copyText(text, okMsg = "已复制到剪贴板") {
    if (!navigator.clipboard) {
      toast("当前浏览器不支持自动复制，请手动选中");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => toast(okMsg),
      () => toast("复制失败，请手动选中复制")
    );
  }

  /* --------------------------------------------------------------------------
     3. 仅第 4 页（现货清单，idx=3）显示反色方框，其余页面恢复原生光标
     -------------------------------------------------------------------------- */
  const MANIFESTO_IDX = 1;
  const TERMS_IDX = 2;
  const STOCK_IDX = 3;
  const FINALE_IDX = 4;
  const siteCursor = $("#siteCursor");

  function syncStockCursorVisibility() {
    if (!siteCursor) return;
    const isStock = state.current === STOCK_IDX && !isOverlayOpen();
    siteCursor.classList.toggle("is-stock", isStock);
    if (!isStock) siteCursor.classList.remove("is-hot");
  }

  function initStockCursor() {
    if (!siteCursor || !hasGSAP || !matchMedia("(hover: hover)").matches) return;

    gsap.set(siteCursor, { xPercent: -50, yPercent: -50, x: -100, y: -100 });
    const qx = gsap.quickTo(siteCursor, "x", { duration: 0.14, ease: "power3.out" });
    const qy = gsap.quickTo(siteCursor, "y", { duration: 0.14, ease: "power3.out" });

    window.addEventListener(
      "pointermove",
      (e) => {
        if (state.current !== STOCK_IDX || isOverlayOpen()) return;
        qx(e.clientX);
        qy(e.clientY);
        const hot = e.target.closest(".card, .filter-btn, .topbar button");
        siteCursor.classList.toggle("is-hot", !!hot);
      },
      { passive: true }
    );
  }

  /* --------------------------------------------------------------------------
     3B. 7 页背景引擎：第 2 页保留竖向长虹玻璃百叶，其余 6 页全部驱动真实 WebGL GLSL 着色器
     -------------------------------------------------------------------------- */
  function initVisualEngines() {
    if (reduceMotion) return;

    const ptr = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    window.addEventListener(
      "pointermove",
      (e) => {
        ptr.tx = e.clientX / Math.max(1, window.innerWidth);
        ptr.ty = e.clientY / Math.max(1, window.innerHeight);
      },
      { passive: true }
    );

    // 1. 第 1、3、4、5、6、7 页真实 WebGL 着色器（来自 shaders.js）
    const glItems = window.MingWebGL
      ? $$(".js-gl")
          .map((el) => window.MingWebGL.createShaderContext(el, el.dataset.shader))
          .filter(Boolean)
      : [];

    // 2. 第 2 页专属：竖向长虹玻璃光栅百叶（原样保留）
    const blindsEl = $('.fx-canvas[data-bg="blinds"]');
    const blindsCtx = blindsEl?.getContext("2d");
    const blindsDim = { w: 0, h: 0 };
    function resizeBlinds() {
      if (!blindsEl || !blindsCtx) return;
      const r = blindsEl.parentElement.getBoundingClientRect();
      blindsDim.w = Math.max(1, Math.floor(r.width));
      blindsDim.h = Math.max(1, Math.floor(r.height));
      blindsEl.width = blindsDim.w * dpr;
      blindsEl.height = blindsDim.h * dpr;
      blindsCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resizeBlinds();

    // 第 2–4 页右下微叠水印视差
    slides.forEach((slide, idx) => {
      const ghost = $(".js-ghost", slide);
      if (!ghost || !hasGSAP || !matchMedia("(hover: hover)").matches) return;
      const qx = gsap.quickTo(ghost, "x", { duration: 0.7, ease: "power3.out" });
      const qy = gsap.quickTo(ghost, "y", { duration: 0.7, ease: "power3.out" });
      slide.addEventListener(
        "pointermove",
        (e) => {
          if (state.current !== idx) return;
          const r = slide.getBoundingClientRect();
          qx(((e.clientX - r.left) / r.width - 0.5) * -16);
          qy(((e.clientY - r.top) / r.height - 0.5) * -12);
        },
        { passive: true }
      );
    });

    // 终章巨字 3D 轻倾斜
    const finaleGiant = $("#finaleGiant");
    if (finaleGiant && hasGSAP && matchMedia("(hover: hover)").matches) {
      const qrx = gsap.quickTo(finaleGiant, "rotateX", { duration: 0.55, ease: "power3.out" });
      const qry = gsap.quickTo(finaleGiant, "rotateY", { duration: 0.55, ease: "power3.out" });
      slides[FINALE_IDX]?.addEventListener(
        "pointermove",
        (e) => {
          if (state.current !== FINALE_IDX) return;
          const r = slides[FINALE_IDX].getBoundingClientRect();
          qry(((e.clientX - r.left) / r.width - 0.5) * 12);
          qrx(((e.clientY - r.top) / r.height - 0.5) * -8);
        },
        { passive: true }
      );
    }

    // 3. 终章专属：乱码矩阵 → 逐格锁死成超高密度大号纯白 × 墙后彻底停下
    const fMatrixEl = $("#finaleMatrix");
    const fMatrixCtx = fMatrixEl?.getContext("2d");
    const fState = { w: 0, h: 0, cells: [], startAt: 0, running: false, frozen: false };
    const GLITCH_CHARS = "0123456789ABCDEF#/?!%@$*=-+";

    function buildFinaleGrid() {
      if (!fMatrixEl || !fMatrixCtx) return;
      const r = fMatrixEl.parentElement.getBoundingClientRect();
      fState.w = Math.max(1, Math.floor(r.width));
      fState.h = Math.max(1, Math.floor(r.height));
      fMatrixEl.width = fState.w * dpr;
      fMatrixEl.height = fState.h * dpr;
      fMatrixCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const step = fState.w < 640 ? 14 : 16;
      const cells = [];
      for (let x = step * 0.5; x < fState.w; x += step) {
        for (let y = step * 0.5; y < fState.h; y += step) {
          // 从左上到右下斜向推进锁死 + 随机长尾，总乱码时长约 2.8 秒
          const diag = (x / fState.w + y / fState.h) * 0.5;
          cells.push({
            x,
            y,
            lockAt: 0.45 + diag * 1.75 + Math.random() * 0.55,
            alpha: 0.30 + Math.random() * 0.20,
            ch: GLITCH_CHARS[Math.floor(Math.random() * GLITCH_CHARS.length)],
          });
        }
      }
      fState.cells = cells;
      if (fState.frozen) drawFinaleMatrix(99);
    }

    function drawFinaleMatrix(elapsed) {
      if (!fMatrixCtx) return;
      const { w, h, cells } = fState;
      const fontSize = w < 640 ? 26 : 34;
      fMatrixCtx.clearRect(0, 0, w, h);
      fMatrixCtx.font = `400 ${fontSize}px "JetBrains Mono", monospace`;
      fMatrixCtx.textAlign = "center";
      fMatrixCtx.textBaseline = "middle";

      let allLocked = true;
      for (const c of cells) {
        if (elapsed >= c.lockAt) {
          fMatrixCtx.fillStyle = `rgba(255, 255, 255, ${c.alpha.toFixed(2)})`;
          fMatrixCtx.fillText("×", c.x, c.y);
        } else {
          allLocked = false;
          if (Math.random() < 0.48) {
            c.ch = GLITCH_CHARS[Math.floor(Math.random() * GLITCH_CHARS.length)];
          }
          fMatrixCtx.fillStyle = Math.random() < 0.20
            ? "rgba(255, 56, 0, 0.56)"
            : "rgba(255, 255, 255, 0.46)";
          fMatrixCtx.fillText(c.ch, c.x, c.y);
        }
      }

      if (allLocked) {
        fState.running = false;
        fState.frozen = true;
      }
    }

    buildFinaleGrid();
    state.triggerFinaleMatrix = () => {
      if (!fMatrixCtx) return;
      fState.startAt = performance.now();
      fState.running = true;
      fState.frozen = false;
    };

    window.addEventListener(
      "resize",
      () => {
        glItems.forEach((it) => it.resize());
        resizeBlinds();
        buildFinaleGrid();
      },
      { passive: true }
    );

    let t = 0;
    let termsLightY = 0.35;

    function isSlideVisible(idx) {
      const el = slides[idx];
      return idx === state.current || el?.classList.contains("is-entering") || el?.classList.contains("is-leaving");
    }

    function renderLoop() {
      requestAnimationFrame(renderLoop);
      t += 0.016;
      ptr.x += (ptr.tx - ptr.x) * 0.07;
      ptr.y += (ptr.ty - ptr.y) * 0.07;
      termsLightY += (state.termsFocusY - termsLightY) * 0.09;

      // 渲染 6 套 WebGL 着色器（仅绘制当前可见页）
      for (const it of glItems) {
        if (!isSlideVisible(it.slideIdx)) continue;
        const { gl, canvas } = it;
        gl.useProgram(it.prog);
        gl.uniform2f(it.uRes, canvas.width, canvas.height);
        gl.uniform1f(it.uTime, t);
        gl.uniform2f(it.uMouse, ptr.x, 1.0 - ptr.y);
        if (it.uFocus) gl.uniform1f(it.uFocus, termsLightY);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      // 渲染第 2 页：竖向长虹玻璃光栅百叶（原样保留）
      if (blindsCtx && isSlideVisible(1)) {
        const { w, h } = blindsDim;
        blindsCtx.clearRect(0, 0, w, h);
        const cols = w < 700 ? 10 : 18;
        const colW = w / cols;
        for (let i = 0; i < cols; i++) {
          const x = i * colW;
          const center = (i + 0.5) / cols;
          const dist = Math.abs(center - ptr.x);
          const proximity = Math.max(0, 1 - dist * 2.4);
          const wave = 0.5 + 0.5 * Math.sin(t * 0.8 + i * 0.45);
          const redGlow = proximity * 0.18 + wave * 0.03;

          const grad = blindsCtx.createLinearGradient(x, 0, x + colW, 0);
          grad.addColorStop(0, "rgba(255, 255, 255, 0.0)");
          grad.addColorStop(0.55, `rgba(255, 38, 0, ${redGlow.toFixed(3)})`);
          grad.addColorStop(0.92, `rgba(243, 239, 231, ${(0.025 + proximity * 0.06).toFixed(3)})`);
          grad.addColorStop(1, "rgba(0, 0, 0, 0.35)");
          blindsCtx.fillStyle = grad;
          blindsCtx.fillRect(x, 0, colW, h);
        }
      }

      // 渲染终章：乱码矩阵逐格收敛成全 × 后自动定格停止
      if (fState.running && isSlideVisible(FINALE_IDX)) {
        const elapsed = (performance.now() - fState.startAt) / 1000;
        drawFinaleMatrix(elapsed);
      }
    }

    requestAnimationFrame(renderLoop);
  }

  /* --------------------------------------------------------------------------
     3C. 第 6 页交易条款：GSAP Flip 高亮滑块 + 左侧巨号实时联动
     -------------------------------------------------------------------------- */
  function initTermsSlider() {
    const list = $("#termsList");
    const hl = $("#termsHighlight");
    const bigNum = $("#termsBigNum");
    if (!list || !hl) return;

    const rows = $$("li[data-term]", list);
    let activeRow = rows[0];

    function activate(row) {
      if (!row || row === activeRow) return;
      const flipState = hasGSAP && window.Flip && !reduceMotion ? Flip.getState(hl) : null;

      activeRow?.classList.remove("is-active");
      row.classList.add("is-active");
      row.prepend(hl);
      activeRow = row;

      if (flipState) {
        Flip.from(flipState, {
          duration: 0.36,
          ease: "power3.out",
        });
      }

      const num = row.dataset.term || "01";
      const rect = row.getBoundingClientRect();
      state.termsFocusY = Math.min(0.88, Math.max(0.12, (rect.top + rect.height * 0.5) / Math.max(1, window.innerHeight)));

      if (bigNum && bigNum.textContent !== num) {
        if (hasGSAP && !reduceMotion) {
          gsap.to(bigNum, {
            y: -14,
            opacity: 0,
            duration: 0.14,
            ease: "power2.in",
            onComplete: () => {
              bigNum.textContent = num;
              gsap.fromTo(bigNum, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.24, ease: "power3.out" });
            },
          });
        } else {
          bigNum.textContent = num;
        }
      }
    }

    rows.forEach((row) => {
      row.addEventListener("mouseenter", () => activate(row));
      row.addEventListener("click", () => activate(row));
    });
  }

  /* --------------------------------------------------------------------------
     3D. 第 2 页免责宣言：错位巨碑双层爆裂撕开 + 强惯性斜切 + 3D 翻涌侧冲 + 双轴高速视差
     -------------------------------------------------------------------------- */
  const mfsScroller = $("#mfsScroller");
  const mfsGiant = $("#mfsGiant");
  const mfsRow1 = $("#mfsRow1");
  const mfsRow2 = $("#mfsRow2");
  const mfsGiantMid = $("#mfsGiantMid");
  const mfsItems = mfsScroller ? $$(".mfs__item", mfsScroller) : [];
  const mfsPhysics = { prevTop: 0, skew: 0, rafId: 0, introProgress: 1, introTween: null };

  function getOffsetTopIn(el, ancestor) {
    let y = 0;
    let cur = el;
    while (cur && cur !== ancestor) {
      y += cur.offsetTop;
      cur = cur.offsetParent;
    }
    return y;
  }

  function updateManifestoParallax() {
    if (!mfsScroller || !mfsItems.length || reduceMotion) return;
    const vh = mfsScroller.clientHeight || window.innerHeight;
    const vw = window.innerWidth || 1280;
    const scrollTop = mfsScroller.scrollTop;

    // 顶部错位巨碑：入场（镜像收合）与离场（向下滚动爆裂撕开）共用同一套物理几何
    const fadeProgress = Math.max(0, Math.min(1, scrollTop / Math.max(1, vh * 0.62)));
    const introResidual = Math.max(0, Math.min(1, 1 - mfsPhysics.introProgress));
    const isIntro = introResidual > fadeProgress;
    const activeProgress = isIntro ? introResidual : fadeProgress;
    const burst = Math.pow(activeProgress, 1.12);
    const dirSign = isIntro ? -1 : 1;

    if (mfsGiant) {
      const giantScale = 1 + burst * 0.58;
      const giantY = dirSign * -activeProgress * vh * 0.34;
      const giantTiltX = dirSign * burst * 22;
      const giantOpacity = Math.max(0, 1 - activeProgress * 1.18);
      mfsGiant.style.transform = `translate3d(0, ${giantY.toFixed(1)}px, 0) rotateX(${giantTiltX.toFixed(2)}deg) scale(${giantScale.toFixed(3)})`;
      mfsGiant.style.opacity = giantOpacity.toFixed(3);
      mfsGiant.style.filter = "none";
    }
    const splitPx = burst * Math.min(vw * 0.58, 860);
    const rotDeg = burst * 9.5;
    const trackEm = (vw <= 600 ? 0.12 : 0.16) + burst * 0.42;
    const echoX = 6 + burst * 56;
    const echoY = 4 + burst * 22;
    const echoOp = Math.min(0.86, 0.24 + burst * 0.62);
    if (mfsRow1) {
      mfsRow1.style.transform = `translate3d(${(-splitPx).toFixed(1)}px, ${(dirSign * -burst * 28).toFixed(1)}px, 0) rotate(${(-rotDeg).toFixed(2)}deg)`;
      mfsRow1.style.letterSpacing = `${trackEm.toFixed(3)}em`;
      mfsRow1.style.setProperty("--echo-x", `${echoX.toFixed(1)}px`);
      mfsRow1.style.setProperty("--echo-y", `${echoY.toFixed(1)}px`);
      mfsRow1.style.setProperty("--echo-op", echoOp.toFixed(3));
    }
    if (mfsRow2) {
      mfsRow2.style.transform = `translate3d(${splitPx.toFixed(1)}px, ${(dirSign * burst * 28).toFixed(1)}px, 0) rotate(${rotDeg.toFixed(2)}deg)`;
      mfsRow2.style.letterSpacing = `${trackEm.toFixed(3)}em`;
      mfsRow2.style.setProperty("--echo-x", `${(-echoX).toFixed(1)}px`);
      mfsRow2.style.setProperty("--echo-y", `${(-echoY).toFixed(1)}px`);
      mfsRow2.style.setProperty("--echo-op", echoOp.toFixed(3));
    }
    if (mfsGiantMid) {
      const midScaleX = 1 + burst * 1.45;
      const midOp = Math.max(0, 1 - activeProgress * 1.85);
      mfsGiantMid.style.transform = `scaleX(${midScaleX.toFixed(3)})`;
      mfsGiantMid.style.opacity = midOp.toFixed(3);
    }

    const skewDeg = mfsPhysics.skew;

    for (const item of mfsItems) {
      const drift = Number(item.dataset.drift || -72);
      const bgDrift = Number(item.dataset.bgDrift || -220);
      const dir = item.classList.contains("mfs__item--right") ? 1 : -1;
      // 使用相对于滚动容器内部的稳定坐标，不受整页翻页动画 yPercent 干扰
      const itemTop = getOffsetTopIn(item, mfsScroller) - scrollTop;
      const itemH = item.offsetHeight || 260;
      const centerRatio = (itemTop + itemH * 0.5) / Math.max(1, vh);
      const progress = centerRatio - 0.5;

      const offsetY = Math.max(-150, Math.min(150, progress * drift));
      const slideX = Math.max(-210, Math.min(210, dir * progress * Math.min(vw * 0.16, 200)));
      const tiltX = Math.max(-28, Math.min(28, progress * -36));
      const tiltY = Math.max(-12, Math.min(12, dir * progress * -16));
      const scale = 1.07 - Math.min(0.29, Math.abs(progress) * 0.34);
      item.style.transform = `translate3d(${slideX.toFixed(1)}px, ${offsetY.toFixed(1)}px, 0) skewY(${skewDeg.toFixed(2)}deg) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) scale(${scale.toFixed(3)})`;

      const ghost = $(".mfs-entry__ghost", item);
      if (ghost) {
        const bgOffsetY = Math.max(-260, Math.min(260, progress * bgDrift));
        const bgOffsetX = Math.max(-130, Math.min(130, -dir * progress * Math.min(vw * 0.1, 120)));
        const bgScale = 1.06 - Math.min(0.22, Math.abs(progress) * 0.26);
        ghost.style.transform = `translate3d(${bgOffsetX.toFixed(1)}px, ${bgOffsetY.toFixed(1)}px, -40px) scale(${bgScale.toFixed(3)})`;
      }

      const focus = Math.max(0, Math.min(1, 1 - Math.abs(progress) * 1.25));
      const reveal = Math.max(0.08, Math.min(1, 1.24 - centerRatio * 0.96));
      item.style.setProperty("--focus", focus.toFixed(3));
      item.style.setProperty("--reveal", reveal.toFixed(3));
    }
  }

  function tickManifestoPhysics() {
    mfsPhysics.rafId = 0;
    if (!mfsScroller || reduceMotion) return;
    const top = mfsScroller.scrollTop;
    const vel = top - mfsPhysics.prevTop;
    mfsPhysics.prevTop = top;

    const targetSkew = Math.max(-11, Math.min(11, vel * 0.15));
    mfsPhysics.skew += (targetSkew - mfsPhysics.skew) * 0.2;
    if (Math.abs(mfsPhysics.skew) < 0.02 && Math.abs(vel) < 0.1) {
      mfsPhysics.skew = 0;
      updateManifestoParallax();
      return;
    }
    updateManifestoParallax();
    mfsPhysics.rafId = requestAnimationFrame(tickManifestoPhysics);
  }

  function initManifestoParallax() {
    if (!mfsScroller || !mfsItems.length) return;
    mfsScroller.addEventListener(
      "scroll",
      () => {
        if (!mfsPhysics.rafId) {
          mfsPhysics.rafId = requestAnimationFrame(tickManifestoPhysics);
        }
      },
      { passive: true }
    );
    window.addEventListener("resize", updateManifestoParallax, { passive: true });
    updateManifestoParallax();
  }
  const splitCache = {
    heroOuter: [],
    actChars: new Map(),
    footChars: [],
  };

  function prepareSplits() {
    if (!hasGSAP || !window.SplitText) return;

    // 第 1 页首屏巨字：外层入场，内层悬停（白字 / 警示红字双层材质）
    $$(".js-split-hero").forEach((el) => {
      const sp = new SplitText(el, { type: "chars", charsClass: "hero-char" });
      const isRedRow = el.classList.contains("hero__giant-line");
      const baseColor = isRedRow ? "#ff2600" : "#f3efe7";
      const altColor = isRedRow ? "#f3efe7" : "#ff2600";

      sp.chars.forEach((outer) => {
        const txt = outer.textContent;
        outer.textContent = "";
        const inner = document.createElement("span");
        inner.className = "hero-char__inner";
        inner.textContent = txt;
        outer.appendChild(inner);

        splitCache.heroOuter.push(outer);

        inner.addEventListener("mouseenter", () => {
          if (reduceMotion) return;
          gsap.to(inner, {
            y: -18,
            scale: 1.09,
            rotation: gsap.utils.random(-3.5, 3.5),
            color: altColor,
            duration: 0.24,
            ease: "power3.out",
            overwrite: "auto",
          });
        });

        inner.addEventListener("mouseleave", () => {
          if (reduceMotion) return;
          gsap.to(inner, {
            y: 0,
            scale: 1,
            rotation: 0,
            color: baseColor,
            duration: 0.58,
            ease: "elastic.out(1, 0.45)",
            overwrite: "auto",
          });
        });
      });
    });

    // 第 2–4 页宣言巨字
    slides.forEach((slide, idx) => {
      const lines = $$(".js-slide-split", slide);
      if (!lines.length) return;
      const chars = [];
      lines.forEach((line) => {
        const sp = new SplitText(line, { type: "chars" });
        chars.push(...sp.chars);
      });
      splitCache.actChars.set(idx, chars);
    });

    // 第 7 页「祝你好运。」
    const footEl = $(".js-split-foot");
    if (footEl) {
      const sp = new SplitText(footEl, { type: "chars", charsClass: "foot-char" });
      splitCache.footChars = sp.chars;
    }
  }

  /* --------------------------------------------------------------------------
     5. 每页专属入场动效（首屏仅首次跳动一次，不再无限循环）
     -------------------------------------------------------------------------- */
  function animateSlideIn(idx) {
    const slide = slides[idx];
    if (!slide) return;

    if (!hasGSAP || reduceMotion) {
      $$(".u-draw").forEach((el) => el.style.setProperty("--u-scale", "1"));
      const uLine = $(".hero__underline");
      if (uLine) uLine.style.transform = "scaleX(1)";
      if (idx === FINALE_IDX) {
        splitCache.footChars.forEach((ch) => {
          ch.style.color = "#ff3300";
          ch.style.webkitTextStrokeColor = "#ff3300";
        });
      }
      return;
    }

    const easeName = window.CustomEase ? "brutal" : "power4.out";

    // 第 1 页：首屏偏上巨字 + 低调小组件 + 右下收束 + 概不负责细下划线最后一个画出
    if (idx === 0) {
      const tl = gsap.timeline({ defaults: { ease: easeName } });

      if (splitCache.heroOuter.length) {
        tl.fromTo(
          splitCache.heroOuter,
          { y: 92, rotateX: -72, opacity: 0 },
          { y: 0, rotateX: 0, opacity: 1, duration: 0.82, stagger: 0.05, clearProps: "transform" },
          0.08
        );
      }

      tl.fromTo(".hero__corner", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55 }, 0.42);
      tl.fromTo(
        ".hero__underline",
        { scaleX: 0 },
        { scaleX: 1, duration: 0.72, ease: "power3.out" },
        0.92
      );
      return;
    }

    // 第 2 页：免责宣言（与离场完全镜像的爆裂收合入场）
    if (idx === MANIFESTO_IDX) {
      if (mfsPhysics.introTween) {
        mfsPhysics.introTween.kill();
        mfsPhysics.introTween = null;
      }
      const atTop = !mfsScroller || mfsScroller.scrollTop < 10;
      if (atTop) {
        mfsPhysics.introProgress = 0;
        updateManifestoParallax();
        mfsPhysics.introTween = gsap.to(mfsPhysics, {
          introProgress: 1,
          duration: 0.92,
          ease: easeName,
          onUpdate: updateManifestoParallax,
          onComplete: () => {
            mfsPhysics.introProgress = 1;
            mfsPhysics.introTween = null;
            updateManifestoParallax();
          },
        });
      } else {
        mfsPhysics.introProgress = 1;
        updateManifestoParallax();
      }
      return;
    }

    // 第 3 页（idx=2）：交易条款（左侧淡入 + 8 条列表阶梯滑入）
    if (idx === TERMS_IDX) {
      const tl = gsap.timeline({ defaults: { ease: easeName } });
      tl.fromTo($$(".js-slide-fade", slide), { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 0.08);
      tl.fromTo(
        $$(".js-term-row", slide),
        { x: 28, opacity: 0 },
        { x: 0, opacity: 1, duration: 0.52, stagger: 0.055, clearProps: "transform,opacity" },
        0.16
      );
      return;
    }

    // 第 4 页（idx=3）：现货清单头部 + 高对比卡片错峰弹出
    if (idx === STOCK_IDX) {
      const tl = gsap.timeline({ defaults: { ease: easeName } });
      tl.fromTo($$(".js-slide-fade", slide), { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 0.08);
      const visibleCards = $$(".card:not(.is-hidden)", slide);
      if (visibleCards.length) {
        tl.fromTo(
          visibleCards,
          { y: 36, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.55, stagger: 0.045, clearProps: "transform,opacity" },
          0.14
        );
      }
      return;
    }

    // 第 5 页（idx=4）：独立终章「交易终止。」+ 触发背景乱码收敛超密纯白大号 × 定格
    if (idx === FINALE_IDX) {
      state.triggerFinaleMatrix?.();
      const tl = gsap.timeline({ defaults: { ease: easeName } });
      if (splitCache.footChars.length) {
        tl.fromTo(
          splitCache.footChars,
          {
            y: 85,
            rotateX: -68,
            opacity: 0,
            color: "transparent",
            webkitTextStrokeColor: "rgba(243, 239, 231, 0.42)",
          },
          {
            y: 0,
            rotateX: 0,
            opacity: 1,
            duration: 0.72,
            stagger: 0.06,
            clearProps: "transform",
          },
          0.08
        ).to(
          splitCache.footChars,
          {
            color: "#ff3300",
            webkitTextStrokeColor: "#ff3300",
            duration: 0.45,
            stagger: 0.07,
            ease: "power2.out",
          },
          0.35
        );
      }
      tl.fromTo($$(".js-slide-fade", slide), { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, stagger: 0.1 }, 0.42);
    }
  }

  /* --------------------------------------------------------------------------
     6. 7 页整屏翻页引擎 + 现货页稳定二次滑动保护
     -------------------------------------------------------------------------- */
  const progressBar = $("#progress");
  const pagerCur = $("#pagerCur");
  const pagerDots = $$("#pager .pager__dots button");
  const navBtns = $$(".nav-dock button[data-nav]");

  function syncDeckUI(idx) {
    if (pagerCur) pagerCur.textContent = String(idx + 1).padStart(2, "0");
    pagerDots.forEach((btn, i) => btn.classList.toggle("is-active", i === idx));

    const group = slides[idx]?.dataset.group || "hero";
    navBtns.forEach((btn) => btn.classList.toggle("is-active", btn.dataset.nav === group));

    if (progressBar) {
      const ratio = (idx + 1) / totalSlides;
      if (hasGSAP) {
        gsap.to(progressBar, { scaleX: ratio, duration: 0.55, ease: "power3.out" });
      } else {
        progressBar.style.transform = `scaleX(${ratio})`;
      }
    }
    syncStockCursorVisibility();
  }

  function goToSlide(targetIdx) {
    const nextIdx = Math.max(0, Math.min(totalSlides - 1, targetIdx));
    if (nextIdx === state.current || state.isAnimating) return;

    const prevIdx = state.current;
    const prevSlide = slides[prevIdx];
    const nextSlide = slides[nextIdx];
    const dir = nextIdx > prevIdx ? 1 : -1;

    state.isAnimating = true;
    state.current = nextIdx;
    clearStockEdgeGuard();
    syncDeckUI(nextIdx);

    const nextScroll = $(".slide__scroll", nextSlide);
    if (nextScroll) {
      if (dir === 1) {
        nextScroll.scrollTop = 0;
      } else if (nextIdx === MANIFESTO_IDX) {
        nextScroll.scrollTop = Math.max(0, nextScroll.scrollHeight - nextScroll.clientHeight);
      }
    }
    if (nextIdx === MANIFESTO_IDX) {
      if (mfsPhysics.introTween) {
        mfsPhysics.introTween.kill();
        mfsPhysics.introTween = null;
      }
      mfsPhysics.prevTop = nextScroll ? nextScroll.scrollTop : 0;
      mfsPhysics.skew = 0;
      mfsPhysics.introProgress = !nextScroll || nextScroll.scrollTop < 10 ? 0 : 1;
      updateManifestoParallax();
    }

    if (!hasGSAP || reduceMotion) {
      prevSlide.classList.remove("is-current");
      nextSlide.classList.add("is-current");
      state.isAnimating = false;
      animateSlideIn(nextIdx);
      return;
    }

    prevSlide.classList.remove("is-current");
    prevSlide.classList.add("is-leaving");
    nextSlide.classList.add("is-entering");

    const easeName = window.CustomEase ? "deckEase" : "power4.inOut";
    const brutalEase = window.CustomEase ? "brutal" : "power4.out";
    const clearAll = "transform,opacity,clipPath,zIndex,filter";
    const txStage = $("#txStage");
    const txRibs = $("#txRibs");
    const txRibItems = txRibs ? $$(".tx-rib", txRibs) : [];
    const txScan = $("#txScan");
    const txScanLine = $("#txScanLine");
    const txScanHalo = $("#txScanHalo");
    const txRing = $("#txRing");

    const cleanupTx = () => {
      if (txStage) txStage.classList.remove("is-active");
      if (txRibs) gsap.set(txRibs, { visibility: "hidden", clearProps: "opacity" });
      if (txRibItems.length) gsap.set(txRibItems, { clearProps: "transform,opacity" });
      if (txScan) gsap.set(txScan, { visibility: "hidden", clearProps: "opacity" });
      if (txScanLine) gsap.set([txScanLine, txScanHalo], { clearProps: "top,transform,opacity" });
      if (txRing) gsap.set(txRing, { visibility: "hidden", clearProps: "transform,opacity" });
    };

    const tl = gsap.timeline({
      onComplete: () => {
        cleanupTx();
        prevSlide.classList.remove("is-leaving");
        gsap.set(prevSlide, { clearProps: clearAll });
        nextSlide.classList.remove("is-entering");
        nextSlide.classList.add("is-current");
        gsap.set(nextSlide, { clearProps: clearAll });
        state.isAnimating = false;
        if (nextIdx === MANIFESTO_IDX) updateManifestoParallax();
      },
    });

    // 4 套光学动效转场（1↔2 长虹折射 / 2↔3 激光扫描 / 3↔4 建筑光环推镜 / 4↔5 信号断帧切黑）
    let mode = "ringzoom";
    if (nextIdx === FINALE_IDX || prevIdx === FINALE_IDX) {
      mode = "signal";
    } else if (
      (prevIdx === 0 && nextIdx === MANIFESTO_IDX) ||
      (prevIdx === MANIFESTO_IDX && nextIdx === 0)
    ) {
      mode = "ribs";
    } else if (
      (prevIdx === MANIFESTO_IDX && nextIdx === TERMS_IDX) ||
      (prevIdx === TERMS_IDX && nextIdx === MANIFESTO_IDX)
    ) {
      mode = "scan";
    } else if (
      (prevIdx === TERMS_IDX && nextIdx === STOCK_IDX) ||
      (prevIdx === STOCK_IDX && nextIdx === TERMS_IDX)
    ) {
      mode = "ringzoom";
    }

    if (mode === "ribs" && txStage && txRibs && txRibItems.length) {
      // 01 首页 ↔ 02 免责宣言：长虹折射扫过（8 道半透明光学折射细纹错峰横掠）
      txStage.classList.add("is-active");
      gsap.set(txRibs, { visibility: "visible", opacity: 1 });
      gsap.set(prevSlide, { zIndex: 2, scale: 1, opacity: 1 });
      gsap.set(nextSlide, { zIndex: 4, scale: 1.04, opacity: 0, filter: "contrast(1.4)" });
      gsap.set(txRibItems, { scaleY: 0, transformOrigin: dir === 1 ? "50% 100%" : "50% 0%", opacity: 0.9 });

      tl.to(
        txRibItems,
        {
          scaleY: 1,
          duration: 0.34,
          stagger: { each: 0.025, from: dir === 1 ? "start" : "end" },
          ease: "power3.inOut",
        },
        0
      );
      tl.to(prevSlide, { scale: 0.94, opacity: 0, duration: 0.42, ease: "power2.in" }, 0.08);
      tl.to(nextSlide, { scale: 1, opacity: 1, filter: "contrast(1)", duration: 0.52, ease: brutalEase }, 0.28);
      tl.to(
        txRibItems,
        {
          scaleY: 0,
          transformOrigin: dir === 1 ? "50% 0%" : "50% 100%",
          opacity: 0,
          duration: 0.36,
          stagger: { each: 0.022, from: dir === 1 ? "start" : "end" },
          ease: "power3.inOut",
        },
        0.38
      );
      tl.call(() => animateSlideIn(nextIdx), null, 0.3);
    } else if (mode === "scan" && txStage && txScan && txScanLine && txScanHalo) {
      // 02 免责宣言 ↔ 03 交易条款：单条水平激光扫描（光过之处 1:1 实时改写画面）
      const sTop = dir === 1 ? "100%" : "0%";
      const eTop = dir === 1 ? "0%" : "100%";
      const sClip = dir === 1 ? "inset(100% 0% 0% 0%)" : "inset(0% 0% 100% 0%)";

      txStage.classList.add("is-active");
      gsap.set(txScan, { visibility: "visible", opacity: 1 });
      gsap.set([txScanLine, txScanHalo], { top: sTop, opacity: 1 });
      gsap.set(prevSlide, { zIndex: 2, scale: 1, filter: "brightness(1)" });
      gsap.set(nextSlide, { zIndex: 4, clipPath: sClip, scale: 1.04, opacity: 1 });

      tl.to(prevSlide, { scale: 0.94, filter: "brightness(0.42)", duration: 0.78, ease: easeName }, 0);
      tl.to(nextSlide, { clipPath: "inset(0% 0% 0% 0%)", scale: 1, duration: 0.78, ease: easeName }, 0);
      tl.to([txScanLine, txScanHalo], { top: eTop, duration: 0.78, ease: easeName }, 0);
      tl.to([txScanLine, txScanHalo], { opacity: 0, duration: 0.2 }, 0.62);
      tl.call(() => animateSlideIn(nextIdx), null, 0.34);
    } else if (mode === "signal") {
      // 04 现货清单 ↔ 05 终章：信号断帧切黑（2 次短促高对比错位跳闪后切黑，终章直接砸出）
      gsap.set(prevSlide, { zIndex: 3, x: 0, opacity: 1, filter: "contrast(1)" });
      gsap.set(nextSlide, { zIndex: 4, opacity: 0, scale: 1.04 });

      tl.to(prevSlide, { x: -16, filter: "contrast(2.2) brightness(1.3)", duration: 0.06 }, 0);
      tl.to(prevSlide, { x: 12, opacity: 0.25, filter: "contrast(0.6) grayscale(1)", duration: 0.06 }, 0.06);
      tl.to(prevSlide, { x: -8, opacity: 0.85, filter: "contrast(2.5)", duration: 0.05 }, 0.12);
      tl.to(prevSlide, { x: 0, opacity: 0, duration: 0.06 }, 0.17);
      tl.to(nextSlide, { opacity: 1, scale: 1, duration: 0.46, ease: brutalEase }, 0.25);
      tl.call(() => animateSlideIn(nextIdx), null, 0.25);
    } else {
      // 03 交易条款 ↔ 04 现货清单（及跨页直跳）：建筑光环推镜
      gsap.set(prevSlide, { zIndex: 2, scale: 1, opacity: 1, filter: "blur(0px)" });
      gsap.set(nextSlide, { zIndex: 4, scale: dir === 1 ? 0.9 : 1.1, opacity: 0, filter: "blur(8px)" });

      if (txStage && txRing) {
        txStage.classList.add("is-active");
        gsap.set(txRing, { visibility: "visible", scale: dir === 1 ? 0.25 : 2.2, opacity: 0 });
        tl.to(txRing, { opacity: 0.9, duration: 0.22, ease: "power2.out" }, 0);
        tl.to(txRing, { scale: dir === 1 ? 2.4 : 0.2, opacity: 0, duration: 0.72, ease: "power3.out" }, 0.04);
      }

      tl.to(prevSlide, { scale: dir === 1 ? 1.12 : 0.9, opacity: 0, filter: "blur(8px)", duration: 0.52, ease: "power2.inOut" }, 0);
      tl.to(nextSlide, { scale: 1, opacity: 1, filter: "blur(0px)", duration: 0.66, ease: brutalEase }, 0.16);
      tl.call(() => animateSlideIn(nextIdx), null, 0.28);
    }
  }

  const guideModal = $("#guideModal");

  function isOverlayOpen() {
    return (
      gate.classList.contains("is-open") ||
      modal.classList.contains("is-open") ||
      !!guideModal?.classList.contains("is-open")
    );
  }

  // 现货页专属：纯静默二次滑动保护（无画面抖动、无提示条，仅静默吸收惯性，停顿后再滑一次才翻页）
  const stockScroller = $("#stockScroller");

  function clearStockEdgeGuard() {
    state.stockEdge.dir = 0;
    state.stockEdge.armedAt = 0;
    state.stockEdge.lastEventAt = 0;
    state.stockEdge.prevAbsDy = 0;
    clearTimeout(state.stockEdge.expireTimer);
  }

  stockScroller?.addEventListener(
    "scroll",
    () => {
      if (state.stockEdge.dir === 0) return;
      const topDist = stockScroller.scrollTop;
      const botDist = stockScroller.scrollHeight - (stockScroller.scrollTop + stockScroller.clientHeight);
      if (state.stockEdge.dir < 0 && topDist > 24) clearStockEdgeGuard();
      if (state.stockEdge.dir > 0 && botDist > 24) clearStockEdgeGuard();
    },
    { passive: true }
  );

  function handleStockBoundaryPush(dir, absDy) {
    const now = performance.now();
    const edge = state.stockEdge;

    if (edge.dir === dir && now - edge.armedAt <= 6000) {
      const gap = now - edge.lastEventAt;
      const isCleanPause = gap >= 180 && absDy >= 6;
      const isNewSpike = absDy > edge.prevAbsDy * 1.55 && absDy >= 14 && now - edge.armedAt >= 180;

      if (isCleanPause || isNewSpike) {
        clearStockEdgeGuard();
        state.wheelLockUntil = now + 820;
        goToSlide(state.current + dir);
        return;
      }

      edge.prevAbsDy = absDy;
      edge.lastEventAt = now;
      return;
    }

    if (absDy < 8) return;
    clearStockEdgeGuard();
    edge.dir = dir;
    edge.armedAt = now;
    edge.lastEventAt = now;
    edge.prevAbsDy = absDy;
    edge.expireTimer = setTimeout(clearStockEdgeGuard, 6000);
  }

  // 滚轮 / 触控板翻页
  window.addEventListener(
    "wheel",
    (e) => {
      if (isOverlayOpen()) return;
      const dy = e.deltaY;
      const absDy = Math.abs(dy);
      if (absDy < 1) return;

      const curSlide = slides[state.current];
      const scroller = $(".slide__scroll", curSlide);
      const dir = dy > 0 ? 1 : -1;

      if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
        const atTop = scroller.scrollTop <= 2;
        const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
        if (dir > 0 && !atBottom) return;
        if (dir < 0 && !atTop) return;
      }

      e.preventDefault();

      if (state.current === STOCK_IDX) {
        if (state.isAnimating) return;
        handleStockBoundaryPush(dir, absDy);
        return;
      }

      if (absDy < 12) return;
      const now = performance.now();
      if (state.isAnimating || now < state.wheelLockUntil) return;
      state.wheelLockUntil = now + 880;
      goToSlide(state.current + dir);
    },
    { passive: false }
  );

  // 键盘上下翻页（Shift+G 可随时重新拉下进场闸门调试）
  window.addEventListener("keydown", (e) => {
    if (e.shiftKey && e.key.toLowerCase() === "g" && !/^(INPUT|TEXTAREA)$/.test(e.target?.tagName || "")) {
      e.preventDefault();
      if (gateInput) gateInput.value = "";
      openGate();
      return;
    }
    if (isOverlayOpen()) return;
    if (["ArrowDown", "PageDown", " "].includes(e.key)) {
      e.preventDefault();
      goToSlide(state.current + 1);
    } else if (["ArrowUp", "PageUp"].includes(e.key)) {
      e.preventDefault();
      goToSlide(state.current - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      goToSlide(0);
    } else if (e.key === "End") {
      e.preventDefault();
      goToSlide(totalSlides - 1);
    }
  });

  // 移动端触摸翻页（过滤横向滑动与多指触控，防止误翻页与双指缩放）
  let touchStartX = 0;
  let touchStartY = 0;
  let isMultiTouch = false;
  window.addEventListener("gesturestart", (e) => { e.preventDefault(); }, { passive: false });
  window.addEventListener(
    "touchstart",
    (e) => {
      isMultiTouch = e.touches.length > 1;
      touchStartX = e.touches[0]?.clientX || 0;
      touchStartY = e.touches[0]?.clientY || 0;
    },
    { passive: true }
  );
  window.addEventListener(
    "touchend",
    (e) => {
      if (isMultiTouch || isOverlayOpen()) return;
      const endX = e.changedTouches[0]?.clientX || 0;
      const endY = e.changedTouches[0]?.clientY || 0;
      const diffX = touchStartX - endX;
      const diff = touchStartY - endY;
      if (Math.abs(diff) < 48 || Math.abs(diff) < Math.abs(diffX) * 1.2) return;

      const curSlide = slides[state.current];
      const scroller = $(".slide__scroll", curSlide);
      const dir = diff > 0 ? 1 : -1;

      if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
        const atTop = scroller.scrollTop <= 2;
        const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
        if (dir > 0 && !atBottom) return;
        if (dir < 0 && !atTop) return;
      }

      if (state.current === STOCK_IDX) {
        if (!state.isAnimating) handleStockBoundaryPush(dir, 50);
        return;
      }

      goToSlide(state.current + dir);
    },
    { passive: true }
  );

  // 绑定跳转按钮
  document.addEventListener("click", (e) => {
    const trigger = e.target.closest("[data-goto]");
    if (!trigger) return;
    const idx = Number(trigger.dataset.goto);
    if (!Number.isNaN(idx)) goToSlide(idx);
  });

  // 磁吸按钮
  function initMagneticCTA() {
    if (!hasGSAP || reduceMotion || !matchMedia("(hover: hover)").matches) return;
    const mag = $(".js-magnetic");
    if (!mag) return;
    const qx = gsap.quickTo(mag, "x", { duration: 0.45, ease: "power3.out" });
    const qy = gsap.quickTo(mag, "y", { duration: 0.45, ease: "power3.out" });
    mag.addEventListener("pointermove", (e) => {
      const r = mag.getBoundingClientRect();
      qx((e.clientX - (r.left + r.width / 2)) * 0.18);
      qy((e.clientY - (r.top + r.height / 2)) * 0.24);
    });
    mag.addEventListener("pointerleave", () => {
      gsap.to(mag, { x: 0, y: 0, duration: 0.7, ease: "elastic.out(1, 0.4)" });
    });
  }

  /* --------------------------------------------------------------------------
     7. 强制进场闸门（红线封条 · 水平劈开）
     -------------------------------------------------------------------------- */
  const gate = $("#gate");
  const gateTop = $("#gateTop");
  const gateBot = $("#gateBot");
  const gateLaser = $("#gateLaser");
  const gateForm = $("#gateForm");
  const gateInput = $("#gateInput");
  const gateErr = $("#gateErr");

  function syncGateReady() {
    if (!gateForm || !gateInput) return;
    const val = (gateInput.value || "").trim().replace(/\s+/g, "");
    const phraseChars = [...GATE_PHRASE];
    let matched = 0;
    for (let i = 0; i < phraseChars.length; i++) {
      if (val[i] === phraseChars[i]) matched += 1;
    }
    const ready = val === GATE_PHRASE;
    gateForm.classList.toggle("is-ready", ready);
    if (gateLaser) {
      gateLaser.style.transform = `translateY(-50%) scaleX(${(matched / phraseChars.length).toFixed(3)})`;
    }
  }

  gateInput?.addEventListener("input", () => {
    syncGateReady();
    if (gateErr.textContent) gateErr.textContent = "";
  });

  function openGate() {
    document.body.classList.add("is-gate-open");
    gate.classList.add("is-open");
    gateErr.textContent = "";
    if (hasGSAP) {
      gsap.set([gateTop, gateBot], { yPercent: 0, opacity: 1 });
      if (gateLaser) gsap.set(gateLaser, { opacity: 1, clearProps: "scaleY" });
      gsap.fromTo(gate, { opacity: 0 }, { opacity: 1, duration: 0.36, ease: "power2.out" });
    }
    syncGateReady();
    syncStockCursorVisibility();
    setTimeout(() => gateInput?.focus(), 220);
  }

  function closeGate(immediate = false) {
    if (immediate || !hasGSAP || reduceMotion) {
      gate.classList.remove("is-open");
      document.body.classList.remove("is-gate-open");
      syncStockCursorVisibility();
      animateSlideIn(state.current);
      return;
    }

    const easeName = window.CustomEase ? "deckEase" : "power4.inOut";
    const tl = gsap.timeline({
      onComplete: () => {
        gate.classList.remove("is-open");
        gsap.set(gate, { clearProps: "opacity" });
        gsap.set([gateTop, gateBot], { clearProps: "transform,opacity" });
        if (gateLaser) gsap.set(gateLaser, { clearProps: "transform,opacity" });
        syncStockCursorVisibility();
      },
    });

    // 解锁瞬间：中轴红线拉满闪切，上下两半沿封条干脆拉开
    if (gateLaser) {
      tl.to(gateLaser, { scaleX: 1, scaleY: 2.2, opacity: 1, duration: 0.14, ease: "power2.out" }, 0);
      tl.to(gateLaser, { opacity: 0, duration: 0.22, ease: "power2.in" }, 0.18);
    }
    tl.to(
      gateTop,
      {
        yPercent: -102,
        duration: 0.72,
        ease: easeName,
        onStart: () => {
          document.body.classList.remove("is-gate-open");
          setTimeout(() => animateSlideIn(state.current), 140);
        },
      },
      0.14
    );
    tl.to(gateBot, { yPercent: 102, duration: 0.72, ease: easeName }, 0.14);
  }

  gateForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = (gateInput.value || "").trim().replace(/\s+/g, "");
    if (val === GATE_PHRASE) {
      state.accepted = true;
      localStorage.setItem(STORAGE.GATE, "1");
      gateErr.textContent = "";
      closeGate(false);
      toast("已确认全部条款，后果自负");

      if (state.pendingSku) {
        const sku = state.pendingSku;
        state.pendingSku = null;
        setTimeout(() => createOrder(sku), 820);
      }
      return;
    }

    gateErr.textContent = `请原样输入「${GATE_PHRASE}」`;
    if (hasGSAP && gateForm) {
      gsap.fromTo(gateForm, { x: -10 }, { x: 0, duration: 0.42, ease: "elastic.out(1.2, 0.25)", clearProps: "transform" });
    }
    gateInput.select();
  });

  /* --------------------------------------------------------------------------
     8. 现货清单加载、渲染与 GSAP Flip 筛选
     -------------------------------------------------------------------------- */
  const grid = $("#grid");
  const stockCountEl = $("#stockCount");

  function renderBadge(sku, soldOut, stock) {
    if (soldOut) return '<span class="card__badge card__badge--out">已售罄</span>';
    const tags = [`<span class="card__badge card__badge--in">余 ${stock} 件</span>`];
    if (sku.badge) {
      const mapped = BADGE_MAP[String(sku.badge).toUpperCase()];
      if (mapped) {
        tags.push(`<span class="card__badge ${mapped.cls}">${mapped.label}</span>`);
      } else {
        tags.push(`<span class="card__badge card__badge--bulk">${escapeHTML(sku.badge)}</span>`);
      }
    }
    return `<div class="card__badges">${tags.join("")}</div>`;
  }

  function getRestockedSet() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE.RESTOCK) || "[]");
      return new Set(Array.isArray(raw) ? raw : []);
    } catch {
      return new Set();
    }
  }

  function saveRestockedSet(set) {
    try {
      localStorage.setItem(STORAGE.RESTOCK, JSON.stringify([...set]));
    } catch {}
  }

  let promoClockTimer = null;

  function getServerNow() {
    return Math.floor(Date.now() / 1000) + (state.serverClockOffset || 0);
  }

  function getSkuPricing(sku) {
    const orig = Number(sku.original_price ?? sku.price ?? 0);
    const cur = Number(sku.price ?? orig);
    const endsAt = sku.promo_ends_at ? Number(sku.promo_ends_at) : null;
    const active = Boolean(sku.promo_active && cur > 0 && cur < orig && (!endsAt || endsAt > getServerNow()));
    return {
      active,
      price: active ? cur : orig,
      original: orig,
      endsAt: active ? endsAt : null,
    };
  }

  function formatPromoRemain(endsAt) {
    if (!endsAt) return "";
    const left = Math.floor(endsAt - getServerNow());
    if (left <= 0) return "";
    const days = Math.floor(left / 86400);
    const hrs = Math.floor((left % 86400) / 3600);
    const mins = Math.floor((left % 3600) / 60);
    const secs = left % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return days > 0 ? `${days}天 ${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }

  function startPromoClock() {
    if (promoClockTimer) clearInterval(promoClockTimer);
    promoClockTimer = setInterval(() => {
      const now = getServerNow();
      let anyExpired = false;
      (state.skus || []).forEach((s) => {
        if (s.promo_active && s.promo_ends_at && Number(s.promo_ends_at) <= now) {
          s.promo_active = false;
          s.price = Number(s.original_price ?? s.price);
          s.promo_ends_at = null;
          anyExpired = true;
        }
      });

      if (anyExpired) {
        mountCards(state.skus);
        if (state.activeDetailSkuId && modal.classList.contains("is-open")) {
          openSkuDetail(state.activeDetailSkuId, null);
        }
        loadSkus();
        return;
      }

      $$("[data-promo-cd]").forEach((el) => {
        const ends = Number(el.getAttribute("data-promo-cd"));
        const rem = formatPromoRemain(ends);
        const suffix = el.getAttribute("data-promo-suffix") || "";
        if (rem) el.textContent = `${rem}${suffix}`;
      });
    }, 1000);
  }

  function cardHTML(sku, idx) {
    const stock = Number(sku.stock || 0);
    const soldOut = stock <= 0;
    const restocked = soldOut && getRestockedSet().has(sku.id);
    const seq = String(idx + 1).padStart(2, "0");
    const pr = getSkuPricing(sku);
    const cls = ["card", soldOut ? "card--soldout" : "", restocked ? "card--restocked" : "", pr.active ? "card--promo" : ""].filter(Boolean).join(" ");
    const rem = pr.endsAt ? formatPromoRemain(pr.endsAt) : "";

    return `
      <button class="${cls}" type="button" data-sku="${escapeHTML(sku.id)}" data-stock="${stock}">
        <div class="card__top">
          <span>#${seq} · ${escapeHTML(String(sku.id).toUpperCase())}</span>
          ${renderBadge(sku, soldOut, stock)}
        </div>
        <h3 class="card__title">${escapeHTML(sku.title)}</h3>
        <p class="card__desc">${escapeHTML(sku.desc || "现货直发，全套凭据一次性交付")}</p>
        ${
          pr.active
            ? `<div class="card__promo-bar">
                 <span class="card__promo-tag">限时特惠</span>
                 ${
                   pr.endsAt && rem
                     ? `<span class="card__promo-cd" data-promo-cd="${pr.endsAt}" data-promo-suffix=" 后恢复原价">${rem} 后恢复原价</span>`
                     : '<span class="card__promo-cd">特价生效中</span>'
                 }
               </div>`
            : ""
        }
        <div class="card__foot">
          <div class="card__price${pr.active ? " is-promo" : ""}">
            <strong>${formatPriceShort(pr.price)}</strong>
            <span>元</span>
            ${pr.active ? `<s class="card__price-orig">¥${formatPriceShort(pr.original)}</s>` : ""}
          </div>
          <div class="card__meta-right">
            ${
              soldOut
                ? `<span class="card__restock">${restocked ? "已提醒补货 ✓" : "暂无库存 · 提醒补货"}</span>`
                : '<span class="card__go">立即下单 →</span>'
            }
          </div>
        </div>
      </button>
    `;
  }

  function mountCards(skus) {
    state.skus = skus;
    const totalStock = skus.reduce((sum, s) => sum + Math.max(0, Number(s.stock || 0)), 0);
    grid.setAttribute("aria-busy", "false");
    if (!skus.length) {
      grid.innerHTML = '<div class="stock-empty">仓库暂未上架商品，请稍后再来。</div>';
      if (stockCountEl) stockCountEl.textContent = "共 0 类 / 0 件在库";
      return;
    }
    grid.innerHTML = skus.map(cardHTML).join("");

    if (stockCountEl) stockCountEl.textContent = `共 ${skus.length} 类 / ${totalStock} 件在库`;

    applyFilter(state.filter, false);
    startPromoClock();
  }

  function applyFilter(mode, animate = true) {
    state.filter = mode;
    const cards = $$(".card", grid);
    if (!cards.length) return;

    const flipState = animate && hasGSAP && window.Flip && !reduceMotion ? Flip.getState(cards) : null;

    cards.forEach((card) => {
      const hasStock = Number(card.dataset.stock || 0) > 0;
      const hide = mode === "available" && !hasStock;
      card.classList.toggle("is-hidden", hide);
    });

    if (flipState) {
      Flip.from(flipState, {
        duration: 0.55,
        ease: "power3.inOut",
        stagger: 0.03,
        scale: true,
        onEnter: (els) => gsap.fromTo(els, { opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1, duration: 0.35 }),
        onLeave: (els) => gsap.to(els, { opacity: 0, scale: 0.94, duration: 0.25 }),
      });
    }
  }

  async function loadSkus() {
    try {
      const res = await fetch("/api/skus", { cache: "no-store" });
      if (!res.ok) throw new Error("load failed");
      const data = await res.json();
      if (typeof data.server_now === "number") {
        state.serverClockOffset = data.server_now - Math.floor(Date.now() / 1000);
      }
      mountCards(Array.isArray(data.items) ? data.items : []);
    } catch {
      mountCards([]);
    }
  }

  $$(".filter-btn[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.filter || "all";
      $$(".filter-btn[data-filter]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      applyFilter(mode, true);
    });
  });

  async function requestRestock(skuId, card, triggerBtn = null) {
    const set = getRestockedSet();
    if (set.has(skuId)) {
      toast("已提交过补货提醒");
      return;
    }
    if (card && card.dataset.restocking === "1") return;
    if (card) card.dataset.restocking = "1";
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await fetch(`/api/skus/${encodeURIComponent(skuId)}/restock`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.detail || "提交失败，请稍后再试");
        if (triggerBtn) triggerBtn.disabled = false;
        return;
      }
      if (data.already_in_stock) {
        toast("该商品已有现货，正在刷新库存");
        closeModal();
        loadSkus();
        return;
      }
      set.add(skuId);
      saveRestockedSet(set);
      if (card) {
        card.classList.add("card--restocked");
        const label = $(".card__restock", card);
        if (label) label.textContent = "已提醒补货 ✓";
      }
      if (triggerBtn) {
        triggerBtn.textContent = "已提醒补货 ✓";
        triggerBtn.disabled = true;
      }
      toast(data.already_requested ? "已收到你的补货提醒" : "已收到补货提醒，补货后上架");
    } catch {
      toast("网络异常，请稍后再试");
      if (triggerBtn) triggerBtn.disabled = false;
    } finally {
      if (card) delete card.dataset.restocking;
    }
  }

  function openSkuDetail(skuId, card) {
    const sku = state.skus.find((s) => s.id === skuId);
    if (!sku) return toast("商品信息异常，请刷新重试");

    const stock = Number(sku.stock || 0);
    const soldOut = stock <= 0;
    const restocked = soldOut && getRestockedSet().has(sku.id);
    const pr = getSkuPricing(sku);
    const rem = pr.endsAt ? formatPromoRemain(pr.endsAt) : "";
    state.activeDetailSkuId = sku.id;

    openModal();
    panelHead.textContent = `${String(sku.id).toUpperCase()} · ${soldOut ? "已售罄" : `余 ${stock} 件`}`;
    panelTitle.textContent = sku.title;

    const descText = (sku.desc || "").trim();
    const detailText = (sku.detail || "").trim();
    const noticeText = (sku.notice || "").trim();

    panelBody.innerHTML = `
      <div class="sku-detail-meta">
        <div class="sku-detail-price${pr.active ? " is-promo" : ""}">
          <strong>¥${formatPriceShort(pr.price)}</strong>
          ${pr.active ? `<s class="sku-detail-orig">¥${formatPriceShort(pr.original)}</s>` : ""}
          <span>${soldOut ? "当前无货" : `现货余 ${stock} 件`}</span>
        </div>
        ${
          pr.active
            ? `<div class="sku-detail-promo">
                 <span class="card__promo-tag">限时特惠</span>
                 ${
                   pr.endsAt && rem
                     ? `<span class="card__promo-cd" data-promo-cd="${pr.endsAt}" data-promo-suffix=" 后恢复原价">${rem} 后恢复原价</span>`
                     : '<span class="card__promo-cd">特价生效中</span>'
                 }
               </div>`
            : ""
        }
      </div>
      ${descText ? `<p class="sku-detail-sub">${escapeHTML(descText)}</p>` : ""}
      ${
        detailText
          ? `<div class="sku-detail-sec"><div class="sku-detail-label">详细说明</div><div class="sku-detail-text">${escapeHTML(detailText)}</div></div>`
          : ""
      }
      ${
        noticeText
          ? `<div class="sku-notice"><div class="sku-notice__title">注意事项</div><div class="sku-notice__body">${escapeHTML(noticeText)}</div></div>`
          : ""
      }
      <div class="btn-row" style="margin-top:20px">
        ${
          soldOut
            ? `<button class="btn-solid" type="button" id="detailRestockBtn" ${restocked ? "disabled" : ""}>${restocked ? "已提醒补货 ✓" : "提醒补货"}</button>`
            : `<button class="btn-solid" type="button" id="detailBuyBtn">立即下单（¥${formatPriceShort(pr.price)}）→</button>`
        }
        <button class="btn-ghost" type="button" id="detailCloseBtn">关闭</button>
      </div>
    `;

    $("#detailCloseBtn")?.addEventListener("click", closeModal);
    $("#detailBuyBtn")?.addEventListener("click", () => createOrder(sku.id));
    $("#detailRestockBtn")?.addEventListener("click", (ev) => {
      requestRestock(sku.id, card, ev.currentTarget);
    });
  }

  grid?.addEventListener("click", (e) => {
    const card = e.target.closest(".card");
    if (!card) return;
    const skuId = card.dataset.sku;
    openSkuDetail(skuId, card);
  });

  /* --------------------------------------------------------------------------
     9. 钱包账号 / 电子卡充值 / 余额秒买 / 一次性交付
     -------------------------------------------------------------------------- */
  const modal = $("#modal");
  const panelHead = $("#panelHead");
  const panelTitle = $("#panelTitle");
  const panelBody = $("#panelBody");
  const walletBtn = $("#walletBtn");
  const walletBtnText = $("#walletBtnText");

  const CARD_STATUS_CN = {
    pending: "核验中",
    verifying: "自动核验中",
    verified: "已入账",
    rejected: "已驳回",
  };

  function fmtTimeShort(ts) {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function openModal() {
    modal.classList.add("is-open");
    syncStockCursorVisibility();
  }

  function closeModal() {
    modal.classList.remove("is-open");
    state.activeDetailSkuId = null;
    clearInterval(state.pollTimer);
    clearInterval(state.countdownTimer);
    syncStockCursorVisibility();
  }

  $("#panelClose")?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (guideModal?.classList.contains("is-open")) {
      closeGuideModal();
    } else if (modal.classList.contains("is-open")) {
      closeModal();
    }
  });

  /* --------------------------------------------------------------------------
     9B. 顶栏教程弹窗（双入口：下单与发货 / Google 账号使用）
     -------------------------------------------------------------------------- */
  const guideBtn = $("#guideBtn");
  const guideClose = $("#guideClose");
  const guideTitle = $("#guideTitle");
  const guideProgress = $("#guideProgress");
  const guidePrevBtn = $("#guidePrevBtn");
  const guideNextBtn = $("#guideNextBtn");
  const guideEntries = $$("[data-guide-mode]");
  const guideFmts = $$("[data-guide-fmt]");
  const guideTabGroups = $$("[data-guide-tabs]");
  const guidePanes = $$("[data-guide-pane-mode]");
  const guideStage = $("#guideStage");
  const guideScrollCue = $("#guideScrollCue");
  const guideScrollCueBtn = $("#guideScrollCueBtn");

  function syncGuideScrollCue() {
    if (!guideStage || !guideScrollCue) return;
    const remain = guideStage.scrollHeight - guideStage.clientHeight - guideStage.scrollTop;
    const show = guideModal?.classList.contains("is-open") && remain > 12;
    guideScrollCue.classList.toggle("is-visible", !!show);
  }

  const GUIDE_CONFIG = {
    order: {
      title: "下单与发货教程",
      nextLabels: [
        "下一步：下单与秒发 →",
        "下一步：交易红线 →",
        "看完了，去看账号使用 →",
      ],
    },
    account: {
      title: "Google 账号使用教程",
      nextLabels: [
        "下一步：年龄认证 →",
        "下一步：必守红线 →",
        "下一步：7天后加固 →",
        "已读完，关闭 ×",
      ],
    },
  };
  let guideMode = "order";
  let guideCur = 0;

  function setGuideMode(mode, tabIdx = 0) {
    if (!GUIDE_CONFIG[mode]) return;
    guideMode = mode;
    if (guideTitle) guideTitle.textContent = GUIDE_CONFIG[mode].title;
    guideEntries.forEach((btn) => {
      const active = btn.dataset.guideMode === mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    guideFmts.forEach((el) => { el.hidden = el.dataset.guideFmt !== mode; });
    guideTabGroups.forEach((grp) => { grp.hidden = grp.dataset.guideTabs !== mode; });
    guidePanes.forEach((p) => { p.hidden = p.dataset.guidePaneMode !== mode; });
    setGuideTab(tabIdx);
  }

  function setGuideTab(idx) {
    const cfg = GUIDE_CONFIG[guideMode];
    guideCur = idx;
    const activeGroup = guideTabGroups.find((g) => g.dataset.guideTabs === guideMode);
    if (activeGroup) {
      $$("[data-guide-tab]", activeGroup).forEach((t, i) => {
        const active = i === idx;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", String(active));
      });
    }
    guidePanes.forEach((p) => {
      const active = p.dataset.guidePaneMode === guideMode && Number(p.dataset.guidePane) === idx;
      p.classList.toggle("is-active", active);
    });
    if (guideProgress) guideProgress.style.width = `${((idx + 1) / cfg.nextLabels.length) * 100}%`;
    if (guidePrevBtn) guidePrevBtn.disabled = idx === 0;
    if (guideNextBtn) guideNextBtn.textContent = cfg.nextLabels[idx];
    if (guideStage) guideStage.scrollTop = 0;
    requestAnimationFrame(syncGuideScrollCue);
  }

  function openGuideModal(mode) {
    if (!guideModal) return;
    if (mode && GUIDE_CONFIG[mode]) setGuideMode(mode, 0);
    guideModal.classList.add("is-open");
    guideBtn?.classList.add("is-active");
    syncStockCursorVisibility();
    requestAnimationFrame(syncGuideScrollCue);
  }

  function closeGuideModal() {
    if (!guideModal) return;
    guideModal.classList.remove("is-open");
    guideBtn?.classList.remove("is-active");
    syncStockCursorVisibility();
  }

  guideBtn?.addEventListener("click", () => {
    guideModal?.classList.contains("is-open") ? closeGuideModal() : openGuideModal();
  });
  guideClose?.addEventListener("click", closeGuideModal);
  guideModal?.addEventListener("click", (e) => { if (e.target === guideModal) closeGuideModal(); });
  guideEntries.forEach((btn) => btn.addEventListener("click", () => setGuideMode(btn.dataset.guideMode, 0)));
  guideTabGroups.forEach((grp) => {
    $$("[data-guide-tab]", grp).forEach((t) => {
      t.addEventListener("click", () => setGuideTab(Number(t.dataset.guideTab)));
    });
  });
  guidePrevBtn?.addEventListener("click", () => { if (guideCur > 0) setGuideTab(guideCur - 1); });
  guideNextBtn?.addEventListener("click", () => {
    const labels = GUIDE_CONFIG[guideMode].nextLabels;
    if (guideCur < labels.length - 1) setGuideTab(guideCur + 1);
    else if (guideMode === "order") setGuideMode("account", 0);
    else closeGuideModal();
  });
  guideStage?.addEventListener("scroll", syncGuideScrollCue, { passive: true });
  window.addEventListener("resize", syncGuideScrollCue, { passive: true });
  guideScrollCueBtn?.addEventListener("click", () => {
    if (!guideStage) return;
    guideStage.scrollBy({ top: Math.max(180, guideStage.clientHeight * 0.65), behavior: "smooth" });
  });
  guideStage?.addEventListener("click", (e) => {
    const act = e.target.closest("[data-guide-action]")?.dataset.guideAction;
    if (!act) return;
    if (act === "switch-account") {
      setGuideMode("account", 0);
    } else if (act === "open-wallet") {
      closeGuideModal();
      openWalletModal("topup");
    } else if (act === "goto-stock") {
      closeGuideModal();
      goToSlide(STOCK_IDX);
    }
  });

  panelBody?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    copyText(btn.dataset.copy, btn.dataset.copyMsg || "已复制到剪贴板");
  });

  async function reqJSON(url, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    let body = opts.body;
    if (body && typeof body !== "string") {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const r = await fetch(url, {
      method: opts.method || "GET",
      headers,
      body,
      credentials: "same-origin",
      cache: "no-store",
    });
    const text = await r.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
    if (!r.ok) {
      const err = new Error(data.detail || `请求失败 (${r.status})`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  function syncWalletPill() {
    if (!walletBtn || !walletBtnText) return;
    if (state.wallet && state.wallet.authenticated) {
      walletBtn.classList.add("is-authed");
    } else {
      walletBtn.classList.remove("is-authed");
    }
    walletBtnText.textContent = "钱包";
  }

  async function refreshWallet() {
    try {
      const w = await reqJSON("/api/wallet/me");
      state.wallet = w.authenticated ? w : null;
    } catch {
      state.wallet = null;
    }
    syncWalletPill();
    return state.wallet;
  }

  async function refreshCardLinks() {
    try {
      state.cardLinksMeta = await reqJSON("/api/cards/links");
    } catch {
      state.cardLinksMeta = { items: [], verify_mode: "manual", require_claimed_face: false, contact: "" };
    }
    return state.cardLinksMeta;
  }

  async function openWalletModal(defaultTab = "topup") {
    openModal();
    panelHead.textContent = "站内钱包";
    panelTitle.textContent = "加载中…";
    panelBody.innerHTML = '<div class="status-bar"><span class="status-bar__left"><span class="pulse-dot"></span><span>正在读取钱包状态…</span></span></div>';

    await refreshWallet();
    if (!state.wallet) {
      renderAuthView("login");
      return;
    }
    await refreshCardLinks();
    renderWalletView(defaultTab);
  }

  // 轻量纯 JS SHA-256（兼容 HTTP/HTTPS，避免 crypto.subtle 跨边界开销，专为客户端 PoW 优化）
  const _SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const _SHA256_W = new Uint32Array(64);
  const _SHA256_BUF = new Uint8Array(128);

  function sha256FirstWordAscii(str) {
    const len = str.length;
    const total = ((len + 9 + 63) >> 6) << 6;
    const buf = total <= 128 ? _SHA256_BUF : new Uint8Array(total);
    buf.fill(0, 0, total);
    for (let i = 0; i < len; i++) buf[i] = str.charCodeAt(i) & 0xff;
    buf[len] = 0x80;
    const bitLen = len * 8;
    buf[total - 4] = (bitLen >>> 24) & 0xff;
    buf[total - 3] = (bitLen >>> 16) & 0xff;
    buf[total - 2] = (bitLen >>> 8) & 0xff;
    buf[total - 1] = bitLen & 0xff;

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const W = _SHA256_W;
    const K = _SHA256_K;

    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) {
        const j = off + i * 4;
        W[i] = ((buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const w15 = W[i - 15], w2 = W[i - 2];
        const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
        const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return h0;
  }

  async function solvePow(nonce, bits, signal) {
    if (!nonce || !bits) return "";
    const shift = 32 - bits;
    const prefix = `${nonce}:`;
    let counter = 0;
    const BATCH = 4000;
    while (!signal.cancelled) {
      const end = counter + BATCH;
      for (; counter < end; counter++) {
        if ((sha256FirstWordAscii(prefix + counter) >>> shift) === 0) {
          return String(counter);
        }
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    return null;
  }

  let _authPowSignal = null;

  async function renderAuthView(mode = "login") {
    if (_authPowSignal) _authPowSignal.cancelled = true;
    panelHead.textContent = "站内钱包";
    panelTitle.textContent = mode === "login" ? "登录站内钱包" : "注册站内钱包";

    let chg = null;
    let powPromise = null;

    const startChallenge = async () => {
      if (_authPowSignal) _authPowSignal.cancelled = true;
      const sig = { cancelled: false };
      _authPowSignal = sig;
      chg = null;
      powPromise = null;
      try {
        chg = await reqJSON("/api/auth/challenge");
      } catch {
        return null;
      }
      if (sig.cancelled) return null;
      powPromise = solvePow(chg.nonce, chg.bits, sig);
      return chg;
    };

    if (mode === "register") {
      await startChallenge();
    }

    panelBody.innerHTML = `
      <div class="w-tabs">
        <button type="button" class="w-tab ${mode === "login" ? "is-active" : ""}" id="tabAuthLogin">登录</button>
        <button type="button" class="w-tab ${mode === "register" ? "is-active" : ""}" id="tabAuthReg">注册新钱包</button>
      </div>

      <form class="w-form" id="authForm" autocomplete="off">
        <div class="w-field">
          <label for="authUser">用户名（3~24 位字母、数字、下划线或横杠）</label>
          <input id="authUser" type="text" placeholder="例如 buyer_001" required>
        </div>
        <div class="w-field">
          <label for="authPass">密码（${mode === "register" ? "6~64 位，请牢记，本站无找回功能" : "输入你的密码"}）</label>
          <input id="authPass" type="password" placeholder="输入密码" required>
        </div>
        <div class="w-auth-slot">
          ${
            mode === "register"
              ? `
            <div class="w-field">
              <label for="authChg">图形防刷验证（点击图片可刷新）</label>
              <div class="w-challenge-row">
                <img class="w-challenge-img" id="authChgImg" src="${chg ? chg.image : ""}" alt="图形验证码" title="点击刷新验证码">
                <input id="authChg" type="number" inputmode="numeric" placeholder="输入得数" required>
              </div>
            </div>`
              : `<p class="w-auth-tip">仅支持站内钱包余额买货秒发；密码无找回功能，请自行妥善保存。</p>`
          }
        </div>
        <div class="w-err" id="authErr"></div>
        <button class="btn-solid" id="authSubmitBtn" type="submit">${mode === "login" ? "登录钱包 →" : "创建钱包并登录 →"}</button>
      </form>
    `;

    const refreshCaptchaUI = async () => {
      const imgEl = $("#authChgImg");
      const inpEl = $("#authChg");
      const fresh = await startChallenge();
      if (fresh && imgEl) imgEl.src = fresh.image;
      if (inpEl) inpEl.value = "";
    };

    $("#tabAuthLogin")?.addEventListener("click", () => renderAuthView("login"));
    $("#tabAuthReg")?.addEventListener("click", () => renderAuthView("register"));
    $("#authChgImg")?.addEventListener("click", () => {
      refreshCaptchaUI();
    });
    $("#authUser")?.focus();

    $("#authForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("#authErr");
      const btnEl = $("#authSubmitBtn");
      errEl.textContent = "";
      const origText = btnEl ? btnEl.textContent : "";
      try {
        if (mode === "login") {
          await reqJSON("/api/auth/login", {
            method: "POST",
            body: { username: $("#authUser").value.trim(), password: $("#authPass").value },
          });
        } else {
          if (!chg) await refreshCaptchaUI();
          if (!chg) throw new Error("验证码加载失败，请稍后重试");
          if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = "安全校验中…";
          }
          const powNonce = await powPromise;
          if (powNonce === null) return;
          if (btnEl) btnEl.textContent = "正在创建钱包…";
          await reqJSON("/api/auth/register", {
            method: "POST",
            body: {
              username: $("#authUser").value.trim(),
              password: $("#authPass").value,
              challenge_token: chg.token,
              challenge_answer: $("#authChg") ? $("#authChg").value.trim() : "",
              pow_nonce: powNonce,
            },
          });
        }
        if (_authPowSignal) _authPowSignal.cancelled = true;
        await Promise.all([refreshWallet(), refreshCardLinks()]);
        toast("已登录钱包");
        if (state.pendingSku) {
          const sku = state.pendingSku;
          state.pendingSku = null;
          createOrder(sku);
        } else {
          renderWalletView("topup");
        }
      } catch (err) {
        errEl.textContent = err.message;
        if (mode === "register" && !/过于频繁|繁忙|较多/.test(err.message || "")) {
          refreshCaptchaUI();
        }
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = origText;
        }
      }
    });
  }

  function renderWalletView(activeTab = "topup") {
    const w = state.wallet;
    if (!w) return renderAuthView("login");
    const meta = state.cardLinksMeta || { items: [], verify_mode: "manual", require_claimed_face: false, contact: "" };

    panelHead.textContent = `钱包账号 · ${w.username}`;
    panelTitle.textContent = "电子卡充值与余额管理";

    const linksHtml = (meta.items || []).length
      ? `<div class="card-link-grid">
          ${meta.items
            .map(
              (lk) => `
            <a class="card-link-item" href="${escapeHTML(lk.url)}" target="_blank" rel="noopener">
              <span class="card-link-item__face">¥${formatPriceShort(lk.face_value)}</span>
              <span class="card-link-item__title">${escapeHTML(lk.title)}</span>
              <span class="card-link-item__go">去官方购买 ↗</span>
            </a>`
            )
            .join("")}
        </div>`
      : '<div class="warn-box">店主暂未配置购卡链接，请稍后再试。</div>';

    const recentCards = (w.cards || []).length
      ? `<div class="w-list">
          ${w.cards
            .map(
              (c) => `
            <div class="w-row">
              <div>
                <div>${escapeHTML(c.card_mask)}</div>
                <div class="w-row__sub">${escapeHTML(c.sub_no)} · ${fmtTimeShort(c.created_at)}${c.reject_reason ? ` · ${escapeHTML(c.reject_reason)}` : ""}</div>
              </div>
              <div style="text-align:right">
                <span class="w-tag ${escapeHTML(c.status)}">${escapeHTML(CARD_STATUS_CN[c.status] || c.status)}</span>
                ${c.real_face > 0 ? `<div class="w-row__sub" style="color:#3ddc84">+¥${formatMoney(c.real_face)}</div>` : ""}
              </div>
            </div>`
            )
            .join("")}
        </div>`
      : '<div class="deliver-note" style="margin-top:12px">暂无卡密提交记录。</div>';

    const topupHtml = `
      <div style="font-family:var(--f-mono);font-size:11px;color:var(--dim);margin-bottom:8px">STEP 1 · 用微信 / 支付宝在官方渠道购买电子卡</div>
      ${linksHtml}

      <div style="font-family:var(--f-mono);font-size:11px;color:var(--dim);margin-bottom:8px">STEP 2 · 复制 16 位卡密粘贴到下方，核验后按实际面额自动入账</div>
      <form class="w-form" id="cardSubmitForm" autocomplete="off">
        <div class="w-field">
          <label for="cardCodeInput">电子卡卡密（16 位字母数字，支持带横杠或空格）</label>
          <input id="cardCodeInput" type="text" placeholder="XXXX-XXXX-XXXX-XXXX" spellcheck="false" required>
        </div>
        ${
          meta.require_claimed_face
            ? `<div class="w-field">
                <label for="cardFaceSelect">卡面金额（仅供参考，最终以实测面额为准）</label>
                <select id="cardFaceSelect" required>
                  <option value="">请选择面额</option>
                  ${(meta.items || []).map((lk) => `<option value="${lk.face_value}">¥${formatPriceShort(lk.face_value)} — ${escapeHTML(lk.title)}</option>`).join("")}
                </select>
              </div>`
            : ""
        }
        <div class="w-err" id="cardSubmitErr"></div>
        <button class="btn-solid" type="submit">提交卡密充余额 →</button>
      </form>

      <div style="font-family:var(--f-mono);font-size:11px;color:var(--dim);margin-top:18px">最近充值记录（点上方「刷新」查看最新入账状态）</div>
      ${recentCards}
    `;

    const ordersHtml = (w.orders || []).length
      ? `<div class="w-list">
          ${w.orders
            .map(
              (o) => `
            <div class="w-row">
              <div>
                <div>${escapeHTML(o.title)} <span style="color:var(--dim)">· ¥${formatMoney(o.amount)}</span></div>
                <div class="w-row__sub">${escapeHTML(o.order_no)} · ${fmtTimeShort(o.created_at)}</div>
              </div>
              <div>
                ${
                  o.viewed
                    ? '<span class="w-tag">已封存</span>'
                    : `<button type="button" class="copy-btn" data-open-order="${escapeHTML(o.order_no)}">查看账号（仅1次）</button>`
                }
              </div>
            </div>`
            )
            .join("")}
        </div>`
      : '<div class="deliver-note">还没有购买记录。充值余额后可在「现货清单」秒买秒发。</div>';

    const logsHtml = (w.logs || []).length
      ? `<div class="w-list">
          ${w.logs
            .map(
              (l) => `
            <div class="w-row">
              <div>
                <div>${escapeHTML(l.note || l.kind)}</div>
                <div class="w-row__sub">${escapeHTML(l.ref_id || "")} · ${fmtTimeShort(l.created_at)}</div>
              </div>
              <div style="text-align:right">
                <div style="color:${l.delta >= 0 ? "#3ddc84" : "var(--red)"};font-weight:700">${l.delta >= 0 ? "+" : ""}¥${formatMoney(l.delta)}</div>
                <div class="w-row__sub">余 ¥${formatMoney(l.balance_after)}</div>
              </div>
            </div>`
            )
            .join("")}
        </div>`
      : '<div class="deliver-note">暂无余额变动记录。</div>';

    let currentTab = activeTab;

    panelBody.innerHTML = `
      <div class="w-head-bar">
        <div class="w-balance"><small>当前余额</small>¥${formatMoney(w.balance)}</div>
        <div style="display:flex;gap:8px">
          <button type="button" class="copy-btn" id="wRefreshBtn">刷新状态</button>
          <button type="button" class="copy-btn" id="wLogoutBtn">退出账号</button>
        </div>
      </div>

      <div class="w-tabs">
        <button type="button" class="w-tab ${activeTab === "topup" ? "is-active" : ""}" data-wtab="topup">电子卡充值</button>
        <button type="button" class="w-tab ${activeTab === "orders" ? "is-active" : ""}" data-wtab="orders">我的订单 (${(w.orders || []).length})</button>
        <button type="button" class="w-tab ${activeTab === "logs" ? "is-active" : ""}" data-wtab="logs">余额明细</button>
      </div>

      <div class="w-stage">
        <div class="w-pane ${activeTab === "topup" ? "is-active" : ""}" data-wpane="topup">${topupHtml}</div>
        <div class="w-pane ${activeTab === "orders" ? "is-active" : ""}" data-wpane="orders">${ordersHtml}</div>
        <div class="w-pane ${activeTab === "logs" ? "is-active" : ""}" data-wpane="logs">${logsHtml}</div>
      </div>
    `;

    $$("[data-wtab]", panelBody).forEach((b) => {
      b.addEventListener("click", () => {
        currentTab = b.dataset.wtab;
        $$("[data-wtab]", panelBody).forEach((t) => t.classList.toggle("is-active", t.dataset.wtab === currentTab));
        $$("[data-wpane]", panelBody).forEach((p) => p.classList.toggle("is-active", p.dataset.wpane === currentTab));
      });
    });

    $("#wRefreshBtn")?.addEventListener("click", async () => {
      await Promise.all([refreshWallet(), refreshCardLinks()]);
      renderWalletView(currentTab);
      toast("钱包状态已刷新");
    });

    $("#wLogoutBtn")?.addEventListener("click", async () => {
      try { await reqJSON("/api/auth/logout", { method: "POST" }); } catch {}
      state.wallet = null;
      syncWalletPill();
      toast("已退出钱包账号");
      renderAuthView("login");
    });

    $("#cardSubmitForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("#cardSubmitErr");
      errEl.textContent = "";
      const code = $("#cardCodeInput").value.trim();
      const faceSel = $("#cardFaceSelect");
      const claimed = faceSel && faceSel.value ? parseFloat(faceSel.value) : null;
      try {
        const res = await reqJSON("/api/cards/submit", {
          method: "POST",
          body: { card_code: code, claimed_face: claimed },
        });
        toast(res.note || "卡密已提交");
        await refreshWallet();
        renderWalletView("topup");
      } catch (err) {
        errEl.textContent = err.message;
      }
    });

    $$("[data-open-order]", panelBody).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const no = btn.dataset.openOrder;
        try {
          const d = await reqJSON(`/api/orders/${encodeURIComponent(no)}`);
          renderDeliveredView(d, "");
        } catch (err) {
          toast(err.message);
        }
      });
    });
  }

  walletBtn?.addEventListener("click", () => openWalletModal("topup"));

  async function createOrder(skuId) {
    if (!state.accepted) {
      state.pendingSku = skuId;
      openGate();
      return;
    }

    const sku = state.skus.find((s) => s.id === skuId);
    if (!sku) return toast("商品信息异常，请刷新重试");

    await refreshWallet();
    if (!state.wallet) {
      state.pendingSku = skuId;
      openModal();
      renderAuthView("login");
      toast("请先登录或注册站内钱包");
      return;
    }

    const bal = Number(state.wallet.balance || 0);
    const pr = getSkuPricing(sku);
    const price = pr.price;
    const rem = pr.endsAt ? formatPromoRemain(pr.endsAt) : "";
    state.activeDetailSkuId = null;
    openModal();

    if (bal < price) {
      const diff = Math.max(0.01, price - bal);
      panelHead.textContent = "余额不足";
      panelTitle.textContent = sku.title;
      panelBody.innerHTML = `
        <div class="warn-box">
          <strong>当前余额 ¥${formatMoney(bal)}，购买此商品需要 ¥${formatMoney(price)}（还差 ¥${formatMoney(diff)}）。</strong><br>
          请先购买官方电子卡（京东E卡等）并提交卡密充值到站内钱包，入账后即可秒买秒发。
        </div>
        <div class="btn-row">
          <button class="btn-solid" type="button" id="goTopupBtn">去电子卡充值 →</button>
          <button class="btn-ghost" type="button" id="cancelBuyBtn">返回</button>
        </div>
      `;
      $("#goTopupBtn")?.addEventListener("click", async () => {
        await refreshCardLinks();
        renderWalletView("topup");
      });
      $("#cancelBuyBtn")?.addEventListener("click", closeModal);
      return;
    }

    const after = bal - price;
    panelHead.textContent = `确认余额购买 · 账号 ${state.wallet.username}`;
    panelTitle.textContent = sku.title;
    panelBody.innerHTML = `
      <dl class="kv">
        <dt>商品售价</dt>
        <dd>
          <strong>¥${formatMoney(price)}</strong>
          ${pr.active ? `<s class="sku-detail-orig" style="margin-left:8px">原价 ¥${formatMoney(pr.original)}</s>` : ""}
          ${pr.active && pr.endsAt && rem ? `<span class="card__promo-cd" style="margin-left:8px" data-promo-cd="${pr.endsAt}" data-promo-suffix=" 后恢复原价">${rem} 后恢复原价</span>` : ""}
        </dd>
        <dt>当前钱包余额</dt>
        <dd>¥${formatMoney(bal)}</dd>
        <dt>扣款后剩余</dt>
        <dd>¥${formatMoney(after)}</dd>
        <dt>交付方式</dt>
        <dd>扣款即秒发全套账号凭据（全站仅展示一次）</dd>
      </dl>
      <div class="warn-box" style="margin-top:12px">
        <strong>点击确认即刻扣款并发货。</strong>虚拟账号无售后、不退款，凭据关闭窗口即永久封存，请确保当前方便立刻保存。
      </div>
      <div class="btn-row">
        <button class="btn-solid" type="button" id="confirmBuyBtn">确认扣款 ¥${formatMoney(price)} 并秒发 →</button>
        <button class="btn-ghost" type="button" id="cancelBuyBtn">取消</button>
      </div>
    `;

    $("#cancelBuyBtn")?.addEventListener("click", closeModal);
    $("#confirmBuyBtn")?.addEventListener("click", async () => {
      const btn = $("#confirmBuyBtn");
      btn.disabled = true;
      btn.textContent = "正在扣款并出货…";
      try {
        const order = await reqJSON("/api/orders", {
          method: "POST",
          body: { sku: skuId, agree: true },
        });
        const detail = await reqJSON(`/api/orders/${encodeURIComponent(order.order_no)}?k=${encodeURIComponent(order.secret)}`);
        renderDeliveredView(detail, order.secret);
        await Promise.all([refreshWallet(), loadSkus()]);
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
        btn.textContent = `确认扣款 ¥${formatMoney(price)} 并秒发 →`;
      }
    });
  }

  function renderDeliveredView(d, secret = "") {
    panelHead.textContent = `订单 ${d.order_no} · 已秒发完成`;
    panelTitle.textContent = d.payload ? "账号已交付，请立刻保存" : "该订单内容已封存";

    if (!d.payload) {
      panelBody.innerHTML = `
        <div class="status-bar is-dead">
          <span>已封存 · 一次性展示已失效</span>
        </div>
        <div class="warn-box" style="margin-top:1rem">
          ${escapeHTML(d.note || "该订单已完成发货并展示过一次，系统已永久封存，不再提供二次查看。")}
        </div>
        <div class="btn-row">
          <button class="btn-ghost" type="button" id="closeDoneBtn">关闭窗口</button>
        </div>`;
      $("#closeDoneBtn")?.addEventListener("click", closeModal);
      return;
    }

    panelBody.innerHTML = `
      <div class="status-bar is-done">
        <span>余额已扣款 · 账号已秒发</span>
        <span>${escapeHTML(d.sku || "")}</span>
      </div>

      <div class="deliver-box">
        <div class="deliver-box__head">全套账号凭据（仅此一次展示，离开即永久销毁）</div>
        <pre>${escapeHTML(d.payload)}</pre>
      </div>

      <p class="deliver-note">
        <strong>请立刻复制、下载或截图保存。</strong>关闭此窗口后再次查询将显示「已封存」，不补发、不查询、不协助找回。使用账号产生的一切后果均由买家自行承担。
      </p>

      <div class="btn-row">
        <button class="btn-solid" type="button" id="copyAllBtn">复制全部账号信息</button>
        <button class="btn-ghost" type="button" id="dlBtn">下载 .txt 备份</button>
        <button class="btn-ghost" type="button" id="closeDoneBtn">我已保存，关闭</button>
      </div>
    `;

    $("#copyAllBtn")?.addEventListener("click", () => {
      copyText(d.payload, "已复制全部账号信息，请立刻保存");
    });

    $("#dlBtn")?.addEventListener("click", () => {
      const blob = new Blob([d.payload], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${d.order_no}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      toast("已导出 .txt 文件");
    });

    $("#closeDoneBtn")?.addEventListener("click", async () => {
      try {
        const qs = secret ? `?k=${encodeURIComponent(secret)}` : "";
        await reqJSON(`/api/orders/${encodeURIComponent(d.order_no)}/confirm${qs}`, { method: "POST" });
      } catch {}
      closeModal();
    });
  }

  /* --------------------------------------------------------------------------
     10. 启动入口
     -------------------------------------------------------------------------- */
  function boot() {
    initStockCursor();
    initVisualEngines();
    initManifestoParallax();
    initTermsSlider();
    prepareSplits();
    initMagneticCTA();
    loadSkus();
    refreshWallet();
    syncDeckUI(0);

    const forceGate = new URLSearchParams(window.location.search).get("gate") === "1";
    if (state.accepted && !forceGate) {
      closeGate(true);
    } else {
      openGate();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
