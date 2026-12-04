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
const INK_2 = "#131210";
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

// Deterministic rising embers
const PARTICLES = Array.from({ length: 26 }, (_, i) => ({
  id: i,
  x: ((i * 73 + 17) % 94) + 3,
  y0: ((i * 47 + 11) % 100),
  size: (i % 3) * 2.2 + 2.5,
  speed: 0.14 + (i % 5) * 0.055,
  isRed: i % 3 !== 0,
  phase: i * 1.1,
}));

const Embers: React.FC<{ frame: number; opacity?: number }> = ({
  frame,
  opacity = 1,
}) => {
  return (
    <AbsoluteFill style={{ pointerEvents: "none", opacity }}>
      {PARTICLES.map((p) => {
        const y = ((p.y0 - frame * p.speed) % 110 + 110) % 110 - 5;
        const x = p.x + Math.sin(frame * 0.03 + p.phase) * 1.2;
        const alpha =
          0.25 + 0.55 * (0.5 + 0.5 * Math.sin(frame * 0.08 + p.phase));
        return (
          <div
            key={p.id}
            style={{
              position: "absolute",
              left: `${x}%`,
              top: `${y}%`,
              width: p.size,
              height: p.size,
              borderRadius: "50%",
              backgroundColor: p.isRed ? RED : PAPER,
              opacity: alpha,
              boxShadow: p.isRed
                ? `0 0 ${p.size * 4}px rgba(255, 51, 0, 0.8)`
                : `0 0 ${p.size * 3}px rgba(243, 239, 231, 0.5)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

const ScanlinesAndVignette: React.FC = () => (
  <AbsoluteFill
    style={{
      pointerEvents: "none",
      background:
        "radial-gradient(ellipse 85% 75% at 50% 45%, transparent 34%, rgba(0,0,0,0.45) 78%, rgba(0,0,0,0.86) 100%), repeating-linear-gradient(0deg, rgba(243,239,231,0.022) 0px, rgba(243,239,231,0.022) 1px, transparent 1px, transparent 4px)",
    }}
  />
);

// ============================================================================
// Scene 1: Hook Slam (frames 0 - 108)
// ============================================================================
const SceneHook: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const s1 = spring({
    frame: Math.max(0, frame - 3),
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.7 },
  });
  const s2 = spring({
    frame: Math.max(0, frame - 20),
    fps,
    config: { damping: 13, stiffness: 280, mass: 0.75 },
  });
  const s3 = spring({
    frame: Math.max(0, frame - 48),
    fps,
    config: { damping: 16, stiffness: 220, mass: 0.8 },
  });

  // Micro impact shake on frame 20
  const shakeAmt = interpolate(frame, [20, 32], [1, 0], clamp);
  const shakeX = Math.sin(frame * 2.8) * 14 * shakeAmt;
  const shakeY = Math.cos(frame * 3.3) * 10 * shakeAmt;

  // Glitch out frames 98-108
  const glitchOut = frame >= 98 ? (frame % 2 === 0 ? 18 : -18) : 0;
  const flash = interpolate(frame, [20, 26], [0.22, 0], clamp);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "0 86px 140px 86px",
        transform: `translate(${shakeX + glitchOut}px, ${shakeY}px)`,
      }}
    >
      {/* Subtle crimson radial aura */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(circle at 28% 42%, rgba(255,51,0,0.20) 0%, transparent 58%)",
        }}
      />

      {/* Top warning pill */}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 14,
          padding: "12px 22px",
          border: `2px solid rgba(255,51,0,0.65)`,
          backgroundColor: "rgba(255,51,0,0.12)",
          marginBottom: 42,
          opacity: interpolate(frame, [0, 10], [0, 1], clamp),
        }}
      >
        <div
          style={{
            width: 14,
            height: 14,
            borderRadius: "50%",
            backgroundColor: RED,
            boxShadow: `0 0 18px ${RED}`,
            opacity: frame % 24 < 14 ? 1 : 0.25,
          }}
        />
        <span
          style={{
            fontFamily: FONT_MONO,
            fontSize: 28,
            fontWeight: 700,
            letterSpacing: "0.14em",
            color: RED,
          }}
        >
          WARNING // 真实存在
        </span>
      </div>

      {/* Line 1 */}
      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 138,
          lineHeight: 1.08,
          letterSpacing: "-0.03em",
          color: PAPER,
          transform: `translateY(${interpolate(s1, [0, 1], [70, 0])}px) scale(${interpolate(s1, [0, 1], [1.14, 1])})`,
          opacity: interpolate(frame, [2, 10], [0, 1], clamp),
        }}
      >
        全网最狂的
      </div>

      {/* Line 2 with crimson block highlight */}
      <div
        style={{
          position: "relative",
          marginTop: 18,
          display: "inline-block",
          transform: `translateY(${interpolate(s2, [0, 1], [80, 0])}px) scale(${interpolate(s2, [0, 1], [1.22, 1])})`,
          opacity: interpolate(frame, [19, 25], [0, 1], clamp),
        }}
      >
        <div
          style={{
            position: "absolute",
            left: -18,
            right: -22,
            top: 8,
            bottom: 4,
            backgroundColor: RED,
            transformOrigin: "left center",
            transform: `scaleX(${s2})`,
          }}
        />
        <div
          style={{
            position: "relative",
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 152,
            lineHeight: 1.04,
            letterSpacing: "-0.03em",
            color: INK,
            padding: "0 8px",
          }}
        >
          个人网站
        </div>
      </div>

      {/* Sub-hook */}
      <div
        style={{
          marginTop: 56,
          display: "flex",
          alignItems: "center",
          gap: 20,
          transform: `translateY(${interpolate(s3, [0, 1], [36, 0])}px)`,
          opacity: interpolate(frame, [47, 56], [0, 1], clamp),
        }}
      >
        <div style={{ width: 54, height: 5, backgroundColor: RED }} />
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 700,
            fontSize: 48,
            letterSpacing: "0.02em",
            color: PAPER,
          }}
        >
          进门先逼你手打四个字
        </div>
      </div>

      {/* Impact flash */}
      {flash > 0 && (
        <AbsoluteFill
          style={{ backgroundColor: RED, opacity: flash, pointerEvents: "none" }}
        />
      )}
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 2 & 3: The Gate + Laser Slice (overlay frames 108 - 340)
// ============================================================================
const SceneGateOverlay: React.FC<{ frame: number }> = ({ frame }) => {
  // Typing "后果自负" at frames 150, 168, 186, 204
  const fullWord = "后果自负";
  let typedCount = 0;
  if (frame >= 150) typedCount = 1;
  if (frame >= 168) typedCount = 2;
  if (frame >= 186) typedCount = 3;
  if (frame >= 204) typedCount = 4;
  const typedText = fullWord.slice(0, typedCount);

  const btnActive = frame >= 238;
  const btnPressed = frame >= 246 && frame <= 258;

  // Laser charge 249..288
  const charge = interpolate(frame, [249, 288], [0, 1], clamp);

  // Laser slice 288..326
  const sliceScale = interpolate(frame, [288, 304], [0, 1.08], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOpacity =
    frame < 288
      ? charge * 0.85
      : interpolate(frame, [288, 308, 330], [1, 1, 0], clamp);

  // Panes split apart 296..342
  const splitProgress = interpolate(frame, [296, 340], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });
  const topY = -105 * splitProgress;
  const botY = 105 * splitProgress;

  // Gate lock-in entrance 108..120
  const gateIn = interpolate(frame, [108, 118], [0, 1], clamp);

  const caretVisible = Math.floor(frame / 16) % 2 === 0 && frame < 238;

  return (
    <AbsoluteFill style={{ opacity: gateIn, pointerEvents: "none" }}>
      {/* TOP PANE */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: "46%",
          backgroundColor: INK,
          borderBottom: `2px solid rgba(255,51,0,0.45)`,
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-end",
          alignItems: "center",
          padding: "0 72px 72px 72px",
          transform: `translateY(${topY}%)`,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 26,
            letterSpacing: "0.22em",
            color: DIM,
            marginBottom: 24,
          }}
        >
          BLAMETHEM.SHOP // ACCESS GATE
        </div>
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 146,
            letterSpacing: "-0.04em",
            color: PAPER,
            lineHeight: 1.0,
          }}
        >
          后果自负。
        </div>
        <div
          style={{
            display: "flex",
            gap: 24,
            marginTop: 42,
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          {[
            ["01", "绝不退款"],
            ["02", "绝无售后"],
            ["03", "三无担保"],
          ].map(([num, label]) => (
            <div
              key={num}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                padding: "12px 22px",
                border: "1px solid rgba(243,239,231,0.22)",
                backgroundColor: "rgba(243,239,231,0.04)",
                fontFamily: FONT_SANS,
                fontSize: 30,
                fontWeight: 700,
                color: PAPER,
              }}
            >
              <span style={{ fontFamily: FONT_MONO, color: RED }}>{num}</span>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* BOTTOM PANE */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: "46%",
          bottom: 0,
          backgroundColor: INK_2,
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-start",
          alignItems: "center",
          padding: "76px 76px 0 76px",
          transform: `translateY(${botY}%)`,
        }}
      >
        <div
          style={{
            fontFamily: FONT_SANS,
            fontSize: 38,
            fontWeight: 500,
            color: DIM,
            marginBottom: 38,
          }}
        >
          手打{" "}
          <span
            style={{
              color: RED,
              fontWeight: 900,
              borderBottom: `3px solid ${RED}`,
              paddingBottom: 2,
            }}
          >
            后果自负
          </span>{" "}
          切开封条
        </div>

        {/* Simulated input box */}
        <div
          style={{
            width: "100%",
            maxWidth: 840,
            height: 118,
            backgroundColor: "#0a0a09",
            border: `2px solid ${typedCount > 0 ? RED : "rgba(243,239,231,0.25)"}`,
            boxShadow:
              typedCount > 0
                ? "0 0 36px rgba(255,51,0,0.24)"
                : "none",
            display: "flex",
            alignItems: "center",
            padding: "0 36px",
            marginBottom: 32,
          }}
        >
          {typedCount === 0 ? (
            <span
              style={{
                fontFamily: FONT_SANS,
                fontSize: 40,
                color: "rgba(243,239,231,0.28)",
              }}
            >
              在此输入：后果自负
            </span>
          ) : (
            <span
              style={{
                fontFamily: FONT_SANS,
                fontSize: 52,
                fontWeight: 900,
                letterSpacing: "0.14em",
                color: PAPER,
              }}
            >
              {typedText}
            </span>
          )}
          {caretVisible && (
            <div
              style={{
                width: 4,
                height: 54,
                backgroundColor: RED,
                marginLeft: 8,
                boxShadow: `0 0 12px ${RED}`,
              }}
            />
          )}
        </div>

        {/* Submit button */}
        <div
          style={{
            width: "100%",
            maxWidth: 840,
            height: 112,
            backgroundColor: btnActive ? RED : "rgba(243,239,231,0.08)",
            border: `2px solid ${btnActive ? RED : "rgba(243,239,231,0.22)"}`,
            boxShadow: btnActive
              ? "0 0 48px rgba(255,51,0,0.65)"
              : "none",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 18,
            transform: `scale(${btnPressed ? 0.96 : 1})`,
          }}
        >
          <span
            style={{
              fontFamily: FONT_SANS,
              fontSize: 42,
              fontWeight: 900,
              letterSpacing: "0.12em",
              color: btnActive ? INK : DIM,
            }}
          >
            切开进入
          </span>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 44,
              fontWeight: 900,
              color: btnActive ? INK : DIM,
            }}
          >
            →
          </span>
        </div>
      </div>

      {/* CENTER HORIZONTAL LASER BEAM */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: "46%",
          height: frame >= 288 ? 10 : 4,
          transform: `translateY(-50%) scaleX(${frame >= 288 ? sliceScale : charge})`,
          opacity: sliceOpacity,
          background:
            "linear-gradient(90deg, transparent 0%, #ff3300 12%, #ffffff 50%, #ff3300 88%, transparent 100%)",
          boxShadow:
            frame >= 288
              ? "0 0 36px #ff3300, 0 0 90px rgba(255,51,0,0.9), 0 0 160px rgba(255,51,0,0.6)"
              : "0 0 20px rgba(255,51,0,0.8)",
        }}
      />
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 4: Hero Reveal ("买了，发了，概不负责。") frames 288 - 444
// ============================================================================
const SceneHero: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = Math.max(0, frame - 306);
  const slam = spring({
    frame: Math.max(0, frame - 322),
    fps,
    config: { damping: 12, stiffness: 240, mass: 0.8 },
  });

  const shakeAmt = interpolate(frame, [324, 342], [1, 0], clamp);
  const shakeX = Math.sin(frame * 3.1) * 16 * shakeAmt;
  const shakeY = Math.cos(frame * 2.5) * 12 * shakeAmt;
  const underlineW = interpolate(frame, [332, 362], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const chroma = interpolate(frame, [324, 336], [10, 0], clamp);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "0 84px 140px 84px",
        transform: `translate(${shakeX}px, ${shakeY}px)`,
      }}
    >
      {/* Animated dither-style grid glow */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "radial-gradient(rgba(255,51,0,0.22) 2px, transparent 2px)",
          backgroundSize: "28px 28px",
          backgroundPosition: `0px ${local * 0.8}px`,
          opacity: 0.45,
        }}
      />
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 75% 55% at 50% 45%, rgba(255,51,0,0.18) 0%, transparent 70%)",
        }}
      />

      {/* Brand top tag */}
      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 30,
          fontWeight: 700,
          letterSpacing: "0.08em",
          color: PAPER,
          marginBottom: 52,
          opacity: interpolate(frame, [306, 326], [0, 0.9], clamp),
        }}
      >
        BlameThem<span style={{ color: RED }}>.shop</span>
      </div>

      {/* Lead line */}
      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 112,
          lineHeight: 1.15,
          letterSpacing: "-0.03em",
          color: "rgba(243,239,231,0.82)",
          transform: `translateY(${interpolate(slam, [0, 1], [50, 0])}px)`,
        }}
      >
        买了，发了，
      </div>

      {/* Giant line with RGB chromatic flash & underline */}
      <div
        style={{
          position: "relative",
          marginTop: 10,
          transform: `scale(${interpolate(slam, [0, 1], [1.2, 1])})`,
          transformOrigin: "left center",
        }}
      >
        {chroma > 0.5 && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 162,
              lineHeight: 1.05,
              letterSpacing: "-0.04em",
              color: RED,
              opacity: 0.65,
              transform: `translateX(${chroma}px)`,
            }}
          >
            概不负责。
          </div>
        )}
        <div
          style={{
            position: "relative",
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 162,
            lineHeight: 1.05,
            letterSpacing: "-0.04em",
            color: PAPER,
          }}
        >
          概不负责。
        </div>
        <div
          style={{
            marginTop: 22,
            height: 10,
            width: `${underlineW * 100}%`,
            backgroundColor: RED,
            boxShadow: `0 0 28px rgba(255,51,0,0.85)`,
          }}
        />
      </div>

      {/* Corner disclaimer */}
      <div
        style={{
          marginTop: 64,
          padding: "16px 26px",
          borderLeft: `6px solid ${RED}`,
          backgroundColor: "rgba(243,239,231,0.05)",
          fontFamily: FONT_SANS,
          fontSize: 36,
          fontWeight: 700,
          letterSpacing: "0.06em",
          color: PAPER,
          opacity: interpolate(frame, [345, 365], [0, 1], clamp),
        }}
      >
        三无个人卖家 · 无执照 · 无客服
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 5: 4-Beat Manifesto Rapid Fire (frames 444 - 636, 48 frames each)
// ============================================================================
interface ManifestoBeat {
  num: string;
  en: string;
  ghost: string;
  word: string;
  desc: string;
  bg: string;
  fg: string;
  accent: string;
  ghostColor: string;
}

const BEATS: ManifestoBeat[] = [
  {
    num: "01",
    en: "NO REFUNDS",
    ghost: "0%",
    word: "绝不退款",
    desc: "付款即终结，一经发出概不退换",
    bg: INK,
    fg: PAPER,
    accent: RED,
    ghostColor: "rgba(255,51,0,0.14)",
  },
  {
    num: "02",
    en: "NO SUPPORT",
    ghost: "0",
    word: "绝无售后",
    desc: "不加好友 · 不答疑 · 永不回复",
    bg: PAPER,
    fg: INK,
    accent: RED,
    ghostColor: "rgba(8,8,7,0.09)",
  },
  {
    num: "03",
    en: "YOUR OWN RISK",
    ghost: "100%",
    word: "后果自负",
    desc: "三无个人零担保，一切后果自行承担",
    bg: RED,
    fg: INK,
    accent: PAPER,
    ghostColor: "rgba(8,8,7,0.14)",
  },
  {
    num: "04",
    en: "FREE RESALE",
    ghost: "∞",
    word: "随意倒卖",
    desc: "买断即归你，自用转手加价一律不管",
    bg: INK,
    fg: PAPER,
    accent: RED,
    ghostColor: "rgba(255,51,0,0.18)",
  },
];

const SceneManifesto: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 444;
  const idx = Math.min(3, Math.floor(local / 48));
  const beatFrame = local - idx * 48;
  const b = BEATS[idx];

  const pop = spring({
    frame: beatFrame,
    fps,
    config: { damping: 14, stiffness: 320, mass: 0.65 },
  });

  const ghostY = interpolate(beatFrame, [0, 48], [60, -40], clamp);
  const shakeAmt = interpolate(beatFrame, [0, 9], [1, 0], clamp);
  const shakeX = Math.sin(beatFrame * 4.1) * 12 * shakeAmt;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: b.bg,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "0 84px 140px 84px",
        overflow: "hidden",
        transform: `translateX(${shakeX}px)`,
      }}
    >
      {/* Giant ghost numeral drifting behind */}
      <div
        style={{
          position: "absolute",
          right: -20,
          top: "24%",
          fontFamily: FONT_MONO,
          fontWeight: 900,
          fontSize: 440,
          lineHeight: 0.85,
          letterSpacing: "-0.06em",
          color: b.ghostColor,
          transform: `translateY(${ghostY}px)`,
          userSelect: "none",
        }}
      >
        {b.ghost}
      </div>

      {/* Header label */}
      <div
        style={{
          fontFamily: FONT_MONO,
          fontWeight: 800,
          fontSize: 34,
          letterSpacing: "0.18em",
          color: b.accent,
          marginBottom: 24,
          transform: `translateY(${interpolate(pop, [0, 1], [30, 0])}px)`,
        }}
      >
        {b.num} / {b.en}
      </div>

      {/* Main bold Chinese word */}
      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 182,
          lineHeight: 1.0,
          letterSpacing: "-0.04em",
          color: b.fg,
          transform: `scale(${interpolate(pop, [0, 1], [1.26, 1])})`,
          transformOrigin: "left center",
        }}
      >
        {b.word}
      </div>

      {/* Accent divider */}
      <div
        style={{
          marginTop: 34,
          marginBottom: 34,
          width: interpolate(pop, [0, 1], [0, 220]),
          height: 10,
          backgroundColor: b.accent,
        }}
      />

      {/* Description */}
      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 700,
          fontSize: 44,
          lineHeight: 1.4,
          color: b.fg,
          opacity: 0.9,
          maxWidth: 820,
          transform: `translateY(${interpolate(pop, [0, 1], [28, 0])}px)`,
        }}
      >
        {b.desc}
      </div>

      {/* Beat progress pips (4 dots) */}
      <div
        style={{
          position: "absolute",
          left: 84,
          bottom: 390,
          display: "flex",
          gap: 18,
        }}
      >
        {BEATS.map((_, i) => (
          <div
            key={i}
            style={{
              width: i === idx ? 72 : 24,
              height: 10,
              backgroundColor: i === idx ? b.accent : b.fg,
              opacity: i === idx ? 1 : 0.25,
            }}
          />
        ))}
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 6: 3D Floating Outro & Brand (frames 636 - 780)
// ============================================================================
const SceneOutro: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 636;
  const enter = spring({
    frame: local,
    fps,
    config: { damping: 14, stiffness: 180, mass: 0.9 },
  });

  // Gentle 3D levitation & perspective tilt
  const rotY = Math.sin(local * 0.045) * 8;
  const rotX = 6 + Math.cos(local * 0.035) * 4;
  const floatY = Math.sin(local * 0.055) * 14;
  const scanY = ((local * 9) % 560) - 40;
  const fadeOut = interpolate(frame, [760, 780], [1, 0], clamp);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        alignItems: "center",
        paddingBottom: 150,
        opacity: fadeOut,
        perspective: 1400,
      }}
    >
      {/* 3D Perspective floor grid */}
      <div
        style={{
          position: "absolute",
          left: "-30%",
          right: "-30%",
          bottom: -140,
          height: 820,
          backgroundImage:
            "linear-gradient(rgba(255,51,0,0.28) 2px, transparent 2px), linear-gradient(90deg, rgba(255,51,0,0.24) 2px, transparent 2px)",
          backgroundSize: "76px 76px",
          backgroundPosition: `0px ${local * 2.2}px`,
          transform: "rotateX(68deg)",
          transformOrigin: "bottom center",
          maskImage: "linear-gradient(to top, rgba(0,0,0,0.85), transparent 85%)",
          WebkitMaskImage:
            "linear-gradient(to top, rgba(0,0,0,0.85), transparent 85%)",
        }}
      />

      {/* Crimson radial glow behind card */}
      <div
        style={{
          position: "absolute",
          width: 780,
          height: 780,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgba(255,51,0,0.28) 0%, transparent 68%)",
          filter: "blur(24px)",
        }}
      />

      {/* 3D Floating Terminal Card */}
      <div
        style={{
          position: "relative",
          width: 880,
          padding: "68px 64px",
          backgroundColor: "rgba(16, 15, 14, 0.92)",
          border: `2px solid rgba(255,51,0,0.55)`,
          boxShadow:
            "0 36px 90px rgba(0,0,0,0.85), 0 0 60px rgba(255,51,0,0.22), inset 0 0 36px rgba(255,51,0,0.08)",
          transform: `translateY(${interpolate(enter, [0, 1], [120, 0]) + floatY}px) scale(${interpolate(enter, [0, 1], [0.86, 1])}) rotateX(${rotX}deg) rotateY(${rotY}deg)`,
          overflow: "hidden",
        }}
      >
        {/* Sweeping laser scanline */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: scanY,
            height: 3,
            background:
              "linear-gradient(90deg, transparent, rgba(255,51,0,0.85), transparent)",
            boxShadow: "0 0 18px rgba(255,51,0,0.8)",
          }}
        />

        {/* Status header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 44,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: "50%",
                backgroundColor: RED,
                boxShadow: `0 0 16px ${RED}`,
              }}
            />
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 26,
                fontWeight: 700,
                letterSpacing: "0.14em",
                color: RED,
              }}
            >
              AUTO DELIVERY // 24H
            </span>
          </div>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 24,
              color: DIM,
            }}
          >
            [ 00:13 ]
          </span>
        </div>

        {/* Punchline */}
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 102,
            lineHeight: 1.15,
            letterSpacing: "-0.03em",
            color: PAPER,
          }}
        >
          懂规矩的进
        </div>
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 102,
            lineHeight: 1.15,
            letterSpacing: "-0.03em",
            color: RED,
            marginBottom: 52,
          }}
        >
          玻璃心别来。
        </div>

        {/* Divider */}
        <div
          style={{
            width: "100%",
            height: 2,
            backgroundColor: "rgba(243,239,231,0.16)",
            marginBottom: 40,
          }}
        />

        {/* Domain */}
        <div
          style={{
            fontFamily: FONT_MONO,
            fontWeight: 800,
            fontSize: 58,
            letterSpacing: "-0.02em",
            color: PAPER,
          }}
        >
          BlameThem<span style={{ color: RED }}>.shop</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Main Composition
// ============================================================================
export const BlameThemHook: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <Audio src={staticFile("sfx.wav")} />

      {/* Scene 1: Hook (0 - 108) */}
      {frame < 108 && <SceneHook frame={frame} fps={fps} />}

      {/* Scene 4: Hero sits UNDERNEATH the splitting gate from frame 288 - 444 */}
      {frame >= 288 && frame < 444 && <SceneHero frame={frame} fps={fps} />}

      {/* Scene 2 & 3: Gate + Laser Slice overlay (108 - 342) */}
      {frame >= 108 && frame < 342 && <SceneGateOverlay frame={frame} />}

      {/* Scene 5: 4-Beat Manifesto Rapid Fire (444 - 636) */}
      {frame >= 444 && frame < 636 && (
        <SceneManifesto frame={frame} fps={fps} />
      )}

      {/* Scene 6: 3D Floating Outro (636 - 780) */}
      {frame >= 636 && <SceneOutro frame={frame} fps={fps} />}

      {/* Atmospheric embers on dark scenes */}
      {(frame < 108 || frame >= 300) && !(frame >= 492 && frame < 588) && (
        <Embers frame={frame} opacity={0.85} />
      )}

      <ScanlinesAndVignette />

      <BrandCornerBadge />

      {/* Top thin crimson progress bar */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 6,
          width: `${progressPct}%`,
          backgroundColor: RED,
          boxShadow: `0 0 18px ${RED}`,
        }}
      />
    </AbsoluteFill>
  );
};
