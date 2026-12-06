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

const TL = batch4Timelines.norefund;

const INK = "#080807";
const INK_2 = "#12110f";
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

const SHARDS = Array.from({ length: 12 }, (_, i) => ({
  id: i,
  dx: (i % 2 === 0 ? 1 : -1) * (90 + ((i * 53) % 280)),
  dy: -120 + ((i * 67) % 260),
  rot: (i % 2 === 0 ? 1 : -1) * (40 + ((i * 29) % 140)),
  w: 18 + (i % 4) * 16,
  h: 8 + (i % 3) * 7,
  x0: 8 + (i / 12) * 84,
  isRed: i % 3 !== 1,
}));

const CODE_LINES = [
  "from fastapi import FastAPI",
  "from crypto import AESGCM_decrypt",
  "ORDER_POLICY = 'ALL_SALES_FINAL'",
  "AUTO_DELIVER_SEC = 0.3",
  "@app.post('/api/orders/create')",
  "def create_order(sku, qty, agreed):",
  "    if not agreed: raise 400",
  "    return generate_pay_code(sku, qty)",
  "@app.post('/api/pay/notify')",
  "def auto_fulfill(order_no):",
  "    return pop_encrypted_stock(order_no)",
  "# scanning refund / support routes...",
];

const TARGET_FUNCS = [
  { key: "d1" as const, file: "routes/refund.py", sig: "def refund_order():", label: "退款接口", badge: "404 // DELETED" },
  { key: "d2" as const, file: "routes/after_sale.py", sig: "def after_sale_ticket():", label: "售后工单", badge: "404 // DELETED" },
  { key: "d3" as const, file: "routes/support.py", sig: "def human_agent():", label: "人工客服", badge: "404 // NOT FOUND" },
];

const QUERY_STR = 'grep -rn "refund" ./server';

export const BlameThemNoRefund: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const h1End = TL.items.h1.endFrame;
  const h2Start = TL.items.h2.startFrame;
  const hookEnd = TL.hookEndFrame;
  const e1Start = TL.items.e1.startFrame;
  const e2Start = TL.items.e2.startFrame;
  const outroStart = TL.outroFrame;

  // Live typing progress during h1
  const typedLen = Math.floor(interpolate(frame, [2, Math.max(20, h1End)], [0, QUERY_STR.length], clamp));
  const h2Spring = spring({ frame: Math.max(0, frame - h2Start), fps, config: { damping: 12, stiffness: 320 } });

  // Continuous camera push during Scene 1 so frame is NEVER static
  const camZoom1 = interpolate(frame, [0, hookEnd], [1, 1.07], clamp);
  const diveP = interpolate(frame, [hookEnd - 10, hookEnd + 4], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });

  const e1Spring = spring({ frame: Math.max(0, frame - e1Start), fps, config: { damping: 13, stiffness: 300 } });
  const e2Spring = spring({ frame: Math.max(0, frame - e2Start), fps, config: { damping: 12, stiffness: 320 } });
  const outroP = interpolate(frame, [outroStart, outroStart + 14], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });

  return (
    <AbsoluteFill style={{ backgroundColor: INK, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v15-norefund.wav")} />

      {/* ==================== SCENE 1: LIVE IDE CODE AUDIT (ZERO STATIC COVER) ==================== */}
      {frame <= hookEnd + 6 && (
        <AbsoluteFill
          style={{
            backgroundColor: "#0c0c0b",
            padding: "110px 56px 340px 56px",
            transform: `perspective(1200px) scale(${camZoom1 + diveP * 1.4})`,
            opacity: interpolate(diveP, [0.4, 1], [1, 0], clamp),
          }}
        >
          {/* IDE window chrome */}
          <div
            style={{
              border: "2px solid rgba(243,239,231,0.22)",
              backgroundColor: INK_2,
              flex: 1,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* File tabs bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "18px 26px",
                borderBottom: "2px solid rgba(243,239,231,0.14)",
                backgroundColor: "#191816",
              }}
            >
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <div style={{ width: 14, height: 14, borderRadius: "50%", backgroundColor: RED }} />
                <div style={{ width: 14, height: 14, borderRadius: "50%", backgroundColor: DIM }} />
                <div style={{ width: 14, height: 14, borderRadius: "50%", backgroundColor: DIM }} />
                <span style={{ fontFamily: FONT_MONO, fontSize: 24, color: PAPER, marginLeft: 12, fontWeight: 700 }}>
                  BlameThem.shop / server/app.py
                </span>
              </div>
              <span style={{ fontFamily: FONT_MONO, fontSize: 22, color: RED, fontWeight: 700 }}>
                LIVE AUDIT
              </span>
            </div>

            {/* Live search input typing */}
            <div
              style={{
                margin: "24px 26px 14px 26px",
                padding: "20px 24px",
                border: `2px solid ${frame >= h2Start ? RED : "rgba(243,239,231,0.35)"}`,
                backgroundColor: "#080807",
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 700,
                color: PAPER,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span>
                <span style={{ color: RED }}>$ </span>
                {QUERY_STR.slice(0, typedLen)}
                <span style={{ opacity: frame % 16 < 9 ? 1 : 0, color: RED }}>▌</span>
              </span>
              {frame >= h2Start && (
                <span style={{ color: RED, fontSize: 24 }}>0 MATCHES</span>
              )}
            </div>

            {/* Continuously scrolling code lines */}
            <div style={{ flex: 1, padding: "12px 26px", overflow: "hidden", position: "relative" }}>
              <div style={{ transform: `translateY(${-(frame * 3.2) % 340}px)` }}>
                {[...CODE_LINES, ...CODE_LINES, ...CODE_LINES].map((ln, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      gap: 20,
                      fontFamily: FONT_MONO,
                      fontSize: 24,
                      lineHeight: 2.0,
                    }}
                  >
                    <span style={{ color: "rgba(140,135,125,0.45)", width: 42 }}>
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span style={{ color: idx % 4 === 2 ? RED : "rgba(243,239,231,0.72)" }}>{ln}</span>
                  </div>
                ))}
              </div>

              {/* Crimson result banner slamming over code at h2 */}
              {frame >= h2Start && (
                <div
                  style={{
                    position: "absolute",
                    left: 24,
                    right: 24,
                    top: "26%",
                    backgroundColor: RED,
                    padding: "36px 32px",
                    boxShadow: "0 24px 70px rgba(0,0,0,0.85)",
                    transform: `scale(${interpolate(h2Spring, [0, 1], [1.35, 1])})`,
                  }}
                >
                  <div style={{ fontFamily: FONT_MONO, fontSize: 26, fontWeight: 900, color: INK, letterSpacing: "0.14em" }}>
                    SEARCH RESULT: 0 FOUND
                  </div>
                  <div style={{ fontFamily: FONT_SANS, fontSize: 92, fontWeight: 900, color: INK, lineHeight: 1.08, marginTop: 10 }}>
                    压根没写退款键
                  </div>
                </div>
              )}
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 2: 3 LASER CODE PURGES ==================== */}
      {frame >= hookEnd - 6 && frame < e1Start + 4 && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            opacity: interpolate(frame, [hookEnd - 6, hookEnd + 3], [0, 1], clamp),
            padding: "130px 64px 360px 64px",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 26,
              fontWeight: 700,
              color: RED,
              letterSpacing: "0.14em",
              marginBottom: 28,
              display: "flex",
              justifyContent: "space-between",
              borderBottom: "2px solid rgba(255,51,0,0.35)",
              paddingBottom: 14,
            }}
          >
            <span>// ROUTE PURGE</span>
            <span>BlameThem.shop</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
            {TARGET_FUNCS.map((fn, idx) => {
              const item = TL.items[fn.key];
              const enterP = spring({
                frame: Math.max(0, frame - (item.startFrame - 6)),
                fps,
                config: { damping: 14, stiffness: 280 },
              });
              const cutFrame = Math.round(item.startFrame + (item.endFrame - item.startFrame) * 0.42);
              const cutP = interpolate(frame, [cutFrame, cutFrame + 16], [0, 1], clamp);
              const isCut = frame >= cutFrame;

              return (
                <div
                  key={fn.key}
                  style={{
                    position: "relative",
                    border: `2px solid ${isCut ? RED : "rgba(243,239,231,0.22)"}`,
                    backgroundColor: isCut ? "rgba(255,51,0,0.10)" : INK_2,
                    padding: "30px 32px",
                    transform: `translateX(${interpolate(enterP, [0, 1], [idx % 2 === 0 ? -140 : 140, 0])}px)`,
                    opacity: interpolate(frame, [item.startFrame - 8, item.startFrame - 1], [0, 1], clamp),
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 22, color: DIM }}>{fn.file}</span>
                    <span style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 32, color: isCut ? RED : PAPER }}>
                      {fn.label}
                    </span>
                  </div>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 30,
                      fontWeight: 700,
                      color: isCut ? "rgba(243,239,231,0.30)" : PAPER,
                      textDecoration: isCut ? "line-through" : "none",
                      textDecorationColor: RED,
                      textDecorationThickness: "4px",
                    }}
                  >
                    {fn.sig}
                  </div>

                  {frame >= cutFrame - 2 && frame <= cutFrame + 12 && (
                    <div
                      style={{
                        position: "absolute",
                        left: -30,
                        right: -30,
                        top: "52%",
                        height: 10,
                        backgroundColor: "#ffffff",
                        boxShadow: `0 0 28px ${RED}, 0 0 60px ${RED}`,
                        transformOrigin: "left center",
                        transform: `scaleX(${interpolate(frame, [cutFrame - 2, cutFrame + 5], [0, 1], clamp)})`,
                        opacity: interpolate(frame, [cutFrame + 5, cutFrame + 12], [1, 0], clamp),
                      }}
                    />
                  )}

                  {isCut && cutP < 1 && (
                    <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
                      {SHARDS.map((sh) => (
                        <div
                          key={sh.id}
                          style={{
                            position: "absolute",
                            left: `${sh.x0}%`,
                            top: "50%",
                            width: sh.w,
                            height: sh.h,
                            backgroundColor: sh.isRed ? RED : PAPER,
                            transform: `translate(${sh.dx * cutP}px, ${sh.dy * cutP + 130 * cutP * cutP}px) rotate(${sh.rot * cutP}deg)`,
                            opacity: 1 - cutP,
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {isCut && (
                    <div
                      style={{
                        position: "absolute",
                        right: 26,
                        bottom: 22,
                        padding: "8px 18px",
                        backgroundColor: RED,
                        color: INK,
                        fontFamily: FONT_MONO,
                        fontWeight: 900,
                        fontSize: 28,
                        transform: `rotate(-4deg) scale(${interpolate(
                          spring({ frame: Math.max(0, frame - cutFrame), fps, config: { damping: 11, stiffness: 340 } }),
                          [0, 1],
                          [1.8, 1]
                        )})`,
                      }}
                    >
                      {fn.badge}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 3: 2-BEAT INVERT PUNCH (e1 -> e2) ==================== */}
      {frame >= e1Start && frame < outroStart + 4 && (
        <AbsoluteFill
          style={{
            backgroundColor: frame >= e2Start ? RED : PAPER,
            justifyContent: "center",
            alignItems: "center",
            padding: "0 72px 240px 72px",
          }}
        >
          {frame < e2Start ? (
            <div style={{ textAlign: "center", transform: `scale(${interpolate(e1Spring, [0, 1], [1.35, 1])})` }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 800, color: RED, letterSpacing: "0.2em", marginBottom: 24 }}>
                ZERO BLOAT
              </div>
              <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 136, color: INK, lineHeight: 1.08 }}>
                零扯皮代码
              </div>
            </div>
          ) : (
            <div style={{ textAlign: "center", transform: `scale(${interpolate(e2Spring, [0, 1], [1.35, 1])})` }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 800, color: INK, letterSpacing: "0.2em", marginBottom: 24 }}>
                24H INSTANT DISPATCH
              </div>
              <div style={{ fontFamily: FONT_SANS, fontWeight: 900, fontSize: 142, color: INK, lineHeight: 1.08 }}>
                全自动秒发
              </div>
            </div>
          )}
        </AbsoluteFill>
      )}

      {/* ==================== SCENE 4: SHUTTER BRAND OUTRO ==================== */}
      {frame >= outroStart && (
        <AbsoluteFill
          style={{
            backgroundColor: INK,
            clipPath: `inset(${(1 - outroP) * 50}% 0 ${(1 - outroP) * 50}% 0)`,
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 220,
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 26, letterSpacing: "0.22em", color: RED, fontWeight: 700, marginBottom: 22 }}>
            NO REFUND · AUTO DELIVERY
          </div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 82, fontWeight: 900, color: PAPER }}>
            BlameThem<span style={{ color: RED }}>.shop</span>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};
