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
const SURFACE = "#121211";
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

const TL = batch3.rival;

const MESSAGES = [
  { key: "m1" as const, side: "rival" as const, text: "你卖 ¥39 是不是有病？" },
  { key: "m2" as const, side: "seller" as const, text: "哦。" },
  { key: "m3" as const, side: "rival" as const, text: "外面都卖一百多，你把行情全砸穿了！" },
  { key: "m4" as const, side: "seller" as const, text: "那你可以从我这进货，再去卖一百多。" },
  { key: "m5" as const, side: "rival" as const, text: "……行吧，网址发我。" },
];

export const BlameThemRival: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const laserAt = TL.laserFrame;
  const outroAt = TL.marks.outro.at;

  const sliceScale = interpolate(frame, [laserAt, laserAt + 12], [0, 1.08], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOpacity = interpolate(frame, [laserAt - 1, laserAt + 5, laserAt + 24], [0, 1, 0], clamp);
  const splitOut = interpolate(frame, [laserAt + 5, laserAt + 28], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });
  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 230, mass: 0.78 },
  });

  // Rival "typing..." hesitation between m4 end and m5 start
  const m4End = TL.marks.m4.end;
  const m5At = TL.marks.m5.at;
  const rivalHesitating = frame >= m4End + 4 && frame < m5At;

  // Smooth upward scroll when m4/m5 arrive
  const shiftY = interpolate(frame, [TL.marks.m3.at, TL.marks.m4.at, m5At], [0, 60, 175], clamp);

  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v10-rival.wav")} />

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
          <div
            style={{
              position: "absolute",
              width: 820,
              height: 820,
              borderRadius: "50%",
              background: "radial-gradient(circle, rgba(255,51,0,0.28) 0%, transparent 65%)",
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
              RESELL ALLOWED // NO MIDDLEMAN
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 96,
                lineHeight: 1.15,
                color: PAPER,
              }}
            >
              ¥39 随便转手
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 96,
                lineHeight: 1.15,
                color: RED,
                marginBottom: 46,
                textShadow: "0 0 40px rgba(255,51,0,0.45)",
              }}
            >
              懂的自己来。
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "18px 42px",
                border: `2px solid ${RED}`,
                backgroundColor: "rgba(255,51,0,0.14)",
                fontFamily: FONT_MONO,
                fontSize: 52,
                fontWeight: 900,
                color: PAPER,
                boxShadow: "0 0 42px rgba(255,51,0,0.35)",
              }}
            >
              BlameThem<span style={{ color: RED }}>.shop</span>
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* CHAT UI LAYER */}
      {frame < laserAt + 32 && (
        <AbsoluteFill
          style={{
            backgroundColor: "#0c0c0b",
            transform: `scale(${1 + splitOut * 0.12})`,
            opacity: 1 - splitOut,
            filter: splitOut > 0.05 ? `blur(${splitOut * 12}px)` : "none",
          }}
        >
          {/* Chat Header */}
          <div
            style={{
              marginTop: 158,
              padding: "26px 56px",
              paddingRight: 150,
              borderBottom: "2px solid rgba(243,239,231,0.1)",
              backgroundColor: SURFACE,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
              <div
                style={{
                  width: 68,
                  height: 68,
                  borderRadius: "50%",
                  backgroundColor: "#262523",
                  border: `2px solid ${RED}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily: FONT_SANS,
                  fontWeight: 900,
                  fontSize: 32,
                  color: RED,
                }}
              >
                怒
              </div>
              <div>
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 38,
                    fontWeight: 900,
                    color: PAPER,
                  }}
                >
                  破防同行（二道贩子）
                </div>
                <div
                  style={{
                    marginTop: 6,
                    fontFamily: FONT_MONO,
                    fontSize: 23,
                    color: rivalHesitating ? RED : DIM,
                    fontWeight: 700,
                  }}
                >
                  {rivalHesitating ? "对方正在输入中..." : "深夜连发 99+ 条私信"}
                </div>
              </div>
            </div>
          </div>

          {/* Messages Viewport */}
          <div
            style={{
              flex: 1,
              overflow: "hidden",
              padding: "42px 156px 0 56px",
              position: "relative",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 30,
                transform: `translateY(${-shiftY}px)`,
              }}
            >
              {MESSAGES.map((m) => {
                const at = TL.marks[m.key].at;
                if (frame < at) return null;
                const pop = spring({
                  frame: frame - at,
                  fps,
                  config: { damping: 13, stiffness: 300, mass: 0.65 },
                });
                const isSeller = m.side === "seller";
                return (
                  <div
                    key={m.key}
                    style={{
                      display: "flex",
                      justifyContent: isSeller ? "flex-end" : "flex-start",
                      transform: `translateY(${interpolate(pop, [0, 1], [34, 0])}px) scale(${interpolate(pop, [0, 1], [0.88, 1])})`,
                      transformOrigin: isSeller ? "right bottom" : "left bottom",
                      opacity: interpolate(frame - at, [0, 6], [0, 1], clamp),
                    }}
                  >
                    <div
                      style={{
                        maxWidth: "88%",
                        padding: isSeller ? "24px 36px" : "24px 32px",
                        borderRadius: isSeller ? "26px 6px 26px 26px" : "6px 26px 26px 26px",
                        backgroundColor: isSeller ? RED : "#22211f",
                        border: isSeller
                          ? `2px solid ${RED}`
                          : "2px solid rgba(243,239,231,0.14)",
                        boxShadow: isSeller
                          ? "0 14px 40px rgba(255,51,0,0.38)"
                          : "0 10px 28px rgba(0,0,0,0.45)",
                        fontFamily: FONT_SANS,
                        fontSize: m.key === "m2" ? 56 : 40,
                        fontWeight: isSeller ? 900 : 700,
                        lineHeight: 1.35,
                        color: isSeller ? INK : PAPER,
                      }}
                    >
                      {m.text}
                    </div>
                  </div>
                );
              })}

              {rivalHesitating && (
                <div style={{ display: "flex", justifyContent: "flex-start" }}>
                  <div
                    style={{
                      padding: "18px 30px",
                      borderRadius: "6px 24px 24px 24px",
                      backgroundColor: "rgba(243,239,231,0.08)",
                      border: "1px solid rgba(243,239,231,0.22)",
                      fontFamily: FONT_MONO,
                      fontSize: 30,
                      fontWeight: 800,
                      color: DIM,
                      letterSpacing: "0.14em",
                    }}
                  >
                    对方正在输入{".".repeat((Math.floor(frame / 7) % 3) + 1)}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div style={{ height: 340 }} />
        </AbsoluteFill>
      )}

      {/* Horizontal Crimson Laser */}
      {sliceOpacity > 0 && (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "48%",
            height: 12,
            transform: `translateY(-50%) scaleX(${sliceScale})`,
            opacity: sliceOpacity,
            background:
              "linear-gradient(90deg, transparent 0%, #ff3300 12%, #ffffff 50%, #ff3300 88%, transparent 100%)",
            boxShadow: "0 0 40px #ff3300, 0 0 100px rgba(255,51,0,0.9)",
            zIndex: 80,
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
