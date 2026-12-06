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
import batch4Timelines from "./batch4Timelines.json";

const TL = batch4Timelines.kickout;

const INK = "#080807";
const INK_2 = "#151412";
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

const BUTTONS = [
  { text: "能便宜吗？", scar: "REJECTED // 一口价", y: 690 },
  { text: "包售后吗？", scar: "REJECTED // 绝无售后", y: 900 },
  { text: "客服在哪？", scar: "404 // 没人", y: 1110 },
];

const SHARDS = Array.from({ length: 14 }, (_, i) => ({
  id: i,
  x0: 6 + (i / 14) * 88,
  dx: (i % 2 === 0 ? 1 : -1) * (80 + ((i * 47) % 290)),
  dy: -160 + ((i * 71) % 280),
  rot: (i % 2 === 0 ? 1 : -1) * (60 + ((i * 37) % 180)),
  w: 22 + (i % 4) * 14,
  h: 14 + (i % 3) * 10,
  isRed: i % 3 !== 2,
}));

export const BlameThemKickOut: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const btnStart = TL.buttonsStartFrame;
  const shatters = TL.shatterFrames;
  const gateFrame = TL.gateFrame;
  const outroFrame = TL.outroFrame;

  // Frame 0: Centered system modal pops right in (ZERO static text cover)
  const winPop = spring({ frame, fps, config: { damping: 14, stiffness: 260 } });
  const rejectedCount = 1024 + Math.floor(frame * 1.4);

  const curY =
    frame < shatters[0]
      ? interpolate(frame, [Math.max(12, btnStart - 16), shatters[0] - 4], [1420, BUTTONS[0].y + 72], {
          ...clamp,
          easing: Easing.out(Easing.cubic),
        })
      : frame < shatters[1]
      ? interpolate(frame, [shatters[0] + 6, shatters[1] - 4], [BUTTONS[0].y + 72, BUTTONS[1].y + 72], {
          ...clamp,
          easing: Easing.inOut(Easing.cubic),
        })
      : interpolate(frame, [shatters[1] + 6, shatters[2] - 4], [BUTTONS[1].y + 72, BUTTONS[2].y + 72], {
          ...clamp,
          easing: Easing.inOut(Easing.cubic),
        });
  const curX = 580 + Math.sin(frame * 0.16) * 32;

  const doorOpen = interpolate(frame, [outroFrame - 6, outroFrame + 16], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });
  const gateSlam = spring({ frame: Math.max(0, frame - gateFrame), fps, config: { damping: 12, stiffness: 320 } });

  return (
    <AbsoluteFill style={{ backgroundColor: "#0e0d0c", overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v17-kickout.wav")} />

      {/* Subtle architectural grid bg */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(243,239,231,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(243,239,231,0.04) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
        }}
      />

      {/* ==================== SCENE 1+2 UNIFIED: LIVE SYSTEM MODAL + SHATTER BUTTONS ==================== */}
      {frame < gateFrame + 4 && (
        <AbsoluteFill style={{ padding: "140px 64px 320px 64px" }}>
          <div
            style={{
              width: "100%",
              height: "100%",
              border: `3px solid rgba(243,239,231,0.26)`,
              backgroundColor: INK,
              boxShadow: "0 30px 90px rgba(0,0,0,0.85)",
              display: "flex",
              flexDirection: "column",
              transform: `scale(${interpolate(winPop, [0, 1], [0.84, 1])})`,
            }}
          >
            {/* Window titlebar */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "22px 30px",
                borderBottom: "2px solid rgba(243,239,231,0.14)",
                backgroundColor: INK_2,
              }}
            >
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <div style={{ width: 16, height: 16, borderRadius: "50%", backgroundColor: RED }} />
                <div style={{ width: 16, height: 16, borderRadius: "50%", backgroundColor: "#3a3834" }} />
                <div style={{ width: 16, height: 16, borderRadius: "50%", backgroundColor: "#3a3834" }} />
                <span style={{ fontFamily: FONT_MONO, fontSize: 24, color: PAPER, marginLeft: 12, fontWeight: 700 }}>
                  BlameThem.shop
                </span>
              </div>
              <span style={{ fontFamily: FONT_MONO, fontSize: 22, color: RED, fontWeight: 700 }}>
                已劝退 {rejectedCount} 人
              </span>
            </div>

            {/* Modal headline */}
            <div style={{ padding: "40px 40px 24px 40px" }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 26, color: RED, fontWeight: 800, letterSpacing: "0.14em" }}>
                VISITOR FILTER // 访客劝退测试
              </div>
              <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 78, color: PAPER, marginTop: 12, lineHeight: 1.1 }}>
                全网最爱赶客的站
              </div>
            </div>
          </div>

          {/* 3 Shattering buttons */}
          {BUTTONS.map((btn, idx) => {
            const hitFrame = shatters[idx];
            const shattered = frame >= hitFrame;
            const shP = interpolate(frame, [hitFrame, hitFrame + 24], [0, 1], clamp);
            const scarP = spring({ frame: Math.max(0, frame - hitFrame), fps, config: { damping: 12, stiffness: 320 } });
            const preGlow =
              !shattered && frame >= hitFrame - 8
                ? interpolate(frame, [hitFrame - 8, hitFrame], [0, 1], clamp)
                : 0;

            return (
              <div
                key={btn.text}
                style={{
                  position: "absolute",
                  top: btn.y,
                  left: 104,
                  right: 104,
                  height: 152,
                }}
              >
                {!shattered && (
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      border: `3px solid ${preGlow > 0.2 ? RED : "rgba(243,239,231,0.34)"}`,
                      backgroundColor: preGlow > 0.2 ? "rgba(255,51,0,0.22)" : INK_2,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "0 42px",
                      transform: `scale(${1 - preGlow * 0.04})`,
                    }}
                  >
                    <span style={{ fontFamily: FONT_SANS, fontWeight: 800, fontSize: 52, color: PAPER }}>
                      {btn.text}
                    </span>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 30, color: preGlow > 0.2 ? RED : DIM }}>
                      CLICK →
                    </span>
                  </div>
                )}

                {shattered && (
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      border: `2px dashed rgba(255,51,0,0.58)`,
                      backgroundColor: "rgba(255,51,0,0.09)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      transform: `scale(${interpolate(scarP, [0, 1], [1.22, 1])})`,
                    }}
                  >
                    <span style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 44, color: RED }}>
                      × {btn.scar}
                    </span>
                  </div>
                )}

                {shattered && shP < 1 && (
                  <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
                    {SHARDS.map((sh) => (
                      <div
                        key={sh.id}
                        style={{
                          position: "absolute",
                          left: `${sh.x0}%`,
                          top: "45%",
                          width: sh.w,
                          height: sh.h,
                          backgroundColor: sh.isRed ? RED : PAPER,
                          transform: `translate(${sh.dx * shP}px, ${sh.dy * shP + 220 * shP * shP}px) rotate(${sh.rot * shP}deg)`,
                          opacity: 1 - shP,
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Crisp SVG vector cursor active from Frame 12 */}
          {frame >= 12 && (
            <svg
              width="66"
              height="66"
              viewBox="0 0 32 32"
              style={{
                position: "absolute",
                left: curX,
                top: curY,
                filter: "drop-shadow(0 6px 14px rgba(0,0,0,0.85))",
              }}
            >
              <path
                d="M4 3 L4 25 L10 19 L15 28 L19 26 L14 17 L23 17 Z"
                fill={PAPER}
                stroke={INK}
                strokeWidth="2"
              />
            </svg>
          )}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 4 (UNDERNEATH DOORS): OUTRO ==================== */}
      {frame >= outroFrame - 8 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 80px 220px 80px",
          }}
        >
          <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 78, color: PAPER, textAlign: "center" }}>
            懂规矩的直接冲
          </div>
          <div style={{ marginTop: 42, width: 130, height: 5, backgroundColor: RED }} />
          <div style={{ marginTop: 42, fontFamily: FONT_MONO, fontSize: 80, fontWeight: 900, color: PAPER }}>
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 3: TWIN STEEL BLAST DOORS ==================== */}
      {frame >= gateFrame && doorOpen < 1 && (
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <AbsoluteFill
            style={{
              clipPath: "inset(0 50% 0 0)",
              backgroundColor: RED,
              transform: `translateX(${-doorOpen * 580}px)`,
              justifyContent: "center",
              alignItems: "center",
              paddingBottom: 200,
            }}
          >
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 112,
                color: INK,
                textAlign: "center",
                lineHeight: 1.15,
                transform: `scale(${interpolate(gateSlam, [0, 1], [1.38, 1])})`,
              }}
            >
              不认同
              <br />
              立刻关闭
            </div>
          </AbsoluteFill>
          <AbsoluteFill
            style={{
              clipPath: "inset(0 0 0 50%)",
              backgroundColor: RED,
              transform: `translateX(${doorOpen * 580}px)`,
              justifyContent: "center",
              alignItems: "center",
              paddingBottom: 200,
            }}
          >
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 112,
                color: INK,
                textAlign: "center",
                lineHeight: 1.15,
                transform: `scale(${interpolate(gateSlam, [0, 1], [1.38, 1])})`,
              }}
            >
              不认同
              <br />
              立刻关闭
            </div>
          </AbsoluteFill>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
