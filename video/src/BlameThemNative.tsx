import React from "react";
import {
  AbsoluteFill,
  Audio,
  Easing,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import batch3Timelines from "./batch3Timelines.json";

const TL = batch3Timelines.native as {
  durationInFrames: number;
  crushFrame: number;
  nativeFullFrame: number;
  specsFrame: number;
  outroFrame: number;
  items: Record<string, { startFrame: number; endFrame: number; startSec: number; durSec: number }>;
};

const INK = "#080807";
const INK_2 = "#141311";
const PAPER = "#f3efe7";
const DIM = "#8c877d";
const RED = "#ff3300";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO =
  '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const NATIVE_STACK = [
  { name: "Gemini Pro", tag: "原版满血直出", sub: "原生美区独享 · 无中转抽水" },
  { name: "4Argon / Opus", tag: "零降智满配", sub: "不拼车 · 不排队 · 稳定高频" },
  { name: "Antigravity", tag: "24H 自动秒发", sub: "买断即走 · 随意处置" },
];

export const BlameThemNative: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const crushFrame = TL.crushFrame;
  const specsFrame = TL.specsFrame;
  const outroFrame = TL.outroFrame;

  // Split-screen crush: divider moves from 48% up to 0% pushing laggy proxy off screen!
  const crushP = interpolate(frame, [crushFrame, crushFrame + 18], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });
  const topHeightPct = interpolate(crushP, [0, 1], [48, 0]);

  // Live benchmark telemetry counters (always moving every frame!)
  const lagTok = Math.max(1, Math.round(4 - (frame % 30) * 0.08));
  const nativeTok = Math.min(188, Math.round(92 + frame * 1.4));
  const spinDeg = (frame * 6) % 360;

  const fullSpring = spring({
    frame: Math.max(0, frame - TL.nativeFullFrame),
    fps,
    config: { damping: 13, stiffness: 280 },
  });
  const outroP = spring({
    frame: Math.max(0, frame - outroFrame),
    fps,
    config: { damping: 14, stiffness: 260 },
  });

  return (
    <AbsoluteFill style={{ backgroundColor: INK, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v14-native.wav")} />

      {/* ==================== SCENE 1 & 2: LIVE SPLIT-SCREEN BENCHMARK -> CRUSH ==================== */}
      {frame < specsFrame + 6 && (
        <AbsoluteFill style={{ flexDirection: "column" }}>
          {/* TOP HALF: LAGGY PROXY / SHELL (gets crushed upward) */}
          {topHeightPct > 0.5 && (
            <div
              style={{
                height: `${topHeightPct}%`,
                backgroundColor: "#1a1414",
                padding: "96px 64px 40px 64px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                overflow: "hidden",
                position: "relative",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 800, color: RED }}>
                  × 中转拼车 / 套壳站
                </span>
                <span style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 900, color: RED }}>
                  {lagTok} tok/s
                </span>
              </div>

              {/* Lagging spinner + error flash */}
              <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
                <div
                  style={{
                    width: 84,
                    height: 84,
                    borderRadius: "50%",
                    border: "8px solid rgba(255,51,0,0.2)",
                    borderTopColor: RED,
                    transform: `rotate(${spinDeg}deg)`,
                    flexShrink: 0,
                  }}
                />
                <div>
                  <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 66, color: "rgba(243,239,231,0.55)" }}>
                    限流 · 降智 · 跑路
                  </div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 28, color: RED, marginTop: 10 }}>
                    ERROR 429: QUEUEING... (99%)
                  </div>
                </div>
              </div>

              {/* Crashing speed bar */}
              <div style={{ width: "100%", height: 14, backgroundColor: "rgba(255,255,255,0.08)" }}>
                <div style={{ width: `${8 + (frame % 12)}%`, height: "100%", backgroundColor: RED }} />
              </div>
            </div>
          )}

          {/* LASER DIVIDER BEAM */}
          {topHeightPct > 0.5 && (
            <div
              style={{
                height: 8,
                backgroundColor: "#ffffff",
                boxShadow: `0 0 32px ${RED}, 0 0 70px ${RED}`,
                zIndex: 10,
              }}
            />
          )}

          {/* BOTTOM HALF: NATIVE DIRECT (expands to 100%) */}
          <div
            style={{
              flex: 1,
              backgroundColor: INK,
              padding: "56px 64px 340px 64px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 32,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 30, fontWeight: 900, color: PAPER }}>
                ✓ NATIVE DIRECT // 原生直连
              </span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 48, fontWeight: 900, color: RED }}>
                {nativeTok} tok/s
              </span>
            </div>

            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: crushP > 0.3 ? 118 : 82,
                lineHeight: 1.08,
                color: PAPER,
                transform: `scale(${crushP > 0.3 ? interpolate(fullSpring, [0, 1], [1.22, 1]) : 1})`,
              }}
            >
              直接切
              <span style={{ color: RED }}>原生独享环境</span>
            </div>

            {/* Full-speed glowing progress bar */}
            <div style={{ width: "100%", height: 16, backgroundColor: "rgba(243,239,231,0.12)" }}>
              <div
                style={{
                  width: `${Math.min(100, 45 + frame * 0.9)}%`,
                  height: "100%",
                  backgroundColor: PAPER,
                  boxShadow: "0 0 24px rgba(243,239,231,0.65)",
                }}
              />
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 3: FULL NATIVE STACK CARDS ==================== */}
      {frame >= specsFrame && frame < outroFrame + 4 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            padding: "160px 64px 340px 64px",
            justifyContent: "center",
            gap: 28,
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 800, color: RED, letterSpacing: "0.2em", marginBottom: 10 }}>
            FULL NATIVE STACK // 不拼车 · 不降智
          </div>
          {NATIVE_STACK.map((item, idx) => {
            const p = spring({
              frame: Math.max(0, frame - (specsFrame + idx * 7)),
              fps,
              config: { damping: 13, stiffness: 300 },
            });
            return (
              <div
                key={item.name}
                style={{
                  border: `3px solid ${idx === 0 ? RED : "rgba(243,239,231,0.28)"}`,
                  backgroundColor: idx === 0 ? "rgba(255,51,0,0.12)" : INK_2,
                  padding: "36px 40px",
                  transform: `translateX(${interpolate(p, [0, 1], [idx % 2 === 0 ? -150 : 150, 0])}px)`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 54, color: PAPER }}>
                    {item.name}
                  </span>
                  <span style={{ backgroundColor: RED, color: INK, padding: "6px 16px", fontFamily: FONT_SANS, fontWeight: 900, fontSize: 28 }}>
                    {item.tag}
                  </span>
                </div>
                <div style={{ fontFamily: FONT_SANS, fontSize: 32, color: DIM, marginTop: 14 }}>
                  {item.sub}
                </div>
              </div>
            );
          })}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 4: OUTRO ==================== */}
      {frame >= outroFrame && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 80px 220px 80px",
          }}
        >
          <div
            style={{
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 78,
              color: PAPER,
              textAlign: "center",
              transform: `translateY(${interpolate(outroP, [0, 1], [40, 0])}px)`,
            }}
          >
            用过原生，就回不去了
          </div>
          <div style={{ marginTop: 42, width: 130, height: 5, backgroundColor: RED }} />
          <div style={{ marginTop: 42, fontFamily: FONT_MONO, fontSize: 80, fontWeight: 900, color: PAPER }}>
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
