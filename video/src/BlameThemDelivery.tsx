import React from "react";
import { BrandCornerBadge } from "./BrandCornerBadge";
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
const INK_2 = "#11100f";
const PAPER = "#f3efe7";
const DIM = "#8c877d";
const RED = "#ff3300";
const GREEN = "#22e58b";

const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Noto Sans SC", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789@#$%";

function scrambleText(target: string, progress: number, seed: number): string {
  const locked = Math.floor(progress * target.length);
  let out = "";
  for (let i = 0; i < target.length; i++) {
    if (i < locked || target[i] === " " || target[i] === "@" || target[i] === ".") {
      out += target[i];
    } else {
      out += CHARS[(seed + i * 7) % CHARS.length];
    }
  }
  return out;
}

export const BlameThemDelivery: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  // Timeline (690 frames = 11.5s @ 60fps)
  // 0 - 165 (0.0s - 2.75s): Order execution + 0.3s progress bar
  // 165 - 432 (2.75s - 7.2s): 4-segment credential delivery + 3s countdown
  // 432 - 552 (7.2s - 9.2s): PERMANENTLY SEALED + crimson rubber stamp slam
  // 552 - 690 (9.2s - 11.5s): Clean brand outro

  const cmdFull = "buy --sku ag-pro-us-3m --auto-deliver";
  const cmdLen = Math.min(
    cmdFull.length,
    Math.floor(interpolate(frame, [16, 98], [0, cmdFull.length], clamp))
  );

  const allocPct = Math.round(
    interpolate(frame, [126, 162], [0, 100], {
      ...clamp,
      easing: Easing.out(Easing.exp),
    })
  );
  const delivered = frame >= 165;
  const sealed = frame >= 432;
  const isOutro = frame >= 552;

  const decodeP = interpolate(frame, [165, 225], [0, 1], clamp);
  const countdown = Math.max(
    0,
    interpolate(frame, [252, 432], [3.0, 0.0], clamp)
  );

  const stampPop = spring({
    frame: Math.max(0, frame - 432),
    fps,
    config: { damping: 11, stiffness: 320, mass: 0.7 },
  });
  const stampShake = interpolate(frame, [432, 448], [1, 0], clamp);
  const shakeX = Math.sin(frame * 3.8) * 16 * stampShake;
  const shakeY = Math.cos(frame * 4.2) * 12 * stampShake;

  const outroPop = spring({
    frame: Math.max(0, frame - 552),
    fps,
    config: { damping: 14, stiffness: 200, mass: 0.85 },
  });
  const fadeOut = interpolate(frame, [672, 690], [1, 0], clamp);
  const progressPct = (frame / (durationInFrames - 1)) * 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: INK,
        opacity: fadeOut,
        transform: `translate(${shakeX}px, ${shakeY}px)`,
      }}
    >
      <Audio src={staticFile("sfx-v2-delivery.wav")} />

      {/* Subtle dot grid */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "radial-gradient(rgba(255,51,0,0.2) 1.5px, transparent 1.5px)",
          backgroundSize: "30px 30px",
          opacity: 0.35,
        }}
      />

      {!isOutro ? (
        <AbsoluteFill
          style={{
            padding: "185px 62px 350px 62px",
            display: "flex",
            flexDirection: "column",
            gap: 30,
          }}
        >
          {/* Top Terminal Status Bar */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              paddingBottom: 22,
              borderBottom: "2px solid rgba(243,239,231,0.12)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: "50%",
                  backgroundColor: sealed ? RED : delivered ? GREEN : RED,
                  boxShadow: `0 0 18px ${sealed ? RED : delivered ? GREEN : RED}`,
                }}
              />
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 26,
                  fontWeight: 800,
                  letterSpacing: "0.14em",
                  color: PAPER,
                }}
              >
                AUTO-FULFILLMENT // 0.3S
              </span>
            </div>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 24,
                color: DIM,
              }}
            >
              #BT-8841
            </span>
          </div>

          {/* Command & Progress Box */}
          <div
            style={{
              backgroundColor: INK_2,
              border: `2px solid ${delivered ? "rgba(34,229,139,0.5)" : "rgba(255,51,0,0.45)"}`,
              padding: "32px 34px",
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 700,
                color: PAPER,
                lineHeight: 1.5,
                marginBottom: 24,
              }}
            >
              <span style={{ color: RED }}>$ </span>
              {cmdFull.slice(0, cmdLen)}
              {frame < 126 && Math.floor(frame / 10) % 2 === 0 && (
                <span style={{ color: RED }}>▌</span>
              )}
            </div>

            {frame >= 106 && (
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 24,
                  color: GREEN,
                  marginBottom: 20,
                }}
              >
                ✓ BALANCE VERIFIED · DEDUCTED ¥39.00
              </div>
            )}

            {frame >= 126 && (
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontFamily: FONT_MONO,
                    fontSize: 24,
                    fontWeight: 800,
                    color: delivered ? GREEN : PAPER,
                    marginBottom: 12,
                  }}
                >
                  <span>
                    {delivered
                      ? "✓ DELIVERED IN 0.3s (AES-GCM DECRYPTED)"
                      : "DECRYPTING VAULT..."}
                  </span>
                  <span>{allocPct}%</span>
                </div>
                <div
                  style={{
                    width: "100%",
                    height: 10,
                    backgroundColor: "rgba(243,239,231,0.12)",
                  }}
                >
                  <div
                    style={{
                      width: `${allocPct}%`,
                      height: "100%",
                      backgroundColor: delivered ? GREEN : RED,
                      boxShadow: `0 0 20px ${delivered ? GREEN : RED}`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Credential Delivery Vault (appears at frame 165) */}
          {delivered && (
            <div
              style={{
                position: "relative",
                flex: 1,
                backgroundColor: "#0d0c0b",
                border: `2px solid ${sealed ? RED : "rgba(243,239,231,0.22)"}`,
                padding: "36px 36px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  filter: sealed ? "blur(14px)" : "none",
                  opacity: sealed ? 0.25 : 1,
                }}
              >
                <div
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 32,
                    fontWeight: 900,
                    color: RED,
                    marginBottom: 28,
                    letterSpacing: "0.06em",
                  }}
                >
                  一次性完整凭据 · 请立即保存
                </div>

                {[
                  ["ACCOUNT", scrambleText("us.pro.8841@gmail.com", decodeP, frame)],
                  ["PASSWORD", scrambleText("K9#mP4$xQ2vL", decodeP, frame + 3)],
                  ["RECOVERY", scrambleText("rec.8841@proton.me", decodeP, frame + 7)],
                  ["2FA KEY", scrambleText("JBSW Y3DP EHPK 3PXP", decodeP, frame + 11)],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    style={{
                      padding: "18px 22px",
                      marginBottom: 16,
                      backgroundColor: "rgba(243,239,231,0.04)",
                      borderLeft: `4px solid ${label === "2FA KEY" ? RED : "rgba(243,239,231,0.35)"}`,
                    }}
                  >
                    <div
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 20,
                        color: DIM,
                        marginBottom: 6,
                      }}
                    >
                      {label}
                    </div>
                    <div
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 32,
                        fontWeight: 800,
                        color: label === "2FA KEY" ? RED : PAPER,
                      }}
                    >
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Burn-after-reading countdown bar */}
              {!sealed && (
                <div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontFamily: FONT_SANS,
                      fontSize: 26,
                      fontWeight: 800,
                      color: RED,
                      marginBottom: 10,
                    }}
                  >
                    <span>阅后即焚倒计时（关闭即封存）</span>
                    <span style={{ fontFamily: FONT_MONO }}>
                      {countdown.toFixed(1)}s
                    </span>
                  </div>
                  <div
                    style={{
                      width: "100%",
                      height: 10,
                      backgroundColor: "rgba(255,51,0,0.18)",
                    }}
                  >
                    <div
                      style={{
                        width: `${(countdown / 3.0) * 100}%`,
                        height: "100%",
                        backgroundColor: RED,
                        boxShadow: `0 0 18px ${RED}`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* SEALED RUBBER STAMP OVERLAY */}
              {sealed && (
                <AbsoluteFill
                  style={{
                    justifyContent: "center",
                    alignItems: "center",
                    backgroundColor: "rgba(8,8,7,0.55)",
                  }}
                >
                  <div
                    style={{
                      padding: "28px 46px",
                      border: `8px solid ${RED}`,
                      backgroundColor: "rgba(8,8,7,0.92)",
                      boxShadow: "0 0 70px rgba(255,51,0,0.55)",
                      transform: `rotate(-8deg) scale(${interpolate(stampPop, [0, 1], [1.8, 1])})`,
                      textAlign: "center",
                    }}
                  >
                    <div
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 28,
                        fontWeight: 800,
                        letterSpacing: "0.22em",
                        color: RED,
                        marginBottom: 10,
                      }}
                    >
                      PERMANENTLY SEALED
                    </div>
                    <div
                      style={{
                        fontFamily: FONT_SANS,
                        fontWeight: 900,
                        fontSize: 72,
                        color: PAPER,
                        lineHeight: 1.1,
                      }}
                    >
                      已永久封存
                    </div>
                    <div
                      style={{
                        marginTop: 12,
                        fontFamily: FONT_SANS,
                        fontWeight: 800,
                        fontSize: 32,
                        color: RED,
                      }}
                    >
                      仅展示一次 · 概不补发
                    </div>
                  </div>
                </AbsoluteFill>
              )}
            </div>
          )}
        </AbsoluteFill>
      ) : (
        /* OUTRO (552 - 690) */
        <AbsoluteFill
          style={{
            justifyContent: "center",
            alignItems: "center",
            paddingBottom: 140,
          }}
        >
          <div
            style={{
              textAlign: "center",
              transform: `scale(${interpolate(outroPop, [0, 1], [0.88, 1])})`,
            }}
          >
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 800,
                letterSpacing: "0.18em",
                color: RED,
                marginBottom: 28,
              }}
            >
              ZERO HUMAN // 24H AUTO
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 118,
                lineHeight: 1.16,
                color: PAPER,
              }}
            >
              全自动秒发
            </div>
            <div
              style={{
                fontFamily: FONT_SANS,
                fontWeight: 900,
                fontSize: 118,
                lineHeight: 1.16,
                color: RED,
                marginBottom: 54,
              }}
            >
              不废话不扯皮。
            </div>
            <div
              style={{
                display: "inline-block",
                padding: "20px 44px",
                border: `2px solid ${RED}`,
                backgroundColor: "rgba(255,51,0,0.12)",
                fontFamily: FONT_MONO,
                fontSize: 54,
                fontWeight: 800,
                color: PAPER,
              }}
            >
              BlameThem<span style={{ color: RED }}>.shop</span>
            </div>
          </div>
        </AbsoluteFill>
      )}

      <BrandCornerBadge />

      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 6,
          width: `${progressPct}%`,
          backgroundColor: RED,
        }}
      />
    </AbsoluteFill>
  );
};
