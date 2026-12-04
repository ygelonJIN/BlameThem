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
const INK_2 = "#121110";
const PAPER = "#f3efe7";
const DIM = "#8c877d";
const RED = "#ff3300";
const GREEN = "#22e58b";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO =
  '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const CODE_LINES = [
  "precision highp float;",
  "uniform float u_time;",
  "uniform vec2 u_res;",
  "float bayer4x4(vec2 p) {",
  "  vec2 c = mod(floor(p), 4.0);",
  "  return fract(sin(dot(c, vec2(12.98, 78.23))) * 43758.5);",
  "}",
  "void main() {",
  "  vec2 uv = gl_FragCoord.xy / u_res;",
  "  float wave = sin(uv.y * 14.0 - u_time * 3.2);",
  "  float glow = smoothstep(0.12, 0.88, wave * 0.5 + 0.5);",
  "  vec3 col = mix(vec3(0.03), vec3(1.0, 0.2, 0.0), glow);",
  "  gl_FragColor = vec4(col, 1.0);",
  "}",
  "// Mounting 60fps WebGL Canvas...",
  "export const Stage = () => <ShaderField fps={60} />;",
];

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
    config: { damping: 15, stiffness: 220, mass: 0.8 },
  });
  const shakeAmt = interpolate(frame, [22, 34], [1, 0], clamp);
  const shakeX = Math.sin(frame * 3.2) * 14 * shakeAmt;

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
          backgroundImage:
            "radial-gradient(rgba(255,51,0,0.22) 1.5px, transparent 1.5px)",
          backgroundSize: "32px 32px",
          opacity: 0.4,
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
            fontSize: 28,
            fontWeight: 800,
            letterSpacing: "0.14em",
            color: RED,
          }}
        >
          VIBE CODING // 实测
        </span>
      </div>

      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 128,
          lineHeight: 1.12,
          letterSpacing: "-0.03em",
          color: PAPER,
          transform: `translateY(${interpolate(s1, [0, 1], [60, 0])}px)`,
          opacity: interpolate(frame, [2, 10], [0, 1], clamp),
        }}
      >
        用最新 AI 模型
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
            fontSize: 138,
            lineHeight: 1.08,
            letterSpacing: "-0.03em",
            color: INK,
            padding: "0 8px",
          }}
        >
          10 分钟搓出来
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
          手写 0 行代码 · 纯对话直出
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 2: Live Prompt -> Code Build (120 - 330)
// ============================================================================
const SceneBuild: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 120;
  const promptFull = "写一个黑红工业风 WebGL 动效落地页，带激光封条";
  const typedLen = Math.min(
    promptFull.length,
    Math.floor(interpolate(local, [8, 86], [0, promptFull.length], clamp))
  );

  // Code lines appear rapidly from local 82 to 180
  const visibleLines = Math.min(
    CODE_LINES.length,
    Math.floor(interpolate(local, [82, 178], [0, CODE_LINES.length], clamp))
  );

  const buildPct = Math.round(
    interpolate(local, [95, 195], [0, 100], {
      ...clamp,
      easing: Easing.out(Easing.cubic),
    })
  );
  const built = buildPct >= 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        padding: "190px 64px 360px 64px",
        display: "flex",
        flexDirection: "column",
        gap: 32,
      }}
    >
      {/* Top: Prompt Window */}
      <div
        style={{
          backgroundColor: INK_2,
          border: `2px solid rgba(255,51,0,0.5)`,
          padding: "36px 38px",
          boxShadow: "0 20px 60px rgba(0,0,0,0.65)",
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
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 24,
              fontWeight: 700,
              color: RED,
              letterSpacing: "0.12em",
            }}
          >
            PROMPT INPUT
          </span>
          <div style={{ display: "flex", gap: 12 }}>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 22,
                padding: "6px 14px",
                backgroundColor: "rgba(255,51,0,0.16)",
                border: `1px solid ${RED}`,
                color: PAPER,
              }}
            >
              Gemini 4 Argon
            </span>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 22,
                padding: "6px 14px",
                backgroundColor: "rgba(243,239,231,0.08)",
                border: "1px solid rgba(243,239,231,0.24)",
                color: PAPER,
              }}
            >
              Claude Opus 5.5
            </span>
          </div>
        </div>

        <div
          style={{
            fontFamily: FONT_SANS,
            fontSize: 40,
            fontWeight: 700,
            lineHeight: 1.45,
            color: PAPER,
            minHeight: 120,
          }}
        >
          <span style={{ color: RED, fontFamily: FONT_MONO }}>&gt; </span>
          {promptFull.slice(0, typedLen)}
          {Math.floor(local / 10) % 2 === 0 && (
            <span style={{ color: RED }}>▌</span>
          )}
        </div>
      </div>

      {/* Bottom: Streaming Shader & Code Terminal */}
      <div
        style={{
          flex: 1,
          backgroundColor: "#0c0b0a",
          border: `2px solid ${built ? GREEN : "rgba(243,239,231,0.18)"}`,
          padding: "32px 36px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          overflow: "hidden",
          boxShadow: built ? "0 0 50px rgba(34,229,139,0.28)" : "none",
        }}
      >
        <div>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 22,
              color: DIM,
              marginBottom: 20,
              letterSpacing: "0.1em",
            }}
          >
            shaders/bayer_field.glsl — AUTO GENERATED
          </div>

          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 25,
              lineHeight: 1.52,
              color: PAPER,
            }}
          >
            {CODE_LINES.slice(0, visibleLines).map((line, idx) => (
              <div key={idx} style={{ whiteSpace: "pre" }}>
                <span style={{ color: "rgba(140,135,125,0.45)", marginRight: 18 }}>
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <span
                  style={{
                    color: line.startsWith("//")
                      ? DIM
                      : line.includes("vec3") || line.includes("gl_FragColor")
                        ? RED
                        : PAPER,
                  }}
                >
                  {line}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Compile Progress Bar */}
        <div style={{ marginTop: 28 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontFamily: FONT_MONO,
              fontSize: 26,
              fontWeight: 800,
              marginBottom: 14,
              color: built ? GREEN : PAPER,
            }}
          >
            <span>
              {built ? "✓ BUILD SUCCESS (0.8s)" : "COMPILING WEBGL SHADERS..."}
            </span>
            <span>{buildPct}%</span>
          </div>
          <div
            style={{
              width: "100%",
              height: 12,
              backgroundColor: "rgba(243,239,231,0.12)",
            }}
          >
            <div
              style={{
                width: `${buildPct}%`,
                height: "100%",
                backgroundColor: built ? GREEN : RED,
                boxShadow: `0 0 22px ${built ? GREEN : RED}`,
              }}
            />
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 3: 3 Kinetic Visual Showcases (frames 330 - 630, 100 frames each)
// ============================================================================
const SceneVisualShowcase: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 330;
  const stage = Math.min(2, Math.floor(local / 100));
  const sf = local - stage * 100;

  const pop = spring({
    frame: sf,
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.7 },
  });

  if (stage === 0) {
    // 01: WebGL Shader + 3D Wireframe Prism
    const rot = sf * 2.2;
    return (
      <AbsoluteFill
        style={{
          backgroundColor: INK,
          justifyContent: "center",
          alignItems: "center",
          paddingBottom: 150,
          perspective: 1200,
        }}
      >
        {/* Dynamic crimson wave rings */}
        {[0, 1, 2, 3].map((r) => {
          const s = 0.7 + ((sf * 0.015 + r * 0.25) % 1) * 1.4;
          const op = 1 - ((sf * 0.015 + r * 0.25) % 1);
          return (
            <div
              key={r}
              style={{
                position: "absolute",
                width: 560,
                height: 560,
                borderRadius: "50%",
                border: `3px solid ${RED}`,
                transform: `scale(${s})`,
                opacity: op * 0.55,
                boxShadow: `0 0 36px rgba(255,51,0,0.4)`,
              }}
            />
          );
        })}

        {/* 3D rotating crimson wireframe card stack */}
        <div
          style={{
            width: 440,
            height: 440,
            border: `4px solid ${RED}`,
            backgroundColor: "rgba(255,51,0,0.08)",
            boxShadow: `0 0 70px rgba(255,51,0,0.45), inset 0 0 40px rgba(255,51,0,0.22)`,
            transform: `rotateX(${28 + Math.sin(sf * 0.06) * 14}deg) rotateY(${rot}deg) scale(${interpolate(pop, [0, 1], [0.7, 1])})`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              width: 240,
              height: 240,
              border: `3px solid ${PAPER}`,
              transform: `rotate(${-rot * 1.2}deg)`,
            }}
          />
        </div>

        {/* Caption block */}
        <div
          style={{
            position: "absolute",
            left: 84,
            bottom: 400,
            transform: `translateY(${interpolate(pop, [0, 1], [40, 0])}px)`,
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 30,
              fontWeight: 800,
              letterSpacing: "0.16em",
              color: RED,
              marginBottom: 14,
            }}
          >
            01 / WEBGL SHADER
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 96,
              color: PAPER,
              lineHeight: 1.08,
            }}
          >
            60FPS 原生光影流场
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  if (stage === 1) {
    // 02: Inverted Paper Editorial Motion Design
    const drift = interpolate(sf, [0, 100], [80, -80], clamp);
    return (
      <AbsoluteFill
        style={{
          backgroundColor: PAPER,
          justifyContent: "center",
          alignItems: "flex-start",
          padding: "0 84px 160px 84px",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            right: -40,
            top: "18%",
            fontFamily: FONT_MONO,
            fontWeight: 900,
            fontSize: 420,
            color: "rgba(8,8,7,0.08)",
            transform: `translateY(${drift}px)`,
          }}
        >
          60
        </div>

        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 32,
            fontWeight: 800,
            letterSpacing: "0.16em",
            color: RED,
            marginBottom: 24,
          }}
        >
          02 / MOTION DESIGN
        </div>
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 136,
            lineHeight: 1.06,
            letterSpacing: "-0.04em",
            color: INK,
            transform: `scale(${interpolate(pop, [0, 1], [1.18, 1])})`,
            transformOrigin: "left center",
          }}
        >
          电影级
          <br />
          物理缓动排版
        </div>
        <div
          style={{
            marginTop: 34,
            width: interpolate(pop, [0, 1], [0, 280]),
            height: 10,
            backgroundColor: RED,
          }}
        />
        <div
          style={{
            marginTop: 34,
            fontFamily: FONT_SANS,
            fontSize: 42,
            fontWeight: 700,
            color: INK,
            opacity: 0.78,
          }}
        >
          无素材 · 无剪辑模板 · 全代码驱动
        </div>
      </AbsoluteFill>
    );
  }

  // 03: Pure Crimson Laser Sweep + Zero Template
  const sweepY = interpolate(sf, [0, 100], [-10, 110], clamp);
  return (
    <AbsoluteFill
      style={{
        backgroundColor: RED,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: "0 84px 160px 84px",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: `${sweepY}%`,
          height: 8,
          backgroundColor: PAPER,
          boxShadow: "0 0 40px #ffffff",
          opacity: 0.85,
        }}
      />
      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 32,
          fontWeight: 800,
          letterSpacing: "0.16em",
          color: PAPER,
          marginBottom: 24,
        }}
      >
        03 / ZERO TEMPLATE
      </div>
      <div
        style={{
          fontFamily: FONT_SANS,
          fontWeight: 900,
          fontSize: 148,
          lineHeight: 1.05,
          letterSpacing: "-0.04em",
          color: INK,
          transform: `scale(${interpolate(pop, [0, 1], [1.22, 1])})`,
          transformOrigin: "left center",
        }}
      >
        一句话需求
        <br />
        直接出成品
      </div>
      <div
        style={{
          marginTop: 40,
          padding: "16px 28px",
          backgroundColor: INK,
          fontFamily: FONT_MONO,
          fontSize: 34,
          fontWeight: 700,
          color: PAPER,
        }}
      >
        GEMINI 4 ARGON × CLAUDE OPUS 5.5
      </div>
    </AbsoluteFill>
  );
};

// ============================================================================
// Scene 4: Engagement Hook Outro (frames 630 - 840)
// ============================================================================
const SceneOutro: React.FC<{ frame: number; fps: number }> = ({
  frame,
  fps,
}) => {
  const local = frame - 630;
  const enter = spring({
    frame: local,
    fps,
    config: { damping: 14, stiffness: 200, mass: 0.85 },
  });
  const rotY = Math.sin(local * 0.04) * 7;
  const fadeOut = interpolate(frame, [820, 840], [1, 0], clamp);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        justifyContent: "center",
        alignItems: "center",
        paddingBottom: 150,
        opacity: fadeOut,
        perspective: 1300,
      }}
    >
      <div
        style={{
          position: "absolute",
          width: 800,
          height: 800,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgba(255,51,0,0.25) 0%, transparent 68%)",
        }}
      />

      <div
        style={{
          width: 880,
          padding: "68px 62px",
          backgroundColor: "rgba(18,17,16,0.94)",
          border: `2px solid rgba(255,51,0,0.6)`,
          boxShadow: "0 36px 90px rgba(0,0,0,0.85), 0 0 60px rgba(255,51,0,0.22)",
          transform: `translateY(${interpolate(enter, [0, 1], [100, 0])}px) rotateY(${rotY}deg)`,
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
          REAL COST // 评论区猜猜看
        </div>

        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 96,
            lineHeight: 1.18,
            color: PAPER,
          }}
        >
          猜猜这套顶级配置
        </div>
        <div
          style={{
            fontFamily: FONT_SANS,
            fontWeight: 900,
            fontSize: 96,
            lineHeight: 1.18,
            color: RED,
            marginBottom: 46,
          }}
        >
          一个月花了我多少？
        </div>

        <div
          style={{
            display: "inline-block",
            padding: "16px 28px",
            backgroundColor: "rgba(255,51,0,0.14)",
            border: `2px solid ${RED}`,
            fontFamily: FONT_SANS,
            fontSize: 38,
            fontWeight: 800,
            color: PAPER,
            marginBottom: 44,
          }}
        >
          评论区扣「配置」看实测方案
        </div>

        <div
          style={{
            borderTop: "2px solid rgba(243,239,231,0.15)",
            paddingTop: 32,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span
            style={{
              fontFamily: FONT_MONO,
              fontWeight: 800,
              fontSize: 44,
              color: PAPER,
            }}
          >
            BlameThem<span style={{ color: RED }}>.shop</span>
          </span>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 26,
              color: DIM,
            }}
          >
            60FPS RENDERED
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const BlameThemShowcase: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      <Audio src={staticFile("sfx-c.wav")} />

      {frame < 120 && <SceneHook frame={frame} fps={fps} />}
      {frame >= 120 && frame < 330 && <SceneBuild frame={frame} />}
      {frame >= 330 && frame < 630 && (
        <SceneVisualShowcase frame={frame} fps={fps} />
      )}
      {frame >= 630 && <SceneOutro frame={frame} fps={fps} />}

      {/* Subtle scanline + vignette */}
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
