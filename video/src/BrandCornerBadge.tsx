import React from "react";
import { useCurrentFrame } from "remotion";

const INK = "#080807";
const PAPER = "#f3efe7";
const RED = "#ff3300";
const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

export const BrandCornerBadge: React.FC<{ top?: number }> = ({ top = 62 }) => {
  const frame = useCurrentFrame();
  const pulse = 0.55 + 0.45 * Math.sin(frame * 0.14);

  return (
    <div
      style={{
        position: "absolute",
        top,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 90,
        display: "inline-flex",
        alignItems: "center",
        gap: 18,
        padding: "14px 28px",
        backgroundColor: "rgba(8, 8, 7, 0.9)",
        border: "2px solid rgba(255, 51, 0, 0.72)",
        boxShadow: "0 10px 36px rgba(0, 0, 0, 0.65), 0 0 26px rgba(255, 51, 0, 0.25)",
        pointerEvents: "none",
      }}
    >
      <span
        style={{
          width: 14,
          height: 14,
          borderRadius: "50%",
          backgroundColor: RED,
          opacity: pulse,
          boxShadow: `0 0 14px ${RED}`,
          flexShrink: 0,
        }}
      />
      <span style={{ fontSize: 34, lineHeight: 1 }}>🇺🇸</span>
      <span
        style={{
          fontFamily: FONT_MONO,
          fontSize: 31,
          fontWeight: 900,
          letterSpacing: "0.02em",
          color: PAPER,
          whiteSpace: "nowrap",
        }}
      >
        GeminiPro <span style={{ color: "rgba(243,239,231,0.38)" }}>·</span>{" "}
        4Argon <span style={{ color: "rgba(243,239,231,0.38)" }}>·</span>{" "}
        Antigravity
      </span>
      <span
        style={{
          padding: "6px 18px",
          backgroundColor: RED,
          fontFamily: FONT_MONO,
          fontSize: 32,
          fontWeight: 900,
          color: INK,
          letterSpacing: "-0.02em",
        }}
      >
        ¥39
      </span>
    </div>
  );
};
