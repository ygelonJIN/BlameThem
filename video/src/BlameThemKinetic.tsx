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

const TL = batch4Timelines.kinetic;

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

const SEAL_CHARS = ["后", "果", "自", "负"];
const SLATS = Array.from({ length: 12 }, (_, i) => i);
const GRID_COLS = 8;
const GRID_ROWS = 12;
const MATRIX_CELLS = Array.from({ length: GRID_COLS * GRID_ROWS }, (_, idx) => ({
  idx,
  c: idx % GRID_COLS,
  r: Math.floor(idx / GRID_COLS),
}));

export const BlameThemKinetic: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const s1Frame = TL.s1Frame;
  const s1Cleave = TL.s1CleaveFrame;
  const s2Frame = TL.s2Frame;
  const s3Frame = TL.s3Frame;
  const outroFrame = TL.outroFrame;

  // Frame 0..s1Frame: Continuous 00H -> 72H radial telemetry dial (ZERO static frames)
  const dialP = interpolate(frame, [0, Math.max(40, s1Frame - 10)], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });
  const hoursVal = Math.round(dialP * 72);
  const ringCircum = 2 * Math.PI * 260;

  const sealSplit = interpolate(frame, [s1Cleave, s1Cleave + 22], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });
  const outroP = spring({ frame: Math.max(0, frame - outroFrame), fps, config: { damping: 14, stiffness: 260 } });

  return (
    <AbsoluteFill style={{ backgroundColor: INK, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v18-kinetic.wav")} />

      {/* ==================== SCENE 1: PRECISION RADIAL DIAL 00H -> 72H ==================== */}
      {frame < s1Frame + 6 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 220,
            opacity: interpolate(frame, [s1Frame - 4, s1Frame + 4], [1, 0], clamp),
          }}
        >
          {/* Rotating architectural crosshair ring */}
          <svg
            width="680"
            height="680"
            viewBox="0 0 680 680"
            style={{ position: "absolute", top: "24%" }}
          >
            <circle cx="340" cy="340" r="300" fill="none" stroke="rgba(243,239,231,0.12)" strokeWidth="2" strokeDasharray="8 12" transform={`rotate(${frame * 1.2} 340 340)`} />
            <circle cx="340" cy="340" r="260" fill="none" stroke="rgba(243,239,231,0.14)" strokeWidth="10" />
            <circle
              cx="340"
              cy="340"
              r="260"
              fill="none"
              stroke={RED}
              strokeWidth="12"
              strokeDasharray={ringCircum}
              strokeDashoffset={ringCircum * (1 - dialP)}
              transform="rotate(-90 340 340)"
            />
          </svg>

          <div style={{ textAlign: "center", marginTop: -80 }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 700, color: RED, letterSpacing: "0.22em" }}>
              BUILD TIME // 60FPS
            </div>
            <div style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 196, color: PAPER, lineHeight: 1.05, marginTop: 10 }}>
              {String(hoursVal).padStart(2, "0")}
              <span style={{ color: RED }}>H</span>
            </div>
            <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 64, color: PAPER, marginTop: 28 }}>
              手搓最解压的自动发货站
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 3 (UNDERNEATH SPLIT & BLINDS): WHITE POSTER ==================== */}
      {frame >= s1Cleave - 2 && frame < s3Frame + 8 && (
        <AbsoluteFill
          style={{
            backgroundColor: PAPER,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 72px 220px 72px",
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 30, fontWeight: 800, color: RED, letterSpacing: "0.22em", marginBottom: 24 }}>
            02 // 3D SHUTTER TEAR
          </div>
          <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 158, lineHeight: 1.02, color: INK, textAlign: "center" }}>
            THEIR
            <br />
            <span style={{ color: RED }}>FAULT.</span>
          </div>
          <div style={{ marginTop: 36, fontFamily: FONT_MONO, fontSize: 32, fontWeight: 700, color: INK, border: `3px solid ${INK}`, padding: "10px 28px" }}>
            BLAMETHEM.SHOP // 0 模板
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 2: KEYCAPS + LASER CLEAVE ==================== */}
      {frame >= s1Frame - 4 && frame < s2Frame + 4 && (
        <AbsoluteFill>
          {["inset(0 0 50% 0)", "inset(50% 0 0 0)"].map((clip, halfIdx) => (
            <AbsoluteFill
              key={halfIdx}
              style={{
                clipPath: clip,
                backgroundColor: INK,
                transform: `translateY(${(halfIdx === 0 ? -1 : 1) * sealSplit * 980}px)`,
                justifyContent: "center",
                alignItems: "center",
                paddingBottom: 220,
              }}
            >
              <div style={{ fontFamily: FONT_MONO, fontSize: 28, color: RED, letterSpacing: "0.2em", marginBottom: 42 }}>
                01 // LASER SEAL CLEAVE
              </div>
              <div style={{ display: "flex", gap: 22 }}>
                {SEAL_CHARS.map((ch, idx) => {
                  const hitF = s1Frame + 10 + idx * 6;
                  const typed = frame >= hitF;
                  const pop = spring({ frame: Math.max(0, frame - hitF), fps, config: { damping: 11, stiffness: 360 } });
                  return (
                    <div
                      key={ch}
                      style={{
                        width: 190,
                        height: 210,
                        border: `3px solid ${typed ? RED : "rgba(243,239,231,0.22)"}`,
                        backgroundColor: typed ? "rgba(255,51,0,0.14)" : INK_2,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontFamily: FONT_SANS,
                        fontWeight: 900,
                        fontSize: 112,
                        color: typed ? PAPER : "transparent",
                        transform: `scale(${typed ? interpolate(pop, [0, 1], [1.28, 1]) : 1})`,
                      }}
                    >
                      {ch}
                    </div>
                  );
                })}
              </div>
            </AbsoluteFill>
          ))}

          {frame >= s1Cleave - 3 && frame <= s1Cleave + 13 && (
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: "50%",
                height: 14,
                marginTop: -7,
                backgroundColor: "#ffffff",
                boxShadow: `0 0 36px ${RED}, 0 0 90px ${RED}`,
                transformOrigin: "left center",
                transform: `scaleX(${interpolate(frame, [s1Cleave - 3, s1Cleave + 5], [0, 1], clamp)})`,
                opacity: interpolate(frame, [s1Cleave + 5, s1Cleave + 13], [1, 0], clamp),
              }}
            />
          )}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 3 OVERLAY: 12-SLAT 3D VENETIAN BLINDS ==================== */}
      {frame >= s2Frame && frame < s3Frame + 4 && (
        <AbsoluteFill style={{ flexDirection: "row", pointerEvents: "none" }}>
          {SLATS.map((i) => {
            const startF = s2Frame + 8 + i * 4;
            const flipP = interpolate(frame, [startF, startF + 24], [0, 1], {
              ...clamp,
              easing: Easing.inOut(Easing.cubic),
            });
            return (
              <div
                key={i}
                style={{
                  flex: 1,
                  height: "100%",
                  backgroundColor: i % 2 === 0 ? INK : "#12110f",
                  borderRight: "1px solid rgba(255,51,0,0.28)",
                  transform: `perspective(1200px) rotateY(${flipP * 90}deg)`,
                  opacity: flipP >= 0.98 ? 0 : 1,
                }}
              />
            );
          })}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 4: 96-CELL X MATRIX DOMINO WAVE ==================== */}
      {frame >= s3Frame && frame < outroFrame + 6 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            padding: "160px 66px 360px 66px",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 700, color: RED, letterSpacing: "0.2em", marginBottom: 34 }}>
            03 // 96-CELL DOMINO WAVE
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${GRID_COLS}, 1fr)`, gap: 14, width: "100%" }}>
            {MATRIX_CELLS.map(({ idx, c, r }) => {
              const waveStart = s3Frame + 6 + (c + r) * 3.2;
              const flipP = interpolate(frame, [waveStart, waveStart + 18], [0, 1], {
                ...clamp,
                easing: Easing.out(Easing.back(1.6)),
              });
              const glow = interpolate(frame, [waveStart, waveStart + 7, waveStart + 20], [0, 1, 0], clamp);
              return (
                <div
                  key={idx}
                  style={{
                    height: 92,
                    border: `2px solid ${glow > 0.25 ? RED : flipP > 0.5 ? "rgba(243,239,231,0.35)" : "rgba(243,239,231,0.10)"}`,
                    backgroundColor: glow > 0.25 ? RED : flipP > 0.5 ? PAPER : INK_2,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: FONT_MONO,
                    fontWeight: 900,
                    fontSize: 44,
                    color: glow > 0.25 ? INK : flipP > 0.5 ? INK : DIM,
                    transform: `perspective(600px) rotateY(${flipP * 180}deg) scale(${1 + glow * 0.16})`,
                  }}
                >
                  ×
                </div>
              );
            })}
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 5: OUTRO ==================== */}
      {frame >= outroFrame && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 80px 220px 80px",
          }}
        >
          <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 88, color: PAPER, transform: `scale(${interpolate(outroP, [0, 1], [1.25, 1])})` }}>
            纯代码 · 零模板
          </div>
          <div style={{ marginTop: 42, width: 140, height: 5, backgroundColor: RED }} />
          <div style={{ marginTop: 42, fontFamily: FONT_MONO, fontSize: 80, fontWeight: 900, color: PAPER }}>
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
