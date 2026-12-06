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
import batch3Timelines from "./batch3Timelines.json";

const TL = batch3Timelines.quiz as {
  durationInFrames: number;
  q1StampFrame: number;
  q2StampFrame: number;
  q3CheckFrame: number;
  passFrame: number;
  outroFrame: number;
  items: Record<string, { startFrame: number; endFrame: number; startSec: number; durSec: number }>;
};

const INK = "#080807";
const PAPER = "#f3efe7";
const DIM = "#767167";
const RED = "#ff3300";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO =
  '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const QUESTIONS = [
  {
    num: "01",
    q: "到手第一天，会手痒乱改密码资料吗？",
    optA: "会，先改一遍再说",
    optB: "不会，按教程养护",
    pickA: true,
    stamp: "ELIMINATED // 直接淘汰",
    key: "q1",
  },
  {
    num: "02",
    q: "自己操作搞崩了，会找人工客服哭诉吗？",
    optA: "会，必须给我售后",
    optB: "不会，愿赌服输",
    pickA: true,
    stamp: "404 // 压根没客服",
    key: "q2",
  },
  {
    num: "03",
    q: "能接受售出不退、绝无售后、后果自负吗？",
    optA: "不能，太狂了",
    optB: "能，丑话说死最省心",
    pickA: false,
    stamp: "PASSED // 校验通过",
    key: "q3",
  },
];

export const BlameThemQuiz: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const q1End = TL.items.q2.startFrame;
  const q2End = TL.items.q3.startFrame;
  const passFrame = TL.passFrame;
  const outroFrame = TL.outroFrame;

  const activeIdx = frame < q1End ? 0 : frame < q2End ? 1 : 2;
  const qItem = QUESTIONS[activeIdx];
  const qStart = activeIdx === 0 ? 0 : activeIdx === 1 ? q1End : q2End;
  const qNext = activeIdx === 0 ? q1End : activeIdx === 1 ? q2End : passFrame;
  const stampFrame =
    activeIdx === 0 ? TL.q1StampFrame : activeIdx === 1 ? TL.q2StampFrame : TL.q3CheckFrame;

  const cardIn = spring({
    frame: Math.max(0, frame - qStart),
    fps,
    config: { damping: 14, stiffness: 280 },
  });
  const cardOut = interpolate(frame, [qNext - 10, qNext], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });

  const stamped = frame >= stampFrame;
  const stampSpring = spring({
    frame: Math.max(0, frame - stampFrame),
    fps,
    config: { damping: 11, stiffness: 360 },
  });

  // Continuous live countdown bar across the active question
  const timerP = interpolate(frame, [qStart, qNext], [1, 0], clamp);

  const passSpring = spring({
    frame: Math.max(0, frame - passFrame),
    fps,
    config: { damping: 12, stiffness: 300 },
  });
  const outroP = spring({
    frame: Math.max(0, frame - outroFrame),
    fps,
    config: { damping: 14, stiffness: 260 },
  });

  return (
    <AbsoluteFill style={{ backgroundColor: PAPER, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v13-quiz.wav")} />

      {/* ==================== SCENE 1-3: LIVE SECURITY EXAM CARDS (WHITE PAPER WORLD) ==================== */}
      {frame < passFrame + 4 && (
        <AbsoluteFill style={{ padding: "110px 64px 340px 64px", justifyContent: "space-between" }}>
          {/* Top exam header + live shrinking timer bar */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 30, fontWeight: 900, color: RED, letterSpacing: "0.14em" }}>
                ENTRY TEST // 入场劝退测试
              </span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 42, fontWeight: 900, color: INK }}>
                {qItem.num} <span style={{ color: DIM }}>/ 03</span>
              </span>
            </div>
            <div style={{ marginTop: 18, width: "100%", height: 10, backgroundColor: "rgba(8,8,7,0.12)" }}>
              <div style={{ width: `${timerP * 100}%`, height: "100%", backgroundColor: RED }} />
            </div>
          </div>

          {/* Animated question card that flies in & flings out */}
          <div
            style={{
              position: "relative",
              backgroundColor: "#ffffff",
              border: `4px solid ${INK}`,
              padding: "56px 46px",
              boxShadow: "16px 16px 0px #080807",
              transform: `translateX(${interpolate(cardIn, [0, 1], [160, 0]) - cardOut * 950}px) rotate(${-cardOut * 14}deg)`,
              opacity: 1 - cardOut * 0.4,
            }}
          >
            <div style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 800, color: RED, marginBottom: 18 }}>
              QUESTION {qItem.num}
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 70,
                lineHeight: 1.2,
                color: INK,
                marginBottom: 46,
              }}
            >
              {qItem.q}
            </div>

            {/* Option A */}
            <div
              style={{
                padding: "28px 32px",
                border: `3px solid ${stamped && qItem.pickA ? RED : "rgba(8,8,7,0.28)"}`,
                backgroundColor: stamped && qItem.pickA ? "rgba(255,51,0,0.12)" : PAPER,
                marginBottom: 22,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span style={{ fontFamily: FONT_SANS, fontWeight: 800, fontSize: 42, color: INK }}>
                A. {qItem.optA}
              </span>
              {stamped && qItem.pickA && (
                <span style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 38, color: RED }}>×</span>
              )}
            </div>

            {/* Option B */}
            <div
              style={{
                padding: "28px 32px",
                border: `3px solid ${stamped && !qItem.pickA ? INK : "rgba(8,8,7,0.28)"}`,
                backgroundColor: stamped && !qItem.pickA ? INK : PAPER,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span
                style={{
                  fontFamily: FONT_SANS,
                  fontWeight: 800,
                  fontSize: 42,
                  color: stamped && !qItem.pickA ? PAPER : INK,
                }}
              >
                B. {qItem.optB}
              </span>
              {stamped && !qItem.pickA && (
                <span style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 38, color: RED }}>✓</span>
              )}
            </div>

            {/* Slam stamp */}
            {stamped && (
              <div
                style={{
                  position: "absolute",
                  left: 36,
                  right: 36,
                  top: "42%",
                  backgroundColor: qItem.pickA ? RED : INK,
                  color: qItem.pickA ? INK : PAPER,
                  border: `5px solid ${INK}`,
                  padding: "22px 28px",
                  textAlign: "center",
                  fontFamily: FONT_MONO,
                  fontWeight: 900,
                  fontSize: 46,
                  letterSpacing: "0.06em",
                  transform: `rotate(${qItem.pickA ? -5 : 3}deg) scale(${interpolate(stampSpring, [0, 1], [1.75, 1])})`,
                  boxShadow: "0 18px 40px rgba(0,0,0,0.35)",
                }}
              >
                {qItem.stamp}
              </div>
            )}
          </div>

          {/* Bottom live status ticker */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontFamily: FONT_MONO,
              fontSize: 24,
              fontWeight: 700,
              color: DIM,
            }}
          >
            <span>BLAMETHEM.SHOP // EXAM MODE</span>
            <span>评论区报第几题被劝退</span>
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 4: ACCESS GRANTED INVERT BLAST ==================== */}
      {frame >= passFrame && frame < outroFrame + 4 && (
        <AbsoluteFill
          style={{
            backgroundColor: RED,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 72px 240px 72px",
          }}
        >
          <div style={{ textAlign: "center", transform: `scale(${interpolate(passSpring, [0, 1], [1.45, 1])})` }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 900, color: INK, letterSpacing: "0.22em", marginBottom: 24 }}>
              3 / 3 PASSED
            </div>
            <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 152, color: INK, lineHeight: 1.05 }}>
              准许入场
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 5: OUTRO ==================== */}
      {frame >= outroFrame && (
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
              fontSize: 66,
              color: PAPER,
              textAlign: "center",
              transform: `translateY(${interpolate(outroP, [0, 1], [36, 0])}px)`,
            }}
          >
            评论区报一下，你第几题被劝退？
          </div>
          <div style={{ marginTop: 42, width: 130, height: 5, backgroundColor: RED }} />
          <div style={{ marginTop: 42, fontFamily: FONT_MONO, fontSize: 80, fontWeight: 900, color: PAPER }}>
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
