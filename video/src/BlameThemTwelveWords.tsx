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

const TL = batch4Timelines.twelve;

const INK = "#080807";
const PAPER = "#f3efe7";
const RED = "#ff3300";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO =
  '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const CONTRACT_LINES = Array.from({ length: 30 }, (_, i) =>
  `第 ${i + 1} 条 本用户服务协议及补充免责条款共三万一千四百八十二字，凡点击确认者均视为已逐字审阅全部法律约束条款并放弃一切后续异议与追诉权利……`
);

const WhiteContract: React.FC<{ frame: number; h2Start: number; h2Spring: number }> = ({
  frame,
  h2Start,
  h2Spring,
}) => {
  const pageNum = Math.min(284, Math.floor(1 + frame * 2.6));
  const scrollY = frame * 16;

  return (
    <AbsoluteFill style={{ backgroundColor: PAPER, padding: "96px 64px 320px 64px", overflow: "hidden" }}>
      {/* Paper header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          borderBottom: `4px solid ${INK}`,
          paddingBottom: 20,
          marginBottom: 24,
        }}
      >
        <div>
          <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 52, color: INK }}>
            别人家的用户协议
          </div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 26, color: "#52504a", marginTop: 6 }}>
            31,482 WORDS · 密密麻麻看不完
          </div>
        </div>
        <div style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 48, color: RED }}>
          P.{String(pageNum).padStart(3, "0")}
        </div>
      </div>

      {/* Fast scrolling contract text */}
      <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
        <div style={{ transform: `translateY(${-scrollY}px)` }}>
          {CONTRACT_LINES.map((ln, idx) => (
            <p
              key={idx}
              style={{
                fontFamily: FONT_SANS,
                fontSize: 26,
                lineHeight: 1.55,
                color: idx % 2 === 0 ? "#24221f" : "#625e57",
                margin: "0 0 14px 0",
              }}
            >
              {ln}
            </p>
          ))}
        </div>

        {/* Red stamp slamming onto the white paper at h2 */}
        {frame >= h2Start && (
          <div
            style={{
              position: "absolute",
              left: 10,
              right: 10,
              top: "22%",
              backgroundColor: INK,
              border: `6px solid ${RED}`,
              padding: "36px 32px",
              transform: `rotate(-3deg) scale(${interpolate(h2Spring, [0, 1], [1.6, 1])})`,
              boxShadow: "0 24px 60px rgba(0,0,0,0.45)",
            }}
          >
            <div style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 800, color: RED, letterSpacing: "0.14em" }}>
              BLAMETHEM.SHOP
            </div>
            <div style={{ fontFamily: FONT_SANS, fontSize: 102, fontWeight: 900, color: PAPER, marginTop: 8 }}>
              他的只有 12 字
            </div>
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

export const BlameThemTwelveWords: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const h2Start = TL.items.h2.startFrame;
  const cleaveFrame = TL.cleaveFrame;
  const w1 = TL.items.w1.startFrame;
  const w2 = TL.items.w2.startFrame;
  const w3 = TL.items.w3.startFrame;
  const outroStart = TL.outroFrame;

  const h2Spring = spring({ frame: Math.max(0, frame - h2Start), fps, config: { damping: 11, stiffness: 340 } });
  const splitP = interpolate(frame, [cleaveFrame, cleaveFrame + 16], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });

  const activeBeat =
    frame >= outroStart ? 4 : frame >= w3 ? 3 : frame >= w2 ? 2 : frame >= w1 ? 1 : 0;
  const beatStart = activeBeat === 3 ? w3 : activeBeat === 2 ? w2 : w1;
  const beatSpring = spring({
    frame: Math.max(0, frame - beatStart),
    fps,
    config: { damping: 12, stiffness: 340, mass: 0.65 },
  });
  const beatDrift = interpolate(frame - beatStart, [0, 60], [1, 1.07], clamp);

  const outroP = spring({ frame: Math.max(0, frame - outroStart), fps, config: { damping: 14, stiffness: 260 } });

  return (
    <AbsoluteFill style={{ backgroundColor: INK, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v16-twelve.wav")} />

      {/* ==================== SCENE 2 (UNDERNEATH SPLIT): 3-BEAT INVERT SLAMS ==================== */}
      {frame >= cleaveFrame && frame < outroStart + 4 && (
        <AbsoluteFill
          style={{
            backgroundColor: activeBeat === 3 ? RED : activeBeat === 2 ? PAPER : INK,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 72px 240px 72px",
          }}
        >
          {activeBeat >= 1 && activeBeat <= 3 && (
            <div style={{ textAlign: "center", transform: `scale(${beatDrift})` }}>
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 40,
                  fontWeight: 900,
                  letterSpacing: "0.24em",
                  color: activeBeat === 3 ? INK : RED,
                  marginBottom: 26,
                }}
              >
                0{activeBeat} / 03
              </div>
              <div
                style={{
                  fontFamily: FONT_SANS,
                  fontWeight: 900,
                  fontSize: 188,
                  lineHeight: 1.02,
                  color: activeBeat === 1 ? PAPER : INK,
                  transform: `scale(${interpolate(beatSpring, [0, 1], [1.45, 1])})`,
                }}
              >
                {activeBeat === 1 ? "售出不退" : activeBeat === 2 ? "绝无售后" : "爱买不买"}
              </div>
              <div
                style={{
                  display: "inline-block",
                  marginTop: 42,
                  padding: "12px 28px",
                  border: `3px solid ${activeBeat === 3 ? INK : RED}`,
                  fontFamily: FONT_MONO,
                  fontSize: 30,
                  fontWeight: 800,
                  letterSpacing: "0.14em",
                  color: activeBeat === 3 ? INK : activeBeat === 2 ? RED : PAPER,
                }}
              >
                {activeBeat === 1
                  ? "ALL SALES FINAL"
                  : activeBeat === 2
                  ? "ZERO SUPPORT"
                  : "TAKE IT OR LEAVE IT"}
              </div>
            </div>
          )}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 1: STARK WHITE CONTRACT + DIAGONAL LASER CLEAVE ==================== */}
      {frame <= cleaveFrame + 16 && (
        <AbsoluteFill>
          <AbsoluteFill
            style={{
              clipPath: "polygon(0 0, 100% 0, 100% 38%, 0 62%)",
              transform: `translate(${-splitP * 280}px, ${-splitP * 400}px) rotate(${-splitP * 10}deg)`,
              opacity: 1 - splitP * 0.7,
            }}
          >
            <WhiteContract frame={frame} h2Start={h2Start} h2Spring={h2Spring} />
          </AbsoluteFill>

          <AbsoluteFill
            style={{
              clipPath: "polygon(0 62%, 100% 38%, 100% 100%, 0 100%)",
              transform: `translate(${splitP * 280}px, ${splitP * 400}px) rotate(${splitP * 10}deg)`,
              opacity: 1 - splitP * 0.7,
            }}
          >
            <WhiteContract frame={frame} h2Start={h2Start} h2Spring={h2Spring} />
          </AbsoluteFill>

          {frame >= cleaveFrame - 3 && frame <= cleaveFrame + 11 && (
            <div
              style={{
                position: "absolute",
                left: -180,
                right: -180,
                top: "49%",
                height: 16,
                backgroundColor: "#ffffff",
                boxShadow: `0 0 40px ${RED}, 0 0 90px ${RED}`,
                transform: `rotate(-22deg) scaleX(${interpolate(frame, [cleaveFrame - 3, cleaveFrame + 4], [0, 1.2], clamp)})`,
                opacity: interpolate(frame, [cleaveFrame + 4, cleaveFrame + 11], [1, 0], clamp),
              }}
            />
          )}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 3: OUTRO ==================== */}
      {frame >= outroStart && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 80px 220px 80px",
          }}
        >
          <div
            style={{
              fontFamily: FONT_SANS,
              fontWeight: 900,
              fontSize: 82,
              color: PAPER,
              transform: `translateY(${interpolate(outroP, [0, 1], [45, 0])}px)`,
            }}
          >
            丑话说死，彼此省心
          </div>
          <div style={{ marginTop: 42, width: 130, height: 5, backgroundColor: RED }} />
          <div
            style={{
              marginTop: 42,
              fontFamily: FONT_MONO,
              fontSize: 80,
              fontWeight: 900,
              color: PAPER,
            }}
          >
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
