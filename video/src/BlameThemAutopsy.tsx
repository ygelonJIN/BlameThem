import React from "react";
import { AbsoluteFill, Audio, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import timelines from "./batch6Timelines.json";

const TL = timelines.autopsy;
const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, monospace';

const CAUSES = [
  {
    idx: "01",
    title: "刚到手就挂万人共享脏环境",
    detail: "高危黑产 ASN · 同 IP 数千人混用",
    stamp: "致死量",
    risk: 94,
    at: TL.c1At,
    stampAt: TL.c1Stamp,
  },
  {
    idx: "02",
    title: "三分钟连跳三大洲",
    detail: "美 → 日 → 新跨区瞬移，触发风控红线",
    stamp: "瞬间暴毙",
    risk: 99,
    at: TL.c2At,
    stampAt: TL.c2Stamp,
  },
  {
    idx: "03",
    title: "弹验证不看站内自救攻略",
    detail: "无视冷门区降级教程，原地狂点十次重试",
    stamp: "抢救无效",
    risk: 100,
    at: TL.c3At,
    stampAt: TL.c3Stamp,
  },
];

export const BlameThemAutopsy: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const isVerdict = frame >= TL.verdictAt;
  const verdictIn = spring({ frame: Math.max(0, frame - TL.verdictAt), fps, config: { damping: 16, stiffness: 150 } });
  const endOpacity = interpolate(frame, [TL.endStart, TL.endStart + 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Continuous subtle camera push so the frame is NEVER frozen
  const pageScale = interpolate(frame, [0, TL.verdictAt], [1.0, 1.045], { extrapolateRight: "clamp" });

  // Active card index for tracking red forensic scanner crosshair
  const activeIdx = frame >= TL.c3At ? 2 : frame >= TL.c2At ? 1 : frame >= TL.c1At ? 0 : -1;
  const scanY = activeIdx >= 0 ? 520 + activeIdx * 285 + Math.sin(frame * 0.14) * 35 : 310 + Math.sin(frame * 0.1) * 40;
  const scanX = 540 + Math.cos(frame * 0.09) * 280;

  // Live ECG polyline (beats intensely then flatlines with continuous moving cursor dot)
  const ecgPoints: string[] = [];
  for (let x = 0; x <= 900; x += 10) {
    const phase = ((x - frame * 8) % 220 + 220) % 220;
    let y = 55;
    if (frame < 63) {
      if (Math.abs(phase - 110) < 10) y = 10;
      else if (Math.abs(phase - 124) < 8) y = 95;
      else if (Math.abs(phase - 92) < 10) y = 40;
    } else {
      const flat = Math.min(1, (frame - 63) / 10);
      const beat = Math.abs(phase - 110) < 10 ? -42 : Math.abs(phase - 124) < 8 ? 38 : 0;
      y = 55 + beat * (1 - flat) + Math.sin(x * 0.05 + frame * 0.3) * 1.4;
    }
    ecgPoints.push(`${x},${y.toFixed(1)}`);
  }

  // Live BPM readout
  const bpm = frame < 55 ? Math.round(138 + Math.sin(frame * 0.4) * 18 + frame * 0.9) : frame < 63 ? Math.round(lerp(185, 0, (frame - 55) / 8)) : 0;

  // Continuous scrolling marquee offset
  const marqueeX = -(frame * 3.5) % 900;

  // Live 14-bar voice waveform visualizer
  const waveBars = Array.from({ length: 14 }, (_, i) => {
    const active = frame < TL.endStart;
    const h = active ? 10 + Math.abs(Math.sin(frame * 0.28 + i * 0.9) * Math.cos(frame * 0.13 + i * 0.4)) * 34 : 6;
    return h;
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "#f2ede2", fontFamily: FONT_SANS, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v26-autopsy.wav")} />

      {/* Moving Forensic Paper Grid + Diagonal Caution Strip */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(18,16,14,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(18,16,14,0.05) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          backgroundPosition: `${(frame * 0.6) % 48}px ${(frame * 0.6) % 48}px`,
        }}
      />

      {/* Top Continuous Caution Ticker */}
      {!isVerdict && (
        <div
          style={{
            position: "absolute",
            top: 46,
            left: 0,
            right: 0,
            height: 44,
            backgroundColor: "#141311",
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
          }}
        >
          <div
            style={{
              whiteSpace: "nowrap",
              fontFamily: FONT_MONO,
              fontSize: 22,
              fontWeight: 800,
              color: "#ff331a",
              letterSpacing: "0.14em",
              transform: `translateX(${marqueeX}px)`,
            }}
          >
            {"CASE #8842 // FORENSIC AUTOPSY // SURVIVAL: 03:00 // SELF-SERVICE NO WARRANTY // ".repeat(4)}
          </div>
        </div>
      )}

      {/* PHASE 1: 米白法医解剖档案卷宗 */}
      <AbsoluteFill
        style={{
          padding: "118px 72px 360px 72px",
          transform: isVerdict ? `translateY(${-verdictIn * 1960}px)` : `scale(${pageScale})`,
          transformOrigin: "center 35%",
        }}
      >
        {/* Header + Live Waveform */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "4px solid #141311",
            paddingBottom: 20,
          }}
        >
          <div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 24, fontWeight: 800, color: "#cc2211", letterSpacing: "0.1em" }}>
              FORENSIC REPORT // REC {String(Math.floor(frame / 60)).padStart(2, "0")}:{String(frame % 60).padStart(2, "0")}
            </div>
            <div style={{ fontSize: 58, fontWeight: 900, color: "#141311", marginTop: 4 }}>账号死因解剖报告</div>
          </div>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 5, height: 48 }}>
            {waveBars.map((h, i) => (
              <div key={i} style={{ width: 6, height: h, backgroundColor: i % 3 === 0 ? "#cc2211" : "#141311" }} />
            ))}
          </div>
        </div>

        {/* Vital Stats & Live Flatlining ECG */}
        <div
          style={{
            marginTop: 24,
            backgroundColor: "#141311",
            padding: "20px 26px",
            borderRadius: 6,
            color: "#f2ede2",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONT_MONO, fontSize: 25 }}>
            <span style={{ color: "#999388" }}>HEART RATE: <b style={{ color: bpm === 0 ? "#ff331a" : "#16e88a" }}>{bpm} BPM</b></span>
            <span style={{ color: frame >= 63 ? "#ff331a" : "#16e88a", fontWeight: 800 }}>
              {frame >= 63 ? (frame % 24 < 14 ? "● FLATLINE · DEAD" : "○ FLATLINE · DEAD") : "● MONITORING"}
            </span>
          </div>
          <svg width="100%" height="104" viewBox="0 0 900 104" style={{ marginTop: 10 }}>
            <polyline fill="none" stroke={frame >= 63 ? "#ff331a" : "#16e88a"} strokeWidth="4.5" points={ecgPoints.join(" ")} />
            {/* Moving scan cursor dot on ECG */}
            <circle cx={(frame * 14) % 900} cy={55} r="7" fill="#fff" opacity="0.85" />
          </svg>
        </div>

        {/* 3 Autopsy Causes with Typing, Live Risk Bar, Laser Sweep & Heavy Stamp Slams */}
        <div style={{ marginTop: 28, display: "flex", flexDirection: "column", gap: 24 }}>
          {CAUSES.map((c, idx) => {
            const visible = frame >= c.at;
            const localF = Math.max(0, frame - c.at);
            const cardIn = spring({ frame: localF, fps, config: { damping: 14, stiffness: 190 } });
            const stamped = frame >= c.stampAt;
            const stampLocal = Math.max(0, frame - c.stampAt);
            const stampSpring = spring({ frame: stampLocal, fps, config: { damping: 10, stiffness: 280 } });
            // Local damped micro-recoil on the card only (never full screen!)
            const recoilY = stamped && stampLocal < 14 ? Math.sin(stampLocal * 1.4) * Math.exp(-stampLocal * 0.25) * 10 : 0;

            const typedChars = visible ? Math.min(c.detail.length, Math.floor(localF * 0.85)) : 0;
            const riskPct = visible ? Math.min(c.risk, Math.floor(localF * 2.4)) : 0;
            const scanSweepX = ((frame * 12 + idx * 190) % 1060) - 120;

            return (
              <div
                key={c.idx}
                style={{
                  position: "relative",
                  backgroundColor: "#faf6ee",
                  border: `3px solid ${activeIdx === idx ? "#cc2211" : "#141311"}`,
                  padding: "24px 28px",
                  boxShadow: "8px 8px 0px #141311",
                  opacity: visible ? cardIn : 0.14,
                  transform: visible ? `translateY(${(1 - cardIn) * 42 + recoilY}px)` : "translateY(16px)",
                  overflow: "hidden",
                }}
              >
                {/* Continuous moving laser scan highlight across active card */}
                {visible && (
                  <div
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: scanSweepX,
                      width: 90,
                      background: "linear-gradient(90deg, transparent, rgba(212,28,14,0.12), transparent)",
                      pointerEvents: "none",
                    }}
                  />
                )}

                <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                  <span
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 28,
                      fontWeight: 900,
                      backgroundColor: activeIdx === idx ? "#cc2211" : "#141311",
                      color: "#f2ede2",
                      padding: "4px 12px",
                    }}
                  >
                    死因 {c.idx}
                  </span>
                  <span style={{ fontSize: 40, fontWeight: 900, color: "#141311" }}>{c.title}</span>
                </div>

                <div style={{ marginTop: 12, fontSize: 28, color: "#4e4942", fontWeight: 600 }}>
                  {c.detail.slice(0, typedChars)}
                  {visible && typedChars < c.detail.length && <span style={{ color: "#cc2211" }}>▌</span>}
                </div>

                {/* Live Rising Risk Meter Bar */}
                <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 14 }}>
                  <div style={{ flex: 1, height: 10, backgroundColor: "#e2dccf", overflow: "hidden" }}>
                    <div style={{ width: `${riskPct}%`, height: "100%", backgroundColor: riskPct > 80 ? "#d41c0e" : "#141311" }} />
                  </div>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 22, fontWeight: 800, color: "#d41c0e", width: 110, textAlign: "right" }}>
                    RISK {riskPct}%
                  </span>
                </div>

                {stamped && (
                  <div
                    style={{
                      position: "absolute",
                      right: 24,
                      top: 18,
                      border: "6px solid #d41c0e",
                      color: "#d41c0e",
                      backgroundColor: "rgba(250, 246, 238, 0.94)",
                      padding: "6px 18px",
                      fontSize: 40,
                      fontWeight: 900,
                      letterSpacing: "0.08em",
                      transform: `rotate(-11deg) scale(${interpolate(stampSpring, [0, 1], [2.4, 1.0])})`,
                    }}
                  >
                    {c.stamp}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Floating Live Forensic Crosshair Reticle */}
        <div
          style={{
            position: "absolute",
            left: scanX - 44,
            top: scanY - 44,
            width: 88,
            height: 88,
            border: "2px solid rgba(204,34,17,0.55)",
            borderRadius: "50%",
            pointerEvents: "none",
          }}
        >
          <div style={{ position: "absolute", left: 43, top: -14, width: 2, height: 116, backgroundColor: "rgba(204,34,17,0.35)" }} />
          <div style={{ position: "absolute", top: 43, left: -14, height: 2, width: 116, backgroundColor: "rgba(204,34,17,0.35)" }} />
        </div>
      </AbsoluteFill>

      {/* PHASE 2: 暗黑反差法医结论页 (Continuous scrolling diagonal watermark + shimmering orange CTA) */}
      {isVerdict && (
        <AbsoluteFill
          style={{
            backgroundColor: "#080807",
            padding: "160px 76px 380px 76px",
            transform: `translateY(${(1 - verdictIn) * 1920}px)`,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          {/* Continuous Background Moving Text Bands */}
          <div
            style={{
              position: "absolute",
              top: 120,
              left: -200,
              width: 2000,
              fontFamily: FONT_MONO,
              fontSize: 120,
              fontWeight: 900,
              color: "rgba(255,51,26,0.06)",
              whiteSpace: "nowrap",
              transform: `rotate(-8deg) translateX(${-((frame * 3) % 700)}px)`,
            }}
          >
            NO WARRANTY // NO REFUND // MANUAL LOGIN // NO WARRANTY //
          </div>

          <div style={{ fontFamily: FONT_MONO, fontSize: 28, color: "#ff331a", fontWeight: 800, letterSpacing: "0.14em" }}>
            FINAL VERDICT // 验尸结论
          </div>
          <div style={{ fontSize: 84, fontWeight: 900, color: "#f3efe7", marginTop: 22, lineHeight: 1.18 }}>
            死于手欠
            <br />
            <span style={{ color: "#ff331a" }}>自助绝无售后</span>
          </div>

          {/* Pulsing + Sweeping Sheen Offer Card */}
          <div
            style={{
              position: "relative",
              marginTop: 50,
              border: "4px solid #ff5500",
              backgroundColor: "rgba(255, 85, 0, 0.12)",
              padding: "38px 42px",
              overflow: "hidden",
              transform: `scale(${1 + Math.sin(frame * 0.12) * 0.014})`,
            }}
          >
            <div
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: ((frame * 16) % 1200) - 200,
                width: 140,
                background: "linear-gradient(90deg, transparent, rgba(255,140,60,0.22), transparent)",
                transform: "skewX(-18deg)",
              }}
            />
            <div style={{ fontSize: 36, color: "#f3efe7", fontWeight: 700 }}>不想当下一个解剖案例？</div>
            <div style={{ marginTop: 18, display: "flex", alignItems: "baseline", gap: 20 }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 92, fontWeight: 900, color: "#ff5500" }}>+¥20</span>
              <span style={{ fontSize: 54, fontWeight: 900, color: "#f3efe7" }}>选人工包登</span>
            </div>
            <div style={{ marginTop: 18, fontSize: 32, color: "#16e88a", fontWeight: 700 }}>
              现场现做 · 做出必包登反重力
            </div>
          </div>

          {/* Bottom Live Progress Bar */}
          <div style={{ position: "absolute", left: 76, right: 76, bottom: 350, height: 4, backgroundColor: "#1d1d22" }}>
            <div style={{ width: `${(frame / durationInFrames) * 100}%`, height: "100%", backgroundColor: "#ff5500" }} />
          </div>
        </AbsoluteFill>
      )}

      {/* Clean End Card */}
      {frame >= TL.endStart && (
        <AbsoluteFill
          style={{
            backgroundColor: "#080807",
            opacity: endOpacity,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            paddingBottom: 180,
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 64, fontWeight: 900, color: "#f3efe7", letterSpacing: "0.06em" }}>
            BlameThem<span style={{ color: "#ff5500" }}>.shop</span>
          </div>
          <div style={{ marginTop: 22, width: 140, height: 4, backgroundColor: "#ff5500" }} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}
