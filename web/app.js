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
  const MANUAL_SURCHARGE = 20;
  const MANUAL_MAX_QTY = 999;
  function getManualSurcharge(sku) {
    if (sku && typeof sku.manual_surcharge === "number" && Number.isFinite(sku.manual_surcharge)) {
      return Math.max(0, sku.manual_surcharge);
    }
    return MANUAL_SURCHARGE;
  }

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
        const atTop = scroller.scrollTop <= 4;
        const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 16;
        if (dir > 0 && !atBottom) return;
        if (dir < 0 && !atTop) return;
      }

      e.preventDefault();

      if (state.current === STOCK_IDX) {
        if (state.isAnimating) return;
        handleStockBoundaryPush(dir, absDy);
        return;
      }

      if (absDy < 4) return;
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
        const atTop = scroller.scrollTop <= 4;
        const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 16;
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
        const qty = state.pendingQty || 1;
        state.pendingSku = null;
        state.pendingQty = 1;
        setTimeout(() => createOrder(sku, qty), 820);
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

  function renderBadge(sku) {
    const tags = [];
    if (sku.badge) {
      const mapped = BADGE_MAP[String(sku.badge).trim().toUpperCase()];
      if (mapped) {
        tags.push(`<span class="card__badge ${mapped.cls}">${mapped.label}</span>`);
      } else {
        tags.push(`<span class="card__badge card__badge--bulk">${escapeHTML(sku.badge)}</span>`);
      }
    }
    return tags.length ? `<div class="card__badges">${tags.join("")}</div>` : "";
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
    const manualEnabled = sku.manual_enabled !== false;
    const surcharge = getManualSurcharge(sku);
    const totalSoldOut = soldOut && !manualEnabled;
    const restocked = soldOut && getRestockedSet().has(sku.id);
    const seq = String(idx + 1).padStart(2, "0");
    const pr = getSkuPricing(sku);
    const cls = [
      "card",
      pr.active ? "card--promo" : "",
      totalSoldOut ? "card--soldout" : soldOut ? "card--auto-out" : "",
      restocked ? "card--restocked" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const rem = pr.endsAt ? formatPromoRemain(pr.endsAt) : "";

    return `
      <button class="${cls}" type="button" data-sku="${escapeHTML(sku.id)}" data-stock="${stock}">
        <div class="card__top">
          <span>#${seq} · ${escapeHTML(String(sku.id).toUpperCase())}</span>
          ${renderBadge(sku)}
        </div>
        <h3 class="card__title">${escapeHTML(sku.title)}</h3>
        ${(sku.desc || "").trim() ? `<p class="card__desc">${escapeHTML(sku.desc.trim())}</p>` : ""}
        <div class="card__foot">
          ${
            pr.active && pr.endsAt && rem
              ? `<div class="card__promo-cd" data-promo-cd="${pr.endsAt}" data-promo-suffix=" 后恢复原价">${rem} 后恢复原价</div>`
              : ""
          }
          <div class="card__price-wrap">
            <div class="card__price${pr.active ? " is-promo" : ""}${soldOut ? " is-out" : ""}">
              <span class="card__price-main">
                <span class="card__price-mode">自助</span>
                <strong>${formatPriceShort(pr.price)}</strong>
                <span class="card__price-unit">元</span>
                ${pr.active ? `<s class="card__price-orig">¥${formatPriceShort(pr.original)}</s>` : ""}
              </span>
              <span class="card__price-stock${soldOut ? " is-out" : ""}">${soldOut ? "已售罄" : `余 ${stock}`}</span>
            </div>
            ${
              manualEnabled
                ? `<div class="card__price${pr.active ? " is-promo" : ""}"><span class="card__price-main"><span class="card__price-mode">人工</span><strong>${formatPriceShort(pr.price + surcharge)}</strong><span class="card__price-unit">元</span>${pr.active ? `<s class="card__price-orig">¥${formatPriceShort(pr.original + surcharge)}</s>` : ""}</span></div>`
                : ""
            }
          </div>
          <div class="card__foot-bar">
            <div class="card__meta-right">
              <span class="card__go">${totalSoldOut ? (restocked ? "已提醒补货 ✓" : "提醒补货 →") : soldOut ? "人工可拍 →" : "立即下单 →"}</span>
            </div>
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
    const manualEnabled = sku.manual_enabled !== false;
    const surcharge = getManualSurcharge(sku);
    const restocked = soldOut && getRestockedSet().has(sku.id);
    const pr = getSkuPricing(sku);
    const rem = pr.endsAt ? formatPromoRemain(pr.endsAt) : "";
    state.activeDetailSkuId = sku.id;

    openModal();
    const totalSoldOut = soldOut && !manualEnabled;
    const stockText = manualEnabled
      ? soldOut
        ? "自助已售罄｜人工"
        : `自助:${stock}｜人工`
      : soldOut
        ? "自助已售罄"
        : `自助:${stock}`;
    const stockHtml = manualEnabled
      ? soldOut
        ? `<span class="stock-out-txt">自助已售罄</span><span class="stock-pill">人工</span>`
        : `<span class="stock-pill">自助:${stock}<span class="stock-sep">｜</span>人工</span>`
      : soldOut
        ? `<span class="stock-out-txt">自助已售罄</span>`
        : `<span class="stock-pill">自助:${stock}</span>`;
    panelHead.textContent = `${String(sku.id).toUpperCase()} · ${stockText}`;
    panelTitle.textContent = sku.title;

    const descText = (sku.desc || "").trim();
    const detailText = (sku.detail || "").trim();
    const noticeText = (sku.notice || "").trim();
    const baseUnitCents = Math.round(Number(pr.price) * 100);
    const manualUnitCents = baseUnitCents + Math.round(surcharge * 100);
    let selectedMode = manualEnabled ? "manual" : "auto";
    let selectedQty = 1;

    function currentMaxQty() {
      return selectedMode === "manual" ? MANUAL_MAX_QTY : Math.max(1, stock);
    }

    function currentUnitCents() {
      return selectedMode === "manual" ? manualUnitCents : baseUnitCents;
    }

    panelBody.innerHTML = `
      <div class="sku-detail-meta">
        <div class="sku-detail-price-wrap">
          <div class="sku-detail-price${pr.active ? " is-promo" : ""}">
            <strong id="detailUnitPrice">¥${formatPriceShort(currentUnitCents() / 100)}</strong>
            ${pr.active ? `<s class="sku-detail-orig" id="detailOrigPrice">¥${formatPriceShort(pr.original + (selectedMode === "manual" ? surcharge : 0))}</s>` : ""}
          </div>
          ${
            pr.active && pr.endsAt && rem
              ? `<div class="card__promo-cd" data-promo-cd="${pr.endsAt}" data-promo-suffix=" 后恢复原价">${rem} 后恢复原价</div>`
              : ""
          }
        </div>
        <span class="sku-detail-stock" id="detailStockLabel">${stockHtml}</span>
      </div>

      <div class="mode-picker" role="radiogroup" aria-label="选择交付方式">
        <button type="button" role="radio" aria-checked="${!soldOut && selectedMode === "auto" ? "true" : "false"}" class="mode-opt${!soldOut && selectedMode === "auto" ? " is-active" : ""}${soldOut ? " is-disabled" : ""}" data-pick-mode="auto" ${soldOut ? "disabled" : ""}>
          <div class="mode-opt__top">
            <span class="mode-opt__title"><span class="mode-opt__radio" aria-hidden="true"></span><span class="mode-opt__name">自助秒发</span></span>
            <strong class="mode-opt__price">¥${formatPriceShort(baseUnitCents / 100)}</strong>
          </div>
          <div class="mode-opt__sub">24h 自动秒发</div>
          <ul class="mode-opt__list">
            <li>绝无售后，不包登录与风控</li>
            <li>含 RT 建议用 <code>Antigravity Tools</code> 导入</li>
          </ul>
          ${soldOut ? '<div class="mode-opt__stamp" aria-hidden="true"><span>已售罄</span></div>' : ""}
        </button>

        <button type="button" role="radio" aria-checked="${manualEnabled && selectedMode === "manual" ? "true" : "false"}" class="mode-opt mode-opt--manual${manualEnabled && selectedMode === "manual" ? " is-active" : ""}${!manualEnabled ? " is-disabled" : ""}" data-pick-mode="manual" ${!manualEnabled ? "disabled" : ""}>
          <div class="mode-opt__top">
            <span class="mode-opt__title"><span class="mode-opt__radio" aria-hidden="true"></span><span class="mode-opt__name">人工包登</span></span>
            <strong class="mode-opt__price">¥${formatPriceShort(manualUnitCents / 100)}${surcharge > 0 ? ` <em>+¥${formatPriceShort(surcharge)}</em>` : ""}</strong>
          </div>
          <div class="mode-opt__sub">约 2～3h 现做 · 非秒回</div>
          <ul class="mode-opt__list">
            <li>做出必包登反重力</li>
            <li>付款后凭 <code>BT</code> 单号发抖音 <strong>${DOUYIN_OWNER_ID}</strong></li>
          </ul>
          ${!manualEnabled ? '<div class="mode-opt__stamp" aria-hidden="true"><span>暂不开放</span></div>' : ""}
        </button>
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
      ${
        totalSoldOut
          ? ""
          : `<div class="sku-detail-qty">
        <div class="sku-detail-qty__lbl">
          <span>购买数量</span>
          <small id="detailMaxHint"></small>
        </div>
        <div class="pay-qty">
          <button type="button" class="pay-qty__btn" id="detailQtyMinus" aria-label="减少数量" disabled>−</button>
          <input type="number" class="pay-qty__input" id="detailQtyInput" min="1" max="${currentMaxQty()}" step="1" value="1" inputmode="numeric" aria-label="购买数量">
          <button type="button" class="pay-qty__btn" id="detailQtyPlus" aria-label="增加数量">+</button>
        </div>
      </div>`
      }
      <div class="btn-row" style="margin-top:16px">
        ${
          totalSoldOut
            ? `<button class="btn-solid" type="button" id="detailRestockBtn" ${restocked ? "disabled" : ""}>${restocked ? "已提醒补货 ✓" : "提醒补自助现货"}</button>
               <button class="btn-ghost" type="button" id="detailCloseBtn" data-close-modal="1">关闭</button>`
            : `<button class="btn-solid" type="button" id="detailBuyBtn" data-buy-sku="${escapeHTML(sku.id)}" data-buy-qty="1" data-buy-mode="${selectedMode}">立即下单 →</button>
               ${
                 soldOut
                   ? `<button class="btn-ghost" type="button" id="detailRestockBtn" ${restocked ? "disabled" : ""}>${restocked ? "已提醒补自助 ✓" : "提醒补自助现货"}</button>`
                   : '<button class="btn-ghost" type="button" id="detailCloseBtn" data-close-modal="1">关闭</button>'
               }`
        }
      </div>
    `;

    const qtyInput = $("#detailQtyInput");
    const qtyMinus = $("#detailQtyMinus");
    const qtyPlus = $("#detailQtyPlus");
    const maxHint = $("#detailMaxHint");
    const unitPriceEl = $("#detailUnitPrice");
    const origPriceEl = $("#detailOrigPrice");
    const buyBtnEl = $("#detailBuyBtn");

    function syncDetailState(nextQty = selectedQty) {
      const mQty = currentMaxQty();
      let n = parseInt(nextQty, 10);
      if (!Number.isFinite(n) || n < 1) n = 1;
      if (n > mQty) n = mQty;
      selectedQty = n;

      const uCents = currentUnitCents();
      if (unitPriceEl) unitPriceEl.textContent = `¥${formatPriceShort(uCents / 100)}`;
      if (origPriceEl) {
        const origVal = pr.original + (selectedMode === "manual" ? surcharge : 0);
        origPriceEl.textContent = `¥${formatPriceShort(origVal)}`;
      }
      if (qtyInput) {
        qtyInput.max = String(mQty);
        qtyInput.value = String(selectedQty);
        qtyInput.readOnly = mQty <= 1;
      }
      if (qtyMinus) qtyMinus.disabled = selectedQty <= 1;
      if (qtyPlus) qtyPlus.disabled = selectedQty >= mQty;
      if (maxHint) {
        maxHint.textContent = selectedMode === "manual" ? `现场现做 · 单次最多 ${MANUAL_MAX_QTY} 件` : mQty > 1 ? `自助现货最多可选 ${mQty} 件` : "自助仅剩 1 件";
      }
      const totalStr = formatPriceShort((uCents * selectedQty) / 100);
      const modeLabel = selectedMode === "manual" ? "人工包登" : "自助秒发";
      if (buyBtnEl) {
        buyBtnEl.dataset.buyQty = String(selectedQty);
        buyBtnEl.dataset.buyMode = selectedMode;
        buyBtnEl.textContent = selectedQty > 1 ? `立即下单 · ${modeLabel} × ${selectedQty}（¥${totalStr}）→` : `立即下单 · ${modeLabel}（¥${totalStr}）→`;
      }
      $$("[data-pick-mode]", panelBody).forEach((b) => {
        const active = !b.disabled && b.dataset.pickMode === selectedMode;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-checked", active ? "true" : "false");
      });
    }

    $$("[data-pick-mode]", panelBody).forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        selectedMode = btn.dataset.pickMode === "manual" ? "manual" : "auto";
        syncDetailState(1);
      });
    });

    qtyMinus?.addEventListener("click", () => syncDetailState(selectedQty - 1));
    qtyPlus?.addEventListener("click", () => syncDetailState(selectedQty + 1));
    qtyInput?.addEventListener("input", () => {
      const raw = qtyInput.value.trim();
      if (raw === "") return;
      syncDetailState(raw);
    });
    qtyInput?.addEventListener("blur", () => syncDetailState(qtyInput.value));

    syncDetailState(1);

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
     9. 支付宝扫码下单 · 全自动秒发 · 免登录订单号提货（含复制留痕）
     -------------------------------------------------------------------------- */
  const modal = $("#modal");
  const panelHead = $("#panelHead");
  const panelTitle = $("#panelTitle");
  const panelBody = $("#panelBody");
  const claimBtn = $("#claimBtn");
  const douyinQrBtn = $("#douyinQrBtn");
  const douyinOwnerQrBtn = $("#douyinOwnerQrBtn");
  let DOUYIN_GROUP_ID = "997068769557";
  const DOUYIN_GROUP_NAME = "BlameThem出海号货源";
  const DOUYIN_GROUP_NOTICE = "换域名防失联、补货第一时间通知与最新公告，均在群内发布。";
  let DOUYIN_GROUP_QR = "/api/media/douyin-group";
  let DOUYIN_OWNER_ID = "allforhumans";
  const DOUYIN_OWNER_NAME = "@BlameThem · 人工包登对接";
  const DOUYIN_OWNER_NOTICE = "仅限【人工发货 / 包登反重力】订单对接：请复制本站 BT 订单号发抖音，核对后人工交付并包登反重力。自助发货商品无售后、不答疑。";
  let DOUYIN_OWNER_QR = "/api/media/douyin-owner";

  function fmtTimeShort(ts) {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  let modalProtected = false;
  let lastGuideCloseAt = 0;

  function openModal() {
    modalProtected = false;
    modal.classList.add("is-open");
    syncStockCursorVisibility();
  }

  let activePayOrderNo = "";

  function closeModal() {
    const hadPendingPay = Boolean(payPollTimer && activePayOrderNo);
    stopPayPolling();
    activePayOrderNo = "";
    modalProtected = false;
    modal.classList.remove("is-open");
    state.activeDetailSkuId = null;
    clearInterval(state.pollTimer);
    clearInterval(state.countdownTimer);
    syncStockCursorVisibility();
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("order")) {
        url.searchParams.delete("order");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } catch {}
    if (hadPendingPay) {
      toast("订单号已自动保存，如需继续可在右上角「提货」查询");
    }
  }

  $("#panelClose")?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => {
    if (e.target !== modal) return;
    if (modalProtected) return;
    if (Date.now() - lastGuideCloseAt < 400) return;
    closeModal();
  });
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
        "下一步：收货与提货 →",
        "下一步：交易铁律 →",
        "看完了，去看账号使用 →",
      ],
    },
    account: {
      title: "Google 账号使用教程",
      nextLabels: [
        "下一步：年龄认证 →",
        "下一步：必守红线 →",
        "下一步：7天后加固 →",
        "下一步：地区与风控 →",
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
  guideClose?.addEventListener("click", (e) => {
    e.stopPropagation();
    lastGuideCloseAt = Date.now();
    closeGuideModal();
  });
  guideModal?.addEventListener("click", (e) => {
    if (e.target === guideModal) {
      e.stopPropagation();
      e.preventDefault();
      lastGuideCloseAt = Date.now();
      closeGuideModal();
    }
  });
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
    } else if (act === "open-claim") {
      closeGuideModal();
      openClaimModal();
    } else if (act === "goto-stock") {
      closeGuideModal();
      goToSlide(STOCK_IDX);
    } else if (act === "open-owner-qr") {
      closeGuideModal();
      openDouyinOwnerModal();
    }
  });

  panelBody?.addEventListener("click", (e) => {
    if (e.target.closest("[data-open-owner-qr]")) {
      openDouyinOwnerModal();
      return;
    }
    const buyBtn = e.target.closest("[data-buy-sku]");
    if (buyBtn) {
      const qVal = Math.max(1, parseInt(buyBtn.dataset.buyQty || "1", 10) || 1);
      const modeVal = buyBtn.dataset.buyMode === "manual" ? "manual" : "auto";
      createOrder(buyBtn.dataset.buySku, qVal, modeVal);
      return;
    }
    if (e.target.closest("[data-close-modal]")) {
      closeModal();
      return;
    }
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
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      const isHtml = /<(?:!doctype|html|head|body)\b/i.test(text);
      data = {
        detail: isHtml
          ? `服务器响应异常 (${r.status})，请稍后重试`
          : text.trim().slice(0, 160),
      };
    }
    if (!r.ok) {
      const err = new Error(data.detail || `请求失败 (${r.status})`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  const RECENT_ORDERS_KEY = "bt_recent_orders_v1";
  let payPollTimer = null;
  let payCountdownTimer = null;

  function stopPayPolling() {
    if (payPollTimer) {
      clearInterval(payPollTimer);
      payPollTimer = null;
    }
    if (payCountdownTimer) {
      clearInterval(payCountdownTimer);
      payCountdownTimer = null;
    }
  }

  function loadRecentOrders() {
    try {
      const raw = JSON.parse(localStorage.getItem(RECENT_ORDERS_KEY) || "[]");
      return Array.isArray(raw) ? raw.slice(0, 6) : [];
    } catch {
      return [];
    }
  }

  function saveRecentOrder(orderNo, skuTitle) {
    if (!orderNo) return;
    try {
      const list = loadRecentOrders().filter((x) => x && x.order_no !== orderNo);
      list.unshift({ order_no: orderNo, sku_title: skuTitle || "", ts: Date.now() });
      localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(list.slice(0, 6)));
    } catch {}
  }

  function reportOrderCopied(orderNo) {
    if (!orderNo) return;
    fetch(`/api/orders/${encodeURIComponent(orderNo)}/copied`, { method: "POST" }).catch(() => {});
  }

  async function loadPublicConfig() {
    try {
      state.pubCfg = await reqJSON("/api/config");
      if (state.pubCfg.douyin_group_id) DOUYIN_GROUP_ID = state.pubCfg.douyin_group_id;
      if (state.pubCfg.douyin_owner_id) DOUYIN_OWNER_ID = state.pubCfg.douyin_owner_id;
      if (state.pubCfg.douyin_group_qr_url) DOUYIN_GROUP_QR = state.pubCfg.douyin_group_qr_url;
      if (state.pubCfg.douyin_owner_qr_url) DOUYIN_OWNER_QR = state.pubCfg.douyin_owner_qr_url;
      const grpBarId = $("#groupBarId");
      if (grpBarId) grpBarId.textContent = DOUYIN_GROUP_ID;
      const grpBarCopy = $("#groupBarCopy");
      if (grpBarCopy) {
        grpBarCopy.dataset.copy = DOUYIN_GROUP_ID;
        grpBarCopy.dataset.copyMsg = `已复制抖音群号 ${DOUYIN_GROUP_ID}`;
      }
    } catch {
      state.pubCfg = {
        merchant_name: "数字服务工作室",
        rule_banner: "本商品为在线即时交付数字凭证，无实体快递物流，一经发出无法回收，售出不退不换、无任何售后。",
        agree_text: "我已知晓并确认：本次购买为在线即时交付的数字凭证服务（无实体快递物流），支付成功后系统自动发放，一经发出无法回收，不支持任何理由退款、换货或售后。",
        agree_ver: "v2026.12",
        pay_ready: false,
      };
    }
    return state.pubCfg;
  }

  function renderDeliveredView(container, res, opts = {}) {
    modalProtected = true;
    const fromClaim = Boolean(opts.fromClaim);
    const items = Array.isArray(res.items) ? res.items : [];
    const allText = items.join("\n\n");
    const ono = res.order_no || "";
    const isManual = (res.delivery_mode || "auto") === "manual";
    saveRecentOrder(ono, res.sku_title || res.sku);

    const backBarHtml =
      fromClaim && typeof opts.onBack === "function"
        ? `<div class="claim-back-bar">
             <button type="button" class="claim-back-btn" id="claimBackBtn">← 查其他订单</button>
           </div>`
        : "";

    const bindBackBtn = () => {
      if (fromClaim && typeof opts.onBack === "function") {
        $("#claimBackBtn", container)?.addEventListener("click", () => opts.onBack());
      }
    };

    const orderMetaHtml = fromClaim
      ? `<div class="order-compact-bar">
           <span class="order-compact-bar__lbl">订单号</span>
           <strong class="order-compact-bar__no">${escapeHTML(ono)}</strong>
           <button type="button" class="order-compact-bar__copy" data-copy="${escapeHTML(ono)}" data-copy-msg="已复制订单号 ${escapeHTML(ono)}">复制</button>
         </div>`
      : `<div class="order-hero-box">
           <div class="order-hero-box__meta">
             <span class="order-hero-box__lbl">本站订单号（随时可用于「提货」复查）</span>
             <strong class="order-hero-box__no">${escapeHTML(ono)}</strong>
           </div>
           <button type="button" class="btn-solid order-hero-box__btn" data-copy="${escapeHTML(ono)}" data-copy-msg="已复制订单号 ${escapeHTML(ono)}">复制订单号</button>
         </div>`;

    const deliverGroupHtml = `
      <div class="deliver-group">
        <div class="deliver-group__main">
          <span class="stock-bar__badge stock-bar__badge--sm">防失联</span>
          <span class="deliver-group__title">抖音群 <strong>${DOUYIN_GROUP_ID}</strong></span>
          <span class="deliver-group__desc">${DOUYIN_GROUP_NOTICE}</span>
        </div>
        <button type="button" class="deliver-group__btn" data-copy="${DOUYIN_GROUP_ID}" data-copy-msg="已复制抖音群号 ${DOUYIN_GROUP_ID}">复制群号</button>
      </div>
    `;

    if (isManual && items.length === 0) {
      if (res.manual_done_at) {
        container.innerHTML = `
          ${backBarHtml}
          <div class="status-bar is-done">
            <span>人工交付已完成 · ${escapeHTML(res.sku_title || res.sku)} × ${res.qty || 1}</span>
          </div>
          ${orderMetaHtml}
          <p class="deliver-note">
            <strong>收款时间：${fmtTimeShort(res.paid_at || res.delivered_at)}</strong> · 实付 ¥${escapeHTML(res.actual_money || formatPriceShort(res.amount))}。<br>
            该订单已由店主于 ${fmtTimeShort(res.manual_done_at)} 标记人工交付完成；如有疑问请凭订单号联系抖音 <strong>${DOUYIN_OWNER_ID}</strong>。
          </p>
        `;
        bindBackBtn();
        return;
      }
      container.innerHTML = `
        ${backBarHtml}
        <div class="order-hero-box order-hero-box--manual">
          <div class="order-hero-box__meta">
            <span class="order-hero-box__lbl">第一步 · 复制本站订单号</span>
            <strong class="order-hero-box__no">${escapeHTML(ono)}</strong>
          </div>
          <button type="button" class="btn-solid order-hero-box__btn" data-copy="${escapeHTML(ono)}" data-copy-msg="已复制订单号 ${escapeHTML(ono)}">复制订单号</button>
        </div>
        <div class="manual-deliver">
          <div class="manual-deliver__lead">第二步 · 发给抖音 <strong>${DOUYIN_OWNER_ID}</strong>，按序现场做号（约 <strong>2～3 小时</strong>，非秒回），<strong>做出必包登反重力</strong>。</div>
          <div class="dy-modal__qr">
            <img src="${DOUYIN_OWNER_QR}" alt="抖音号 ${DOUYIN_OWNER_ID} 二维码" loading="lazy">
          </div>
          <div class="dy-modal__num">抖音号：<strong>${DOUYIN_OWNER_ID}</strong></div>
          <div class="btn-row" style="width:100%">
            <button class="btn-solid" type="button" data-copy="${DOUYIN_OWNER_ID}" data-copy-msg="已复制抖音号 ${DOUYIN_OWNER_ID}">复制抖音号 ${DOUYIN_OWNER_ID}</button>
          </div>
        </div>
        <p class="deliver-note">
          <strong>收款时间：${fmtTimeShort(res.paid_at || res.delivered_at)}</strong> · 实付 ¥${escapeHTML(res.actual_money || formatPriceShort(res.amount))}。<br>
          账号做好并回填后，随时点击顶栏「提货」输入同一订单号 <code>${escapeHTML(ono)}</code> 也可再次查看。
        </p>
      `;
      bindBackBtn();
      return;
    }

    const multiItems = items.length > 1;
    container.innerHTML = `
      ${backBarHtml}
      <div class="status-bar is-done">
        <span>${isManual ? "人工包登已交付" : "已自动发货"} · ${escapeHTML(res.sku_title || res.sku)} × ${res.qty || 1}</span>
      </div>
      ${orderMetaHtml}
      ${items
        .map(
          (plain, idx) => `
        <div class="deliver-box" style="margin-top:12px">
          <div class="deliver-box__head">
            <span>${multiItems ? `账号凭据 #${idx + 1}` : "账号凭据"}</span>
            ${multiItems ? `<button type="button" class="copy-btn" data-claim-copy="${idx}">复制本条</button>` : ""}
          </div>
          <pre>${escapeHTML(plain)}</pre>
        </div>`
        )
        .join("")}
      <p class="deliver-note">
        <strong>发货时间：${fmtTimeShort(res.delivered_at || res.paid_at)}</strong> · 实付 ¥${escapeHTML(res.actual_money || formatPriceShort(res.amount))} · 累计查看 ${res.claim_count || 1} 次。<br>
        请妥善保存账号与订单号，切勿外泄。拿到账号后建议立刻查看「教程 → 账号使用」按步骤登录与加固。
      </p>
      <div class="btn-row">
        <button class="btn-solid" type="button" id="claimCopyAllBtn">${multiItems ? "一键复制全部账号" : "复制账号凭据"}</button>
        <button class="btn-ghost" type="button" id="claimOpenAccGuideBtn">看账号使用教程 →</button>
      </div>
      ${deliverGroupHtml}
    `;

    bindBackBtn();
    $$("[data-claim-copy]", container).forEach((b) => {
      b.addEventListener("click", () => {
        const txt = items[Number(b.dataset.claimCopy)] || "";
        copyText(txt, "已复制账号凭据");
        reportOrderCopied(ono);
      });
    });
    $("#claimCopyAllBtn", container)?.addEventListener("click", () => {
      copyText(allText, multiItems ? "已复制全部账号凭据" : "已复制账号凭据");
      reportOrderCopied(ono);
    });
    $("#claimOpenAccGuideBtn", container)?.addEventListener("click", () => {
      stopPayPolling();
      openGuideModal("account");
    });
  }

  function renderPayQrView(ord) {
    stopPayPolling();
    modalProtected = true;
    const ono = ord.order_no;
    activePayOrderNo = ono;
    saveRecentOrder(ono, ord.sku_title || ord.sku);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("order", ono);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch {}

    const qty = Math.max(1, Number(ord.qty || 1));
    panelHead.textContent = `支付宝扫码支付 · ¥${ord.actual_money || formatPriceShort(ord.amount)}`;
    panelTitle.textContent = qty > 1 ? `${ord.sku_title || ord.sku} × ${qty}` : (ord.sku_title || ord.sku);

    const qrContent = ord.qrcode_url || ord.pay_url || "";
    let qrImgSrc = "";
    if (qrContent) {
      if (typeof window.qrcode === "function") {
        try {
          const qr = window.qrcode(0, "M");
          qr.addData(qrContent);
          qr.make();
          qrImgSrc = qr.createDataURL(6, 2);
        } catch {
          qrImgSrc = "";
        }
      }
      if (!qrImgSrc) {
        qrImgSrc = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(qrContent)}`;
      }
    }
    const jumpUrl = ord.pay_url || ord.qrcode_url || "";

    const exactMoney = ord.actual_money || formatPriceShort(ord.amount);
    const isManual = (ord.delivery_mode || "auto") === "manual";

    panelBody.innerHTML = `
      <div class="pay-order-bar">
        <div class="pay-order-bar__top">
          <div class="pay-order-bar__info">
            <span class="pay-order-bar__lbl">${isManual ? "订单号（人工对接凭证 · 请先复制保存）" : "订单号（提货凭证 · 请先复制保存）"}</span>
            <strong class="pay-order-bar__no">${escapeHTML(ono)}</strong>
          </div>
          <button type="button" class="pay-copy-btn" id="payCopyNoBtn">复制订单号</button>
        </div>
      </div>

      <div class="pay-qr-card">
        <div class="pay-qr-card__price">
          <span class="pay-qr-card__rule">支付宝扫码 · 须严格输入此精确金额<em>${isManual ? "差 1 分无法自动确认收款" : "差 1 分无法自动发货"}</em></span>
          <strong class="pay-qr-card__amt">¥${escapeHTML(exactMoney)}</strong>
        </div>
        ${
          qrImgSrc
            ? `<div class="pay-qr-card__img-wrap"><img src="${qrImgSrc}" alt="支付宝收款二维码" width="210" height="210"></div>`
            : `<p class="xy-step__muted" style="text-align:center">请点击下方按钮前往支付宝收银台完成付款</p>`
        }
        <p class="pay-qr-card__tip" style="margin-top:10px">${isManual ? "付款后 <strong>2～5 秒自动弹出订单号与抖音对接码</strong>，无需刷新。" : "付款后 <strong>2～5 秒自动发货</strong>，无需刷新。"}</p>
        <div class="pay-qr-card__status">
          <span class="pay-pulse"></span>
          <span id="payStatusText">正在等待支付宝到账…</span>
          <strong id="payCountdownText">--:--</strong>
        </div>
      </div>

      <div class="btn-row" style="margin-top:14px">
        ${ord.dev_mock ? `<button class="btn-solid" type="button" id="payDevMockBtn">[本地测试] 模拟付款成功 →</button>` : ""}
        ${!ord.dev_mock && jumpUrl ? `<a class="btn-solid" href="${escapeHTML(jumpUrl)}" target="_blank" rel="noopener noreferrer" style="text-align:center;text-decoration:none">打开支付宝付款 →</a>` : ""}
        <button class="btn-ghost" type="button" id="payCheckNowBtn">我已付款，立即查单</button>
      </div>
    `;

    $("#payCopyNoBtn")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      copyText(ono, "已复制订单号，随时可用于提货复查");
      if (btn) {
        const old = btn.textContent;
        btn.textContent = "已复制 ✓";
        setTimeout(() => {
          btn.textContent = old;
        }, 2000);
      }
    });

    const expAt = Number(ord.expires_at || 0);
    const cdEl = $("#payCountdownText");
    const stEl = $("#payStatusText");

    function updateCountdown() {
      if (!cdEl || !expAt) return;
      const left = Math.max(0, expAt - Math.floor(Date.now() / 1000));
      const m = String(Math.floor(left / 60)).padStart(2, "0");
      const s = String(left % 60).padStart(2, "0");
      cdEl.textContent = `${m}:${s}`;
      if (left <= 0) {
        stopPayPolling();
        if (stEl) stEl.textContent = "订单已超时关闭，请重新下单";
      }
    }
    updateCountdown();
    payCountdownTimer = setInterval(updateCountdown, 1000);

    async function checkStatusOnce(manual = false) {
      if (!modal.classList.contains("is-open")) {
        stopPayPolling();
        return;
      }
      try {
        const res = await reqJSON(`/api/orders/${encodeURIComponent(ono)}/status`);
        if (res.status === "delivered") {
          stopPayPolling();
          activePayOrderNo = "";
          panelHead.textContent = "付款成功 · 已自动发货";
          renderDeliveredView(panelBody, res);
          loadSkus();
          toast("付款成功，账号已自动发放！");
        } else if (res.status === "expired") {
          stopPayPolling();
          if (stEl) stEl.textContent = res.message || "订单已超时关闭，请重新下单";
          if (manual) toast("该订单已超时，请重新下单");
        } else if (manual) {
          toast("暂未检测到到账，请稍等 3 秒再试");
        }
      } catch (err) {
        if (manual) toast(err.message || "查单失败");
      }
    }

    $("#payCheckNowBtn")?.addEventListener("click", () => checkStatusOnce(true));
    $("#payDevMockBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "正在模拟到账发货…";
      try {
        await reqJSON(`/api/dev/orders/${encodeURIComponent(ono)}/mock-pay`, { method: "POST" });
        await checkStatusOnce(true);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "[本地测试] 模拟付款成功 →";
        toast(err.message || "模拟付款失败");
      }
    });
    payPollTimer = setInterval(() => checkStatusOnce(false), 2500);
  }

  function createOrder(skuId, selectedQty = 1, deliveryMode = "auto") {
    const dmode = deliveryMode === "manual" ? "manual" : "auto";
    const maxAllowed = Math.max(1, parseInt(selectedQty, 10) || 1);
    if (!state.accepted) {
      state.pendingSku = skuId;
      state.pendingQty = maxAllowed;
      state.pendingMode = dmode;
      closeModal();
      openGate();
      return;
    }

    const sku = state.skus.find((s) => s.id === skuId);
    if (!sku) return toast("商品信息异常，请刷新重试");
    const manualEnabled = sku.manual_enabled !== false;
    const surcharge = getManualSurcharge(sku);
    if (dmode === "manual" && !manualEnabled) return toast("该商品暂不开放人工包登");
    if (dmode === "auto" && (sku.stock || 0) <= 0) return toast(!manualEnabled ? "该商品自助现货已售罄" : "自助现货已空，请切换人工包登");

    stopPayPolling();
    const pr = getSkuPricing(sku);
    const cfg = state.pubCfg || {};
    const ruleBanner =
      dmode === "manual"
        ? "本单为人工现做包登反重力服务：现场做号约 2～3 小时、非秒回（急单勿拍），付款后复制 BT 订单号发抖音 allforhumans 按序现做，做出必包登反重力；一经开做不支持退款。"
        : cfg.rule_banner || "本商品为在线即时交付数字凭证，无实体快递物流，一经发出无法回收，售出不退不换、无任何售后。";
    const oldDefaultAgree = "我已知晓并确认：本次购买为在线即时交付的数字凭证服务（无实体快递物流），支付成功后系统自动发放，一经发出无法回收，不支持任何理由退款、换货或售后。";
    const newDefaultAgree =
      dmode === "manual"
        ? "我已知晓并确认：支付宝扫码后需手动输入并严格核对页面显示的精确金额（差 1 分无法自动确认收款）；支付成功后页面自动弹出订单号与抖音对接二维码，复制订单号发抖音 allforhumans 按序现场做号（约 2～3 小时，非秒回）。"
        : "我已知晓并确认：支付宝扫码后需手动输入并严格核对页面显示的精确金额（金额不对无法自动发货）；支付成功后系统自动发放数字凭证，即视为履约完成。";
    const agreeText = dmode === "manual" ? newDefaultAgree : (cfg.agree_text && cfg.agree_text !== oldDefaultAgree) ? cfg.agree_text : newDefaultAgree;

    const maxQty = dmode === "manual" ? MANUAL_MAX_QTY : Math.max(1, Number(sku.stock) || 1);
    const qty = Math.min(maxAllowed, maxQty);
    const unitCents = Math.round(Number(pr.price) * 100) + (dmode === "manual" ? Math.round(surcharge * 100) : 0);
    const unitPriceStr = formatPriceShort(unitCents / 100);
    const totalPriceStr = formatPriceShort((unitCents * qty) / 100);
    const displayTitle = dmode === "manual" ? `${sku.title}（人工包登）` : sku.title;

    state.activeDetailSkuId = null;
    openModal();
    panelHead.textContent = `支付宝扫码下单 · ¥${totalPriceStr}`;
    panelTitle.textContent = qty > 1 ? `${displayTitle} × ${qty}` : displayTitle;

    panelBody.innerHTML = `
      <div class="pay-summary-card">
        <div><span>购买商品</span><strong>${escapeHTML(displayTitle)}</strong></div>
        <div><span>购买数量</span><strong>${qty} 件（单价 ¥${unitPriceStr}）</strong></div>
        <div><span>交付方式</span><strong>${dmode === "manual" ? "人工现做（约 2～3h · 非秒回 · 包登反重力）" : "支付宝（24h 自助秒发 · 绝无售后）"}</strong></div>
        <div><span>应付金额</span><strong class="pay-summary-card__amt">¥${totalPriceStr}</strong></div>
      </div>

      <div class="pay-checks__head">
        <span>请点击勾选以下 2 项后继续</span>
        <strong id="payCheckProgress">0 / 2</strong>
      </div>
      <div class="pay-checks">
        <label class="pay-check-card" id="payRuleCard">
          <input class="pay-check-card__input" type="checkbox" id="payRuleChk">
          <span class="pay-check-card__box" aria-hidden="true"></span>
          <span class="pay-check-card__body">
            <span class="pay-check-card__head">
              <span class="pay-check-card__tag">01 / 交易铁律</span>
              <span class="pay-check-card__state" id="payRuleState">必选 · 点此勾选</span>
            </span>
            <span class="pay-check-card__text">${escapeHTML(ruleBanner)}</span>
          </span>
        </label>

        <label class="pay-check-card" id="payAgreeCard">
          <input class="pay-check-card__input" type="checkbox" id="payAgreeChk">
          <span class="pay-check-card__box" aria-hidden="true"></span>
          <span class="pay-check-card__body">
            <span class="pay-check-card__head">
              <span class="pay-check-card__tag">${dmode === "manual" ? "02 / 精确金额与人工对接" : "02 / 精确金额与自动交付"}</span>
              <span class="pay-check-card__state" id="payAgreeState">必选 · 点此勾选</span>
            </span>
            <span class="pay-check-card__text">${escapeHTML(agreeText)}</span>
          </span>
        </label>
      </div>

      <div class="w-err" id="payCreateErr" style="margin-top:10px"></div>

      <div class="pay-confirm-acts">
        <button class="btn-solid pay-create-btn is-pending" type="button" id="payCreateBtn">请先勾选上方 2 项条款（0/2）</button>
        <button class="btn-ghost pay-cancel-btn" type="button" id="payCancelBtn">返回商品详情</button>
      </div>
    `;

    const ruleChk = $("#payRuleChk");
    const agreeChk = $("#payAgreeChk");
    const ruleCard = $("#payRuleCard");
    const agreeCard = $("#payAgreeCard");
    const ruleState = $("#payRuleState");
    const agreeState = $("#payAgreeState");
    const progEl = $("#payCheckProgress");
    const createBtn = $("#payCreateBtn");
    const errEl = $("#payCreateErr");
    let submitting = false;

    function syncCheckUi() {
      const rOk = !!ruleChk?.checked;
      const aOk = !!agreeChk?.checked;
      const done = (rOk ? 1 : 0) + (aOk ? 1 : 0);
      ruleCard?.classList.toggle("is-checked", rOk);
      agreeCard?.classList.toggle("is-checked", aOk);
      if (ruleState) ruleState.textContent = rOk ? "已勾选 ✓" : "必选 · 点此勾选";
      if (agreeState) agreeState.textContent = aOk ? "已勾选 ✓" : "必选 · 点此勾选";
      if (progEl) {
        progEl.textContent = done === 2 ? "2 / 2 ✓" : `${done} / 2`;
        progEl.classList.toggle("is-done", done === 2);
      }
      if (rOk) ruleCard?.classList.remove("is-warn");
      if (aOk) agreeCard?.classList.remove("is-warn");
      createBtn?.classList.toggle("is-pending", done < 2);
      createBtn?.classList.toggle("is-ready", done === 2);
      if (createBtn && !submitting) {
        createBtn.textContent =
          done === 2
            ? "确认条款并生成支付宝付款码 →"
            : done === 1
            ? "还差 1 项未勾选（1/2）"
            : "请先勾选上方 2 项条款（0/2）";
      }
      if (done === 2 && errEl) errEl.textContent = "";
    }

    function shakeCard(el) {
      if (!el) return;
      el.classList.add("is-warn");
      el.classList.remove("is-shake");
      void el.offsetWidth;
      el.classList.add("is-shake");
    }

    ruleChk?.addEventListener("change", syncCheckUi);
    agreeChk?.addEventListener("change", syncCheckUi);

    $("#payCancelBtn")?.addEventListener("click", () => {
      stopPayPolling();
      openSkuDetail(sku.id);
    });

    createBtn?.addEventListener("click", async () => {
      if (submitting) return;
      const rOk = !!ruleChk?.checked;
      const aOk = !!agreeChk?.checked;
      if (!rOk || !aOk) {
        if (!rOk && !aOk) {
          errEl.textContent = "请先勾选上方两项确认条款（01 交易铁律、02 精确金额与自动交付），再生成付款码。";
          shakeCard(ruleCard);
          shakeCard(agreeCard);
        } else if (!rOk) {
          errEl.textContent = "请先勾选「01 / 交易铁律」确认条款。";
          shakeCard(ruleCard);
        } else {
          errEl.textContent = "请先勾选「02 / 精确金额与自动交付」确认条款。";
          shakeCard(agreeCard);
        }
        return;
      }
      submitting = true;
      errEl.textContent = "";
      createBtn.disabled = true;
      createBtn.textContent = "正在生成支付宝付款码…";
      try {
        const ord = await reqJSON("/api/orders/create", {
          method: "POST",
          body: { sku: sku.id, qty, agreed: true, delivery_mode: dmode },
        });
        renderPayQrView(ord);
      } catch (err) {
        submitting = false;
        errEl.textContent = err.message || "拉起支付失败，请稍后重试";
        createBtn.disabled = false;
        createBtn.textContent = "确认条款并生成支付宝付款码 →";
      }
    });
  }

  function openClaimModal(prefillOrderNo = "", autoSubmit = false) {
    stopPayPolling();
    const cfg = state.pubCfg || {};
    const ruleBanner = cfg.rule_banner || "本商品为在线即时交付数字凭证，无实体快递物流，一经发出无法回收，售出不退不换、无任何售后。";
    const recents = loadRecentOrders();

    state.activeDetailSkuId = null;
    openModal();
    panelHead.textContent = "免登录提货 · 订单号查询";
    panelTitle.textContent = "凭本站订单号提取账号";

    const recentHtml = recents.length
      ? `<div class="pay-recent-wrap">
           <span class="pay-recent-wrap__lbl">本机最近订单（点击直接提货）</span>
           <div class="pay-recent-list">
             ${recents
               .map(
                 (r) => `
                   <button type="button" class="pay-recent-item" data-recent-ono="${escapeHTML(r.order_no)}">
                     <span class="pay-recent-item__main">
                       <strong class="pay-recent-item__no">${escapeHTML(r.order_no)}</strong>
                       ${r.sku_title ? `<span class="pay-recent-item__title">${escapeHTML(r.sku_title)}</span>` : ""}
                     </span>
                     <span class="pay-recent-item__go">提货 →</span>
                   </button>`
               )
               .join("")}
           </div>
         </div>`
      : "";

    panelBody.innerHTML = `
      <div class="xy-rule-banner">
        <strong>自动发货 · 随时复查</strong>
        <p>${escapeHTML(ruleBanner)}</p>
      </div>

      ${recentHtml}

      <form class="w-form" id="claimForm" autocomplete="off" style="margin-top:14px">
        <div class="w-field">
          <label for="claimOrderInput">本站订单号（支持随时输入同一订单号复查账号）</label>
          <input id="claimOrderInput" type="text" value="${escapeHTML(prefillOrderNo)}" placeholder="粘贴你的 BT 开头本站订单号" spellcheck="false" required>
        </div>
        <div class="w-err" id="claimErr"></div>
        <button class="btn-solid" id="claimSubmitBtn" type="submit">查询并提货 →</button>
      </form>

      <div id="claimResultBox" style="margin-top:14px"></div>
    `;

    const inputEl = $("#claimOrderInput");
    const errEl = $("#claimErr");
    const resBox = $("#claimResultBox");
    const submitBtn = $("#claimSubmitBtn");
    setTimeout(() => inputEl?.focus(), 60);

    async function doClaim() {
      errEl.textContent = "";
      const ono = (inputEl?.value || "").trim();
      if (!ono) return;
      submitBtn.disabled = true;
      submitBtn.textContent = "正在查询…";
      try {
        const res = await reqJSON("/api/claim", {
          method: "POST",
          body: { order_no: ono },
        });
        if (!res.found) {
          const st = res.state || "not_found";
          const heading =
            st === "pending"
              ? "尚未检测到支付到账"
              : st === "expired"
              ? "订单已超时关闭"
              : "未查到该订单";
          resBox.innerHTML = `
            <div class="xy-rule-banner" style="margin-bottom:0">
              <strong>${escapeHTML(heading)}</strong>
              <p>${escapeHTML(res.message || "请核对订单号是否完整，付款后 3~5 秒自动到账。")}</p>
            </div>
          `;
          return;
        }
        panelHead.textContent = "订单提货结果";
        panelTitle.textContent = res.sku_title || res.sku || "账号交付详情";
        renderDeliveredView(panelBody, res, {
          fromClaim: true,
          onBack: () => openClaimModal("", false),
        });
        panelBody.scrollTop = 0;
      } catch (err) {
        errEl.textContent = err.message;
      } finally {
        if (submitBtn && submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = "查询并提货 →";
        }
      }
    }

    $("#claimForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      doClaim();
    });

    $$("[data-recent-ono]", panelBody).forEach((btn) => {
      btn.addEventListener("click", () => {
        if (inputEl) inputEl.value = btn.dataset.recentOno || "";
        doClaim();
      });
    });

    if (autoSubmit && prefillOrderNo) {
      doClaim();
    }
  }

  function openDouyinGroupModal() {
    stopPayPolling();
    state.activeDetailSkuId = null;
    modalProtected = false;
    openModal();
    panelHead.textContent = "防失联 · 抖音群";
    panelTitle.textContent = DOUYIN_GROUP_NAME;
    panelBody.innerHTML = `
      <div class="dy-modal">
        <div class="dy-modal__banner">
          <span class="stock-bar__badge stock-bar__badge--sm">防失联</span>
          <p class="dy-modal__note">${DOUYIN_GROUP_NOTICE}</p>
        </div>
        <div class="dy-modal__qr">
          <img src="${DOUYIN_GROUP_QR}" alt="抖音群二维码（群号 ${DOUYIN_GROUP_ID}）" loading="lazy">
        </div>
        <div class="dy-modal__num">抖音群号：<strong>${DOUYIN_GROUP_ID}</strong></div>
        <p class="dy-modal__tip">手机端可直接复制群号，打开抖音搜索加群；电脑端可打开抖音扫一扫。</p>
        <div class="btn-row" style="width:100%">
          <button class="btn-solid" type="button" data-copy="${DOUYIN_GROUP_ID}" data-copy-msg="已复制抖音群号 ${DOUYIN_GROUP_ID}">复制抖音群号</button>
        </div>
      </div>
    `;
  }

  function openDouyinOwnerModal() {
    clearTimers();
    openModal();
    panelHead.textContent = "人工发货 · 包登反重力对接";
    panelTitle.textContent = DOUYIN_OWNER_NAME;
    panelBody.innerHTML = `
      <div class="dy-modal">
        <p class="dy-modal__warn">${DOUYIN_OWNER_NOTICE}</p>
        <div class="dy-modal__qr">
          <img src="${DOUYIN_OWNER_QR}" alt="抖音号 ${DOUYIN_OWNER_ID} 二维码" loading="lazy">
        </div>
        <div class="dy-modal__num">抖音号：<strong>${DOUYIN_OWNER_ID}</strong></div>
        <p class="dy-modal__tip">拍【人工包登】商品付款后，复制本站 BT 订单号并打开抖音扫一扫或搜索抖音号发给我即可。</p>
        <div class="btn-row" style="width:100%">
          <button class="btn-solid" type="button" data-copy="${DOUYIN_OWNER_ID}" data-copy-msg="已复制抖音号 ${DOUYIN_OWNER_ID}">一键复制抖音号</button>
        </div>
      </div>
    `;
  }

  claimBtn?.addEventListener("click", () => openClaimModal());
  douyinQrBtn?.addEventListener("click", () => openDouyinGroupModal());
  douyinOwnerQrBtn?.addEventListener("click", () => openDouyinOwnerModal());
  $("#stockScroller")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    copyText(btn.dataset.copy, btn.dataset.copyMsg || "已复制到剪贴板");
  });

  /* --------------------------------------------------------------------------
     10. 启动入口
     -------------------------------------------------------------------------- */
  function jumpToSlideImmediate(idx) {
    const target = Math.max(0, Math.min(totalSlides - 1, idx));
    slides.forEach((s, i) => {
      s.classList.remove("is-leaving", "is-entering");
      s.classList.toggle("is-current", i === target);
    });
    state.current = target;
    syncDeckUI(target);
  }

  function boot() {
    initStockCursor();
    initVisualEngines();
    initManifestoParallax();
    initTermsSlider();
    prepareSplits();
    initMagneticCTA();
    loadPublicConfig();
    loadSkus();

    const params = new URLSearchParams(window.location.search);
    const forceGate = params.get("gate") === "1";
    const returnOrder = (params.get("order") || "").trim();
    if (returnOrder) {
      state.accepted = true;
      jumpToSlideImmediate(STOCK_IDX);
      closeGate(true);
      setTimeout(() => openClaimModal(returnOrder, true), 120);
    } else if (state.accepted && !forceGate) {
      jumpToSlideImmediate(STOCK_IDX);
      closeGate(true);
    } else {
      syncDeckUI(0);
      openGate();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
