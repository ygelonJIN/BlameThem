import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
import batch2 from "./batch2Timelines.json";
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

const INK = "#080807";
const PAPER = "#f3efe7";
const DIM = "#8c877d";
const RED = "#ff3300";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const TL = batch2.error;

const ERRORS = [
  { code: "ERR_REGION_403", title: "Not available in your region", sub: "当前所在地区无法使用此服务", top: 240, left: 48, rot: -2.2 },
  { code: "ERR_PHONE_VERIFY", title: "Phone verification failed", sub: "此号码无法用于验证，请更换", top: 430, left: 82, rot: 1.8 },
  { code: "ERR_RATE_429", title: "Too many requests", sub: "请求过于频繁，请稍后再试", top: 640, left: 54, rot: -1.4 },
  { code: "ERR_ACCOUNT_LOCK", title: "Account suspended", sub: "检测到异常环境，账号已受限", top: 850, left: 74, rot: 2.1 },
  { code: "ERR_RETRY_LOOP", title: "Something went wrong", sub: "折腾一晚上，原地打转", top: 1060, left: 56, rot: -1.6 },
];

export const BlameThemError: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const slashAt = TL.slashFrame;
  const cleanAt = TL.marks.clean.at;
  const outroAt = TL.marks.outro.at;

  const laserScale = interpolate(frame, [slashAt, slashAt + 10], [0, 1.4], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const laserOp = interpolate(frame, [slashAt - 2, slashAt, slashAt + 12, slashAt + 22], [0, 1, 1, 0], clamp);

  const splitProgress = interpolate(frame, [slashAt + 2, cleanAt + 8], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });

  const cleanPop = spring({
    frame: Math.max(0, frame - cleanAt),
    fps,
    config: { damping: 13, stiffness: 240, mass: 0.75 },
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
  });

  const alarmPulse = frame < slashAt ? 0.14 + 0.14 * Math.abs(Math.sin(frame * 0.35)) : 0.14;
  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        opacity: fadeOut,
        perspective: 1200,
      }}
    >
      <Audio src={staticFile("sfx-v6-error.wav")} />

      {/* Red alert pulse background */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 48% 44%, rgba(255,51,0,${alarmPulse}) 0%, transparent 66%)`,
        }}
      />

      {/* PHASE 1: Stacked system error popups */}
      {frame < cleanAt + 8 && (
        <AbsoluteFill>
          {ERRORS.map((err, i) => {
            const pf = TL.popupFrames[i] ?? i * 24;
            if (frame < pf) return null;
            const pop = spring({
              frame: frame - pf,
              fps,
              config: { damping: 12, stiffness: 320, mass: 0.6 },
            });
            const dir = i < 2 ? -1 : 1;
            const flyY = splitProgress * dir * 900;
            return (
              <div
                key={err.code}
                style={{
                  position: "absolute",
                  top: err.top,
                  left: err.left,
                  width: 820,
                  backgroundColor: "#140908",
                  border: `2.5px solid ${RED}`,
                  boxShadow: "0 18px 46px rgba(0,0,0,0.85), 0 0 28px rgba(255,51,0,0.35)",
                  transform: `translateY(${flyY}px) rotate(${err.rot}deg) scale(${interpolate(
                    pop,
                    [0, 1],
                    [0.72, 1]
                  )})`,
                  opacity: pop * (1 - splitProgress),
                }}
              >
                <div
                  style={{
                    padding: "10px 20px",
                    backgroundColor: RED,
                    color: INK,
                    fontFamily: FONT_MONO,
                    fontSize: 22,
                    fontWeight: 900,
                    display: "flex",
                    justifyContent: "space-between",
                  }}
                >
                  <span>⚠ {err.code}</span>
                  <span>✕</span>
                </div>
                <div style={{ padding: "18px 24px 22px" }}>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 32,
                      fontWeight: 900,
                      color: PAPER,
                      marginBottom: 8,
                    }}
                  >
                    {err.title}
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_SANS,
                      fontSize: 26,
                      fontWeight: 600,
                      color: "rgba(243,239,231,0.72)",
                    }}
                  >
                    {err.sub}
                  </div>
                </div>
              </div>
            );
          })}
        </AbsoluteFill>
      )}

      {/* Horizontal laser clearing all errors */}
      {laserOp > 0.01 && (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "48%",
            height: 14,
            backgroundColor: RED,
            boxShadow: `0 0 38px ${RED}, 0 0 80px #ffffff`,
            transform: `scaleX(${laserScale})`,
            opacity: laserOp,
            zIndex: 60,
          }}
        />
      )}

      {/* PHASE 2: Clean US Pass Card */}
      {frame >= cleanAt && frame < outroAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 150,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
          }}
        >
          <div
            style={{
              width: "100%",
              transform: `scale(${interpolate(cleanPop, [0, 1], [0.85, 1])}) translateY(${interpolate(
                cleanPop,
                [0, 1],
                [50, 0]
              )}px)`,
              opacity: cleanPop,
            }}
          >
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 64,
                fontWeight: 900,
                color: PAPER,
                marginBottom: 34,
                letterSpacing: "0.03em",
              }}
            >
              别折腾了，
              <span style={{ color: RED }}>换个干净的</span>
            </div>

            <div
              style={{
                backgroundColor: "#11110f",
                border: `3px solid ${RED}`,
                padding: "42px 38px",
                boxShadow: "0 28px 90px rgba(0,0,0,0.85), 0 0 50px rgba(255,51,0,0.28)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 28,
                }}
              >
                <span style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 900, color: PAPER }}>
                  🇺🇸 US · 原生干净
                </span>
                <span
                  style={{
                    padding: "6px 18px",
                    backgroundColor: "rgba(255,51,0,0.16)",
                    border: `1.5px solid ${RED}`,
                    fontFamily: FONT_MONO,
                    fontSize: 22,
                    fontWeight: 800,
                    color: RED,
                  }}
                >
                  READY
                </span>
              </div>

              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 30,
                  fontWeight: 700,
                  color: DIM,
                  marginBottom: 34,
                }}
              >
                GeminiPro · 4Argon · Antigravity
              </div>

              <div style={{ display: "flex", alignItems: "baseline", gap: 22 }}>
                <span
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 128,
                    fontWeight: 900,
                    color: RED,
                    lineHeight: 1,
                    textShadow: "0 0 40px rgba(255,51,0,0.5)",
                  }}
                >
                  ¥39
                </span>
                <span
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 40,
                    fontWeight: 900,
                    color: PAPER,
                  }}
                >
                  直接用
                </span>
              </div>
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 3: Outro */}
      {frame >= outroAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 150,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
            transform: `scale(${interpolate(outroPop, [0, 1], [0.9, 1])})`,
            opacity: outroPop,
          }}
        >
          <div style={{ textAlign: "center" }}>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 78,
                fontWeight: 900,
                color: PAPER,
                marginBottom: 26,
                letterSpacing: "0.06em",
              }}
            >
              懂的自己来
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "16px 38px",
                backgroundColor: RED,
                color: INK,
                fontFamily: FONT_MONO,
                fontSize: 48,
                fontWeight: 900,
                boxShadow: "0 0 48px rgba(255,51,0,0.6)",
              }}
            >
              BlameThem.shop
            </div>
            <div
              style={{
                marginTop: 28,
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 700,
                color: DIM,
                letterSpacing: "0.14em",
              }}
            >
              ¥39 · 原生干净 · 后果自负
            </div>
          </div>
        </AbsoluteFill>
      )}

      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: `${progressPct}%`,
          height: 6,
          backgroundColor: RED,
          zIndex: 95,
        }}
      />
      <BrandCornerBadge />
    </AbsoluteFill>
  );
};
