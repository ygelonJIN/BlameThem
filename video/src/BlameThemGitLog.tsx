import React from "react";
import { AbsoluteFill, Audio, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import timelines from "./batch6Timelines.json";

const TL = timelines.gitlog;
const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, monospace';

const COMMITS = [
  { time: "01:12 AM", hash: "12967ed", msg: "docs: 写完 2000 字 2FA 绑定保姆教程", lines: 2048, file: "web/index.html" },
  { time: "01:48 AM", hash: "57ffacb", msg: "feat: 新增 RT 导入一步一步防呆指引", lines: 612, file: "web/index.html" },
  { time: "02:35 AM", hash: "57ffacb", msg: "docs: 补齐冷门区降级救号自救攻略", lines: 1180, file: "web/app.js" },
  { time: "03:10 AM", hash: "53d36ff", msg: "feat: 订单号加一键复制，怕老哥抄漏一位", lines: 94, file: "web/style.css" },
];

export const BlameThemGitLog: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const inTerminal = frame >= TL.tearAt;
  const tearGlitch = frame >= TL.tearAt - 6 && frame <= TL.tearAt + 8;
  const punchIn = spring({ frame: Math.max(0, frame - TL.punchAt), fps, config: { damping: 14, stiffness: 170 } });
  const endOpacity = interpolate(frame, [TL.endStart, TL.endStart + 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Live typing command
  const cmdStr = "git log --since='01:00' --author='owner' --stat";
  const typedLen = Math.min(cmdStr.length, Math.max(0, Math.floor((frame - TL.tearAt) * 1.4)));

  // Rolling 3AM clock in terminal header (01:00:00 -> 03:14:58)
  const termProg = Math.max(0, Math.min(1, (frame - TL.tearAt) / Math.max(1, TL.punchAt - TL.tearAt)));
  const totalMins = Math.floor(60 + termProg * 134);
  const hh = String(Math.floor(totalMins / 60)).padStart(2, "0");
  const mm = String(totalMins % 60).padStart(2, "0");
  const ss = String((frame * 3) % 60).padStart(2, "0");

  // Running total lines added counter
  let addedLines = 0;
  COMMITS.forEach((c, idx) => {
    const sf = TL.commitsAt + idx * TL.commitStep;
    if (frame >= sf) {
      const p = Math.min(1, (frame - sf) / 36);
      addedLines += Math.floor(c.lines * p);
    }
  });

  // Live green audio spectrum bars
  const specBars = Array.from({ length: 12 }, (_, i) => 8 + Math.abs(Math.sin(frame * 0.25 + i * 0.85)) * 28);

  return (
    <AbsoluteFill style={{ backgroundColor: "#080807", fontFamily: FONT_SANS, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v27-gitlog.wav")} />

      {/* ACT 1: 高冷主站狂甩声明 + 背景斜向流动红字墙 + 激光扫描线 */}
      {!inTerminal && (
        <AbsoluteFill
          style={{
            padding: "170px 76px 360px 76px",
            justifyContent: "center",
            transform: `scale(${interpolate(frame, [0, TL.tearAt], [1.0, 1.07])})`,
          }}
        >
          {/* Moving Background Barrage */}
          {[0, 1, 2, 3].map((row) => (
            <div
              key={row}
              style={{
                position: "absolute",
                top: 140 + row * 380,
                left: -260,
                fontFamily: FONT_MONO,
                fontSize: 112,
                fontWeight: 900,
                color: "rgba(255,51,0,0.065)",
                whiteSpace: "nowrap",
                transform: `rotate(-6deg) translateX(${((row % 2 === 0 ? -1 : 1) * frame * 4.2) % 680}px)`,
              }}
            >
              NO REFUND // NO SUPPORT // BLAMETHEM // NO REFUND //
            </div>
          ))}

          {/* Horizontal Laser Scan Line */}
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: (frame * 18) % 1920,
              height: 4,
              backgroundColor: "rgba(255, 51, 0, 0.55)",
              boxShadow: "0 0 24px #ff3300",
            }}
          />

          <div style={{ fontFamily: FONT_MONO, fontSize: 28, color: "#ff3300", fontWeight: 800, letterSpacing: "0.14em" }}>
            BLAMETHEM.SHOP // PUBLIC FRONTEND · {String(frame).padStart(3, "0")}F
          </div>
          <div style={{ marginTop: 24, fontSize: 102, fontWeight: 900, color: "#f3efe7", lineHeight: 1.12 }}>
            全网最狂的店
          </div>

          <div style={{ marginTop: 46, display: "flex", flexDirection: "column", gap: 22 }}>
            {["绝无售后", "后果自负", "爱用不用"].map((txt, idx) => {
              const s = spring({ frame: Math.max(0, frame - idx * 22), fps, config: { damping: 13, stiffness: 210 } });
              const sweep = ((frame * 14 + idx * 140) % 900) - 120;
              return (
                <div
                  key={txt}
                  style={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 24,
                    transform: `translateX(${(1 - s) * -140}px)`,
                    opacity: s,
                    overflow: "hidden",
                  }}
                >
                  <div style={{ width: 14, height: 70, backgroundColor: "#ff3300" }} />
                  <div style={{ fontSize: 80, fontWeight: 900, color: idx === 0 ? "#ff3300" : "#f3efe7" }}>{txt}</div>
                  <div
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: sweep,
                      width: 60,
                      background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)",
                    }}
                  />
                </div>
              );
            })}
          </div>
        </AbsoluteFill>
      )}

      {/* ACT 2: 凌晨三点真实 git log 终端 + 实时跳动时钟/行数统计/频谱 + 绿字 Diff 动态拉长 */}
      {inTerminal && (
        <AbsoluteFill style={{ backgroundColor: "#090c10", padding: "105px 62px 350px 62px" }}>
          {/* Subtle Scrolling Matrix/Terminal Scanline */}
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: (frame * 11) % 1920,
              height: 120,
              background: "linear-gradient(180deg, transparent, rgba(22,232,138,0.055), transparent)",
              pointerEvents: "none",
            }}
          />

          {/* Terminal Chrome + Live Rolling 3AM Clock & Spectrum */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderBottom: "2px solid #222933",
              paddingBottom: 18,
            }}
          >
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <div style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#ff5f56" }} />
              <div style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#ffbd2e" }} />
              <div style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#27c93f" }} />
              <span style={{ fontFamily: FONT_MONO, fontSize: 28, color: "#ff9d42", fontWeight: 800, marginLeft: 14 }}>
                {hh}:{mm}:{ss} AM
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 34 }}>
              {specBars.map((h, i) => (
                <div key={i} style={{ width: 5, height: h, backgroundColor: "#16e88a" }} />
              ))}
            </div>
          </div>

          {/* Typed Command + Running Added Lines Counter */}
          <div style={{ marginTop: 22, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 26, color: "#16e88a", fontWeight: 700 }}>
              <span style={{ color: "#ff5500" }}>$ </span>
              {cmdStr.slice(0, typedLen)}
              <span style={{ opacity: frame % 16 < 8 ? 1 : 0 }}>▌</span>
            </div>
          </div>

          <div
            style={{
              marginTop: 18,
              backgroundColor: "rgba(22,232,138,0.1)",
              border: "2px solid rgba(22,232,138,0.35)",
              padding: "12px 22px",
              display: "flex",
              justifyContent: "space-between",
              fontFamily: FONT_MONO,
              fontSize: 26,
            }}
          >
            <span style={{ color: "#9eb3c2" }}>LATE-NIGHT DOCS & UX PATCHES</span>
            <span style={{ color: "#16e88a", fontWeight: 900 }}>+{addedLines.toLocaleString()} LINES</span>
          </div>

          {/* 4 Staggered Commits with Live Typing + Expanding Green Diff Bars */}
          <div style={{ marginTop: 24, display: "flex", flexDirection: "column", gap: 18 }}>
            {COMMITS.map((c, idx) => {
              const startF = TL.commitsAt + idx * TL.commitStep;
              const lf = Math.max(0, frame - startF);
              const s = spring({ frame: lf, fps, config: { damping: 14, stiffness: 200 } });
              const shown = frame >= startF;
              const typedMsg = shown ? c.msg.slice(0, Math.min(c.msg.length, Math.floor(lf * 1.1))) : "";
              const diffBarW = shown ? Math.min(100, lf * 3.5) : 0;
              const pulse = 0.75 + 0.25 * Math.sin(frame * 0.16 + idx);

              return (
                <div
                  key={c.time}
                  style={{
                    backgroundColor: "#11161e",
                    borderLeft: `6px solid rgba(22, 232, 138, ${pulse})`,
                    padding: "20px 24px",
                    opacity: shown ? s : 0,
                    transform: `translateY(${(1 - s) * 34}px)`,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONT_MONO, fontSize: 24 }}>
                    <span style={{ color: "#ff9d42", fontWeight: 800 }}>{c.time}</span>
                    <span style={{ color: "#6e7a8a" }}>{c.file} · {c.hash}</span>
                    <span style={{ color: "#16e88a", fontWeight: 800 }}>+{c.lines}</span>
                  </div>
                  <div style={{ marginTop: 10, fontSize: 36, fontWeight: 800, color: "#f3efe7" }}>
                    {typedMsg}
                    {shown && typedMsg.length < c.msg.length && <span style={{ color: "#16e88a" }}>▌</span>}
                  </div>
                  {/* Expanding Git Diff Bar */}
                  <div style={{ marginTop: 12, height: 6, backgroundColor: "#1a222d", overflow: "hidden" }}>
                    <div style={{ width: `${diffBarW}%`, height: "100%", backgroundColor: "#16e88a" }} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Punchline Reveal Card with Continuous Sheen Sweep */}
          {frame >= TL.punchAt && (
            <div
              style={{
                position: "relative",
                marginTop: 30,
                backgroundColor: "#ff5500",
                padding: "30px 34px",
                color: "#080807",
                transform: `scale(${interpolate(punchIn, [0, 1], [0.9, 1.0]) + Math.sin(frame * 0.12) * 0.01})`,
                opacity: punchIn,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: ((frame * 18) % 1200) - 180,
                  width: 140,
                  background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent)",
                  transform: "skewX(-20deg)",
                }}
              />
              <div style={{ fontSize: 42, fontWeight: 900 }}>嘴上说绝无售后 · 凌晨三点写保姆攻略</div>
              <div style={{ marginTop: 12, fontSize: 32, fontWeight: 800 }}>
                真懒得看教程？+¥20 人工包登，他直接帮你登
              </div>
            </div>
          )}
        </AbsoluteFill>
      )}

      {/* Brief RGB Tear Transition */}
      {tearGlitch && (
        <AbsoluteFill
          style={{
            background: "repeating-linear-gradient(0deg, rgba(255,51,0,0.32) 0 8px, transparent 8px 22px)",
            mixBlendMode: "screen",
          }}
        />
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
