(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]);

  const STATUS_TEXT = {
    available: "未出货",
    locked: "锁定中",
    sold: "已出货",
  };

  const DISPATCH_META = {
    available: { label: "未出货", cls: "available" },
    manual: { label: "人工出货", cls: "manual" },
    xianyu: { label: "咸鱼放行", cls: "xianyu" },
    auto: { label: "历史自动", cls: "auto" },
    locked: { label: "锁定中", cls: "locked" },
  };

  function getDispatchType(it) {
    if (it.dispatch_type) return it.dispatch_type;
    if (it.status === "sold") {
      const ono = String(it.order_no || "");
      if (ono.startsWith("MANUAL")) return "manual";
      if (ono.startsWith("XY:")) return "xianyu";
      return "auto";
    }
    return it.status || "available";
  }

  const XY_STATUS_TEXT = {
    need_confirm: "提醒：未收货",
    need_review: "提醒：未好评",
    released: "待买家提货",
    claimed: "已提货",
  };

  const COST_CAT_LABEL = {
    account: "账号",
    verify_key: "反重力",
    pro_key: "Pro",
    other: "其他",
  };

  const state = {
    tab: "overview",
    ovData: null,
    ovPeriod: "total",
    skus: [],
    xyOrders: [],
    xyStatusFilter: "",
    xySearch: "",
    activeStockSku: null,
    activeStockMode: "restock",
    stockStatusFilter: "",
    stockSearch: "",
    stockItemsCache: [],
    stockItemsById: new Map(),
    selectedStockIds: new Set(),
    expandedStockId: null,
    restockInputMode: "single",
    wbSites: [],
    wbKeys: [],
    wbItems: [],
    wbView: "active",
    wbSearch: "",
    wbExpandedId: null,
    wbSelectedIds: new Set(),
    wbAccRule: "smart",
    wbAccDraft: [],
    wbInited: false,
  };

  /* =========================================================================
     提示条 / 工具
     ========================================================================= */
  let toastTimer = null;
  function toast(msg, isErr) {
    const el = $("toast");
    el.textContent = msg;
    el.className = "toast is-on" + (isErr ? " is-err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = "toast";
    }, 2400);
  }

  function fmtTime(ts) {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtMoney(n) {
    return "¥" + Number(n || 0).toFixed(2);
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    let body = opts.body;
    if (body && typeof body !== "string") {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const r = await fetch(path, {
      method: opts.method || "GET",
      headers,
      body,
      credentials: "same-origin",
    });
    if (r.status === 401 && !path.startsWith("/api/admin/auth/")) {
      showGate(false);
      throw new Error("登录已失效，请重新输入密码");
    }
    const text = await r.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      data = { detail: text };
    }
    if (!r.ok) {
      throw new Error(data.detail || `请求失败 (${r.status})`);
    }
    return data;
  }

  async function downloadExcel(url, fallbackName, btn) {
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(url, { credentials: "same-origin" });
      if (r.status === 401) {
        showGate(false);
        throw new Error("登录已失效，请重新输入密码");
      }
      if (!r.ok) {
        let msg = `导出失败 (${r.status})`;
        try {
          const j = await r.json();
          if (j && j.detail) msg = j.detail;
        } catch (_) {}
        throw new Error(msg);
      }
      const cd = r.headers.get("Content-Disposition") || "";
      let filename = fallbackName;
      const mUtf8 = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const mPlain = cd.match(/filename="([^"]+)"/i);
      if (mUtf8 && mUtf8[1]) {
        try {
          filename = decodeURIComponent(mUtf8[1].trim());
        } catch (_) {}
      } else if (mPlain && mPlain[1]) {
        filename = mPlain[1];
      }
      const blob = await r.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
      toast(`已导出 ${filename}`);
    } catch (err) {
      toast(err.message || "导出失败", true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function copyText(str) {
    try {
      await navigator.clipboard.writeText(str);
      toast("已复制到剪贴板");
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = str;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast("已复制到剪贴板");
    }
  }

  /* =========================================================================
     自定义下拉框
     ========================================================================= */
  function closeAllSelects(except) {
    document.querySelectorAll(".ui-select.is-open").forEach((el) => {
      if (el !== except) el.classList.remove("is-open");
    });
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".ui-select")) closeAllSelects(null);
  });

  function enhanceSelect(sel, small = false) {
    if (!sel) return null;
    if (sel._uiSync) {
      sel._uiSync();
      return sel._uiWrap;
    }
    sel.classList.add("is-hidden");

    const wrap = document.createElement("div");
    wrap.className = "ui-select" + (small ? " ui-select--sm" : "");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "ui-select__trigger";
    const labelSpan = document.createElement("span");
    const arrowSpan = document.createElement("span");
    arrowSpan.className = "ui-select__arrow";
    trigger.append(labelSpan, arrowSpan);

    const menu = document.createElement("div");
    menu.className = "ui-select__menu";

    wrap.append(trigger, menu);
    sel.parentNode.insertBefore(wrap, sel.nextSibling);

    function sync() {
      const opts = Array.from(sel.options);
      const cur = opts.find((o) => o.value === sel.value) || opts[0];
      labelSpan.textContent = cur ? cur.textContent : "";
      menu.innerHTML = "";
      opts.forEach((o) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ui-select__opt" + (o.value === sel.value ? " is-selected" : "");
        btn.textContent = o.textContent;
        btn.addEventListener("click", () => {
          const changed = sel.value !== o.value;
          sel.value = o.value;
          sync();
          wrap.classList.remove("is-open");
          if (changed) sel.dispatchEvent(new Event("change", { bubbles: true }));
        });
        menu.appendChild(btn);
      });
    }

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !wrap.classList.contains("is-open");
      closeAllSelects(wrap);
      wrap.classList.toggle("is-open", willOpen);
    });

    sel._uiSync = sync;
    sel._uiWrap = wrap;
    sync();
    return wrap;
  }

  /* =========================================================================
     确认弹窗
     ========================================================================= */
  let modalResolver = null;
  function confirmModal({ title = "确认操作", desc = "", okText = "确认", danger = true }) {
    return new Promise((resolve) => {
      modalResolver = resolve;
      $("modalTitle").textContent = title;
      $("modalDesc").textContent = desc;
      const okBtn = $("modalOk");
      okBtn.textContent = okText;
      okBtn.className = danger ? "btn-danger" : "btn-solid";
      $("modalMask").classList.remove("is-hidden");
      $("modal").classList.remove("is-hidden");
      okBtn.focus();
    });
  }

  function closeModal(result) {
    $("modalMask").classList.add("is-hidden");
    $("modal").classList.add("is-hidden");
    if (modalResolver) {
      const r = modalResolver;
      modalResolver = null;
      r(result);
    }
  }

  $("modalCancel").addEventListener("click", () => closeModal(false));
  $("modalMask").addEventListener("click", () => closeModal(false));
  $("modalOk").addEventListener("click", () => closeModal(true));

  /* =========================================================================
     统一抽屉
     ========================================================================= */
  function openDrawer(eyebrow, title, html, wide = false) {
    const eb = $("drawerEyebrow");
    if (eb) {
      eb.textContent = eyebrow || "";
      eb.classList.toggle("is-hidden", !eyebrow);
    }
    $("drawerTitle").textContent = title;
    $("drawerBody").innerHTML = html;
    $("drawer").classList.toggle("is-wide", Boolean(wide));
    $("drawerMask").classList.remove("is-hidden");
    $("drawer").classList.remove("is-hidden");
  }

  function closeDrawer() {
    state.activeStockSku = null;
    state.expandedStockId = null;
    $("drawer").classList.remove("is-wide");
    $("drawerMask").classList.add("is-hidden");
    $("drawer").classList.add("is-hidden");
    $("drawerBody").innerHTML = "";
  }

  $("drawerClose").addEventListener("click", closeDrawer);
  $("drawerMask").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllSelects(null);
      if (!$("modal").classList.contains("is-hidden")) closeModal(false);
      else closeDrawer();
    }
  });

  /* =========================================================================
     登录 / 首次设密码
     ========================================================================= */
  function showGate(needsSetup) {
    $("app").classList.add("is-hidden");
    $("gate").classList.remove("is-hidden");
    if (needsSetup) {
      $("gateLead").textContent = "首次进入后台，给自己设一个好记的登录密码即可。";
      $("setupForm").classList.remove("is-hidden");
      $("loginForm").classList.add("is-hidden");
      $("setupPw1").focus();
    } else {
      $("gateLead").textContent = "输入你设置的后台密码进入管理台。登录状态保持 30 天。";
      $("setupForm").classList.add("is-hidden");
      $("loginForm").classList.remove("is-hidden");
      $("loginPw").value = "";
      $("loginPw").focus();
    }
  }

  function enterApp() {
    $("gate").classList.add("is-hidden");
    $("app").classList.remove("is-hidden");
    loadTab(state.tab);
  }

  $("setupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const p1 = $("setupPw1").value;
    const p2 = $("setupPw2").value;
    $("setupErr").textContent = "";
    if (p1.length < 4) return ($("setupErr").textContent = "密码至少 4 位");
    if (p1 !== p2) return ($("setupErr").textContent = "两次输入的密码不一致");
    try {
      await api("/api/admin/auth/setup", { method: "POST", body: { password: p1 } });
      toast("密码已设置");
      enterApp();
    } catch (err) {
      $("setupErr").textContent = err.message;
    }
  });

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("loginErr").textContent = "";
    try {
      await api("/api/admin/auth/login", { method: "POST", body: { password: $("loginPw").value } });
      enterApp();
    } catch (err) {
      $("loginErr").textContent = err.message;
    }
  });

  $("btnLogout").addEventListener("click", async () => {
    try {
      await api("/api/admin/auth/logout", { method: "POST" });
    } catch (_) {}
    showGate(false);
    toast("已退出登录");
  });

  /* =========================================================================
     导航切换（01 概览 / 02 核卡 / 03 仓库 / 04 设置）
     ========================================================================= */
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".nav-dock button").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.tab === tab);
    });
    document.querySelectorAll(".page").forEach((p) => {
      p.classList.toggle("is-hidden", p.id !== "page-" + tab);
    });
    loadTab(tab);
  }

  document.querySelectorAll(".nav-dock button").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tab));
  });
  $("brandHome").addEventListener("click", () => switchTab("overview"));
  $("btnRefresh").addEventListener("click", () => {
    loadTab(state.tab);
    toast("已刷新");
  });

  function updateWaitingBadge(n) {
    const b = $("navWaitingBadge");
    if (!b) return;
    b.textContent = String(n || 0);
    b.classList.toggle("is-hidden", !n);
  }

  async function loadTab(tab) {
    try {
      if (tab === "overview") await loadOverview();
      else if (tab === "release") await loadRelease();
      else if (tab === "workbench") await loadWorkbench();
      else if (tab === "warehouse") await loadWarehouse();
      else if (tab === "settings") await loadSettings();
    } catch (err) {
      toast(err.message, true);
    }
  }

  /* =========================================================================
     01 概览
     ========================================================================= */
  async function loadOverview() {
    const ov = await api("/api/admin/overview");
    const xy = ov.xianyu || { total: 0, total_count: 0, total_qty: 0, claimed_count: 0, waiting_count: 0, today: 0, today_count: 0, week: 0, week_count: 0 };
    const legacy = ov.legacy_revenue || { total: 0, total_count: 0, today: 0, today_count: 0 };
    updateWaitingBadge(xy.waiting_count);

    const restock = ov.restock || { total: 0, skus: 0 };
    const manual = ov.manual_dispatch || {
      total_count: 0,
      total_batches: 0,
      total_est: 0,
      today_count: 0,
      today_batches: 0,
      today_est: 0,
      week_count: 0,
      week_batches: 0,
      week_est: 0,
    };
    const totalSales = ov.total_sales || {
      total: xy.total + legacy.total + manual.total_est,
      total_count: xy.total_qty + legacy.total_count + manual.total_count,
      today: xy.today + legacy.today + manual.today_est,
      today_count: xy.today_count + legacy.today_count + manual.today_count,
      week: xy.week + manual.week_est,
      week_count: xy.week_count + manual.week_count,
    };
    const cost = ov.cost || { total: 0, total_count: 0, today: 0, today_count: 0, week: 0, week_count: 0 };
    const profit = ov.profit || {
      total: totalSales.total - cost.total,
      today: totalSales.today - cost.today,
      week: totalSales.week - cost.week,
    };
    const recentManual = ov.recent_manual || [];
    const recentCosts = ov.recent_costs || [];
    const todayDate = ov.today_date || new Date().toISOString().slice(0, 10);

    state.ovData = ov;

    function fmtSignedMoney(n) {
      const v = Number(n || 0);
      return (v < 0 ? "-¥" : "¥") + Math.abs(v).toFixed(2);
    }

    function renderOverviewKpi() {
      const p = state.ovPeriod || "total";
      const labelMap = { today: "今日", week: "近 7 天", total: "累计" };
      const prefix = labelMap[p] || "累计";

      const revVal = p === "today" ? totalSales.today : p === "week" ? totalSales.week : totalSales.total;
      const revCnt = p === "today" ? totalSales.today_count : p === "week" ? totalSales.week_count : totalSales.total_count;
      const costVal = p === "today" ? cost.today : p === "week" ? cost.week : cost.total;
      const costCnt = p === "today" ? cost.today_count : p === "week" ? cost.week_count : cost.total_count;
      const profitVal = p === "today" ? profit.today : p === "week" ? profit.week : profit.total;

      $("ovKpi").innerHTML = `
        <div class="ov-kpi">
          <div class="ov-kpi__label">${prefix}收入</div>
          <div class="ov-kpi__value">${fmtMoney(revVal)}</div>
          <div class="ov-kpi__sub">成交 ${revCnt} 件</div>
        </div>
        <div class="ov-kpi">
          <div class="ov-kpi__label">${prefix}成本</div>
          <div class="ov-kpi__value">${fmtMoney(costVal)}</div>
          <div class="ov-kpi__sub">登记 ${costCnt} 笔</div>
        </div>
        <div class="ov-kpi">
          <div class="ov-kpi__label">${prefix}净利润</div>
          <div class="ov-kpi__value ${profitVal < 0 ? "is-red" : ""}">${fmtSignedMoney(profitVal)}</div>
          <div class="ov-kpi__sub">${profitVal >= 0 ? "收入减成本" : "当前成本高于收入"}</div>
        </div>
      `;

      const xyVal = p === "today" ? xy.today : p === "week" ? xy.week : xy.total;
      const manVal = p === "today" ? manual.today_est : p === "week" ? manual.week_est : manual.total_est;
      const legVal = p === "today" ? legacy.today : p === "week" ? 0 : legacy.total;
      const splitParts = [`咸鱼 ${fmtMoney(xyVal)}`, `人工 ${fmtMoney(manVal)}`];
      if (legVal > 0) splitParts.push(`历史 ${fmtMoney(legVal)}`);

      $("ovStatusStrip").innerHTML = `
        <button type="button" class="ov-stat-card" id="ovGoWarehouse">
          <div>
            <div class="ov-stat-card__k">可售库存</div>
            <div class="ov-stat-card__v">${ov.stock.available} 件</div>
          </div>
          <span class="ov-stat-card__go">去仓库 →</span>
        </button>
        <button type="button" class="ov-stat-card ${xy.waiting_count > 0 ? "is-alert" : ""}" id="ovGoRelease">
          <div>
            <div class="ov-stat-card__k">待买家提货</div>
            <div class="ov-stat-card__v ${xy.waiting_count > 0 ? "is-red" : ""}">${xy.waiting_count} 单</div>
          </div>
          <span class="ov-stat-card__go">去放行 →</span>
        </button>
        <div class="ov-stat-card">
          <div>
            <div class="ov-stat-card__k">${prefix}收入构成</div>
            <div class="ov-stat-card__v ov-stat-card__v--text">${splitParts.join(" / ")}</div>
          </div>
        </div>
        ${
          restock.total > 0
            ? `
          <button type="button" class="ov-stat-card is-alert" id="ovGoRestock">
            <div>
              <div class="ov-stat-card__k">缺货催补货</div>
              <div class="ov-stat-card__v is-red">${restock.total} 人</div>
            </div>
            <span class="ov-stat-card__go">去补货 →</span>
          </button>
        `
            : ""
        }
      `;

      $("ovGoWarehouse")?.addEventListener("click", () => switchTab("warehouse"));
      $("ovGoRelease")?.addEventListener("click", () => switchTab("release"));
      $("ovGoRestock")?.addEventListener("click", () => switchTab("warehouse"));
    }

    const periodBar = $("ovPeriodTabs");
    if (periodBar) {
      periodBar.querySelectorAll("[data-ov-period]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.ovPeriod === state.ovPeriod);
        btn.onclick = () => {
          state.ovPeriod = btn.dataset.ovPeriod;
          periodBar.querySelectorAll("[data-ov-period]").forEach((b) => {
            b.classList.toggle("is-active", b.dataset.ovPeriod === state.ovPeriod);
          });
          renderOverviewKpi();
        };
      });
    }
    renderOverviewKpi();

    const costBlock = $("ovCostBlock");
    if (costBlock) {
      const byCat = (cost && cost.by_category) || {};
      const catSummary = ["account", "verify_key", "pro_key", "other"]
        .filter((k) => byCat[k] && byCat[k].total > 0)
        .map((k) => `${COST_CAT_LABEL[k]} ${fmtMoney(byCat[k].total)}`)
        .join(" / ");

      costBlock.innerHTML = `
        <div class="ov-manual-head">
          <h3>进货成本登记</h3>
          <span class="mono-dim">今日 <strong>${fmtMoney(cost.today)}</strong>（${cost.today_count} 笔） / 累计 <strong>${fmtMoney(cost.total)}</strong>${catSummary ? ` / ${catSummary}` : ""}</span>
        </div>
        <form class="cost-form cost-form--struct" id="costForm" autocomplete="off">
          <div class="field">
            <label for="fCostDate">日期</label>
            <input id="fCostDate" type="date" value="${esc(todayDate)}" required>
          </div>
          <div class="field">
            <label for="fCostNote">分类与品名</label>
            <div class="cost-form__catnote">
              <select id="fCostCat" aria-label="成本分类">
                <option value="account">账号</option>
                <option value="verify_key">反重力</option>
                <option value="pro_key">Pro</option>
                <option value="other">其他</option>
              </select>
              <input id="fCostNote" type="text" placeholder="例如 随机老号 / Pro卡密">
            </div>
          </div>
          <div class="field">
            <label for="fCostQty">数量</label>
            <input id="fCostQty" type="number" step="1" min="1" value="1" required>
          </div>
          <div class="field">
            <label>单价</label>
            <div class="cost-form__unit num mono-dim" id="costUnitPreview">—</div>
          </div>
          <div class="field">
            <label for="fCostAmount">实付总金额（元）</label>
            <input id="fCostAmount" type="number" step="0.01" min="0.01" placeholder="例如 22.50" required>
          </div>
          <button type="submit" class="btn-solid cost-form__btn">记一笔 →</button>
        </form>
        ${
          recentCosts.length
            ? `
          <div class="cost-row cost-row--struct cost-row--head">
            <div>日期</div>
            <div>分类与品名</div>
            <div>数量</div>
            <div>单价</div>
            <div>实付总金额</div>
            <div style="text-align:right">操作</div>
          </div>
          ${recentCosts
            .map((c) => {
              const qty = Math.max(1, parseInt(c.qty, 10) || 1);
              const catLabel = COST_CAT_LABEL[c.category] || "其他";
              const unitTxt = `${fmtMoney(c.amount / qty)}/个`;
              return `
            <div class="cost-row cost-row--struct" data-cost-row="${c.id}">
              <div class="num mono-dim cost-row__date">${esc(c.cost_date)}</div>
              <div class="cost-row__note">
                <span class="tag">${esc(catLabel)}</span>
                <span>${esc(c.note || "进货成本")}</span>
              </div>
              <div class="num mono-dim">× ${qty}</div>
              <div class="num mono-dim cost-row__unit-cell">${unitTxt}</div>
              <div class="num cost-row__amt">-${fmtMoney(c.amount)}</div>
              <div class="cost-row__act">
                <button type="button" class="btn-ghost btn-sm" data-edit-cost="${c.id}">编辑</button>
                <button type="button" class="btn-danger btn-sm" data-del-cost="${c.id}">删除</button>
              </div>
            </div>
          `;
            })
            .join("")}
        `
            : '<div class="empty">暂无进货成本记录，在上方填入金额即可登记。</div>'
        }
      `;

      enhanceSelect($("fCostCat"), true);

      function updateCostUnitHint() {
        const qv = Math.max(1, parseInt($("fCostQty").value, 10) || 1);
        const av = parseFloat($("fCostAmount").value);
        const hint = $("costUnitPreview");
        if (av > 0) {
          hint.textContent = `${fmtMoney(av / qv)}/个`;
        } else {
          hint.textContent = "—";
        }
      }
      $("fCostQty").addEventListener("input", updateCostUnitHint);
      $("fCostAmount").addEventListener("input", updateCostUnitHint);

      $("costForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const amt = parseFloat($("fCostAmount").value);
        const qty = Math.max(1, parseInt($("fCostQty").value, 10) || 1);
        if (!(amt > 0)) return toast("请输入大于 0 的成本金额", true);
        try {
          await api("/api/admin/costs", {
            method: "POST",
            body: {
              amount: amt,
              note: $("fCostNote").value.trim(),
              category: $("fCostCat").value,
              qty,
              cost_date: $("fCostDate").value,
            },
          });
          toast(`已登记成本 ${fmtMoney(amt)}`);
          await loadOverview();
        } catch (err) {
          toast(err.message, true);
        }
      });

      costBlock.querySelectorAll("[data-edit-cost]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cid = parseInt(btn.dataset.editCost, 10);
          const item = recentCosts.find((x) => x.id === cid);
          const row = costBlock.querySelector(`[data-cost-row="${cid}"]`);
          if (!item || !row) return;
          row.classList.add("is-editing");
          row.innerHTML = `
            <input type="date" class="cost-edit__date" value="${esc(item.cost_date)}" aria-label="成本日期">
            <div class="cost-edit__catnote">
              <select class="cost-edit__cat" aria-label="成本分类">
                <option value="account" ${item.category === "account" ? "selected" : ""}>账号</option>
                <option value="verify_key" ${item.category === "verify_key" ? "selected" : ""}>反重力</option>
                <option value="pro_key" ${item.category === "pro_key" ? "selected" : ""}>Pro</option>
                <option value="other" ${!item.category || item.category === "other" ? "selected" : ""}>其他</option>
              </select>
              <input type="text" class="cost-edit__note" value="${esc(item.note || "")}" placeholder="品名 / 备注" aria-label="品名或备注">
            </div>
            <input type="number" class="cost-edit__qty" step="1" min="1" value="${esc(item.qty || 1)}" aria-label="数量">
            <div class="num mono-dim cost-edit__unit">—</div>
            <input type="number" class="cost-edit__amt" step="0.01" min="0.01" value="${esc(item.amount)}" aria-label="实付总金额">
            <div class="cost-row__act">
              <button type="button" class="btn-solid btn-sm" data-save-cost="${cid}">保存</button>
              <button type="button" class="btn-ghost btn-sm" data-cancel-cost="${cid}">取消</button>
            </div>
          `;
          enhanceSelect(row.querySelector(".cost-edit__cat"), true);
          const syncEditUnit = () => {
            const qv = Math.max(1, parseInt(row.querySelector(".cost-edit__qty").value, 10) || 1);
            const av = parseFloat(row.querySelector(".cost-edit__amt").value);
            row.querySelector(".cost-edit__unit").textContent = av > 0 ? `${fmtMoney(av / qv)}/个` : "—";
          };
          syncEditUnit();
          row.querySelector(".cost-edit__qty").addEventListener("input", syncEditUnit);
          row.querySelector(".cost-edit__amt").addEventListener("input", syncEditUnit);
          row.querySelector(`[data-cancel-cost="${cid}"]`)?.addEventListener("click", () => loadOverview());
          row.querySelector(`[data-save-cost="${cid}"]`)?.addEventListener("click", async () => {
            const amt = parseFloat(row.querySelector(".cost-edit__amt").value);
            const qty = Math.max(1, parseInt(row.querySelector(".cost-edit__qty").value, 10) || 1);
            const note = row.querySelector(".cost-edit__note").value.trim();
            const cat = row.querySelector(".cost-edit__cat").value;
            const costDate = row.querySelector(".cost-edit__date").value;
            if (!(amt > 0)) return toast("请输入大于 0 的成本金额", true);
            try {
              await api(`/api/admin/costs/${cid}`, {
                method: "PUT",
                body: { amount: amt, note, category: cat, qty, cost_date: costDate },
              });
              toast("成本记录已更新");
              await loadOverview();
            } catch (err) {
              toast(err.message, true);
            }
          });
        });
      });

      costBlock.querySelectorAll("[data-del-cost]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cid = parseInt(btn.dataset.delCost, 10);
          const ok = await confirmModal({
            eyebrow: "DELETE COST",
            title: "删除这笔进货成本记录？",
            desc: "删除后将重新计算今日与累计净收益。",
            okText: "确认删除",
            danger: true,
          });
          if (!ok) return;
          try {
            await api(`/api/admin/costs/${cid}`, { method: "DELETE" });
            toast("已删除成本记录");
            await loadOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const manualBlock = $("ovManualBlock");
    if (manualBlock) {
      if (!recentManual.length) {
        manualBlock.classList.add("is-hidden");
        manualBlock.innerHTML = "";
      } else {
        manualBlock.classList.remove("is-hidden");
        manualBlock.innerHTML = `
          <div class="ov-manual-head">
            <h3>近期人工出货</h3>
            <span class="mono-dim">近 7 天 ${manual.week_count} 件（${fmtMoney(manual.week_est)}）</span>
          </div>
          <div class="ov-manual-row ov-manual-row--head">
            <div>批号</div>
            <div>商品</div>
            <div>件数</div>
            <div>成交额</div>
            <div style="text-align:right">出货时间</div>
          </div>
          ${recentManual
            .map(
              (m) => `
            <div class="ov-manual-row">
              <div class="num ov-manual-row__batch">${esc(m.batch_no)}</div>
              <div class="ov-manual-row__sku">${esc(m.sku_title)}</div>
              <div class="num ov-manual-row__qty">${m.qty} 件</div>
              <div class="num ov-manual-row__est">${fmtMoney(m.est)}</div>
              <div class="mono-dim ov-manual-row__time">${fmtTime(m.sold_at)}</div>
            </div>
          `
            )
            .join("")}
        `;
      }
    }
  }

  /* =========================================================================
     02 放行（咸鱼订单号放行 · 方案 1B）
     ========================================================================= */
  $("xyStatusFilter").addEventListener("change", () => {
    state.xyStatusFilter = $("xyStatusFilter").value;
    loadRelease();
  });
  enhanceSelect($("xyStatusFilter"), true);

  let xySearchTimer = null;
  $("xySearch").addEventListener("input", () => {
    clearTimeout(xySearchTimer);
    xySearchTimer = setTimeout(() => {
      state.xySearch = $("xySearch").value.trim();
      loadRelease();
    }, 220);
  });

  function syncReleaseSkuSelect() {
    const sel = $("fXySku");
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = state.skus.length
      ? state.skus
          .map(
            (s) =>
              `<option value="${esc(s.id)}">${esc(s.title)}（余 ${s.available} · ${fmtMoney(s.effective_price)}）</option>`
          )
          .join("")
      : '<option value="">请先去「仓库」上架商品</option>';
    if (prev && state.skus.some((s) => s.id === prev)) sel.value = prev;
    enhanceSelect(sel, false);
  }

  async function submitMarkStatus(status) {
    const orderNo = $("fXyOrderNo").value.trim();
    const skuId = $("fXySku").value;
    const qty = parseInt($("fXyQty").value || "1", 10);
    const amtRaw = $("fXyAmount").value.trim();
    const note = $("fXyNote").value.trim();
    if (!orderNo) return toast("请先粘贴咸鱼订单号", true);
    if (!skuId) return toast("请选择对应商品", true);
    const body = { order_no: orderNo, sku: skuId, status, qty };
    if (amtRaw !== "") body.amount = parseFloat(amtRaw);
    if (note) body.note = note;
    try {
      await api("/api/admin/xianyu-orders/mark", { method: "POST", body });
      $("fXyOrderNo").value = "";
      $("fXyQty").value = "1";
      $("fXyAmount").value = "";
      $("fXyNote").value = "";
      toast(status === "need_confirm" ? "已标记为「未确认收货」（未扣库存）" : "已标记为「未好评」（未扣库存）");
      await loadRelease();
    } catch (err) {
      toast(err.message, true);
    }
  }

  $("btnMarkNeedConfirm")?.addEventListener("click", () => submitMarkStatus("need_confirm"));
  $("btnMarkNeedReview")?.addEventListener("click", () => submitMarkStatus("need_review"));

  $("releaseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const orderNo = $("fXyOrderNo").value.trim();
    const skuId = $("fXySku").value;
    const qty = parseInt($("fXyQty").value || "1", 10);
    const amtRaw = $("fXyAmount").value.trim();
    const note = $("fXyNote").value.trim();
    if (!orderNo) return toast("请粘贴咸鱼订单号", true);
    if (!skuId) return toast("请选择对应商品", true);

    const body = { order_no: orderNo, sku: skuId, qty };
    if (amtRaw !== "") body.amount = parseFloat(amtRaw);
    if (note) body.note = note;

    try {
      const res = await api("/api/admin/xianyu-orders/release", { method: "POST", body });
      $("fXyOrderNo").value = "";
      $("fXyQty").value = "1";
      $("fXyAmount").value = "";
      $("fXyNote").value = "";
      toast(`已放行 ${res.order_no}（${res.qty} 件）`);
      await loadRelease();
    } catch (err) {
      toast(err.message, true);
    }
  });

  async function loadRelease() {
    const qs = new URLSearchParams({ limit: "200" });
    if (state.xyStatusFilter) qs.set("status", state.xyStatusFilter);
    if (state.xySearch) qs.set("q_str", state.xySearch);
    const [skuData, ordData] = await Promise.all([
      api("/api/admin/skus"),
      api("/api/admin/xianyu-orders?" + qs.toString()),
    ]);
    state.skus = skuData.items || [];
    state.xyOrders = ordData.items || [];
    syncReleaseSkuSelect();

    if (!state.xyStatusFilter && !state.xySearch) {
      updateWaitingBadge(state.xyOrders.filter((o) => o.status === "released").length);
    }

    const el = $("xyOrderList");
    if (!state.xyOrders.length) {
      el.innerHTML = '<div class="empty">暂无咸鱼放行记录。在上方粘贴买家已「确认收货 + 好评」的咸鱼订单号即可一键放行。</div>';
      return;
    }

    el.innerHTML = `
      <div class="xy-row xy-row--head">
        <div>咸鱼订单号 / 放行时间</div>
        <div>商品</div>
        <div>数量</div>
        <div>金额</div>
        <div>提货状态</div>
        <div>备注</div>
        <div style="text-align:right">操作</div>
      </div>
      ${state.xyOrders
        .map(
          (o) => `
        <div class="xy-row">
          <div>
            <div class="num xy-row__no">${esc(o.order_no)}</div>
            <div class="mono-dim xy-row__time">${fmtTime(o.created_at)}</div>
          </div>
          <div>${esc(o.sku_title)}</div>
          <div class="num">${o.qty} 件</div>
          <div class="num">${fmtMoney(o.amount)}</div>
          <div>
            <span class="tag ${esc(o.status)}">${esc(XY_STATUS_TEXT[o.status] || o.status)}</span>
            ${o.claim_count > 0 ? `<div class="mono-dim" style="margin-top:2px">查过 ${o.claim_count} 次</div>` : ""}
          </div>
          <div class="mono-dim">${esc(o.note || "—")}</div>
          <div class="xy-row__act">
            ${
              o.status === "need_confirm" || o.status === "need_review"
                ? `
                  <button type="button" class="btn-solid btn-sm" data-xy-promote="${esc(o.order_no)}">一键放行</button>
                  <button type="button" class="btn-ghost btn-sm" data-xy-switch="${esc(o.order_no)}" data-next-st="${o.status === "need_confirm" ? "need_review" : "need_confirm"}">${o.status === "need_confirm" ? "改标未好评" : "改标未收货"}</button>
                  <button type="button" class="btn-danger btn-sm" data-xy-revoke="${esc(o.order_no)}">删除</button>
                `
                : `
                  <button type="button" class="btn-ghost btn-sm" data-xy-detail="${esc(o.order_no)}">查看账号</button>
                  ${
                    o.claim_count === 0
                      ? `<button type="button" class="btn-danger btn-sm" data-xy-revoke="${esc(o.order_no)}">撤销</button>`
                      : ""
                  }
                `
            }
          </div>
        </div>
      `
        )
        .join("")}
    `;

    el.querySelectorAll("[data-xy-promote]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ono = btn.dataset.xyPromote;
        const ok = await confirmModal({
          title: `正式放行 ${ono}？`,
          desc: "确认买家已完成「确认收货 + 好评」后，将自动扣减库存并绑定账号。",
          okText: "确认放行",
          danger: false,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/xianyu-orders/${encodeURIComponent(ono)}/promote`, { method: "POST" });
          toast(`已放行 ${ono}`);
          await loadRelease();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    el.querySelectorAll("[data-xy-switch]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ono = btn.dataset.xySwitch;
        const nextSt = btn.dataset.nextSt;
        const ord = state.xyOrders.find((x) => x.order_no === ono);
        if (!ord) return;
        try {
          await api("/api/admin/xianyu-orders/mark", {
            method: "POST",
            body: { order_no: ono, sku: ord.sku, status: nextSt, qty: ord.qty, amount: ord.amount, note: ord.note },
          });
          toast(nextSt === "need_review" ? "已改标为「未好评」" : "已改标为「未确认收货」");
          await loadRelease();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    el.querySelectorAll("[data-xy-detail]").forEach((btn) => {
      btn.addEventListener("click", () => openXyDetailDrawer(btn.dataset.xyDetail));
    });
    el.querySelectorAll("[data-xy-revoke]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ono = btn.dataset.xyRevoke;
        const ok = await confirmModal({
          title: `撤销放行 ${ono}？`,
          desc: "买家尚未提货，撤销后该订单号将失效，对应账号会退回「未出货」库存。",
          okText: "确认撤销",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/xianyu-orders/${encodeURIComponent(ono)}/revoke`, { method: "POST" });
          toast("已撤销放行并退回库存");
          await loadRelease();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  async function openXyDetailDrawer(orderNo) {
    try {
      const d = await api(`/api/admin/xianyu-orders/${encodeURIComponent(orderNo)}/detail`);
      const combined = (d.items || []).map((x) => x.payload).join("\n\n");
      openDrawer(
        d.order_no,
        `${d.sku_title} × ${d.qty}`,
        `
        <div class="mono-dim" style="margin-bottom:16px;line-height:1.75">
          放行时间：${fmtTime(d.created_at)}<br>
          成交金额：<strong>${fmtMoney(d.amount)}</strong><br>
          提货状态：<strong>${esc(XY_STATUS_TEXT[d.status] || d.status)}</strong>${d.claim_count > 0 ? `（共查询 ${d.claim_count} 次，首次 ${fmtTime(d.first_claim_at)}）` : ""}<br>
          ${d.note ? `备注：${esc(d.note)}` : ""}
        </div>
        <div class="field">
          <label>已绑定的账号原文（共 ${(d.items || []).length} 条）</label>
          <textarea id="xyDetailPayload" rows="9" readonly spellcheck="false">${esc(combined)}</textarea>
        </div>
        <div class="toolbar">
          <button type="button" class="btn-ghost" id="btnCopyXyPayload">复制全部原文</button>
          <button type="button" class="btn-ghost" id="btnCopyXyNo">复制咸鱼订单号</button>
        </div>
        `
      );
      $("btnCopyXyPayload").addEventListener("click", () => copyText(combined));
      $("btnCopyXyNo").addEventListener("click", () => copyText(d.order_no));
    } catch (err) {
      toast(err.message, true);
    }
  }

  /* =========================================================================
     03 仓库（商品 + 库存合一）
     ========================================================================= */
  let adminPromoTimer = null;

  function toDatetimeLocal(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtPromoCountdown(endsAt) {
    const left = Math.floor(endsAt - Date.now() / 1000);
    if (left <= 0) return "已恢复原价";
    const days = Math.floor(left / 86400);
    const hrs = Math.floor((left % 86400) / 3600);
    const mins = Math.floor((left % 3600) / 60);
    const secs = left % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return days > 0
      ? `剩 ${days}天 ${pad(hrs)}:${pad(mins)}:${pad(secs)}`
      : `剩 ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }

  function renderAdminSkuPrice(s) {
    const now = Math.floor(Date.now() / 1000);
    const active = Boolean(s.promo_price != null && s.promo_price > 0 && s.promo_price < s.price && (!s.promo_ends_at || s.promo_ends_at > now));
    if (active) {
      const tag = s.promo_ends_at
        ? `<span class="sku-price__tag is-live" data-admin-cd="${s.promo_ends_at}">${fmtPromoCountdown(s.promo_ends_at)}</span>`
        : `<span class="sku-price__tag">长期特价</span>`;
      return `
        <div class="sku-price__main">
          <span class="sku-price__now">${fmtMoney(s.promo_price)}</span>
          <s class="sku-price__orig">${fmtMoney(s.price)}</s>
        </div>
        ${tag}
      `;
    }
    if (s.promo_price != null && s.promo_ends_at && s.promo_ends_at <= now) {
      return `
        <div class="sku-price__main"><span>${fmtMoney(s.price)}</span></div>
        <span class="sku-price__tag is-ended">限时已结束</span>
      `;
    }
    return `<div class="sku-price__main"><span>${fmtMoney(s.price)}</span></div>`;
  }

  function startAdminPromoTick() {
    if (adminPromoTimer) clearInterval(adminPromoTimer);
    adminPromoTimer = setInterval(() => {
      const nodes = document.querySelectorAll("[data-admin-cd]");
      if (!nodes.length) return;
      let expired = false;
      nodes.forEach((node) => {
        const ends = Number(node.getAttribute("data-admin-cd"));
        const left = Math.floor(ends - Date.now() / 1000);
        if (left <= 0) {
          expired = true;
          node.textContent = "已恢复原价";
          node.classList.remove("is-live");
          node.classList.add("is-ended");
        } else {
          node.textContent = fmtPromoCountdown(ends);
        }
      });
      if (expired && state.tab === "warehouse") {
        loadWarehouse();
      }
    }, 1000);
  }

  async function loadWarehouse() {
    const data = await api("/api/admin/skus");
    state.skus = data.items || [];
    const el = $("skuList");

    if (!state.skus.length) {
      el.innerHTML = '<div class="empty">仓库是空的，点右上角「+ 上架新商品」开始。</div>';
      return;
    }

    el.innerHTML = `
      <div class="sku-row sku-row--head">
        <div>顺序</div>
        <div>商品</div>
        <div>售价</div>
        <div>库存（可用 / 已售）</div>
        <div>状态</div>
        <div style="text-align:right">操作</div>
      </div>
      ${state.skus
        .map(
          (s, idx) => `
        <div class="sku-row" draggable="true" data-sku-row="${esc(s.id)}">
          <div class="sku-sort">
            <span class="drag-handle" title="拖拽调整顺序">⋮⋮</span>
            <button type="button" class="sort-btn" data-move-up="${esc(s.id)}" ${idx === 0 ? "disabled" : ""} title="上移">↑</button>
            <button type="button" class="sort-btn" data-move-down="${esc(s.id)}" ${idx === state.skus.length - 1 ? "disabled" : ""} title="下移">↓</button>
          </div>
          <div class="sku-info">
            <div class="sku-info__title">${esc(s.title)}</div>
            ${s.subtitle ? `<div class="sku-info__meta">${esc(s.subtitle)}</div>` : ""}
          </div>
          <div class="sku-price">${renderAdminSkuPrice(s)}</div>
          <div class="sku-stock">
            <strong>${s.available}</strong> <em>/ 人工 ${s.sold_manual || 0} · 自动 ${s.sold_auto || 0}</em>
            ${s.restock_count > 0 ? `<span class="restock-pill">催补货 ${s.restock_count}</span>` : ""}
          </div>
          <div class="sku-toggle">
            <div class="switch ${s.active ? "is-on" : ""}" data-sku-toggle="${esc(s.id)}" data-active="${s.active ? "1" : "0"}">
              <span class="switch__track"><span class="switch__thumb"></span></span>
              <span class="switch__txt">${s.active ? "上架" : "下架"}</span>
            </div>
          </div>
          <div class="sku-acts">
            <button type="button" class="btn-solid btn-sm" data-sku-stock="${esc(s.id)}">补货</button>
            <button type="button" class="btn-ghost btn-sm" data-sku-dispatch="${esc(s.id)}">出货</button>
            <button type="button" class="btn-ghost btn-sm" data-sku-edit="${esc(s.id)}">编辑</button>
            <button type="button" class="btn-danger btn-sm" data-sku-del="${esc(s.id)}">删除</button>
          </div>
        </div>
      `
        )
        .join("")}
    `;
    startAdminPromoTick();

    async function saveOrder(ids) {
      try {
        await api("/api/admin/skus/reorder", { method: "POST", body: { ids } });
        toast("顺序已更新");
        await loadWarehouse();
      } catch (err) {
        toast(err.message, true);
      }
    }

    el.querySelectorAll("[data-move-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ids = state.skus.map((x) => x.id);
        const i = ids.indexOf(btn.dataset.moveUp);
        if (i <= 0) return;
        [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
        saveOrder(ids);
      });
    });

    el.querySelectorAll("[data-move-down]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ids = state.skus.map((x) => x.id);
        const i = ids.indexOf(btn.dataset.moveDown);
        if (i < 0 || i >= ids.length - 1) return;
        [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
        saveOrder(ids);
      });
    });

    let dragId = null;
    el.querySelectorAll("[data-sku-row]").forEach((row) => {
      row.addEventListener("dragstart", (e) => {
        dragId = row.dataset.skuRow;
        row.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("is-dragging");
        el.querySelectorAll(".is-drag-over").forEach((r) => r.classList.remove("is-drag-over"));
        dragId = null;
      });
      row.addEventListener("dragover", (e) => {
        if (!dragId || dragId === row.dataset.skuRow) return;
        e.preventDefault();
        el.querySelectorAll(".is-drag-over").forEach((r) => r.classList.remove("is-drag-over"));
        row.classList.add("is-drag-over");
      });
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        const targetId = row.dataset.skuRow;
        if (!dragId || dragId === targetId) return;
        const ids = state.skus.map((x) => x.id).filter((id) => id !== dragId);
        const targetIdx = ids.indexOf(targetId);
        ids.splice(targetIdx, 0, dragId);
        saveOrder(ids);
      });
    });

    el.querySelectorAll("[data-sku-toggle]").forEach((sw) => {
      sw.addEventListener("click", async () => {
        const sid = sw.dataset.skuToggle;
        const next = sw.dataset.active !== "1";
        try {
          await api(`/api/admin/skus/${encodeURIComponent(sid)}/active`, {
            method: "PATCH",
            body: { active: next },
          });
          toast(next ? "已上架" : "已下架");
          loadWarehouse();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    el.querySelectorAll("[data-sku-stock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sku = state.skus.find((x) => x.id === btn.dataset.skuStock);
        if (sku) openRestockDrawer(sku, "");
      });
    });

    el.querySelectorAll("[data-sku-dispatch]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sku = state.skus.find((x) => x.id === btn.dataset.skuDispatch);
        if (sku) openDispatchDrawer(sku, "available");
      });
    });

    el.querySelectorAll("[data-sku-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sku = state.skus.find((x) => x.id === btn.dataset.skuEdit);
        if (sku) openSkuDrawer(sku);
      });
    });

    el.querySelectorAll("[data-sku-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sku = state.skus.find((x) => x.id === btn.dataset.skuDel);
        if (!sku) return;
        await confirmDeleteSku(sku, false);
      });
    });
  }

  async function confirmDeleteSku(sku, closeAfter = false) {
    const ok = await confirmModal({
      eyebrow: "DELETE PRODUCT",
      title: `删除「${sku.title}」？`,
      desc: "将彻底删除该商品及其名下全部库存，操作不可恢复。",
      okText: "确认删除",
      danger: true,
    });
    if (!ok) return false;
    try {
      await api(`/api/admin/skus/${encodeURIComponent(sku.id)}/hard`, { method: "DELETE" });
      toast("商品已删除");
      if (closeAfter) closeDrawer();
      await loadWarehouse();
      return true;
    } catch (err) {
      toast(err.message, true);
      return false;
    }
  }

  function renderSkuModeNav(sku, activeMode) {
    if (!sku) return "";
    return `
      <div class="sku-mode-nav" role="tablist" aria-label="商品操作切换">
        <div class="sku-mode-nav__tabs">
          <button type="button" class="sku-mode-btn ${activeMode === "restock" ? "is-active" : ""}" data-sku-nav="restock">补货</button>
          <button type="button" class="sku-mode-btn ${activeMode === "dispatch" ? "is-active" : ""}" data-sku-nav="dispatch">出货</button>
          <button type="button" class="sku-mode-btn ${activeMode === "edit" ? "is-active" : ""}" data-sku-nav="edit">编辑商品</button>
        </div>
        <button type="button" class="sku-mode-btn is-danger" data-sku-nav="delete">删除商品</button>
      </div>
    `;
  }

  function bindSkuModeNav(sku, activeMode) {
    if (!sku) return;
    const nav = document.querySelector("#drawerBody .sku-mode-nav");
    if (!nav) return;
    nav.querySelectorAll("[data-sku-nav]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const target = btn.dataset.skuNav;
        if (target === activeMode) return;
        const latest = state.skus.find((x) => x.id === sku.id) || sku;
        if (target === "restock") {
          openRestockDrawer(latest, "");
        } else if (target === "dispatch") {
          openDispatchDrawer(latest, "available");
        } else if (target === "edit") {
          openSkuDrawer(latest);
        } else if (target === "delete") {
          await confirmDeleteSku(latest, true);
        }
      });
    });
  }

  function openSkuDrawer(sku) {
    const isEdit = Boolean(sku);
    const initSteps = (sku && Array.isArray(sku.secret_steps) && sku.secret_steps.length)
      ? sku.secret_steps.map((s) => ({ label: s.label || "", phrase: s.phrase || "" }))
      : [];
    openDrawer(
      "",
      isEdit ? `编辑 · ${sku.title}` : "上架新商品",
      `
      ${isEdit ? renderSkuModeNav(sku, "edit") : ""}
      <form id="skuForm" autocomplete="off">
        <div class="field">
          <label for="fSkuTitle">商品标题</label>
          <input id="fSkuTitle" type="text" value="${esc(sku ? sku.title : "")}" placeholder="例如 Gmail 老号 2021" required>
        </div>
        <div class="field">
          <label for="fSkuSub">简短描述（卡片摘要，选填）</label>
          <input id="fSkuSub" type="text" value="${esc(sku ? sku.subtitle : "")}" placeholder="例如 注册满 3 年 / 含辅助邮箱">
        </div>
        <div class="field">
          <label for="fSkuDetail">详细说明（仅点开详情展示，支持换行，选填）</label>
          <textarea id="fSkuDetail" rows="4" placeholder="例如 发货格式：账号----密码----辅邮&#10;凭咸鱼订单号在本站提货">${esc(sku ? sku.detail || "" : "")}</textarea>
        </div>
        <div class="field">
          <label for="fSkuNotice">注意事项（详情弹窗警示框，选填）</label>
          <textarea id="fSkuNotice" rows="3" placeholder="例如 建议使用对应地区干净节点登录，登录后请尽快自行接管">${esc(sku ? sku.notice || "" : "")}</textarea>
        </div>
        <div class="field">
          <label for="fSkuXianyuHint">对应咸鱼商品指引（选填，例如拍哪个链接/规格）</label>
          <input id="fSkuXianyuHint" type="text" value="${esc(sku ? sku.xianyu_hint || "" : "")}" placeholder="例如 拍咸鱼店内【1号商品】，做好咸鱼号后随时来填">
        </div>
        <div class="steps-editor">
          <div class="steps-editor__head">
            <span class="steps-editor__title">咸鱼暗语步骤（按商品固定配置，买家依次复制并打勾解锁）</span>
            <button type="button" class="btn-ghost btn-sm" id="btnAddStep">+ 加一步</button>
          </div>
          <div id="secretStepsList"></div>
          <div class="mono-dim" style="margin-top:4px">还没想好暗语可以先留空，随时回来填完保存即生效。</div>
        </div>
        <div class="promo-box">
          <div class="promo-box__head">
            <span class="promo-box__title">定价与限时优惠</span>
            <span class="promo-box__status" id="promoSummary">未开启优惠</span>
          </div>
          <div class="field-row">
            <div class="field" style="margin-bottom:0">
              <label for="fSkuPrice">原价（元）</label>
              <input id="fSkuPrice" type="number" step="0.01" min="0.01" value="${sku ? sku.price : ""}" placeholder="38" required>
            </div>
            <div class="field" style="margin-bottom:0">
              <label for="fSkuPromoPrice">限时优惠价（元，选填）</label>
              <input id="fSkuPromoPrice" type="number" step="0.01" min="0.01" value="${sku && sku.promo_price != null ? sku.promo_price : ""}" placeholder="留空表示无优惠">
            </div>
          </div>
          <div class="field promo-box__time">
            <label for="fSkuPromoEnd">恢复原价时间（留空 = 不限时长期特价）</label>
            <input id="fSkuPromoEnd" class="promo-dt-input" type="datetime-local" value="${sku && sku.promo_ends_at ? toDatetimeLocal(sku.promo_ends_at) : ""}">
            <div class="promo-presets" id="promoPresets">
              <button type="button" class="promo-preset-btn" data-hours="1">+1小时</button>
              <button type="button" class="promo-preset-btn" data-hours="3">+3小时</button>
              <button type="button" class="promo-preset-btn" data-hours="6">+6小时</button>
              <button type="button" class="promo-preset-btn" data-hours="24">+24小时</button>
              <button type="button" class="promo-preset-btn" data-action="forever">不限时</button>
              <button type="button" class="promo-preset-btn is-danger" data-action="clear">清除优惠</button>
            </div>
          </div>
        </div>
        <div class="toolbar" style="margin-top:20px">
          <button type="submit" class="btn-solid">保存商品</button>
          <button type="button" class="btn-ghost" id="btnCancelSku">取消</button>
        </div>
      </form>
      `
    );

    $("fSkuTitle").focus();
    $("btnCancelSku").addEventListener("click", closeDrawer);
    if (isEdit) bindSkuModeNav(sku, "edit");

    const stepsBox = $("secretStepsList");
    function addStepRow(label = "", phrase = "") {
      const idx = stepsBox.children.length + 1;
      const row = document.createElement("div");
      row.className = "step-edit-row";
      row.innerHTML = `
        <span class="step-edit-row__idx">0${idx}</span>
        <div class="step-edit-row__fields">
          <input type="text" class="js-step-label" value="${esc(label)}" placeholder="步骤提示，例如：去咸鱼私信发送暗语 ${idx}">
          <input type="text" class="js-step-phrase" value="${esc(phrase)}" placeholder="要买家复制的暗语原文，例如：你好，我想要一只小狗">
        </div>
        <button type="button" class="btn-danger btn-sm js-step-del">删</button>
      `;
      row.querySelector(".js-step-del").addEventListener("click", () => {
        row.remove();
        Array.from(stepsBox.children).forEach((el, i) => {
          const idxEl = el.querySelector(".step-edit-row__idx");
          if (idxEl) idxEl.textContent = String(i + 1).padStart(2, "0");
        });
      });
      stepsBox.appendChild(row);
    }
    if (initSteps.length) {
      initSteps.forEach((st) => addStepRow(st.label, st.phrase));
    }
    $("btnAddStep").addEventListener("click", () => addStepRow("", ""));

    function syncPromoSummary() {
      const sumEl = $("promoSummary");
      if (!sumEl) return;
      const orig = parseFloat($("fSkuPrice").value);
      const promoRaw = $("fSkuPromoPrice").value.trim();
      const endRaw = $("fSkuPromoEnd").value.trim();
      sumEl.classList.remove("is-live", "is-err");
      if (!promoRaw) {
        sumEl.textContent = "未开启优惠";
        return;
      }
      const promo = parseFloat(promoRaw);
      if (!(promo > 0) || (Number.isFinite(orig) && promo >= orig)) {
        sumEl.textContent = "限时价须低于原价";
        sumEl.classList.add("is-err");
        return;
      }
      if (!endRaw) {
        sumEl.textContent = `长期特价 ¥${promo}（不限时）`;
        sumEl.classList.add("is-live");
        return;
      }
      const ts = Math.floor(Date.parse(endRaw) / 1000);
      if (!Number.isFinite(ts)) {
        sumEl.textContent = "时间格式无效";
        sumEl.classList.add("is-err");
        return;
      }
      const left = ts - Math.floor(Date.now() / 1000);
      if (left <= 0) {
        sumEl.textContent = "所选时间已过期（将按原价）";
        sumEl.classList.add("is-err");
        return;
      }
      const hrs = Math.floor(left / 3600);
      const mins = Math.floor((left % 3600) / 60);
      const durText = hrs >= 24 ? `${Math.floor(hrs / 24)}天${hrs % 24}小时` : hrs > 0 ? `${hrs}小时${mins}分` : `${Math.max(1, mins)}分钟`;
      sumEl.textContent = `限时 ¥${promo} · ${durText}后恢复原价`;
      sumEl.classList.add("is-live");
    }

    $("fSkuPrice").addEventListener("input", syncPromoSummary);
    $("fSkuPromoPrice").addEventListener("input", syncPromoSummary);
    $("fSkuPromoEnd").addEventListener("input", () => {
      document.querySelectorAll("#promoPresets .promo-preset-btn").forEach((b) => b.classList.remove("is-active"));
      syncPromoSummary();
    });
    syncPromoSummary();

    $("promoPresets")?.addEventListener("click", (ev) => {
      const btn = ev.target.closest("button");
      if (!btn) return;
      document.querySelectorAll("#promoPresets .promo-preset-btn").forEach((b) => b.classList.remove("is-active"));
      const hrs = Number(btn.getAttribute("data-hours") || 0);
      const act = btn.getAttribute("data-action");
      if (hrs > 0) {
        const targetTs = Math.floor(Date.now() / 1000) + hrs * 3600;
        $("fSkuPromoEnd").value = toDatetimeLocal(targetTs);
        btn.classList.add("is-active");
      } else if (act === "forever") {
        $("fSkuPromoEnd").value = "";
        btn.classList.add("is-active");
      } else if (act === "clear") {
        $("fSkuPromoPrice").value = "";
        $("fSkuPromoEnd").value = "";
      }
      syncPromoSummary();
    });
    $("skuForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const origPrice = parseFloat($("fSkuPrice").value);
        const promoRaw = $("fSkuPromoPrice").value.trim();
        const endRaw = $("fSkuPromoEnd").value.trim();
        let promoPrice = null;
        let promoEndsAt = null;
        if (promoRaw !== "") {
          promoPrice = parseFloat(promoRaw);
          if (!(promoPrice > 0) || promoPrice >= origPrice) {
            toast("限时优惠价必须大于 0 且低于原价", true);
            return;
          }
          if (endRaw !== "") {
            const parsed = Date.parse(endRaw);
            if (!Number.isFinite(parsed)) {
              toast("恢复原价时间格式无效", true);
              return;
            }
            promoEndsAt = Math.floor(parsed / 1000);
          }
        }
        const secretSteps = Array.from(stepsBox.querySelectorAll(".step-edit-row"))
          .map((row, idx) => ({
            label: row.querySelector(".js-step-label").value.trim() || `暗语 ${idx + 1}`,
            phrase: row.querySelector(".js-step-phrase").value.trim(),
          }))
          .filter((s) => s.phrase);
        await api("/api/admin/skus", {
          method: "POST",
          body: {
            id: sku ? sku.id : "",
            title: $("fSkuTitle").value.trim(),
            subtitle: $("fSkuSub").value.trim(),
            detail: $("fSkuDetail").value.trim(),
            notice: $("fSkuNotice").value.trim(),
            price: origPrice,
            promo_price: promoPrice,
            promo_ends_at: promoEndsAt,
            badge: "",
            xianyu_hint: $("fSkuXianyuHint").value.trim(),
            secret_steps: secretSteps,
          },
        });
        toast(isEdit ? "商品已更新" : "商品已上架");
        closeDrawer();
        loadWarehouse();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  $("btnNewSku").addEventListener("click", () => openSkuDrawer(null));
  $("btnExportStock")?.addEventListener("click", (e) => {
    downloadExcel("/api/admin/export/stock.xlsx", "仓库账号明细.xlsx", e.currentTarget);
  });
  $("btnExportOrdersWh")?.addEventListener("click", (e) => {
    downloadExcel("/api/admin/export/orders.xlsx", "订单与账目明细.xlsx", e.currentTarget);
  });
  $("btnExportOrdersRel")?.addEventListener("click", (e) => {
    downloadExcel("/api/admin/export/orders.xlsx", "订单与账目明细.xlsx", e.currentTarget);
  });

  function extractAccountPreviewJS(plain) {
    const s = String(plain || "");
    const m = s.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
    if (m) return m[0];
    const first = s.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
    return first.length <= 48 ? first : first.slice(0, 47) + "…";
  }

  const _EMAIL_RE_JS = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/;
  const _CONT_LINE_RE_JS = /^(辅助|辅邮|备邮|recovery|rt|refresh|token|2fa|totp|秘钥|密钥|密码|pass|pwd|备注|note|卡密|key)[\s:：=\-]/i;

  function splitBatchText(rawText, rule = "smart") {
    const normalized = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (!normalized.trim()) return [];
    if (rule === "line") {
      return normalized.split("\n").filter((l) => l.trim() !== "");
    }
    if (rule === "blank") {
      return normalized
        .split(/\n[ \t]*\n+/)
        .map((blk) => blk.replace(/^\n+|\n+$/g, ""))
        .filter((blk) => blk.trim() !== "");
    }
    // smart: 有空行优先按空行分块；无空行则按新邮箱起点切分，续行（含 RT/Token/无邮箱行）自动归并到上一条
    const trimmedEdge = normalized.replace(/^\n+|\n+$/g, "");
    if (/\n[ \t]*\n/.test(trimmedEdge)) {
      return trimmedEdge
        .split(/\n[ \t]*\n+/)
        .map((blk) => blk.replace(/^\n+|\n+$/g, ""))
        .filter((blk) => blk.trim() !== "");
    }
    const lines = trimmedEdge.split("\n").filter((l) => l.trim() !== "");
    const blocks = [];
    for (const line of lines) {
      const t = line.trim();
      const hasEmail = _EMAIL_RE_JS.test(t);
      const isCont = _CONT_LINE_RE_JS.test(t);
      if (!blocks.length) {
        blocks.push(line);
      } else if (hasEmail && !isCont && _EMAIL_RE_JS.test(blocks[blocks.length - 1])) {
        blocks.push(line);
      } else {
        blocks[blocks.length - 1] += "\n" + line;
      }
    }
    return blocks;
  }

  function renderStockFilterTabsHtml(counts, activeFilter) {
    const avail = counts ? counts.available || 0 : 0;
    const manual = counts ? counts.sold_manual || 0 : 0;
    const auto = counts ? counts.sold_auto || 0 : 0;
    const locked = counts ? counts.locked || 0 : 0;
    const total = avail + manual + auto + locked;
    const tab = (val, label, num, cls) => `
      <button type="button" class="stock-tab ${cls} ${activeFilter === val ? "is-active" : ""}" data-stock-filter="${val}">
        <span>${label}</span>
        <strong>${num}</strong>
      </button>
    `;
    return [
      tab("", "全部", total, "is-all"),
      tab("available", "未出货", avail, "is-available"),
      tab("sold_manual", "人工出货", manual, "is-manual"),
      tab("sold_auto", "咸鱼放行", auto, "is-auto"),
      locked > 0 ? tab("locked", "锁定中", locked, "is-locked") : "",
    ].join("");
  }

  function bindStockFilterTabs() {
    const bar = $("stockFilterTabs");
    if (!bar) return;
    bar.querySelectorAll("[data-stock-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.stockFilter;
        if (next === state.stockStatusFilter) return;
        state.stockStatusFilter = next;
        state.expandedStockId = null;
        bar.querySelectorAll("[data-stock-filter]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.stockFilter === next);
        });
        refreshDrawerStockList();
      });
    });
  }

  function syncStockStatsBar(counts) {
    const bar = $("stockFilterTabs");
    if (bar && counts) {
      bar.innerHTML = renderStockFilterTabsHtml(counts, state.stockStatusFilter);
      bindStockFilterTabs();
    }
    if (state.activeStockMode === "dispatch" && counts) {
      const avail = counts.available || 0;
      const qtyInput = $("manualQty");
      const priceInput = $("manualUnitPrice");
      const btn = $("btnManualDispatch");
      const hint = $("dispatchAvailHint");
      if (qtyInput) {
        qtyInput.max = String(Math.max(1, avail));
        qtyInput.disabled = avail <= 0;
        if (avail > 0 && parseInt(qtyInput.value, 10) > avail) {
          qtyInput.value = String(avail);
        }
      }
      if (priceInput) priceInput.disabled = avail <= 0;
      if (btn) btn.disabled = avail <= 0;
      if (hint) {
        hint.textContent = avail > 0
          ? `当前可人工出货 ${avail} 条（按入库先后顺序提取，或直接点下方指定账号右侧「出货」）`
          : "当前无未出货库存，可切换上方筛选查看或撤销已人工出货记录";
      }
    }
  }

  async function openRestockDrawer(sku, initialFilter = "") {
    state.activeStockSku = sku;
    state.activeStockMode = "restock";
    state.stockStatusFilter = initialFilter;
    state.stockSearch = "";
    state.expandedStockId = null;
    state.selectedStockIds.clear();

    const initCounts = {
      available: sku.available || 0,
      sold_manual: sku.sold_manual || 0,
      sold_auto: sku.sold_auto || 0,
      locked: sku.locked || 0,
    };

    const isBatch = state.restockInputMode === "batch";

    openDrawer(
      "",
      `补货 / ${sku.title}`,
      `
      ${renderSkuModeNav(sku, "restock")}

      <div class="stock-compose">
        <div class="compose-mode-bar">
          <div class="compose-mode-tabs" role="tablist">
            <button type="button" class="compose-mode-btn ${!isBatch ? "is-active" : ""}" data-compose-mode="single">单条入库（按 Enter）</button>
            <button type="button" class="compose-mode-btn ${isBatch ? "is-active" : ""}" data-compose-mode="batch">批量导入（每行一条）</button>
          </div>
          <span class="mono-dim">原样加密保存，重复原文自动拦截</span>
        </div>

        <div id="composeSinglePanel" class="${isBatch ? "is-hidden" : ""}">
          <div class="field" style="margin-bottom:0">
            <textarea id="quickPayload" rows="3" spellcheck="false" placeholder="粘贴一条账号原文（按 Enter 直接入库，Shift + Enter 换行）"></textarea>
          </div>
          <div class="stock-compose__bar">
            <span class="mono-dim">支持多行原文（账号 / 密码 / 辅邮 / 2FA / Refresh token）</span>
            <button type="button" class="btn-solid btn-sm" id="btnQuickAdd">入库 →</button>
          </div>
        </div>

        <div id="composeBatchPanel" class="${isBatch ? "" : "is-hidden"}">
          <div class="batch-rule-bar">
            <span class="mono-dim">拆分方式：</span>
            <button type="button" class="batch-rule-btn is-active" data-split-rule="smart">智能归并（按邮箱/空行）</button>
            <button type="button" class="batch-rule-btn" data-split-rule="blank">按空行分块</button>
            <button type="button" class="batch-rule-btn" data-split-rule="line">每行一条</button>
          </div>
          <div class="field" style="margin-bottom:0">
            <textarea id="batchPayload" rows="5" spellcheck="false" placeholder="粘贴多条账号（支持 RT 换行、不规则分隔符）；下方实时预览拆分结果，可手动「并入上一条」微调"></textarea>
          </div>
          <div id="batchPreviewBox" class="batch-preview is-hidden"></div>
          <div class="stock-compose__bar">
            <button type="button" class="btn-ghost btn-sm" id="btnBatchClear">清空</button>
            <button type="button" class="btn-solid btn-sm" id="btnBatchAdd" disabled>确认批量入库 (0 条) →</button>
          </div>
        </div>
      </div>

      <div class="stock-filter-tabs" id="stockFilterTabs">${renderStockFilterTabsHtml(initCounts, initialFilter)}</div>

      <div class="stock-list-head">
        <div class="stock-list-head__left">
          <label class="chk-all-label">
            <input type="checkbox" id="chkAllInDrawer">
            <span id="chkAllLabel">全选可删</span>
          </label>
          <input type="search" id="drawerStockSearch" class="stock-search-input" placeholder="搜邮箱 / 订单号 / #编号">
        </div>
        <div class="toolbar" style="gap:6px">
          <button type="button" class="btn-danger btn-sm is-hidden" id="btnDrawerBatchDel">删除已选 (<span id="drawerBatchNum">0</span>)</button>
        </div>
      </div>

      <div id="drawerStockList"></div>
      `,
      true
    );

    bindSkuModeNav(sku, "restock");
    bindStockFilterTabs();

    const searchInput = $("drawerStockSearch");
    searchInput.addEventListener("input", () => {
      state.stockSearch = searchInput.value.trim();
      renderDrawerStockItems();
    });

    const singlePanel = $("composeSinglePanel");
    const batchPanel = $("composeBatchPanel");
    document.querySelectorAll("[data-compose-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.composeMode;
        state.restockInputMode = m;
        document.querySelectorAll("[data-compose-mode]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.composeMode === m);
        });
        singlePanel.classList.toggle("is-hidden", m !== "single");
        batchPanel.classList.toggle("is-hidden", m !== "batch");
        if (m === "single") $("quickPayload")?.focus();
        else $("batchPayload")?.focus();
      });
    });

    const ta = $("quickPayload");
    if (!isBatch) ta.focus();

    async function submitQuick() {
      const payload = ta.value;
      if (!payload || !payload.trim()) return toast("请输入要入库的内容", true);
      try {
        const res = await api("/api/admin/stock", { method: "POST", body: { sku: sku.id, payload } });
        ta.value = "";
        ta.focus();
        toast(`已入库 #${res.id}`);
        await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
        const latest = state.skus.find((x) => x.id === sku.id);
        if (latest) state.activeStockSku = latest;
      } catch (err) {
        toast(err.message, true);
      }
    }

    $("btnQuickAdd").addEventListener("click", submitQuick);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitQuick();
      }
    });

    // 批量导入实时拆分预览（支持规则切换 + 手动合并上一条 / 移除）
    const batchTa = $("batchPayload");
    const previewBox = $("batchPreviewBox");
    const btnBatchAdd = $("btnBatchAdd");
    let batchSplitRule = "smart";
    let batchDraftItems = [];

    function renderBatchPreview() {
      if (!batchDraftItems.length) {
        previewBox.classList.add("is-hidden");
        previewBox.innerHTML = "";
        btnBatchAdd.disabled = true;
        btnBatchAdd.textContent = "确认批量入库 (0 条) →";
        return;
      }

      const seenInPaste = new Set();
      let dupCount = 0;
      const rows = batchDraftItems.map((block, i) => {
        const isDup = seenInPaste.has(block);
        if (isDup) dupCount++;
        else seenInPaste.add(block);
        const primary = extractAccountPreviewJS(block);
        const lineCount = block.split("\n").length;
        return { idx: i, block, primary, lineCount, isDup };
      });
      const validCount = rows.filter((r) => !r.isDup).length;

      previewBox.classList.remove("is-hidden");
      previewBox.innerHTML = `
        <div class="batch-preview__head">
          <span>拆分预览：共 <strong>${rows.length}</strong> 条${dupCount > 0 ? ` · <em class="is-warn">${dupCount} 条批内重复将跳过</em>` : ""}</span>
          <span class="mono-dim">每张卡片独立存为 1 条加密库存</span>
        </div>
        <div class="batch-preview__list">
          ${rows
            .map(
              (r) => `
            <div class="batch-preview__item ${r.isDup ? "is-dup" : ""}">
              <div class="batch-preview__top">
                <div class="batch-preview__title">
                  <span class="batch-preview__idx">${String(r.idx + 1).padStart(2, "0")}</span>
                  <span class="batch-preview__primary">${esc(r.primary)}</span>
                  ${r.lineCount > 1 ? `<span class="batch-preview__lines">${r.lineCount} 行</span>` : ""}
                  ${r.isDup ? '<span class="tag is-locked">重复跳过</span>' : ""}
                </div>
                <div class="batch-preview__acts">
                  ${r.idx > 0 ? `<button type="button" class="btn-ghost btn-xs" data-batch-merge="${r.idx}" title="合并到上一条账号里">↑ 并入上一条</button>` : ""}
                  <button type="button" class="btn-ghost btn-xs" data-batch-remove="${r.idx}" title="移除此条">✕</button>
                </div>
              </div>
              <pre class="batch-preview__pre">${esc(r.block)}</pre>
            </div>
          `
            )
            .join("")}
        </div>
      `;

      previewBox.querySelectorAll("[data-batch-merge]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.dataset.batchMerge, 10);
          if (i > 0 && i < batchDraftItems.length) {
            batchDraftItems[i - 1] = batchDraftItems[i - 1] + "\n" + batchDraftItems[i];
            batchDraftItems.splice(i, 1);
            renderBatchPreview();
          }
        });
      });
      previewBox.querySelectorAll("[data-batch-remove]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.dataset.batchRemove, 10);
          if (i >= 0 && i < batchDraftItems.length) {
            batchDraftItems.splice(i, 1);
            renderBatchPreview();
          }
        });
      });

      btnBatchAdd.disabled = validCount === 0;
      btnBatchAdd.textContent = `确认批量入库 (${validCount} 条) →`;
    }

    function recomputeBatchDraft() {
      batchDraftItems = splitBatchText(batchTa.value, batchSplitRule);
      renderBatchPreview();
    }

    document.querySelectorAll("[data-split-rule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        batchSplitRule = btn.dataset.splitRule;
        document.querySelectorAll("[data-split-rule]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.splitRule === batchSplitRule);
        });
        recomputeBatchDraft();
      });
    });

    batchTa.addEventListener("input", recomputeBatchDraft);
    $("btnBatchClear").addEventListener("click", () => {
      batchTa.value = "";
      batchDraftItems = [];
      renderBatchPreview();
      batchTa.focus();
    });
    btnBatchAdd.addEventListener("click", async () => {
      const seen = new Set();
      const toSend = batchDraftItems.filter((it) => {
        if (seen.has(it)) return false;
        seen.add(it);
        return true;
      });
      if (!toSend.length) return;
      try {
        const res = await api("/api/admin/stock/batch", {
          method: "POST",
          body: { sku: sku.id, items: toSend },
        });
        const skipNote = res.skipped > 0 ? `，跳过重复 ${res.skipped} 条` : "";
        toast(`批量入库完成：成功 ${res.inserted} 条${skipNote}`);
        batchTa.value = "";
        batchDraftItems = [];
        renderBatchPreview();
        await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
        const latest = state.skus.find((x) => x.id === sku.id);
        if (latest) state.activeStockSku = latest;
      } catch (err) {
        toast(err.message, true);
      }
    });

    $("btnDrawerBatchDel").addEventListener("click", async () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const ok = await confirmModal({
        eyebrow: "BATCH DELETE",
        title: `删除已选的 ${ids.length} 条库存？`,
        desc: "仅删除未出货或人工出货记录，咸鱼放行订单受保护不可删。删除后不可恢复。",
        okText: "确认删除",
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await api("/api/admin/stock/batch-delete", { method: "POST", body: { ids } });
        toast(`已删除 ${res.deleted} 条`);
        await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
        const latest = state.skus.find((x) => x.id === sku.id);
        if (latest) state.activeStockSku = latest;
      } catch (err) {
        toast(err.message, true);
      }
    });

    await refreshDrawerStockList();
  }

  async function openDispatchDrawer(sku, initialFilter = "available") {
    state.activeStockSku = sku;
    state.activeStockMode = "dispatch";
    state.stockStatusFilter = initialFilter;
    state.stockSearch = "";
    state.expandedStockId = null;
    state.selectedStockIds.clear();

    const initCounts = {
      available: sku.available || 0,
      sold_manual: sku.sold_manual || 0,
      sold_auto: sku.sold_auto || 0,
      locked: sku.locked || 0,
    };

    const defaultUnitPrice = sku.effective_price != null ? sku.effective_price : sku.price;

    openDrawer(
      "",
      `出货 / ${sku.title}`,
      `
      ${renderSkuModeNav(sku, "dispatch")}

      <div class="manual-dispatch-bar is-focus" id="manualDispatchBar">
        <div class="manual-dispatch-bar__top">
          <div class="manual-dispatch-bar__left">
            <span class="manual-dispatch-bar__label">数量</span>
            <input id="manualQty" type="number" min="1" max="${Math.max(1, initCounts.available)}" step="1" value="1" aria-label="人工出货数量" ${initCounts.available <= 0 ? "disabled" : ""}>
            <span class="mono-dim">条</span>
            <span class="manual-dispatch-bar__label" style="margin-left:8px">实收单价</span>
            <input id="manualUnitPrice" type="number" min="0" step="0.01" value="${defaultUnitPrice != null ? defaultUnitPrice : ""}" aria-label="人工出货实收单价" ${initCounts.available <= 0 ? "disabled" : ""}>
            <span class="mono-dim">元</span>
          </div>
          <button type="button" class="btn-solid btn-sm" id="btnManualDispatch" ${initCounts.available <= 0 ? "disabled" : ""}>按序提取出货 →</button>
        </div>
        <div class="mono-dim manual-dispatch-bar__hint" id="dispatchAvailHint">
          ${initCounts.available > 0 ? `当前可人工出货 ${initCounts.available} 条（按入库先后提取，或直接点下方指定账号右侧「出货」；默认按 ${fmtMoney(defaultUnitPrice)} 计入概览）` : "当前无未出货库存，可切换下方筛选查看或撤销已人工出货记录"}
        </div>
      </div>

      <div id="dispatchResultBox" class="dispatch-result is-hidden"></div>

      <div class="stock-filter-tabs" id="stockFilterTabs">${renderStockFilterTabsHtml(initCounts, initialFilter)}</div>

      <div class="stock-list-head">
        <div class="stock-list-head__left">
          <label class="chk-all-label">
            <input type="checkbox" id="chkAllInDrawer">
            <span id="chkAllLabel">全选可出货</span>
          </label>
          <input type="search" id="drawerStockSearch" class="stock-search-input" placeholder="搜邮箱 / 批号 / 订单号 / #编号">
        </div>
        <div class="toolbar" style="gap:6px">
          <button type="button" class="btn-solid btn-sm is-hidden" id="btnDrawerBatchDispatch">出货已选 (<span id="drawerBatchDispNum">0</span>)</button>
          <button type="button" class="btn-warn btn-sm is-hidden" id="btnDrawerBatchRestore">撤销出货 (<span id="drawerBatchRestoreNum">0</span>)</button>
        </div>
      </div>

      <div id="drawerStockList"></div>
      `,
      true
    );

    bindSkuModeNav(sku, "dispatch");
    bindStockFilterTabs();

    const searchInput = $("drawerStockSearch");
    searchInput.addEventListener("input", () => {
      state.stockSearch = searchInput.value.trim();
      renderDrawerStockItems();
    });

    if (initCounts.available > 0) {
      const qtyInput = $("manualQty");
      qtyInput?.focus();
      qtyInput?.select();
    }

    function readManualUnitPrice() {
      const el = $("manualUnitPrice");
      if (!el || el.value.trim() === "") return null;
      const v = parseFloat(el.value);
      return Number.isFinite(v) && v >= 0 ? v : null;
    }

    $("btnManualDispatch").addEventListener("click", async () => {
      const latestSku = state.activeStockSku || sku;
      const avail = latestSku.available || 0;
      const qty = parseInt($("manualQty").value, 10);
      if (!(qty > 0)) return toast("请输入大于 0 的出货数量", true);
      if (avail <= 0) return toast("当前没有未出货库存", true);
      if (qty > avail) return toast(`未出货库存不足：当前仅剩 ${avail} 条`, true);
      const unitPrice = readManualUnitPrice();
      const priceNote = unitPrice != null ? `，按单价 ${fmtMoney(unitPrice)}（共 ${fmtMoney(unitPrice * qty)}）计入营收` : "";
      const ok = await confirmModal({
        eyebrow: "MANUAL DISPATCH",
        title: `人工出货 ${qty} 条库存？`,
        desc: `提取后将立即标记为「人工出货」${priceNote}，咸鱼放行不会再重复发出。如操作失误可一键撤销本批。`,
        okText: `确认出货 ${qty} 条`,
        danger: false,
      });
      if (!ok) return;
      const body = { sku: sku.id, qty };
      if (unitPrice != null) body.unit_price = unitPrice;
      await runManualDispatch(sku, body);
    });

    $("btnDrawerBatchDispatch").addEventListener("click", async () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const unitPrice = readManualUnitPrice();
      const priceNote = unitPrice != null ? `，按单价 ${fmtMoney(unitPrice)}（共 ${fmtMoney(unitPrice * ids.length)}）计入营收` : "";
      const ok = await confirmModal({
        eyebrow: "MANUAL DISPATCH",
        title: `人工出货已勾选的 ${ids.length} 条库存？`,
        desc: `所选条目均为「未出货」状态，出货后将标为「人工出货」${priceNote}，系统不会重复发货。`,
        okText: `确认出货 ${ids.length} 条`,
        danger: false,
      });
      if (!ok) return;
      const body = { ids };
      if (unitPrice != null) body.unit_price = unitPrice;
      await runManualDispatch(sku, body);
    });

    $("btnDrawerBatchRestore").addEventListener("click", async () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const ok = await confirmModal({
        eyebrow: "RESTORE STOCK",
        title: `撤销已勾选的 ${ids.length} 条人工出货？`,
        desc: "将重新变回「未出货（可用）」状态，可再次被放行或人工出货。仅在确认未发给买家时操作。",
        okText: `确认撤销 ${ids.length} 条`,
        danger: false,
      });
      if (!ok) return;
      try {
        const res = await api("/api/admin/stock/batch-restore", { method: "POST", body: { ids } });
        toast(`已撤销 ${res.restored} 条，退回未出货库存`);
        await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
        const latest = state.skus.find((x) => x.id === sku.id);
        if (latest) state.activeStockSku = latest;
      } catch (err) {
        toast(err.message, true);
      }
    });

    await refreshDrawerStockList();
  }

  function renderDispatchResult(sku, res, isHistory = false) {
    const box = $("dispatchResultBox");
    if (!box) return;
    const items = res.items || [];
    const joined = items.map((x) => x.payload).join("\n\n");
    box.classList.remove("is-hidden");
    box.innerHTML = `
      <div class="dispatch-result__head">
        <span class="dispatch-result__title">
          ${isHistory ? "人工出货批次原文" : "已人工出货"} <strong>${res.count}</strong> 条 · <code>${esc(res.batch_no)}</code>
        </span>
        <div class="toolbar" style="gap:6px">
          <button type="button" class="btn-solid btn-sm" id="btnCopyDispatch">一键复制全部</button>
          <button type="button" class="btn-ghost btn-sm" id="btnDownloadDispatch">下载 .txt</button>
          <button type="button" class="btn-warn btn-sm" id="btnUndoBatch">出货错了？撤销本批</button>
          <button type="button" class="btn-ghost btn-sm" id="btnCloseDispatch">收起</button>
        </div>
      </div>
      <textarea class="dispatch-result__ta" id="dispatchOutput" rows="${Math.min(12, Math.max(4, items.length * 2))}" readonly spellcheck="false"></textarea>
    `;
    const outEl = $("dispatchOutput");
    outEl.value = joined;
    $("btnCopyDispatch").addEventListener("click", () => copyText(joined));
    $("btnDownloadDispatch").addEventListener("click", () => {
      const blob = new Blob([joined], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${sku.id}-${res.batch_no}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    });
    $("btnUndoBatch").addEventListener("click", async () => {
      const ok = await confirmModal({
        eyebrow: "UNDO BATCH DISPATCH",
        title: `撤销本批 ${res.count} 条人工出货？`,
        desc: `批号 ${res.batch_no} 下的全部库存将恢复为「未出货（可用）」。请确认尚未发给买家。`,
        okText: "确认整批撤销",
        danger: true,
      });
      if (!ok) return;
      try {
        const rr = await api("/api/admin/stock/batch-restore", {
          method: "POST",
          body: { batch_no: res.batch_no },
        });
        toast(`已整批撤销 ${rr.restored} 条，退回未出货库存`);
        box.classList.add("is-hidden");
        box.innerHTML = "";
        await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
        const latest = state.skus.find((x) => x.id === sku.id);
        if (latest) state.activeStockSku = latest;
      } catch (err) {
        toast(err.message, true);
      }
    });
    $("btnCloseDispatch").addEventListener("click", () => {
      box.classList.add("is-hidden");
    });
  }

  async function runManualDispatch(sku, payloadBody) {
    try {
      const res = await api("/api/admin/stock/manual-dispatch", { method: "POST", body: payloadBody });
      toast(`已人工出货 ${res.count} 条`);
      renderDispatchResult(sku, res, false);
      $("dispatchResultBox")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
      const latest = state.skus.find((x) => x.id === sku.id);
      if (latest) state.activeStockSku = latest;
    } catch (err) {
      toast(err.message, true);
    }
  }

  function updateDrawerBatchBtn() {
    const n = state.selectedStockIds.size;
    const btnDel = $("btnDrawerBatchDel");
    const btnDisp = $("btnDrawerBatchDispatch");
    const btnRestore = $("btnDrawerBatchRestore");
    if (btnDel) {
      $("drawerBatchNum").textContent = n;
      btnDel.classList.toggle("is-hidden", n === 0);
    }
    if (btnDisp) {
      const isRestoreMode = state.activeStockMode === "dispatch" && state.stockStatusFilter === "sold_manual";
      $("drawerBatchDispNum").textContent = n;
      btnDisp.classList.toggle("is-hidden", n === 0 || isRestoreMode);
    }
    if (btnRestore) {
      const isRestoreMode = state.activeStockMode === "dispatch" && state.stockStatusFilter === "sold_manual";
      $("drawerBatchRestoreNum").textContent = n;
      btnRestore.classList.toggle("is-hidden", n === 0 || !isRestoreMode);
    }
  }

  async function refreshDrawerStockList() {
    const sku = state.activeStockSku;
    if (!sku || !$("drawerStockList")) return;
    const filter = state.stockStatusFilter;

    const qs = new URLSearchParams({ sku: sku.id, limit: "200" });
    if (filter) qs.set("status", filter);

    const data = await api("/api/admin/stock?" + qs.toString());
    if (data.counts) {
      sku.available = data.counts.available;
      sku.sold_manual = data.counts.sold_manual;
      sku.sold_auto = data.counts.sold_auto;
      sku.locked = data.counts.locked;
      syncStockStatsBar(data.counts);
    }

    state.stockItemsCache = data.items || [];
    state.stockItemsById.clear();
    state.stockItemsCache.forEach((it) => state.stockItemsById.set(it.id, it));
    if (state.expandedStockId != null && !state.stockItemsById.has(state.expandedStockId)) {
      state.expandedStockId = null;
    }
    renderDrawerStockItems();
  }

  function renderDrawerStockItems() {
    const sku = state.activeStockSku;
    const box = $("drawerStockList");
    if (!sku || !box) return;
    const mode = state.activeStockMode;
    const filter = state.stockStatusFilter;
    const isDispatchRestoreView = mode === "dispatch" && filter === "sold_manual";

    state.selectedStockIds.clear();
    updateDrawerBatchBtn();

    const chkAll = $("chkAllInDrawer");
    const chkAllLabel = $("chkAllLabel");
    if (chkAll) {
      chkAll.checked = false;
      chkAll.disabled = mode === "dispatch" && filter === "sold_auto";
    }
    if (chkAllLabel) {
      if (mode === "restock") chkAllLabel.textContent = "全选可删";
      else if (isDispatchRestoreView) chkAllLabel.textContent = "全选可撤销";
      else if (filter === "sold_auto") chkAllLabel.textContent = "只读";
      else chkAllLabel.textContent = "全选可出货";
    }

    const kw = (state.stockSearch || "").toLowerCase();
    const items = kw
      ? state.stockItemsCache.filter((it) => {
          const hay = `#${it.id} ${it.preview || ""} ${it.order_no || ""}`.toLowerCase();
          return hay.includes(kw);
        })
      : state.stockItemsCache;

    if (!items.length) {
      let emptyMsg = kw ? `没有匹配「${esc(state.stockSearch)}」的库存记录。` : "当前筛选下暂无库存记录。";
      if (!kw && mode === "restock" && !filter) emptyMsg = "暂无库存，在上方粘贴内容按回车或批量导入即可入库。";
      else if (!kw && mode === "dispatch" && filter === "available") emptyMsg = "当前没有未出货库存；可切换上方筛选查看「人工出货」或「咸鱼放行」记录。";
      box.innerHTML = `<div class="empty">${emptyMsg}</div>`;
      if (chkAll) chkAll.disabled = true;
      return;
    }

    function canSelectItem(it) {
      const dtype = getDispatchType(it);
      if (mode === "restock") {
        return dtype === "available" || dtype === "manual";
      }
      if (isDispatchRestoreView) {
        return dtype === "manual";
      }
      return dtype === "available";
    }

    let selectableCount = 0;
    box.innerHTML = items
      .map((it) => {
        const dtype = getDispatchType(it);
        const meta = DISPATCH_META[dtype] || DISPATCH_META.available;
        const selectable = canSelectItem(it);
        if (selectable) selectableCount++;

        let disabledTitle = "";
        if (!selectable) {
          if (mode === "restock") disabledTitle = "咸鱼放行订单受保护，不可删除";
          else if (dtype === "manual") disabledTitle = "已人工出货，不可重复出货（切至「人工出货」筛选可撤销）";
          else if (dtype === "xianyu" || dtype === "auto") disabledTitle = "咸鱼放行订单，不可再出货";
          else disabledTitle = "当前状态不可勾选";
        }

        let timeText = "";
        if (dtype === "manual") {
          const shortBatch = it.order_no ? String(it.order_no).slice(-8) : "";
          timeText = `${shortBatch ? `批号 ${esc(shortBatch)} · ` : ""}${fmtTime(it.sold_at)}`;
        } else if (dtype === "xianyu" || dtype === "auto") {
          const ono = it.order_no ? String(it.order_no).replace(/^XY:/, "") : "";
          timeText = `${ono ? `单号 ${esc(ono)} · ` : ""}${fmtTime(it.sold_at)}`;
        } else if (dtype === "locked") {
          timeText = "锁定中";
        }

        const isOpen = state.expandedStockId === it.id;
        const accountText = it.preview ? it.preview : `#${it.id}`;

        const acts = [];
        if (mode === "dispatch" && dtype === "available") {
          acts.push(`<button type="button" class="btn-solid btn-sm" data-quick-dispatch="${it.id}">出货</button>`);
        }
        if (mode === "dispatch" && dtype === "manual" && it.order_no) {
          acts.push(`<button type="button" class="btn-ghost btn-sm" data-batch-view="${esc(it.order_no)}" title="查看并复制同批人工出货原文">本批</button>`);
        }
        if (dtype === "manual") {
          acts.push(`<button type="button" class="btn-warn btn-sm" data-restore-id="${it.id}">撤销</button>`);
        }
        if (mode === "restock" && (dtype === "available" || dtype === "manual")) {
          acts.push(`<button type="button" class="btn-danger btn-sm" data-del-id="${it.id}">删除</button>`);
        }

        return `
      <div class="stock-item is-${meta.cls} ${isOpen ? "is-expanded" : ""}" data-stock-card="${it.id}">
        <div class="stock-item__main" data-card-toggle="${it.id}">
          <div class="stock-item__chk">
            <input type="checkbox" class="chk-d-stock" value="${it.id}" ${selectable ? "" : `disabled title="${esc(disabledTitle)}"`}>
          </div>
          <div class="stock-item__info">
            <div class="stock-item__account" title="${esc(accountText)}">${esc(accountText)}</div>
            <div class="stock-item__meta">
              <span class="tag is-${meta.cls}">${meta.label}</span>
              <span class="stock-item__id">#${it.id}</span>
              ${timeText ? `<span class="mono-dim stock-item__time" title="${esc(it.order_no || "")}">${timeText}</span>` : ""}
            </div>
          </div>
          ${acts.length ? `<div class="stock-item__acts">${acts.join("")}</div>` : ""}
        </div>
        <div class="stock-item__inline ${isOpen ? "" : "is-hidden"}" data-inline-box="${it.id}"></div>
      </div>
    `;
      })
      .join("");

    if (chkAll) {
      chkAll.disabled = selectableCount === 0;
      chkAll.onchange = () => {
        box.querySelectorAll(".chk-d-stock:not(:disabled)").forEach((c) => {
          c.checked = chkAll.checked;
          const id = parseInt(c.value, 10);
          if (chkAll.checked) state.selectedStockIds.add(id);
          else state.selectedStockIds.delete(id);
        });
        updateDrawerBatchBtn();
      };
    }

    box.querySelectorAll(".chk-d-stock:not(:disabled)").forEach((c) => {
      c.addEventListener("change", () => {
        const id = parseInt(c.value, 10);
        if (c.checked) state.selectedStockIds.add(id);
        else state.selectedStockIds.delete(id);
        if (chkAll) {
          const allEnabled = box.querySelectorAll(".chk-d-stock:not(:disabled)");
          chkAll.checked = allEnabled.length > 0 && state.selectedStockIds.size === allEnabled.length;
        }
        updateDrawerBatchBtn();
      });
    });

    box.querySelectorAll("[data-card-toggle]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("input, button, a, label")) return;
        toggleInlineRawStock(parseInt(row.dataset.cardToggle, 10));
      });
    });

    box.querySelectorAll("[data-quick-dispatch]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = parseInt(btn.dataset.quickDispatch, 10);
        const it = state.stockItemsById.get(id);
        const label = it && it.preview ? it.preview : `#${id}`;
        const el = $("manualUnitPrice");
        const v = el && el.value.trim() !== "" ? parseFloat(el.value) : null;
        const unitPrice = v != null && Number.isFinite(v) && v >= 0 ? v : null;
        const priceNote = unitPrice != null ? `，按实收 ${fmtMoney(unitPrice)} 计入营收` : "";
        const ok = await confirmModal({
          eyebrow: "MANUAL DISPATCH",
          title: `出货「${label}」？`,
          desc: `该账号（#${id}）将立即标为「人工出货」${priceNote}，出货后在上方展示完整原文方便复制。`,
          okText: "确认出货",
          danger: false,
        });
        if (!ok) return;
        const body = { ids: [id] };
        if (unitPrice != null) body.unit_price = unitPrice;
        await runManualDispatch(sku, body);
      });
    });

    box.querySelectorAll("[data-batch-view]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const bn = btn.dataset.batchView;
        try {
          const res = await api(`/api/admin/stock/batch/${encodeURIComponent(bn)}`);
          renderDispatchResult(sku, res, true);
          $("dispatchResultBox")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    box.querySelectorAll("[data-restore-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = parseInt(btn.dataset.restoreId, 10);
        const it = state.stockItemsById.get(id);
        const label = it && it.preview ? `${it.preview}（#${id}）` : `#${id}`;
        const ok = await confirmModal({
          eyebrow: "RESTORE STOCK",
          title: `撤销人工出货？`,
          desc: `${label} 将重新变回「未出货（可用）」状态，可再次被放行或人工出货。仅在确认未发给买家时操作。`,
          okText: "确认撤销出货",
          danger: false,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/stock/${id}/restore`, { method: "POST" });
          toast(`#${id} 已退回未出货库存`);
          await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
          const latest = state.skus.find((x) => x.id === sku.id);
          if (latest) state.activeStockSku = latest;
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    box.querySelectorAll("[data-del-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = parseInt(btn.dataset.delId, 10);
        const it = state.stockItemsById.get(id);
        const label = it && it.preview ? `${it.preview}（#${id}）` : `#${id}`;
        const ok = await confirmModal({
          eyebrow: "DELETE STOCK",
          title: `删除该条库存？`,
          desc: `将永久删除 ${label}，删除后不可恢复。`,
          okText: "确认删除",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/stock/${id}`, { method: "DELETE" });
          if (state.expandedStockId === id) state.expandedStockId = null;
          toast("已删除");
          await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
          const latest = state.skus.find((x) => x.id === sku.id);
          if (latest) state.activeStockSku = latest;
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    if (state.expandedStockId != null) {
      loadInlineRawStock(state.expandedStockId);
    }
  }

  function toggleInlineRawStock(itemId) {
    const prevId = state.expandedStockId;
    if (prevId === itemId) {
      state.expandedStockId = null;
      collapseInlineCard(itemId);
      return;
    }
    if (prevId != null) collapseInlineCard(prevId);
    state.expandedStockId = itemId;
    const card = document.querySelector(`[data-stock-card="${itemId}"]`);
    const inlineBox = document.querySelector(`[data-inline-box="${itemId}"]`);
    if (card) card.classList.add("is-expanded");
    if (inlineBox) {
      inlineBox.classList.remove("is-hidden");
      inlineBox.innerHTML = `<div class="mono-dim" style="padding:6px 0">正在解密原文…</div>`;
    }
    loadInlineRawStock(itemId);
  }

  function collapseInlineCard(itemId) {
    const card = document.querySelector(`[data-stock-card="${itemId}"]`);
    const inlineBox = document.querySelector(`[data-inline-box="${itemId}"]`);
    if (card) card.classList.remove("is-expanded");
    if (inlineBox) {
      inlineBox.classList.add("is-hidden");
      inlineBox.innerHTML = "";
    }
  }

  async function loadInlineRawStock(itemId) {
    const inlineBox = document.querySelector(`[data-inline-box="${itemId}"]`);
    if (!inlineBox) return;
    try {
      const it = await api(`/api/admin/stock/${itemId}`);
      if (state.expandedStockId !== itemId) return;
      const dtype = getDispatchType(it);
      const editable = dtype === "available";
      const metaParts = [];
      if (dtype === "manual") {
        metaParts.push(`人工出货（批号 ${esc(it.order_no || "—")}）`);
        metaParts.push(fmtTime(it.sold_at));
      } else if (dtype === "xianyu" || dtype === "auto") {
        const ono = it.order_no ? String(it.order_no).replace(/^XY:/, "") : "—";
        metaParts.push(`咸鱼放行（单号 ${esc(ono)}，只读保护）`);
        metaParts.push(fmtTime(it.sold_at));
      } else if (dtype === "available") {
        metaParts.push("未出货（可直接修改原文并保存；再点卡片头部收起）");
      }

      inlineBox.innerHTML = `
        <div class="stock-inline__meta mono-dim">${metaParts.join(" · ")}</div>
        <textarea class="stock-inline__ta" id="inlineRawTa_${it.id}" rows="4" spellcheck="false" ${editable ? "" : "readonly"}></textarea>
        <div class="stock-inline__acts">
          <div class="toolbar" style="gap:6px">
            <button type="button" class="btn-ghost btn-sm" data-inline-copy="${it.id}">复制原文</button>
            ${editable ? `<button type="button" class="btn-solid btn-sm" data-inline-save="${it.id}">保存修改</button>` : ""}
          </div>
        </div>
      `;
      const ta = $(`inlineRawTa_${it.id}`);
      if (ta) ta.value = it.payload || "";

      inlineBox.querySelector(`[data-inline-copy="${it.id}"]`)?.addEventListener("click", () => {
        copyText(ta ? ta.value : it.payload || "");
      });
      if (editable) {
        inlineBox.querySelector(`[data-inline-save="${it.id}"]`)?.addEventListener("click", async () => {
          try {
            await api(`/api/admin/stock/${it.id}`, { method: "PUT", body: { payload: ta.value } });
            toast("原文已更新");
            state.expandedStockId = null;
            await refreshDrawerStockList();
          } catch (err) {
            toast(err.message, true);
          }
        });
      }
    } catch (err) {
      if (state.expandedStockId === itemId) {
        inlineBox.innerHTML = `<div class="mono-dim" style="color:var(--red)">加载失败：${esc(err.message)}</div>`;
      }
    }
  }

  /* =========================================================================
     工作台（渠道双网址 / 卡密池 / 账号加工 / 一键铺货入库）
     ========================================================================= */
  const WB_SITE_TYPE = {
    verify: { label: "反重力", cls: "is-paper" },
    pro: { label: "Pro", cls: "is-red" },
    account: { label: "买号", cls: "is-paper" },
    tool: { label: "工具", cls: "" },
  };

  function wbGetSite(siteId) {
    return state.wbSites.find((s) => s.id === siteId) || null;
  }
  function wbGetKey(keyId) {
    return state.wbKeys.find((k) => k.id === keyId) || null;
  }

  function initWorkbenchBindings() {
    if (state.wbInited) return;
    state.wbInited = true;

    $("btnWbManageSites").addEventListener("click", openWbSitesDrawer);
    $("btnWbTogglePool").addEventListener("click", openWbPoolDrawer);
    $("btnWbToggleKeyIntake").addEventListener("click", openWbKeyIntakeDrawer);
    $("btnWbToggleAccIntake").addEventListener("click", openWbAccIntakeDrawer);

    $("wbSearchInput").addEventListener("input", () => {
      state.wbSearch = $("wbSearchInput").value.trim();
      renderWbItems();
    });
    $("wbChkAll").addEventListener("change", (e) => {
      const checked = e.target.checked;
      $("wbItemList").querySelectorAll(".wb-chk-item:not(:disabled)").forEach((c) => {
        c.checked = checked;
        const id = parseInt(c.value, 10);
        if (checked) state.wbSelectedIds.add(id);
        else state.wbSelectedIds.delete(id);
      });
      updateWbBatchBtn();
    });
    $("btnWbBatchPush").addEventListener("click", () => {
      const ids = Array.from(state.wbSelectedIds);
      if (ids.length) openWbStockPushDrawer(ids);
    });
  }

  async function loadWorkbench() {
    initWorkbenchBindings();
    const [wbData, skuData] = await Promise.all([
      api("/api/admin/workbench"),
      state.skus.length ? Promise.resolve(null) : api("/api/admin/skus"),
    ]);
    state.wbSites = wbData.sites || [];
    state.wbKeys = wbData.keys || [];
    state.wbItems = wbData.items || [];
    if (skuData && skuData.items) state.skus = skuData.items;
    state.wbSelectedIds.clear();
    if (state.wbExpandedId != null && !state.wbItems.some((x) => x.id === state.wbExpandedId)) {
      state.wbExpandedId = null;
    }
    renderWbTop();
    renderWbViewTabs();
    renderWbItems();
  }

  function renderWbTop() {
    const vAvail = state.wbKeys.filter((k) => k.type === "verify" && k.assigned_item_id == null).length;
    const pAvail = state.wbKeys.filter((k) => k.type === "pro" && k.assigned_item_id == null).length;
    const cntEl = $("wbPoolBtnCount");
    if (cntEl) cntEl.textContent = `(反重力 ${vAvail} / Pro ${pAvail})`;
  }

  function openWbSitesDrawer() {
    openDrawer(
      "",
      "常用网址与渠道",
      `
      <div style="margin-bottom:10px" class="mono-dim">已保存渠道（共 ${state.wbSites.length} 个，点即可复制）</div>
      <div id="wbSiteMgrList"></div>

      <div class="wb-drawer-sep">
        <div class="mono-dim" style="margin-bottom:10px">添加新渠道</div>
        <div class="wb-drawer-row">
          <div class="field">
            <label for="wbNewSiteType">类型</label>
            <select id="wbNewSiteType">
              <option value="verify">反重力</option>
              <option value="pro">Pro</option>
              <option value="account">买号</option>
              <option value="tool">工具</option>
            </select>
          </div>
          <div class="field">
            <label for="wbNewSiteName">渠道名称</label>
            <input id="wbNewSiteName" type="text" placeholder="例如：A站">
          </div>
        </div>
        <div class="field">
          <label for="wbNewSiteVerifyUrl">核验 / 使用网址（输卡密查单用）</label>
          <input id="wbNewSiteVerifyUrl" type="text" placeholder="https://...">
        </div>
        <div class="field">
          <label for="wbNewSiteBuyUrl">购买卡密网址（发卡网买卡用）</label>
          <input id="wbNewSiteBuyUrl" type="text" placeholder="https://...">
        </div>
        <div class="toolbar">
          <button type="button" class="btn-solid" id="btnWbAddSite">添加渠道</button>
        </div>
      </div>
      `,
      true
    );
    enhanceSelect($("wbNewSiteType"), false);

    $("btnWbAddSite").addEventListener("click", async () => {
      const type = $("wbNewSiteType").value;
      const name = $("wbNewSiteName").value.trim();
      const verify_url = $("wbNewSiteVerifyUrl").value.trim();
      const buy_url = $("wbNewSiteBuyUrl").value.trim();
      if (!name) return toast("请填写渠道名称", true);
      if (!verify_url && !buy_url) return toast("核验网址和购买网址至少填写一个", true);
      try {
        await api("/api/admin/workbench/sites", {
          method: "POST",
          body: { type, name, verify_url, buy_url },
        });
        toast("渠道已添加");
        await loadWorkbench();
        openWbSitesDrawer();
      } catch (err) {
        toast(err.message, true);
      }
    });

    const mgrBox = $("wbSiteMgrList");
    mgrBox.innerHTML = state.wbSites.length
      ? state.wbSites
          .map((s) => {
            const m = WB_SITE_TYPE[s.type] || { label: "渠道", cls: "" };
            const hasBoth = Boolean(s.buy_url && s.verify_url);
            return `
          <div class="wb-pool-row" data-wb-site-row="${s.id}">
            <div class="wb-pool-row__left">
              <span class="tag ${m.cls}">${m.label}</span>
              <strong>${esc(s.name)}</strong>
              ${s.verify_url ? `<div class="mono-dim" style="width:100%;word-break:break-all">核验：${esc(s.verify_url)}</div>` : ""}
              ${s.buy_url ? `<div class="mono-dim" style="width:100%;word-break:break-all">买卡：${esc(s.buy_url)}</div>` : ""}
            </div>
            <div class="toolbar" style="gap:6px">
              ${s.buy_url ? `<button type="button" class="btn-ghost btn-sm" data-wb-copy-url="${esc(s.buy_url)}">${hasBoth ? "复制买卡" : "复制网址"}</button>` : ""}
              ${s.verify_url ? `<button type="button" class="btn-ghost btn-sm" data-wb-copy-url="${esc(s.verify_url)}">${hasBoth ? "复制核验" : "复制网址"}</button>` : ""}
              <button type="button" class="btn-ghost btn-sm" data-wb-edit-site="${s.id}">编辑</button>
              <button type="button" class="btn-danger btn-sm" data-wb-del-site="${s.id}">删除</button>
            </div>
          </div>
        `;
          })
          .join("")
      : '<div class="empty">还没有保存任何渠道，在下方添加</div>';

    mgrBox.querySelectorAll("[data-wb-copy-url]").forEach((b) => {
      b.addEventListener("click", () => copyText(b.dataset.wbCopyUrl));
    });

    mgrBox.querySelectorAll("[data-wb-edit-site]").forEach((b) => {
      b.addEventListener("click", () => {
        const sid = parseInt(b.dataset.wbEditSite, 10);
        const s = wbGetSite(sid);
        const row = mgrBox.querySelector(`[data-wb-site-row="${sid}"]`);
        if (!s || !row) return;
        row.innerHTML = `
          <div style="width:100%">
            <div class="wb-drawer-row">
              <div class="field">
                <label>类型</label>
                <select class="js-edit-stype">
                  <option value="verify" ${s.type === "verify" ? "selected" : ""}>反重力</option>
                  <option value="pro" ${s.type === "pro" ? "selected" : ""}>Pro</option>
                  <option value="account" ${s.type === "account" ? "selected" : ""}>买号</option>
                  <option value="tool" ${s.type === "tool" ? "selected" : ""}>工具</option>
                </select>
              </div>
              <div class="field">
                <label>渠道名</label>
                <input type="text" class="js-edit-sname" value="${esc(s.name)}">
              </div>
            </div>
            <div class="field">
              <label>核验 / 使用网址</label>
              <input type="text" class="js-edit-vurl" value="${esc(s.verify_url)}">
            </div>
            <div class="field">
              <label>购买卡密网址</label>
              <input type="text" class="js-edit-burl" value="${esc(s.buy_url)}">
            </div>
            <div class="toolbar" style="gap:8px">
              <button type="button" class="btn-solid btn-sm js-save-site">保存</button>
              <button type="button" class="btn-ghost btn-sm js-cancel-site">取消</button>
            </div>
          </div>
        `;
        enhanceSelect(row.querySelector(".js-edit-stype"), false);
        row.querySelector(".js-cancel-site").addEventListener("click", openWbSitesDrawer);
        row.querySelector(".js-save-site").addEventListener("click", async () => {
          try {
            await api(`/api/admin/workbench/sites/${sid}`, {
              method: "PUT",
              body: {
                type: row.querySelector(".js-edit-stype").value,
                name: row.querySelector(".js-edit-sname").value.trim(),
                verify_url: row.querySelector(".js-edit-vurl").value.trim(),
                buy_url: row.querySelector(".js-edit-burl").value.trim(),
              },
            });
            toast("渠道已更新");
            await loadWorkbench();
            openWbSitesDrawer();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    });

    mgrBox.querySelectorAll("[data-wb-del-site]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await api(`/api/admin/workbench/sites/${b.dataset.wbDelSite}`, { method: "DELETE" });
          toast("渠道已删除");
          await loadWorkbench();
          openWbSitesDrawer();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  function openWbPoolDrawer() {
    const vAvail = state.wbKeys.filter((k) => k.type === "verify" && k.assigned_item_id == null).length;
    const vBusy = state.wbKeys.filter((k) => k.type === "verify" && k.assigned_item_id != null).length;
    const pAvail = state.wbKeys.filter((k) => k.type === "pro" && k.assigned_item_id == null).length;
    const pBusy = state.wbKeys.filter((k) => k.type === "pro" && k.assigned_item_id != null).length;

    openDrawer(
      "",
      "卡密池",
      `
      <div class="wb-row-between" style="margin-bottom:16px">
        <div class="wb-pool-stats">
          <span class="wb-pool-stat"><span>反重力</span><strong>可用 ${vAvail}</strong><span class="mono-dim">使用中 ${vBusy}</span></span>
          <span class="wb-pool-stat"><span>Pro</span><strong>可用 ${pAvail}</strong><span class="mono-dim">使用中 ${pBusy}</span></span>
        </div>
        <button type="button" class="btn-solid btn-sm" id="btnPoolToKeyIntake">+ 录入卡密</button>
      </div>
      <div id="wbPoolDrawerList"></div>
      `,
      true
    );

    $("btnPoolToKeyIntake").addEventListener("click", openWbKeyIntakeDrawer);
    const poolBox = $("wbPoolDrawerList");
    poolBox.innerHTML = state.wbKeys.length
      ? state.wbKeys
          .map((k) => {
            const m = WB_SITE_TYPE[k.type] || { label: k.type, cls: "" };
            const site = k.site_id ? wbGetSite(k.site_id) : null;
            const acc = k.assigned_item_id != null ? state.wbItems.find((x) => x.id === k.assigned_item_id) : null;
            return `
          <div class="wb-pool-row">
            <div class="wb-pool-row__left">
              <span class="tag ${m.cls}">${m.label}</span>
              ${site ? `<span class="tag">${esc(site.name)}</span>` : ""}
              <span class="wb-code-key">${esc(k.code)}</span>
              ${acc ? `<span class="tag is-red">使用中 ${esc(acc.preview)}</span>` : '<span class="tag is-paper">可用</span>'}
            </div>
            <div class="toolbar" style="gap:6px">
              ${site && site.verify_url ? `<button type="button" class="btn-ghost btn-sm" data-wb-copy-url="${esc(site.verify_url)}">复制核验网址</button>` : ""}
              <button type="button" class="btn-ghost btn-sm" data-wb-copy-code="${esc(k.code)}">复制卡密</button>
              ${!acc ? `<button type="button" class="btn-danger btn-sm" data-wb-del-key="${k.id}">删除</button>` : ""}
            </div>
          </div>
        `;
          })
          .join("")
      : '<div class="empty">卡密池为空，点右上角「+ 录入卡密」添加</div>';

    poolBox.querySelectorAll("[data-wb-copy-url]").forEach((b) => {
      b.addEventListener("click", () => copyText(b.dataset.wbCopyUrl));
    });
    poolBox.querySelectorAll("[data-wb-copy-code]").forEach((b) => {
      b.addEventListener("click", () => copyText(b.dataset.wbCopyCode));
    });
    poolBox.querySelectorAll("[data-wb-del-key]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await api(`/api/admin/workbench/keys/${b.dataset.wbDelKey}`, { method: "DELETE" });
          toast("卡密已删除");
          await loadWorkbench();
          openWbPoolDrawer();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  function openWbKeyIntakeDrawer() {
    let syncOn = false;
    openDrawer(
      "",
      "录入卡密到卡密池",
      `
      <div class="wb-drawer-row">
        <div class="field">
          <label for="wbKeyType">卡密类型</label>
          <select id="wbKeyType">
            <option value="verify">反重力</option>
            <option value="pro">Pro</option>
          </select>
        </div>
        <div class="field">
          <label for="wbKeySite">对应渠道</label>
          <div class="wb-site-pick-row">
            <select id="wbKeySite"></select>
            <button type="button" class="btn-ghost btn-sm is-hidden" id="btnWbCopySelectedBuyUrl">复制买卡</button>
          </div>
        </div>
      </div>

      <div class="field">
        <label for="wbKeyTotalCost">实付总金额（元，选填）</label>
        <input id="wbKeyTotalCost" type="number" step="0.01" min="0" placeholder="例如 22.50">
      </div>

      <button type="button" class="wb-sync-row" id="btnWbKeySyncToggle" style="width:100%">
        <span class="wb-sync-row__text">同步记入概览成本</span>
        <span class="wb-sync-row__pill" id="wbKeySyncPill">已关闭</span>
      </button>

      <div class="field">
        <label for="wbKeyBatchText">卡密列表（每行一张）</label>
        <textarea id="wbKeyBatchText" class="wb-textarea" rows="6" spellcheck="false" placeholder="每行粘贴一张卡密"></textarea>
      </div>

      <div class="wb-row-between" style="margin-top:14px">
        <span class="mono-dim" id="wbKeyCostHint">待录入 0 张卡密</span>
        <div class="toolbar" style="gap:8px">
          <button type="button" class="btn-ghost btn-sm" id="btnWbKeyClear">清空</button>
          <button type="button" class="btn-solid" id="btnWbKeySubmit" disabled>录入卡密池 (0 张) →</button>
        </div>
      </div>
      `,
      true
    );

    enhanceSelect($("wbKeyType"), false);
    const keyTa = $("wbKeyBatchText");
    const keyCost = $("wbKeyTotalCost");
    const btnSub = $("btnWbKeySubmit");

    function syncBuyBtn() {
      const sid = parseInt($("wbKeySite").value || "0", 10);
      const site = wbGetSite(sid);
      $("btnWbCopySelectedBuyUrl").classList.toggle("is-hidden", !(site && site.buy_url));
    }
    function syncSites() {
      const ktype = $("wbKeyType").value;
      const matched = state.wbSites.filter((s) => s.type === ktype);
      const list = matched.length ? matched : state.wbSites;
      const sel = $("wbKeySite");
      sel.innerHTML = list.length
        ? list.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")
        : '<option value="0">不绑定渠道</option>';
      enhanceSelect(sel, false);
      syncBuyBtn();
    }
    syncSites();

    $("wbKeyType").addEventListener("change", syncSites);
    $("wbKeySite").addEventListener("change", syncBuyBtn);
    $("btnWbCopySelectedBuyUrl").addEventListener("click", () => {
      const site = wbGetSite(parseInt($("wbKeySite").value, 10));
      if (site && site.buy_url) copyText(site.buy_url);
    });

    $("btnWbKeySyncToggle").addEventListener("click", () => {
      syncOn = !syncOn;
      $("btnWbKeySyncToggle").classList.toggle("is-on", syncOn);
      $("wbKeySyncPill").textContent = syncOn ? "已开启" : "已关闭";
    });

    function updateHint() {
      const codes = Array.from(new Set(keyTa.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)));
      const total = parseFloat(keyCost.value);
      const unit = total > 0 && codes.length > 0 ? ` / 折合 ${fmtMoney(total / codes.length)}/张` : "";
      $("wbKeyCostHint").textContent = `待录入 ${codes.length} 张${unit}`;
      btnSub.disabled = codes.length === 0;
      btnSub.textContent = `录入卡密池 (${codes.length} 张) →`;
    }
    keyTa.addEventListener("input", updateHint);
    keyCost.addEventListener("input", updateHint);
    $("btnWbKeyClear").addEventListener("click", () => {
      keyTa.value = "";
      keyCost.value = "";
      updateHint();
    });
    btnSub.addEventListener("click", async () => {
      const codes = Array.from(new Set(keyTa.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)));
      if (!codes.length) return;
      const total = parseFloat(keyCost.value);
      const siteVal = parseInt($("wbKeySite").value, 10);
      try {
        const res = await api("/api/admin/workbench/keys/batch", {
          method: "POST",
          body: {
            type: $("wbKeyType").value,
            site_id: Number.isFinite(siteVal) && siteVal > 0 ? siteVal : null,
            codes,
            total_cost: Number.isFinite(total) && total > 0 ? total : null,
            sync_cost: syncOn,
          },
        });
        const skipTxt = res.skipped > 0 ? `，跳过重复 ${res.skipped} 张` : "";
        const costTxt = res.cost_id ? "（已同步概览成本）" : "";
        toast(`已录入 ${res.inserted} 张卡密${skipTxt}${costTxt}`);
        closeDrawer();
        await loadWorkbench();
      } catch (err) {
        toast(err.message, true);
      }
    });
    keyTa.focus();
  }

  function openWbAccIntakeDrawer() {
    let syncOn = false;
    state.wbAccRule = "smart";
    state.wbAccDraft = [];

    openDrawer(
      "",
      "录入账号到工作台",
      `
      <div class="wb-drawer-row">
        <div class="field">
          <label for="wbAccSource">来源</label>
          <select id="wbAccSource">
            <option value="进货">进货</option>
            <option value="自产">自产</option>
          </select>
        </div>
        <div class="field">
          <label for="wbAccName">品名 / 备注</label>
          <input id="wbAccName" type="text" placeholder="例如：随机老号">
        </div>
      </div>

      <div class="field">
        <label for="wbAccTotalCost">实付总金额（元，选填）</label>
        <input id="wbAccTotalCost" type="number" step="0.01" min="0" placeholder="例如 18.54">
      </div>

      <button type="button" class="wb-sync-row" id="btnWbAccSyncToggle" style="width:100%">
        <span class="wb-sync-row__text">同步记入概览成本</span>
        <span class="wb-sync-row__pill" id="wbAccSyncPill">已关闭</span>
      </button>

      <div class="batch-rule-bar">
        <span class="mono-dim">拆分方式：</span>
        <button type="button" class="batch-rule-btn is-active" data-wb-rule="smart">智能归并</button>
        <button type="button" class="batch-rule-btn" data-wb-rule="blank">按空行分块</button>
        <button type="button" class="batch-rule-btn" data-wb-rule="line">每行一条</button>
      </div>
      <textarea id="wbAccText" class="wb-textarea" rows="5" spellcheck="false" placeholder="粘贴账号原文，下方实时预览拆分"></textarea>
      <div id="wbAccPreview" class="batch-preview is-hidden"></div>

      <div class="wb-row-between" style="margin-top:14px">
        <span class="mono-dim" id="wbAccCostHint">待录入 0 个账号</span>
        <div class="toolbar" style="gap:8px">
          <button type="button" class="btn-ghost btn-sm" id="btnWbAccClear">清空</button>
          <button type="button" class="btn-solid" id="btnWbAccSubmit" disabled>录入到工作台 (0 个) →</button>
        </div>
      </div>
      `,
      true
    );

    enhanceSelect($("wbAccSource"), false);
    const accTa = $("wbAccText");
    const accCost = $("wbAccTotalCost");
    const accPreview = $("wbAccPreview");
    const btnSub = $("btnWbAccSubmit");

    $("btnWbAccSyncToggle").addEventListener("click", () => {
      syncOn = !syncOn;
      $("btnWbAccSyncToggle").classList.toggle("is-on", syncOn);
      $("wbAccSyncPill").textContent = syncOn ? "已开启" : "已关闭";
    });

    function renderPreview() {
      const list = state.wbAccDraft;
      const total = parseFloat(accCost.value);
      const unit = total > 0 && list.length > 0 ? ` / 折合 ${fmtMoney(total / list.length)}/个` : "";
      $("wbAccCostHint").textContent = `待录入 ${list.length} 个${unit}`;
      if (!list.length) {
        accPreview.classList.add("is-hidden");
        accPreview.innerHTML = "";
        btnSub.disabled = true;
        btnSub.textContent = "录入到工作台 (0 个) →";
        return;
      }
      accPreview.classList.remove("is-hidden");
      accPreview.innerHTML = `
        <div class="batch-preview__head">
          <span>拆分预览：共 <strong>${list.length}</strong> 个账号</span>
          <span class="mono-dim">可点「↑ 并入上一条」微调</span>
        </div>
        <div class="batch-preview__list">
          ${list
            .map(
              (blk, i) => `
            <div class="batch-preview__item">
              <div class="batch-preview__top">
                <div class="batch-preview__title">
                  <span class="batch-preview__idx">${String(i + 1).padStart(2, "0")}</span>
                  <span class="batch-preview__primary">${esc(extractAccountPreviewJS(blk))}</span>
                </div>
                <div class="batch-preview__acts">
                  ${i > 0 ? `<button type="button" class="btn-ghost btn-xs" data-wb-merge="${i}">↑ 并入上一条</button>` : ""}
                  <button type="button" class="btn-ghost btn-xs" data-wb-rem="${i}">✕</button>
                </div>
              </div>
              <pre class="batch-preview__pre">${esc(blk)}</pre>
            </div>
          `
            )
            .join("")}
        </div>
      `;
      accPreview.querySelectorAll("[data-wb-merge]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.dataset.wbMerge, 10);
          state.wbAccDraft[i - 1] += "\n" + state.wbAccDraft[i];
          state.wbAccDraft.splice(i, 1);
          renderPreview();
        });
      });
      accPreview.querySelectorAll("[data-wb-rem]").forEach((b) => {
        b.addEventListener("click", () => {
          state.wbAccDraft.splice(parseInt(b.dataset.wbRem, 10), 1);
          renderPreview();
        });
      });
      btnSub.disabled = false;
      btnSub.textContent = `录入到工作台 (${list.length} 个) →`;
    }

    document.querySelectorAll("[data-wb-rule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.wbAccRule = btn.dataset.wbRule;
        document.querySelectorAll("[data-wb-rule]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.wbRule === state.wbAccRule);
        });
        state.wbAccDraft = splitBatchText(accTa.value, state.wbAccRule);
        renderPreview();
      });
    });
    accTa.addEventListener("input", () => {
      state.wbAccDraft = splitBatchText(accTa.value, state.wbAccRule);
      renderPreview();
    });
    accCost.addEventListener("input", renderPreview);
    $("btnWbAccClear").addEventListener("click", () => {
      accTa.value = "";
      accCost.value = "";
      state.wbAccDraft = [];
      renderPreview();
    });
    btnSub.addEventListener("click", async () => {
      if (!state.wbAccDraft.length) return;
      const total = parseFloat(accCost.value);
      try {
        const res = await api("/api/admin/workbench/items/batch", {
          method: "POST",
          body: {
            items: state.wbAccDraft,
            source: $("wbAccSource").value,
            source_note: $("wbAccName").value.trim(),
            total_cost: Number.isFinite(total) && total > 0 ? total : null,
            sync_cost: syncOn,
          },
        });
        const skipTxt = res.skipped > 0 ? `，跳过重复 ${res.skipped} 个` : "";
        const costTxt = res.cost_id ? "（已同步概览成本）" : "";
        toast(`已录入 ${res.inserted} 个账号${skipTxt}${costTxt}`);
        closeDrawer();
        await loadWorkbench();
      } catch (err) {
        toast(err.message, true);
      }
    });
    accTa.focus();
  }

  function renderWbViewTabs() {
    const activeCount = state.wbItems.filter((x) => !x.stocked_at).length;
    const stockedCount = state.wbItems.filter((x) => Boolean(x.stocked_at)).length;
    const box = $("wbViewTabs");
    box.innerHTML = `
      <button type="button" class="stock-tab ${state.wbView === "active" ? "is-active" : ""}" data-wb-view="active">全部 <strong>${activeCount}</strong></button>
      <button type="button" class="stock-tab ${state.wbView === "stocked" ? "is-active" : ""}" data-wb-view="stocked">已入库 <strong>${stockedCount}</strong></button>
    `;
    box.querySelectorAll("[data-wb-view]").forEach((b) => {
      b.addEventListener("click", () => {
        state.wbView = b.dataset.wbView;
        state.wbSelectedIds.clear();
        state.wbExpandedId = null;
        renderWbViewTabs();
        renderWbItems();
      });
    });
  }

  function updateWbBatchBtn() {
    const n = state.wbSelectedIds.size;
    $("wbSelCount").textContent = n;
    $("btnWbBatchPush").classList.toggle("is-hidden", n === 0 || state.wbView === "stocked");
  }

  function renderWbTrackHtml(it, track, label) {
    const st = track === "verify" ? it.verify_status : it.pro_status;
    const kid = track === "verify" ? it.verify_key_id : it.pro_key_id;
    const kObj = kid ? wbGetKey(kid) : null;
    const site = kObj && kObj.site_id ? wbGetSite(kObj.site_id) : null;
    const isChk = st === "checking";
    const isDone = st === "done";
    const stText = isChk ? "待查" : isDone ? "已完成" : "未开始";
    const stCls = isChk ? "is-red" : isDone ? "is-solid" : "";
    const locked = Boolean(it.stocked_at);

    return `
      <div class="wb-track ${isChk ? "is-checking" : isDone ? "is-done" : ""}">
        <div class="wb-track__row">
          <div class="wb-track__left">
            <span class="wb-track__label">${label}</span>
            <span class="tag ${stCls}">${stText}</span>
            ${site && site.verify_url ? `<button type="button" class="wb-track__site" data-wb-copy-url="${esc(site.verify_url)}">${esc(site.name)} 复制核验</button>` : site ? `<span class="tag">${esc(site.name)}</span>` : ""}
          </div>
          <div class="wb-track__acts">
            ${!locked && st === "todo" ? `
              <button type="button" class="btn-solid btn-xs" data-wb-assign="${it.id}:${track}">领卡密</button>
              <button type="button" class="btn-ghost btn-xs" data-wb-track="${it.id}:${track}:self_done">自完成</button>
            ` : ""}
            ${!locked && isChk ? `
              <button type="button" class="btn-solid btn-xs" data-wb-track="${it.id}:${track}:key_ok">成功</button>
              <button type="button" class="btn-danger btn-xs" data-wb-track="${it.id}:${track}:key_fail">失败回池</button>
            ` : ""}
            ${!locked && isDone ? `
              <button type="button" class="btn-ghost btn-xs" data-wb-track="${it.id}:${track}:reset">重置</button>
            ` : ""}
          </div>
        </div>
        ${kObj ? `
          <div class="wb-track__row">
            <span class="wb-code-key">${esc(kObj.code)}</span>
            <button type="button" class="btn-ghost btn-xs" data-wb-copy-code="${esc(kObj.code)}">复制卡密</button>
          </div>
        ` : ""}
      </div>
    `;
  }

  function renderWbItems() {
    const box = $("wbItemList");
    if (!box) return;
    const kw = (state.wbSearch || "").toLowerCase();
    const list = state.wbItems.filter((it) => {
      if (state.wbView === "active" && it.stocked_at) return false;
      if (state.wbView === "stocked" && !it.stocked_at) return false;
      if (kw) {
        const vk = it.verify_key_id ? wbGetKey(it.verify_key_id) : null;
        const pk = it.pro_key_id ? wbGetKey(it.pro_key_id) : null;
        const vs = vk && vk.site_id ? wbGetSite(vk.site_id) : null;
        const ps = pk && pk.site_id ? wbGetSite(pk.site_id) : null;
        const hay = `#${it.id} ${it.preview || ""} ${it.source || ""} ${it.source_note || ""} ${vk ? vk.code : ""} ${pk ? pk.code : ""} ${vs ? vs.name : ""} ${ps ? ps.name : ""} ${it.stocked_sku_title || ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const chkAll = $("wbChkAll");
    if (chkAll) {
      chkAll.checked = false;
      chkAll.disabled = state.wbView === "stocked" || !list.length;
    }
    state.wbSelectedIds.clear();
    updateWbBatchBtn();

    if (!list.length) {
      box.innerHTML = `<div class="empty">${state.wbView === "stocked" ? "暂无已铺货入库的归档记录。" : "暂无在制账号，点右上角「+ 录入账号」开始加工。"}</div>`;
      return;
    }

    box.innerHTML = list
      .map((it) => {
        const open = state.wbExpandedId === it.id;
        const hasChk = !it.stocked_at && (it.verify_status === "checking" || it.pro_status === "checking");
        const isReady = !it.stocked_at && it.verify_status === "done" && it.pro_status === "done";
        const cardCls = [
          "wb-card",
          hasChk ? "has-checking" : "",
          isReady ? "is-ready" : "",
          it.stocked_at ? "is-stocked" : "",
          open ? "is-expanded" : "",
        ].filter(Boolean).join(" ");

        return `
      <div class="${cardCls}" data-wb-card="${it.id}">
        <div class="wb-card__head" data-wb-toggle="${it.id}">
          <div class="wb-card__chk">
            <input type="checkbox" class="wb-chk-item" value="${it.id}" ${it.stocked_at ? "disabled" : ""}>
          </div>
          <div class="wb-card__body">
            <div class="wb-card__top">
              <span class="wb-card__email">${esc(it.preview || `#${it.id}`)}</span>
              <span class="tag">${esc(it.source)}${it.source_note ? ` / ${esc(it.source_note)}` : ""}</span>
              ${it.stocked_at ? `<span class="tag is-paper">已入库 ${esc(it.stocked_sku_title || it.stocked_sku)} #${it.stocked_stock_id || ""}</span>` : ""}
            </div>
            <div class="wb-tracks">
              ${renderWbTrackHtml(it, "verify", "反重力")}
              ${renderWbTrackHtml(it, "pro", "Pro")}
            </div>
          </div>
          ${!it.stocked_at ? `<div class="wb-card__right"><button type="button" class="btn-solid btn-sm" data-wb-push-one="${it.id}">铺货入库 →</button></div>` : ""}
        </div>
        <div class="wb-card__detail ${open ? "" : "is-hidden"}" data-wb-detail="${it.id}"></div>
      </div>
    `;
      })
      .join("");

    box.querySelectorAll("[data-wb-toggle]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("input, button, select, textarea, label")) return;
        toggleWbInlineCard(parseInt(el.dataset.wbToggle, 10));
      });
    });
    box.querySelectorAll("[data-wb-copy-url]").forEach((b) => {
      b.addEventListener("click", () => copyText(b.dataset.wbCopyUrl));
    });
    box.querySelectorAll("[data-wb-copy-code]").forEach((b) => {
      b.addEventListener("click", () => copyText(b.dataset.wbCopyCode));
    });
    box.querySelectorAll("[data-wb-assign]").forEach((b) => {
      b.addEventListener("click", () => {
        const [idStr, track] = b.dataset.wbAssign.split(":");
        requestWbAssignKey(parseInt(idStr, 10), track);
      });
    });
    box.querySelectorAll("[data-wb-track]").forEach((b) => {
      b.addEventListener("click", async () => {
        const [idStr, track, action] = b.dataset.wbTrack.split(":");
        try {
          await api(`/api/admin/workbench/items/${idStr}/track`, {
            method: "POST",
            body: { track, action },
          });
          if (action === "key_ok") toast("已确认成功，卡密已彻底删除");
          else if (action === "key_fail") toast("已退回可用池，下个号可继续使用");
          else if (action === "self_done") toast("已标记完成");
          await loadWorkbench();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    box.querySelectorAll("[data-wb-push-one]").forEach((b) => {
      b.addEventListener("click", () => openWbStockPushDrawer([parseInt(b.dataset.wbPushOne, 10)]));
    });
    box.querySelectorAll(".wb-chk-item:not(:disabled)").forEach((c) => {
      c.addEventListener("change", () => {
        const id = parseInt(c.value, 10);
        if (c.checked) state.wbSelectedIds.add(id);
        else state.wbSelectedIds.delete(id);
        updateWbBatchBtn();
      });
    });

    if (state.wbExpandedId != null) loadWbInlineDetail(state.wbExpandedId);
  }

  function toggleWbInlineCard(itemId) {
    const prev = state.wbExpandedId;
    if (prev === itemId) {
      state.wbExpandedId = null;
      const c = document.querySelector(`[data-wb-card="${itemId}"]`);
      const d = document.querySelector(`[data-wb-detail="${itemId}"]`);
      if (c) c.classList.remove("is-expanded");
      if (d) { d.classList.add("is-hidden"); d.innerHTML = ""; }
      return;
    }
    if (prev != null) {
      const pc = document.querySelector(`[data-wb-card="${prev}"]`);
      const pd = document.querySelector(`[data-wb-detail="${prev}"]`);
      if (pc) pc.classList.remove("is-expanded");
      if (pd) { pd.classList.add("is-hidden"); pd.innerHTML = ""; }
    }
    state.wbExpandedId = itemId;
    const c = document.querySelector(`[data-wb-card="${itemId}"]`);
    const d = document.querySelector(`[data-wb-detail="${itemId}"]`);
    if (c) c.classList.add("is-expanded");
    if (d) {
      d.classList.remove("is-hidden");
      d.innerHTML = '<div class="mono-dim">正在解密原文…</div>';
    }
    loadWbInlineDetail(itemId);
  }

  async function loadWbInlineDetail(itemId) {
    const d = document.querySelector(`[data-wb-detail="${itemId}"]`);
    if (!d) return;
    try {
      const it = await api(`/api/admin/workbench/items/${itemId}`);
      if (state.wbExpandedId !== itemId) return;
      const editable = !it.stocked_at;
      d.innerHTML = `
        <div class="field" style="margin-bottom:8px">
          <label for="wbTa_${it.id}">账号原文（再点卡片头部收起）</label>
          <textarea class="stock-inline__ta" id="wbTa_${it.id}" rows="4" spellcheck="false" ${editable ? "" : "readonly"}></textarea>
        </div>
        <div class="stock-inline__acts">
          <div class="toolbar" style="gap:8px">
            <button type="button" class="btn-ghost btn-sm" data-wb-copy-raw="${it.id}">复制原文</button>
            ${editable ? `<button type="button" class="btn-solid btn-sm" data-wb-save-raw="${it.id}">保存原文</button>` : ""}
          </div>
          ${editable ? `<button type="button" class="btn-danger btn-sm" data-wb-del-item="${it.id}">删除账号</button>` : ""}
        </div>
      `;
      const ta = $(`wbTa_${it.id}`);
      if (ta) ta.value = it.payload || "";
      d.querySelector(`[data-wb-copy-raw="${it.id}"]`)?.addEventListener("click", () => copyText(ta ? ta.value : ""));
      d.querySelector(`[data-wb-save-raw="${it.id}"]`)?.addEventListener("click", async () => {
        try {
          await api(`/api/admin/workbench/items/${it.id}`, { method: "PUT", body: { payload: ta.value } });
          toast("账号原文已保存");
          state.wbExpandedId = null;
          await loadWorkbench();
        } catch (err) {
          toast(err.message, true);
        }
      });
      d.querySelector(`[data-wb-del-item="${it.id}"]`)?.addEventListener("click", async () => {
        const ok = await confirmModal({
          eyebrow: "DELETE ITEM",
          title: "删除该工作台账号？",
          desc: "若该账号正占用卡密，卡密会自动退回可用池。",
          okText: "确认删除",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/workbench/items/${it.id}`, { method: "DELETE" });
          state.wbExpandedId = null;
          toast("已删除");
          await loadWorkbench();
        } catch (err) {
          toast(err.message, true);
        }
      });
    } catch (err) {
      if (state.wbExpandedId === itemId) {
        d.innerHTML = `<div class="mono-dim" style="color:var(--red)">加载失败：${esc(err.message)}</div>`;
      }
    }
  }

  async function requestWbAssignKey(itemId, track) {
    const avail = state.wbKeys.filter((k) => k.type === track && k.assigned_item_id == null);
    if (!avail.length) {
      return toast(`${track === "verify" ? "反重力" : "Pro"}卡密池已空，请先录入卡密`, true);
    }
    const bySite = new Map();
    avail.forEach((k) => {
      const sid = k.site_id || 0;
      if (!bySite.has(sid)) bySite.set(sid, []);
      bySite.get(sid).push(k);
    });
    const doAssign = async (siteId) => {
      try {
        const body = { track, action: "assign_key" };
        if (siteId > 0) body.site_id = siteId;
        const res = await api(`/api/admin/workbench/items/${itemId}/track`, { method: "POST", body });
        toast(`已领卡密：${res.code || ""}`);
        closeDrawer();
        await loadWorkbench();
      } catch (err) {
        toast(err.message, true);
      }
    };
    if (bySite.size === 1) {
      const onlySid = Array.from(bySite.keys())[0];
      await doAssign(onlySid);
      return;
    }
    const acc = state.wbItems.find((x) => x.id === itemId);
    openDrawer(
      "",
      `领取${track === "verify" ? "反重力" : "Pro"}卡密`,
      `
      <p class="mono-dim" style="margin:0 0 14px">账号：${esc(acc ? acc.preview : `#${itemId}`)}（选择要使用的渠道卡密）</p>
      <div id="wbSitePickList">
        ${Array.from(bySite.entries())
          .map(([sid, list]) => {
            const site = sid ? wbGetSite(sid) : null;
            return `
          <button type="button" class="wb-site-pick-btn" data-pick-sid="${sid}">
            <div>
              <div style="font-weight:700">${esc(site ? site.name : "未绑定渠道")}</div>
              ${site && site.verify_url ? `<div class="mono-dim">${esc(site.verify_url)}</div>` : ""}
            </div>
            <span class="tag is-paper">可用 ${list.length} 张</span>
          </button>
        `;
          })
          .join("")}
      </div>
      `
    );
    $("wbSitePickList").querySelectorAll("[data-pick-sid]").forEach((b) => {
      b.addEventListener("click", () => doAssign(parseInt(b.dataset.pickSid, 10)));
    });
  }

  async function openWbStockPushDrawer(ids) {
    if (!state.skus.length) {
      const d = await api("/api/admin/skus");
      state.skus = d.items || [];
    }
    if (!state.skus.length) return toast("仓库还没有商品，请先去「仓库」上架商品", true);
    const targets = state.wbItems.filter((x) => ids.includes(x.id));
    openDrawer(
      "",
      `铺货 ${targets.length} 个账号到仓库`,
      `
      <p class="mono-dim" style="margin:0 0 14px;word-break:break-all">${esc(targets.map((x) => x.preview || `#${x.id}`).join(" / "))}</p>
      <div class="field">
        <label for="wbPushSkuSel">选择目标仓库商品</label>
        <select id="wbPushSkuSel">
          ${state.skus.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}（当前未出货 ${s.available}）</option>`).join("")}
        </select>
      </div>
      <div class="toolbar" style="margin-top:16px">
        <button type="button" class="btn-solid" id="btnWbConfirmPush">确认铺货入库 →</button>
        <button type="button" class="btn-ghost" id="btnWbCancelPush">取消</button>
      </div>
      `
    );
    enhanceSelect($("wbPushSkuSel"), false);
    $("btnWbCancelPush").addEventListener("click", closeDrawer);
    $("btnWbConfirmPush").addEventListener("click", async () => {
      const sku = $("wbPushSkuSel").value;
      try {
        const res = await api("/api/admin/workbench/stock-push", { method: "POST", body: { ids, sku } });
        const skipTxt = res.skipped > 0 ? `，跳过重复 ${res.skipped} 个` : "";
        toast(`已铺货 ${res.pushed} 个到「${res.sku_title}」${skipTxt}`);
        closeDrawer();
        await Promise.all([loadWorkbench(), loadWarehouse()]);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  /* =========================================================================
     04 设置（咸鱼指引 + 交易铁律 + 密码 + 危险区）
     ========================================================================= */
  async function loadSettings() {
    const s = await api("/api/admin/settings");
    $("cfgShopName").value = s.xianyu_shop_name || "";
    $("cfgRuleBanner").value = s.xianyu_rule_banner || "";
    $("cfgShopTip").value = s.xianyu_shop_tip || "";
    $("cfgMsgNotFound").value = s.msg_not_found || "";
    $("cfgMsgNeedConfirm").value = s.msg_need_confirm || "";
    $("cfgMsgNeedReview").value = s.msg_need_review || "";

    $("pwForm").classList.toggle("is-hidden", Boolean(s.env_password));
    $("pwEnvNote").classList.toggle("is-hidden", !s.env_password);
  }

  $("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/settings", {
        method: "POST",
        body: {
          xianyu_shop_name: $("cfgShopName").value.trim(),
          xianyu_rule_banner: $("cfgRuleBanner").value.trim(),
          xianyu_shop_tip: $("cfgShopTip").value.trim(),
          msg_not_found: $("cfgMsgNotFound").value.trim(),
          msg_need_confirm: $("cfgMsgNeedConfirm").value.trim(),
          msg_need_review: $("cfgMsgNeedReview").value.trim(),
        },
      });
      toast("店铺设置已保存并立即生效");
      loadSettings();
    } catch (err) {
      toast(err.message, true);
    }
  });

  $("pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/auth/password", {
        method: "POST",
        body: { old_password: $("pwOld").value, new_password: $("pwNew").value },
      });
      $("pwOld").value = "";
      $("pwNew").value = "";
      toast("密码已更新");
    } catch (err) {
      toast(err.message, true);
    }
  });

  $("btnReset").addEventListener("click", async () => {
    const confirmStr = $("resetConfirm").value.trim();
    if (confirmStr.toUpperCase() !== "RESET") return toast("请先输入 RESET 确认", true);
    const ok = await confirmModal({
      eyebrow: "DANGER ZONE",
      title: "确认清空全部店铺数据？",
      desc: "将删除所有商品、库存、放行订单与成本记录（保留咸鱼指引配置与后台密码），不可恢复。",
      okText: "彻底清空",
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await api("/api/admin/reset", { method: "POST", body: { confirm: confirmStr } });
      $("resetConfirm").value = "";
      toast(res.note || "已清空");
    } catch (err) {
      toast(err.message, true);
    }
  });

  /* =========================================================================
     启动
     ========================================================================= */
  async function boot() {
    try {
      const st = await api("/api/admin/auth/status");
      if (st.authenticated) enterApp();
      else showGate(Boolean(st.needs_setup));
    } catch (err) {
      toast(err.message, true);
    }
  }

  boot();
})();
