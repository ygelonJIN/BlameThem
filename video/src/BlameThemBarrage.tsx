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

interface BarrageItem {
  text: string;
  y: number;
  startFrame: number;
  speed: number;
  size: number;
  highlight?: boolean;
}

const BARRAGES: BarrageItem[] = [
  { text: "哪有卖家敢在首页写绝不退款的？？", y: 260, startFrame: 92, speed: 9.5, size: 48, highlight: true },
  { text: "三无个人卖家你也敢买哈哈哈", y: 390, startFrame: 112, speed: 7.8, size: 38 },
  { text: "进门居然还要手打四个字后果自负", y: 520, startFrame: 126, speed: 8.8, size: 42 },
  { text: "不加好友不答疑这也太狂了吧", y: 660, startFrame: 146, speed: 9.2, size: 46, highlight: true },
  { text: "笑死，居然还明写支持加价倒卖", y: 800, startFrame: 162, speed: 8.2, size: 40 },
  { text: "这黑红工业风界面帅疯了，网址发我！", y: 940, startFrame: 184, speed: 9.8, size: 50, highlight: true },
  { text: "有一说一比那些画大饼的靠谱多了", y: 1080, startFrame: 204, speed: 8.4, size: 40 },
  { text: "已冲，确实 0.3 秒自动发货不废话", y: 1220, startFrame: 224, speed: 9.0, size: 44 },
  { text: "把免责声明做成艺术品也是没谁了", y: 1360, startFrame: 242, speed: 8.6, size: 42 },
  { text: "倒爷狂喜，直接进货", y: 455, startFrame: 264, speed: 10.2, size: 46, highlight: true },
  { text: "懂规矩的进，玻璃心趁早绕道", y: 730, startFrame: 282, speed: 9.0, size: 44 },
  { text: "全网唯一敢写绝无售后的狠人", y: 1010, startFrame: 298, speed: 9.6, size: 48, highlight: true },
];

export const BlameThemBarrage: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  // Timeline (780 frames = 13.0s @ 60fps)
  // 0 - 96 (0.0s - 1.6s): Hook slam
  // 96 - 384 (1.6s - 6.4s): Barrage flying across screen
  // 384 (6.4s): FREEZE barrage + dim + red laser cut!
  // 432 - 636 (7.2s - 10.6s): Giant brutalist response "丑话说前头，省得以后扯皮。"
  // 636 - 780 (10.6s - 13.0s): Outro

  const h1 = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.7 },
  });
  const h2 = spring({
    frame: Math.max(0, frame - 20),
    fps,
    config: { damping: 13, stiffness: 280, mass: 0.75 },
  });

  const frozen = frame >= 384;
  const barrageFrame = frozen ? 384 : frame;
  const barrageDim = interpolate(frame, [384, 410], [1, 0.14], clamp);

  const sliceScale = interpolate(frame, [384, 398], [0, 1.08], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOp = interpolate(frame, [383, 390, 414], [0, 1, 0], clamp);

  const ans1 = spring({
    frame: Math.max(0, frame - 432),
    fps,
    config: { damping: 12, stiffness: 280, mass: 0.75 },
  });
  const ans2 = spring({
    frame: Math.max(0, frame - 458),
    fps,
    config: { damping: 12, stiffness: 280, mass: 0.75 },
  });

  const outroPop = spring({
    frame: Math.max(0, frame - 636),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
  });

  const fadeOut = interpolate(frame, [762, 780], [1, 0], clamp);
  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v4-barrage.wav")} />

      {/* SCENE 1: HOOK (0 - 96) */}
      {frame < 96 && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "flex-start",
            padding: "0 84px 160px 84px",
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 28,
              fontWeight: 800,
              letterSpacing: "0.16em",
              color: RED,
              marginBottom: 34,
            }}
          >
            REAL COMMENTS // 真实吐槽
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 124,
              lineHeight: 1.12,
              color: PAPER,
              transform: `translateY(${interpolate(h1, [0, 1], [60, 0])}px)`,
            }}
          >
            把网友骂我的话
          </div>
          <div
            style={{
              position: "relative",
              marginTop: 20,
              display: "inline-block",
              transform: `scale(${interpolate(h2, [0, 1], [1.18, 1])})`,
              transformOrigin: "left center",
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
                transform: `scaleX(${h2})`,
              }}
            />
            <div
              style={{
                position: "relative",
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 132,
                lineHeight: 1.08,
                color: INK,
                padding: "0 8px",
              }}
            >
              全做进了官网
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* SCENE 2: FLYING BARRAGE WALL (96 - 636, freezes & dims at 384) */}
      {frame >= 96 && frame < 636 && (
        <AbsoluteFill style={{ opacity: barrageDim, overflow: "hidden" }}>
          {BARRAGES.map((b, i) => {
            const dt = barrageFrame - b.startFrame;
            if (dt < 0) return null;
            const x = 1120 - dt * b.speed;
            return (
              <div
                key={i}
                style={{
                  position: "absolute",
                  left: x,
                  top: b.y,
                  whiteSpace: "nowrap",
                  padding: b.highlight ? "14px 28px" : "10px 22px",
                  borderRadius: 999,
                  backgroundColor: b.highlight
                    ? "rgba(255,51,0,0.2)"
                    : "rgba(243,239,231,0.08)",
                  border: b.highlight
                    ? `2px solid ${RED}`
                    : "1px solid rgba(243,239,231,0.18)",
                  fontFamily: FONT_SANS,
                  fontSize: b.size,
                  fontWeight: b.highlight ? 900 : 700,
                  color: b.highlight ? PAPER : "rgba(243,239,231,0.85)",
                  boxShadow: b.highlight
                    ? "0 0 30px rgba(255,51,0,0.3)"
                    : "none",
                }}
              >
                {b.text}
              </div>
            );
          })}
        </AbsoluteFill>
      )}

      {/* LASER FREEZE CUT */}
      {sliceOp > 0 && (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "48%",
            height: 12,
            transform: `translateY(-50%) scaleX(${sliceScale})`,
            opacity: sliceOp,
            background:
              "linear-gradient(90deg, transparent 0%, #ff3300 12%, #ffffff 50%, #ff3300 88%, transparent 100%)",
            boxShadow: "0 0 40px #ff3300, 0 0 100px rgba(255,51,0,0.9)",
          }}
        />
      )}

      {/* SCENE 3: BRUTALIST RESPONSE (432 - 636) */}
      {frame >= 432 && frame < 636 && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "flex-start",
            padding: "0 84px 160px 84px",
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 30,
              fontWeight: 800,
              letterSpacing: "0.18em",
              color: RED,
              marginBottom: 28,
            }}
          >
            OUR ANSWER // 唯一原则
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 138,
              lineHeight: 1.08,
              color: PAPER,
              transform: `scale(${interpolate(ans1, [0, 1], [1.22, 1])})`,
              transformOrigin: "left center",
            }}
          >
            丑话说前头
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 122,
              lineHeight: 1.12,
              color: RED,
              marginTop: 12,
              transform: `scale(${interpolate(ans2, [0, 1], [1.22, 1])})`,
              transformOrigin: "left center",
            }}
          >
            省得以后扯皮。
          </div>

          <div
            style={{
              marginTop: 56,
              display: "flex",
              gap: 18,
              flexWrap: "wrap",
              opacity: interpolate(frame, [478, 496], [0, 1], clamp),
            }}
          >
            {["01 绝不退款", "02 绝无售后", "03 随意倒卖"].map((t) => (
              <span
                key={t}
                style={{
                  padding: "14px 24px",
                  border: "2px solid rgba(243,239,231,0.28)",
                  backgroundColor: "rgba(8,8,7,0.8)",
                  fontFamily: FONT_SANS,
                  fontSize: 32,
                  fontWeight: 800,
                  color: PAPER,
                }}
              >
                {t}
              </span>
            ))}
          </div>
        </AbsoluteFill>
      )}

      {/* SCENE 4: OUTRO (636 - 780) */}
      {frame >= 636 && (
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
              transform: `scale(${interpolate(outroPop, [0, 1], [0.86, 1])})`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 28,
                fontWeight: 800,
                letterSpacing: "0.18em",
                color: DIM,
                marginBottom: 28,
              }}
            >
              TAKE IT OR LEAVE IT
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 120,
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
                fontSize: 120,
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
