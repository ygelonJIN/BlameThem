import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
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

const SPARKS = Array.from({ length: 28 }, (_, i) => ({
  id: i,
  angle: ((i * 37) % 360) * (Math.PI / 180),
  dist: 240 + (i % 5) * 140,
  size: 4 + (i % 4) * 3,
  isRed: i % 2 === 0,
}));

export const BlameThemSlash: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  // Timeline (540 frames = 9.0s @ 60fps)
  // 0 - 132 (0.0s - 2.2s): 3D hovering ¥435 (官方 3 个月)
  // 132 - 174 (2.2s - 2.9s): Blinding diagonal crimson laser slices ¥435 in half!
  // 174 - 396 (2.9s - 6.6s): ¥3x explodes forward + 144 BPM kinetic bass pulse + model tags
  // 396 - 540 (6.6s - 9.0s): Clean 3D brand outro

  const introPop = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
  });

  // Laser charge 93..132, slice 132..165
  const charge = interpolate(frame, [93, 132], [0, 1], clamp);
  const sliceScale = interpolate(frame, [132, 146], [0, 1.4], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOp =
    frame < 132
      ? charge * 0.65
      : interpolate(frame, [132, 146, 168], [1, 1, 0], clamp);

  // Shear split of ¥435 halves (134..174)
  const shear = interpolate(frame, [134, 174], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });

  // ¥3x explosion at frame 174
  const pricePop = spring({
    frame: Math.max(0, frame - 174),
    fps,
    config: { damping: 11, stiffness: 300, mass: 0.7 },
  });
  const shakeAmt =
    interpolate(frame, [132, 146], [1, 0], clamp) +
    interpolate(frame, [174, 194], [1.2, 0], clamp);
  const shakeX = Math.sin(frame * 4.2) * 18 * shakeAmt;
  const shakeY = Math.cos(frame * 3.6) * 14 * shakeAmt;

  // 144 BPM pulse beat during 174..396 (25 frames per beat)
  const beatPhase = frame >= 174 ? ((frame - 174) % 25) / 25 : 0;
  const beatKick = Math.exp(-beatPhase * 6.5);

  const outroPop = spring({
    frame: Math.max(0, frame - 396),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
  });

  const fadeOut = interpolate(frame, [522, 540], [1, 0], clamp);
  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        opacity: fadeOut,
        transform: `translate(${shakeX}px, ${shakeY}px)`,
        perspective: 1200,
      }}
    >
      <Audio src={staticFile("sfx-v3-slash.wav")} />

      {/* Crimson ambient shockwave */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 45%, rgba(255,51,0,${
            frame >= 174 && frame < 396 ? 0.22 + beatKick * 0.22 : 0.16
          }) 0%, transparent 64%)`,
        }}
      />

      {/* PHASE 1 & 2: ¥435 hovering -> sliced in half (0 - 176) */}
      {frame < 176 && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 140,
          }}
        >
          {/* Upper sheared half */}
          <div
            style={{
              position: "absolute",
              clipPath: "polygon(0 0, 100% 0, 100% 46%, 0 58%)",
              transform: `translate(${-shear * 110}px, ${-shear * 160}px) rotate(${-shear * 12}deg) scale(${interpolate(introPop, [0, 1], [0.85, 1])})`,
              opacity: 1 - shear,
              textAlign: "center",
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 34,
                fontWeight: 700,
                letterSpacing: "0.2em",
                color: DIM,
                marginBottom: 18,
              }}
            >
              OFFICIAL 3-MONTH COST
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontWeight: 900,
                fontSize: 280,
                lineHeight: 0.9,
                letterSpacing: "-0.05em",
                color: PAPER,
              }}
            >
              ¥435
            </div>
          </div>

          {/* Lower sheared half */}
          <div
            style={{
              position: "absolute",
              clipPath: "polygon(0 58%, 100% 46%, 100% 100%, 0 100%)",
              transform: `translate(${shear * 110}px, ${shear * 160}px) rotate(${shear * 10}deg) scale(${interpolate(introPop, [0, 1], [0.85, 1])})`,
              opacity: 1 - shear,
              textAlign: "center",
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 34,
                fontWeight: 700,
                letterSpacing: "0.2em",
                color: DIM,
                marginBottom: 18,
              }}
            >
              OFFICIAL 3-MONTH COST
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontWeight: 900,
                fontSize: 280,
                lineHeight: 0.9,
                letterSpacing: "-0.05em",
                color: PAPER,
              }}
            >
              ¥435
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* DIAGONAL LASER BEAM */}
      {sliceOp > 0 && (
        <div
          style={{
            position: "absolute",
            left: "-20%",
            right: "-20%",
            top: "46%",
            height: frame >= 132 ? 14 : 4,
            transform: `rotate(-14deg) scaleX(${frame >= 132 ? sliceScale : charge})`,
            opacity: sliceOp,
            background:
              "linear-gradient(90deg, transparent 0%, #ff3300 15%, #ffffff 50%, #ff3300 85%, transparent 100%)",
            boxShadow: "0 0 42px #ff3300, 0 0 120px rgba(255,51,0,0.95)",
          }}
        />
      )}

      {/* EXPLOSION SPARKS (132 - 220) */}
      {frame >= 132 && frame < 220 && (
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          {SPARKS.map((sp) => {
            const p = interpolate(frame, [132, 210], [0, 1], {
              ...clamp,
              easing: Easing.out(Easing.cubic),
            });
            const x = 540 + Math.cos(sp.angle) * sp.dist * p;
            const y = 860 + Math.sin(sp.angle) * sp.dist * p;
            return (
              <div
                key={sp.id}
                style={{
                  position: "absolute",
                  left: x,
                  top: y,
                  width: sp.size,
                  height: sp.size,
                  borderRadius: "50%",
                  backgroundColor: sp.isRed ? RED : PAPER,
                  opacity: 1 - p,
                  boxShadow: `0 0 14px ${sp.isRed ? RED : PAPER}`,
                }}
              />
            );
          })}
        </AbsoluteFill>
      )}

      {/* PHASE 3: ¥3x KINETIC IMPACT + MODELS (174 - 396) */}
      {frame >= 174 && frame < 396 && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 150,
          }}
        >
          {/* Pulsing shock rings */}
          <div
            style={{
              position: "absolute",
              width: 640,
              height: 640,
              borderRadius: "50%",
              border: `3px solid ${RED}`,
              transform: `scale(${0.85 + beatKick * 0.28})`,
              opacity: 0.25 + beatKick * 0.45,
            }}
          />

          <div
            style={{
              textAlign: "center",
              transform: `scale(${interpolate(pricePop, [0, 1], [1.7, 1]) * (1 + beatKick * 0.045)})`,
            }}
          >
            <div
              style={{
                display: "inline-block",
                padding: "12px 30px",
                backgroundColor: RED,
                fontFamily: FONT_MONO,
                fontSize: 32,
                fontWeight: 900,
                letterSpacing: "0.14em",
                color: INK,
                marginBottom: 24,
              }}
            >
              PRO 3-MONTH ACCOUNT
            </div>

            <div
              style={{
                position: "relative",
                fontFamily: FONT_MONO,
                fontWeight: 900,
                fontSize: 340,
                lineHeight: 0.88,
                letterSpacing: "-0.06em",
                color: PAPER,
                textShadow: `0 0 70px rgba(255,51,0,0.65)`,
              }}
            >
              ¥<span style={{ color: RED }}>39</span>
            </div>

            <div
              style={{
                marginTop: 48,
                display: "flex",
                justifyContent: "center",
                gap: 20,
                flexWrap: "wrap",
              }}
            >
              {["Gemini 4 Argon", "Claude Opus 5.5", "Antigravity"].map(
                (tag) => (
                  <span
                    key={tag}
                    style={{
                      padding: "14px 26px",
                      border: `2px solid rgba(243,239,231,0.3)`,
                      backgroundColor: "rgba(243,239,231,0.06)",
                      fontFamily: FONT_MONO,
                      fontSize: 30,
                      fontWeight: 800,
                      color: PAPER,
                    }}
                  >
                    {tag}
                  </span>
                )
              )}
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 4: BRAND OUTRO (396 - 540) */}
      {frame >= 396 && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 140,
          }}
        >
          <div
            style={{
              textAlign: "center",
              transform: `scale(${interpolate(outroPop, [0, 1], [0.85, 1])})`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 108,
                color: PAPER,
                marginBottom: 16,
              }}
            >
              现货秒发
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 64,
                color: RED,
                marginBottom: 56,
              }}
            >
              不问去向 · 随意倒卖
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "22px 48px",
                border: `3px solid ${RED}`,
                backgroundColor: "rgba(255,51,0,0.14)",
                boxShadow: "0 0 60px rgba(255,51,0,0.35)",
                fontFamily: FONT_MONO,
                fontSize: 58,
                fontWeight: 900,
                color: PAPER,
              }}
            >
              BlameThem<span style={{ color: RED }}>.shop</span>
            </div>
          </div>
        </AbsoluteFill>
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
        }}
      />
    </AbsoluteFill>
  );
};
