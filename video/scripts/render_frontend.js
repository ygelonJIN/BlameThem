#!/usr/bin/env node
/**
 * Silky-smooth 60fps real-frontend GPU recorder.
 * Uses Chrome's exact hardware compositor timestamp (metadata.timestamp)
 * with ffmpeg concat demuxer to eliminate all IPC/wallclock frame judder.
 * Modes: tour | guide | promo | all
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const WebSocket = require(path.join(__dirname, "..", "node_modules", "ws"));

const WEB_DIR = path.resolve(__dirname, "..", "..", "web");
const OUT_DIR = path.resolve(__dirname, "..", "out");
const PUB_DIR = path.resolve(__dirname, "..", "public");
const TMP_ROOT = path.resolve("/tmp", "blamethem_rec_frames");
const CHROME_BIN = path.resolve(
  __dirname,
  "..",
  "node_modules",
  ".remotion",
  "chrome-headless-shell",
  "mac-arm64",
  "chrome-headless-shell-mac-arm64",
  "chrome-headless-shell"
);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      if (urlPath === "/api/skus") {
        const now = Math.floor(Date.now() / 1000);
        const payload = {
          server_now: now,
          items: [
            {
              id: "ag-pro-us-3m",
              title: "Antigravity Pro · 美区 3 个月独享",
              desc: "Gemini 4 Argon / Claude Opus 5.5 · 全套凭据自动秒发",
              price: 39,
              original_price: 69,
              promo_active: true,
              promo_ends_at: now + 86400 * 2 + 3720,
              stock: 24,
            },
            {
              id: "claude-pro-us",
              title: "Claude Pro · 美区独享成品号",
              desc: "带原生辅助邮箱 · 付款秒发 · 买断随意处置",
              price: 58,
              original_price: 89,
              promo_active: true,
              promo_ends_at: now + 43200,
              stock: 11,
            },
            {
              id: "gemini-adv-3m",
              title: "Google AI Pro · 季度独享账号",
              desc: "港澳/美区可用 · 独立邮箱 · 自动交付",
              price: 35,
              original_price: 69,
              promo_active: true,
              promo_ends_at: now + 72000,
              stock: 32,
            },
            {
              id: "cursor-pro-1m",
              title: "Cursor Pro · 独享月卡成品",
              desc: "现货直发 · 不退不换 · 懂规矩直接拍",
              price: 49,
              original_price: 49,
              promo_active: false,
              promo_ends_at: null,
              stock: 0,
            },
          ],
        };
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(payload));
        return;
      }

      if (urlPath.startsWith("/api/")) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false }));
        return;
      }

      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const filePath = path.join(WEB_DIR, rel);
      if (!filePath.startsWith(WEB_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function launchChrome() {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      CHROME_BIN,
      [
        "--headless",
        "--remote-debugging-port=0",
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--use-gl=angle",
        "--use-angle=metal",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--hide-scrollbars",
        "--mute-audio",
        "--window-size=432,768",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    let stderrBuf = "";
    const onData = (chunk) => {
      stderrBuf += chunk.toString();
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        proc.stderr.off("data", onData);
        resolve({ proc, browserWsUrl: m[1] });
      }
    };
    proc.stderr.on("data", onData);
    proc.on("error", reject);
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.once("open", res);
      this.ws.once("error", rej);
    });
    this.ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params, msg.sessionId);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.id;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function recordLive({
  browserWsUrl,
  url,
  outMp4,
  sfxWav,
  durationSec,
  speedScale = 1,
  viewport = { width: 432, height: 768, dpr: 2.5 },
  beforeStart,
  choreography,
}) {
  const cdp = new CDPClient(browserWsUrl);
  await cdp.ready;

  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });

  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Network.enable", {}, sessionId);
  await cdp.send(
    "Network.setBlockedURLs",
    { urls: ["*fonts.googleapis.com*", "*fonts.gstatic.com*"] },
    sessionId
  );

  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.dpr,
      mobile: true,
    },
    sessionId
  );

  const evalJS = async (expression) => {
    const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    return r?.result?.value;
  };

  await cdp.send("Page.navigate", { url }, sessionId);
  await sleep(1100);

  if (beforeStart) {
    await beforeStart(evalJS);
  }

  // Keep a lightweight 60Hz pulse so Chromium compositor never goes idle during static holds
  await evalJS(`
    (() => {
      const dot = document.createElement("div");
      dot.id = "__recPulse";
      dot.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:999999;";
      document.body.appendChild(dot);
      let k = 0;
      function tick() {
        dot.style.transform = "translateX(" + ((k++ & 1) ? "1px" : "0px") + ")";
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })();
  `);

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Buffer frames in RAM during capture (zero disk I/O stalls!)
  const frames = []; // { buf, ts }
  let recording = true;

  cdp.on("Page.screencastFrame", (params, sid) => {
    if (sid !== sessionId) return;
    cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId }, sessionId).catch(() => {});
    if (!recording) return;
    const ts = typeof params.metadata?.timestamp === "number" ? params.metadata.timestamp : Date.now() / 1000;
    frames.push({ buf: Buffer.from(params.data, "base64"), ts });
  });

  await cdp.send(
    "Page.startScreencast",
    {
      format: "jpeg",
      quality: 88,
      maxWidth: 1080,
      maxHeight: 1920,
      everyNthFrame: 1,
    },
    sessionId
  );

  const recordDuration = durationSec * speedScale;
  const tStart = Date.now();
  if (choreography) {
    await choreography(evalJS);
  }

  const elapsed = (Date.now() - tStart) / 1000;
  if (elapsed < recordDuration + 0.15) {
    await sleep(Math.round((recordDuration + 0.15 - elapsed) * 1000));
  }

  recording = false;
  await cdp.send("Page.stopScreencast", {}, sessionId).catch(() => {});
  await sleep(100);

  if (frames.length < 2) {
    throw new Error(`Too few frames captured for ${outMp4}: ${frames.length}`);
  }

  // Flush RAM frames to fast local /tmp SSD AFTER recording completes
  const tmpDir = path.join(TMP_ROOT, `${path.basename(outMp4, ".mp4")}_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  frames.sort((a, b) => a.ts - b.ts);
  const dts = [];
  const concatLines = [];
  for (let i = 0; i < frames.length; i++) {
    const file = path.join(tmpDir, `f_${String(i).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, frames[i].buf);
    frames[i].buf = null; // free RAM as we flush
    let dt;
    if (i < frames.length - 1) {
      // Scale dt by 1/speedScale so 0.5x slow-mo plays back at crisp 1.0x speed!
      dt = Math.max(0.001, Math.min(0.25, frames[i + 1].ts - frames[i].ts)) / speedScale;
      dts.push(dt * 1000);
    } else {
      dt = 1 / 60;
    }
    const escaped = file.replace(/'/g, "'\\''");
    concatLines.push(`file '${escaped}'`);
    concatLines.push(`duration ${dt.toFixed(6)}`);
  }
  const lastFile = path.join(tmpDir, `f_${String(frames.length - 1).padStart(5, "0")}.jpg`);
  concatLines.push(`file '${lastFile.replace(/'/g, "'\\''")}'`);

  const listPath = path.join(tmpDir, "frames.txt");
  fs.writeFileSync(listPath, concatLines.join("\n") + "\n");

  dts.sort((a, b) => a - b);
  const totalSpan = (frames[frames.length - 1].ts - frames[0].ts) / speedScale;
  const effFps = frames.length / Math.max(0.1, totalSpan);
  const p50 = dts[Math.floor(dts.length * 0.5)] || 0;
  const p95 = dts[Math.floor(dts.length * 0.95)] || 0;
  const p99 = dts[Math.floor(dts.length * 0.99)] || 0;
  console.log(
    `[CAPTURE] ${path.basename(outMp4)}: ${frames.length} frames -> ${totalSpan.toFixed(2)}s @1x (effective ${effFps.toFixed(1)} fps, p50=${p50.toFixed(1)}ms, p95=${p95.toFixed(1)}ms, p99=${p99.toFixed(1)}ms)`
  );

  // Encode exact-timestamp concat stream -> constant 60fps H.264 + AAC
  const ffArgs = [
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", listPath,
  ];
  if (sfxWav && fs.existsSync(sfxWav)) {
    ffArgs.push("-i", sfxWav);
  }
  ffArgs.push(
    "-vf", "fps=60,scale=1080:1920:flags=lanczos",
    "-vsync", "cfr",
    "-c:v", "libx264",
    "-crf", "15",
    "-preset", "medium",
    "-pix_fmt", "yuv420p",
    "-t", String(durationSec)
  );
  if (sfxWav && fs.existsSync(sfxWav)) {
    ffArgs.push("-c:a", "aac", "-b:a", "192k", "-shortest");
  }
  ffArgs.push(outMp4);

  await new Promise((res, rej) => {
    const ff = spawn("ffmpeg", ffArgs, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    ff.stderr.on("data", (d) => (err += d.toString()));
    ff.on("close", (code) => {
      if (code === 0) res();
      else rej(new Error(`ffmpeg exited ${code}: ${err.slice(-500)}`));
    });
  });

  // Clean up temp frames immediately
  fs.rmSync(tmpDir, { recursive: true, force: true });
  await cdp.send("Target.closeTarget", { targetId });
  cdp.close();
}

async function main() {
  const mode = process.argv[2] || "tour";
  const { server, port } = await startServer();
  const { proc, browserWsUrl } = await launchChrome();

  try {
    // ------------------------------------------------------------------------
    // 1. Silky 0.5x Slow-Mo -> 2x Speedup Tour (22.5s @1x, Finale holds 5s!)
    // ------------------------------------------------------------------------
    if (mode === "all" || mode === "tour") {
      const S = 2; // 0.5x slow-mo recording -> 2x speedup = ~190 effective fps!
      await recordLive({
        browserWsUrl,
        url: `http://127.0.0.1:${port}/index.html`,
        outMp4: path.join(OUT_DIR, "frontend-tour.mp4"),
        sfxWav: path.join(PUB_DIR, "sfx-tour.wav"),
        durationSec: 22.5,
        speedScale: S,
        viewport: { width: 540, height: 960, dpr: 2 },
        beforeStart: async (evalJS) => {
          await evalJS(`
            try { localStorage.clear(); sessionStorage.clear(); } catch {}
            if (window.gsap) window.gsap.globalTimeline.timeScale(${1 / S});
            const inp = document.getElementById("gateInput");
            if (inp) inp.focus();
          `);
        },
        choreography: async (evalJS) => {
          const wait = (ms1x) => sleep(Math.round(ms1x * S));
          const typeVal = (val) =>
            evalJS(`(() => { const el = document.getElementById("gateInput"); el.value = ${JSON.stringify(val)}; el.dispatchEvent(new Event("input", { bubbles: true })); })()`);

          // 0.6s - 1.5s (@1x): Type "后果自负"
          await wait(600);
          await typeVal("后");
          await wait(280);
          await typeVal("后果");
          await wait(280);
          await typeVal("后果自");
          await wait(280);
          await typeVal("后果自负");

          // 1.9s (@1x): Submit gate -> crimson laser slice!
          await wait(460);
          await evalJS(`document.getElementById("gateForm").requestSubmit();`);
          await wait(1100);
          console.log(
            "[TOUR @3.0s]",
            await evalJS(`JSON.stringify({ gateOpen: document.getElementById("gate").classList.contains("is-open"), pagerCur: document.getElementById("pagerCur")?.textContent })`)
          );

          // 3.0s - 5.0s (@1x): Pointer sweep on Slide 1 WebGL Bayer wave
          await evalJS(`
            (() => {
              const t0 = performance.now();
              const dur = ${1800 * S};
              function step(now) {
                const p = Math.min(1, (now - t0) / dur);
                const px = 100 + Math.sin(p * Math.PI * 2) * 160 + 160;
                const py = 260 + Math.cos(p * Math.PI * 1.5) * 180 + 180;
                window.dispatchEvent(new PointerEvent("pointermove", { clientX: px, clientY: py, bubbles: true }));
                if (p < 1) requestAnimationFrame(step);
              }
              requestAnimationFrame(step);
            })();
          `);
          await wait(2000);

          // 5.0s (@1x): Slide 2 (Manifesto + Blinds)
          await evalJS(`document.querySelector('[data-goto="1"]').click();`);
          await wait(950);
          console.log(
            "[TOUR @6.0s]",
            await evalJS(`JSON.stringify({ pagerCur: document.getElementById("pagerCur")?.textContent, mfsMax: document.getElementById("mfsScroller").scrollHeight - document.getElementById("mfsScroller").clientHeight })`)
          );

          // 6.0s - 10.1s (@1x): Ultra-smooth 0.5x scroll through Manifesto
          await evalJS(`
            (() => {
              const sc = document.getElementById("mfsScroller");
              const maxS = Math.max(0, sc.scrollHeight - sc.clientHeight);
              const t0 = performance.now();
              const dur = ${4000 * S};
              function step(now) {
                const p = Math.min(1, (now - t0) / dur);
                const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
                sc.scrollTop = maxS * e;
                sc.dispatchEvent(new Event("scroll"));
                if (p < 1) requestAnimationFrame(step);
              }
              requestAnimationFrame(step);
            })();
          `);
          await wait(4350);

          // 10.35s (@1x): Slide 3 (Terms + WebGL microslats) — smooth scroll to #08!
          await evalJS(`document.querySelector('[data-goto="2"]').click();`);
          await wait(900);
          const termsInfo = await evalJS(`JSON.stringify({
            pagerCur: document.getElementById("pagerCur")?.textContent,
            termsMax: document.querySelector(".slide--terms .slide__scroll").scrollHeight - document.querySelector(".slide--terms .slide__scroll").clientHeight
          })`);
          console.log("[TOUR @11.25s]", termsInfo);

          await evalJS(`
            (() => {
              const sc = document.querySelector(".slide--terms .slide__scroll");
              const rows = Array.from(document.querySelectorAll(".js-term-row"));
              const maxS = Math.max(0, sc.scrollHeight - sc.clientHeight);
              const t0 = performance.now();
              const dur = ${3100 * S};
              let lastIdx = 0;
              function step(now) {
                const p = Math.min(1, (now - t0) / dur);
                const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
                sc.scrollTop = maxS * e;
                sc.dispatchEvent(new Event("scroll"));
                const idx = Math.min(rows.length - 1, Math.floor(p * rows.length));
                if (idx !== lastIdx) {
                  lastIdx = idx;
                  rows[idx]?.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
                }
                if (p < 1) requestAnimationFrame(step);
              }
              requestAnimationFrame(step);
            })();
          `);
          await wait(3450);

          // 14.7s (@1x): Slide 4 (Stock Grid + WebGL gridvault)
          await evalJS(`document.querySelector('[data-goto="3"]').click();`);
          await wait(850);
          console.log(
            "[TOUR @15.55s]",
            await evalJS(`JSON.stringify({ pagerCur: document.getElementById("pagerCur")?.textContent, cards: document.querySelectorAll(".card").length })`)
          );
          await evalJS(`
            (() => {
              const sc = document.getElementById("stockScroller");
              const maxS = Math.min(360, Math.max(0, sc.scrollHeight - sc.clientHeight));
              const t0 = performance.now();
              const dur = ${1500 * S};
              function step(now) {
                const p = Math.min(1, (now - t0) / dur);
                sc.scrollTop = maxS * p;
                if (p < 1) requestAnimationFrame(step);
              }
              requestAnimationFrame(step);
            })();
          `);
          await wait(1750);

          // 17.3s (@1x): Slide 5 (Finale white X matrix — HOLD FULL 5.2s!)
          await evalJS(`document.querySelector('[data-goto="4"]').click();`);
          await wait(900);
          console.log(
            "[TOUR @18.2s]",
            await evalJS(`JSON.stringify({ pagerCur: document.getElementById("pagerCur")?.textContent })`)
          );
          await wait(4300);
        },
      });
    }

    // ------------------------------------------------------------------------
    // 2. Real Frontend Account Usage Guide (22.0s: #guideModal -> account mode, 4 tabs)
    // ------------------------------------------------------------------------
    if (mode === "all" || mode === "guide") {
      await recordLive({
        browserWsUrl,
        url: `http://127.0.0.1:${port}/index.html`,
        outMp4: path.join(OUT_DIR, "07_Google账号使用教程_防风控.mp4"),
        sfxWav: path.join(PUB_DIR, "sfx-guide.wav"),
        durationSec: 22.0,
        beforeStart: async (evalJS) => {
          await evalJS(`
            try { localStorage.setItem("bt_gate_ok_v1", "1"); } catch {}
          `);
          await cdpReloadHack(evalJS);
        },
        choreography: async (evalJS) => {
          // 0.0s - 0.8s: Establish on Slide 1, then open #guideModal and switch to "account" (账号使用教程)
          await sleep(750);
          await evalJS(`
            (() => {
              const btn = document.getElementById("guideBtn");
              if (btn) btn.click();
              else document.getElementById("guideModal")?.classList.add("is-open");
              const accTab = document.querySelector('[data-guide-mode="account"]');
              if (accTab) accTab.click();
            })();
          `);
          await sleep(600);
          console.log(
            "[GUIDE @1.35s]",
            await evalJS(`JSON.stringify({
              open: document.getElementById("guideModal")?.classList.contains("is-open"),
              title: document.getElementById("guideTitle")?.textContent,
              mode: document.querySelector(".g-entry.is-active")?.dataset.guideMode,
              stageMax: document.getElementById("guideStage").scrollHeight - document.getElementById("guideStage").clientHeight
            })`)
          );

          const smoothScrollGuide = async (durMs) => {
            await evalJS(`
              (() => {
                const st = document.getElementById("guideStage");
                if (!st) return;
                const maxS = Math.max(0, st.scrollHeight - st.clientHeight);
                if (maxS <= 4) return;
                const t0 = performance.now();
                function step(now) {
                  const p = Math.min(1, (now - t0) / ${durMs});
                  const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
                  st.scrollTop = maxS * e;
                  if (p < 1) requestAnimationFrame(step);
                }
                requestAnimationFrame(step);
              })();
            `);
          };

          // Tab 01: 登录步骤 (1.35s - 6.55s)
          await sleep(1000);
          await smoothScrollGuide(2600);
          await sleep(4200);

          // Click "下一步：年龄认证 →" at 6.55s
          await evalJS(`document.getElementById("guideNextBtn")?.click();`);
          await sleep(800);
          console.log(
            "[GUIDE @7.35s]",
            await evalJS(`JSON.stringify({
              activeTab: document.querySelector('[data-guide-tabs="account"] .g-tab.is-active')?.dataset.guideTab,
              activeLabel: document.querySelector('[data-guide-tabs="account"] .g-tab.is-active')?.textContent,
              stageMax: document.getElementById("guideStage").scrollHeight - document.getElementById("guideStage").clientHeight
            })`)
          );

          // Tab 02: 年龄认证 (7.35s - 11.60s)
          await smoothScrollGuide(3200);
          await sleep(4250);

          // Click "下一步：必守红线 →" at 11.60s
          await evalJS(`document.getElementById("guideNextBtn")?.click();`);
          await sleep(800);
          console.log(
            "[GUIDE @12.40s]",
            await evalJS(`JSON.stringify({
              activeTab: document.querySelector('[data-guide-tabs="account"] .g-tab.is-active')?.dataset.guideTab,
              activeLabel: document.querySelector('[data-guide-tabs="account"] .g-tab.is-active')?.textContent,
              stageMax: document.getElementById("guideStage").scrollHeight - document.getElementById("guideStage").clientHeight
            })`)
          );

          // Tab 03: 必守红线 (12.40s - 16.75s)
          await smoothScrollGuide(2800);
          await sleep(4350);

          // Click "下一步：7天后加固 →" at 16.75s
          await evalJS(`document.getElementById("guideNextBtn")?.click();`);
          await sleep(800);
          console.log(
            "[GUIDE @17.55s]",
            await evalJS(`JSON.stringify({
              activeTab: document.querySelector('[data-guide-tabs="account"] .g-tab.is-active')?.dataset.guideTab,
              activeLabel: document.querySelector('[data-guide-tabs="account"] .g-tab.is-active')?.textContent,
              stageMax: document.getElementById("guideStage").scrollHeight - document.getElementById("guideStage").clientHeight
            })`)
          );

          // Tab 04: 7天后加固 (17.55s - 22.0s)
          await smoothScrollGuide(3000);
          await sleep(4450);
        },
      });
    }
  } finally {
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
    proc.kill();
    server.close();
  }
}

async function cdpReloadHack(evalJS) {
  // Close gate immediately if it opened on first load
  await evalJS(`
    (() => {
      const g = document.getElementById("gate");
      if (g) g.classList.remove("is-open");
      document.body.classList.remove("is-gate-open");
    })();
  `);
  await sleep(250);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
