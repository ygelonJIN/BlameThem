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
const GREEN = "#22c55e";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const TL = batch2.cipher;

const SCRAMBLE = "X9#K2M7Q4Z!R8V5N";

function scrambleText(target: string, progress: number, frame: number): string {
  const locked = Math.floor(target.length * progress);
  let out = "";
  for (let i = 0; i < target.length; i++) {
    if (i < locked) {
      out += target[i];
    } else {
      out += SCRAMBLE[(frame * 3 + i * 7) % SCRAMBLE.length];
    }
  }
  return out;
}

export const BlameThemCipher: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const r1At = TL.marks.r1.at;
  const r2At = TL.marks.r2.at;
  const stampAt = TL.stampFrame;
  const outroAt = TL.marks.outro.at;

  const cipherProg = interpolate(frame, [r2At, r2At + 42], [0, 1], clamp);
  const orderProg = interpolate(frame, [r2At + 28, stampAt - 4], [0, 1], clamp);

  const stampPop = spring({
    frame: Math.max(0, frame - stampAt),
    fps,
    config: { damping: 11, stiffness: 300, mass: 0.65 },
  });

  const outroPop = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.8 },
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
      <Audio src={staticFile("sfx-v7-cipher.wav")} />

      {/* Subtle scanline grid */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "repeating-linear-gradient(0deg, rgba(243,239,231,0.03) 0px, rgba(243,239,231,0.03) 1px, transparent 1px, transparent 6px)",
        }}
      />
      <AbsoluteFill
        style={{
          background: "radial-gradient(circle at 46% 44%, rgba(255,51,0,0.15) 0%, transparent 62%)",
        }}
      />

      {/* PHASE 1: Rules typewriter */}
      {frame < r2At && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            paddingTop: 155,
            paddingBottom: 350,
            paddingLeft: 64,
            paddingRight: 160,
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 24,
              fontWeight: 800,
              color: RED,
              letterSpacing: "0.18em",
              marginBottom: 24,
            }}
          >
            // ACCESS_PROTOCOL
          </div>
          <div
            style={{
              fontFamily: FONT_SANS,
              fontSize: 66,
              fontWeight: 900,
              color: PAPER,
              marginBottom: 46,
            }}
          >
            规矩很简单
          </div>

          {[
            { idx: "01", text: "别问在不在", at: r1At },
            { idx: "02", text: "别问怎么用", at: r1At + Math.round((r2At - r1At) * 0.48) },
          ].map((rule) => {
            const p = spring({
              frame: Math.max(0, frame - rule.at),
              fps,
              config: { damping: 14, stiffness: 260, mass: 0.7 },
            });
            const visible = frame >= rule.at;
            return (
              <div
                key={rule.idx}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 24,
                  marginBottom: 28,
                  padding: "26px 30px",
                  backgroundColor: "rgba(243,239,231,0.04)",
                  borderLeft: `6px solid ${RED}`,
                  opacity: visible ? p : 0,
                  transform: `translateX(${visible ? interpolate(p, [0, 1], [-40, 0]) : -40}px)`,
                }}
              >
                <span style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 900, color: RED }}>
                  {rule.idx}
                </span>
                <span style={{ fontFamily: FONT_SANS, fontSize: 48, fontWeight: 900, color: PAPER }}>
                  {rule.text}
                </span>
              </div>
            );
          })}
        </AbsoluteFill>
      )}

      {/* PHASE 2: Cipher match + Order verification + Stamp */}
      {frame >= r2At && frame < outroAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 155,
            paddingBottom: 350,
            paddingLeft: 56,
            paddingRight: 156,
          }}
        >
          <div
            style={{
              width: "100%",
              backgroundColor: "#10100e",
              border: "2px solid rgba(243,239,231,0.18)",
              padding: "36px 34px",
              position: "relative",
              boxShadow: "0 26px 80px rgba(0,0,0,0.8)",
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 22,
                color: DIM,
                letterSpacing: "0.14em",
                marginBottom: 24,
              }}
            >
              GATEWAY // 暗语核验台
            </div>

            {/* Step 1: Cipher */}
            <div
              style={{
                padding: "22px 24px",
                backgroundColor: "rgba(243,239,231,0.04)",
                border: `2px solid ${cipherProg >= 1 ? GREEN : "rgba(243,239,231,0.16)"}`,
                marginBottom: 24,
              }}
            >
              <div style={{ fontFamily: FONT_MONO, fontSize: 20, color: DIM, marginBottom: 8 }}>
                STEP 01 · 暗语比对
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontFamily: FONT_MONO, fontSize: 40, fontWeight: 900, color: PAPER }}>
                  {scrambleText("CODE::MATCH", cipherProg, frame)}
                </span>
                <span
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 24,
                    fontWeight: 900,
                    color: cipherProg >= 1 ? GREEN : RED,
                  }}
                >
                  {cipherProg >= 1 ? "[OK]" : "SCAN..."}
                </span>
              </div>
            </div>

            {/* Step 2: Order ID */}
            <div
              style={{
                padding: "22px 24px",
                backgroundColor: "rgba(243,239,231,0.04)",
                border: `2px solid ${orderProg >= 1 ? GREEN : "rgba(243,239,231,0.16)"}`,
                marginBottom: 28,
              }}
            >
              <div style={{ fontFamily: FONT_MONO, fontSize: 20, color: DIM, marginBottom: 8 }}>
                STEP 02 · 填入订单号
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 14,
                }}
              >
                <span style={{ fontFamily: FONT_MONO, fontSize: 36, fontWeight: 900, color: PAPER }}>
                  ORDER #BT-****89
                </span>
                <span
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 24,
                    fontWeight: 900,
                    color: orderProg >= 1 ? GREEN : DIM,
                  }}
                >
                  {orderProg >= 1 ? "VERIFIED" : "CHECK..."}
                </span>
              </div>
              <div style={{ height: 10, backgroundColor: "rgba(243,239,231,0.1)", overflow: "hidden" }}>
                <div
                  style={{
                    width: `${orderProg * 100}%`,
                    height: "100%",
                    backgroundColor: orderProg >= 1 ? GREEN : RED,
                  }}
                />
              </div>
            </div>

            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 28,
                fontWeight: 700,
                color: DIM,
                textAlign: "center",
                letterSpacing: "0.1em",
              }}
            >
              暗语接头 · 单号核验 · 核验放行
            </div>

            {/* Red RELEASED stamp */}
            {frame >= stampAt && (
              <div
                style={{
                  position: "absolute",
                  top: "46%",
                  left: "50%",
                  transform: `translate(-50%, -50%) rotate(-14deg) scale(${interpolate(
                    stampPop,
                    [0, 1],
                    [2.5, 1]
                  )})`,
                  opacity: stampPop,
                  padding: "18px 46px",
                  border: `7px solid ${RED}`,
                  backgroundColor: "rgba(8,8,7,0.92)",
                  boxShadow: "0 0 55px rgba(255,51,0,0.6)",
                }}
              >
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 64,
                    fontWeight: 900,
                    color: RED,
                    letterSpacing: "0.12em",
                    whiteSpace: "nowrap",
                  }}
                >
                  核验放行
                </div>
              </div>
            )}
          </div>
        </AbsoluteFill>
      )}

      {/* PHASE 3: Outro */}
      {frame >= outroAt && (
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingTop: 150,
            paddingBottom: 360,
            paddingLeft: 56,
            paddingRight: 156,
            transform: `scale(${interpolate(outroPop, [0, 1], [0.9, 1])})`,
            opacity: outroPop,
          }}
        >
          <div style={{ textAlign: "center" }}>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 70,
                fontWeight: 900,
                color: PAPER,
                marginBottom: 24,
                letterSpacing: "0.05em",
              }}
            >
              拿完就走 · 互不打扰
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
              ¥39 · 对上暗号 · 核验提货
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
