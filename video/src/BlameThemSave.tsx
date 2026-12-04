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

// ============================================================================
// Scene 1: Hook (0 - 120)
// ============================================================================
const SceneHook: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const s1 = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.7 },
  });
  const s2 = spring({
    frame: Math.max(0, frame - 22),
    fps,
    config: { damping: 13, stiffness: 280, mass: 0.75 },
  });
  const s3 = spring({
    frame: Math.max(0, frame - 54),
    fps,
    config: { damping: 16, stiffness: 220, mass: 0.8 },
  });
  const shakeAmt = interpolate(frame, [22, 34], [1, 0], clamp);
  const shakeX = Math.sin(frame * 3.4) * 14 * shakeAmt;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "0 84px 160px 84px",
        transform: `translateX(${shakeX}px)`,
      }}
    >
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(circle at 26% 42%, rgba(255,51,0,0.22) 0%, transparent 56%)",
        }}
      />

      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 14,
          padding: "12px 24px",
          border: `2px solid ${RED}`,
          backgroundColor: "rgba(255,51,0,0.12)",
          marginBottom: 42,
        }}
      >
        <span
          style={{
            fontFamily: FONT_MONO,
            fontSize: 28,
            fontWeight: 800,
            letterSpacing: "0.14em",
            color: RED,
          }}
        >
          AI 开发者省钱指南 // 2026
        </span>
      </div>

      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 132,
          lineHeight: 1.12,
          letterSpacing: "-0.03em",
          color: PAPER,
          transform: `translateY(${interpolate(s1, [0, 1], [60, 0])}px)`,
          opacity: interpolate(frame, [2, 10], [0, 1], clamp),
        }}
      >
        别再每月花
      </div>

      <div
        style={{
          position: "relative",
          marginTop: 18,
          display: "inline-block",
          transform: `scale(${interpolate(s2, [0, 1], [1.18, 1])})`,
          transformOrigin: "left center",
          opacity: interpolate(frame, [21, 28], [0, 1], clamp),
        }}
      >
        <div
          style={{
            position: "absolute",
            left: -16,
            right: -18,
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
            fontSize: 126,
            lineHeight: 1.1,
            letterSpacing: "-0.03em",
            color: INK,
            padding: "0 8px",
          }}
        >
          ¥200+ 交智商税
        </div>
      </div>

      <div
        style={{
          marginTop: 54,
          display: "flex",
          alignItems: "center",
          gap: 18,
          transform: `translateY(${interpolate(s3, [0, 1], [34, 0])}px)`,
          opacity: interpolate(frame, [53, 62], [0, 1], clamp),
        }}
      >
        <div style={{ width: 50, height: 5, backgroundColor: RED }} />
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 700,
            fontSize: 44,
            color: PAPER,
          }}
        >
          顶级 AI 编程工具 · 3 步把成本打下来
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 2: Animated Price Comparison Motion Graphics (frames 120 - 348)
// ============================================================================
const ScenePriceCompare: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 120;

  // Bar 1 grows at local 15..55
  const bar1W = interpolate(local, [15, 52], [0, 100], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  // Slash rips across Bar 1 at local 72..88 (t = 3.20s)
  const slashW = interpolate(local, [72, 88], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  // Bar 2 pops at local 117 (t = 3.95s)
  const bar2Pop = spring({
    frame: Math.max(0, local - 117),
    fps,
    config: { damping: 12, stiffness: 260, mass: 0.7 },
  });
  const bar2W = interpolate(local, [117, 148], [0, 18], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });

  const shakeAmt = interpolate(local, [117, 132], [1, 0], clamp);
  const shakeX = Math.sin(local * 3.5) * 12 * shakeAmt;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        padding: "0 76px 180px 76px",
        transform: `translateX(${shakeX}px)`,
      }}
    >
      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 28,
          fontWeight: 800,
          letterSpacing: "0.16em",
          color: RED,
          marginBottom: 20,
        }}
      >
        COST BREAKDOWN // 季度实测对比
      </div>

      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 82,
          color: PAPER,
          marginBottom: 64,
        }}
      >
        同样用 3 个月顶级模型
      </div>

      {/* Card 1: Official Price */}
      <div
        style={{
          position: "relative",
          backgroundColor: INK_2,
          border: "2px solid rgba(243,239,231,0.16)",
          padding: "40px 42px",
          marginBottom: 44,
          opacity: slashW > 0.5 ? 0.52 : 1,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            marginBottom: 24,
          }}
        >
          <span
            style={{
              fontFamily: FONT_SANS,
              fontSize: 38,
              fontWeight: 700,
              color: DIM,
            }}
          >
            常规官方直充（3 个月）
          </span>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 64,
              fontWeight: 900,
              color: PAPER,
            }}
          >
            ¥435
          </span>
        </div>

        <div
          style={{
            width: "100%",
            height: 24,
            backgroundColor: "rgba(243,239,231,0.08)",
          }}
        >
          <div
            style={{
              width: `${bar1W}%`,
              height: "100%",
              backgroundColor: "rgba(243,239,231,0.45)",
            }}
          />
        </div>

        {/* Diagonal crimson slash */}
        {slashW > 0 && (
          <div
            style={{
              position: "absolute",
              left: 24,
              right: 24,
              top: "50%",
              height: 10,
              backgroundColor: RED,
              boxShadow: `0 0 28px ${RED}`,
              transformOrigin: "left center",
              transform: `rotate(-6deg) scaleX(${slashW})`,
            }}
          />
        )}
      </div>

      {/* Card 2: Pro 3-month ¥3x */}
      <div
        style={{
          backgroundColor: "rgba(255,51,0,0.12)",
          border: `3px solid ${RED}`,
          padding: "46px 42px",
          boxShadow: "0 0 60px rgba(255,51,0,0.28)",
          transform: `scale(${interpolate(bar2Pop, [0, 1], [0.85, 1])})`,
          opacity: interpolate(local, [115, 124], [0, 1], clamp),
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 24,
          }}
        >
          <div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 24,
                fontWeight: 800,
                color: RED,
                letterSpacing: "0.1em",
                marginBottom: 8,
              }}
            >
              PRO 3-MONTH PLAN
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 40,
                fontWeight: 900,
                color: PAPER,
              }}
            >
              独立 Pro 季卡方案
            </div>
          </div>

          <div style={{ textAlign: "right" }}>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 96,
                fontWeight: 900,
                lineHeight: 0.95,
                color: RED,
                textShadow: `0 0 30px rgba(255,51,0,0.6)`,
              }}
            >
              ¥3x
            </div>
            <div
              style={{
                marginTop: 10,
                display: "inline-block",
                padding: "6px 14px",
                backgroundColor: RED,
                fontFamily: FONT_SANS,
                fontSize: 24,
                fontWeight: 900,
                color: INK,
              }}
            >
              立省 90%+
            </div>
          </div>
        </div>

        <div
          style={{
            width: "100%",
            height: 24,
            backgroundColor: "rgba(243,239,231,0.1)",
          }}
        >
          <div
            style={{
              width: `${bar2W}%`,
              height: "100%",
              backgroundColor: RED,
              boxShadow: `0 0 24px ${RED}`,
            }}
          />
        </div>

        <div
          style={{
            marginTop: 28,
            display: "flex",
            gap: 16,
            flexWrap: "wrap",
            fontFamily: FONT_MONO,
            fontSize: 24,
            color: PAPER,
            opacity: 0.88,
          }}
        >
          <span>• Gemini 4 Argon</span>
          <span>• Claude Opus 5.5</span>
          <span>• Antigravity</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 3: 3 Pitfalls Rapid Cards (frames 348 - 708, 120 frames = 2.0s each)
// ============================================================================
const TIPS = [
  {
    num: "01",
    tag: "PITFALL 01 // 别踩雷",
    title: "别碰共享拼车号",
    desc: "多人共用极易触发风控\n写代码到一半直接限流掉线",
    bg: INK,
    fg: PAPER,
    accent: RED,
    ghost: "×",
    ghostCol: "rgba(255,51,0,0.14)",
  },
  {
    num: "02",
    tag: "PITFALL 02 // 稳字当头",
    title: "优先选独享季卡",
    desc: "单人独占额度直接拉满\n三个月不用反复折腾环境",
    bg: PAPER,
    fg: INK,
    accent: RED,
    ghost: "3M",
    ghostCol: "rgba(8,8,7,0.08)",
  },
  {
    num: "03",
    tag: "PITFALL 03 // 效率优先",
    title: "认准全自动秒发",
    desc: "不找人工来回扯皮等待\n即买即用，把时间留给写代码",
    bg: RED,
    fg: INK,
    accent: PAPER,
    ghost: "⚡",
    ghostCol: "rgba(8,8,7,0.14)",
  },
];

const SceneTips: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 348;
  const idx = Math.min(2, Math.floor(local / 120));
  const tf = local - idx * 120;
  const tip = TIPS[idx];

  const pop = spring({
    frame: tf,
    fps,
    config: { damping: 14, stiffness: 280, mass: 0.7 },
  });
  const descPop = spring({
    frame: Math.max(0, tf - 22),
    fps,
    config: { damping: 16, stiffness: 220, mass: 0.8 },
  });
  const ghostDrift = interpolate(tf, [0, 120], [50, -50], clamp);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: tip.bg,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "0 84px 170px 84px",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          right: -10,
          top: "20%",
          fontFamily: FONT_MONO,
          fontWeight: 900,
          fontSize: 420,
          color: tip.ghostCol,
          transform: `translateY(${ghostDrift}px)`,
        }}
      >
        {tip.ghost}
      </div>

      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 32,
          fontWeight: 800,
          letterSpacing: "0.16em",
          color: tip.accent,
          marginBottom: 28,
        }}
      >
        {tip.tag}
      </div>

      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 124,
          lineHeight: 1.08,
          letterSpacing: "-0.03em",
          color: tip.fg,
          transform: `scale(${interpolate(pop, [0, 1], [1.18, 1])})`,
          transformOrigin: "left center",
        }}
      >
        {tip.title}
      </div>

      <div
        style={{
          marginTop: 36,
          marginBottom: 36,
          width: interpolate(pop, [0, 1], [0, 240]),
          height: 10,
          backgroundColor: tip.accent,
        }}
      />

      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 700,
          fontSize: 46,
          lineHeight: 1.5,
          color: tip.fg,
          opacity: 0.9,
          whiteSpace: "pre-line",
          transform: `translateY(${interpolate(descPop, [0, 1], [30, 0])}px)`,
        }}
      >
        {tip.desc}
      </div>

      {/* Step dots */}
      <div
        style={{
          position: "absolute",
          left: 84,
          bottom: 390,
          display: "flex",
          gap: 18,
        }}
      >
        {TIPS.map((_, i) => (
          <div
            key={i}
            style={{
              width: i === idx ? 84 : 26,
              height: 10,
              backgroundColor: i === idx ? tip.accent : tip.fg,
              opacity: i === idx ? 1 : 0.28,
            }}
          />
        ))}
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 4: Outro Summary (frames 708 - 900)
// ============================================================================
const SceneOutro: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 708;
  const enter = spring({
    frame: local,
    fps,
    config: { damping: 14, stiffness: 200, mass: 0.85 },
  });
  const fadeOut = interpolate(frame, [880, 900], [1, 0], clamp);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        alignItems: "center",
        paddingBottom: 150,
        opacity: fadeOut,
      }}
    >
      <div
        style={{
          position: "absolute",
          width: 820,
          height: 820,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgba(255,51,0,0.24) 0%, transparent 66%)",
        }}
      />

      <div
        style={{
          width: 880,
          padding: "70px 64px",
          backgroundColor: "rgba(18,17,16,0.94)",
          border: `2px solid rgba(255,51,0,0.58)`,
          boxShadow: "0 36px 90px rgba(0,0,0,0.85), 0 0 60px rgba(255,51,0,0.2)",
          transform: `translateY(${interpolate(enter, [0, 1], [90, 0])}px) scale(${interpolate(enter, [0, 1], [0.9, 1])})`,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 28,
            fontWeight: 700,
            color: RED,
            letterSpacing: "0.14em",
            marginBottom: 32,
          }}
        >
          INDIE DEV MINDSET // 总结
        </div>

        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 102,
            lineHeight: 1.16,
            color: PAPER,
          }}
        >
          工具只是杠杆
        </div>
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 102,
            lineHeight: 1.16,
            color: RED,
            marginBottom: 48,
          }}
        >
          省下的才是利润。
        </div>

        <div
          style={{
            borderTop: "2px solid rgba(243,239,231,0.16)",
            paddingTop: 34,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span
            style={{
              fontFamily: FONT_MONO,
              fontWeight: 800,
              fontSize: 48,
              color: PAPER,
            }}
          >
            BlameThem<span style={{ color: RED }}>.shop</span>
          </span>
          <span
            style={{
              fontFamily: FONT_SANS,
              fontSize: 28,
              fontWeight: 700,
              color: DIM,
            }}
          >
            懂的都懂
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const BlameThemSave: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <Audio src={staticFile("sfx-d.wav")} />

      {frame < 120 && <SceneHook frame={frame} fps={fps} />}
      {frame >= 120 && frame < 348 && (
        <ScenePriceCompare frame={frame} fps={fps} />
      )}
      {frame >= 348 && frame < 708 && <SceneTips frame={frame} fps={fps} />}
      {frame >= 708 && <SceneOutro frame={frame} fps={fps} />}

      <AbsoluteFill
        style={{
          pointerEvents: "none",
          background:
            "radial-gradient(ellipse 85% 75% at 50% 45%, transparent 38%, rgba(0,0,0,0.42) 82%, rgba(0,0,0,0.82) 100%)",
        }}
      />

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
