import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
import batch2 from "./batch2Timelines.json";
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

const TL = batch2.compare;

const ROUNDS = [
  { lKey: "l1" as const, rKey: "r1" as const, left: "亲，在的呢~", right: "没人", tag: "01 / 售前咨询" },
  { lKey: "l2" as const, rKey: "r2" as const, left: "请问有什么帮您？", right: "自己看", tag: "02 / 教程指引" },
  { lKey: "l3" as const, rKey: "r3" as const, left: "能便宜点吗亲？", right: "一口价", tag: "03 / 讨价还价" },
  { lKey: "l4" as const, rKey: "r4" as const, left: "亲亲给个好评哦~", right: "爱买不买", tag: "04 / 交易态度" },
];

export const BlameThemCompare: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const smashAt = TL.smashFrame;
  const outroAt = TL.marks.outro.at;

  // Determine current active round
  let activeIdx = 0;
  for (let i = 0; i < ROUNDS.length; i++) {
    if (frame >= TL.marks[ROUNDS[i].lKey].at) {
      activeIdx = i;
    }
  }
  const cur = ROUNDS[activeIdx];
  const lAt = TL.marks[cur.lKey].at;
  const rAt = TL.marks[cur.rKey].at;
  const rightShown = frame >= rAt;

  const leftPop = spring({
    frame: Math.max(0, frame - lAt),
    fps,
    config: { damping: 14, stiffness: 280, mass: 0.65 },
  });
  const rightPop = spring({
    frame: Math.max(0, frame - rAt),
    fps,
    config: { damping: 11, stiffness: 320, mass: 0.6 },
  });

  // Smash progress: bottom dark-red half violently crushes top warm half upward
  const smashProg = interpolate(frame, [smashAt, smashAt + 20], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.exp),
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 240, mass: 0.75 },
  });

  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        opacity: fadeOut,
      }}
    >
      <Audio src={staticFile("sfx-v8-compare.wav")} />

      {/* PHASE 1: Top (Others) vs Bottom (BlameThem) split screen */}
      {frame < smashAt + 22 && (
        <AbsoluteFill>
          {/* TOP HALF: Warm cluttered "Others" */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: "48%",
              backgroundColor: "#f7ecd9",
              transform: `translateY(${-smashProg * 980}px)`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              paddingTop: 150,
              paddingLeft: 64,
              paddingRight: 165,
              borderBottom: `8px solid ${RED}`,
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 14,
                marginBottom: 24,
              }}
            >
              <span
                style={{
                  padding: "8px 20px",
                  backgroundColor: "#e8cfa8",
                  color: "#5b4426",
                  fontFamily: FONT_SANS,
                  fontSize: 28,
                  fontWeight: 900,
                }}
              >
                普通卖家
              </span>
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 24,
                  fontWeight: 700,
                  color: "#8c7252",
                }}
              >
                {cur.tag}
              </span>
            </div>

            <div
              style={{
                backgroundColor: "#ffffff",
                border: "3px solid #e2c89f",
                borderRadius: 24,
                padding: "34px 36px",
                boxShadow: "0 14px 36px rgba(91,68,38,0.12)",
                transform: `scale(${interpolate(leftPop, [0, 1], [0.85, 1])})`,
                opacity: leftPop,
              }}
            >
              <div
                style={{
                  fontFamily: FONT_SANS,
                  fontSize: 56,
                  fontWeight: 900,
                  color: "#3d2c17",
                  lineHeight: 1.25,
                }}
              >
                “{cur.left}”
              </div>
            </div>
          </div>

          {/* BOTTOM HALF: Cold Black & Crimson "BlameThem" */}
          <div
            style={{
              position: "absolute",
              top: `${interpolate(smashProg, [0, 1], [48, 0])}%`,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: INK,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              paddingBottom: 340,
              paddingLeft: 64,
              paddingRight: 165,
            }}
          >
            <div style={{ marginBottom: 26 }}>
              <span
                style={{
                  padding: "8px 22px",
                  backgroundColor: RED,
                  color: INK,
                  fontFamily: FONT_MONO,
                  fontSize: 28,
                  fontWeight: 900,
                  letterSpacing: "0.06em",
                }}
              >
                BLAMETHEM.SHOP
              </span>
            </div>

            {rightShown ? (
              <div
                style={{
                  transform: `scale(${interpolate(rightPop, [0, 1], [1.28, 1])})`,
                  opacity: rightPop,
                }}
              >
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 122,
                    fontWeight: 900,
                    color: PAPER,
                    lineHeight: 1.05,
                    letterSpacing: "0.04em",
                    textShadow: "0 0 36px rgba(255,51,0,0.45)",
                  }}
                >
                  {cur.right}
                </div>
                <div
                  style={{
                    marginTop: 18,
                    width: 140,
                    height: 8,
                    backgroundColor: RED,
                  }}
                />
              </div>
            ) : (
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 34,
                  color: "rgba(243,239,231,0.22)",
                  letterSpacing: "0.14em",
                }}
              >
                ...
              </div>
            )}
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 2: Full-screen takeover outro */}
      {frame >= smashAt + 14 && (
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
              background: "radial-gradient(circle at 46% 45%, rgba(255,51,0,0.24) 0%, transparent 62%)",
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
                fontFamily: FONT_SANS,
                fontSize: 76,
                fontWeight: 900,
                color: PAPER,
                lineHeight: 1.2,
                letterSpacing: "0.04em",
                marginBottom: 18,
              }}
            >
              不陪聊 · 不扯皮
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 82,
                fontWeight: 900,
                color: RED,
                marginBottom: 34,
                textShadow: "0 0 42px rgba(255,51,0,0.5)",
              }}
            >
              ¥39 自己拿走
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "16px 38px",
                backgroundColor: RED,
                color: INK,
                fontFamily: FONT_MONO,
                fontSize: 48,
                fontWeight: 900,
                boxShadow: "0 0 48px rgba(255,51,0,0.6)",
              }}
            >
              BlameThem.shop
            </div>
            <div
              style={{
                marginTop: 26,
                fontFamily: FONT_MONO,
                fontSize: 28,
                fontWeight: 700,
                color: DIM,
                letterSpacing: "0.14em",
              }}
            >
              售出不退 · 后果自负
            </div>
          </div>
        </AbsoluteFill>
      )}

      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: `${progressPct}%`,
          height: 6,
          backgroundColor: RED,
          zIndex: 95,
        }}
      />
      <BrandCornerBadge />
    </AbsoluteFill>
  );
};
