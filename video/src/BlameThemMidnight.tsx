import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
import batch3 from "./batch3Timelines.json";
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
const GREEN = "#22d37a";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const TL = batch3.midnight;

export const BlameThemMidnight: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const slashAt = TL.slashFrame;
  const slashVoiceAt = TL.marks.slash.at;
  const outroAt = TL.marks.outro.at;

  const isCrashed = frame < slashAt + 8;

  // Diagonal laser slash
  const laserScale = interpolate(frame, [slashAt, slashAt + 12], [0, 1.15], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const laserOpacity = interpolate(frame, [slashAt - 1, slashAt + 5, slashAt + 24], [0, 1, 0], clamp);

  const crashSplit = interpolate(frame, [slashAt + 3, slashAt + 24], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });

  const cleanPop = spring({
    frame: Math.max(0, frame - slashVoiceAt),
    fps,
    config: { damping: 14, stiffness: 240, mass: 0.75 },
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 250, mass: 0.72 },
  });

  const blink = Math.floor(frame / 10) % 2 === 0;
  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v11-midnight.wav")} />

      {/* PHASE 2: Clean Pro Environment & Outro */}
      {frame >= slashAt + 2 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            paddingTop: 185,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
            justifyContent: "center",
          }}
        >
          <AbsoluteFill
            style={{
              background:
                "radial-gradient(circle at 46% 42%, rgba(255,51,0,0.22) 0%, transparent 62%)",
            }}
          />

          <div style={{ zIndex: 10 }}>
            {/* Status header */}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 14,
                padding: "10px 22px",
                border: `2px solid ${GREEN}`,
                backgroundColor: "rgba(34,211,122,0.12)",
                fontFamily: FONT_MONO,
                fontSize: 26,
                fontWeight: 800,
                color: GREEN,
                marginBottom: 34,
                opacity: cleanPop,
                transform: `translateY(${interpolate(cleanPop, [0, 1], [24, 0])}px)`,
              }}
            >
              <span>●</span>
              <span>US NATIVE PRO · BUILD PASSED 0.4s</span>
            </div>

            {/* Punchline */}
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 64,
                fontWeight: 900,
                lineHeight: 1.28,
                color: PAPER,
                marginBottom: 42,
                opacity: cleanPop,
                transform: `translateY(${interpolate(cleanPop, [0, 1], [32, 0])}px)`,
              }}
            >
              关键时刻掉链子，
              <br />
              省那点钱够你熬几个通宵？
            </div>

            {/* Clean terminal strip */}
            <div
              style={{
                padding: "26px 30px",
                backgroundColor: "#111110",
                borderLeft: `6px solid ${RED}`,
                borderTop: "1px solid rgba(243,239,231,0.12)",
                borderRight: "1px solid rgba(243,239,231,0.12)",
                borderBottom: "1px solid rgba(243,239,231,0.12)",
                fontFamily: FONT_MONO,
                fontSize: 27,
                lineHeight: 1.65,
                color: PAPER,
                marginBottom: 44,
                opacity: cleanPop,
              }}
            >
              <div style={{ color: DIM }}>$ switch --env us-clean-pro</div>
              <div>
                <span style={{ color: GREEN }}>✓</span> GeminiPro / 4Argon / Antigravity{" "}
                <span style={{ color: GREEN }}>READY</span>
              </div>
              <div>
                <span style={{ color: GREEN }}>✓</span> 满血上下文 · 0 降智 · 不断电
              </div>
            </div>

            {/* Outro price & domain */}
            {frame >= outroAt - 4 && (
              <div
                style={{
                  transform: `scale(${interpolate(outroPop, [0, 1], [0.85, 1])})`,
                  opacity: outroPop,
                }}
              >
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 84,
                    fontWeight: 900,
                    color: RED,
                    marginBottom: 28,
                    textShadow: "0 0 38px rgba(255,51,0,0.48)",
                  }}
                >
                  ¥39 买个不断电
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
                    boxShadow: "0 0 46px rgba(255,51,0,0.58)",
                  }}
                >
                  BlameThem.shop
                </div>
              </div>
            )}
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 1: 03:14 AM Rate Limit Crash */}
      {frame < slashAt + 26 && (
        <AbsoluteFill
          style={{
            backgroundColor: "#0b0706",
            paddingTop: 185,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
            justifyContent: "center",
            opacity: 1 - crashSplit,
            transform: `scale(${1 + crashSplit * 0.1})`,
          }}
        >
          {/* Red warning glow */}
          <AbsoluteFill
            style={{
              background: blink
                ? "radial-gradient(circle at 50% 45%, rgba(255,51,0,0.22) 0%, transparent 65%)"
                : "radial-gradient(circle at 50% 45%, rgba(255,51,0,0.10) 0%, transparent 65%)",
            }}
          />

          <div style={{ zIndex: 10 }}>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 112,
                fontWeight: 900,
                color: PAPER,
                letterSpacing: "-0.02em",
                lineHeight: 1,
                marginBottom: 18,
              }}
            >
              03:14 <span style={{ fontSize: 44, color: RED }}>AM</span>
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 46,
                fontWeight: 900,
                color: DIM,
                marginBottom: 42,
              }}
            >
              线上紧急改 Bug，还差最后 10 行……
            </div>

            {/* Rate Limit Error Box */}
            <div
              style={{
                padding: "36px 34px",
                backgroundColor: "rgba(255,51,0,0.12)",
                border: `3px solid ${RED}`,
                boxShadow: "0 18px 50px rgba(255,51,0,0.28)",
              }}
            >
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 30,
                  fontWeight: 900,
                  color: RED,
                  marginBottom: 16,
                  letterSpacing: "0.06em",
                }}
              >
                [ERROR 429] RATE_LIMIT_EXCEEDED
              </div>
              <div
                style={{
                  fontFamily: FONT_SANS,
                  fontSize: 54,
                  fontWeight: 900,
                  color: PAPER,
                  lineHeight: 1.25,
                  marginBottom: 22,
                }}
              >
                今日免费额度已耗尽
              </div>
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 28,
                  fontWeight: 700,
                  color: "#ffb4a1",
                }}
              >
                请等待 04:00:00 后重试 {isCrashed && blink ? "█" : " "}
              </div>
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* Diagonal Crimson Laser Slash */}
      {laserOpacity > 0 && (
        <div
          style={{
            position: "absolute",
            left: -200,
            right: -200,
            top: "46%",
            height: 16,
            transform: `translateY(-50%) rotate(-18deg) scaleX(${laserScale})`,
            opacity: laserOpacity,
            background:
              "linear-gradient(90deg, transparent 0%, #ff3300 14%, #ffffff 50%, #ff3300 86%, transparent 100%)",
            boxShadow: "0 0 46px #ff3300, 0 0 110px rgba(255,51,0,0.95)",
            zIndex: 85,
          }}
        />
      )}

      <BrandCornerBadge />
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 6,
          width: `${progressPct}%`,
          backgroundColor: RED,
          zIndex: 95,
        }}
      />
    </AbsoluteFill>
  );
};
