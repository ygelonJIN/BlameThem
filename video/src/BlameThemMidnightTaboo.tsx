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

const TL = batch4Timelines.taboo;

const INK = "#080807";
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

const WAVE_BARS = Array.from({ length: 24 }, (_, i) => i);

const FLASH_CARDS = [
  { tag: "01 // GATE", title: "后果自负", sub: "激光劈开入场封条", bg: INK, fg: PAPER, acc: RED },
  { tag: "02 // CODE", title: "404 退款", sub: "源码压根没写退款键", bg: PAPER, fg: INK, acc: RED },
  { tag: "03 // RULE", title: "售出不退", sub: "绝无售后 · 爱买不买", bg: RED, fg: INK, acc: PAPER },
  { tag: "04 // END", title: "交易终止。", sub: "××××××××××", bg: INK, fg: PAPER, acc: RED },
];

export const BlameThemMidnightTaboo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const c3 = TL.c3Frame;
  const c2 = TL.c2Frame;
  const c1 = TL.c1Frame;
  const flashStart = TL.flashStartFrame;
  const crtOff = TL.crtOffFrame;
  const outroFrame = TL.outroFrame;

  // CRT Power-ON & Power-OFF
  const crtOnY = interpolate(frame, [0, 10], [0.008, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const crtOnX = interpolate(frame, [0, 5], [0.25, 1], clamp);
  const offPhase1 = interpolate(frame, [crtOff, crtOff + 7], [1, 0.008], { ...clamp, easing: Easing.in(Easing.cubic) });
  const offPhase2 = interpolate(frame, [crtOff + 6, crtOff + 13], [1, 0], { ...clamp, easing: Easing.in(Easing.cubic) });
  const isTurningOff = frame >= crtOff && frame < outroFrame;

  // Live VHS surveillance timecode (always ticking every frame!)
  const ms = String(Math.floor(((frame % 60) / 60) * 100)).padStart(2, "0");
  const sec = String(22 + Math.floor(frame / 60)).padStart(2, "0");

  const s1 = spring({ frame: Math.max(0, frame - 8), fps, config: { damping: 14, stiffness: 280 } });
  const sSub = spring({ frame: Math.max(0, frame - TL.items.sub.startFrame), fps, config: { damping: 12, stiffness: 320 } });

  const countVal = frame >= c1 ? "01" : frame >= c2 ? "02" : "03";
  const countStart = frame >= c1 ? c1 : frame >= c2 ? c2 : c3;
  const countSpring = spring({ frame: Math.max(0, frame - countStart), fps, config: { damping: 11, stiffness: 340 } });

  const flashIdx = Math.min(3, Math.max(0, Math.floor((frame - flashStart) / 18)));
  const flashCard = FLASH_CARDS[flashIdx];
  const outroAlpha = interpolate(frame, [outroFrame, outroFrame + 14], [0, 1], clamp);

  return (
    <AbsoluteFill style={{ backgroundColor: "#000000", overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v19-taboo.wav")} />

      {/* ==================== CRT / VHS SURVEILLANCE TUBE ==================== */}
      {frame < outroFrame && (
        <AbsoluteFill
          style={{
            transform: `scaleX(${isTurningOff ? offPhase2 : crtOnX}) scaleY(${isTurningOff ? offPhase1 : crtOnY})`,
            transformOrigin: "center center",
            backgroundColor: INK,
            overflow: "hidden",
          }}
        >
          {/* SCENE 1: LIVE SURVEILLANCE CAMERA HUD (ZERO STATIC FRAMES) */}
          {frame < c3 && (
            <AbsoluteFill style={{ padding: "110px 64px 340px 64px", justifyContent: "space-between" }}>
              {/* Top REC bar */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      backgroundColor: RED,
                      boxShadow: `0 0 22px ${RED}`,
                      opacity: frame % 20 < 12 ? 1 : 0.15,
                    }}
                  />
                  <span style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 900, color: RED }}>
                    REC
                  </span>
                </div>
                <span style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 700, color: PAPER }}>
                  03:14:{sec}.{ms}
                </span>
              </div>

              {/* Center viewfinder box */}
              <div
                style={{
                  position: "relative",
                  padding: "64px 44px",
                  border: "2px solid rgba(243,239,231,0.22)",
                  backgroundColor: "rgba(255,51,0,0.06)",
                  textAlign: "center",
                  transform: `scale(${interpolate(frame, [0, c3], [0.96, 1.05], clamp)})`,
                }}
              >
                {/* 4 viewfinder corner brackets */}
                <div style={{ position: "absolute", top: -3, left: -3, width: 36, height: 36, borderTop: `6px solid ${RED}`, borderLeft: `6px solid ${RED}` }} />
                <div style={{ position: "absolute", top: -3, right: -3, width: 36, height: 36, borderTop: `6px solid ${RED}`, borderRight: `6px solid ${RED}` }} />
                <div style={{ position: "absolute", bottom: -3, left: -3, width: 36, height: 36, borderBottom: `6px solid ${RED}`, borderLeft: `6px solid ${RED}` }} />
                <div style={{ position: "absolute", bottom: -3, right: -3, width: 36, height: 36, borderBottom: `6px solid ${RED}`, borderRight: `6px solid ${RED}` }} />

                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontWeight: 900,
                    fontSize: 96,
                    lineHeight: 1.12,
                    color: PAPER,
                    transform: `translateY(${interpolate(s1, [0, 1], [40, 0])}px)`,
                  }}
                >
                  半夜别开这个
                  <br />
                  <span style={{ color: RED }}>黑红网站</span>
                </div>

                {frame >= TL.items.sub.startFrame - 2 && (
                  <div
                    style={{
                      marginTop: 34,
                      display: "inline-block",
                      backgroundColor: RED,
                      color: INK,
                      padding: "12px 30px",
                      fontFamily: FONT_SANS,
                      fontWeight: 900,
                      fontSize: 52,
                      transform: `scale(${interpolate(sSub, [0, 1], [1.4, 1])})`,
                    }}
                  >
                    三秒直接劝退
                  </div>
                )}
              </div>

              {/* Bottom live bouncing audio waveform bars */}
              <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", height: 96, gap: 8 }}>
                {WAVE_BARS.map((i) => {
                  const h = 18 + Math.abs(Math.sin(frame * 0.24 + i * 0.65)) * 74;
                  return (
                    <div
                      key={i}
                      style={{
                        flex: 1,
                        height: h,
                        backgroundColor: i % 4 === 0 ? RED : "rgba(243,239,231,0.35)",
                      }}
                    />
                  );
                })}
              </div>
            </AbsoluteFill>
          )}

          {/* SCENE 2: 3-2-1 RADAR COUNTDOWN */}
          {frame >= c3 && frame < flashStart && (
            <AbsoluteFill style={{ backgroundColor: INK, justifyContent: "center", alignItems: "center", paddingBottom: 200 }}>
              <div
                style={{
                  position: "absolute",
                  width: 520,
                  height: 520,
                  borderRadius: "50%",
                  border: `4px solid ${RED}`,
                  transform: `scale(${interpolate(frame - countStart, [0, 16], [0.55, 1.9], clamp)})`,
                  opacity: interpolate(frame - countStart, [0, 16], [0.92, 0], clamp),
                }}
              />
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontWeight: 900,
                  fontSize: 330,
                  lineHeight: 1,
                  color: countVal === "01" ? RED : PAPER,
                  transform: `scale(${interpolate(countSpring, [0, 1], [1.5, 1])})`,
                  textShadow: `10px 0 0 rgba(255,51,0,0.48), -10px 0 0 rgba(243,239,231,0.22)`,
                }}
              >
                {countVal}
              </div>
            </AbsoluteFill>
          )}

          {/* SCENE 3: 4-BEAT HYPER-FLASH MONTAGE */}
          {frame >= flashStart && (
            <AbsoluteFill
              style={{
                backgroundColor: flashCard.bg,
                justifyContent: "center",
                alignItems: "center",
                padding: "0 72px 220px 72px",
              }}
            >
              <div style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 800, letterSpacing: "0.22em", color: flashCard.acc, marginBottom: 28 }}>
                {flashCard.tag}
              </div>
              <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 164, color: flashCard.fg, textAlign: "center", lineHeight: 1.05 }}>
                {flashCard.title}
              </div>
              <div style={{ marginTop: 34, fontFamily: FONT_MONO, fontSize: 38, fontWeight: 700, color: flashCard.acc }}>
                {flashCard.sub}
              </div>
            </AbsoluteFill>
          )}

          {isTurningOff && (
            <AbsoluteFill
              style={{
                backgroundColor: "#ffffff",
                opacity: interpolate(frame, [crtOff, crtOff + 6], [0, 0.94], clamp),
              }}
            />
          )}

          <AbsoluteFill
            style={{
              pointerEvents: "none",
              background:
                "repeating-linear-gradient(0deg, rgba(255,255,255,0.035) 0px, rgba(255,255,255,0.035) 2px, transparent 2px, transparent 6px)",
            }}
          />
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 4: DEADPAN PITCH-BLACK OUTRO ==================== */}
      {frame >= outroFrame && (
        <AbsoluteFill
          style={{
            backgroundColor: "#000000",
            justifyContent: "center",
            alignItems: "center",
            padding: "0 80px 220px 80px",
            opacity: outroAlpha,
          }}
        >
          <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 96, color: PAPER, letterSpacing: "0.04em" }}>
            都说了，别打开。
          </div>
          <div style={{ marginTop: 52, fontFamily: FONT_MONO, fontSize: 64, fontWeight: 800, color: DIM }}>
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
