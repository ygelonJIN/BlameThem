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
const SURFACE = "#131312";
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

const TL = batch3.quiz;

const QUESTIONS = [
  {
    key: "q1" as const,
    num: "Q1",
    q: "拿到第一天会乱改密码资料吗？",
    bad: "A. 立刻全改（直接劝退）",
    good: "B. 先看教程稳 7 天",
  },
  {
    key: "q2" as const,
    num: "Q2",
    q: "自己搞崩了会找客服哭诉吗？",
    bad: "A. 找客服退钱（没客服，快跑）",
    good: "B. 自己扛，不扯皮",
  },
  {
    key: "q3" as const,
    num: "Q3",
    q: "能接受 ¥39 买断不退、后果自负吗？",
    bad: "A. 我要永久质保（劝退）",
    good: "B. 懂规矩，后果自负",
  },
];

export const BlameThemQuiz: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const laserAt = TL.laserFrame;
  const outroAt = TL.marks.outro.at;

  const sliceScale = interpolate(frame, [laserAt, laserAt + 12], [0, 1.08], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOpacity = interpolate(frame, [laserAt - 1, laserAt + 5, laserAt + 22], [0, 1, 0], clamp);
  const splitOut = interpolate(frame, [laserAt + 4, laserAt + 24], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 230, mass: 0.78 },
  });

  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v13-quiz.wav")} />

      {/* FINALE REVEAL */}
      {frame >= laserAt - 2 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 150,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
          }}
        >
          <AbsoluteFill
            style={{
              background:
                "radial-gradient(circle at 46% 45%, rgba(255,51,0,0.26) 0%, transparent 62%)",
            }}
          />
          <div
            style={{
              textAlign: "center",
              transform: `scale(${interpolate(outroPop, [0, 1], [0.84, 1])})`,
              opacity: outroPop,
              zIndex: 10,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 28,
                fontWeight: 800,
                letterSpacing: "0.18em",
                color: RED,
                marginBottom: 24,
              }}
            >
              RESULT // 3/3 PASSED
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 84,
                fontWeight: 900,
                color: PAPER,
                lineHeight: 1.2,
                marginBottom: 16,
              }}
            >
              全过算你入门
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 52,
                fontWeight: 900,
                color: RED,
                lineHeight: 1.3,
                marginBottom: 44,
              }}
            >
              评论区报一下：你第几题劝退的？
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "16px 40px",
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
        </AbsoluteFill>
      )}

      {/* QUIZ SHEET LAYER */}
      {frame < laserAt + 28 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            paddingTop: 174,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
            opacity: 1 - splitOut,
            transform: `scale(${1 + splitOut * 0.1})`,
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 26,
              fontWeight: 800,
              color: RED,
              letterSpacing: "0.16em",
              marginBottom: 12,
            }}
          >
            ENTRANCE EXAM // 3 秒劝退测试
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontSize: 62,
              fontWeight: 900,
              color: PAPER,
              lineHeight: 1.18,
              marginBottom: 36,
            }}
          >
            测测你<span style={{ color: RED }}>配不配进门</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            {QUESTIONS.map((item) => {
              const m = TL.marks[item.key];
              if (frame < m.at) return null;
              const verdictAt = Math.round(m.at + (m.end - m.at) * 0.55);
              const decided = frame >= verdictAt;

              const pop = spring({
                frame: frame - m.at,
                fps,
                config: { damping: 14, stiffness: 270, mass: 0.7 },
              });
              const checkPop = spring({
                frame: Math.max(0, frame - verdictAt),
                fps,
                config: { damping: 11, stiffness: 320, mass: 0.6 },
              });

              return (
                <div
                  key={item.key}
                  style={{
                    padding: "24px 28px",
                    backgroundColor: SURFACE,
                    border: decided
                      ? `2px solid ${RED}`
                      : "2px solid rgba(243,239,231,0.16)",
                    transform: `translateY(${interpolate(pop, [0, 1], [34, 0])}px)`,
                    opacity: pop,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 14,
                      marginBottom: 16,
                    }}
                  >
                    <span
                      style={{
                        padding: "4px 14px",
                        backgroundColor: RED,
                        color: INK,
                        fontFamily: FONT_MONO,
                        fontSize: 26,
                        fontWeight: 900,
                      }}
                    >
                      {item.num}
                    </span>
                    <span
                      style={{
                        fontFamily: FONT_SANS,
                        fontSize: 36,
                        fontWeight: 900,
                        color: PAPER,
                      }}
                    >
                      {item.q}
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div
                      style={{
                        padding: "12px 18px",
                        backgroundColor: decided ? "rgba(255,51,0,0.12)" : "rgba(243,239,231,0.04)",
                        border: decided
                          ? `1px solid ${RED}`
                          : "1px solid rgba(243,239,231,0.1)",
                        fontFamily: FONT_SANS,
                        fontSize: 30,
                        fontWeight: 700,
                        color: decided ? RED : DIM,
                        textDecoration: decided ? "line-through" : "none",
                      }}
                    >
                      {decided ? "✕ " : "○ "}
                      {item.bad}
                    </div>
                    <div
                      style={{
                        padding: "12px 18px",
                        backgroundColor: decided ? "rgba(34,211,122,0.14)" : "rgba(243,239,231,0.04)",
                        border: decided
                          ? `2px solid ${GREEN}`
                          : "1px solid rgba(243,239,231,0.1)",
                        fontFamily: FONT_SANS,
                        fontSize: 32,
                        fontWeight: 900,
                        color: decided ? PAPER : DIM,
                        transform: decided
                          ? `scale(${interpolate(checkPop, [0, 1], [0.96, 1])})`
                          : "none",
                      }}
                    >
                      <span style={{ color: decided ? GREEN : DIM }}>
                        {decided ? "✓ " : "○ "}
                      </span>
                      {item.good}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </AbsoluteFill>
      )}

      {/* Horizontal Crimson Laser */}
      {sliceOpacity > 0 && (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "50%",
            height: 12,
            transform: `translateY(-50%) scaleX(${sliceScale})`,
            opacity: sliceOpacity,
            background:
              "linear-gradient(90deg, transparent 0%, #ff3300 12%, #ffffff 50%, #ff3300 88%, transparent 100%)",
            boxShadow: "0 0 40px #ff3300, 0 0 100px rgba(255,51,0,0.9)",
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
