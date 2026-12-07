import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export interface SubtitleItem {
  at: number;
  end: number;
  text: string;
}

export interface HudOverlayProps {
  topTag?: string;
  topValue?: string;
  accentColor?: string;
  items?: Record<string, SubtitleItem>;
  outroAt: number;
  outroHeadline?: string;
  outroSub?: string;
}

export const INK = "#080807";
export const PAPER = "#f3efe7";
export const ORANGE = "#ff5500";
export const RED = "#ff3300";
export const DIM = "#8c877d";
export const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif';
export const FONT_MONO = '"SF Mono", "JetBrains Mono", Menlo, monospace';

/**
 * Pure clean end-card overlay only — zero top bar, zero bottom-left subtitle box,
 * keeping the 3D hardware scene 100% unobstructed.
 */
export const HudOverlay: React.FC<HudOverlayProps> = ({
  accentColor = ORANGE,
  outroAt,
  outroHeadline = "GEMINI + ANTIGRAVITY",
  outroSub = "独立原生成品 · ¥39",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (frame < outroAt) return null;

  const outroP = spring({
    frame: Math.max(0, frame - outroAt),
    fps,
    config: { damping: 18, stiffness: 220 },
  });

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        fontFamily: FONT_SANS,
        background: `rgba(8, 8, 7, ${interpolate(outroP, [0, 1], [0, 0.93])})`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        paddingBottom: 170,
      }}
    >
      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 28,
          letterSpacing: 6,
          color: accentColor,
          fontWeight: 800,
          marginBottom: 18,
          opacity: outroP,
          transform: `translateY(${interpolate(outroP, [0, 1], [18, 0])}px)`,
        }}
      >
        {outroHeadline}
      </div>
      <div
        style={{
          fontFamily: FONT_MONO,
          fontSize: 84,
          fontWeight: 900,
          letterSpacing: 2,
          color: PAPER,
          opacity: outroP,
          transform: `scale(${interpolate(outroP, [0, 1], [0.92, 1])})`,
        }}
      >
        BlameThem.shop
      </div>
      <div
        style={{
          marginTop: 28,
          padding: "14px 36px",
          background: accentColor,
          fontSize: 34,
          fontWeight: 900,
          letterSpacing: 2,
          color: INK,
          opacity: outroP,
        }}
      >
        {outroSub}
      </div>
    </div>
  );
};
