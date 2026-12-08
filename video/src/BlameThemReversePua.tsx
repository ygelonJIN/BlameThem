import React from "react";
import { AbsoluteFill, Audio, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import timelines from "./batch6Timelines.json";

const TL = timelines.reverse;
const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, monospace';

const FLOATING_PARTICLES = Array.from({ length: 14 }, (_, i) => ({
  x: 70 + ((i * 193) % 940),
  baseY: (i * 173) % 1920,
  speed: 2.2 + (i % 4) * 1.1,
  size: 26 + (i % 3) * 14,
}));

export const BlameThemReversePua: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const stage = frame < TL.s2At ? 1 : frame < TL.s3At ? 2 : frame < TL.s4At ? 3 : 4;
  const pricePop = spring({ frame: Math.max(0, frame - TL.priceAt), fps, config: { damping: 11, stiffness: 230 } });
  const msgPop = spring({ frame: Math.max(0, frame - (TL.s4At + 18)), fps, config: { damping: 13, stiffness: 190 } });
  const endOpacity = interpolate(frame, [TL.endStart, TL.endStart + 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Continuous living 2.5D floating phone sway + subtle breathing zoom
  const baseRotY = stage === 1 ? -4 : stage === 2 ? 5 : stage === 3 ? -2.5 : 0;
  const phoneRotY = baseRotY + Math.sin(frame * 0.05) * 2.2;
  const phoneRotX = (stage === 4 ? 1 : 4) + Math.cos(frame * 0.04) * 1.5;
  const phoneFloatY = Math.sin(frame * 0.07) * 10;
  const phoneScale = 1.0 + Math.sin(frame * 0.035) * 0.015;

  // Stage 1 typing "后果自负" + active key flash
  const pledge = "后果自负";
  const pledgeChars = Math.min(4, Math.max(0, Math.floor((frame - 18) / 16)));
  const activeKeyIdx = Math.floor(frame / 8) % 9;

  // Stage 2 rolling stock counter 000 -> 999 + moving hazard border
  const manualRoll = stage === 2 ? Math.min(999, Math.floor((frame - TL.s2At) * 18)) : 999;

  // Stage 3 continuous smooth tutorial scroll
  const guideScroll = stage === 3 ? Math.min(540, Math.max(0, (frame - TL.s3At) * 3.8)) : 0;
  const guidePct = Math.min(100, Math.round((guideScroll / 540) * 100));

  // Tap ripple indicator on transitions
  const tapF = stage === 2 ? frame - TL.s2At : stage === 3 ? frame - TL.s3At : stage === 4 ? frame - TL.s4At : frame - 16;
  const showTap = tapF >= 0 && tapF < 24;
  const tapProg = Math.max(0, Math.min(1, tapF / 24));

  return (
    <AbsoluteFill
      style={{
        background:
          stage === 4
            ? "radial-gradient(circle at 50% 35%, #122c22 0%, #07090b 72%)"
            : stage === 2
            ? "radial-gradient(circle at 50% 35%, #30110c 0%, #070709 72%)"
            : "radial-gradient(circle at 50% 35%, #1e1714 0%, #070709 72%)",
        fontFamily: FONT_SANS,
        alignItems: "center",
        paddingTop: 120,
        perspective: 1400,
        overflow: "hidden",
      }}
    >
      <Audio src={staticFile("sfx-v28-reverse.wav")} />

      {/* Continuous Floating Emotion Symbols in Background */}
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        {FLOATING_PARTICLES.map((p, idx) => {
          const y = ((p.baseY - frame * p.speed) % 2000 + 2000) % 2000 - 80;
          const sym = stage === 4 ? "✓" : stage === 3 && frame >= TL.priceAt ? "¥39" : stage === 2 ? "!" : "?";
          const col = stage === 4 ? "rgba(22,232,138,0.16)" : stage === 2 ? "rgba(255,64,34,0.18)" : "rgba(255,140,60,0.14)";
          return (
            <div
              key={idx}
              style={{
                position: "absolute",
                left: p.x + Math.sin(frame * 0.04 + idx) * 18,
                top: y,
                fontFamily: FONT_MONO,
                fontSize: p.size,
                fontWeight: 900,
                color: col,
              }}
            >
              {sym}
            </div>
          );
        })}
      </AbsoluteFill>

      {/* Top Emotional Commentary Pill (with live pulsing dot) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          fontSize: 36,
          fontWeight: 900,
          color: stage === 4 ? "#16e88a" : stage === 2 ? "#ff4422" : "#f3efe7",
          backgroundColor: "rgba(255,255,255,0.07)",
          border: `2px solid ${stage === 4 ? "#16e88a" : stage === 2 ? "#ff4422" : "rgba(243,239,231,0.28)"}`,
          padding: "14px 32px",
          borderRadius: 999,
          marginBottom: 28,
          transform: `scale(${1 + Math.sin(frame * 0.14) * 0.018})`,
        }}
      >
        <span
          style={{
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: stage === 4 ? "#16e88a" : "#ff4422",
            opacity: frame % 20 < 12 ? 1 : 0.25,
          }}
        />
        {stage === 1 && "？进站先逼我手打四个字？"}
        {stage === 2 && "自助:0｜人工:999 还敢写急单勿拍！"}
        {stage === 3 && "等等…这教程怎么比官方还细？"}
        {stage === 4 && "真香现场：老板你慢慢做 ✓"}
      </div>

      {/* First-Person 2.5D Floating Smartphone Frame */}
      <div
        style={{
          position: "relative",
          width: 820,
          height: 1240,
          backgroundColor: "#0c0d10",
          borderRadius: 56,
          border: "10px solid #2b2e38",
          boxShadow: "0 45px 110px rgba(0,0,0,0.8)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          transform: `translateY(${phoneFloatY}px) scale(${phoneScale}) rotateX(${phoneRotX}deg) rotateY(${phoneRotY}deg)`,
        }}
      >
        {/* Status Bar */}
        <div
          style={{
            height: 66,
            padding: "0 36px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontFamily: FONT_MONO,
            fontSize: 24,
            color: "#9aa2b0",
            borderBottom: "1px solid #1e212a",
          }}
        >
          <span>23:42:{String((frame * 2) % 60).padStart(2, "0")}</span>
          <span style={{ color: "#f3efe7", fontWeight: 700 }}>BlameThem.shop</span>
          <span>5G 98%</span>
        </div>

        {/* STAGE 1: Forced typing "后果自负" + Animated Virtual Keyboard */}
        {stage === 1 && (
          <div style={{ flex: 1, padding: "64px 48px 36px 48px", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontFamily: FONT_MONO, fontSize: 26, color: "#ff3300", fontWeight: 700 }}>
                MANDATORY GATE // 进站拦截
              </div>
              <div style={{ fontSize: 64, fontWeight: 900, color: "#f3efe7", marginTop: 14 }}>请手打确认免责</div>
              <div style={{ fontSize: 30, color: "#9a948a", marginTop: 10 }}>输入「后果自负」方可查看现货清单</div>
              <div
                style={{
                  marginTop: 38,
                  border: "4px solid #ff3300",
                  backgroundColor: "#141112",
                  padding: "28px 34px",
                  fontSize: 72,
                  fontWeight: 900,
                  color: "#f3efe7",
                  letterSpacing: "0.24em",
                }}
              >
                {pledge.slice(0, pledgeChars)}
                <span style={{ color: "#ff3300", opacity: frame % 14 < 7 ? 1 : 0 }}>|</span>
              </div>
            </div>

            {/* Live Typing Virtual Key Grid */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
              {["H", "O", "U", "G", "U", "O", "Z", "I", "F"].map((k, idx) => (
                <div
                  key={idx}
                  style={{
                    height: 82,
                    borderRadius: 14,
                    backgroundColor: activeKeyIdx === idx ? "#ff3300" : "#1a1c22",
                    color: activeKeyIdx === idx ? "#080807" : "#c8cdd6",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: FONT_MONO,
                    fontSize: 34,
                    fontWeight: 900,
                    transform: activeKeyIdx === idx ? "scale(0.94)" : "scale(1)",
                  }}
                >
                  {k}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STAGE 2: 自助:0 ｜ 人工:999 (Rolling counter) + Animated Hazard Warning */}
        {stage === 2 && (
          <div style={{ flex: 1, padding: "50px 44px", display: "flex", flexDirection: "column", gap: 26 }}>
            <div style={{ fontSize: 48, fontWeight: 900, color: "#f3efe7" }}>Google / Antigravity 独立成品</div>
            <div style={{ display: "flex", gap: 22 }}>
              <div style={{ flex: 1, border: "3px solid #323642", backgroundColor: "#14161c", padding: 28, opacity: 0.55 }}>
                <div style={{ fontSize: 38, fontWeight: 800, color: "#888f9e" }}>自助秒发</div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 44, color: "#888f9e", marginTop: 12 }}>自助: 0</div>
                <div style={{ fontSize: 26, color: "#707784", marginTop: 10 }}>现货已空 · 无售后</div>
              </div>
              <div
                style={{
                  flex: 1,
                  border: "4px solid #ff5500",
                  backgroundColor: "#261208",
                  padding: 28,
                  transform: `scale(${1 + Math.sin(frame * 0.16) * 0.02})`,
                }}
              >
                <div style={{ fontSize: 38, fontWeight: 900, color: "#f3efe7" }}>人工包登</div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 46, color: "#ff5500", fontWeight: 900, marginTop: 12 }}>
                  人工: {manualRoll}
                </div>
                <div style={{ fontSize: 26, color: "#ffb88a", marginTop: 10 }}>+¥20 · 包登反重力</div>
              </div>
            </div>

            {/* Animated Caution Stripe Box */}
            <div
              style={{
                border: "4px solid #ff2a14",
                backgroundColor: "rgba(255, 42, 20, 0.16)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: 18,
                  background: "repeating-linear-gradient(-45deg, #ff2a14 0 18px, #120808 18px 36px)",
                  backgroundPositionX: (frame * 3) % 51,
                }}
              />
              <div style={{ padding: "30px 32px" }}>
                <div style={{ fontSize: 44, fontWeight: 900, color: "#ff3a22" }}>⚠ 现场现做 2~3 小时</div>
                <div style={{ fontSize: 36, fontWeight: 800, color: "#f3efe7", marginTop: 12 }}>
                  非秒回 · 急单勿拍 · 催单不回
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STAGE 3: 保姆级教程高速刷屏 + 实时阅读进度条 + ¥39 光环爆发 */}
        {stage === 3 && (
          <div style={{ flex: 1, position: "relative", padding: "36px 42px", overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONT_MONO, fontSize: 24, color: "#16e88a", fontWeight: 800 }}>
              <span>GUIDE MODAL // 保姆文档</span>
              <span>SCROLL {guidePct}%</span>
            </div>
            <div style={{ marginTop: 10, height: 6, backgroundColor: "#1b242c" }}>
              <div style={{ width: `${guidePct}%`, height: "100%", backgroundColor: "#16e88a" }} />
            </div>

            <div style={{ marginTop: 22, transform: `translateY(${-guideScroll}px)`, display: "flex", flexDirection: "column", gap: 18 }}>
              {[
                ["01", "2FA TOTP 绑定图文详解", "附验证器导入与备份防丢步骤"],
                ["02", "RT 令牌导入与环境校验", "一步步防呆，避免误操作"],
                ["03", "地区与风控排查手册", "识别高危黑产区，稳住账号"],
                ["04", "冷门区降级救号自救法", "触发扫码核验也能按步骤救回"],
                ["05", "一键复制 BT 订单号提货", "随时复查，零废话直出"],
                ["06", "人工包登极速通道说明", "加 20 元按单号排队包登反重力"],
              ].map(([n, t, d]) => (
                <div key={n} style={{ backgroundColor: "#141922", borderLeft: "5px solid #16e88a", padding: "22px 26px" }}>
                  <div style={{ fontSize: 36, fontWeight: 800, color: "#f3efe7" }}>
                    <span style={{ color: "#16e88a", fontFamily: FONT_MONO, marginRight: 14 }}>{n}</span>
                    {t}
                  </div>
                  <div style={{ fontSize: 26, color: "#8e99aa", marginTop: 8 }}>{d}</div>
                </div>
              ))}
            </div>

            {/* ¥39 Pop-up Overlay with Expanding Pulse Ring */}
            {frame >= TL.priceAt && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  backgroundColor: "rgba(8, 9, 12, 0.88)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  transform: `scale(${pricePop})`,
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    width: 420 + ((frame - TL.priceAt) * 14) % 420,
                    height: 420 + ((frame - TL.priceAt) * 14) % 420,
                    borderRadius: "50%",
                    border: "3px solid rgba(255, 85, 0, 0.35)",
                  }}
                />
                <div style={{ fontSize: 38, color: "#f3efe7", fontWeight: 700 }}>独立成品只要</div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 192, fontWeight: 900, color: "#ff5500", lineHeight: 1.05 }}>
                  ¥39
                </div>
                <div style={{ fontSize: 34, color: "#16e88a", fontWeight: 800, marginTop: 12 }}>
                  加 ¥20 还能人工包登反重力
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 4: Typing indicator -> 真香乖巧发单号 */}
        {stage === 4 && (
          <div style={{ flex: 1, padding: "64px 44px", display: "flex", flexDirection: "column", gap: 28, justifyContent: "center" }}>
            <div style={{ alignSelf: "flex-start", backgroundColor: "#1a1d24", padding: "24px 30px", borderRadius: 24, maxWidth: "82%" }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 24, color: "#ff5500" }}>@BlameThem · allforhumans</div>
              <div style={{ fontSize: 36, color: "#f3efe7", marginTop: 10, fontWeight: 700 }}>
                拍人工包登把 BT 订单号发我就行，按序现做。
              </div>
            </div>

            {frame < TL.s4At + 18 ? (
              <div style={{ alignSelf: "flex-end", backgroundColor: "#182b22", padding: "18px 28px", borderRadius: 20, display: "flex", gap: 10 }}>
                {[0, 1, 2].map((dot) => (
                  <div
                    key={dot}
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 8,
                      backgroundColor: "#16e88a",
                      transform: `translateY(${Math.sin(frame * 0.35 + dot * 1.1) * 6}px)`,
                    }}
                  />
                ))}
              </div>
            ) : (
              <div
                style={{
                  alignSelf: "flex-end",
                  backgroundColor: "#16e88a",
                  color: "#06140d",
                  padding: "26px 32px",
                  borderRadius: 24,
                  maxWidth: "86%",
                  transform: `scale(${msgPop})`,
                }}
              >
                <div style={{ fontFamily: FONT_MONO, fontSize: 30, fontWeight: 900 }}>BT-20261208-8842</div>
                <div style={{ fontSize: 40, fontWeight: 900, marginTop: 10 }}>行吧老板，单号发你了，你慢慢做</div>
                <div style={{ marginTop: 10, fontSize: 22, fontFamily: FONT_MONO, fontWeight: 800, opacity: 0.72, textAlign: "right" }}>
                  ✓✓ 已发送 · 排队现做中
                </div>
              </div>
            )}
          </div>
        )}

        {/* Touch Tap Ripple Feedback */}
        {showTap && (
          <div
            style={{
              position: "absolute",
              left: 520 - tapProg * 70,
              top: 720 - tapProg * 70,
              width: 30 + tapProg * 140,
              height: 30 + tapProg * 140,
              borderRadius: "50%",
              border: `4px solid rgba(255, 85, 0, ${1 - tapProg})`,
              pointerEvents: "none",
            }}
          />
        )}
      </div>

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
