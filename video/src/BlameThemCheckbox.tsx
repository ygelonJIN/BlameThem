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

const TL = batch2.checkbox;

const TERMS = [
  { key: "c1" as const, idx: "01", text: "我知道自己要买什么" },
  { key: "c2" as const, idx: "02", text: "我知道售出不退" },
  { key: "c3" as const, idx: "03", text: "搞崩了别来找我" },
  { key: "c4" as const, idx: "04", text: "我自愿花 ¥39 后果自负", highlight: true },
];

export const BlameThemCheckbox: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const slashAt = TL.slashFrame;
  const outroAt = TL.marks.outro.at;

  const cardPop = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 210, mass: 0.85 },
  });

  // Laser cutting "不同意"
  const laserScale = interpolate(frame, [slashAt, slashAt + 12], [0, 1.35], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const laserOp = interpolate(frame, [slashAt - 4, slashAt, slashAt + 14, slashAt + 24], [0, 1, 1, 0], clamp);
  const rejectBlast = interpolate(frame, [slashAt + 2, slashAt + 22], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });

  // Stamp "已默认同意"
  const stampAt = slashAt + 18;
  const stampPop = spring({
    frame: Math.max(0, frame - stampAt),
    fps,
    config: { damping: 12, stiffness: 280, mass: 0.7 },
  });

  // Outro transition
  const showOutro = frame >= outroAt;
  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
  });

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
      <Audio src={staticFile("sfx-v5-checkbox.wav")} />

      {/* Ambient grid & crimson glow */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(243,239,231,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(243,239,231,0.035) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 46% 42%, rgba(255,51,0,${
            frame >= slashAt ? 0.22 : 0.12
          }) 0%, transparent 62%)`,
        }}
      />

      {/* PHASE 1: Forced checkbox agreement */}
      {!showOutro && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 155,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
          }}
        >
          <div
            style={{
              width: "100%",
              backgroundColor: "#10100e",
              border: "2px solid rgba(243,239,231,0.18)",
              boxShadow: "0 28px 80px rgba(0,0,0,0.78), 0 0 40px rgba(255,51,0,0.14)",
              transform: `scale(${interpolate(cardPop, [0, 1], [0.92, 1])}) translateY(${interpolate(
                cardPop,
                [0, 1],
                [40, 0]
              )}px)`,
              opacity: cardPop,
              position: "relative",
              overflow: "hidden",
            }}
          >
            {/* Header bar */}
            <div
              style={{
                padding: "22px 30px",
                borderBottom: "2px solid rgba(255,51,0,0.5)",
                backgroundColor: "rgba(255,51,0,0.1)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span
                style={{
                  fontFamily: FONT_SANS,
                  fontSize: 38,
                  fontWeight: 900,
                  color: PAPER,
                  letterSpacing: "0.04em",
                }}
              >
                买前确认书
              </span>
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 22,
                  fontWeight: 800,
                  color: RED,
                  letterSpacing: "0.1em",
                }}
              >
                MANDATORY
              </span>
            </div>

            {/* 4 Checkbox rows */}
            <div style={{ padding: "30px 30px 24px", display: "flex", flexDirection: "column", gap: 22 }}>
              {TERMS.map((item) => {
                const f0 = TL.marks[item.key].at;
                const checked = frame >= f0;
                const pop = spring({
                  frame: Math.max(0, frame - f0),
                  fps,
                  config: { damping: 12, stiffness: 320, mass: 0.6 },
                });
                const flash = interpolate(frame, [f0, f0 + 16], [1, 0], clamp);
                return (
                  <div
                    key={item.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 22,
                      padding: "22px 24px",
                      backgroundColor: checked
                        ? item.highlight
                          ? "rgba(255,51,0,0.16)"
                          : "rgba(243,239,231,0.06)"
                        : "rgba(243,239,231,0.02)",
                      border: `2px solid ${
                        checked
                          ? item.highlight
                            ? RED
                            : `rgba(255,51,0,${0.35 + flash * 0.6})`
                          : "rgba(243,239,231,0.12)"
                      }`,
                      transform: `scale(${checked ? interpolate(pop, [0, 1], [1.05, 1]) : 1})`,
                    }}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        flexShrink: 0,
                        border: `3px solid ${checked ? RED : "rgba(243,239,231,0.35)"}`,
                        backgroundColor: checked ? RED : "transparent",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxShadow: checked ? "0 0 22px rgba(255,51,0,0.65)" : "none",
                      }}
                    >
                      {checked && (
                        <span
                          style={{
                            fontFamily: FONT_MONO,
                            fontSize: 34,
                            fontWeight: 900,
                            color: INK,
                            transform: `scale(${pop})`,
                          }}
                        >
                          ✓
                        </span>
                      )}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div
                        style={{
                          fontFamily: FONT_MONO,
                          fontSize: 18,
                          color: checked ? RED : DIM,
                          letterSpacing: "0.14em",
                          marginBottom: 4,
                        }}
                      >
                        CLAUSE {item.idx}
                      </div>
                      <div
                        style={{
                          fontFamily: FONT_SANS,
                          fontSize: 36,
                          fontWeight: 900,
                          color: checked ? PAPER : "rgba(243,239,231,0.38)",
                          lineHeight: 1.2,
                        }}
                      >
                        {item.text}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Action buttons row */}
            <div
              style={{
                padding: "10px 30px 32px",
                display: "flex",
                gap: 20,
                position: "relative",
              }}
            >
              {/* "不同意" button gets lasered & blasted away */}
              {rejectBlast < 0.99 && (
                <div
                  style={{
                    flex: 1,
                    padding: "24px 0",
                    textAlign: "center",
                    border: "2px solid rgba(243,239,231,0.28)",
                    backgroundColor: "rgba(243,239,231,0.06)",
                    fontFamily: FONT_SANS,
                    fontSize: 34,
                    fontWeight: 800,
                    color: DIM,
                    opacity: 1 - rejectBlast,
                    transform: `translate(${-rejectBlast * 180}px, ${rejectBlast * 90}px) rotate(${
                      -rejectBlast * 28
                    }deg) scale(${1 - rejectBlast * 0.4})`,
                    position: "relative",
                  }}
                >
                  不同意
                  {/* Diagonal laser slash across button */}
                  {laserOp > 0.01 && (
                    <div
                      style={{
                        position: "absolute",
                        left: "-20%",
                        right: "-20%",
                        top: "50%",
                        height: 10,
                        backgroundColor: RED,
                        boxShadow: `0 0 28px ${RED}, 0 0 60px #fff`,
                        transform: `translateY(-50%) rotate(-18deg) scaleX(${laserScale})`,
                        opacity: laserOp,
                      }}
                    />
                  )}
                </div>
              )}

              {/* "同意并继续" button */}
              <div
                style={{
                  flex: rejectBlast >= 0.99 ? 2 : 1.3,
                  padding: "24px 0",
                  textAlign: "center",
                  backgroundColor: RED,
                  color: INK,
                  fontFamily: FONT_SANS,
                  fontSize: 36,
                  fontWeight: 900,
                  letterSpacing: "0.06em",
                  boxShadow: "0 0 36px rgba(255,51,0,0.55)",
                }}
              >
                同意 · 去下单 ¥39
              </div>
            </div>

            {/* Stamp overlay after slash */}
            {frame >= stampAt && (
              <div
                style={{
                  position: "absolute",
                  top: "44%",
                  left: "50%",
                  transform: `translate(-50%, -50%) rotate(-12deg) scale(${interpolate(
                    stampPop,
                    [0, 1],
                    [2.4, 1]
                  )})`,
                  opacity: stampPop,
                  padding: "18px 42px",
                  border: `7px solid ${RED}`,
                  backgroundColor: "rgba(8,8,7,0.92)",
                  boxShadow: "0 0 50px rgba(255,51,0,0.55)",
                }}
              >
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 58,
                    fontWeight: 900,
                    color: RED,
                    letterSpacing: "0.1em",
                    whiteSpace: "nowrap",
                  }}
                >
                  已默认同意
                </div>
              </div>
            )}
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 2: Clean Brand Outro */}
      {showOutro && (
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
                letterSpacing: "0.06em",
                marginBottom: 24,
              }}
            >
              想好了再进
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
                letterSpacing: "0.02em",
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
              ¥39 · 售出不退 · 后果自负
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* Progress bar */}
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
