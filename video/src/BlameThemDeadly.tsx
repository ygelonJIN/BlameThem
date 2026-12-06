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
const SURFACE = "#141413";
const PAPER = "#f3efe7";
const DIM = "#8c877d";
const RED = "#ff3300";
const AMBER = "#ff9900";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const TL = batch3.deadly;

const ITEMS = [
  {
    key: "d1" as const,
    num: "01",
    title: "刚到手就改密码 / 换辅助邮箱",
    sub: "新环境首日高敏修改，直接触发风控锁死",
    stamp: "秒废",
    color: RED,
  },
  {
    key: "d2" as const,
    num: "02",
    title: "环境地区来回横跳",
    sub: "一小时切三个国家，神仙号也扛不住",
    stamp: "秒废",
    color: RED,
  },
  {
    key: "d3" as const,
    num: "03",
    title: "不开 2FA 两步验证裸奔",
    sub: "异地登录弹验证直接卡死，无解",
    stamp: "高危",
    color: AMBER,
  },
];

export const BlameThemDeadly: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const laserAt = TL.laserFrame;
  const outroAt = TL.marks.outro.at;

  const sliceScale = interpolate(frame, [laserAt, laserAt + 12], [0, 1.08], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });
  const sliceOpacity = interpolate(frame, [laserAt - 1, laserAt + 5, laserAt + 22], [0, 1, 0], clamp);
  const splitOut = interpolate(frame, [laserAt + 4, laserAt + 24], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.exp),
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 230, mass: 0.78 },
  });

  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill style={{ backgroundColor: INK, opacity: fadeOut }}>
      <Audio src={staticFile("sfx-v12-deadly.wav")} />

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
          <AbsoluteFill
            style={{
              background:
                "radial-gradient(circle at 46% 45%, rgba(255,51,0,0.24) 0%, transparent 62%)",
            }}
          />
          <div
            style={{
              textAlign: "center",
              transform: `scale(${interpolate(outroPop, [0, 1], [0.85, 1])})`,
              opacity: outroPop,
              zIndex: 10,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 28,
                fontWeight: 800,
                letterSpacing: "0.16em",
                color: RED,
                marginBottom: 26,
              }}
            >
              FREE SURVIVAL GUIDE // 建议收藏
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 74,
                fontWeight: 900,
                color: PAPER,
                lineHeight: 1.25,
                marginBottom: 16,
              }}
            >
              避坑手册免费放站里顶栏
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 78,
                fontWeight: 900,
                color: RED,
                lineHeight: 1.2,
                marginBottom: 44,
                textShadow: "0 0 38px rgba(255,51,0,0.48)",
              }}
            >
              买不买都能看。
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "16px 40px",
                backgroundColor: RED,
                color: INK,
                fontFamily: FONT_MONO,
                fontSize: 48,
                fontWeight: 900,
                boxShadow: "0 0 46px rgba(255,51,0,0.58)",
              }}
            >
              BlameThem.shop
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* MAIN CARDS LAYER */}
      {frame < laserAt + 28 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            paddingTop: 176,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
            opacity: 1 - splitOut,
            transform: `scale(${1 + splitOut * 0.1})`,
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 26,
              fontWeight: 800,
              color: RED,
              letterSpacing: "0.14em",
              marginBottom: 14,
            }}
          >
            ANTI-BAN CHECKLIST // 保命指南
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontSize: 64,
              fontWeight: 900,
              color: PAPER,
              lineHeight: 1.18,
              marginBottom: 42,
            }}
          >
            拿到干净美区号
            <br />
            <span style={{ color: RED }}>这 3 条千万别碰</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
            {ITEMS.map((item) => {
              const cardAt = TL.marks[item.key].at;
              const stampAt = TL.stampFrames[item.key];
              if (frame < cardAt) return null;

              const cardPop = spring({
                frame: frame - cardAt,
                fps,
                config: { damping: 14, stiffness: 260, mass: 0.7 },
              });
              const stamped = frame >= stampAt;
              const stampPop = spring({
                frame: Math.max(0, frame - stampAt),
                fps,
                config: { damping: 10, stiffness: 360, mass: 0.55 },
              });

              return (
                <div
                  key={item.key}
                  style={{
                    position: "relative",
                    padding: "28px 32px",
                    backgroundColor: SURFACE,
                    border: stamped
                      ? `2px solid ${item.color}`
                      : "2px solid rgba(243,239,231,0.16)",
                    boxShadow: stamped
                      ? `0 12px 36px ${item.color}33`
                      : "0 10px 28px rgba(0,0,0,0.45)",
                    transform: `translateX(${interpolate(cardPop, [0, 1], [-48, 0])}px)`,
                    opacity: cardPop,
                    overflow: "hidden",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "baseline", gap: 18, marginBottom: 10 }}>
                    <span
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 34,
                        fontWeight: 900,
                        color: RED,
                      }}
                    >
                      {item.num}
                    </span>
                    <span
                      style={{
                        fontFamily: FONT_SANS,
                        fontSize: 42,
                        fontWeight: 900,
                        color: PAPER,
                      }}
                    >
                      {item.title}
                    </span>
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_SANS,
                      fontSize: 29,
                      fontWeight: 600,
                      color: DIM,
                      paddingLeft: 56,
                    }}
                  >
                    {item.sub}
                  </div>

                  {/* Heavy Stamp */}
                  {stamped && (
                    <div
                      style={{
                        position: "absolute",
                        right: 26,
                        top: "50%",
                        transform: `translateY(-50%) rotate(-12deg) scale(${interpolate(
                          stampPop,
                          [0, 1],
                          [2.1, 1]
                        )})`,
                        opacity: stampPop,
                        padding: "8px 22px",
                        border: `5px solid ${item.color}`,
                        backgroundColor: "rgba(8,8,7,0.88)",
                        fontFamily: FONT_SANS,
                        fontSize: 44,
                        fontWeight: 900,
                        color: item.color,
                        letterSpacing: "0.08em",
                        boxShadow: `0 0 28px ${item.color}55`,
                      }}
                    >
                      {item.stamp}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </AbsoluteFill>
      )}

      {/* Horizontal Crimson Laser */}
      {sliceOpacity > 0 && (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "50%",
            height: 12,
            transform: `translateY(-50%) scaleX(${sliceScale})`,
            opacity: sliceOpacity,
            background:
              "linear-gradient(90deg, transparent 0%, #ff3300 12%, #ffffff 50%, #ff3300 88%, transparent 100%)",
            boxShadow: "0 0 40px #ff3300, 0 0 100px rgba(255,51,0,0.9)",
            zIndex: 85,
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
