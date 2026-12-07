import React, { useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { useCurrentFrame, useVideoConfig } from "remotion";

export interface ThreeSceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  envMap: THREE.Texture;
}

export interface ThreeStageProps {
  fov?: number;
  background?: number;
  exposure?: number;
  setup: (ctx: ThreeSceneContext) => () => void;
  onFrame: (ctx: ThreeSceneContext, frame: number, fps: number, durationInFrames: number) => void;
}

/**
 * Procedural dark studio environment map for crisp PBR reflections on
 * brushed titanium, obsidian, and refractive glass — 100% offline.
 */
function buildStudioEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x050608);

  // Soft overhead strip light (cool white)
  const topStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.4, 3.8), side: THREE.DoubleSide })
  );
  topStrip.position.set(0, 8, 2);
  topStrip.rotation.x = Math.PI / 2;
  envScene.add(topStrip);

  // Left rim light (electric cyan-blue)
  const leftRim = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 16),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.8, 3.8), side: THREE.DoubleSide })
  );
  leftRim.position.set(-10, 1, 2);
  leftRim.rotation.y = Math.PI / 2;
  envScene.add(leftRim);

  // Right rim light (BlameThem crimson-orange)
  const rightRim = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 16),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.8, 0.7, 0.35), side: THREE.DoubleSide })
  );
  rightRim.position.set(10, -1, 1);
  rightRim.rotation.y = -Math.PI / 2;
  envScene.add(rightRim);

  // Subtle floor bounce
  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 20),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.28, 0.35), side: THREE.DoubleSide })
  );
  floorBounce.position.set(0, -8, 0);
  floorBounce.rotation.x = -Math.PI / 2;
  envScene.add(floorBounce);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

/**
 * Deterministic Three.js stage synced strictly to Remotion's useCurrentFrame().
 */
export const ThreeStage: React.FC<ThreeStageProps> = ({
  fov = 42,
  background = 0x050507,
  exposure = 1.25,
  setup,
  onFrame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<ThreeSceneContext | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const frame = useCurrentFrame();
  const { width, height, fps, durationInFrames } = useVideoConfig();

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(background);

    const envMap = buildStudioEnvMap(renderer);
    scene.environment = envMap;

    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 200);
    camera.position.set(0, 0, 10);

    const ctx: ThreeSceneContext = {
      scene,
      camera,
      renderer,
      width,
      height,
      envMap,
    };
    ctxRef.current = ctx;
    cleanupRef.current = setup(ctx);

    return () => {
      if (cleanupRef.current) cleanupRef.current();
      envMap.dispose();
      renderer.dispose();
      ctxRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height]);

  useLayoutEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    onFrame(ctx, frame, fps, durationInFrames);
    ctx.renderer.render(ctx.scene, ctx.camera);
  }, [frame, fps, durationInFrames, onFrame]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        display: "block",
      }}
    />
  );
};

/**
 * Generate a crisp high-DPI CanvasTexture for 3D plaques, metallic cards, and obsidian gates.
 */
export function makeCanvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural brushed-titanium roughness/bump texture.
 */
export function makeBrushedMetalTexture(w = 512, h = 512): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#888888";
  ctx.fillRect(0, 0, w, h);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < h; y++) {
    const v = Math.floor(110 + rand() * 52);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, w, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}
