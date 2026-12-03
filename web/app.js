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
    GATE: "va_gate_cn_v2",
    LAST_ORDER: "va_last_order",
    ORDER_KEY: (no) => `va_order_${no}`,
  };

  const GATE_PHRASE = "后果自负";

  const BADGE_MAP = {
    HOT: { label: "热门", cls: "card__badge--hot" },
    BULK: { label: "批发", cls: "card__badge--bulk" },
  };

  const FALLBACK_SKUS = [
    { id: "gmail-aged", title: "Gmail 老号 2021", desc: "注册满 3 年 / 双绑定 / 辅助邮箱全给", price: 38, badge: "HOT", stock: 7 },
    { id: "steam-zero", title: "Steam 零级号", desc: "无游戏 / 可换绑 / 地区 CN", price: 25, badge: "", stock: 12 },
    { id: "ig-10k", title: "Instagram 1万粉", desc: "真人粉 / 已绑手机 / 可直接发帖", price: 180, badge: "HOT", stock: 2 },
    { id: "tg-age", title: "Telegram 老号 +1", desc: "美区号段 / 未实名 / 秒登", price: 45, badge: "", stock: 9 },
    { id: "x-2019", title: "X 2019 年老号", desc: "蓝标历史 / 无违规记录", price: 120, badge: "", stock: 3 },
    { id: "outlook-10", title: "Outlook 批量 10 个", desc: "独立 IP 注册 / 可注册第三方", price: 12, badge: "BULK", stock: 40 },
    { id: "gpt-plus", title: "ChatGPT Plus 成品", desc: "已订阅 / 含邮箱 / 剩余 28 天", price: 95, badge: "", stock: 5 },
    { id: "disney-share", title: "Disney+ 共享位", desc: "年付 / 独立子账号", price: 15, badge: "", stock: 0 },
  ];

  const slides = $$(".slide");
  const totalSlides = slides.length;

  const state = {
    accepted: localStorage.getItem(STORAGE.GATE) === "1",
    skus: [],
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
        const hot = e.target.closest(".card:not([disabled]), .filter-btn, .topbar button");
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
     3D. 第 2 页免责宣言：纯白巨碑双向分裂 + 滚动速度惯性斜切 + 3D 透视翻涌 + 双层视差
     -------------------------------------------------------------------------- */
  const mfsScroller = $("#mfsScroller");
  const mfsGiant = $("#mfsGiant");
  const mfsRow1 = $("#mfsRow1");
  const mfsRow2 = $("#mfsRow2");
  const mfsItems = mfsScroller ? $$(".mfs__item", mfsScroller) : [];
  const mfsPhysics = { prevTop: 0, skew: 0, rafId: 0 };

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

    // 中央纯白实心巨碑：在顶部 100% 实心震撼，下滑后向左右撕开并向上完全滑出消失
    const fadeProgress = Math.max(0, Math.min(1, scrollTop / Math.max(1, vh * 0.58)));
    if (mfsGiant) {
      const giantScale = 1 + fadeProgress * 0.22;
      const giantY = -fadeProgress * vh * 0.28;
      const giantOpacity = Math.max(0, 1 - fadeProgress * 1.15);
      mfsGiant.style.transform = `translate3d(0, ${giantY.toFixed(1)}px, 0) scale(${giantScale.toFixed(3)})`;
      mfsGiant.style.opacity = giantOpacity.toFixed(3);
      mfsGiant.style.filter = "none";
    }
    const splitPx = fadeProgress * Math.min(vw * 0.24, 360);
    if (mfsRow1) mfsRow1.style.transform = `translate3d(${(-splitPx).toFixed(1)}px, 0, 0)`;
    if (mfsRow2) mfsRow2.style.transform = `translate3d(${splitPx.toFixed(1)}px, 0, 0)`;

    const skewDeg = mfsPhysics.skew;

    for (const item of mfsItems) {
      const drift = Number(item.dataset.drift || -38);
      const bgDrift = Number(item.dataset.bgDrift || -115);
      // 使用相对于滚动容器内部的稳定坐标，不受整页翻页动画 yPercent 干扰
      const itemTop = getOffsetTopIn(item, mfsScroller) - scrollTop;
      const itemH = item.offsetHeight || 260;
      const centerRatio = (itemTop + itemH * 0.5) / Math.max(1, vh);
      const progress = centerRatio - 0.5;

      const offset = Math.max(-85, Math.min(85, progress * drift));
      const tiltX = Math.max(-16, Math.min(16, progress * -22));
      const scale = 1 - Math.min(0.1, Math.abs(progress) * 0.12);
      item.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0) skewY(${skewDeg.toFixed(2)}deg) rotateX(${tiltX.toFixed(2)}deg) scale(${scale.toFixed(3)})`;

      const ghost = $(".mfs-entry__ghost", item);
      if (ghost) {
        const bgOffset = Math.max(-160, Math.min(160, progress * bgDrift));
        ghost.style.transform = `translate3d(0, ${bgOffset.toFixed(1)}px, 0)`;
      }

      const focus = Math.max(0, Math.min(1, 1 - Math.abs(progress) * 1.25));
      const reveal = Math.max(0.08, Math.min(1, 1.22 - centerRatio * 0.96));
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

    const targetSkew = Math.max(-5.5, Math.min(5.5, vel * 0.085));
    mfsPhysics.skew += (targetSkew - mfsPhysics.skew) * 0.18;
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

    // 第 2 页：免责宣言（居中吸顶巨字入场 + 刷新视差）
    if (idx === MANIFESTO_IDX) {
      updateManifestoParallax();
      const tl = gsap.timeline({ defaults: { ease: easeName } });
      tl.fromTo($(".mfs__sticky", slide), { y: 28, opacity: 0 }, { y: 0, opacity: 1, duration: 0.72 }, 0.06);
      return;
    }

    // 第 3 页（idx=2）：交易条款（红印章砸落 + 8 条列表阶梯滑入）
    if (idx === TERMS_IDX) {
      const tl = gsap.timeline({ defaults: { ease: easeName } });
      tl.fromTo($$(".js-slide-fade", slide), { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 0.08);
      const stamp = $(".js-stamp-slam", slide);
      if (stamp) {
        tl.fromTo(
          stamp,
          { scale: 1.48, rotation: -7, opacity: 0 },
          { scale: 1, rotation: 0, opacity: 1, duration: 0.55, ease: "back.out(1.7)" },
          0.2
        );
      }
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
      mfsPhysics.prevTop = nextScroll ? nextScroll.scrollTop : 0;
      mfsPhysics.skew = 0;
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

    const easeName = window.CustomEase ? "deckEase" : "power3.inOut";
    gsap.set(prevSlide, { yPercent: 0, scale: 1 });
    gsap.set(nextSlide, { yPercent: dir * 100, scale: 1 });

    const tl = gsap.timeline({
      onComplete: () => {
        prevSlide.classList.remove("is-leaving");
        gsap.set(prevSlide, { clearProps: "transform" });
        nextSlide.classList.remove("is-entering");
        nextSlide.classList.add("is-current");
        gsap.set(nextSlide, { clearProps: "transform" });
        state.isAnimating = false;
        if (nextIdx === MANIFESTO_IDX) updateManifestoParallax();
      },
    });

    tl.to(prevSlide, { yPercent: dir * -14, scale: 0.94, duration: 0.76, ease: easeName }, 0);
    tl.to(nextSlide, { yPercent: 0, duration: 0.76, ease: easeName }, 0);
    tl.call(() => animateSlideIn(nextIdx), null, 0.24);
  }

  function isOverlayOpen() {
    return gate.classList.contains("is-open") || modal.classList.contains("is-open");
  }

  // 现货页专属：惯性静默检测二次滑动保护（大力一划绝不直接翻页，必须停顿后再划一次）
  const edgeHintTop = $("#edgeHintTop");
  const edgeHintBottom = $("#edgeHintBottom");
  const stockScroller = $("#stockScroller");

  function clearStockEdgeGuard() {
    state.stockEdge.dir = 0;
    state.stockEdge.armedAt = 0;
    state.stockEdge.lastEventAt = 0;
    state.stockEdge.prevAbsDy = 0;
    clearTimeout(state.stockEdge.expireTimer);
    edgeHintTop?.classList.remove("is-show");
    edgeHintBottom?.classList.remove("is-show");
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

  edgeHintTop?.addEventListener("click", () => goToSlide(TERMS_IDX));
  edgeHintBottom?.addEventListener("click", () => goToSlide(FINALE_IDX));

  // 治本算法：基于物理加速度尖峰 + 停顿间隔识别第二次主动滑动（永不误翻、永不卡死）
  function handleStockBoundaryPush(dir, absDy) {
    const now = performance.now();
    const edge = state.stockEdge;

    if (edge.dir === dir && now - edge.armedAt <= 6000) {
      const gap = now - edge.lastEventAt;
      const isCleanPause = gap >= 180 && absDy >= 6;
      const isNewSpike = absDy > edge.prevAbsDy * 1.55 && absDy >= 14 && now - edge.armedAt >= 180;

      // 只要满足“停顿 >= 180ms”或“出现新的主动加速尖峰”，立即翻页
      if (isCleanPause || isNewSpike) {
        clearStockEdgeGuard();
        state.wheelLockUntil = now + 820;
        goToSlide(state.current + dir);
        return;
      }

      // 否则判定为第一次滑动的惯性衰减尾巴，记录当前衰减值并静默吸收
      edge.prevAbsDy = absDy;
      edge.lastEventAt = now;
      return;
    }

    // 首次触顶 / 触底（忽略微弱抖动）
    if (absDy < 8) return;
    clearStockEdgeGuard();
    edge.dir = dir;
    edge.armedAt = now;
    edge.lastEventAt = now;
    edge.prevAbsDy = absDy;

    const hint = dir < 0 ? edgeHintTop : edgeHintBottom;
    hint?.classList.add("is-show");

    if (hasGSAP && stockScroller && !reduceMotion) {
      gsap.fromTo(
        stockScroller,
        { y: dir < 0 ? 10 : -10 },
        { y: 0, duration: 0.34, ease: "elastic.out(1, 0.55)", overwrite: "auto" }
      );
    }

    edge.expireTimer = setTimeout(clearStockEdgeGuard, 6000);
  }

  // 滚轮 / 触控板翻页（监听全量原始滚轮帧以精准识别 macOS 惯性衰减尾巴）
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

  // 键盘上下翻页
  window.addEventListener("keydown", (e) => {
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

  // 移动端触摸翻页
  let touchStartY = 0;
  window.addEventListener("touchstart", (e) => { touchStartY = e.touches[0]?.clientY || 0; }, { passive: true });
  window.addEventListener(
    "touchend",
    (e) => {
      if (isOverlayOpen()) return;
      const endY = e.changedTouches[0]?.clientY || 0;
      const diff = touchStartY - endY;
      if (Math.abs(diff) < 48) return;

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
     7. 强制进场闸门
     -------------------------------------------------------------------------- */
  const gate = $("#gate");
  const gateInput = $("#gateInput");
  const gateErr = $("#gateErr");
  const gateInputRow = $(".gate__input-row");

  function openGate() {
    gate.classList.add("is-open");
    gateErr.textContent = "";
    syncStockCursorVisibility();

    if (hasGSAP && !reduceMotion) {
      gsap.set(gate, { clipPath: "inset(0% 0% 0% 0%)", opacity: 1 });
      gsap.from(".gate__row", { y: 40, opacity: 0, duration: 0.65, stagger: 0.08, ease: "power4.out", clearProps: "transform" });
      gsap.from(".gate__rules li", { x: 20, opacity: 0, duration: 0.48, stagger: 0.06, delay: 0.12, ease: "power3.out", clearProps: "transform" });
    }
    setTimeout(() => gateInput?.focus(), 220);
  }

  function closeGate(immediate = false) {
    if (immediate || !hasGSAP || reduceMotion) {
      gate.classList.remove("is-open");
      syncStockCursorVisibility();
      animateSlideIn(state.current);
      return;
    }

    gsap.to(gate, {
      clipPath: "inset(0% 0% 100% 0%)",
      duration: 0.75,
      ease: "power4.inOut",
      onStart: () => {
        setTimeout(() => animateSlideIn(state.current), 200);
      },
      onComplete: () => {
        gate.classList.remove("is-open");
        gsap.set(gate, { clearProps: "clipPath" });
        syncStockCursorVisibility();
      },
    });
  }

  $("#gateForm")?.addEventListener("submit", (e) => {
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

    gateErr.textContent = `输入不匹配，请原样输入「${GATE_PHRASE}」四个字。`;
    if (hasGSAP && gateInputRow) {
      gsap.fromTo(gateInputRow, { x: -10 }, { x: 0, duration: 0.42, ease: "elastic.out(1.2, 0.25)" });
    }
    gateInput.select();
  });

  $("#gateSkip")?.addEventListener("click", () => {
    state.pendingSku = null;
    closeGate(false);
    toast("仅浏览模式 · 下单前仍需确认条款");
  });

  /* --------------------------------------------------------------------------
     8. 现货清单加载、渲染与 GSAP Flip 筛选
     -------------------------------------------------------------------------- */
  const grid = $("#grid");
  const stockCountEl = $("#stockCount");

  function renderBadge(sku, soldOut) {
    if (soldOut) return '<span class="card__badge card__badge--out">已售罄</span>';
    if (!sku.badge) return "";
    const mapped = BADGE_MAP[String(sku.badge).toUpperCase()];
    if (mapped) return `<span class="card__badge ${mapped.cls}">${mapped.label}</span>`;
    return `<span class="card__badge card__badge--bulk">${escapeHTML(sku.badge)}</span>`;
  }

  function cardHTML(sku, idx) {
    const stock = Number(sku.stock || 0);
    const soldOut = stock <= 0;
    const seq = String(idx + 1).padStart(2, "0");

    return `
      <button class="card" type="button" data-sku="${escapeHTML(sku.id)}" data-stock="${stock}" ${soldOut ? "disabled" : ""}>
        <div class="card__top">
          <span>#${seq} · ${escapeHTML(String(sku.id).toUpperCase())}</span>
          ${renderBadge(sku, soldOut)}
        </div>
        <h3 class="card__title">${escapeHTML(sku.title)}</h3>
        <p class="card__desc">${escapeHTML(sku.desc || "现货直发，全套凭据一次性交付")}</p>
        <div class="card__foot">
          <div class="card__price">
            <strong>${formatPriceShort(sku.price)}</strong>
            <span>USDT</span>
          </div>
          <div class="card__meta-right">
            <span class="card__stock">${soldOut ? "库存 0 件" : `余 ${stock} 件`}</span>
            <span class="card__go">${soldOut ? "暂无库存" : "立即下单 →"}</span>
          </div>
        </div>
      </button>
    `;
  }

  function mountCards(skus) {
    state.skus = skus;
    const totalStock = skus.reduce((sum, s) => sum + Math.max(0, Number(s.stock || 0)), 0);
    grid.setAttribute("aria-busy", "false");
    grid.innerHTML = skus.map(cardHTML).join("");

    if (stockCountEl) stockCountEl.textContent = `共 ${skus.length} 类 / ${totalStock} 件在库`;

    applyFilter(state.filter, false);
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
      mountCards(Array.isArray(data.items) && data.items.length ? data.items : FALLBACK_SKUS);
    } catch {
      mountCards(FALLBACK_SKUS);
    }
  }

  $$(".filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.filter || "all";
      $$(".filter-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      applyFilter(mode, true);
    });
  });

  grid?.addEventListener("click", (e) => {
    const card = e.target.closest(".card");
    if (!card || card.disabled) return;
    const skuId = card.dataset.sku;
    if (!state.accepted) {
      state.pendingSku = skuId;
      openGate();
      toast("请先输入「后果自负」确认条款");
      return;
    }
    createOrder(skuId);
  });

  /* --------------------------------------------------------------------------
     9. 下单、链上轮询、历史订单恢复与一次性发货
     -------------------------------------------------------------------------- */
  const modal = $("#modal");
  const panelHead = $("#panelHead");
  const panelTitle = $("#panelTitle");
  const panelBody = $("#panelBody");
  const resumeBtn = $("#resumeBtn");

  function openModal() {
    modal.classList.add("is-open");
    syncStockCursorVisibility();
  }

  function closeModal() {
    modal.classList.remove("is-open");
    clearInterval(state.pollTimer);
    clearInterval(state.countdownTimer);
    syncStockCursorVisibility();
  }

  $("#panelClose")?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && modal.classList.contains("is-open")) closeModal(); });

  panelBody?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    copyText(btn.dataset.copy, btn.dataset.copyMsg || "已复制到剪贴板");
  });

  function rememberOrder(orderNo, secret) {
    localStorage.setItem(STORAGE.ORDER_KEY(orderNo), secret);
    localStorage.setItem(STORAGE.LAST_ORDER, orderNo);
    if (resumeBtn) resumeBtn.hidden = false;
  }

  async function createOrder(skuId) {
    const sku = state.skus.find((s) => s.id === skuId);
    panelHead.textContent = "正在锁定库存并分配链上地址";
    panelTitle.textContent = sku ? sku.title : skuId;
    panelBody.innerHTML = `
      <div class="status-bar">
        <span class="status-bar__left"><span class="pulse-dot"></span><span>正在创建订单…</span></span>
      </div>`;
    openModal();

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sku: skuId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "下单失败，请稍后重试");

      rememberOrder(data.order_no, data.secret);
      renderPayView(data);
      startPolling(data.order_no, data.secret);
    } catch (err) {
      panelHead.textContent = "下单异常";
      panelBody.innerHTML = `
        <div class="warn-box"><strong>无法创建订单：</strong>${escapeHTML(err.message || err)}</div>
        <div class="btn-row">
          <button class="btn-solid" type="button" id="retryBtn">刷新页面重试</button>
        </div>`;
      $("#retryBtn")?.addEventListener("click", () => location.reload());
    }
  }

  function renderPayView(d) {
    const exactAmount = formatMoney(d.amount);
    const network = d.network || "TRC20";
    const asset = d.asset || "USDT";

    panelHead.textContent = `订单号 ${d.order_no} · 等待链上付款`;
    panelTitle.textContent = "精确转账后自动发货";

    const qrBlock = d.qr
      ? `<div class="qr-box"><img src="${d.qr}" alt="收款二维码"></div>`
      : `<div class="qr-box"><div class="qr-box__fallback">二维码不可用<br>请复制右侧地址转账</div></div>`;

    panelBody.innerHTML = `
      <div class="pay-grid">
        ${qrBlock}
        <div>
          <div class="amount-box">
            <div class="amount-box__label">本次应付精确金额（含防撞随机尾数）</div>
            <div class="amount-box__val">
              <span class="amount-box__num">${exactAmount}</span>
              <div>
                <span class="amount-box__unit">${escapeHTML(asset)} · ${escapeHTML(network)}</span>
                <button class="copy-btn" type="button" data-copy="${exactAmount}" data-copy-msg="已复制精确金额">复制金额</button>
              </div>
            </div>
          </div>

          <div class="warn-box">
            <strong>必须精确转账 ${exactAmount} ${escapeHTML(asset)}</strong>，多转、少转或漏掉小数尾数均无法自动匹配。<br>
            请在 <strong>15 分钟内</strong>完成转账，超时自动释放库存并关闭订单。
          </div>

          <dl class="kv">
            <dt>收款地址</dt>
            <dd>
              <span>${escapeHTML(d.address)}</span>
              <button class="copy-btn" type="button" data-copy="${escapeHTML(d.address)}" data-copy-msg="已复制收款地址">复制地址</button>
            </dd>
            <dt>转账网络</dt>
            <dd>${escapeHTML(network)}（务必选对网络，错链不到账不补发）</dd>
            <dt>订单编号</dt>
            <dd>${escapeHTML(d.order_no)}</dd>
          </dl>
        </div>
      </div>

      <div class="status-bar" id="statusBar">
        <span class="status-bar__left">
          <span class="pulse-dot"></span>
          <span id="statusText">正在监听链上入账与区块确认…</span>
        </span>
        <span class="countdown" id="cd">--:--</span>
      </div>

      <p class="deliver-note">
        到账并达到区块确认数后，系统将在本窗口直接展示全套账号凭据。<strong>全站仅展示一次</strong>，关闭后永久封存，不补发、不查询。
      </p>
    `;

    startCountdown(d.expires_at ? d.expires_at * 1000 : Date.now() + 15 * 60 * 1000);
  }

  function startCountdown(expiresAtMs) {
    clearInterval(state.countdownTimer);
    const tick = () => {
      const el = $("#cd");
      if (!el) {
        clearInterval(state.countdownTimer);
        return;
      }
      const left = Math.max(0, expiresAtMs - Date.now());
      const mm = String(Math.floor(left / 60000)).padStart(2, "0");
      const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
      el.textContent = `剩余 ${mm}:${ss}`;
      if (left <= 0) clearInterval(state.countdownTimer);
    };
    tick();
    state.countdownTimer = setInterval(tick, 500);
  }

  function startPolling(orderNo, secret) {
    clearInterval(state.pollTimer);
    let failCount = 0;

    state.pollTimer = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/orders/${encodeURIComponent(orderNo)}?k=${encodeURIComponent(secret)}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error("poll failed");
        const data = await res.json();
        failCount = 0;

        if (data.status === "delivered") {
          clearInterval(state.pollTimer);
          clearInterval(state.countdownTimer);
          renderDeliveredView(data);
          loadSkus();
        } else if (data.status === "expired" || data.status === "cancelled") {
          clearInterval(state.pollTimer);
          clearInterval(state.countdownTimer);
          const bar = $("#statusBar");
          const txt = $("#statusText");
          if (bar) bar.className = "status-bar is-dead";
          if (txt) txt.textContent = "订单已超时关闭 · 未检测到有效付款";
          const cd = $("#cd");
          if (cd) cd.textContent = "00:00";
        }
      } catch {
        failCount += 1;
        if (failCount > 6) {
          clearInterval(state.pollTimer);
          const txt = $("#statusText");
          if (txt) txt.textContent = "轮询连接中断 · 可刷新后点击顶部「最近订单」";
        }
      }
    }, 4000);
  }

  function renderDeliveredView(d) {
    panelHead.textContent = `订单 ${d.order_no} · 已自动发货`;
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
        <span>已到账 · 自动发货完成</span>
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

    $("#closeDoneBtn")?.addEventListener("click", closeModal);
  }

  async function reopenLastOrder() {
    const no = new URLSearchParams(location.search).get("order") || localStorage.getItem(STORAGE.LAST_ORDER);
    if (!no) return;
    const secret = localStorage.getItem(STORAGE.ORDER_KEY(no));
    if (!secret) {
      toast("本地未找到该订单密钥");
      return;
    }

    panelHead.textContent = `正在查询订单 ${no}`;
    panelTitle.textContent = "加载订单状态…";
    panelBody.innerHTML = `
      <div class="status-bar">
        <span class="status-bar__left"><span class="pulse-dot"></span><span>正在拉取最新状态…</span></span>
      </div>`;
    openModal();

    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(no)}?k=${encodeURIComponent(secret)}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("订单不存在或已失效");
      const data = await res.json();

      if (data.status === "delivered") {
        renderDeliveredView(data);
      } else if (data.status === "awaiting") {
        renderPayView(data);
        startPolling(no, secret);
      } else {
        panelHead.textContent = `订单 ${no}`;
        panelTitle.textContent = "订单已关闭";
        panelBody.innerHTML = `
          <div class="status-bar is-dead"><span>当前状态：已超时关闭（未付款）</span></div>
          <div class="btn-row"><button class="btn-ghost" type="button" id="closeDeadBtn">关闭</button></div>`;
        $("#closeDeadBtn")?.addEventListener("click", closeModal);
      }
    } catch (err) {
      panelHead.textContent = "查询失败";
      panelTitle.textContent = "无法恢复订单";
      panelBody.innerHTML = `<div class="warn-box">${escapeHTML(err.message || err)}</div>`;
    }
  }

  resumeBtn?.addEventListener("click", reopenLastOrder);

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
    syncDeckUI(0);

    const no = new URLSearchParams(location.search).get("order") || localStorage.getItem(STORAGE.LAST_ORDER);
    if (no && localStorage.getItem(STORAGE.ORDER_KEY(no))) {
      if (resumeBtn) resumeBtn.hidden = false;
    }

    if (state.accepted) {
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
