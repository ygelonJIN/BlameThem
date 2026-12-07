import React, { useCallback, useRef } from "react";
import * as THREE from "three";
import { AbsoluteFill, Audio, staticFile } from "remotion";
import {
  ThreeSceneContext,
  ThreeStage,
  clamp01,
  easeInOutCubic,
  easeOutExpo,
  makeBrushedMetalTexture,
  makeCanvasTexture,
} from "./ThreeStage";
import { HudOverlay, INK, ORANGE } from "./HudOverlay";
import batch5 from "./batch5Timelines.json";

const TL = batch5.forge;

function makeRoundedBox(w: number, d: number, thickness: number, r: number, bevel = 0.03): THREE.ExtrudeGeometry {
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

interface PrinterRefs {
  bill145: THREE.Mesh;
  pass39: THREE.Mesh;
  orangeBtn: THREE.Mesh;
  statusLed: THREE.MeshBasicMaterial;
  wallWash: THREE.PointLight;
}

export const BlameThemForge3D: React.FC = () => {
  const refs = useRef<PrinterRefs | null>(null);

  const setup = useCallback((ctx: ThreeSceneContext) => {
    const { scene } = ctx;
    const metalTex = makeBrushedMetalTexture(512, 512);
    const disposables: THREE.Texture[] = [metalTex];

    // Studio Desk + Relevant Brand Wall
    const desk = new THREE.Mesh(
      new THREE.PlaneGeometry(50, 32),
      new THREE.MeshStandardMaterial({ color: 0x191816, metalness: 0.62, roughness: 0.32, roughnessMap: metalTex })
    );
    desk.rotation.x = -Math.PI / 2;
    desk.position.y = -0.16;
    scene.add(desk);

    const wallTex = makeCanvasTexture(2048, 1024, (c, w, h) => {
      c.fillStyle = "#0e0d0c";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "rgba(255, 85, 0, 0.16)";
      c.font = '900 210px "SF Mono", Menlo, monospace';
      c.textAlign = "center";
      c.fillText("¥145 → ¥39", w / 2, 340);
      c.fillStyle = "rgba(243, 239, 231, 0.09)";
      c.font = '900 165px "SF Mono", Menlo, monospace';
      c.fillText("SAVE ¥106+ EVERY TIME", w / 2, 550);
      c.fillStyle = "#ff5500";
      c.fillRect(140, 620, w - 280, 6);
      c.fillStyle = "rgba(255, 85, 0, 0.34)";
      c.font = '800 54px "SF Mono", Menlo, monospace';
      c.fillText("BLAMETHEM.SHOP  //  GEMINI + ANTIGRAVITY", w / 2, 704);
    });
    disposables.push(wallTex);
    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 12),
      new THREE.MeshStandardMaterial({ map: wallTex, metalness: 0.25, roughness: 0.72 })
    );
    backWall.position.set(0, 5.2, -6.2);
    scene.add(backWall);

    // ================= TEENAGE ENGINEERING STYLE 3D THERMAL RECEIPT PRINTER =================
    const printer = new THREE.Group();
    scene.add(printer);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x3b3835,
      metalness: 0.86,
      roughness: 0.28,
      roughnessMap: metalTex,
    });
    const darkSlotMat = new THREE.MeshStandardMaterial({ color: 0x090908, metalness: 0.5, roughness: 0.5 });

    // Main Printer Housing (3.4 wide x 1.55 tall x 2.6 deep)
    const bodyGeo = makeRoundedBox(3.4, 2.6, 1.48, 0.22, 0.03);
    bodyGeo.rotateX(Math.PI / 2);
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.position.set(0, 0.62, 0);
    printer.add(bodyMesh);

    // Recessed Paper Exit Slot on Top Face
    const slot = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.08, 0.14), darkSlotMat);
    slot.position.set(0, 1.38, -0.25);
    printer.add(slot);

    // Metallic Serrated Tear Bar along slot edge
    const tearBar = new THREE.Mesh(
      new THREE.BoxGeometry(2.42, 0.04, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xcbc7be, metalness: 0.96, roughness: 0.15 })
    );
    tearBar.position.set(0, 1.41, -0.16);
    printer.add(tearBar);

    // Tactile Molten-Orange Physical Print Button on Front-Right Top Deck
    const orangeBtn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.30, 0.18, 32),
      new THREE.MeshStandardMaterial({
        color: 0xff5500,
        emissive: 0x551400,
        emissiveIntensity: 0.45,
        metalness: 0.65,
        roughness: 0.24,
      })
    );
    orangeBtn.position.set(1.15, 1.46, 0.68);
    printer.add(orangeBtn);

    // Status LED Bar on front face
    const statusLed = new THREE.MeshBasicMaterial({ color: 0xff3300 });
    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.07, 0.04), statusLed);
    ledBar.position.set(-0.95, 1.15, 1.33);
    printer.add(ledBar);

    // ================= RECEIPT 1: WHITE OFFICIAL ¥145/MO BILL =================
    const billTex = makeCanvasTexture(768, 1024, (c, w, h) => {
      c.fillStyle = "#f4f2ec";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#0f172a";
      c.font = '900 44px "SF Mono", Menlo, monospace';
      c.textAlign = "center";
      c.fillText("OFFICIAL AI BILL", w / 2, 110);

      c.strokeStyle = "#94a3b8";
      c.lineWidth = 4;
      c.setLineDash([12, 10]);
      c.beginPath();
      c.moveTo(56, 155);
      c.lineTo(w - 56, 155);
      c.stroke();
      c.setLineDash([]);

      c.fillStyle = "#dc2626";
      c.font = '900 170px "SF Mono", Menlo, monospace';
      c.fillText("¥145", w / 2, 390);

      c.fillStyle = "#475569";
      c.font = '800 46px "SF Mono", Menlo, monospace';
      c.fillText("$19.99 / MONTH", w / 2, 480);

      c.fillStyle = "#fee2e2";
      c.fillRect(56, 560, w - 112, 260);
      c.strokeStyle = "#dc2626";
      c.lineWidth = 6;
      c.strokeRect(56, 560, w - 112, 260);

      c.fillStyle = "#dc2626";
      c.font = '900 44px "PingFang SC", sans-serif';
      c.fillText("✕ 必须绑海外国际卡", w / 2, 666);
      c.fillText("✕ 每月自动持续扣费", w / 2, 756);
    });
    disposables.push(billTex);

    const bill145 = new THREE.Mesh(
      new THREE.PlaneGeometry(2.15, 2.86),
      new THREE.MeshStandardMaterial({ map: billTex, roughness: 0.72, metalness: 0.05, side: THREE.DoubleSide })
    );
    bill145.position.set(0, 0.2, -0.24);
    printer.add(bill145);

    // ================= RECEIPT 2: PREMIUM BLACK + MOLTEN ORANGE ¥39 NATIVE PASS =================
    const passTex = makeCanvasTexture(768, 1024, (c, w, h) => {
      c.fillStyle = "#0a0908";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#ff5500";
      c.lineWidth = 14;
      c.strokeRect(18, 18, w - 36, h - 36);

      c.fillStyle = "#ff5500";
      c.fillRect(18, 18, w - 36, 134);
      c.fillStyle = "#080807";
      c.font = '900 50px "SF Mono", Menlo, monospace';
      c.textAlign = "center";
      c.fillText("BlameThem.shop", w / 2, 106);

      c.fillStyle = "#f3efe7";
      c.font = '900 66px "SF Mono", Menlo, monospace';
      c.fillText("GEMINI +", w / 2, 274);
      c.fillText("ANTIGRAVITY", w / 2, 356);

      c.fillStyle = "#ff5500";
      c.font = '900 200px "SF Mono", Menlo, monospace';
      c.fillText("¥39", w / 2, 600);

      c.fillStyle = "#ff5500";
      c.fillRect(64, 650, w - 128, 92);
      c.fillStyle = "#080807";
      c.font = '900 44px "PingFang SC", sans-serif';
      c.fillText("立省 ¥106+ · 省钱喝咖啡", w / 2, 714);

      c.fillStyle = "#f3efe7";
      c.font = '800 38px "PingFang SC", sans-serif';
      c.fillText("✓ 独立原生成品  ✓ 免国际卡", w / 2, 848);
      c.fillStyle = "#8c877d";
      c.font = '700 30px "SF Mono", Menlo, monospace';
      c.fillText("INSTANT DELIVERY · NATIVE FULL POWER", w / 2, 932);
    });
    disposables.push(passTex);

    const pass39 = new THREE.Mesh(
      new THREE.PlaneGeometry(2.15, 2.86),
      new THREE.MeshBasicMaterial({ map: passTex, side: THREE.DoubleSide })
    );
    pass39.position.set(0, 0.2, -0.24);
    pass39.visible = false;
    printer.add(pass39);

    // Studio Lighting
    scene.add(new THREE.AmbientLight(0x4a433d, 1.8));
    const key = new THREE.DirectionalLight(0xfff5ec, 2.6);
    key.position.set(5, 11, 9);
    scene.add(key);

    const wallWash = new THREE.PointLight(0xff5500, 34, 24);
    wallWash.position.set(0, 3.6, -4.0);
    scene.add(wallWash);

    refs.current = { bill145, pass39, orangeBtn, statusLed, wallWash };

    return () => {
      disposables.forEach((d) => d.dispose());
      bodyGeo.dispose();
    };
  }, []);

  const onFrame = useCallback((ctx: ThreeSceneContext, f: number, fpsVal: number) => {
    const r = refs.current;
    if (!r) return;
    const t = f / fpsVal;

    const dStart = TL.dissolveAt;
    const forgeAt = TL.forgeAt;

    // 1. White ¥145 bill feeds upward out of printer slot (0 -> dStart), then tears & flies away!
    const feed1 = easeOutExpo(f / Math.max(1, dStart - 12));
    const tearP = easeOutExpo((f - dStart) / 36);
    if (f < dStart) {
      r.bill145.visible = true;
      r.bill145.position.set(0, 1.25 + feed1 * 1.65, -0.24);
      r.bill145.rotation.set(-0.08, 0, 0);
    } else {
      r.bill145.visible = tearP < 0.96;
      r.bill145.position.set(-tearP * 4.5, 2.9 + tearP * 4.2, -0.24 + tearP * 2.2);
      r.bill145.rotation.set(-0.08 - tearP * 1.4, tearP * 0.8, tearP * 1.1);
    }

    // 2. Physical Orange Button presses down right before forgeAt!
    const pressPulse = Math.exp(-Math.pow((f - (forgeAt - 16)) / 7, 2));
    r.orangeBtn.position.y = 1.46 - pressPulse * 0.08;

    // 3. Black + Molten Orange ¥39 Native Pass feeds crisply upward out of printer slot!
    const feed2 = easeOutExpo((f - forgeAt) / 38);
    if (f >= forgeAt) {
      r.pass39.visible = true;
      r.pass39.position.set(0, 1.25 + feed2 * 1.72, -0.24);
      r.pass39.rotation.set(-0.06, 0, 0);
    } else {
      r.pass39.visible = false;
    }

    r.statusLed.color.setHex(f < forgeAt ? 0xff3300 : 0xff5500);
    r.wallWash.intensity = f < forgeAt ? 24 : 46;

    // 4. Camera: 3/4 printer overview -> zooms slightly to orange button press -> straight-on close-up on ¥39 ticket!
    const toBtnP = easeInOutCubic((f - (dStart + 10)) / 28);
    const toTicketP = easeInOutCubic((f - forgeAt) / 34);

    const pOverview = new THREE.Vector3(-1.4 + Math.sin(t * 0.8) * 0.3, 3.3, 7.6);
    const lOverview = new THREE.Vector3(0, 2.0, -0.2);

    const pBtn = new THREE.Vector3(1.8, 2.9, 4.8);
    const lBtn = new THREE.Vector3(0.7, 1.35, 0.3);

    const pTicket = new THREE.Vector3(Math.sin(t * 0.6) * 0.2, 2.95, 5.25);
    const lTicket = new THREE.Vector3(0, 2.95, -0.24);

    const camPos = new THREE.Vector3();
    const camLook = new THREE.Vector3();
    if (f < forgeAt) {
      camPos.lerpVectors(pOverview, pBtn, toBtnP);
      camLook.lerpVectors(lOverview, lBtn, toBtnP);
    } else {
      camPos.lerpVectors(pBtn, pTicket, toTicketP);
      camLook.lerpVectors(lBtn, lTicket, toTicketP);
    }

    ctx.camera.position.copy(camPos);
    ctx.camera.lookAt(camLook);
  }, []);

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <Audio src={staticFile("sfx-v23-forge.wav")} />
      <ThreeStage fov={42} background={0x0c0b0a} exposure={1.32} setup={setup} onFrame={onFrame} />
      <HudOverlay
        accentColor={ORANGE}
        outroAt={TL.outroAt}
        outroHeadline="SAME FULL POWER · ¥39"
        outroSub="Gemini + Antigravity 独立原生成品"
      />
    </AbsoluteFill>
  );
};
