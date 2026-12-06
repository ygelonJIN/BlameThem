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

const TL = batch3.native;

const BAD_LOGS = [
  { code: "ERR 502", title: "中转站限流排队", desc: "高峰期转圈 30 秒吐不出一行" },
  { code: "DOWNGRADE", title: "多人共享暗中降智", desc: "花旗舰的钱，背后给你切廉价模型" },
  { code: "404 GONE", title: "用两天直接跑路失联", desc: "余额清零，群已解散" },
];

export const BlameThemNative: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const slashAt = TL.slashFrame;
  const goodAt = TL.marks.good.at;
  const outroAt = TL.marks.outro.at;
  const badStart = TL.marks.bad.at;
  const badDur = Math.max(1, TL.marks.bad.end - badStart);

  const laserScale = interpolate(frame, [slashAt, slashAt + 12], [0, 1.15], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const laserOpacity = interpolate(frame, [slashAt - 1, slashAt + 5, slashAt + 24], [0, 1, 0], clamp);
  const badFade = interpolate(frame, [slashAt + 3, slashAt + 22], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });

  const goodPop = spring({
    frame: Math.max(0, frame - goodAt),
    fps,
    config: { damping: 13, stiffness: 250, mass: 0.72 },
  });
  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 240, mass: 0.75 },
  });

  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v14-native.wav")} />

      {/* PHASE 2: Native Clean Solo Environment */}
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
                "radial-gradient(circle at 46% 45%, rgba(255,51,0,0.24) 0%, transparent 62%)",
            }}
          />

          <div style={{ zIndex: 10 }}>
            <div
              style={{
                display: "inline-block",
                padding: "8px 20px",
                backgroundColor: RED,
                color: INK,
                fontFamily: FONT_MONO,
                fontSize: 26,
                fontWeight: 900,
                letterSpacing: "0.1em",
                marginBottom: 26,
                opacity: goodPop,
              }}
            >
              US NATIVE // 独享原生直出
            </div>

            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 78,
                fontWeight: 900,
                color: PAPER,
                lineHeight: 1.18,
                marginBottom: 38,
                opacity: goodPop,
                transform: `translateY(${interpolate(goodPop, [0, 1], [28, 0])}px)`,
              }}
            >
              别交套壳智商税了
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 18,
                padding: "28px 30px",
                backgroundColor: "#121211",
                border: "2px solid rgba(243,239,231,0.14)",
                borderLeft: `6px solid ${GREEN}`,
                marginBottom: 42,
                opacity: goodPop,
              }}
            >
              {[
                "原生美区独享 · 不拼车不降智",
                "GeminiPro / 4Argon / Antigravity 全套直连",
                "一口价买断 · 自动秒发 · 干净省心",
              ].map((line, i) => (
                <div
                  key={i}
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 34,
                    fontWeight: 800,
                    color: PAPER,
                    display: "flex",
                    alignItems: "center",
                    gap: 16,
                  }}
                >
                  <span style={{ color: GREEN, fontFamily: FONT_MONO, fontWeight: 900 }}>✓</span>
                  <span>{line}</span>
                </div>
              ))}
            </div>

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
                    fontSize: 80,
                    fontWeight: 900,
                    color: RED,
                    marginBottom: 26,
                    textShadow: "0 0 38px rgba(255,51,0,0.48)",
                  }}
                >
                  ¥39 一步到位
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

      {/* PHASE 1: Wrapper / Proxy Chaos */}
      {frame < slashAt + 24 && (
        <AbsoluteFill
          style={{
            backgroundColor: "#0e0b0a",
            paddingTop: 180,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
            justifyContent: "center",
            opacity: 1 - badFade,
            transform: `scale(${1 + badFade * 0.1})`,
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 26,
              fontWeight: 800,
              color: RED,
              letterSpacing: "0.14em",
              marginBottom: 14,
            }}
          >
            WRAPPER / PROXY // 还在忍这些？
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontSize: 62,
              fontWeight: 900,
              color: PAPER,
              lineHeight: 1.2,
              marginBottom: 36,
            }}
          >
            套壳中转的日常
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            {BAD_LOGS.map((item, idx) => {
              const showAt = badStart + Math.round((badDur * idx) / 3.2);
              if (frame < showAt) return null;
              const pop = spring({
                frame: frame - showAt,
                fps,
                config: { damping: 13, stiffness: 280, mass: 0.65 },
              });
              return (
                <div
                  key={item.code}
                  style={{
                    padding: "26px 30px",
                    backgroundColor: "rgba(255,51,0,0.09)",
                    border: `2px solid rgba(255,51,0,0.65)`,
                    transform: `translateX(${interpolate(pop, [0, 1], [-40, 0])}px)`,
                    opacity: pop,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      marginBottom: 10,
                    }}
                  >
                    <span
                      style={{
                        padding: "4px 12px",
                        backgroundColor: RED,
                        color: INK,
                        fontFamily: FONT_MONO,
                        fontSize: 22,
                        fontWeight: 900,
                      }}
                    >
                      {item.code}
                    </span>
                    <span
                      style={{
                        fontFamily: FONT_SANS,
                        fontSize: 40,
                        fontWeight: 900,
                        color: PAPER,
                      }}
                    >
                      {item.title}
                    </span>
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_SANS,
                      fontSize: 29,
                      fontWeight: 600,
                      color: DIM,
                    }}
                  >
                    {item.desc}
                  </div>
                </div>
              );
            })}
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
            top: "48%",
            height: 16,
            transform: `translateY(-50%) rotate(-16deg) scaleX(${laserScale})`,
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
