import React from "react";
import { AbsoluteFill, Audio, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import timelines from "./batch6Timelines.json";

const TL = timelines.autopsy;
const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif';
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, monospace';

const BG_DARK = "#080807";
const BG_PAPER = "#f3efe7";
const INK_LIGHT = "#f3efe7";
const INK_DARK = "#0c0b0a";
const RED = "#ff331f";
const MUTED_LIGHT = "rgba(243,239,231,0.42)";
const HAIRLINE_LIGHT = "rgba(243,239,231,0.13)";

// Deterministic pseudo-random helper
const seeded = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// Precomputed 60 dirty-IP rays converging on center node (Scene 1)
const RAYS = Array.from({ length: 60 }, (_, i) => {
  const angle = (i / 60) * Math.PI * 2 + (seeded(i, 1) - 0.5) * 0.14;
  const dist = 540 + seeded(i, 2) * 260;
  const startOffset = Math.floor(seeded(i, 3) * 105); // staggered arrival across 105 frames
  const speed = 14 + Math.floor(seeded(i, 4) * 14);
  const ip = `${45 + Math.floor(seeded(i, 5) * 165)}.${Math.floor(seeded(i, 6) * 255)}.*.*`;
  const showLabel = i % 7 === 0;
  return { angle, dist, startOffset, speed, ip, showLabel };
});

// 10 cascading verification popups (Scene 3)
const POPUPS = [
  { title: "VERIFY IDENTITY", body: "检测到异常登录环境，请先查阅自救指南", btn: "RETRY", at: 0 },
  { title: "SECURITY CHECK", body: "请勿短时间内重复提交验证请求", btn: "RETRY (2)", at: 18 },
  { title: "UNUSUAL ACTIVITY", body: "当前请求频次触发一级风控阈值", btn: "RETRY (3)", at: 34 },
  { title: "SESSION FLAGGED", body: "连续失败，建议切换干净冷门区重试", btn: "RETRY (4)", at: 48 },
  { title: "RATE LIMIT WARNING", body: "频繁点击重试将直接导致风控升级", btn: "RETRY (5)", at: 61 },
  { title: "RISK LEVEL: HIGH", body: "系统已拦截本次会话令牌", btn: "RETRY (6)", at: 74 },
  { title: "TOO MANY ATTEMPTS", body: "剩余尝试次数不足，请立即停止", btn: "RETRY (7)", at: 87 },
  { title: "ACCESS RESTRICTED", body: "触发防刷保护，验证通道即将关闭", btn: "RETRY (8)", at: 100 },
  { title: "FINAL WARNING", body: "最后一次警告：再次重试将永久锁死", btn: "RETRY (9)", at: 114 },
  { title: "ACCOUNT LOCKED", body: "已达风控熔断上限 · 无法恢复", btn: "LOCKED (10/10)", at: 130 },
];

export const BlameThemAutopsy: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const isScene0 = frame < TL.c1At;
  const isScene1 = frame >= TL.c1At && frame < TL.c2At;
  const isScene2 = frame >= TL.c2At && frame < TL.c3At;
  const isScene3 = frame >= TL.c3At && frame < TL.verdictAt;
  const isVerdict = frame >= TL.verdictAt && frame < TL.endStart;
  const isEnd = frame >= TL.endStart;

  const stageProgress = interpolate(frame, [0, TL.endStart], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ backgroundColor: isVerdict ? BG_PAPER : BG_DARK, fontFamily: FONT_SANS, overflow: "hidden" }}>
      <Audio src={staticFile("sfx-v26-autopsy.wav")} />

      {/* ================================================================= */}
      {/* SCENE 0: OPENING ECG -> FLATLINE -> 03:00.00 SURVIVAL CLOCK       */}
      {/* ================================================================= */}
      {isScene0 && <SceneOpening frame={frame} fps={fps} />}

      {/* ================================================================= */}
      {/* SCENE 1: CAUSE 01 - 1 NODE OVERLOADED BY 60 DIRTY SHARED RAYS     */}
      {/* ================================================================= */}
      {isScene1 && <SceneDirtyEnv frame={frame - TL.c1At} stampLocal={TL.c1Stamp - TL.c1At} fps={fps} />}

      {/* ================================================================= */}
      {/* SCENE 2: CAUSE 02 - LAX -> NRT -> SIN GEO-JUMP + GEOFENCE LOCK    */}
      {/* ================================================================= */}
      {isScene2 && <SceneGeoJump frame={frame - TL.c2At} stampLocal={TL.c2Stamp - TL.c2At} fps={fps} />}

      {/* ================================================================= */}
      {/* SCENE 3: CAUSE 03 - 10x RETRY POPUP CASCADE + RED LINE SLASH      */}
      {/* ================================================================= */}
      {isScene3 && <SceneRetryCascade frame={frame - TL.c3At} stampLocal={TL.c3Stamp - TL.c3At} fps={fps} />}

      {/* ================================================================= */}
      {/* SCENE 4: VERDICT (PAPER INVERSION) + +¥20 MANUAL COMPARISON       */}
      {/* ================================================================= */}
      {isVerdict && <SceneVerdict frame={frame - TL.verdictAt} fps={fps} />}

      {/* ================================================================= */}
      {/* PERSISTENT SWISS EDITORIAL HEADER (Hidden on End Card)            */}
      {/* ================================================================= */}
      {!isEnd && (
        <div
          style={{
            position: "absolute",
            top: 86,
            left: 72,
            right: 160,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontFamily: FONT_MONO,
            fontSize: 20,
            letterSpacing: "0.14em",
            color: isVerdict ? "rgba(12,11,10,0.55)" : MUTED_LIGHT,
          }}
        >
          <span>CASE // #8842</span>
          <div
            style={{
              flex: 1,
              height: 1,
              margin: "0 24px",
              backgroundColor: isVerdict ? "rgba(12,11,10,0.14)" : HAIRLINE_LIGHT,
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: `${stageProgress * 100}%`,
                backgroundColor: isVerdict ? INK_DARK : RED,
              }}
            />
          </div>
          <span style={{ color: frame >= 63 ? RED : INK_LIGHT }}>
            {frame < 63 ? "ALIVE" : isVerdict ? "CLOSED" : "DECEASED"}
          </span>
        </div>
      )}

      {/* ================================================================= */}
      {/* SCENE 5: CLEAN END CARD                                           */}
      {/* ================================================================= */}
      {isEnd && <SceneEndCard frame={frame - TL.endStart} fps={fps} />}
    </AbsoluteFill>
  );
};

/* -------------------------------------------------------------------------- */
/* SCENE 0: OPENING                                                           */
/* -------------------------------------------------------------------------- */
const SceneOpening: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const flatAt = 63;
  const isFlat = frame >= flatAt;

  // Sharp ECG trace synchronized to beep at frame 2 & 33, then flatlines at frame 63
  const ecgPoints: string[] = [];
  for (let x = 0; x <= 900; x += 6) {
    let y = 120;
    if (!isFlat) {
      // Traveling pulse wave
      const head = (frame * 14) % 900;
      const dist1 = x - head;
      const dist2 = x - ((head - 450 + 900) % 900);
      const spike = (d: number) => {
        if (Math.abs(d) < 8) return -92;
        if (d >= 8 && d < 18) return 54;
        if (d > -20 && d <= -8) return 18;
        return 0;
      };
      y = 120 + spike(dist1) + spike(dist2);
    } else {
      // Rapid damp to dead flat line
      const decay = Math.exp(-(frame - flatAt) * 0.22);
      y = 120 + Math.sin(x * 0.08 + frame * 0.5) * 16 * decay;
    }
    ecgPoints.push(`${x},${y.toFixed(1)}`);
  }

  // Title reveal after flatline
  const titleIn = spring({ frame: Math.max(0, frame - flatAt), fps, config: { damping: 18, stiffness: 160 } });

  // Survival clock runs from 00:00.00 to 03:00.00 then freezes
  const clockSec = interpolate(frame, [flatAt + 6, flatAt + 78], [0, 180], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const mins = String(Math.floor(clockSec / 60)).padStart(2, "0");
  const secs = String(Math.floor(clockSec % 60)).padStart(2, "0");
  const ms = String(Math.floor((clockSec % 1) * 100)).padStart(2, "0");

  // Zoom-in transition into Scene 1 center node
  const exitZoom = interpolate(frame, [TL.c1At - 22, TL.c1At], [1, 1.18], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const exitOpacity = interpolate(frame, [TL.c1At - 10, TL.c1At], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Heartbeat micro-pulse before flatline
  const beatPulse = !isFlat && (Math.abs(frame - 4) < 5 || Math.abs(frame - 35) < 5) ? 1.035 : 1;

  return (
    <AbsoluteFill style={{ transform: `scale(${exitZoom})`, opacity: exitOpacity }}>
      {/* Subtle architectural vertical axis */}
      <div
        style={{
          position: "absolute",
          left: 72,
          top: 150,
          bottom: 390,
          width: 1,
          backgroundColor: HAIRLINE_LIGHT,
        }}
      />

      {/* Top Editorial Title */}
      <div
        style={{
          position: "absolute",
          top: 230,
          left: 108,
          right: 160,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 22,
            letterSpacing: "0.22em",
            color: isFlat ? RED : MUTED_LIGHT,
            marginBottom: 18,
          }}
        >
          POST-MORTEM REPORT
        </div>
        <div
          style={{
            fontSize: 104,
            fontWeight: 900,
            letterSpacing: "-0.04em",
            lineHeight: 1.02,
            color: INK_LIGHT,
            transform: `scale(${beatPulse})`,
            transformOrigin: "left center",
          }}
        >
          验尸报告
        </div>
        <div
          style={{
            marginTop: 22,
            fontFamily: FONT_MONO,
            fontSize: 30,
            color: MUTED_LIGHT,
            letterSpacing: "0.06em",
          }}
        >
          SUBJECT · 八八四二号成品
        </div>
      </div>

      {/* Pure Minimalist ECG Vector Line (middle stage) */}
      <div
        style={{
          position: "absolute",
          top: 720,
          left: 72,
          width: 860,
          height: 240,
        }}
      >
        <svg width="860" height="240" viewBox="0 0 900 240" style={{ overflow: "visible" }}>
          <line x1="0" y1="120" x2="900" y2="120" stroke={HAIRLINE_LIGHT} strokeWidth="1" />
          <polyline
            points={ecgPoints.join(" ")}
            fill="none"
            stroke={isFlat ? RED : INK_LIGHT}
            strokeWidth={isFlat ? "3.5" : "3"}
            strokeLinejoin="miter"
          />
          {/* Traveling dot */}
          <circle
            cx={isFlat ? 450 : (frame * 14) % 900}
            cy={120}
            r={isFlat ? 7 : 5}
            fill={isFlat ? RED : INK_LIGHT}
          />
        </svg>
      </div>

      {/* Survival Duration Clock (reveals cleanly on flatline) */}
      <div
        style={{
          position: "absolute",
          top: 1040,
          left: 108,
          right: 160,
          opacity: titleIn,
          transform: `translateY(${(1 - titleIn) * 32}px)`,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 22,
            letterSpacing: "0.2em",
            color: MUTED_LIGHT,
            marginBottom: 14,
          }}
        >
          SURVIVAL DURATION // 存活时间
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 22 }}>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 112,
              fontWeight: 800,
              letterSpacing: "-0.04em",
              color: clockSec >= 180 ? RED : INK_LIGHT,
              lineHeight: 1,
            }}
          >
            {mins}:{secs}
          </span>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 38,
              color: MUTED_LIGHT,
            }}
          >
            .{ms}
          </span>
        </div>
        <div
          style={{
            marginTop: 22,
            fontSize: 34,
            fontWeight: 600,
            color: INK_LIGHT,
            letterSpacing: "0.02em",
          }}
        >
          仅存活 <span style={{ color: RED }}>三分钟</span>，以下为三项致命操作。
        </div>
      </div>
    </AbsoluteFill>
  );
};

/* -------------------------------------------------------------------------- */
/* SCENE 1: CAUSE 01 - DIRTY SHARED ENVIRONMENT (NODE OVERLOAD)               */
/* -------------------------------------------------------------------------- */
const SceneDirtyEnv: React.FC<{ frame: number; stampLocal: number; fps: number }> = ({ frame, stampLocal, fps }) => {
  const stamped = frame >= stampLocal;
  const stampSp = spring({ frame: Math.max(0, frame - stampLocal), fps, config: { damping: 14, stiffness: 260 } });
  const titleIn = spring({ frame, fps, config: { damping: 18, stiffness: 170 } });

  // Center of visual stage (safe zone centered slightly left of 540 to respect right >=150px)
  const cx = 468;
  const cy = 910;

  // Count how many rays have reached the node
  let activeConnections = 1;
  for (const r of RAYS) {
    if (frame > r.startOffset + r.speed) activeConnections += 247;
  }
  const sharedCount = Math.min(14820, activeConnections);
  const overloadRatio = Math.min(1, frame / Math.max(1, stampLocal));

  // Local micro-recoil on the node when overload hits
  const nodeRecoil = stamped && frame - stampLocal < 7 ? Math.sin((frame - stampLocal) * 2.5) * 6 : 0;

  // Node vibration increases as more rays pierce it
  const jitterX = !stamped && overloadRatio > 0.35 ? Math.sin(frame * 1.9) * overloadRatio * 3.5 : 0;
  const jitterY = !stamped && overloadRatio > 0.35 ? Math.cos(frame * 2.3) * overloadRatio * 3.5 : 0;

  return (
    <AbsoluteFill>
      {/* Editorial Header */}
      <div
        style={{
          position: "absolute",
          top: 190,
          left: 72,
          right: 160,
          opacity: titleIn,
          transform: `translateY(${(1 - titleIn) * 28}px)`,
        }}
      >
        <div style={{ fontFamily: FONT_MONO, fontSize: 22, letterSpacing: "0.18em", color: RED, marginBottom: 12 }}>
          CAUSE 01 / 03
        </div>
        <div style={{ fontSize: 70, fontWeight: 900, color: INK_LIGHT, lineHeight: 1.12, letterSpacing: "-0.02em" }}>
          刚到手就挂
          <br />
          <span style={{ color: RED }}>万人共享脏环境</span>
        </div>
      </div>

      {/* Pure Geometric Visualization: 1 White Node Overwhelmed by 60 Red Rays */}
      <svg
        width="1080"
        height="1920"
        viewBox="0 0 1080 1920"
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        {/* Concentric minimalist radar rings */}
        {[120, 240, 360].map((rad) => (
          <circle
            key={rad}
            cx={cx}
            cy={cy}
            r={rad}
            fill="none"
            stroke={HAIRLINE_LIGHT}
            strokeWidth="1"
            strokeDasharray={rad === 240 ? "4 8" : undefined}
          />
        ))}

        {/* Incoming dirty-IP rays converging into the single account node */}
        {RAYS.map((ray, i) => {
          const p = interpolate(frame, [ray.startOffset, ray.startOffset + ray.speed], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          if (p <= 0) return null;
          const sx = cx + Math.cos(ray.angle) * ray.dist;
          const sy = cy + Math.sin(ray.angle) * ray.dist;
          const ex = sx + (cx - sx) * p;
          const ey = sy + (cy - sy) * p;
          const lx = cx + Math.cos(ray.angle) * 320;
          const ly = cy + Math.sin(ray.angle) * 320;

          return (
            <g key={i}>
              <line
                x1={sx}
                y1={sy}
                x2={ex}
                y2={ey}
                stroke={RED}
                strokeWidth={p >= 1 ? 1.4 : 2}
                strokeOpacity={p >= 1 ? 0.52 : 0.9}
              />
              {p < 1 && <circle cx={ex} cy={ey} r="3" fill={INK_LIGHT} />}
              {ray.showLabel && p > 0.6 && (
                <text
                  x={lx}
                  y={ly}
                  fill="rgba(243,239,231,0.38)"
                  fontSize="16"
                  fontFamily={FONT_MONO}
                  textAnchor="middle"
                >
                  {ray.ip}
                </text>
              )}
            </g>
          );
        })}

        {/* Rotating overload arc around the node */}
        <circle
          cx={cx + jitterX + nodeRecoil}
          cy={cy + jitterY}
          r={68}
          fill="none"
          stroke={RED}
          strokeWidth="2.5"
          strokeDasharray={`${overloadRatio * 427} 427`}
          transform={`rotate(${-90 + frame * 2.4} ${cx + jitterX + nodeRecoil} ${cy + jitterY})`}
        />

        {/* Central Account Node */}
        <circle
          cx={cx + jitterX + nodeRecoil}
          cy={cy + jitterY}
          r={stamped ? 48 : 38 + overloadRatio * 8}
          fill={stamped ? BG_DARK : overloadRatio > 0.72 ? RED : INK_LIGHT}
          stroke={stamped ? RED : INK_LIGHT}
          strokeWidth={stamped ? 4 : 2}
        />

        {/* Center label */}
        <text
          x={cx + jitterX + nodeRecoil}
          y={cy + jitterY + 7}
          fill={stamped ? RED : BG_DARK}
          fontSize="22"
          fontWeight="800"
          fontFamily={FONT_MONO}
          textAnchor="middle"
        >
          {stamped ? "DEAD" : "#8842"}
        </text>
      </svg>

      {/* Bottom Data Strip (strictly above bottom >= 380px safe zone) */}
      <div
        style={{
          position: "absolute",
          bottom: 390,
          left: 72,
          right: 160,
          borderTop: `1px solid ${HAIRLINE_LIGHT}`,
          paddingTop: 26,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
        }}
      >
        <div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 18, letterSpacing: "0.14em", color: MUTED_LIGHT }}>
            CONCURRENT SESSIONS ON SAME IP
          </div>
          <div
            style={{
              marginTop: 8,
              fontFamily: FONT_MONO,
              fontSize: 64,
              fontWeight: 800,
              color: sharedCount > 500 ? RED : INK_LIGHT,
              lineHeight: 1,
            }}
          >
            {sharedCount.toLocaleString()}
          </div>
        </div>

        {/* Crisp Editorial Verdict Tag on Stamp */}
        <div
          style={{
            opacity: stamped ? stampSp : 0,
            transform: `translateY(${(1 - stampSp) * 18}px)`,
            textAlign: "right",
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 18, letterSpacing: "0.16em", color: RED }}>OVERLOAD</div>
          <div style={{ fontSize: 42, fontWeight: 900, color: INK_LIGHT, marginTop: 4 }}>致死量</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

/* -------------------------------------------------------------------------- */
/* SCENE 2: CAUSE 02 - 3 MINUTES ACROSS 3 CONTINENTS (GEO TRAJECTORY)         */
/* -------------------------------------------------------------------------- */
const SceneGeoJump: React.FC<{ frame: number; stampLocal: number; fps: number }> = ({ frame, stampLocal, fps }) => {
  const stamped = frame >= stampLocal;
  const stampSp = spring({ frame: Math.max(0, frame - stampLocal), fps, config: { damping: 14, stiffness: 260 } });
  const titleIn = spring({ frame, fps, config: { damping: 18, stiffness: 170 } });

  // 3 Continent nodes on minimalist radar coordinate plane (within 72..910 x 470..1240)
  const pts = [
    { code: "LAX", label: "北美 · 洛杉矶", coords: "34.0°N 118.2°W", x: 185, y: 690, t: "00:18" },
    { code: "NRT", label: "东亚 · 东京", coords: "35.7°N 140.3°E", x: 770, y: 610, t: "01:42" },
    { code: "SIN", label: "东南亚 · 新加坡", coords: "1.3°N 103.8°E", x: 560, y: 1120, t: "03:00" },
  ];

  // Segment 1: LAX -> NRT (frame 26..66), Segment 2: NRT -> SIN (frame 72..118)
  const leg1 = interpolate(frame, [26, 66], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const leg2 = interpolate(frame, [72, 118], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  // Quadratic bezier interpolation for crisp great-circle flight arcs
  const qPoint = (p0: { x: number; y: number }, pc: { x: number; y: number }, p1: { x: number; y: number }, t: number) => ({
    x: (1 - t) * (1 - t) * p0.x + 2 * (1 - t) * t * pc.x + t * t * p1.x,
    y: (1 - t) * (1 - t) * p0.y + 2 * (1 - t) * t * pc.y + t * t * p1.y,
  });

  const c1 = { x: 480, y: 470 };
  const c2 = { x: 820, y: 900 };

  const curPos =
    leg2 > 0
      ? qPoint(pts[1], c2, pts[2], leg2)
      : leg1 > 0
        ? qPoint(pts[0], c1, pts[1], leg1)
        : { x: pts[0].x, y: pts[0].y };

  // Distance counter surges as user teleports
  const km = Math.round(leg1 * 8815 + leg2 * 5320);

  // Geofence lock box shrinks tightly onto the triangle at stampLocal
  const lockBoxScale = stamped
    ? interpolate(stampSp, [0, 1], [1.35, 1])
    : 1.45;

  return (
    <AbsoluteFill>
      {/* Editorial Header */}
      <div
        style={{
          position: "absolute",
          top: 190,
          left: 72,
          right: 160,
          opacity: titleIn,
          transform: `translateY(${(1 - titleIn) * 28}px)`,
        }}
      >
        <div style={{ fontFamily: FONT_MONO, fontSize: 22, letterSpacing: "0.18em", color: RED, marginBottom: 12 }}>
          CAUSE 02 / 03
        </div>
        <div style={{ fontSize: 70, fontWeight: 900, color: INK_LIGHT, lineHeight: 1.12, letterSpacing: "-0.02em" }}>
          三分钟内
          <br />
          <span style={{ color: RED }}>连跳三大洲</span>
        </div>
      </div>

      {/* Minimalist Latitude/Longitude Coordinate Canvas */}
      <svg
        width="1080"
        height="1920"
        viewBox="0 0 1080 1920"
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        {/* Fine graticule lines */}
        {[540, 720, 900, 1080, 1260].map((y) => (
          <line key={y} x1="72" y1={y} x2="920" y2={y} stroke={HAIRLINE_LIGHT} strokeWidth="1" />
        ))}
        {[180, 360, 540, 720, 900].map((x) => (
          <line key={x} x1={x} y1="470" x2={x} y2="1280" stroke={HAIRLINE_LIGHT} strokeWidth="1" />
        ))}

        {/* Arc 1: LAX -> NRT */}
        {leg1 > 0 && (
          <path
            d={`M ${pts[0].x} ${pts[0].y} Q ${c1.x} ${c1.y} ${pts[1].x} ${pts[1].y}`}
            fill="none"
            stroke={stamped ? RED : INK_LIGHT}
            strokeWidth="3"
            strokeDasharray="760"
            strokeDashoffset={760 * (1 - leg1)}
          />
        )}

        {/* Arc 2: NRT -> SIN */}
        {leg2 > 0 && (
          <path
            d={`M ${pts[1].x} ${pts[1].y} Q ${c2.x} ${c2.y} ${pts[2].x} ${pts[2].y}`}
            fill="none"
            stroke={RED}
            strokeWidth="3.5"
            strokeDasharray="700"
            strokeDashoffset={700 * (1 - leg2)}
          />
        )}

        {/* Waypoint Nodes */}
        {pts.map((pt, idx) => {
          const reached = idx === 0 || (idx === 1 && leg1 >= 0.98) || (idx === 2 && leg2 >= 0.98);
          return (
            <g key={pt.code} opacity={reached ? 1 : 0.22}>
              <circle cx={pt.x} cy={pt.y} r={reached ? 10 : 6} fill={reached && idx === 2 ? RED : INK_LIGHT} />
              {reached && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={18 + ((frame * 0.9 + idx * 9) % 24)}
                  fill="none"
                  stroke={idx === 2 || stamped ? RED : INK_LIGHT}
                  strokeWidth="1.2"
                  strokeOpacity={1 - (((frame * 0.9 + idx * 9) % 24) / 24)}
                />
              )}
              <text
                x={pt.x}
                y={pt.y - 26}
                fill={reached ? INK_LIGHT : MUTED_LIGHT}
                fontSize="28"
                fontWeight="800"
                fontFamily={FONT_MONO}
                textAnchor="middle"
              >
                {pt.code}
              </text>
              <text
                x={pt.x}
                y={pt.y + 38}
                fill={MUTED_LIGHT}
                fontSize="18"
                fontFamily={FONT_MONO}
                textAnchor="middle"
              >
                {pt.t} · {pt.label}
              </text>
            </g>
          );
        })}

        {/* Live Teleporting Cursor */}
        {!stamped && <circle cx={curPos.x} cy={curPos.y} r="7" fill={RED} />}

        {/* Red Geofence Lock Frame snapping tight at stampLocal */}
        {stamped && (
          <g transform={`translate(480 860) scale(${lockBoxScale}) translate(-480 -860)`} opacity={stampSp}>
            <rect
              x="120"
              y="530"
              width="720"
              height="650"
              fill="rgba(255,51,31,0.06)"
              stroke={RED}
              strokeWidth="2.5"
            />
            <line x1="120" y1="530" x2="840" y2="1180" stroke={RED} strokeWidth="1" strokeOpacity="0.35" />
          </g>
        )}
      </svg>

      {/* Bottom Data Strip */}
      <div
        style={{
          position: "absolute",
          bottom: 390,
          left: 72,
          right: 160,
          borderTop: `1px solid ${HAIRLINE_LIGHT}`,
          paddingTop: 26,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
        }}
      >
        <div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 18, letterSpacing: "0.14em", color: MUTED_LIGHT }}>
            IMPOSSIBLE TRAVEL DISTANCE
          </div>
          <div
            style={{
              marginTop: 8,
              fontFamily: FONT_MONO,
              fontSize: 60,
              fontWeight: 800,
              color: km > 9000 ? RED : INK_LIGHT,
              lineHeight: 1,
            }}
          >
            {km.toLocaleString()} <span style={{ fontSize: 28, color: MUTED_LIGHT }}>KM / 3 MIN</span>
          </div>
        </div>

        <div
          style={{
            opacity: stamped ? stampSp : 0,
            transform: `translateY(${(1 - stampSp) * 18}px)`,
            textAlign: "right",
          }}
        >
          <div style={{ fontFamily: FONT_MONO, fontSize: 18, letterSpacing: "0.16em", color: RED }}>GEO ANOMALY</div>
          <div style={{ fontSize: 42, fontWeight: 900, color: INK_LIGHT, marginTop: 4 }}>瞬间暴毙</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

/* -------------------------------------------------------------------------- */
/* SCENE 3: CAUSE 03 - 10x VERIFICATION POPUP CASCADE + RED SLASH             */
/* -------------------------------------------------------------------------- */
const SceneRetryCascade: React.FC<{ frame: number; stampLocal: number; fps: number }> = ({ frame, stampLocal, fps }) => {
  const stamped = frame >= stampLocal;
  const stampSp = spring({ frame: Math.max(0, frame - stampLocal), fps, config: { damping: 14, stiffness: 260 } });
  const titleIn = spring({ frame, fps, config: { damping: 18, stiffness: 170 } });

  // Count visible popups
  const visibleCount = POPUPS.filter((p) => frame >= p.at + 18).length;
  // Subtle camera pullback as cascade grows
  const cascadeScale = interpolate(visibleCount, [1, 10], [1.0, 0.92], { extrapolateRight: "clamp" });

  // Sharp horizontal red slash cutting through the frozen stack on stampLocal
  const slashProgress = stamped
    ? interpolate(frame, [stampLocal, stampLocal + 9], [0, 1], { extrapolateRight: "clamp" })
    : 0;

  return (
    <AbsoluteFill>
      {/* Editorial Header */}
      <div
        style={{
          position: "absolute",
          top: 190,
          left: 72,
          right: 160,
          opacity: titleIn,
          transform: `translateY(${(1 - titleIn) * 28}px)`,
        }}
      >
        <div style={{ fontFamily: FONT_MONO, fontSize: 22, letterSpacing: "0.18em", color: RED, marginBottom: 12 }}>
          CAUSE 03 / 03
        </div>
        <div style={{ fontSize: 66, fontWeight: 900, color: INK_LIGHT, lineHeight: 1.14, letterSpacing: "-0.02em" }}>
          不看站内自救攻略
          <br />
          <span style={{ color: RED }}>狂点十次重试</span>
        </div>
      </div>

      {/* Cascading Brutalist System Modals */}
      <div
        style={{
          position: "absolute",
          top: 500,
          left: 72,
          right: 160,
          height: 820,
          transform: `scale(${cascadeScale})`,
          transformOrigin: "center center",
          filter: stamped ? "brightness(0.45)" : "none",
        }}
      >
        {POPUPS.map((pop, i) => {
          const appearAt = pop.at + 18;
          if (frame < appearAt) return null;
          const sp = spring({ frame: frame - appearAt, fps, config: { damping: 16, stiffness: 280 } });
          const isLast = i === POPUPS.length - 1;
          const danger = i >= 6;
          // Cascading diagonal offset
          const ox = i * 16;
          const oy = i * 44;

          return (
            <div
              key={i}
              style={{
                position: "absolute",
                top: oy,
                left: ox,
                width: 680,
                backgroundColor: isLast ? "#180908" : "#11100f",
                border: `1.5px solid ${danger ? RED : "rgba(243,239,231,0.28)"}`,
                padding: "26px 30px",
                opacity: sp,
                transform: `translateY(${(1 - sp) * 26}px) scale(${0.96 + sp * 0.04})`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontFamily: FONT_MONO,
                  fontSize: 18,
                  letterSpacing: "0.14em",
                  color: danger ? RED : MUTED_LIGHT,
                  marginBottom: 12,
                }}
              >
                <span>{pop.title}</span>
                <span>{String(i + 1).padStart(2, "0")} / 10</span>
              </div>
              <div style={{ fontSize: 28, fontWeight: 700, color: INK_LIGHT, marginBottom: 20 }}>{pop.body}</div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <div
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 20,
                    fontWeight: 700,
                    letterSpacing: "0.1em",
                    padding: "10px 24px",
                    backgroundColor: isLast ? RED : "transparent",
                    border: `1px solid ${danger ? RED : INK_LIGHT}`,
                    color: isLast ? INK_LIGHT : danger ? RED : INK_LIGHT,
                  }}
                >
                  {pop.btn}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Razor-Sharp Red Horizontal Slash + LOCKED Overlay at stampLocal */}
      {stamped && (
        <>
          <div
            style={{
              position: "absolute",
              top: 900,
              left: 0,
              width: `${slashProgress * 100}%`,
              height: 4,
              backgroundColor: RED,
              boxShadow: "0 0 28px rgba(255,51,31,0.7)",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: 810,
              left: 72,
              right: 160,
              textAlign: "center",
              opacity: stampSp,
              transform: `scale(${0.92 + stampSp * 0.08})`,
            }}
          >
            <div
              style={{
                display: "inline-block",
                backgroundColor: BG_DARK,
                border: `2px solid ${RED}`,
                padding: "22px 48px",
              }}
            >
              <div style={{ fontFamily: FONT_MONO, fontSize: 20, letterSpacing: "0.24em", color: RED }}>
                SESSION TERMINATED
              </div>
              <div style={{ fontSize: 64, fontWeight: 900, color: INK_LIGHT, marginTop: 6 }}>抢救无效</div>
            </div>
          </div>
        </>
      )}

      {/* Bottom Data Strip */}
      <div
        style={{
          position: "absolute",
          bottom: 390,
          left: 72,
          right: 160,
          borderTop: `1px solid ${HAIRLINE_LIGHT}`,
          paddingTop: 26,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
        }}
      >
        <div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 18, letterSpacing: "0.14em", color: MUTED_LIGHT }}>
            RETRY ATTEMPTS
          </div>
          <div
            style={{
              marginTop: 8,
              fontFamily: FONT_MONO,
              fontSize: 60,
              fontWeight: 800,
              color: visibleCount >= 7 ? RED : INK_LIGHT,
              lineHeight: 1,
            }}
          >
            {String(visibleCount).padStart(2, "0")} <span style={{ fontSize: 28, color: MUTED_LIGHT }}>/ 10</span>
          </div>
        </div>
        <div style={{ fontFamily: FONT_MONO, fontSize: 22, color: stamped ? RED : MUTED_LIGHT }}>
          {stamped ? "LOCKED" : "IGNORED GUIDE"}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/* -------------------------------------------------------------------------- */
/* SCENE 4: VERDICT (SWISS PAPER INVERSION + CLEAN DUAL-TRACK SPEC)           */
/* -------------------------------------------------------------------------- */
const SceneVerdict: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  // Phase A (0..175): "结论：死于手欠，自助绝无售后。"
  // Phase B (175..end): "不想当下一个案例，加二十选人工包登。"
  const phaseBAt = 175;
  const inPhaseB = frame >= phaseBAt;

  const pA = spring({ frame, fps, config: { damping: 18, stiffness: 170 } });
  const pB = spring({ frame: Math.max(0, frame - phaseBAt), fps, config: { damping: 18, stiffness: 160 } });

  // Smooth shift up of verdict headline when Phase B comparison enters
  const headerShift = interpolate(pB, [0, 1], [0, -230]);
  const headerScale = interpolate(pB, [0, 1], [1, 0.72]);

  // Animated price counter 0 -> 20 on Phase B entry
  const addPrice = Math.round(
    interpolate(frame, [phaseBAt + 12, phaseBAt + 34], [0, 20], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  // Strike-through line drawing across self-service option
  const strikeW = interpolate(frame, [phaseBAt + 20, phaseBAt + 42], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill>
      {/* Subtle Swiss Architectural Rule */}
      <div
        style={{
          position: "absolute",
          top: 150,
          bottom: 390,
          left: 72,
          width: 1,
          backgroundColor: "rgba(12,11,10,0.12)",
        }}
      />

      {/* Phase A Headline: 结论：死于手欠 */}
      <div
        style={{
          position: "absolute",
          top: 520,
          left: 108,
          right: 160,
          opacity: pA,
          transform: `translateY(${headerShift + (1 - pA) * 36}px) scale(${headerScale})`,
          transformOrigin: "left top",
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 22,
            letterSpacing: "0.22em",
            color: RED,
            marginBottom: 20,
          }}
        >
          FINAL VERDICT // 验尸结论
        </div>
        <div
          style={{
            fontSize: 112,
            fontWeight: 900,
            color: INK_DARK,
            lineHeight: 1.05,
            letterSpacing: "-0.04em",
          }}
        >
          死于手欠
        </div>
        <div
          style={{
            marginTop: 26,
            width: `${interpolate(pA, [0, 1], [0, 100])}%`,
            height: 2,
            backgroundColor: INK_DARK,
          }}
        />
        <div
          style={{
            marginTop: 24,
            fontSize: 40,
            fontWeight: 700,
            color: "rgba(12,11,10,0.72)",
          }}
        >
          自助秒发 · <span style={{ color: RED }}>绝无售后</span>
        </div>
      </div>

      {/* Phase B: Clean Swiss Dual-Track Spec Comparison */}
      {inPhaseB && (
        <div
          style={{
            position: "absolute",
            top: 670,
            left: 108,
            right: 160,
            opacity: pB,
            transform: `translateY(${(1 - pB) * 44}px)`,
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 20,
              letterSpacing: "0.18em",
              color: "rgba(12,11,10,0.5)",
              marginBottom: 26,
            }}
          >
            不想成为下一个案例 // SELECT DELIVERY
          </div>

          {/* Row 1: Self-Service (muted & crossed out) */}
          <div
            style={{
              position: "relative",
              padding: "30px 32px",
              border: "1px solid rgba(12,11,10,0.18)",
              marginBottom: 24,
              opacity: 0.55,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontSize: 38, fontWeight: 800, color: INK_DARK }}>自助秒发</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 24, color: "rgba(12,11,10,0.55)" }}>STANDARD</span>
            </div>
            <div style={{ marginTop: 10, fontSize: 26, color: "rgba(12,11,10,0.65)" }}>
              自行配置网络与登录 · 操作翻车自负
            </div>
            {/* Clean animated strike line */}
            <div
              style={{
                position: "absolute",
                left: 24,
                top: "50%",
                width: `calc(${strikeW}% - 48px)`,
                height: 2,
                backgroundColor: RED,
              }}
            />
          </div>

          {/* Row 2: Manual Assisted Login (+¥20, high-contrast black block) */}
          <div
            style={{
              backgroundColor: INK_DARK,
              color: INK_LIGHT,
              padding: "40px 36px",
              borderLeft: `6px solid ${RED}`,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 18, letterSpacing: "0.18em", color: RED, marginBottom: 8 }}>
                  RECOMMENDED // 省心方案
                </div>
                <div style={{ fontSize: 52, fontWeight: 900, letterSpacing: "-0.02em" }}>人工包登</div>
              </div>
              <div style={{ fontFamily: FONT_MONO, fontSize: 68, fontWeight: 900, color: RED, lineHeight: 1 }}>
                +¥{addPrice}
              </div>
            </div>

            <div
              style={{
                marginTop: 28,
                paddingTop: 24,
                borderTop: `1px solid ${HAIRLINE_LIGHT}`,
                display: "flex",
                flexDirection: "column",
                gap: 12,
                fontSize: 28,
                color: "rgba(243,239,231,0.86)",
              }}
            >
              <div>— 干净独立环境代登，跳过风控雷区</div>
              <div>— 完整留痕交付，到手直接稳定用</div>
            </div>
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};

/* -------------------------------------------------------------------------- */
/* SCENE 5: CLEAN END CARD (1.1s)                                             */
/* -------------------------------------------------------------------------- */
const SceneEndCard: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const sp = spring({ frame, fps, config: { damping: 20, stiffness: 180 } });
  const lineW = interpolate(frame, [4, 24], [0, 320], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: BG_DARK,
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <div
        style={{
          textAlign: "center",
          opacity: sp,
          transform: `translateY(${(1 - sp) * 18}px)`,
        }}
      >
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 74,
            fontWeight: 900,
            letterSpacing: "-0.03em",
            color: INK_LIGHT,
          }}
        >
          BlameThem<span style={{ color: RED }}>.shop</span>
        </div>
        <div
          style={{
            margin: "26px auto 0",
            width: lineW,
            height: 2,
            backgroundColor: INK_LIGHT,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
