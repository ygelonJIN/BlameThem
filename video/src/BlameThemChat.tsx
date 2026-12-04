import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
import chatTimeline from "./chatTimeline.json";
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

interface Msg {
  side: "buyer" | "seller";
  text: string;
  at: number; // frame @ 60fps
}

const MESSAGES: Msg[] = chatTimeline.messages as Msg[];
const LASER_FRAME: number = chatTimeline.laserFrame;

export const BlameThemChat: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  // Laser slice right before outro voiceover -> split chat open
  const sliceScale = interpolate(frame, [LASER_FRAME, LASER_FRAME + 13], [0, 1.08], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOpacity = interpolate(
    frame,
    [LASER_FRAME - 1, LASER_FRAME + 5, LASER_FRAME + 25],
    [0, 1, 0],
    clamp
  );
  const splitOut = interpolate(frame, [LASER_FRAME + 5, LASER_FRAME + 33], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });
  const outroPop = spring({
    frame: Math.max(0, frame - (LASER_FRAME + 11)),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
  });
  const fadeOut = interpolate(
    frame,
    [durationInFrames - 18, durationInFrames],
    [1, 0],
    clamp
  );

  // Smooth upward scroll synced to messages 4..8 arrival frames
  const m4 = MESSAGES[4]?.at ?? 360;
  const m5 = MESSAGES[5]?.at ?? 490;
  const m6 = MESSAGES[6]?.at ?? 554;
  const m7 = MESSAGES[7]?.at ?? 713;
  const m8 = MESSAGES[8]?.at ?? 783;
  const smoothShift = interpolate(
    frame,
    [m4, m5, m6, m7, m8],
    [0, 115, 240, 365, 495],
    clamp
  );
  const targetShift = smoothShift;

  // Typing indicator right before seller replies
  const isTyping = MESSAGES.some(
    (m) => m.side === "seller" && frame >= m.at - 24 && frame < m.at
  );

  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v1-chat.wav")} />

      {/* UNDERNEATH: Finale Brand Reveal (visible as chat splits apart) */}
      {frame >= LASER_FRAME - 3 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 140,
          }}
        >
          <div
            style={{
              position: "absolute",
              width: 780,
              height: 780,
              borderRadius: "50%",
              background:
                "radial-gradient(circle, rgba(255,51,0,0.28) 0%, transparent 66%)",
            }}
          />
          <div
            style={{
              textAlign: "center",
              transform: `scale(${interpolate(outroPop, [0, 1], [0.85, 1])})`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 800,
                letterSpacing: "0.18em",
                color: RED,
                marginBottom: 32,
              }}
            >
              NO SUPPORT // AUTO DELIVERY
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 122,
                lineHeight: 1.15,
                color: PAPER,
              }}
            >
              懂规矩的进
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 122,
                lineHeight: 1.15,
                color: RED,
                marginBottom: 56,
              }}
            >
              玻璃心别来。
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "20px 44px",
                border: `2px solid ${RED}`,
                backgroundColor: "rgba(255,51,0,0.12)",
                fontFamily: FONT_MONO,
                fontSize: 54,
                fontWeight: 800,
                color: PAPER,
              }}
            >
              BlameThem<span style={{ color: RED }}>.shop</span>
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* CHAT UI LAYER (splits away at LASER_FRAME + 5) */}
      {frame < LASER_FRAME + 38 && (
        <AbsoluteFill
          style={{
            backgroundColor: "#0c0c0b",
            transform: `scale(${1 + splitOut * 0.14})`,
            opacity: 1 - splitOut,
            filter: splitOut > 0.05 ? `blur(${splitOut * 14}px)` : "none",
          }}
        >
          {/* Top Chat Header (inside Douyin safe zone) */}
          <div
            style={{
              marginTop: 155,
              padding: "30px 56px",
              borderBottom: "2px solid rgba(243,239,231,0.1)",
              backgroundColor: SURFACE,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
              <div
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: "50%",
                  backgroundColor: RED,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily: FONT_MONO,
                  fontWeight: 900,
                  fontSize: 34,
                  color: INK,
                }}
              >
                BT
              </div>
              <div>
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 40,
                    fontWeight: 900,
                    color: PAPER,
                  }}
                >
                  三无个人卖家
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    marginTop: 6,
                    fontFamily: FONT_MONO,
                    fontSize: 24,
                    color: RED,
                  }}
                >
                  <span
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: "50%",
                      backgroundColor: RED,
                      display: "inline-block",
                    }}
                  />
                  <span>绝无售后 · 别问在不在</span>
                </div>
              </div>
            </div>

            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 24,
                color: DIM,
                padding: "8px 16px",
                border: "1px solid rgba(243,239,231,0.18)",
              }}
            >
              真·对话
            </div>
          </div>

          {/* Chat Messages Viewport */}
          <div
            style={{
              flex: 1,
              overflow: "hidden",
              padding: "46px 56px 0 56px",
              position: "relative",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 32,
                transform: `translateY(${-Math.min(smoothShift, targetShift + 80)}px)`,
              }}
            >
              {MESSAGES.map((m, idx) => {
                if (frame < m.at) return null;
                const pop = spring({
                  frame: frame - m.at,
                  fps,
                  config: { damping: 14, stiffness: 300, mass: 0.65 },
                });
                const isSeller = m.side === "seller";
                return (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      justifyContent: isSeller ? "flex-start" : "flex-end",
                      transform: `translateY(${interpolate(pop, [0, 1], [36, 0])}px) scale(${interpolate(pop, [0, 1], [0.88, 1])})`,
                      transformOrigin: isSeller ? "left bottom" : "right bottom",
                      opacity: interpolate(frame - m.at, [0, 6], [0, 1], clamp),
                    }}
                  >
                    <div
                      style={{
                        maxWidth: "82%",
                        padding: isSeller ? "26px 40px" : "26px 34px",
                        borderRadius: isSeller
                          ? "6px 26px 26px 26px"
                          : "26px 6px 26px 26px",
                        backgroundColor: isSeller ? RED : "#22211f",
                        border: isSeller
                          ? `2px solid ${RED}`
                          : "2px solid rgba(243,239,231,0.12)",
                        boxShadow: isSeller
                          ? "0 14px 40px rgba(255,51,0,0.36)"
                          : "0 10px 30px rgba(0,0,0,0.45)",
                        fontFamily: FONT_SANS,
                        fontSize: isSeller ? 54 : 40,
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

              {/* Typing indicator */}
              {isTyping && (
                <div style={{ display: "flex", justifyContent: "flex-start" }}>
                  <div
                    style={{
                      padding: "20px 34px",
                      borderRadius: "6px 26px 26px 26px",
                      backgroundColor: "rgba(255,51,0,0.16)",
                      border: `1px solid rgba(255,51,0,0.45)`,
                      fontFamily: FONT_MONO,
                      fontSize: 34,
                      fontWeight: 900,
                      color: RED,
                      letterSpacing: "0.2em",
                    }}
                  >
                    {".".repeat((Math.floor(frame / 6) % 3) + 1)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Safe-Zone Buffer */}
          <div style={{ height: 340 }} />
        </AbsoluteFill>
      )}

      {/* Horizontal Crimson Laser Cut */}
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
          }}
        />
      )}

      <BrandCornerBadge />

      {/* Top progress bar */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 6,
          width: `${progressPct}%`,
          backgroundColor: RED,
        }}
      />
    </AbsoluteFill>
  );
};
