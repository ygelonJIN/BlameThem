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

  const state = {
    tab: "overview",
    skus: [],
    xyOrders: [],
    xyStatusFilter: "",
    xySearch: "",
    activeStockSku: null,
    activeStockMode: "restock",
    stockStatusFilter: "",
    stockItemsById: new Map(),
    selectedStockIds: new Set(),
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
  function openDrawer(eyebrow, title, html) {
    const eb = $("drawerEyebrow");
    if (eb) {
      eb.textContent = eyebrow || "";
      eb.classList.toggle("is-hidden", !eyebrow);
    }
    $("drawerTitle").textContent = title;
    $("drawerBody").innerHTML = html;
    $("drawerMask").classList.remove("is-hidden");
    $("drawer").classList.remove("is-hidden");
  }

  function closeDrawer() {
    state.activeStockSku = null;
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

    function fmtSignedMoney(n) {
      const v = Number(n || 0);
      return (v < 0 ? "-¥" : "¥") + Math.abs(v).toFixed(2);
    }

    $("ovMeta").innerHTML = `
      <span class="meta-pill">模式：<strong>咸鱼订单放行（1B）</strong></span>
      <span class="meta-pill ${xy.waiting_count > 0 ? "is-red" : ""}">待提货：<strong>${xy.waiting_count}</strong></span>
      ${restock.total > 0 ? `<span class="meta-pill is-red">催补货：<strong>${restock.total}</strong></span>` : ""}
      <span class="meta-pill ${ov.dev ? "is-red" : ""}">DEV：<strong>${ov.dev ? "开启" : "关闭"}</strong></span>
    `;

    $("ovTotal").innerHTML = `
      <div class="hero-rev__cell">
        <div class="hero-rev__k">总成交额（咸鱼放行 + 人工 + 历史）</div>
        <div class="hero-rev__v is-red">${fmtMoney(totalSales.total)}</div>
        <div class="hero-rev__sub">今日总成交 ${fmtMoney(totalSales.today)}（${totalSales.today_count} 件）· 累计 ${totalSales.total_count} 件</div>
      </div>
      <div class="hero-rev__cell">
        <div class="hero-rev__k">净收益（总成交 − 进货成本）</div>
        <div class="hero-rev__v ${profit.total < 0 ? "is-red" : ""}">${fmtSignedMoney(profit.total)}</div>
        <div class="hero-rev__sub">今日净收益 ${fmtSignedMoney(profit.today)} · 今日成本 ${fmtMoney(cost.today)} · 累计成本 ${fmtMoney(cost.total)}</div>
      </div>
    `;

    $("ovHero").innerHTML = `
      <div class="hero-rev__cell">
        <div class="hero-rev__k">咸鱼放行成交</div>
        <div class="hero-rev__v">${fmtMoney(xy.total)}</div>
        <div class="hero-rev__sub">今日 ${fmtMoney(xy.today)}（${xy.today_count} 单）· 累计 ${xy.total_count} 单 / ${xy.total_qty} 件</div>
      </div>
      <div class="hero-rev__cell">
        <div class="hero-rev__k">人工出货</div>
        <div class="hero-rev__v">${fmtMoney(manual.total_est)}</div>
        <div class="hero-rev__sub">今日 ${manual.today_count} 件（${fmtMoney(manual.today_est)}）· 累计 ${manual.total_count} 件 / ${manual.total_batches} 批</div>
      </div>
      <div class="hero-rev__cell">
        <div class="hero-rev__k">历史站内成交（保留）</div>
        <div class="hero-rev__v">${fmtMoney(legacy.total)}</div>
        <div class="hero-rev__sub">累计历史订单 ${legacy.total_count} 笔</div>
      </div>
    `;

    $("ovCards").innerHTML = `
      <div class="metric">
        <div class="metric__k">咸鱼放行单（待提货 / 已提货）</div>
        <div class="metric__v" style="${xy.waiting_count > 0 ? "color:var(--red)" : ""}">${xy.waiting_count} / ${xy.claimed_count}</div>
        <div class="metric__sub">近 7 天放行 ${xy.week_count} 单（${fmtMoney(xy.week)}）</div>
      </div>
      <div class="metric">
        <div class="metric__k">当前未出货库存</div>
        <div class="metric__v">${ov.stock.available}</div>
        <div class="metric__sub">咸鱼放行 ${ov.stock.sold_xianyu || 0} 件 · 人工出货 ${ov.stock.sold_manual || 0} 件</div>
      </div>
      <div class="metric">
        <div class="metric__k">累计进货成本</div>
        <div class="metric__v">${fmtMoney(cost.total)}</div>
        <div class="metric__sub">近 7 天成本 ${fmtMoney(cost.week)} · 共 ${cost.total_count} 笔</div>
      </div>
      <div class="metric">
        <div class="metric__k">待补货提醒</div>
        <div class="metric__v" style="${restock.total > 0 ? "color:var(--red)" : ""}">${restock.total}</div>
        <div class="metric__sub">${restock.skus > 0 ? `涉及 ${restock.skus} 款商品 · 补货自动清零` : "暂无缺货催补记录"}</div>
      </div>
    `;

    const costBlock = $("ovCostBlock");
    if (costBlock) {
      costBlock.innerHTML = `
        <div class="ov-manual-head">
          <h3>进货成本登记</h3>
          <span class="mono-dim">今日成本 <strong>${fmtMoney(cost.today)}</strong>（${cost.today_count} 笔）· 累计成本 <strong>${fmtMoney(cost.total)}</strong></span>
        </div>
        <form class="cost-form" id="costForm" autocomplete="off">
          <div class="field">
            <label for="fCostAmount">金额（元）</label>
            <input id="fCostAmount" type="number" step="0.01" min="0.01" placeholder="例如 300" required>
          </div>
          <div class="field">
            <label for="fCostNote">备注（选填）</label>
            <input id="fCostNote" type="text" placeholder="例如 进货 20 个老号 / 渠道备注">
          </div>
          <div class="field">
            <label for="fCostDate">日期</label>
            <input id="fCostDate" type="date" value="${esc(todayDate)}" required>
          </div>
          <button type="submit" class="btn-solid cost-form__btn">记一笔成本 →</button>
        </form>
        ${
          recentCosts.length
            ? `
          <div class="cost-row cost-row--head">
            <div>日期</div>
            <div>成本金额</div>
            <div>备注</div>
            <div style="text-align:right">操作</div>
          </div>
          ${recentCosts
            .map(
              (c) => `
            <div class="cost-row">
              <div class="num mono-dim cost-row__date">${esc(c.cost_date)}</div>
              <div class="num cost-row__amt">-${fmtMoney(c.amount)}</div>
              <div class="cost-row__note">${esc(c.note || "进货成本")}</div>
              <div class="cost-row__act">
                <button type="button" class="btn-danger btn-sm" data-del-cost="${c.id}">删除</button>
              </div>
            </div>
          `
            )
            .join("")}
        `
            : '<div class="empty">暂无进货成本记录，在上方填入金额即可登记。</div>'
        }
      `;

      $("costForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const amt = parseFloat($("fCostAmount").value);
        if (!(amt > 0)) return toast("请输入大于 0 的成本金额", true);
        try {
          await api("/api/admin/costs", {
            method: "POST",
            body: {
              amount: amt,
              note: $("fCostNote").value.trim(),
              cost_date: $("fCostDate").value,
            },
          });
          toast(`已登记成本 ${fmtMoney(amt)}`);
          await loadOverview();
        } catch (err) {
          toast(err.message, true);
        }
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
            ${o.claim_count > 0 ? `<div class="mono-dim" style="font-size:11px;margin-top:2px">查过 ${o.claim_count} 次</div>` : ""}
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
        const ok = await confirmModal({
          eyebrow: "DELETE PRODUCT",
          title: `删除「${sku.title}」？`,
          desc: "将彻底删除该商品及其名下全部库存，操作不可恢复。",
          okText: "确认删除",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/skus/${encodeURIComponent(sku.id)}/hard`, { method: "DELETE" });
          toast("商品已删除");
          loadWarehouse();
        } catch (err) {
          toast(err.message, true);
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
          <div class="mono-dim" style="font-size:11.5px;margin-top:4px">还没想好暗语可以先留空，随时回来填完保存即生效。</div>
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

  function renderStockStatsHtml(counts) {
    const avail = counts ? counts.available : 0;
    const manual = counts ? counts.sold_manual : 0;
    const auto = counts ? counts.sold_auto : 0;
    const locked = counts ? counts.locked : 0;
    return `
      <span class="stock-stat is-available">未出货 <strong>${avail}</strong></span>
      <span class="stock-stat is-manual">人工出货 <strong>${manual}</strong></span>
      <span class="stock-stat is-auto">自动出货 <strong>${auto}</strong></span>
      ${locked > 0 ? `<span class="stock-stat is-locked">锁定中 <strong>${locked}</strong></span>` : ""}
    `;
  }

  function syncStockStatsBar(counts) {
    const bar = $("stockStatsBar");
    if (bar && counts) bar.innerHTML = renderStockStatsHtml(counts);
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
          ? `当前可人工出货 ${avail} 条（按入库先后顺序提取）`
          : "当前无未出货库存，可切换下方筛选查看或撤销已人工出货记录";
      }
    }
  }

  async function openRestockDrawer(sku, initialFilter = "") {
    state.activeStockSku = sku;
    state.activeStockMode = "restock";
    state.stockStatusFilter = initialFilter;
    state.selectedStockIds.clear();

    const initCounts = {
      available: sku.available || 0,
      sold_manual: sku.sold_manual || 0,
      sold_auto: sku.sold_auto || 0,
      locked: sku.locked || 0,
    };

    openDrawer(
      "RESTOCK · 补货与库存管理",
      `补货 · ${sku.title}`,
      `
      <div class="stock-stats-bar" id="stockStatsBar">${renderStockStatsHtml(initCounts)}</div>

      <div class="stock-compose">
        <div class="field" style="margin-bottom:0">
          <label for="quickPayload">粘贴一条账号原文（按 Enter 直接入库，Shift + Enter 换行）</label>
          <textarea id="quickPayload" rows="4" spellcheck="false" placeholder="账号 密码 辅助邮箱 2FA Refresh token …… 原样保存，不清洗、不切分；重复原文会自动拦截"></textarea>
        </div>
        <div class="stock-compose__bar">
          <span class="mono-dim">此窗口仅用于补货与管理库存，不可出货</span>
          <button type="button" class="btn-solid btn-sm" id="btnQuickAdd">入库 →</button>
        </div>
      </div>

      <div class="stock-list-head">
        <div class="toolbar">
          <label class="chk-all-label">
            <input type="checkbox" id="chkAllInDrawer">
            <span id="chkAllLabel">全选可删</span>
          </label>
          <select id="drawerStatusFilter" aria-label="按状态筛选">
            <option value="">全部状态</option>
            <option value="available">未出货（可用）</option>
            <option value="sold_manual">人工出货</option>
            <option value="sold_auto">自动出货</option>
          </select>
        </div>
        <div class="toolbar" style="gap:6px">
          <button type="button" class="btn-danger btn-sm is-hidden" id="btnDrawerBatchDel">删除已选 (<span id="drawerBatchNum">0</span>)</button>
        </div>
      </div>

      <div id="drawerStockList"></div>
      `
    );

    const sel = $("drawerStatusFilter");
    sel.value = initialFilter;
    sel.addEventListener("change", () => {
      state.stockStatusFilter = sel.value;
      refreshDrawerStockList();
    });
    enhanceSelect(sel, true);

    const ta = $("quickPayload");
    ta.focus();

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

    $("btnDrawerBatchDel").addEventListener("click", async () => {
      const ids = Array.from(state.selectedStockIds);
      if (!ids.length) return;
      const ok = await confirmModal({
        eyebrow: "BATCH DELETE",
        title: `删除已选的 ${ids.length} 条库存？`,
        desc: "仅删除未出货或人工出货记录，站内自动出货订单受保护不可删。删除后不可恢复。",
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
    state.selectedStockIds.clear();

    const initCounts = {
      available: sku.available || 0,
      sold_manual: sku.sold_manual || 0,
      sold_auto: sku.sold_auto || 0,
      locked: sku.locked || 0,
    };

    const defaultUnitPrice = sku.effective_price != null ? sku.effective_price : sku.price;

    openDrawer(
      "MANUAL DISPATCH · 人工出货",
      `出货 · ${sku.title}`,
      `
      <div class="stock-stats-bar" id="stockStatsBar">${renderStockStatsHtml(initCounts)}</div>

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
          <button type="button" class="btn-solid btn-sm" id="btnManualDispatch" ${initCounts.available <= 0 ? "disabled" : ""}>提取并标为人工出货 →</button>
        </div>
        <div class="mono-dim manual-dispatch-bar__hint" id="dispatchAvailHint">
          ${initCounts.available > 0 ? `当前可人工出货 ${initCounts.available} 条（默认按当前生效价 ${fmtMoney(defaultUnitPrice)} 计入概览，可改实收价）` : "当前无未出货库存，可切换下方筛选查看或撤销已人工出货记录"}
        </div>
      </div>

      <div id="dispatchResultBox" class="dispatch-result is-hidden"></div>

      <div class="stock-list-head">
        <div class="toolbar">
          <label class="chk-all-label">
            <input type="checkbox" id="chkAllInDrawer">
            <span id="chkAllLabel">全选可出货</span>
          </label>
          <select id="drawerStatusFilter" aria-label="按状态筛选">
            <option value="available">未出货（可出货）</option>
            <option value="sold_manual">人工出货（可撤销/重看）</option>
            <option value="sold_auto">自动出货（只读）</option>
            <option value="">全部状态</option>
          </select>
        </div>
        <div class="toolbar" style="gap:6px">
          <button type="button" class="btn-solid btn-sm is-hidden" id="btnDrawerBatchDispatch">出货已选 (<span id="drawerBatchDispNum">0</span>)</button>
          <button type="button" class="btn-warn btn-sm is-hidden" id="btnDrawerBatchRestore">撤销出货 (<span id="drawerBatchRestoreNum">0</span>)</button>
        </div>
      </div>

      <div id="drawerStockList"></div>
      `
    );

    const sel = $("drawerStatusFilter");
    sel.value = initialFilter;
    sel.addEventListener("change", () => {
      state.stockStatusFilter = sel.value;
      refreshDrawerStockList();
    });
    enhanceSelect(sel, true);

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
        desc: `提取后将立即标记为「人工出货」${priceNote}，系统自动发货不会再重复发出。如操作失误可一键撤销本批。`,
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
        desc: "将重新变回「未出货（可用）」状态，可再次被站内自动发货或人工出货。仅在确认未发给买家时操作。",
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
    const mode = state.activeStockMode;
    const filter = state.stockStatusFilter;
    const isDispatchRestoreView = mode === "dispatch" && filter === "sold_manual";

    state.selectedStockIds.clear();
    state.stockItemsById.clear();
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

    const items = data.items || [];
    items.forEach((it) => state.stockItemsById.set(it.id, it));
    const box = $("drawerStockList");

    if (!items.length) {
      let emptyMsg = "当前筛选下暂无库存记录。";
      if (mode === "restock" && !filter) emptyMsg = "暂无库存，在上方粘贴内容按回车即可入库。";
      else if (mode === "dispatch" && filter === "available") emptyMsg = "当前没有未出货库存；可切换筛选查看「人工出货」或「自动出货」记录。";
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
          if (mode === "restock") disabledTitle = "站内自动出货订单受保护，不可删除";
          else if (dtype === "manual") disabledTitle = "已人工出货，不可重复出货（切至「人工出货」筛选可撤销）";
          else if (dtype === "auto") disabledTitle = "站内自动出货订单，不可再出货";
          else disabledTitle = "当前状态不可勾选";
        }

        let timeText = "未出货";
        if (dtype === "manual") {
          const shortBatch = it.order_no ? String(it.order_no).slice(-8) : "";
          timeText = `人工 ${shortBatch ? `· ${esc(shortBatch)}` : ""} · ${fmtTime(it.sold_at)}`;
        } else if (dtype === "auto") {
          timeText = `自动 ${it.order_no ? `· ${esc(it.order_no)}` : ""} · ${fmtTime(it.sold_at)}`;
        } else if (dtype === "locked") {
          timeText = "锁定中";
        }

        const acts = [];
        acts.push(`<button type="button" class="btn-ghost btn-sm" data-raw-id="${it.id}">原文</button>`);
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
      <div class="stock-item is-${meta.cls}">
        <div>
          <input type="checkbox" class="chk-d-stock" value="${it.id}" ${selectable ? "" : `disabled title="${esc(disabledTitle)}"`}>
        </div>
        <div class="num">#${it.id}</div>
        <div><span class="tag is-${meta.cls}">${meta.label}</span></div>
        <div class="mono-dim stock-item__time" title="${esc(it.order_no || "")}">${timeText}</div>
        <div class="stock-item__acts">${acts.join("")}</div>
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

    box.querySelectorAll("[data-raw-id]").forEach((btn) => {
      btn.addEventListener("click", () => openRawStockDrawer(parseInt(btn.dataset.rawId, 10)));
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
        const ok = await confirmModal({
          eyebrow: "RESTORE STOCK",
          title: `撤销人工出货 #${id}？`,
          desc: "将重新变回「未出货（可用）」状态，可再次被站内自动发货或人工出货。仅在确认未发给买家时操作。",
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
        const ok = await confirmModal({
          eyebrow: "DELETE STOCK",
          title: `删除库存 #${id}？`,
          desc: "删除后不可恢复。",
          okText: "确认删除",
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/admin/stock/${id}`, { method: "DELETE" });
          toast("已删除");
          await Promise.all([refreshDrawerStockList(), loadWarehouse()]);
          const latest = state.skus.find((x) => x.id === sku.id);
          if (latest) state.activeStockSku = latest;
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  async function openRawStockDrawer(itemId) {
    const parentSku = state.activeStockSku;
    const parentMode = state.activeStockMode;
    const parentFilter = state.stockStatusFilter;
    const goBack = () => {
      if (!parentSku) return closeDrawer();
      if (parentMode === "dispatch") openDispatchDrawer(parentSku, parentFilter);
      else openRestockDrawer(parentSku, parentFilter);
    };
    try {
      const it = await api(`/api/admin/stock/${itemId}`);
      const dtype = getDispatchType(it);
      const meta = DISPATCH_META[dtype] || DISPATCH_META.available;
      const editable = dtype === "available";
      const metaLines = [];
      if (dtype === "manual") {
        metaLines.push(`出货方式：人工出货（批号 ${esc(it.order_no || "—")}）`);
        metaLines.push(`出货时间：${fmtTime(it.sold_at)}`);
      } else if (dtype === "auto") {
        metaLines.push(`出货方式：站内自动出货（订单号 ${esc(it.order_no || "—")}，只读保护）`);
        metaLines.push(`成交时间：${fmtTime(it.sold_at)}`);
      } else if (dtype === "available") {
        metaLines.push("当前状态：未出货（可用），可直接修改原文并保存");
      }

      openDrawer(
        `#${it.id} · ${meta.label}`,
        `${parentSku ? parentSku.title : it.sku}`,
        `
        <div style="margin-bottom:14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="tag is-${meta.cls}">${meta.label}</span>
          <span class="mono-dim" style="font-size:12px">${metaLines.join(" · ")}</span>
        </div>
        <div class="field">
          <label for="editRawPayload">原始文本（解密后，原样保留）</label>
          <textarea id="editRawPayload" rows="10" spellcheck="false" ${editable ? "" : "readonly"}>${esc(it.payload)}</textarea>
        </div>
        <div class="toolbar">
          ${parentSku ? '<button type="button" class="btn-ghost" id="btnBackStock">← 返回列表</button>' : ""}
          <button type="button" class="btn-ghost" id="btnCopyRaw">复制原文</button>
          ${editable ? '<button type="button" class="btn-solid" id="btnSaveRaw">保存修改</button>' : ""}
        </div>
        `
      );
      if (parentSku && $("btnBackStock")) $("btnBackStock").addEventListener("click", goBack);
      $("btnCopyRaw").addEventListener("click", () => copyText($("editRawPayload").value));
      if (editable) {
        $("btnSaveRaw").addEventListener("click", async () => {
          try {
            await api(`/api/admin/stock/${it.id}`, { method: "PUT", body: { payload: $("editRawPayload").value } });
            toast("原文已更新");
            goBack();
          } catch (err) {
            toast(err.message, true);
          }
        });
      }
    } catch (err) {
      toast(err.message, true);
    }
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
