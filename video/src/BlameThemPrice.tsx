import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
import batch2 from "./batch2Timelines.json";
import {
  AbsoluteFill,
  Audio,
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

const TL = batch2.price;

const ITEMS = [
  { key: "i1" as const, tag: "01 / 消费对比", name: "一杯网红奶茶", price: "¥32", sub: "半小时喝完，啥也不剩" },
  { key: "i2" as const, tag: "02 / 消费对比", name: "一顿工作外卖", price: "¥45", sub: "吃完就饿，明天继续" },
  { key: "i3" as const, tag: "03 / 消费对比", name: "一张电影票", price: "¥58", sub: "两小时散场，只剩票根" },
];

export const BlameThemPrice: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const brakeAt = TL.brakeFrame;
  const p39At = TL.marks.p39.at;
  const outroAt = TL.marks.outro.at;

  // Which comparison card is active
  let cardIdx = 0;
  for (let i = 0; i < ITEMS.length; i++) {
    if (frame >= TL.marks[ITEMS[i].key].at) {
      cardIdx = i;
    }
  }
  const cur = ITEMS[cardIdx];
  const cardStart = TL.marks[cur.key].at;

  const cardPop = spring({
    frame: Math.max(0, frame - cardStart),
    fps,
    config: { damping: 13, stiffness: 280, mass: 0.65 },
  });

  const p39Pop = spring({
    frame: Math.max(0, frame - p39At),
    fps,
    config: { damping: 11, stiffness: 300, mass: 0.7 },
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 13, stiffness: 230, mass: 0.8 },
  });

  const brakeFlash = frame >= brakeAt && frame < p39At;
  const fadeOut = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], clamp);
  const progressPct = (frame / Math.max(1, durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        opacity: fadeOut,
        perspective: 1200,
      }}
    >
      <Audio src={staticFile("sfx-v9-price.wav")} />

      {/* Background glow */}
      <AbsoluteFill
        style={{
          background:
            frame >= p39At
              ? "radial-gradient(circle at 46% 44%, rgba(255,51,0,0.26) 0%, transparent 62%)"
              : "radial-gradient(circle at 46% 44%, rgba(243,239,231,0.08) 0%, transparent 60%)",
        }}
      />

      {/* PHASE 1: Everyday price cards */}
      {frame < brakeAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 155,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
          }}
        >
          <div
            style={{
              width: "100%",
              backgroundColor: PAPER,
              color: INK,
              padding: "56px 46px",
              boxShadow: "0 30px 90px rgba(0,0,0,0.75)",
              transform: `scale(${interpolate(cardPop, [0, 1], [0.86, 1])}) rotateY(${interpolate(
                cardPop,
                [0, 1],
                [24, 0]
              )}deg)`,
              opacity: cardPop,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 24,
                fontWeight: 800,
                color: "#7a746a",
                letterSpacing: "0.14em",
                marginBottom: 26,
              }}
            >
              {cur.tag}
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 64,
                fontWeight: 900,
                color: INK,
                marginBottom: 24,
              }}
            >
              {cur.name}
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 152,
                fontWeight: 900,
                color: INK,
                lineHeight: 1,
                letterSpacing: "-0.04em",
                marginBottom: 32,
              }}
            >
              {cur.price}
            </div>
            <div
              style={{
                paddingTop: 24,
                borderTop: "3px solid rgba(8,8,7,0.16)",
                fontFamily: FONT_SANS,
                fontSize: 36,
                fontWeight: 700,
                color: "#575249",
              }}
            >
              {cur.sub}
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 2: Hard brake flash */}
      {brakeFlash && (
        <AbsoluteFill
          style={{
            backgroundColor: frame % 4 < 2 ? INK : "#1a0602",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <div
            style={{
              width: "100%",
              height: 10,
              backgroundColor: RED,
              boxShadow: `0 0 40px ${RED}`,
            }}
          />
        </AbsoluteFill>
      )}

      {/* PHASE 3: ¥39 US Pass Ticket explosion */}
      {frame >= p39At && frame < outroAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 150,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
          }}
        >
          <div
            style={{
              width: "100%",
              textAlign: "left",
              transform: `scale(${interpolate(p39Pop, [0, 1], [1.32, 1])})`,
              opacity: p39Pop,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 26,
                fontWeight: 800,
                color: RED,
                letterSpacing: "0.18em",
                marginBottom: 14,
              }}
            >
              🇺🇸 US ENTRY PASS
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 196,
                fontWeight: 900,
                color: RED,
                lineHeight: 0.95,
                letterSpacing: "-0.04em",
                textShadow: "0 0 60px rgba(255,51,0,0.6)",
                marginBottom: 28,
              }}
            >
              ¥39
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 56,
                fontWeight: 900,
                color: PAPER,
                lineHeight: 1.28,
              }}
            >
              够买一张干净的
              <br />
              <span style={{ color: RED }}>美区入场券</span>
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 4: Outro */}
      {frame >= outroAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 150,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
            transform: `scale(${interpolate(outroPop, [0, 1], [0.88, 1])})`,
            opacity: outroPop,
          }}
        >
          <div style={{ textAlign: "center" }}>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 64,
                fontWeight: 900,
                color: PAPER,
                lineHeight: 1.3,
                marginBottom: 32,
              }}
            >
              用一年还是用一天
              <br />
              <span style={{ color: RED }}>看你本事</span>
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
                marginTop: 28,
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 700,
                color: DIM,
                letterSpacing: "0.14em",
              }}
            >
              ¥39 · 售出不退 · 后果自负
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
