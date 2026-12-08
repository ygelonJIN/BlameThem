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
    auto: { label: "扫码自动发货", cls: "auto" },
    locked: { label: "锁定中", cls: "locked" },
  };

  function getDispatchType(it) {
    if (it.dispatch_type) return it.dispatch_type;
    if (it.status === "sold") {
      const ono = String(it.order_no || "");
      if (ono.startsWith("MANUAL")) return "manual";
      return "auto";
    }
    return it.status || "available";
  }

  const ORD_STATUS_TEXT = {
    pending: "待支付",
    delivered: "已发货",
    expired: "已过期",
  };

  const COST_CAT_LABEL = {
    account: "账号",
    verify_key: "反重力",
    pro_key: "Pro",
    refund: "售后退款",
    service: "指导/服务",
    extra: "补差价",
    other: "其他",
  };

  const state = {
    tab: "overview",
    ovData: null,
    ovPeriod: "total",
    skus: [],
    xyOrders: [],
    xyManualPoolAvail: {},
    xyPendingManualCount: 0,
    xyStatusFilter: "",
    xySearch: "",
    activeStockSku: null,
    activeStockMode: "restock",
    stockPool: "auto",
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
    renderOverviewQrAlert(ov.qr);
    const ord = ov.orders || { total: 0, total_count: 0, total_qty: 0, pending_count: 0, viewed_count: 0, today: 0, today_count: 0, week: 0, week_count: 0 };
    updateWaitingBadge(ord.pending_count);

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
      total: ord.total + manual.total_est,
      total_count: ord.total_qty + manual.total_count,
      today: ord.today + manual.today_est,
      today_count: ord.today_count + manual.today_count,
      week: ord.week + manual.week_est,
      week_count: ord.week_count + manual.week_count,
    };
    const extraIn = ov.extra_income || { total: 0, total_count: 0, today: 0, today_count: 0, week: 0, week_count: 0 };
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
      if (v > 0) return "+¥" + v.toFixed(2);
      if (v < 0) return "-¥" + Math.abs(v).toFixed(2);
      return "¥0.00";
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

      const ordVal = p === "today" ? ord.today : p === "week" ? ord.week : ord.total;
      const manVal = p === "today" ? manual.today_est : p === "week" ? manual.week_est : manual.total_est;
      const extVal = p === "today" ? extraIn.today : p === "week" ? extraIn.week : extraIn.total;
      const splitParts = [`扫码 ${fmtMoney(ordVal)}`, `人工 ${fmtMoney(manVal)}`];
      if (extVal > 0) splitParts.push(`其他 ${fmtMoney(extVal)}`);

      $("ovStatusStrip").innerHTML = `
        <button type="button" class="ov-stat-card" id="ovGoWarehouse">
          <div>
            <div class="ov-stat-card__k">可售库存</div>
            <div class="ov-stat-card__v ov-stat-card__v--text">自助 ${ov.stock.available_auto ?? ov.stock.available} / 人工 ${ov.stock.available_manual ?? 0}</div>
          </div>
          <span class="ov-stat-card__go">去仓库 →</span>
        </button>
        <button type="button" class="ov-stat-card ${ord.pending_count > 0 ? "is-alert" : ""}" id="ovGoRelease">
          <div>
            <div class="ov-stat-card__k">待支付订单</div>
            <div class="ov-stat-card__v ${ord.pending_count > 0 ? "is-red" : ""}">${ord.pending_count} 单</div>
          </div>
          <span class="ov-stat-card__go">看订单 →</span>
        </button>
        <div class="ov-stat-card">
          <div>
            <div class="ov-stat-card__k">${prefix}收入构成</div>
            <div class="ov-stat-card__v ov-stat-card__v--text">${splitParts.join(" / ")}</div>
          </div>
        </div>
        ${
          !ov.pay_ready
            ? `
          <button type="button" class="ov-stat-card is-alert" id="ovGoPayCfg">
            <div>
              <div class="ov-stat-card__k">支付宝码支付</div>
              <div class="ov-stat-card__v is-red">未配置 PID/KEY</div>
            </div>
            <span class="ov-stat-card__go">去设置 →</span>
          </button>
        `
            : ""
        }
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
      $("ovGoPayCfg")?.addEventListener("click", () => switchTab("settings"));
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

    function openLedgerDrawer(editItem = null) {
      const isEdit = Boolean(editItem);
      let dir = editItem && editItem.direction === "in" ? "in" : "out";

      openDrawer(
        "",
        isEdit ? "编辑收支" : "记一笔",
        `
        <div class="field">
          <label>类型</label>
          <div class="ov-period-tabs ov-period-tabs--full" id="ledgerDirTabs" style="margin-bottom:0">
            <button type="button" class="ov-period-btn ${dir === "out" ? "is-active" : ""}" data-ledger-dir="out">支出</button>
            <button type="button" class="ov-period-btn ${dir === "in" ? "is-active" : ""}" data-ledger-dir="in">收入</button>
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="fLedgerAmount">金额（元）</label>
            <input id="fLedgerAmount" type="number" step="0.01" min="0.01" value="${isEdit ? esc(editItem.amount) : ""}" placeholder="例如 10" required>
          </div>
          <div class="field">
            <label for="fLedgerDate">日期</label>
            <input id="fLedgerDate" type="date" value="${esc(isEdit ? editItem.cost_date : todayDate)}" required>
          </div>
        </div>
        <div class="field">
          <label for="fLedgerNote">备注（选填）</label>
          <input id="fLedgerNote" type="text" value="${esc(isEdit ? editItem.note || "" : "")}" placeholder="选填，随便写一句">
        </div>
        <div class="toolbar" style="margin-top:16px">
          <button type="button" class="btn-solid" id="btnLedgerSave">${isEdit ? "保存修改" : "确认记账 →"}</button>
          <button type="button" class="btn-ghost" id="btnLedgerCancel">取消</button>
        </div>
        `
      );

      $("ledgerDirTabs")?.querySelectorAll("[data-ledger-dir]").forEach((b) => {
        b.addEventListener("click", () => {
          dir = b.dataset.ledgerDir === "in" ? "in" : "out";
          $("ledgerDirTabs").querySelectorAll("[data-ledger-dir]").forEach((x) => {
            x.classList.toggle("is-active", x.dataset.ledgerDir === dir);
          });
        });
      });

      $("btnLedgerCancel")?.addEventListener("click", closeDrawer);
      $("btnLedgerSave")?.addEventListener("click", async () => {
        const amt = parseFloat($("fLedgerAmount").value);
        const costDate = $("fLedgerDate").value;
        const note = $("fLedgerNote").value.trim();
        const cat = isEdit ? (editItem.category || "other") : "other";
        const qty = isEdit ? Math.max(1, parseInt(editItem.qty, 10) || 1) : 1;
        if (!(amt > 0)) return toast("请输入大于 0 的金额", true);
        try {
          if (isEdit) {
            await api(`/api/admin/costs/${editItem.id}`, {
              method: "PUT",
              body: { amount: amt, note, category: cat, direction: dir, qty, cost_date: costDate },
            });
            toast("收支记录已更新");
          } else {
            await api("/api/admin/costs", {
              method: "POST",
              body: { amount: amt, note, category: cat, direction: dir, qty, cost_date: costDate },
            });
            toast(`已记一笔${dir === "in" ? "收入 +" : "支出 -"}${fmtMoney(amt)}`);
          }
          closeDrawer();
          await loadOverview();
        } catch (err) {
          toast(err.message, true);
        }
      });
    }

    const costBlock = $("ovCostBlock");
    if (costBlock) {
      const byCat = (cost && cost.by_category) || {};
      const catSummary = ["account", "verify_key", "pro_key", "refund", "other"]
        .filter((k) => byCat[k] && byCat[k].total > 0)
        .map((k) => `${COST_CAT_LABEL[k]} ${fmtMoney(byCat[k].total)}`)
        .join(" / ");
      const extraInTxt = extraIn.total > 0 ? ` / 其他收入 +${fmtMoney(extraIn.total)}` : "";

      costBlock.innerHTML = `
        <div class="ov-manual-head">
          <div>
            <h3>收支流水</h3>
            <span class="mono-dim">支出累计 <strong>-${fmtMoney(cost.total)}</strong>${catSummary ? `（${catSummary}）` : ""}${extraInTxt}</span>
          </div>
          <button type="button" class="btn-solid btn-sm" id="btnOvAddLedger">+ 记一笔</button>
        </div>
        ${
          recentCosts.length
            ? `
          <div class="cost-row cost-row--struct cost-row--head">
            <div>日期</div>
            <div>分类与备注</div>
            <div>数量</div>
            <div>单价</div>
            <div>金额</div>
            <div style="text-align:right">操作</div>
          </div>
          ${recentCosts
            .map((c) => {
              const isIn = c.direction === "in";
              const qty = Math.max(1, parseInt(c.qty, 10) || 1);
              const catLabel = COST_CAT_LABEL[c.category] || (isIn ? "其他收入" : "其他");
              const unitTxt = qty > 1 ? `${fmtMoney(c.amount / qty)}/个` : "—";
              return `
            <div class="cost-row cost-row--struct" data-cost-row="${c.id}">
              <div class="num mono-dim cost-row__date">${esc(c.cost_date)}</div>
              <div class="cost-row__note">
                <span class="tag ${isIn ? "is-in-tag" : ""}">${esc(catLabel)}</span>
                <span>${esc(c.note || (isIn ? "其他收入" : "支出"))}</span>
              </div>
              <div class="num mono-dim">${qty > 1 ? `× ${qty}` : "—"}</div>
              <div class="num mono-dim cost-row__unit-cell">${unitTxt}</div>
              <div class="num cost-row__amt ${isIn ? "is-in" : "is-out"}">${isIn ? "+" : "-"}${fmtMoney(c.amount)}</div>
              <div class="cost-row__act">
                <button type="button" class="btn-ghost btn-sm" data-edit-cost="${c.id}">编辑</button>
                <button type="button" class="btn-danger btn-sm" data-del-cost="${c.id}">删除</button>
              </div>
            </div>
          `;
            })
            .join("")}
        `
            : '<div class="empty">暂无收支记录。买号/卡密可在工作台录入时顺手记，指导费/退款等零星账点右上角「+ 记一笔」。</div>'
        }
      `;

      $("btnOvAddLedger")?.addEventListener("click", () => openLedgerDrawer(null));

      costBlock.querySelectorAll("[data-edit-cost]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cid = parseInt(btn.dataset.editCost, 10);
          const item = recentCosts.find((x) => x.id === cid);
          if (item) openLedgerDrawer(item);
        });
      });

      costBlock.querySelectorAll("[data-del-cost]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cid = parseInt(btn.dataset.delCost, 10);
          const ok = await confirmModal({
            eyebrow: "DELETE RECORD",
            title: "删除这笔收支记录？",
            desc: "删除后将重新计算今日与累计净利润。",
            okText: "确认删除",
            danger: true,
          });
          if (!ok) return;
          try {
            await api(`/api/admin/costs/${cid}`, { method: "DELETE" });
            toast("已删除收支记录");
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
     02 订单（支付宝扫码自动发货 + 查单同步 + 人工补单 + 多图申诉举证套件）
     ========================================================================= */
  $("xyStatusFilter")?.addEventListener("change", () => {
    state.xyStatusFilter = $("xyStatusFilter").value;
    loadRelease();
  });
  if ($("xyStatusFilter")) enhanceSelect($("xyStatusFilter"), true);

  let xySearchTimer = null;
  $("xySearch")?.addEventListener("input", () => {
    clearTimeout(xySearchTimer);
    xySearchTimer = setTimeout(() => {
      state.xySearch = $("xySearch").value.trim();
      loadRelease();
    }, 220);
  });

  function parseUaLabel(ua) {
    const s = String(ua || "");
    if (!s) return "未知设备";
    const os = /iPhone|iPad|iOS/i.test(s)
      ? "iPhone / iOS"
      : /Android/i.test(s)
      ? "Android 手机"
      : /Mac OS X/i.test(s)
      ? "macOS 电脑"
      : /Windows/i.test(s)
      ? "Windows 电脑"
      : "其他设备";
    const br = /AlipayClient/i.test(s)
      ? "支付宝内置浏览器"
      : /MicroMessenger/i.test(s)
      ? "微信内置浏览器"
      : /Edg\//i.test(s)
      ? "Edge"
      : /Chrome\//i.test(s)
      ? "Chrome"
      : /Safari\//i.test(s)
      ? "Safari"
      : "浏览器";
    return `${os} · ${br}`;
  }

  function maskIpText(ip, doMask) {
    const s = String(ip || "").trim();
    if (!s) return "—";
    if (!doMask) return s;
    const parts = s.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
    return s.slice(0, 6) + "***";
  }

  function fmtFullTime(ts) {
    if (!ts) return "—";
    const d = new Date(Number(ts) * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function buildAlipaySpeech(d) {
    const agreedStr = fmtFullTime(d.agreed_at || d.created_at);
    const paidStr = fmtFullTime(d.paid_at || d.delivered_at);
    const delivStr = fmtFullTime(d.delivered_at || d.paid_at);
    const qty = Math.max(1, Number(d.qty || 1));
    const qtyText = qty > 1 ? `（共 ${qty} 件）` : "";
    const viewPart = d.first_view_at
      ? `系统日志记录买方同设备于 ${fmtFullTime(d.first_view_at)} 打开页面查看交付内容（累计查看 ${d.claim_count || 1} 次）`
      : "系统已完成唯一数字凭证发放，买方可凭订单号随时查看提取";
    const copyPart = d.first_copy_at
      ? `，并于 ${fmtFullTime(d.first_copy_at)} 点击「一键复制」完成提取（累计复制 ${d.copy_count || 1} 次）`
      : "";
    return `本交易为在线即时交付型数字服务${qtyText}（无实体快递物流）。买方于 ${agreedStr} 阅读并勾选同意《在线数字服务交付须知》（${d.agree_ver || "v2026.12"}）后发起付款；${paidStr} 支付宝实付 ¥${d.actual_money || Number(d.amount || 0).toFixed(2)} 到账，${delivStr} 系统自动完成数字凭证发放；${viewPart}${copyPart}。服务已按约完整交付，且数字凭证发出后不可逆回收，烦请核实交易记录。`;
  }

  let currentEvidenceData = null;
  let currentEvidenceView = "card1";

  function renderEvidenceSheets() {
    const d = currentEvidenceData;
    const stage = $("evStage");
    if (!d || !stage) return;
    const doMask = Boolean($("evMaskIp")?.checked);
    const cIp = maskIpText(d.client_ip, doMask);
    const vIp = maskIpText(d.view_ip || d.client_ip, doMask);
    const cpIp = maskIpText(d.copy_ip || d.view_ip || d.client_ip, doMask);
    const uaText = parseUaLabel(d.client_ua);
    const vUaText = parseUaLabel(d.view_ua || d.client_ua);

    const qty = Math.max(1, Number(d.qty || 1));
    const refNo = d.api_trade_no || d.epay_trade_no || "人工核对到账";
    const proofCode = (d.delivered_sha || "").slice(0, 16).toUpperCase() || "—";

    const card1 = `
      <section class="ev-sheet" data-ev-card="card1">
        <div class="ev-sheet__head">
          <div>
            <h3 class="ev-sheet__title">服务须知确认记录</h3>
            <div class="ev-sheet__sub">服务提供方：${esc(d.merchant_name)} ｜ 服务类目：${esc(d.merchant_category)}</div>
          </div>
          <span class="ev-sheet__badge">买前已勾选确认</span>
        </div>
        <div class="ev-agree-preview">
          <div class="ev-agree-preview__row">
            <span class="ev-agree-check">✓</span>
            <div>
              <strong>买方下单前已阅读并勾选同意《在线数字服务交付须知》（版本 ${esc(d.agree_ver || "v2026.12")}）</strong><br>
              ${esc(d.agree_text || "")}
            </div>
          </div>
        </div>
        <div class="ev-grid">
          <div class="ev-kv"><div class="ev-kv__k">订单编号</div><div class="ev-kv__v ev-kv__v--mono">${esc(d.order_no)}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">勾选确认时间</div><div class="ev-kv__v ev-kv__v--mono">${esc(fmtFullTime(d.agreed_at || d.created_at))}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">下单网络 IP</div><div class="ev-kv__v ev-kv__v--mono">${esc(cIp)}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">买方设备 / 浏览器</div><div class="ev-kv__v">${esc(uaText)}</div></div>
        </div>
        <div class="ev-foot">注：买方需先勾选上述服务须知方可提交订单，确认时间与终端信息由系统在下单时自动记录。</div>
      </section>
    `;

    const card2 = `
      <section class="ev-sheet" data-ev-card="card2">
        <div class="ev-sheet__head">
          <div>
            <h3 class="ev-sheet__title">订单交易明细单</h3>
            <div class="ev-sheet__sub">服务提供方：${esc(d.merchant_name)} ｜ 服务类目：${esc(d.merchant_category)}</div>
          </div>
          <span class="ev-sheet__badge">已收款 · 已交付</span>
        </div>
        <div class="ev-grid">
          <div class="ev-kv"><div class="ev-kv__k">服务项目名称</div><div class="ev-kv__v">${esc(d.pay_name)}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">购买数量</div><div class="ev-kv__v ev-kv__v--mono">${qty} 件</div></div>
          <div class="ev-kv"><div class="ev-kv__k">付款方式</div><div class="ev-kv__v">支付宝</div></div>
          <div class="ev-kv"><div class="ev-kv__k">订单编号</div><div class="ev-kv__v ev-kv__v--mono">${esc(d.order_no)}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">交易参考号</div><div class="ev-kv__v ev-kv__v--mono">${esc(refNo)}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">订单金额 / 实际到账</div><div class="ev-kv__v ev-kv__v--mono">¥${Number(d.amount || 0).toFixed(2)} / 实付 ¥${esc(d.actual_money || Number(d.amount || 0).toFixed(2))}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">订单创建时间</div><div class="ev-kv__v ev-kv__v--mono">${esc(fmtFullTime(d.created_at))}</div></div>
          <div class="ev-kv"><div class="ev-kv__k">收款确认时间</div><div class="ev-kv__v ev-kv__v--mono">${esc(fmtFullTime(d.paid_at || d.delivered_at))}</div></div>
        </div>
        <div class="ev-foot">注：本单据为系统订单交易明细记录，订单金额与收款时间可与支付宝账单明细相互核对。</div>
      </section>
    `;

    const card3 = `
      <section class="ev-sheet" data-ev-card="card3">
        <div class="ev-sheet__head">
          <div>
            <h3 class="ev-sheet__title">服务交付与使用记录</h3>
            <div class="ev-sheet__sub">订单编号：${esc(d.order_no)} ｜ 累计查看：${d.claim_count || 0} 次 ｜ 累计复制：${d.copy_count || 0} 次</div>
          </div>
          <span class="ev-sheet__badge">${d.copy_count > 0 ? "买方已复制提取" : d.claim_count > 0 ? "买方已查看" : "系统已自动交付"}</span>
        </div>
        <ul class="ev-timeline">
          <li>
            <div class="ev-tl__time">${esc(fmtFullTime(d.agreed_at || d.created_at))}</div>
            <div class="ev-tl__title">买方勾选同意服务须知并创建订单</div>
            <div class="ev-tl__desc">IP：${esc(cIp)} ｜ 设备：${esc(uaText)} ｜ 数量：${qty} 件</div>
          </li>
          <li>
            <div class="ev-tl__time">${esc(fmtFullTime(d.paid_at || d.delivered_at))}</div>
            <div class="ev-tl__title">系统确认收款到账</div>
            <div class="ev-tl__desc">实付金额：¥${esc(d.actual_money || Number(d.amount || 0).toFixed(2))} ｜ 交易参考号：${esc(refNo)}</div>
          </li>
          <li>
            <div class="ev-tl__time">${esc(fmtFullTime(d.delivered_at || d.paid_at))}</div>
            <div class="ev-tl__title">系统自动完成在线交付（即时数字服务，无实体物流）</div>
            <div class="ev-tl__desc">交付内容脱敏摘要：<code>${esc(d.delivered_mask || "***")}</code> ｜ 存证编号：<code>${esc(proofCode)}</code></div>
          </li>
          ${
            d.first_view_at
              ? `<li>
                  <div class="ev-tl__time">${esc(fmtFullTime(d.first_view_at))}</div>
                  <div class="ev-tl__title">买方打开交付页查看服务内容</div>
                  <div class="ev-tl__desc">查看 IP：${esc(vIp)} ｜ 设备：${esc(vUaText)} ｜ 累计查看 ${d.claim_count || 1} 次（最近一次：${esc(fmtFullTime(d.last_claim_at || d.first_view_at))}）</div>
                </li>`
              : ""
          }
          ${
            d.first_copy_at
              ? `<li>
                  <div class="ev-tl__time">${esc(fmtFullTime(d.first_copy_at))}</div>
                  <div class="ev-tl__title">买方主动点击「一键复制」提取内容</div>
                  <div class="ev-tl__desc">操作 IP：${esc(cpIp)} ｜ 累计点击复制 ${d.copy_count || 1} 次</div>
                </li>`
              : ""
          }
        </ul>
        <div class="ev-foot">隐私保护说明：为保障买方信息安全，交付内容在此仅展示脱敏摘要与存证编号；本服务属在线即时交付，发出后不可逆回收。</div>
      </section>
    `;

    if (currentEvidenceView === "card1") stage.innerHTML = card1;
    else if (currentEvidenceView === "card2") stage.innerHTML = card2;
    else if (currentEvidenceView === "card3") stage.innerHTML = card3;
    else stage.innerHTML = card1 + card2 + card3;
  }

  async function openEvidenceModal(orderNo) {
    try {
      const d = await api(`/api/admin/orders/${encodeURIComponent(orderNo)}/detail`);
      currentEvidenceData = d;
      currentEvidenceView = "card1";
      document.querySelectorAll("#evTabs .ev-tab").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.evView === "card1");
      });
      $("evidenceModal").classList.remove("is-hidden");
      renderEvidenceSheets();
    } catch (err) {
      toast(err.message, true);
    }
  }

  $("evTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".ev-tab");
    if (!btn) return;
    currentEvidenceView = btn.dataset.evView || "card1";
    document.querySelectorAll("#evTabs .ev-tab").forEach((b) => b.classList.toggle("is-active", b === btn));
    renderEvidenceSheets();
  });
  $("evMaskIp")?.addEventListener("change", renderEvidenceSheets);
  $("evCopySpeechBtn")?.addEventListener("click", () => {
    if (!currentEvidenceData) return;
    copyText(buildAlipaySpeech(currentEvidenceData));
    toast("已复制支付宝申诉文字说明，可直接粘贴到投诉申诉框");
  });
  $("evExportImgBtn")?.addEventListener("click", () => {
    exportEvidenceImages();
  });
  $("evPrintBtn")?.addEventListener("click", () => {
    exportEvidencePdf();
  });
  $("evExportPdfBtn")?.addEventListener("click", () => {
    exportEvidencePdf();
  });

  function wrapCanvasLines(ctx, text, maxW) {
    const raw = String(text || "");
    const out = [];
    for (const para of raw.split(/\r?\n/)) {
      if (!para) {
        out.push("");
        continue;
      }
      let line = "";
      for (const ch of para) {
        const test = line + ch;
        if (line && ctx.measureText(test).width > maxW) {
          out.push(line);
          line = ch;
        } else {
          line = test;
        }
      }
      if (line) out.push(line);
    }
    return out.length ? out : [""];
  }

  function dataUrlToBytes(dataUrl) {
    const b64 = dataUrl.split(",")[1] || "";
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function buildMultiPagePdf(jpegPages) {
    const enc = new TextEncoder();
    const parts = [];
    let offset = 0;
    const offsets = [0];

    const pushBytes = (u8) => {
      parts.push(u8);
      offset += u8.length;
    };
    const pushStr = (s) => pushBytes(enc.encode(s));

    pushStr("%PDF-1.4\n");
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const pageObjNums = [];
    const totalObjs = 2 + jpegPages.length * 3;
    for (let i = 0; i < jpegPages.length; i++) {
      pageObjNums.push(3 + i * 3 + 2);
    }

    // 1: Catalog
    offsets.push(offset);
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // 2: Pages
    offsets.push(offset);
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${jpegPages.length} >>\nendobj\n`);

    const W_PT = 595.28;
    const H_PT = 841.89;

    jpegPages.forEach((pg, idx) => {
      const imgObj = 3 + idx * 3;
      const cntObj = imgObj + 1;
      const pageObj = imgObj + 2;

      // Image XObject
      offsets.push(offset);
      pushStr(
        `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`
      );
      pushBytes(pg.bytes);
      pushStr("\nendstream\nendobj\n");

      // Content stream
      const streamStr = `q ${W_PT.toFixed(2)} 0 0 ${H_PT.toFixed(2)} 0 0 cm /Im0 Do Q\n`;
      const streamBytes = enc.encode(streamStr);
      offsets.push(offset);
      pushStr(`${cntObj} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      pushStr("endstream\nendobj\n");

      // Page object
      offsets.push(offset);
      pushStr(
        `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W_PT.toFixed(2)} ${H_PT.toFixed(2)}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${cntObj} 0 R >>\nendobj\n`
      );
    });

    const xrefOffset = offset;
    pushStr(`xref\n0 ${totalObjs + 1}\n`);
    pushStr("0000000000 65535 f \n");
    for (let i = 1; i <= totalObjs; i++) {
      pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
    }
    pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const merged = new Uint8Array(offset);
    let pos = 0;
    for (const chunk of parts) {
      merged.set(chunk, pos);
      pos += chunk.length;
    }
    return merged;
  }

  function renderEvidenceCanvasPage(drawFn) {
    const W = 1240;
    const H = 1754;
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    // 外框
    ctx.strokeStyle = "#18181b";
    ctx.lineWidth = 2;
    ctx.strokeRect(64, 64, W - 128, H - 128);

    const FONT_SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

    const helpers = {
      W,
      H,
      padX: 112,
      contentW: W - 224,
      FONT_SANS,
      FONT_MONO,
      drawHeader(title, sub, badge) {
        ctx.fillStyle = "#111111";
        ctx.font = `700 34px ${FONT_SANS}`;
        ctx.fillText(title, 112, 146);

        ctx.fillStyle = "#52525b";
        ctx.font = `400 20px ${FONT_SANS}`;
        ctx.fillText(sub, 112, 186);

        if (badge) {
          ctx.font = `600 20px ${FONT_SANS}`;
          const bw = ctx.measureText(badge).width + 36;
          const bx = W - 112 - bw;
          ctx.fillStyle = "#111111";
          ctx.fillRect(bx, 112, bw, 42);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(badge, bx + 18, 140);
        }

        ctx.strokeStyle = "#d4d4d8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(112, 214);
        ctx.lineTo(W - 112, 214);
        ctx.stroke();
        return 248;
      },
      drawKvGrid(startY, pairs) {
        const colGap = 24;
        const colW = (W - 224 - colGap) / 2;
        let y = startY;
        for (let i = 0; i < pairs.length; i += 2) {
          const rowItems = [pairs[i], pairs[i + 1]].filter(Boolean);
          const heights = rowItems.map((it) => {
            ctx.font = `${it.mono ? "500 21px " + FONT_MONO : "600 22px " + FONT_SANS}`;
            const lines = wrapCanvasLines(ctx, it.v || "—", colW - 36);
            return 56 + lines.length * 32 + 16;
          });
          const rowH = Math.max(...heights, 108);
          rowItems.forEach((it, idx) => {
            const x = 112 + idx * (colW + colGap);
            ctx.fillStyle = "#fafafa";
            ctx.fillRect(x, y, colW, rowH);
            ctx.strokeStyle = "#e4e4e7";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x, y, colW, rowH);

            ctx.fillStyle = "#71717a";
            ctx.font = `500 18px ${FONT_SANS}`;
            ctx.fillText(it.k, x + 18, y + 34);

            ctx.fillStyle = "#111111";
            ctx.font = `${it.mono ? "500 21px " + FONT_MONO : "600 22px " + FONT_SANS}`;
            const lines = wrapCanvasLines(ctx, it.v || "—", colW - 36);
            lines.forEach((ln, li) => {
              ctx.fillText(ln, x + 18, y + 70 + li * 32);
            });
          });
          y += rowH + 18;
        }
        return y;
      },
      drawFooter(text, pageNum) {
        ctx.strokeStyle = "#e4e4e7";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(112, H - 178);
        ctx.lineTo(W - 112, H - 178);
        ctx.stroke();

        ctx.fillStyle = "#52525b";
        ctx.font = `400 19px ${FONT_SANS}`;
        const lines = wrapCanvasLines(ctx, text, W - 224);
        lines.forEach((ln, idx) => {
          ctx.fillText(ln, 112, H - 144 + idx * 28);
        });

        ctx.fillStyle = "#a1a1aa";
        ctx.font = `500 17px ${FONT_MONO}`;
        const pTxt = `PAGE ${pageNum} / 3`;
        const pw = ctx.measureText(pTxt).width;
        ctx.fillText(pTxt, W - 112 - pw, H - 86);
      },
    };

    drawFn(ctx, helpers);
    const bytes = dataUrlToBytes(cv.toDataURL("image/jpeg", 0.92));
    return { canvas: cv, width: W, height: H, bytes };
  }

  function buildEvidenceCanvases(d) {
    const doMask = Boolean($("evMaskIp")?.checked);
    const cIp = maskIpText(d.client_ip, doMask);
    const vIp = maskIpText(d.view_ip || d.client_ip, doMask);
    const cpIp = maskIpText(d.copy_ip || d.view_ip || d.client_ip, doMask);
    const uaText = parseUaLabel(d.client_ua);
    const vUaText = parseUaLabel(d.view_ua || d.client_ua);
    const paidMoney = d.actual_money || Number(d.amount || 0).toFixed(2);

    const page1 = renderEvidenceCanvasPage((ctx, h) => {
      let y = h.drawHeader(
        "服务须知确认记录",
        `服务提供方：${d.merchant_name || "—"} ｜ 服务类目：${d.merchant_category || "—"}`,
        "买前已勾选确认"
      );

      // 协议勾选预览框
      ctx.font = `400 22px ${h.FONT_SANS}`;
      const agreeLines = wrapCanvasLines(ctx, d.agree_text || "", h.contentW - 96);
      const boxH = 82 + agreeLines.length * 34 + 24;
      ctx.fillStyle = "#f4f4f5";
      ctx.fillRect(h.padX, y, h.contentW, boxH);
      ctx.strokeStyle = "#18181b";
      ctx.lineWidth = 2;
      ctx.strokeRect(h.padX, y, h.contentW, boxH);

      ctx.fillStyle = "#111111";
      ctx.fillRect(h.padX + 24, y + 26, 30, 30);
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 22px ${h.FONT_SANS}`;
      ctx.fillText("✓", h.padX + 31, y + 49);

      ctx.fillStyle = "#111111";
      ctx.font = `700 23px ${h.FONT_SANS}`;
      ctx.fillText(`买方下单前已阅读并勾选同意《在线数字服务交付须知》（版本 ${d.agree_ver || "v2026.12"}）`, h.padX + 70, y + 49);

      ctx.fillStyle = "#27272a";
      ctx.font = `400 22px ${h.FONT_SANS}`;
      agreeLines.forEach((ln, idx) => {
        ctx.fillText(ln, h.padX + 70, y + 92 + idx * 34);
      });

      y += boxH + 34;

      h.drawKvGrid(y, [
        { k: "订单编号", v: d.order_no, mono: true },
        { k: "勾选确认时间", v: fmtFullTime(d.agreed_at || d.created_at), mono: true },
        { k: "下单网络 IP", v: cIp, mono: true },
        { k: "买方设备 / 浏览器", v: uaText },
      ]);

      h.drawFooter(
        "注：买方需先勾选上述服务须知方可提交订单，确认时间与终端信息由系统在下单时自动记录。",
        1
      );
    });

    const qty = Math.max(1, Number(d.qty || 1));
    const refNo = d.api_trade_no || d.epay_trade_no || "人工核对到账";
    const proofCode = (d.delivered_sha || "").slice(0, 16).toUpperCase() || "—";

    const page2 = renderEvidenceCanvasPage((ctx, h) => {
      const y = h.drawHeader(
        "订单交易明细单",
        `服务提供方：${d.merchant_name || "—"} ｜ 服务类目：${d.merchant_category || "—"}`,
        "已收款 · 已交付"
      );

      const kv = [
        { k: "服务项目名称", v: d.pay_name },
        { k: "购买数量", v: `${qty} 件`, mono: true },
        { k: "付款方式", v: "支付宝" },
        { k: "订单编号", v: d.order_no, mono: true },
        { k: "交易参考号", v: refNo, mono: true },
        { k: "订单金额 / 实际到账", v: `¥${Number(d.amount || 0).toFixed(2)} / 实付 ¥${paidMoney}`, mono: true },
        { k: "订单创建时间", v: fmtFullTime(d.created_at), mono: true },
        { k: "收款确认时间", v: fmtFullTime(d.paid_at || d.delivered_at), mono: true },
      ];

      h.drawKvGrid(y, kv);

      h.drawFooter(
        "注：本单据为系统订单交易明细记录，订单金额与收款时间可与支付宝账单明细相互核对。",
        2
      );
    });

    const page3 = renderEvidenceCanvasPage((ctx, h) => {
      let y = h.drawHeader(
        "服务交付与使用记录",
        `订单编号：${d.order_no} ｜ 累计查看：${d.claim_count || 0} 次 ｜ 累计复制：${d.copy_count || 0} 次`,
        d.copy_count > 0 ? "买方已复制提取" : d.claim_count > 0 ? "买方已查看" : "系统已自动交付"
      );

      const events = [
        {
          time: fmtFullTime(d.agreed_at || d.created_at),
          title: "买方勾选同意服务须知并创建订单",
          desc: `IP：${cIp} ｜ 设备：${uaText} ｜ 数量：${qty} 件`,
        },
        {
          time: fmtFullTime(d.paid_at || d.delivered_at),
          title: "系统确认收款到账",
          desc: `实付金额：¥${paidMoney} ｜ 交易参考号：${refNo}`,
        },
        {
          time: fmtFullTime(d.delivered_at || d.paid_at),
          title: "系统自动完成在线交付（即时数字服务，无实体物流）",
          desc: `交付内容脱敏摘要：${d.delivered_mask || "***"} ｜ 存证编号：${proofCode}`,
        },
      ];
      if (d.first_view_at) {
        events.push({
          time: fmtFullTime(d.first_view_at),
          title: "买方打开交付页查看服务内容",
          desc: `查看 IP：${vIp} ｜ 设备：${vUaText} ｜ 累计查看 ${d.claim_count || 1} 次（最近一次：${fmtFullTime(d.last_claim_at || d.first_view_at)}）`,
        });
      }
      if (d.first_copy_at) {
        events.push({
          time: fmtFullTime(d.first_copy_at),
          title: "买方主动点击「一键复制」提取内容",
          desc: `操作 IP：${cpIp} ｜ 累计点击复制 ${d.copy_count || 1} 次`,
        });
      }

      const lineX = h.padX + 18;
      const textX = h.padX + 54;
      const textW = h.contentW - 60;

      events.forEach((ev, idx) => {
        ctx.font = `400 20px ${h.FONT_SANS}`;
        const descLines = wrapCanvasLines(ctx, ev.desc, textW);
        const blockH = 74 + descLines.length * 30 + 28;

        if (idx < events.length - 1) {
          ctx.strokeStyle = "#d4d4d8";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(lineX, y + 14);
          ctx.lineTo(lineX, y + blockH + 14);
          ctx.stroke();
        }

        ctx.fillStyle = "#111111";
        ctx.beginPath();
        ctx.arc(lineX, y + 14, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#52525b";
        ctx.font = `600 19px ${h.FONT_MONO}`;
        ctx.fillText(ev.time, textX, y + 20);

        ctx.fillStyle = "#111111";
        ctx.font = `700 23px ${h.FONT_SANS}`;
        ctx.fillText(ev.title, textX, y + 54);

        ctx.fillStyle = "#3f3f46";
        ctx.font = `400 20px ${h.FONT_SANS}`;
        descLines.forEach((ln, li) => {
          ctx.fillText(ln, textX, y + 88 + li * 30);
        });

        y += blockH;
      });

      h.drawFooter(
        "隐私保护说明：为保障买方信息安全，交付内容在此仅展示脱敏摘要与存证编号；本服务属在线即时交付，发出后不可逆回收。",
        3
      );
    });

    return [page1, page2, page3];
  }

  function triggerDataUrlDownload(dataUrl, filename) {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function exportEvidencePdf() {
    const d = currentEvidenceData;
    if (!d) return;
    const pages = buildEvidenceCanvases(d);
    const pdfBytes = buildMultiPagePdf(pages);
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `申诉举证-${d.order_no || "order"}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast(`已导出 3 页 PDF：申诉举证-${d.order_no || "order"}.pdf`);
  }

  function exportEvidenceImages() {
    const d = currentEvidenceData;
    if (!d) return;
    const ono = d.order_no || "order";
    const pages = buildEvidenceCanvases(d);

    // 拼合第 4 张：全部 3 页纵向合集长图
    const combined = document.createElement("canvas");
    combined.width = pages[0].width;
    combined.height = pages.reduce((acc, p) => acc + p.height, 0);
    const cctx = combined.getContext("2d");
    cctx.fillStyle = "#ffffff";
    cctx.fillRect(0, 0, combined.width, combined.height);
    let cy = 0;
    for (const p of pages) {
      cctx.drawImage(p.canvas, 0, cy);
      cy += p.height;
    }

    const jobs = [
      { url: pages[0].canvas.toDataURL("image/png"), name: `申诉举证-${ono}-1-买前同意.png` },
      { url: pages[1].canvas.toDataURL("image/png"), name: `申诉举证-${ono}-2-订单核对.png` },
      { url: pages[2].canvas.toDataURL("image/png"), name: `申诉举证-${ono}-3-交付时间轴.png` },
      { url: combined.toDataURL("image/png"), name: `申诉举证-${ono}-4-全部合集.png` },
    ];

    jobs.forEach((job, idx) => {
      setTimeout(() => triggerDataUrlDownload(job.url, job.name), idx * 220);
    });
    toast(`正在导出 4 张申诉举证图片（订单 ${ono}）`);
  }
  $("evCloseBtn")?.addEventListener("click", () => $("evidenceModal").classList.add("is-hidden"));

  async function loadRelease() {
    const qs = new URLSearchParams({ limit: "200" });
    if (state.xyStatusFilter) qs.set("status", state.xyStatusFilter);
    if (state.xySearch) qs.set("q_str", state.xySearch);
    const ordData = await api("/api/admin/orders?" + qs.toString());
    state.xyOrders = ordData.items || [];
    state.xyManualPoolAvail = ordData.manual_pool_avail || {};
    state.xyPendingManualCount = Number(ordData.pending_manual_orders_count || 0);

    const btnBatchMp = $("btnBatchManualPool");
    if (btnBatchMp) {
      if (state.xyPendingManualCount > 0) {
        const totalManualAvail = Object.values(state.xyManualPoolAvail).reduce((a, b) => a + Number(b || 0), 0);
        btnBatchMp.textContent = `一键从人工仓发待发单 (${state.xyPendingManualCount} 单 · 仓余 ${totalManualAvail})`;
        btnBatchMp.classList.remove("is-hidden");
      } else {
        btnBatchMp.classList.add("is-hidden");
      }
    }

    if (!state.xyStatusFilter && !state.xySearch) {
      updateWaitingBadge(state.xyOrders.filter((o) => o.status === "pending").length);
    }

    const el = $("xyOrderList");
    if (!state.xyOrders.length) {
      el.innerHTML = '<div class="empty">暂无支付宝扫码订单。买家在前台扫码下单后会自动出现在这里。</div>';
      return;
    }

    el.innerHTML = `
      <div class="xy-row xy-row--head">
        <div>本站订单号 / 下单时间</div>
        <div>商品</div>
        <div>实付金额</div>
        <div>状态</div>
        <div>平台流水号 / IP</div>
        <div style="text-align:right">操作</div>
      </div>
      ${state.xyOrders
        .map(
          (o) => `
        <div class="xy-row${o.status === "delivered" ? "" : " is-unpaid"}">
          <div class="xy-row__main">
            <div class="num xy-row__no">${esc(o.order_no)}</div>
            <div class="mono-dim xy-row__time">${fmtTime(o.created_at)}</div>
          </div>
          <div class="xy-row__sku">${esc(o.sku_title)}${(o.qty || 1) > 1 ? ` <span class="mono-dim">× ${o.qty}</span>` : ""}</div>
          <div class="num xy-row__amount">¥${esc(o.actual_money || Number(o.amount || 0).toFixed(2))}</div>
          <div class="xy-row__status">
            <div class="xy-row__status-line">
              <span class="tag ${esc(
                o.status === "delivered"
                  ? o.delivery_mode === "manual" && !(o.delivered_items_count > 0) && !o.manual_done_at
                    ? "released"
                    : "claimed"
                  : o.status === "pending"
                    ? "released"
                    : "need_confirm"
              )}">${esc(
                o.status === "delivered" && o.delivery_mode === "manual"
                  ? o.delivered_items_count > 0
                    ? "人工已回填"
                    : o.manual_done_at
                      ? "人工已完成"
                      : "人工待回填"
                  : ORD_STATUS_TEXT[o.status] || o.status
              )}</span>
              ${o.status !== "delivered" ? `<button type="button" class="btn-ghost xy-row__fulfill" data-ord-fulfill="${esc(o.order_no)}">补单</button>` : ""}
            </div>
            ${o.status === "delivered" ? `<div class="mono-dim xy-row__trace">查 ${o.claim_count || 0} 次 · 复 ${o.copy_count || 0} 次</div>` : ""}
          </div>
          <div class="mono-dim xy-row__meta">
            <div class="xy-row__trade">${esc(o.epay_trade_no || "—")}</div>
            ${o.client_ip ? `<div class="xy-row__ip">${esc(o.client_ip)}</div>` : ""}
          </div>
          <div class="xy-row__act">
            ${
              o.status === "delivered"
                ? `
                  <button type="button" class="btn-solid btn-sm" data-ord-detail="${esc(o.order_no)}">${o.delivery_mode === "manual" && !(o.delivered_items_count > 0) && !o.manual_done_at ? "人工发货" : o.delivery_mode === "manual" && !(o.delivered_items_count > 0) ? "查看订单" : "查看账号"}</button>
                  <button type="button" class="btn-ghost btn-sm" data-ord-evidence="${esc(o.order_no)}">申诉</button>
                `
                : ""
            }
          </div>
        </div>
      `
        )
        .join("")}
    `;

    el.querySelectorAll("[data-ord-evidence]").forEach((btn) => {
      btn.addEventListener("click", () => openEvidenceModal(btn.dataset.ordEvidence));
    });
    el.querySelectorAll("[data-ord-detail]").forEach((btn) => {
      btn.addEventListener("click", () => openOrderDetailDrawer(btn.dataset.ordDetail));
    });
    el.querySelectorAll("[data-ord-sync]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ono = btn.dataset.ordSync;
        try {
          const res = await api(`/api/admin/orders/${encodeURIComponent(ono)}/sync`, { method: "POST" });
          toast(res.message || "查单完成", !res.synced);
          await loadRelease();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    el.querySelectorAll("[data-ord-fulfill]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ono = btn.dataset.ordFulfill;
        const ordObj = state.xyOrders.find((x) => x.order_no === ono);
        const qty = Math.max(1, Number(ordObj?.qty || 1));
        const ok = await confirmModal({
          title: `确认人工补单 ${ono}？`,
          desc: `请先在支付宝小号账单核对已实际收到该笔款项。确认后将立即扣减 ${qty} 条库存并标记为已发货。`,
          okText: "确认收款并补发",
          danger: false,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/orders/${encodeURIComponent(ono)}/fulfill`, {
            method: "POST",
            body: { note: "店主核对支付宝到账后人工补单" },
          });
          toast(`订单 ${ono} 已补单发货`);
          await loadRelease();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  async function openOrderDetailDrawer(orderNo) {
    try {
      const d = await api(`/api/admin/orders/${encodeURIComponent(orderNo)}/detail`);
      const ordMeta = state.xyOrders.find((x) => x.order_no === d.order_no) || {};
      const isManual = (d.delivery_mode || ordMeta.delivery_mode || "") === "manual" || /人工包登/.test(d.sku_title || "");
      const hasBoundItems = (d.items || []).length > 0;
      const isManualDone = Boolean(d.manual_done_at);
      const manualPoolAvail = Number(d.manual_pool_avail ?? state.xyManualPoolAvail[d.sku] ?? 0);
      const canPoolDispatch = isManual && d.status === "delivered" && !hasBoundItems && !isManualDone;
      const combined = (d.items || []).map((x) => x.payload).join("\n");
      openDrawer(
        d.order_no,
        `${d.sku_title} × ${d.qty}`,
        `
        <div class="mono-dim" style="margin-bottom:16px;line-height:1.75">
          下单时间：${fmtTime(d.created_at)}（IP: ${esc(d.client_ip || "—")}）<br>
          到账时间：${fmtTime(d.paid_at)} · 实付 <strong>¥${esc(d.actual_money || Number(d.amount || 0).toFixed(2))}</strong><br>
          平台流水号：${esc(d.epay_trade_no || "—")}<br>
          提货留痕：查看 <strong>${d.claim_count || 0}</strong> 次（首次 ${fmtTime(d.first_view_at)}）· 复制 <strong>${d.copy_count || 0}</strong> 次（首次 ${fmtTime(d.first_copy_at)}）<br>
          ${isManualDone && !hasBoundItems ? `交付状态：已于 <strong>${fmtTime(d.manual_done_at)}</strong> 标为人工已完成（无需填内容）<br>` : ""}
          ${d.note ? `备注：${esc(d.note)}` : ""}
        </div>
        ${
          canPoolDispatch
            ? `
            <div class="manual-pool-box">
              <div class="manual-pool-box__info">
                <div><strong>从人工仓库直接发货</strong></div>
                <div class="manual-pool-box__sub">当前商品人工仓余量：<strong>${manualPoolAvail}</strong> 条（本单需 ${d.qty || 1} 条 · 不重复记账）</div>
              </div>
              <button type="button" class="btn-solid btn-sm" id="btnOrderManualPoolDispatch" ${manualPoolAvail < (d.qty || 1) ? "disabled" : ""}>
                ${manualPoolAvail < (d.qty || 1) ? "人工仓余量不足" : `从人工仓发 ${d.qty || 1} 条 →`}
              </button>
            </div>
            `
            : ""
        }
        ${
          isManual
            ? `
            <div class="field">
              <label>手动粘贴账号回填（每行 1 条，当前已绑 ${(d.items || []).length} 条）</label>
              <textarea id="xyDetailPayload" rows="6" spellcheck="false" placeholder="粘贴现做好的完整账号凭据（每行一条），保存后自动加密绑定该订单；补价专拍或已在抖音发完的批量单可直接点下方「标为已交付（无需填内容）」">${esc(combined)}</textarea>
            </div>
            <div class="toolbar" style="margin-bottom:14px">
              <button type="button" class="btn-solid" id="btnSaveXyBackfill">保存回填账号</button>
              ${
                !hasBoundItems && d.status === "delivered"
                  ? isManualDone
                    ? `<button type="button" class="btn-ghost" id="btnUndoManualDone">撤销已完成标记</button>`
                    : `<button type="button" class="btn-ghost" id="btnMarkManualDone">直接标为已交付（无需填内容）</button>`
                  : ""
              }
              <button type="button" class="btn-ghost" id="btnCopyXyPayload">复制全部原文</button>
              <button type="button" class="btn-ghost" id="btnCopyXyNo">复制订单号</button>
            </div>
            <div class="toolbar">
              <button type="button" class="btn-ghost" id="btnOpenEvFromDrawer">打开申诉举证套件</button>
            </div>
            `
            : `
            <div class="field">
              <label>已绑定的账号原文（共 ${(d.items || []).length} 条）</label>
              <textarea id="xyDetailPayload" rows="9" readonly spellcheck="false">${esc(combined)}</textarea>
            </div>
            <div class="toolbar">
              <button type="button" class="btn-solid" id="btnOpenEvFromDrawer">打开申诉举证套件</button>
              <button type="button" class="btn-ghost" id="btnCopyXyPayload">复制全部原文</button>
              <button type="button" class="btn-ghost" id="btnCopyXyNo">复制订单号</button>
            </div>
            `
        }
        `
      );
      $("btnOpenEvFromDrawer").addEventListener("click", () => {
        closeDrawer();
        openEvidenceModal(d.order_no);
      });
      $("btnCopyXyPayload").addEventListener("click", () => copyText(($("xyDetailPayload")?.value || combined).trim()));
      $("btnCopyXyNo").addEventListener("click", () => copyText(d.order_no));
      $("btnOrderManualPoolDispatch")?.addEventListener("click", async () => {
        try {
          const res = await api(`/api/admin/orders/${encodeURIComponent(d.order_no)}/fulfill-from-manual-pool`, {
            method: "POST",
          });
          toast(`已从人工仓库发出 ${res.dispatched} 条账号，买家可凭订单号提货`);
          await Promise.all([loadRelease(), loadWarehouse()]);
          await openOrderDetailDrawer(d.order_no);
        } catch (err) {
          toast(err.message, true);
        }
      });
      $("btnMarkManualDone")?.addEventListener("click", async () => {
        try {
          await api(`/api/admin/orders/${encodeURIComponent(d.order_no)}/manual-done`, {
            method: "POST",
            body: { done: true },
          });
          toast("已标为人工已交付（无需填内容）");
          await loadRelease();
          await openOrderDetailDrawer(d.order_no);
        } catch (err) {
          toast(err.message, true);
        }
      });
      $("btnUndoManualDone")?.addEventListener("click", async () => {
        try {
          await api(`/api/admin/orders/${encodeURIComponent(d.order_no)}/manual-done`, {
            method: "POST",
            body: { done: false },
          });
          toast("已恢复为人工待回填状态");
          await loadRelease();
          await openOrderDetailDrawer(d.order_no);
        } catch (err) {
          toast(err.message, true);
        }
      });
      $("btnSaveXyBackfill")?.addEventListener("click", async () => {
        const rawText = ($("xyDetailPayload")?.value || "").trim();
        const items = rawText ? rawText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
        if (!items.length) {
          toast("请粘贴要回填的账号凭据", true);
          return;
        }
        try {
          const res = await api(`/api/admin/orders/${encodeURIComponent(d.order_no)}/backfill`, {
            method: "POST",
            body: { items },
          });
          toast(res.saved_items ? `已回填 ${res.saved_items} 条账号` : "已保存");
          await loadRelease();
          await openOrderDetailDrawer(d.order_no);
        } catch (err) {
          toast(err.message, true);
        }
      });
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
        <div>库存</div>
        <div>已售</div>
        <div>状态</div>
        <div style="text-align:right">操作</div>
      </div>
      ${state.skus
        .map((s) => {
          const autoCnt = Number(s.available_auto ?? s.available ?? 0);
          const manualCnt = Number(s.available_manual ?? 0);
          const soldCnt = Number(s.sold || 0);
          const manualOn = s.manual_enabled !== false;
          const surcharge = Math.max(0, Number(s.manual_surcharge ?? 20));
          const modeHint = manualOn ? (surcharge > 0 ? `人工 +¥${surcharge}` : "人工不加价") : "仅自助秒发";
          return `
        <div class="sku-row" draggable="true" data-sku-row="${esc(s.id)}">
          <div class="sku-sort">
            <span class="drag-handle" title="拖拽调整顺序">⋮⋮</span>
          </div>
          <div class="sku-info">
            <div class="sku-info__title">${esc(s.title)}</div>
            <div class="sku-info__meta">${s.subtitle ? `${esc(s.subtitle)} · ` : ""}${esc(modeHint)}</div>
          </div>
          <div class="sku-price">${renderAdminSkuPrice(s)}</div>
          <div class="sku-stock">
            <div class="sku-stock__pools">
              <span class="sku-pool-chip${autoCnt > 0 ? " is-has" : ""}">自助 <strong>${autoCnt}</strong></span>
              <span class="sku-pool-chip${manualCnt > 0 ? " is-has" : ""}">人工 <strong>${manualCnt}</strong></span>
            </div>
            ${s.restock_count > 0 ? `<span class="restock-pill">催补货 ${s.restock_count}</span>` : ""}
          </div>
          <div class="sku-sold">
            <span class="sku-sold__lbl">已售</span>
            <strong>${soldCnt}</strong>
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
      `;
        })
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
          <textarea id="fSkuDetail" rows="4" placeholder="例如 发货格式：账号----密码----辅邮&#10;支付宝扫码付款后自动秒发">${esc(sku ? sku.detail || "" : "")}</textarea>
        </div>
        <div class="field">
          <label for="fSkuNotice">注意事项（详情弹窗警示框，选填）</label>
          <textarea id="fSkuNotice" rows="3" placeholder="例如 建议使用对应地区干净节点登录，登录后请尽快自行接管">${esc(sku ? sku.notice || "" : "")}</textarea>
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
        <div class="field" style="margin-top:14px">
          <label class="ui-check">
            <input type="checkbox" id="fSkuManual" ${!sku || sku.manual_enabled !== false ? "checked" : ""}>
            <span>开放「人工包登」选项（关闭后前台仅支持自助秒发）</span>
          </label>
        </div>
        <div class="field" id="fSkuManualSurchargeWrap">
          <label for="fSkuManualSurcharge">人工包登加价（元，默认 20，填 0 表示不加价）</label>
          <input id="fSkuManualSurcharge" type="number" step="0.01" min="0" value="${sku && sku.manual_surcharge != null ? sku.manual_surcharge : 20}" placeholder="20">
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

    function syncManualSurchargeState() {
      const manualOn = $("fSkuManual").checked;
      const surInput = $("fSkuManualSurcharge");
      const surWrap = $("fSkuManualSurchargeWrap");
      if (surInput) surInput.disabled = !manualOn;
      if (surWrap) surWrap.style.opacity = manualOn ? "1" : "0.45";
    }
    $("fSkuManual").addEventListener("change", syncManualSurchargeState);
    syncManualSurchargeState();
    });
    syncPromoSummary();

    function syncManualSurchargeState() {
      const manualOn = $("fSkuManual").checked;
      const surInput = $("fSkuManualSurcharge");
      const surWrap = $("fSkuManualSurchargeWrap");
      if (surInput) surInput.disabled = !manualOn;
      if (surWrap) surWrap.style.opacity = manualOn ? "1" : "0.45";
    }
    $("fSkuManual").addEventListener("change", syncManualSurchargeState);
    syncManualSurchargeState();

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

    function syncManualSurchargeState() {
      const manualOn = $("fSkuManual").checked;
      const surInput = $("fSkuManualSurcharge");
      const surWrap = $("fSkuManualSurchargeWrap");
      if (surInput) surInput.disabled = !manualOn;
      if (surWrap) surWrap.style.opacity = manualOn ? "1" : "0.45";
    }
    $("fSkuManual").addEventListener("change", syncManualSurchargeState);
    syncManualSurchargeState();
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
        const manualEnabled = $("fSkuManual").checked;
        const rawSurcharge = $("fSkuManualSurcharge").value.trim();
        const manualSurcharge = rawSurcharge === "" ? 0 : parseFloat(rawSurcharge);
        if (!Number.isFinite(manualSurcharge) || manualSurcharge < 0) {
          toast("人工加价不能为负数", true);
          return;
        }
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
            manual_enabled: manualEnabled ? 1 : 0,
            manual_surcharge: manualSurcharge,
            badge: "",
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
  $("btnBatchManualPool")?.addEventListener("click", async () => {
    const ok = await confirmModal({
      eyebrow: "BATCH MANUAL POOL",
      title: `一键从人工仓库发待发人工单？`,
      desc: `将按付款时间先后，把人工仓库里的可用账号一对一绑定给所有「人工待回填」订单；余量不足的订单会自动跳过，不会重复记账。`,
      okText: "确认一键发货",
      danger: false,
    });
    if (!ok) return;
    try {
      const res = await api("/api/admin/orders/batch-fulfill-manual-pool", { method: "POST" });
      if (res.fulfilled_count > 0) {
        const skipTxt = res.skipped_count > 0 ? `，另有 ${res.skipped_count} 单因人工仓余量不足跳过` : "";
        toast(`已从人工仓发出 ${res.fulfilled_count} 单${skipTxt}`);
      } else if (res.skipped_count > 0) {
        toast(`暂无可发订单：${res.skipped_count} 单人工仓余量不足`, true);
      } else {
        toast("当前没有待回填的人工订单");
      }
      await Promise.all([loadRelease(), loadWarehouse()]);
    } catch (err) {
      toast(err.message, true);
    }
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
      tab("sold_auto", "扫码发货", auto, "is-auto"),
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

  function renderStockPoolTabsHtml(sku, counts) {
    const autoN = counts && counts.available_auto != null ? counts.available_auto : (sku.available_auto ?? sku.available ?? 0);
    const manN = counts && counts.available_manual != null ? counts.available_manual : (sku.available_manual ?? 0);
    const cur = state.stockPool === "manual" ? "manual" : "auto";
    return `
      <button type="button" class="ov-period-btn ${cur === "auto" ? "is-active" : ""}" data-stock-pool="auto">自助仓库 (${autoN})</button>
      <button type="button" class="ov-period-btn ${cur === "manual" ? "is-active" : ""}" data-stock-pool="manual">人工仓库 (${manN})</button>
    `;
  }

  function bindStockPoolTabs() {
    const bar = $("stockPoolTabs");
    if (!bar) return;
    bar.querySelectorAll("[data-stock-pool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.stockPool === "manual" ? "manual" : "auto";
        if (state.stockPool === next) return;
        state.stockPool = next;
        state.expandedStockId = null;
        state.selectedStockIds.clear();
        bar.querySelectorAll("[data-stock-pool]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.stockPool === next);
        });
        updateSwitchPoolBtnText();
        refreshDrawerStockList();
      });
    });
  }

  function updateSwitchPoolBtnText() {
    const lbl = $("drawerSwitchPoolLabel");
    if (lbl) {
      lbl.textContent = state.stockPool === "manual" ? "转入自助仓" : "转入人工仓";
    }
  }

  function syncStockStatsBar(counts) {
    const poolBar = $("stockPoolTabs");
    if (poolBar && state.activeStockSku && counts) {
      poolBar.innerHTML = renderStockPoolTabsHtml(state.activeStockSku, counts);
      bindStockPoolTabs();
    }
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

      <div class="ov-period-tabs ov-period-tabs--full" id="stockPoolTabs">${renderStockPoolTabsHtml(sku, null)}</div>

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
          <button type="button" class="wb-sync-row is-on" id="btnWbStrip2faToggle" style="width:100%;margin-top:8px">
        <span class="wb-sync-row__text">自动精简 2FA 链接（只保留 # 后密钥）</span>
        <span class="wb-sync-row__pill" id="wbStrip2faPill">已开启</span>
      </button>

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
          <button type="button" class="btn-ghost btn-sm is-hidden" id="btnDrawerBatchSwitchPool"><span id="drawerSwitchPoolLabel">${state.stockPool === "manual" ? "转入自助仓" : "转入人工仓"}</span> (<span id="drawerSwitchPoolNum">0</span>)</button>
          <button type="button" class="btn-ghost btn-sm is-hidden" id="btnDrawerBatchTransfer">转移商品 (<span id="drawerTransferNum">0</span>)</button>
          <button type="button" class="btn-danger btn-sm is-hidden" id="btnDrawerBatchDel">删除已选 (<span id="drawerBatchNum">0</span>)</button>
        </div>
      </div>

      <div id="drawerStockList"></div>
      `,
      true
    );

    bindSkuModeNav(sku, "restock");
    bindStockPoolTabs();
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
        const res = await api("/api/admin/stock", { method: "POST", body: { sku: sku.id, payload, pool: state.stockPool } });
        ta.value = "";
        ta.focus();
        toast(`已入${state.stockPool === "manual" ? "人工仓" : "自助仓"} #${res.id}`);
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
          body: { sku: sku.id, items: toSend, pool: state.stockPool },
        });
        const skipNote = res.skipped > 0 ? `，跳过重复 ${res.skipped} 条` : "";
        toast(`批量入${state.stockPool === "manual" ? "人工仓" : "自助仓"}完成：成功 ${res.inserted} 条${skipNote}`);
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

    $("btnDrawerBatchSwitchPool")?.addEventListener("click", async () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const targetPool = state.stockPool === "manual" ? "auto" : "manual";
      const targetName = targetPool === "manual" ? "人工仓库" : "自助仓库";
      try {
        const res = await api("/api/admin/stock/transfer", {
          method: "POST",
          body: { ids, target_pool: targetPool },
        });
        const skipTxt = res.skipped > 0 ? `，跳过 ${res.skipped} 条` : "";
        toast(`已将 ${res.moved} 条账号转入${targetName}${skipTxt}`);
        await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
        const latest = state.skus.find((x) => x.id === sku.id);
        if (latest) state.activeStockSku = latest;
      } catch (err) {
        toast(err.message, true);
      }
    });

    $("btnDrawerBatchTransfer")?.addEventListener("click", () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const others = state.skus.filter((x) => x.id !== sku.id);
      if (!others.length) return toast("当前没有其他商品可转移，请先上架目标商品", true);
      openDrawer(
        "",
        `转移 ${ids.length} 条库存到其他商品`,
        `
        <div class="wb-batch-summary">
          来源商品：<strong>${esc(sku.title)}</strong><br>
          已选数量：<strong>${ids.length}</strong> 条（仅转移「未出货」账号，已出货记录会自动跳过保护）。
        </div>
        <div class="field">
          <label for="stockTransferTarget">选择目标商品</label>
          <select id="stockTransferTarget">
            ${others.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}（当前可用 ${s.available}）</option>`).join("")}
          </select>
        </div>
        <div class="toolbar" style="margin-top:16px">
          <button type="button" class="btn-solid" id="btnConfirmStockTransfer">确认转移 →</button>
          <button type="button" class="btn-ghost" id="btnCancelStockTransfer">返回补货</button>
        </div>
        `
      );
      enhanceSelect($("stockTransferTarget"), false);
      $("btnCancelStockTransfer").addEventListener("click", () => openRestockDrawer(sku, state.stockStatusFilter || ""));
      $("btnConfirmStockTransfer").addEventListener("click", async () => {
        const targetSku = $("stockTransferTarget").value;
        try {
          const res = await api("/api/admin/stock/transfer", {
            method: "POST",
            body: { ids, target_sku: targetSku },
          });
          const skipTxt = res.skipped > 0 ? `，跳过 ${res.skipped} 条（已出货或重复）` : "";
          toast(`已转移 ${res.moved} 条到「${res.target_title}」${skipTxt}`);
          await loadWarehouse();
          const latest = state.skus.find((x) => x.id === sku.id) || sku;
          openRestockDrawer(latest, "");
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    $("btnDrawerBatchDel").addEventListener("click", async () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const ok = await confirmModal({
        eyebrow: "BATCH DELETE",
        title: `删除已选的 ${ids.length} 条库存？`,
        desc: "仅删除未出货或人工出货记录，扫码发货订单受保护不可删。删除后不可恢复。",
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

      <div class="ov-period-tabs ov-period-tabs--full" id="stockPoolTabs">${renderStockPoolTabsHtml(sku, null)}</div>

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
    bindStockPoolTabs();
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
        desc: `提取后将立即标记为「人工出货」${priceNote}，扫码自动发货不会再重复发出。如操作失误可一键撤销本批。`,
        okText: `确认出货 ${qty} 条`,
        danger: false,
      });
      if (!ok) return;
      const body = { sku: sku.id, qty, pool: state.stockPool };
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
    const btnSwitchPool = $("btnDrawerBatchSwitchPool");
    const btnTransfer = $("btnDrawerBatchTransfer");
    const btnDisp = $("btnDrawerBatchDispatch");
    const btnRestore = $("btnDrawerBatchRestore");
    if (btnDel) {
      $("drawerBatchNum").textContent = n;
      btnDel.classList.toggle("is-hidden", n === 0);
    }
    if (btnSwitchPool) {
      $("drawerSwitchPoolNum").textContent = n;
      updateSwitchPoolBtnText();
      btnSwitchPool.classList.toggle("is-hidden", n === 0);
    }
    if (btnTransfer) {
      $("drawerTransferNum").textContent = n;
      btnTransfer.classList.toggle("is-hidden", n === 0);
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

    const qs = new URLSearchParams({ sku: sku.id, pool: state.stockPool, limit: "200" });
    if (filter) qs.set("status", filter);

    const data = await api("/api/admin/stock?" + qs.toString());
    if (data.counts) {
      sku.available = data.counts.available;
      if (data.counts.available_auto != null) sku.available_auto = data.counts.available_auto;
      if (data.counts.available_manual != null) sku.available_manual = data.counts.available_manual;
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
      else if (!kw && mode === "dispatch" && filter === "available") emptyMsg = "当前没有未出货库存；可切换上方筛选查看「人工出货」或「扫码发货」记录。";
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
          if (mode === "restock") disabledTitle = "扫码发货订单受保护，不可删除";
          else if (dtype === "manual") disabledTitle = "已人工出货，不可重复出货（切至「人工出货」筛选可撤销）";
          else if (dtype === "auto") disabledTitle = "扫码发货订单，不可再出货";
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
      } else if (dtype === "auto") {
        const ono = it.order_no ? String(it.order_no) : "—";
        metaParts.push(`扫码发货（单号 ${esc(ono)}，只读保护）`);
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
    verify: { label: "反重力", cls: "verified" },
    pro: { label: "Pro", cls: "is-red" },
    account: { label: "买号", cls: "pending" },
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
    $("btnWbBatchCopy")?.addEventListener("click", async () => {
      const ids = Array.from(state.wbSelectedIds);
      if (!ids.length) return;
      try {
        const res = await api("/api/admin/workbench/items/copy", { method: "POST", body: { ids } });
        if (!res.text) return toast("没有可复制的账号内容", true);
        copyText(res.text);
        toast(`已复制 ${res.count} 个账号（一个账号一行）`);
      } catch (err) {
        toast(err.message, true);
      }
    });
    $("btnWbBatchPanel")?.addEventListener("click", () => {
      const ids = Array.from(state.wbSelectedIds);
      if (ids.length) openWbBatchActionDrawer(ids);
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

  function wbKeyFreeUses(k) {
    return Math.max(0, (k.remaining_uses || 1) - (k.in_use_count || 0));
  }

  function renderWbTop() {
    const vAvail = state.wbKeys.filter((k) => k.type === "verify").reduce((s, k) => s + wbKeyFreeUses(k), 0);
    const pAvail = state.wbKeys.filter((k) => k.type === "pro").reduce((s, k) => s + wbKeyFreeUses(k), 0);
    const cntEl = $("wbPoolBtnCount");
    if (cntEl) cntEl.textContent = `(反重力 ${vAvail}次 / Pro ${pAvail}次)`;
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
    const vAvail = state.wbKeys.filter((k) => k.type === "verify").reduce((s, k) => s + wbKeyFreeUses(k), 0);
    const vBusy = state.wbKeys.filter((k) => k.type === "verify").reduce((s, k) => s + (k.in_use_count || 0), 0);
    const pAvail = state.wbKeys.filter((k) => k.type === "pro").reduce((s, k) => s + wbKeyFreeUses(k), 0);
    const pBusy = state.wbKeys.filter((k) => k.type === "pro").reduce((s, k) => s + (k.in_use_count || 0), 0);

    openDrawer(
      "",
      "卡密池",
      `
      <div class="wb-row-between" style="margin-bottom:16px">
        <div class="wb-pool-stats">
          <span class="wb-pool-stat"><span>反重力</span><strong>可领 ${vAvail} 次</strong><span class="mono-dim">待查 ${vBusy}</span></span>
          <span class="wb-pool-stat"><span>Pro</span><strong>可领 ${pAvail} 次</strong><span class="mono-dim">待查 ${pBusy}</span></span>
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
            const totalUses = k.total_uses || 1;
            const remUses = k.remaining_uses || 1;
            const inUse = k.in_use_count || 0;
            const previews = (k.in_use_previews || []).join("、");
            const usesBadge = totalUses > 1
              ? `<span class="tag is-paper">剩 ${remUses}/${totalUses} 次</span>`
              : inUse === 0
              ? '<span class="tag is-paper">可用</span>'
              : "";
            const busyBadge = inUse > 0
              ? `<span class="tag is-amber">待查 ${inUse} 个${previews ? " · " + esc(previews) : ""}</span>`
              : "";
            return `
          <div class="wb-pool-row">
            <div class="wb-pool-row__left">
              <span class="tag ${m.cls}">${m.label}</span>
              ${site ? `<span class="tag">${esc(site.name)}</span>` : ""}
              <span class="wb-code-key">${esc(k.code)}</span>
              ${usesBadge}
              ${busyBadge}
            </div>
            <div class="toolbar" style="gap:6px">
              ${site && site.verify_url ? `<button type="button" class="btn-ghost btn-sm" data-wb-copy-url="${esc(site.verify_url)}">复制网址</button>` : ""}
              <button type="button" class="btn-ghost btn-sm" data-wb-copy-code="${esc(k.code)}">复制卡密</button>
              <button type="button" class="btn-ghost btn-sm" data-wb-edit-uses="${k.id}">改次数</button>
              ${
                inUse > 0
                  ? `<button type="button" class="btn-ghost btn-sm is-muted" data-wb-busy-tip="${esc(previews || inUse + " 个账号")}" title="正被 ${inUse} 个账号占用，请先在工作台点成功或失败回池后再删">使用中</button>`
                  : `<button type="button" class="btn-danger btn-sm" data-wb-del-key="${k.id}">删除</button>`
              }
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
    poolBox.querySelectorAll("[data-wb-edit-uses]").forEach((b) => {
      b.addEventListener("click", () => {
        const kid = parseInt(b.dataset.wbEditUses, 10);
        const k = state.wbKeys.find((x) => x.id === kid);
        if (!k) return;
        const curRem = k.remaining_uses || 1;
        const curTot = k.total_uses || 1;
        const inUse = k.in_use_count || 0;
        openDrawer(
          "",
          "修改卡密可用次数",
          `
          <div class="wb-batch-summary">
            卡密：<code class="wb-code-key">${esc(k.code)}</code><br>
            当前状态：剩 <strong>${curRem}</strong> / 总 <strong>${curTot}</strong> 次${inUse > 0 ? `（当前待查占用 ${inUse} 个）` : ""}
          </div>
          <div class="field-row">
            <div class="field">
              <label for="wbEditRemUses">剩余可用次数</label>
              <input id="wbEditRemUses" type="number" min="${Math.max(1, inUse)}" max="1000" value="${curRem}">
            </div>
            <div class="field">
              <label for="wbEditTotUses">总次数（选填）</label>
              <input id="wbEditTotUses" type="number" min="1" max="1000" value="${curTot}">
            </div>
          </div>
          <div class="toolbar" style="margin-top:16px">
            <button type="button" class="btn-solid" id="btnWbSaveUses">保存次数</button>
            <button type="button" class="btn-ghost" id="btnWbBackPool">返回卡密池</button>
          </div>
          `
        );
        $("btnWbBackPool").addEventListener("click", openWbPoolDrawer);
        $("btnWbSaveUses").addEventListener("click", async () => {
          const rem = parseInt($("wbEditRemUses").value || "1", 10);
          const totRaw = parseInt($("wbEditTotUses").value || "0", 10);
          try {
            await api(`/api/admin/workbench/keys/${kid}/uses`, {
              method: "PATCH",
              body: { remaining_uses: rem, total_uses: totRaw >= rem ? totRaw : rem },
            });
            toast(`已更新卡密次数为 ${rem} 次`);
            await loadWorkbench();
            openWbPoolDrawer();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    });
    poolBox.querySelectorAll("[data-wb-busy-tip]").forEach((b) => {
      b.addEventListener("click", () => {
        toast(`该卡密正被账号 ${b.dataset.wbBusyTip} 占用，请先在工作台点「成功」或「失败回池」后再删`, true);
      });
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
    let syncOn = true;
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

      <div class="field-row">
        <div class="field">
          <label for="wbKeyTotalCost">实付总金额（元，选填）</label>
          <input id="wbKeyTotalCost" type="number" step="0.01" min="0" placeholder="例如 22.50">
        </div>
        <div class="field">
          <label for="wbKeyUsesPerCard">每张可用次数</label>
          <input id="wbKeyUsesPerCard" type="number" step="1" min="1" max="1000" value="1" placeholder="10次卡填 10">
        </div>
      </div>

      <button type="button" class="wb-sync-row is-on" id="btnWbKeySyncToggle" style="width:100%">
        <span class="wb-sync-row__text">同步记入概览成本</span>
        <span class="wb-sync-row__pill" id="wbKeySyncPill">已开启</span>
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
    const keyUses = $("wbKeyUsesPerCard");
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
      const uses = Math.max(1, parseInt(keyUses.value || "1", 10) || 1);
      const totalUses = codes.length * uses;
      const total = parseFloat(keyCost.value);
      const unit = total > 0 && totalUses > 0 ? ` / 折合 ${fmtMoney(total / totalUses)}/次` : "";
      const usesTxt = uses > 1 ? `（共 ${totalUses} 次）` : "";
      $("wbKeyCostHint").textContent = `待录入 ${codes.length} 张${usesTxt}${unit}`;
      btnSub.disabled = codes.length === 0;
      btnSub.textContent = `录入卡密池 (${codes.length} 张) →`;
    }
    keyTa.addEventListener("input", updateHint);
    keyCost.addEventListener("input", updateHint);
    keyUses.addEventListener("input", updateHint);
    $("btnWbKeyClear").addEventListener("click", () => {
      keyTa.value = "";
      keyCost.value = "";
      keyUses.value = "1";
      updateHint();
    });
    btnSub.addEventListener("click", async () => {
      const codes = Array.from(new Set(keyTa.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)));
      if (!codes.length) return;
      const total = parseFloat(keyCost.value);
      const uses = Math.max(1, parseInt(keyUses.value || "1", 10) || 1);
      const siteVal = parseInt($("wbKeySite").value, 10);
      try {
        const res = await api("/api/admin/workbench/keys/batch", {
          method: "POST",
          body: {
            type: $("wbKeyType").value,
            site_id: Number.isFinite(siteVal) && siteVal > 0 ? siteVal : null,
            codes,
            uses_per_key: uses,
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

  function cleanAccount2faUrl(text) {
    return String(text || "").replace(/(-{2,})\s*https?:\/\/[^\s#]+#([^\s]+)/gi, "$1$2");
  }

  function openWbAccIntakeDrawer() {
    let syncOn = true;
    let strip2faOn = true;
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

      <button type="button" class="wb-sync-row is-on" id="btnWbAccSyncToggle" style="width:100%">
        <span class="wb-sync-row__text">同步记入概览成本</span>
        <span class="wb-sync-row__pill" id="wbAccSyncPill">已开启</span>
      </button>

      <button type="button" class="wb-sync-row is-on" id="btnWbStrip2faToggle" style="width:100%;margin-top:8px">
        <span class="wb-sync-row__text">自动精简 2FA 链接（只保留 # 后密钥）</span>
        <span class="wb-sync-row__pill" id="wbStrip2faPill">已开启</span>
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

    function rebuildAccDraft() {
      const raw = strip2faOn ? cleanAccount2faUrl(accTa.value) : accTa.value;
      state.wbAccDraft = splitBatchText(raw, state.wbAccRule);
      renderPreview();
    }

    $("btnWbStrip2faToggle").addEventListener("click", () => {
      strip2faOn = !strip2faOn;
      $("btnWbStrip2faToggle").classList.toggle("is-on", strip2faOn);
      $("wbStrip2faPill").textContent = strip2faOn ? "已开启" : "已关闭";
      rebuildAccDraft();
    });

    document.querySelectorAll("[data-wb-rule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.wbAccRule = btn.dataset.wbRule;
        document.querySelectorAll("[data-wb-rule]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.wbRule === state.wbAccRule);
        });
        rebuildAccDraft();
      });
    });
    accTa.addEventListener("input", rebuildAccDraft);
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
    const hide = n === 0 || state.wbView === "stocked";
    $("wbSelCount").textContent = n;
    if ($("wbCopyCount")) $("wbCopyCount").textContent = n;
    $("btnWbBatchCopy")?.classList.toggle("is-hidden", hide);
    $("btnWbBatchPanel")?.classList.toggle("is-hidden", hide);
    $("btnWbBatchPush").classList.toggle("is-hidden", hide);
  }

  function openWbBatchActionDrawer(ids) {
    let track = "verify";
    let action = "assign_key";
    let selectedSiteId = 0;

    function renderPanel() {
      const selectedItems = ids.map((id) => state.wbItems.find((x) => x.id === id)).filter(Boolean);
      const todoCount = selectedItems.filter((it) => !it.stocked_at && (track === "verify" ? it.verify_status : it.pro_status) === "todo").length;
      const activeCount = selectedItems.filter((it) => !it.stocked_at).length;

      const availKeys = state.wbKeys.filter((k) => k.type === track && wbKeyFreeUses(k) > 0);
      const totalFreeUses = availKeys.reduce((s, k) => s + wbKeyFreeUses(k), 0);
      const siteMap = new Map();
      availKeys.forEach((k) => {
        const sid = k.site_id || 0;
        siteMap.set(sid, (siteMap.get(sid) || 0) + wbKeyFreeUses(k));
      });
      if (selectedSiteId > 0 && !siteMap.has(selectedSiteId)) selectedSiteId = 0;

      const siteOptionsHtml = action === "assign_key"
        ? `<div class="field">
             <label for="wbBatchSiteSel">选择卡密渠道（可领总次数：${totalFreeUses} 次）</label>
             <select id="wbBatchSiteSel">
               <option value="0" ${selectedSiteId === 0 ? "selected" : ""}>不限渠道，自动按顺序分配（共 ${totalFreeUses} 次可用）</option>
               ${Array.from(siteMap.entries())
                 .map(([sid, free]) => {
                   const site = sid ? wbGetSite(sid) : null;
                   return `<option value="${sid}" ${selectedSiteId === sid ? "selected" : ""}>${esc(site ? site.name : "未绑定渠道")}（可领 ${free} 次）</option>`;
                 })
                 .join("")}
             </select>
           </div>`
        : "";

      const trackLabel = track === "verify" ? "反重力" : "Pro";
      const summaryHtml = action === "assign_key"
        ? `已勾选 <strong>${ids.length}</strong> 个账号，其中 <strong>${todoCount}</strong> 个处于「${trackLabel}未开始」可领卡密。<br>当前「${trackLabel}」卡密池共可领 <strong>${totalFreeUses}</strong> 次（多次卡会自动复用分配）。`
        : `将把已勾选的 <strong>${activeCount}</strong> 个在制账号一次性标记为 <strong>「${trackLabel}已完成」</strong>（不影响卡密池剩余次数）。`;

      openDrawer(
        "",
        `批量处理（已选 ${ids.length} 个账号）`,
        `
        <div class="field">
          <label>1. 选择要处理的项目</label>
          <div class="wb-batch-opts">
            <button type="button" class="wb-batch-opt ${track === "verify" ? "is-active" : ""}" data-bp-track="verify">反重力</button>
            <button type="button" class="wb-batch-opt ${track === "pro" ? "is-active" : ""}" data-bp-track="pro">Pro</button>
          </div>
        </div>
        <div class="field">
          <label>2. 选择批量动作</label>
          <div class="wb-batch-opts">
            <button type="button" class="wb-batch-opt ${action === "assign_key" ? "is-active" : ""}" data-bp-act="assign_key">批量领卡密</button>
            <button type="button" class="wb-batch-opt ${action === "self_done" ? "is-active" : ""}" data-bp-act="self_done">批量标为已完成</button>
          </div>
        </div>
        ${siteOptionsHtml}
        <div class="wb-batch-summary">${summaryHtml}</div>
        <div class="toolbar">
          <button type="button" class="btn-solid" id="btnWbBatchExec" ${(action === "assign_key" && (todoCount === 0 || totalFreeUses === 0)) ? "disabled" : ""}>
            确认执行：${action === "assign_key" ? `领取${trackLabel}卡密` : `标为${trackLabel}已完成`} →
          </button>
          <button type="button" class="btn-ghost" id="btnWbBatchCancel">取消</button>
        </div>
        `
      );

      if ($("wbBatchSiteSel")) {
        enhanceSelect($("wbBatchSiteSel"), false);
        $("wbBatchSiteSel").addEventListener("change", () => {
          selectedSiteId = parseInt($("wbBatchSiteSel").value || "0", 10);
        });
      }
      document.querySelectorAll("[data-bp-track]").forEach((b) => {
        b.addEventListener("click", () => {
          track = b.dataset.bpTrack;
          selectedSiteId = 0;
          renderPanel();
        });
      });
      document.querySelectorAll("[data-bp-act]").forEach((b) => {
        b.addEventListener("click", () => {
          action = b.dataset.bpAct;
          renderPanel();
        });
      });
      $("btnWbBatchCancel").addEventListener("click", closeDrawer);
      $("btnWbBatchExec").addEventListener("click", async () => {
        try {
          if (action === "assign_key") {
            const body = { ids, track };
            if (selectedSiteId > 0) body.site_id = selectedSiteId;
            const res = await api("/api/admin/workbench/items/batch-assign", { method: "POST", body });
            const extra = res.shortage > 0 ? `，${res.shortage} 个因卡密次数不足未领到` : "";
            toast(`已为 ${res.assigned} 个账号领取「${trackLabel}」卡密${extra}`, res.assigned === 0);
          } else {
            const res = await api("/api/admin/workbench/items/batch-track", {
              method: "POST",
              body: { ids, track, action: "self_done" },
            });
            toast(`已将 ${res.updated} 个账号标记为「${trackLabel}已完成」`);
          }
          closeDrawer();
          await loadWorkbench();
        } catch (err) {
          toast(err.message, true);
        }
      });
    }
    renderPanel();
  }

  function renderWbTrackHtml(it, track, label) {
    const st = track === "verify" ? it.verify_status : it.pro_status;
    const kid = track === "verify" ? it.verify_key_id : it.pro_key_id;
    const kObj = kid ? wbGetKey(kid) : null;
    const site = kObj && kObj.site_id ? wbGetSite(kObj.site_id) : null;
    const isChk = st === "checking";
    const isDone = st === "done";
    const stText = isChk ? "待查" : isDone ? "已完成" : "未开始";
    const stCls = isChk ? "is-amber" : isDone ? "is-solid" : "";
    const locked = Boolean(it.stocked_at);

    return `
      <div class="wb-track ${isChk ? "is-checking" : isDone ? "is-done" : ""}">
        <div class="wb-track__row">
          <div class="wb-track__left">
            <span class="wb-track__label">${label}</span>
            <span class="tag ${stCls}">${stText}</span>
            ${site ? `<span class="tag wb-site-tag">${esc(site.name)}</span>` : ""}
          </div>
          ${
            !isChk
              ? `<div class="wb-track__acts">
                  ${!locked && st === "todo" ? `
                    <button type="button" class="btn-solid btn-xs" data-wb-assign="${it.id}:${track}">领卡密</button>
                    <button type="button" class="btn-ghost btn-xs" data-wb-track="${it.id}:${track}:self_done">自完成</button>
                  ` : ""}
                  ${!locked && isDone ? `
                    <button type="button" class="btn-ghost btn-xs" data-wb-track="${it.id}:${track}:reset">重置</button>
                  ` : ""}
                </div>`
              : ""
          }
        </div>
        ${kObj ? `
          <div class="wb-track__code-row">
            <span class="wb-code-key">${esc(kObj.code)}</span>
          </div>
        ` : ""}
        ${
          isChk
            ? `<div class="wb-track__foot">
                <div class="wb-track__foot-left">
                  ${site && site.verify_url ? `<button type="button" class="btn-ghost btn-xs" data-wb-copy-url="${esc(site.verify_url)}">复制网址</button>` : ""}
                  ${kObj ? `<button type="button" class="btn-ghost btn-xs" data-wb-copy-code="${esc(kObj.code)}">复制卡密</button>` : ""}
                </div>
                ${
                  !locked
                    ? `<div class="wb-track__foot-right">
                        <button type="button" class="wb-act-ok" data-wb-track="${it.id}:${track}:key_ok">成功</button>
                        <button type="button" class="wb-act-fail" data-wb-track="${it.id}:${track}:key_fail">失败回池</button>
                      </div>`
                    : ""
                }
              </div>`
            : ""
        }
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
          <label class="wb-card__chk" onclick="event.stopPropagation()">
            <input type="checkbox" class="wb-chk-item" value="${it.id}" ${it.stocked_at ? "disabled" : ""}>
          </label>
          <div class="wb-card__body">
            <div class="wb-card__top">
              <span class="wb-card__email">${esc(it.preview || `#${it.id}`)}</span>
              <span class="tag">${esc(it.source)}${it.source_note ? ` / ${esc(it.source_note)}` : ""}</span>
              ${it.stocked_at ? `<span class="tag is-paper">${it.stocked_pool === "manual" ? "已入人工仓" : "已入自助仓"} ${esc(it.stocked_sku_title || it.stocked_sku)} #${it.stocked_stock_id || ""}</span>` : ""}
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

  function parseAccountFields(raw) {
    const cleaned = String(raw || "").trim();
    if (!cleaned) return [];
    let parts = [];
    if (cleaned.includes("----")) {
      parts = cleaned.split(/\s*-{4,}\s*/).map((s) => s.trim()).filter(Boolean);
    } else if (cleaned.includes("\t")) {
      parts = cleaned.split(/\t+/).map((s) => s.trim()).filter(Boolean);
    } else if (cleaned.includes("|")) {
      parts = cleaned.split(/\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
    } else {
      parts = cleaned.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }
    if (!parts.length) return [];

    const emailRe = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;
    const base32Re = /^[A-Z2-7]{16,64}$/;
    const out = [];
    let hasAccount = false;
    let hasPassword = false;
    let hasRecovery = false;
    let has2fa = false;
    let hasToken = false;

    parts.forEach((rawSeg, idx) => {
      let seg = rawSeg.replace(/^(账号|邮箱|主邮箱|密码|辅助邮箱|辅邮|2fa|totp|密钥|refresh\s*token|token)\s*[:：=]\s*/i, "").trim();
      if (!seg) return;

      // 2FA 链接自动抠取 # 后密钥
      const urlHash = seg.match(/^https?:\/\/[^\s#]+#([^\s]+)$/i);
      if (urlHash) {
        if (!has2fa) {
          has2fa = true;
          out.push({ key: "2fa", label: "复制 2FA", value: urlHash[1] });
          return;
        }
      }

      // Refresh Token（1// 开头或超长 token）
      if (!hasToken && (/^1\/\//.test(seg) || (seg.length >= 50 && !seg.includes(" ") && !emailRe.test(seg)))) {
        hasToken = true;
        out.push({ key: "token", label: "复制 Token", value: seg });
        return;
      }

      // 邮箱：第 1 个是主账号，第 2 个是辅助邮箱
      if (emailRe.test(seg)) {
        if (!hasAccount) {
          hasAccount = true;
          out.push({ key: "account", label: "复制账号", value: seg });
          return;
        }
        if (!hasRecovery) {
          hasRecovery = true;
          out.push({ key: "recovery", label: "复制辅邮", value: seg });
          return;
        }
      }

      // 紧跟账号之后的第 2 段优先判为密码
      if (hasAccount && !hasPassword && idx === 1) {
        hasPassword = true;
        out.push({ key: "password", label: "复制密码", value: seg });
        return;
      }

      // 2FA Base32 密钥（允许空格分隔）
      const compactUpper = seg.replace(/\s+/g, "").toUpperCase();
      if (!has2fa && base32Re.test(compactUpper) && /^[A-Za-z2-7\s]+$/.test(seg)) {
        has2fa = true;
        out.push({ key: "2fa", label: "复制 2FA", value: compactUpper });
        return;
      }

      // 还未识别密码时的兜底
      if (hasAccount && !hasPassword) {
        hasPassword = true;
        out.push({ key: "password", label: "复制密码", value: seg });
        return;
      }

      out.push({ key: `extra_${idx}`, label: `复制字段${idx + 1}`, value: seg });
    });

    return out;
  }

  async function loadWbInlineDetail(itemId) {
    const d = document.querySelector(`[data-wb-detail="${itemId}"]`);
    if (!d) return;
    try {
      const it = await api(`/api/admin/workbench/items/${itemId}`);
      if (state.wbExpandedId !== itemId) return;
      const editable = !it.stocked_at;
      d.innerHTML = `
        <div class="wb-quick-copy" id="wbQc_${it.id}"></div>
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
      const qcBox = $(`wbQc_${it.id}`);
      if (ta) ta.value = it.payload || "";

      function renderQuickCopy() {
        if (!qcBox) return;
        const fields = parseAccountFields(ta ? ta.value : "");
        if (!fields.length) {
          qcBox.classList.add("is-hidden");
          qcBox.innerHTML = "";
          return;
        }
        qcBox.classList.remove("is-hidden");
        qcBox.innerHTML = fields
          .map(
            (f, idx) =>
              `<button type="button" class="wb-qbtn" data-wb-qidx="${idx}" title="${esc(f.value)}">${esc(f.label)}</button>`
          )
          .join("");
        qcBox.querySelectorAll("[data-wb-qidx]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const f = fields[parseInt(btn.dataset.wbQidx, 10)];
            if (!f) return;
            copyText(f.value);
            toast(`已${f.label}`);
            const orig = f.label;
            btn.classList.add("is-copied");
            btn.textContent = `${orig.replace(/^复制\s*/, "")} ✓`;
            setTimeout(() => {
              btn.classList.remove("is-copied");
              btn.textContent = orig;
            }, 1400);
          });
        });
      }

      renderQuickCopy();
      if (ta && editable) ta.addEventListener("input", renderQuickCopy);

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
    const avail = state.wbKeys.filter((k) => k.type === track && wbKeyFreeUses(k) > 0);
    if (!avail.length) {
      return toast(`${track === "verify" ? "反重力" : "Pro"}卡密池暂无可用次数，请先录入卡密`, true);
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
            const freeTotal = list.reduce((s, k) => s + wbKeyFreeUses(k), 0);
            return `
          <button type="button" class="wb-site-pick-btn" data-pick-sid="${sid}">
            <div>
              <div style="font-weight:700">${esc(site ? site.name : "未绑定渠道")}</div>
              ${site && site.verify_url ? `<div class="mono-dim">${esc(site.verify_url)}</div>` : ""}
            </div>
            <span class="tag is-paper">可领 ${freeTotal} 次</span>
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
    let pushPool = "auto";
    openDrawer(
      "",
      `铺货 ${targets.length} 个账号到仓库`,
      `
      <p class="mono-dim" style="margin:0 0 14px;word-break:break-all">${esc(targets.map((x) => x.preview || `#${x.id}`).join(" / "))}</p>
      <div class="field">
        <label>目标仓库</label>
        <div class="ov-period-tabs ov-period-tabs--full" id="wbPushPoolTabs" style="margin-bottom:0">
          <button type="button" class="ov-period-btn is-active" data-wb-push-pool="auto">自助仓库</button>
          <button type="button" class="ov-period-btn" data-wb-push-pool="manual">人工仓库</button>
        </div>
      </div>
      <div class="field">
        <label for="wbPushSkuSel">选择目标仓库商品</label>
        <select id="wbPushSkuSel">
          ${state.skus.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}（自助 ${s.available_auto ?? s.available} / 人工 ${s.available_manual ?? 0}）</option>`).join("")}
        </select>
      </div>
      <div class="toolbar" style="margin-top:16px">
        <button type="button" class="btn-solid" id="btnWbConfirmPush">确认铺货入库 →</button>
        <button type="button" class="btn-ghost" id="btnWbCancelPush">取消</button>
      </div>
      `
    );
    enhanceSelect($("wbPushSkuSel"), false);
    $("wbPushPoolTabs")?.querySelectorAll("[data-wb-push-pool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pushPool = btn.dataset.wbPushPool === "manual" ? "manual" : "auto";
        $("wbPushPoolTabs").querySelectorAll("[data-wb-push-pool]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.wbPushPool === pushPool);
        });
      });
    });
    $("btnWbCancelPush").addEventListener("click", closeDrawer);
    $("btnWbConfirmPush").addEventListener("click", async () => {
      const sku = $("wbPushSkuSel").value;
      try {
        const res = await api("/api/admin/workbench/stock-push", { method: "POST", body: { ids, sku, pool: pushPool } });
        const skipTxt = res.skipped > 0 ? `，跳过重复 ${res.skipped} 个` : "";
        const poolTxt = res.pool === "manual" ? "人工仓库" : "自助仓库";
        toast(`已铺货 ${res.pushed} 个到「${res.sku_title} · ${poolTxt}」${skipTxt}`);
        closeDrawer();
        await Promise.all([loadWorkbench(), loadWarehouse()]);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  /* =========================================================================
     04 设置（支付宝码支付通道 + 举证信息 + 密码 + 危险区）
     ========================================================================= */
  async function loadSettings() {
    const s = await api("/api/admin/settings");
    $("cfgEpayGateway").value = s.epay_gateway || "https://pay.xioz.cn";
    $("cfgEpayPid").value = s.epay_pid || "";
    $("cfgEpayPid").disabled = Boolean(s.env_epay);
    $("cfgEpayKey").value = "";
    $("cfgEpayKey").disabled = Boolean(s.env_epay);
    $("cfgEpayChannelId").value = s.epay_channel_id || "";
    $("cfgEpayKeyStatus").textContent = s.env_epay
      ? `当前由环境变量 EPAY_PID/EPAY_KEY 接管（密钥：${s.epay_key_mask || "已配置"}）`
      : s.epay_key_set
      ? `已保存密钥（${s.epay_key_mask}），留空保存将保持原密钥不变`
      : "尚未配置密钥，配置后前台即可发起支付宝扫码下单";
    $("cfgSiteOrigin").value = s.site_origin || "";
    $("cfgMerchantName").value = s.merchant_name || "";
    $("cfgMerchantCategory").value = s.merchant_category || "";
    $("cfgPayName").value = s.pay_name || "";
    $("cfgRuleBanner").value = s.rule_banner || "";
    $("cfgAgreeText").value = s.agree_text || "";

    $("pwForm").classList.toggle("is-hidden", Boolean(s.env_password));
    $("pwEnvNote").classList.toggle("is-hidden", !s.env_password);
    renderQrManage(s.qr);
  }

  function formatQrRemainText(qr) {
    if (!qr) return "未记录更新时间";
    const remain = Number(qr.douyin_group_remain_sec || 0);
    if (remain <= 0) {
      const overDays = Math.max(1, Math.ceil(Math.abs(remain) / 86400));
      return `已过期约 ${overDays} 天（请尽快重新上传群二维码）`;
    }
    const days = Math.floor(remain / 86400);
    const hrs = Math.floor((remain % 86400) / 3600);
    return days > 0 ? `剩余 ${days} 天 ${hrs} 小时到期` : `仅剩 ${Math.max(1, hrs)} 小时到期`;
  }

  function renderOverviewQrAlert(qr) {
    const box = $("ovQrAlert");
    if (!box) return;
    if (!qr || (!qr.douyin_group_expired && !qr.douyin_group_expiring_soon)) {
      box.classList.add("is-hidden");
      box.innerHTML = "";
      return;
    }
    const isExp = Boolean(qr.douyin_group_expired);
    box.classList.remove("is-hidden");
    box.classList.toggle("is-expired", isExp);
    box.innerHTML = `
      <div class="ov-qr-alert__text">
        <strong>${isExp ? "抖音群二维码已过期" : "抖音群二维码即将过期"}</strong>
        <span>${esc(formatQrRemainText(qr))}（上次更新：${fmtTime(qr.douyin_group_updated_at)}）</span>
      </div>
      <button type="button" class="btn-solid btn-sm" id="btnGoQrSettings">去设置页换图 →</button>
    `;
    $("btnGoQrSettings")?.addEventListener("click", () => switchTab("settings"));
  }

  function renderQrManage(qr) {
    if (!qr) return;
    if ($("qrGroupIdInput")) $("qrGroupIdInput").value = qr.douyin_group_id || "";
    if ($("qrOwnerIdInput")) $("qrOwnerIdInput").value = qr.douyin_owner_id || "";
    if ($("qrGroupPreview")) $("qrGroupPreview").src = qr.douyin_group_qr_url || "/api/media/douyin-group";
    if ($("qrOwnerPreview")) $("qrOwnerPreview").src = qr.douyin_owner_qr_url || "/api/media/douyin-owner";
    const badge = $("qrGroupBadge");
    if (badge) {
      if (qr.douyin_group_expired) {
        badge.className = "tag need_confirm";
        badge.textContent = "已过期 · 需换图";
      } else if (qr.douyin_group_expiring_soon) {
        badge.className = "tag released";
        badge.textContent = "即将过期";
      } else {
        badge.className = "tag claimed";
        badge.textContent = "7 天有效 · 正常";
      }
    }
    if ($("qrGroupMeta")) {
      $("qrGroupMeta").textContent = `上次更新：${fmtTime(qr.douyin_group_updated_at)} · ${formatQrRemainText(qr)}`;
    }
    if ($("qrOwnerMeta")) {
      $("qrOwnerMeta").textContent = `永久有效 · 上次更新：${fmtTime(qr.douyin_owner_updated_at)}`;
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  async function uploadQrAsset(kind, file, accountId) {
    try {
      let dataUrl = "";
      if (file) {
        if (file.size > 5 * 1024 * 1024) {
          toast("图片不能超过 5MB", true);
          return;
        }
        dataUrl = await readFileAsDataUrl(file);
      }
      const res = await api(`/api/admin/qr/${encodeURIComponent(kind)}`, {
        method: "POST",
        body: { data_url: dataUrl, account_id: (accountId || "").trim() },
      });
      renderQrManage(res.qr);
      renderOverviewQrAlert(res.qr);
      toast(file ? "二维码已更新并立即生效（已重置时效）" : "号码已保存");
    } catch (err) {
      toast(err.message, true);
    }
  }

  $("qrGroupFileInput")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    await uploadQrAsset("douyin-group", f, $("qrGroupIdInput")?.value || "");
  });
  $("qrOwnerFileInput")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    await uploadQrAsset("douyin-owner", f, $("qrOwnerIdInput")?.value || "");
  });
  $("btnSaveQrGroupId")?.addEventListener("click", () => {
    uploadQrAsset("douyin-group", null, $("qrGroupIdInput")?.value || "");
  });
  $("btnSaveQrOwnerId")?.addEventListener("click", () => {
    uploadQrAsset("douyin-owner", null, $("qrOwnerIdInput")?.value || "");
  });

  $("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/settings", {
        method: "POST",
        body: {
          epay_gateway: $("cfgEpayGateway").value.trim(),
          epay_pid: $("cfgEpayPid").value.trim(),
          epay_key: $("cfgEpayKey").value.trim(),
          epay_channel_id: $("cfgEpayChannelId").value.trim(),
          site_origin: $("cfgSiteOrigin").value.trim(),
          merchant_name: $("cfgMerchantName").value.trim(),
          merchant_category: $("cfgMerchantCategory").value.trim(),
          pay_name: $("cfgPayName").value.trim(),
          rule_banner: $("cfgRuleBanner").value.trim(),
          agree_text: $("cfgAgreeText").value.trim(),
        },
      });
      toast("支付与举证设置已保存并立即生效");
      loadSettings();
    } catch (err) {
      toast(err.message, true);
    }
  });

  $("btnTestEpay")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/admin/epay/test");
      toast(`连通成功！商户 ${r.pid}，余额 ¥${r.money}，今日订单 ${r.order_today} 笔`);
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
      desc: "将删除所有商品、库存、订单与成本记录（保留支付配置与后台密码），不可恢复。",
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
