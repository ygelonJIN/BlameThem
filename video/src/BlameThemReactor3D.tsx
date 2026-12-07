import React, { useCallback, useRef } from "react";
import * as THREE from "three";
import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from "remotion";
import {
  ThreeSceneContext,
  ThreeStage,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  easeOutExpo,
  makeBrushedMetalTexture,
  makeCanvasTexture,
} from "./ThreeStage";
import { HudOverlay, INK, ORANGE } from "./HudOverlay";
import batch5 from "./batch5Timelines.json";

const TL = batch5.reactor;

const SCREEN_W = 1600;
const SCREEN_H = 1000;
const PHONE_W = 640;
const PHONE_H = 1380;

const CODE_SNIPPETS = [
  "01  import { Antigravity, GeminiPro } from '@google/native';",
  "02  const agent = new Antigravity({ model: 'gemini-pro-max' });",
  "03  await agent.analyzeWorkspace('/BlameThem.shop');",
  "04  const patch = await agent.generateFullStackFeature({",
  "05    frontend: 'Three.js + WebGL',",
  "06    backend:  'FastAPI + SQLite',",
  "07    tests:    'auto-verify',",
  "08  });",
  "09  await agent.applyAndShip(patch);",
  "10  // ✓ BUILD PASSED · 0 ERRORS · FULL SPEED",
];

function makeRoundedBox(w: number, d: number, thickness: number, r: number, bevel = 0.025): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hd = d / 2;
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 12,
  });
  geo.center();
  return geo;
}

/** Main MacBook Pro 2K Screen */
function drawLaptopScreen(
  ctx: CanvasRenderingContext2D,
  f: number,
  pct: number,
  isLow: boolean,
  surgeP: number
) {
  const w = SCREEN_W;
  const h = SCREEN_H;

  ctx.fillStyle = "#0b0b0a";
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "#171614";
  ctx.fillRect(0, 0, w, 74);
  ctx.fillStyle = "rgba(243,239,231,0.16)";
  ctx.fillRect(0, 73, w, 2);

  ["#ff5f56", "#ffbd2e", "#27c93f"].forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(46 + i * 32, 37, 10, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = "#040404";
  ctx.fillRect(w / 2 - 120, 0, 240, 44);

  ctx.fillStyle = "#f3efe7";
  ctx.font = '800 26px "SF Mono", Menlo, monospace';
  ctx.textAlign = "left";
  ctx.fillText("ANTIGRAVITY IDE", 160, 46);

  ctx.fillStyle = isLow ? "#ff3300" : "#ff5500";
  ctx.fillRect(w - 310, 14, 274, 46);
  ctx.fillStyle = "#080807";
  ctx.font = '900 24px "SF Mono", Menlo, monospace';
  ctx.textAlign = "center";
  ctx.fillText(isLow ? "QUOTA 0% · 停机" : "100% · 满血运行", w - 173, 45);

  ctx.fillStyle = "#11100f";
  ctx.fillRect(0, 74, 250, h - 224);
  ctx.fillStyle = "rgba(243,239,231,0.10)";
  ctx.fillRect(250, 74, 2, h - 224);

  const files = ["▸ src/", "  agent.ts", "  gemini.ts", "  router.ts", "  deploy.sh", "▸ server/", "  app.py"];
  ctx.textAlign = "left";
  files.forEach((fl, i) => {
    ctx.fillStyle = i === 1 ? "#ff5500" : "#8c877d";
    ctx.font = '700 24px "SF Mono", Menlo, monospace';
    ctx.fillText(fl, 26, 134 + i * 50);
  });

  const visibleLines = isLow
    ? Math.min(4, 2 + Math.floor(f / 18))
    : Math.min(CODE_SNIPPETS.length, 4 + Math.floor((f - (TL.surgeAt - 6)) / 4));

  for (let i = 0; i < visibleLines; i++) {
    const y = 148 + i * 58;
    if (i === visibleLines - 1) {
      ctx.fillStyle = isLow ? "rgba(255,51,0,0.16)" : "rgba(255,85,0,0.18)";
      ctx.fillRect(274, y - 34, w - 300, 48);
    }
    ctx.fillStyle = i === CODE_SNIPPETS.length - 1 ? "#ff5500" : "#f3efe7";
    ctx.font = '700 29px "SF Mono", Menlo, monospace';
    ctx.fillText(CODE_SNIPPETS[i], 294, y);
  }

  ctx.fillStyle = "#151412";
  ctx.fillRect(0, h - 150, w, 150);
  ctx.fillStyle = "rgba(243,239,231,0.16)";
  ctx.fillRect(0, h - 150, w, 2);

  ctx.fillStyle = "#f3efe7";
  ctx.font = '900 32px "PingFang SC", sans-serif';
  ctx.textAlign = "left";
  ctx.fillText("ANTIGRAVITY 实时剩余额度", 44, h - 94);

  ctx.fillStyle = pct < 20 ? "#ff3300" : "#ff5500";
  ctx.font = '900 46px "SF Mono", Menlo, monospace';
  ctx.textAlign = "right";
  ctx.fillText(`${pct}%`, w - 44, h - 90);

  ctx.fillStyle = "#292623";
  ctx.fillRect(44, h - 62, w - 88, 32);
  ctx.fillStyle = pct < 20 ? "#ff3300" : "#ff5500";
  ctx.fillRect(44, h - 62, ((w - 88) * pct) / 100, 32);

  if (isLow && f >= 76 && f < 268) {
    ctx.fillStyle = "rgba(8, 8, 7, 0.78)";
    ctx.fillRect(0, 74, w, h - 224);

    const bx = 250;
    const by = 200;
    const bw = w - 500;
    const bh = 420;
    ctx.fillStyle = "#170b09";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = "#ff3300";
    ctx.lineWidth = 8;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = "#ff3300";
    ctx.font = '900 94px "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("⚠ 额度已耗尽 0%", w / 2, by + 150);

    ctx.fillStyle = "#f3efe7";
    ctx.font = '800 44px "PingFang SC", sans-serif';
    ctx.fillText("反重力已暂停 · 需切换独立账号", w / 2, by + 250);

    ctx.fillStyle = "#ff3300";
    ctx.fillRect(w / 2 - 220, by + 305, 440, 74);
    ctx.fillStyle = "#080807";
    ctx.font = '900 34px "PingFang SC", sans-serif';
    ctx.fillText("→ 切换独立新账号", w / 2, by + 354);
  }

  if (isLow && f >= 268) {
    ctx.fillStyle = "rgba(8, 8, 7, 0.86)";
    ctx.fillRect(0, 74, w, h - 224);

    const bx = 260;
    const by = 148;
    const bw = w - 520;
    const bh = 550;
    ctx.fillStyle = "#141311";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = "#ff5500";
    ctx.lineWidth = 7;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = "#ff5500";
    ctx.fillRect(bx, by, bw, 76);
    ctx.fillStyle = "#080807";
    ctx.font = '900 34px "PingFang SC", sans-serif';
    ctx.textAlign = "left";
    ctx.fillText("切换独立原生账号 · GEMINI + ANTIGRAVITY", bx + 36, by + 50);

    const typeP = clamp01((f - 268) / 20);
    const fullEmail = "native_pro_us@gmail.com";
    const typedEmail = fullEmail.slice(0, Math.max(1, Math.floor(fullEmail.length * typeP)));
    const passCount = Math.floor(14 * clamp01((f - 278) / 14));

    ctx.fillStyle = "#8c877d";
    ctx.font = '700 26px "PingFang SC", sans-serif';
    ctx.fillText("已填入 BlameThem.shop 独立原生成品（¥39）", bx + 42, by + 132);

    ctx.fillStyle = "#080807";
    ctx.fillRect(bx + 42, by + 150, bw - 84, 78);
    ctx.strokeStyle = "#ff5500";
    ctx.lineWidth = 3;
    ctx.strokeRect(bx + 42, by + 150, bw - 84, 78);

    ctx.fillStyle = "#f3efe7";
    ctx.font = '800 36px "SF Mono", Menlo, monospace';
    ctx.fillText(typedEmail + (typeP < 1 ? "▍" : ""), bx + 66, by + 202);

    ctx.fillStyle = "#8c877d";
    ctx.font = '700 26px "PingFang SC", sans-serif';
    ctx.fillText("登录密码", bx + 42, by + 280);

    ctx.fillStyle = "#080807";
    ctx.fillRect(bx + 42, by + 298, bw - 84, 78);
    ctx.strokeStyle = "rgba(243,239,231,0.28)";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 42, by + 298, bw - 84, 78);

    ctx.fillStyle = "#f3efe7";
    ctx.font = '800 38px "SF Mono", Menlo, monospace';
    ctx.fillText("•".repeat(passCount), bx + 66, by + 350);

    const clickReady = f >= TL.surgeAt - 16;
    ctx.fillStyle = clickReady ? "#ff5500" : "#3a2216";
    ctx.fillRect(bx + 42, by + 422, bw - 84, 86);
    ctx.fillStyle = clickReady ? "#080807" : "#f3efe7";
    ctx.font = '900 38px "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(clickReady ? "✓ 正在接入满血账号..." : "立即登录切换账号", w / 2, by + 478);
  }

  if (!isLow && surgeP > 0.12) {
    const bx = 290;
    const by = 520;
    const bw = w - 334;
    const bh = 276;
    ctx.fillStyle = "rgba(12, 11, 10, 0.94)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = "#ff5500";
    ctx.lineWidth = 6;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = "#ff5500";
    ctx.font = '900 32px "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText("✓ ACCOUNT SWITCHED · 100% QUOTA READY", bx + 40, by + 64);

    ctx.fillStyle = "#f3efe7";
    ctx.font = '900 64px "PingFang SC", sans-serif';
    ctx.fillText("Gemini + Antigravity 满血恢复", bx + 40, by + 150);

    ctx.fillStyle = "#ff5500";
    ctx.fillRect(bx + 40, by + 186, 360, 58);
    ctx.fillStyle = "#080807";
    ctx.font = '900 34px "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("¥39 独立原生成品", bx + 220, by + 228);

    ctx.fillStyle = "#f3efe7";
    ctx.font = '800 36px "SF Mono", Menlo, monospace';
    ctx.textAlign = "right";
    ctx.fillText("BlameThem.shop", bx + bw - 40, by + 228);
  }
}

/** Ultra-Clear Oversized Font Smartphone Screen: BlameThem.shop Delivered Account */
function drawPhoneScreen(ctx: CanvasRenderingContext2D, f: number, isLow: boolean) {
  const w = PHONE_W;
  const h = PHONE_H;
  ctx.fillStyle = "#080807";
  ctx.fillRect(0, 0, w, h);

  // Dynamic Island
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.roundRect(w / 2 - 84, 24, 168, 38, 20);
  ctx.fill();

  // Huge Orange Brand Bar
  ctx.fillStyle = "#ff5500";
  ctx.fillRect(0, 84, w, 132);
  ctx.fillStyle = "#080807";
  ctx.font = '900 52px "SF Mono", Menlo, monospace';
  ctx.textAlign = "center";
  ctx.fillText("BlameThem.shop", w / 2, 170);

  // Bold Product Name & Price
  ctx.fillStyle = "#ff5500";
  ctx.font = '900 36px "PingFang SC", sans-serif';
  ctx.textAlign = "left";
  ctx.fillText("✓ 独立原生成品 · 秒发到手", 38, 294);

  ctx.fillStyle = "#f3efe7";
  ctx.font = '900 72px "SF Mono", Menlo, monospace';
  ctx.fillText("Gemini +", 38, 392);
  ctx.fillText("Antigravity", 38, 474);

  ctx.fillStyle = "#ff5500";
  ctx.font = '900 124px "SF Mono", Menlo, monospace';
  ctx.fillText("¥39", 38, 616);
  ctx.fillStyle = "#f3efe7";
  ctx.font = '800 36px "PingFang SC", sans-serif';
  ctx.fillText("独享满血账号", 280, 560);
  ctx.fillStyle = "#8c877d";
  ctx.font = '700 30px "PingFang SC", sans-serif';
  ctx.fillText("免国际卡 · 到手即登", 280, 608);

  // Crystal-Clear Delivered Account Credential Box
  ctx.fillStyle = "#161513";
  ctx.fillRect(38, 672, w - 76, 400);
  ctx.strokeStyle = "#ff5500";
  ctx.lineWidth = 6;
  ctx.strokeRect(38, 672, w - 76, 400);

  ctx.fillStyle = "#ff5500";
  ctx.font = '800 28px "SF Mono", Menlo, monospace';
  ctx.fillText("独立 GOOGLE 账号（已提货）", 66, 738);

  ctx.fillStyle = "#f3efe7";
  ctx.font = '900 34px "SF Mono", Menlo, monospace';
  ctx.fillText("native_pro_us@gmail.com", 66, 804);

  ctx.fillStyle = "#8c877d";
  ctx.font = '700 28px "SF Mono", Menlo, monospace';
  ctx.fillText("登录密码", 66, 892);

  ctx.fillStyle = "#f3efe7";
  ctx.font = '900 36px "SF Mono", Menlo, monospace';
  ctx.fillText("Bt#98Kx_2026Pro", 66, 954);

  ctx.fillStyle = "#ff5500";
  ctx.font = '900 32px "PingFang SC", sans-serif';
  ctx.fillText(isLow ? "● 现货独享 · 随时切换" : "✓ 已在电脑满血激活", 66, 1028);

  // Action Button
  const copied = f >= 235;
  ctx.fillStyle = copied ? "#f3efe7" : "#ff5500";
  ctx.fillRect(38, 1134, w - 76, 134);
  ctx.fillStyle = "#080807";
  ctx.font = '900 44px "PingFang SC", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText(copied ? "✓ 已复制账号 · 切回电脑" : "一键复制去电脑登录", w / 2, 1218);
}

interface FloatingGlass {
  mesh: THREE.Mesh;
  baseY: number;
  speed: number;
  phase: number;
}

interface WorkstationRefs {
  lidPivot: THREE.Group;
  screenCtx: CanvasRenderingContext2D;
  screenTex: THREE.CanvasTexture;
  phoneCtx: CanvasRenderingContext2D;
  phoneTex: THREE.CanvasTexture;
  keyGlowMesh: THREE.InstancedMesh;
  keyPositions: Float32Array;
  wallWashLight: THREE.PointLight;
  screenBounceLight: THREE.PointLight;
  knobMesh: THREE.Mesh;
  floatingPanels: FloatingGlass[];
}

export const BlameThemReactor3D: React.FC = () => {
  const frame = useCurrentFrame();
  const refs = useRef<WorkstationRefs | null>(null);

  const setup = useCallback((ctx: ThreeSceneContext) => {
    const { scene } = ctx;
    const metalTex = makeBrushedMetalTexture(512, 512);
    const disposables: THREE.Texture[] = [metalTex];

    // ================= 1. STUDIO DESK & RELEVANT ARCHITECTURAL BRAND BACKWALL =================
    const desk = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 34),
      new THREE.MeshStandardMaterial({
        color: 0x191816,
        metalness: 0.62,
        roughness: 0.30,
        roughnessMap: metalTex,
      })
    );
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, -0.16, 0);
    scene.add(desk);

    const deskMat = new THREE.Mesh(
      new THREE.BoxGeometry(11.0, 0.02, 5.0),
      new THREE.MeshStandardMaterial({ color: 0x11100f, metalness: 0.14, roughness: 0.86 })
    );
    deskMat.position.set(0.5, -0.148, 0.15);
    scene.add(deskMat);

    // High-contrast, deeply relevant Architectural Embossed Brand Wall ("ANTIGRAVITY // GEMINI PRO // BLAMETHEM.SHOP")
    const wallTex = makeCanvasTexture(2048, 1024, (c, w, h) => {
      c.fillStyle = "#0e0d0c";
      c.fillRect(0, 0, w, h);

      // Subtle architectural concrete grid
      c.strokeStyle = "rgba(243,239,231,0.045)";
      c.lineWidth = 2;
      for (let x = 0; x < w; x += 128) {
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, h);
        c.stroke();
      }
      for (let y = 0; y < h; y += 128) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }

      // Giant low-contrast embossed architectural typography (relevant + strong + never fights foreground screens)
      c.fillStyle = "rgba(255, 85, 0, 0.16)";
      c.font = '900 220px "SF Mono", Menlo, monospace';
      c.textAlign = "center";
      c.fillText("ANTIGRAVITY", w / 2, 340);

      c.fillStyle = "rgba(243, 239, 231, 0.09)";
      c.font = '900 180px "SF Mono", Menlo, monospace';
      c.fillText("GEMINI PRO · ¥39", w / 2, 560);

      // Crisp orange horizontal datum line
      c.fillStyle = "#ff5500";
      c.fillRect(140, 628, w - 280, 6);

      c.fillStyle = "rgba(255, 85, 0, 0.34)";
      c.font = '800 54px "SF Mono", Menlo, monospace';
      c.fillText("BLAMETHEM.SHOP  //  INDEPENDENT NATIVE ACCOUNTS", w / 2, 710);
    });
    disposables.push(wallTex);

    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 12),
      new THREE.MeshStandardMaterial({
        map: wallTex,
        metalness: 0.25,
        roughness: 0.72,
      })
    );
    backWall.position.set(0.5, 5.2, -6.2);
    scene.add(backWall);

    // Subtle orange light strip along rear desk edge
    const wallStrip = new THREE.Mesh(
      new THREE.BoxGeometry(14.0, 0.05, 0.06),
      new THREE.MeshBasicMaterial({ color: 0xff5500 })
    );
    wallStrip.position.set(0.5, -0.12, -6.08);
    scene.add(wallStrip);

    // ================= 2. 6 ANTIGRAVITY FLOATING 3D GLASS CODE PANELS (DEPTH + RELEVANCE!) =================
    const panelTexts = [
      ["GEMINI PRO", "1M+ CONTEXT", "STATUS: NATIVE"],
      ["ANTIGRAVITY", "AGENT ENGINE", "QUOTA: 100%"],
      ["BLAMETHEM", "¥39 INDEPENDENT", "NO SHARED POOL"],
      ["DEPLOY.TS", "0 ERRORS", "LATENCY: 0.3s"],
      ["AUTH.TOKEN", "GOOGLE US", "VERIFIED ✓"],
      ["FULL POWER", "DIRECT ACCESS", "READY TO SHIP"],
    ];
    const floatingPanels: FloatingGlass[] = [];
    const panelPositions = [
      { x: -5.4, y: 2.2, z: -3.2, ry: 0.35 },
      { x: -4.2, y: 4.5, z: -4.4, ry: 0.22 },
      { x: 0.2, y: 5.4, z: -4.6, ry: 0.0 },
      { x: 5.6, y: 4.6, z: -4.2, ry: -0.25 },
      { x: 6.2, y: 2.4, z: -2.8, ry: -0.38 },
      { x: -2.2, y: 3.9, z: -4.8, ry: 0.14 },
    ];
    panelPositions.forEach((pp, i) => {
      const lines = panelTexts[i];
      const tex = makeCanvasTexture(512, 256, (c, w, h) => {
        c.fillStyle = "rgba(18, 16, 14, 0.72)";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "#ff5500";
        c.lineWidth = 6;
        c.strokeRect(8, 8, w - 16, h - 16);
        c.fillStyle = "#ff5500";
        c.font = '900 42px "SF Mono", Menlo, monospace';
        c.fillText(lines[0], 32, 76);
        c.fillStyle = "#f3efe7";
        c.font = '800 34px "SF Mono", Menlo, monospace';
        c.fillText(lines[1], 32, 140);
        c.fillStyle = "#8c877d";
        c.font = '700 28px "SF Mono", Menlo, monospace';
        c.fillText(lines[2], 32, 202);
      });
      disposables.push(tex);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 1.3),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.58,
          side: THREE.DoubleSide,
        })
      );
      mesh.position.set(pp.x, pp.y, pp.z);
      mesh.rotation.y = pp.ry;
      scene.add(mesh);
      floatingPanels.push({ mesh, baseY: pp.y, speed: 0.7 + (i % 3) * 0.25, phase: i * 1.1 });
    });

    const aluminumMat = new THREE.MeshStandardMaterial({
      color: 0x524f4b,
      metalness: 0.88,
      roughness: 0.24,
      roughnessMap: metalTex,
      bumpMap: metalTex,
      bumpScale: 0.005,
    });

    // ================= 3. HERO 3D MACBOOK PRO =================
    const laptop = new THREE.Group();
    scene.add(laptop);

    const baseGeo = makeRoundedBox(4.8, 3.35, 0.14, 0.22, 0.025);
    baseGeo.rotateX(Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, aluminumMat);
    baseMesh.position.set(0, -0.04, 0);
    laptop.add(baseMesh);

    const kbWell = new THREE.Mesh(
      new THREE.BoxGeometry(4.06, 0.02, 1.62),
      new THREE.MeshStandardMaterial({ color: 0x121110, metalness: 0.5, roughness: 0.5 })
    );
    kbWell.position.set(0, 0.055, -0.44);
    laptop.add(kbWell);

    const rows = 5;
    const cols = 13;
    const keyCount = rows * cols;
    const keyCapGeo = new THREE.BoxGeometry(0.26, 0.035, 0.26);
    const keyCaps = new THREE.InstancedMesh(
      keyCapGeo,
      new THREE.MeshStandardMaterial({ color: 0x151413, metalness: 0.35, roughness: 0.55 }),
      keyCount
    );
    const keyGlowGeo = new THREE.BoxGeometry(0.285, 0.014, 0.285);
    const keyGlowMesh = new THREE.InstancedMesh(
      keyGlowGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      keyCount
    );
    const keyPositions = new Float32Array(keyCount * 3);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const kx = (c - (cols - 1) / 2) * 0.302;
        const kz = -1.04 + r * 0.305;
        keyPositions[idx * 3] = kx;
        keyPositions[idx * 3 + 1] = 0.072;
        keyPositions[idx * 3 + 2] = kz;
        dummy.position.set(kx, 0.072, kz);
        dummy.updateMatrix();
        keyCaps.setMatrixAt(idx, dummy.matrix);
        dummy.position.set(kx, 0.062, kz);
        dummy.updateMatrix();
        keyGlowMesh.setMatrixAt(idx, dummy.matrix);
        keyGlowMesh.setColorAt(idx, new THREE.Color(0xff5500));
        idx++;
      }
    }
    keyCaps.instanceMatrix.needsUpdate = true;
    keyGlowMesh.instanceMatrix.needsUpdate = true;
    laptop.add(keyCaps, keyGlowMesh);

    const trackpad = new THREE.Mesh(
      new THREE.BoxGeometry(1.72, 0.012, 1.02),
      new THREE.MeshStandardMaterial({ color: 0x32302d, metalness: 0.82, roughness: 0.18 })
    );
    trackpad.position.set(0, 0.058, 1.06);
    laptop.add(trackpad);

    const hinge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 3.7, 24),
      new THREE.MeshStandardMaterial({ color: 0x10100f, metalness: 0.85, roughness: 0.25 })
    );
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(0, 0.08, -1.62);
    laptop.add(hinge);

    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.08, -1.62);
    laptop.add(lidPivot);

    const lidGeo = makeRoundedBox(4.8, 3.16, 0.07, 0.20, 0.02);
    const lidShell = new THREE.Mesh(lidGeo, aluminumMat);
    lidShell.position.set(0, 1.62, -0.04);
    lidPivot.add(lidShell);

    const bezel = new THREE.Mesh(
      new THREE.PlaneGeometry(4.66, 3.02),
      new THREE.MeshStandardMaterial({ color: 0x050505, metalness: 0.2, roughness: 0.08 })
    );
    bezel.position.set(0, 1.62, 0.012);
    lidPivot.add(bezel);

    const screenCanvas = document.createElement("canvas");
    screenCanvas.width = SCREEN_W;
    screenCanvas.height = SCREEN_H;
    const screenCtx = screenCanvas.getContext("2d")!;
    const screenTex = new THREE.CanvasTexture(screenCanvas);
    screenTex.colorSpace = THREE.SRGBColorSpace;
    screenTex.anisotropy = 8;
    disposables.push(screenTex);

    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(4.46, 2.79),
      new THREE.MeshBasicMaterial({ map: screenTex })
    );
    screenMesh.position.set(0, 1.64, 0.018);
    lidPivot.add(screenMesh);

    // ================= 4. SLEEK TALL FLAGSHIP 3D SMARTPHONE (CENTERPIECE CLOSE-UP!) =================
    const phoneGroup = new THREE.Group();
    phoneGroup.position.set(3.95, 1.54, 0.45);
    phoneGroup.rotation.y = -0.22;
    phoneGroup.rotation.x = -0.08;
    scene.add(phoneGroup);

    const phoneBodyGeo = makeRoundedBox(1.48, 3.20, 0.11, 0.18, 0.02);
    const phoneBody = new THREE.Mesh(phoneBodyGeo, aluminumMat);
    phoneGroup.add(phoneBody);

    const powerBtn = new THREE.Mesh(
      new THREE.BoxGeometry(0.035, 0.34, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xff5500, metalness: 0.8, roughness: 0.25 })
    );
    powerBtn.position.set(0.76, 0.38, 0);
    phoneGroup.add(powerBtn);

    const phoneCanvas = document.createElement("canvas");
    phoneCanvas.width = PHONE_W;
    phoneCanvas.height = PHONE_H;
    const phoneCtx = phoneCanvas.getContext("2d")!;
    const phoneTex = new THREE.CanvasTexture(phoneCanvas);
    phoneTex.colorSpace = THREE.SRGBColorSpace;
    phoneTex.anisotropy = 8;
    disposables.push(phoneTex);

    const phoneScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(1.36, 2.98),
      new THREE.MeshBasicMaterial({ map: phoneTex })
    );
    phoneScreen.position.z = 0.082;
    phoneGroup.add(phoneScreen);

    const phoneStand = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.12, 1.05), aluminumMat);
    phoneStand.position.set(3.95, -0.09, 0.35);
    scene.add(phoneStand);
    const phoneStandNeck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.78, 0.12), aluminumMat);
    phoneStandNeck.position.set(3.95, 0.30, 0.10);
    phoneStandNeck.rotation.x = -0.18;
    scene.add(phoneStandNeck);

    // Left desk orange macro knob
    const macroBase = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.16, 1.05), aluminumMat);
    macroBase.position.set(-3.35, -0.06, 0.85);
    scene.add(macroBase);
    const knobMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.30, 0.32, 0.24, 32),
      new THREE.MeshStandardMaterial({ color: 0xff5500, metalness: 0.65, roughness: 0.26 })
    );
    knobMesh.position.set(-3.35, 0.14, 0.85);
    scene.add(knobMesh);

    // ================= 5. STUDIO LIGHTING =================
    scene.add(new THREE.AmbientLight(0x4a433d, 1.8));

    const overheadKey = new THREE.DirectionalLight(0xfff5ec, 2.6);
    overheadKey.position.set(5, 11, 9);
    scene.add(overheadKey);

    const rimLight = new THREE.DirectionalLight(0xff6a1a, 2.2);
    rimLight.position.set(-8, 6, -4);
    scene.add(rimLight);

    const wallWashLight = new THREE.PointLight(0xff5500, 38, 26);
    wallWashLight.position.set(0.5, 3.6, -4.2);
    scene.add(wallWashLight);

    const screenBounceLight = new THREE.PointLight(0xff5500, 14, 12);
    screenBounceLight.position.set(0, 1.6, 1.0);
    scene.add(screenBounceLight);

    refs.current = {
      lidPivot,
      screenCtx,
      screenTex,
      phoneCtx,
      phoneTex,
      keyGlowMesh,
      keyPositions,
      wallWashLight,
      screenBounceLight,
      knobMesh,
      floatingPanels,
    };

    return () => {
      disposables.forEach((d) => d.dispose());
      baseGeo.dispose();
      lidGeo.dispose();
      phoneBodyGeo.dispose();
      keyCapGeo.dispose();
      keyGlowGeo.dispose();
    };
  }, []);

  const onFrame = useCallback((ctx: ThreeSceneContext, f: number, fpsVal: number) => {
    const r = refs.current;
    if (!r) return;
    const t = f / fpsVal;

    const isLow = f < TL.surgeAt - 6;
    const drainP = clamp01(f / 115);
    const surgeP = easeOutExpo((f - (TL.surgeAt - 6)) / 36);

    const pct = isLow
      ? Math.max(0, Math.round(38 * (1 - easeOutCubic(drainP))))
      : Math.min(100, Math.round(surgeP * 100));

    // 1. Opening MacBook Lid Animation (frames 0 -> 40)
    const openP = easeOutExpo(f / 40);
    r.lidPivot.rotation.x = 1.48 * (1 - openP) - 0.18 * openP;

    // 2. Live redraw Laptop + Smartphone
    drawLaptopScreen(r.screenCtx, f, pct, isLow, surgeP);
    r.screenTex.needsUpdate = true;

    drawPhoneScreen(r.phoneCtx, f, isLow);
    r.phoneTex.needsUpdate = true;

    // 3. Antigravity Floating 3D Code Panels sink when quota=0%, levitate & glow on 100% surge!
    r.floatingPanels.forEach((fp) => {
      const mat = fp.mesh.material as THREE.MeshBasicMaterial;
      if (isLow) {
        fp.mesh.position.y = fp.baseY - drainP * 0.65 + Math.sin(t * fp.speed + fp.phase) * 0.08;
        mat.opacity = 0.25 + (1 - drainP) * 0.25;
      } else {
        fp.mesh.position.y = fp.baseY - 0.65 + surgeP * 1.25 + Math.sin(t * fp.speed * 1.8 + fp.phase) * 0.18;
        mat.opacity = 0.35 + surgeP * 0.52;
      }
    });

    // 4. Keyboard Wave & Lighting
    const offCol = new THREE.Color(0x140805);
    const redCol = new THREE.Color(0xaa1600);
    const orangeCol = new THREE.Color(0xff5500);
    const brightCol = new THREE.Color(0xffbb77);
    const waveX = -2.4 + surgeP * 6.0;

    for (let i = 0; i < 65; i++) {
      const kx = r.keyPositions[i * 3];
      if (isLow) {
        const pulse = 0.4 + 0.6 * Math.abs(Math.sin(t * 7));
        r.keyGlowMesh.setColorAt(i, offCol.clone().lerp(redCol, pulse * (1 - drainP * 0.5)));
      } else {
        const d = waveX - kx;
        if (d > 0) {
          r.keyGlowMesh.setColorAt(i, orangeCol.clone().lerp(brightCol, Math.exp(-d * 1.6)));
        } else {
          r.keyGlowMesh.setColorAt(i, offCol);
        }
      }
    }
    if (r.keyGlowMesh.instanceColor) r.keyGlowMesh.instanceColor.needsUpdate = true;

    r.wallWashLight.color.setHex(isLow ? 0xcc2200 : 0xff5500);
    r.wallWashLight.intensity = isLow ? 22 : 48;
    r.screenBounceLight.color.setHex(isLow ? 0xff2200 : 0xff6600);
    r.screenBounceLight.intensity = isLow ? 10 : 24;
    r.knobMesh.rotation.y = t * (isLow ? 0.5 : 3.4);

    // 5. Camera Choreography with FULL-FRAME 2.1s STRAIGHT-ON PHONE CLOSE-UP (frames 130 -> 256!)
    const pOpen = new THREE.Vector3(-4.0, 1.6, 9.6);
    const lOpen = new THREE.Vector3(0, 1.35, -1.2);

    const pMain = new THREE.Vector3(0.15, 2.05, 10.6);
    const lMain = new THREE.Vector3(0, 1.68, -1.5);

    // Dead-on close-up aligned to phone normal (phone at (3.95, 1.54, 0.45), rotY=-0.22)
    // Distance ~4.35 -> fills ~82% of portrait screen height, razor sharp!
    const pPhone = new THREE.Vector3(3.05, 1.72, 4.72);
    const lPhone = new THREE.Vector3(3.95, 1.54, 0.45);

    const pLogin = new THREE.Vector3(0.0, 2.0, 10.4);
    const lLogin = new THREE.Vector3(0, 1.7, -1.5);

    const pHero = new THREE.Vector3(-2.6 + Math.sin(t * 0.7) * 0.6, 3.8, 13.4);
    const lHero = new THREE.Vector3(0.8, 1.45, -0.8);

    const camPos = new THREE.Vector3();
    const camLook = new THREE.Vector3();

    if (f < 48) {
      const p = easeInOutCubic(f / 48);
      camPos.lerpVectors(pOpen, pMain, p);
      camLook.lerpVectors(lOpen, lMain, p);
    } else if (f < 126) {
      const p = clamp01((f - 48) / 78);
      camPos.copy(pMain).add(new THREE.Vector3(p * 0.2, 0, -p * 0.35));
      camLook.copy(lMain);
    } else if (f < 154) {
      // Smooth 0.46s move straight in front of phone
      const p = easeInOutCubic((f - 126) / 28);
      camPos.lerpVectors(pMain, pPhone, p);
      camLook.lerpVectors(lMain, lPhone, p);
    } else if (f < 258) {
      // 1.73s crisp steady close-up hold on Phone (total phone focus > 2.1s!)
      const p = clamp01((f - 154) / 104);
      camPos.copy(pPhone).add(new THREE.Vector3(p * 0.14, 0, -p * 0.28));
      camLook.copy(lPhone);
    } else if (f < 282) {
      // Fast whip back to MacBook login
      const p = easeInOutCubic((f - 258) / 24);
      camPos.lerpVectors(pPhone, pLogin, p);
      camLook.lerpVectors(lPhone, lLogin, p);
    } else if (f < TL.surgeAt + 8) {
      camPos.copy(pLogin);
      camLook.copy(lLogin);
    } else {
      const p = easeInOutCubic((f - (TL.surgeAt + 8)) / 42);
      camPos.lerpVectors(pLogin, pHero, p);
      camLook.lerpVectors(lLogin, lHero, p);
    }

    ctx.camera.position.copy(camPos);
    ctx.camera.lookAt(camLook);
  }, []);

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <Audio src={staticFile("sfx-v20-reactor.wav")} />
      <ThreeStage fov={40} background={0x0c0b0a} exposure={1.34} setup={setup} onFrame={onFrame} />
      <HudOverlay
        accentColor={ORANGE}
        outroAt={TL.outroAt}
        outroHeadline="GEMINI + ANTIGRAVITY"
        outroSub="独立满血账号 · ¥39 随时切换"
      />
    </AbsoluteFill>
  );
};
