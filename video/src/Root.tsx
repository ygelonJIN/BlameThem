import React from "react";
import { Composition } from "remotion";
import { BlameThemHook } from "./BlameThemHook";
import { BlameThemChat } from "./BlameThemChat";
import { BlameThemDelivery } from "./BlameThemDelivery";
import { BlameThemSlash } from "./BlameThemSlash";
import { BlameThemBarrage } from "./BlameThemBarrage";
import { BrandCornerBadge } from "./BrandCornerBadge";
import chatTimeline from "./chatTimeline.json";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="BlameThemHook"
        component={BlameThemHook}
        durationInFrames={780}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemChat"
        component={BlameThemChat}
        durationInFrames={chatTimeline.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemDelivery"
        component={BlameThemDelivery}
        durationInFrames={690}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemSlash"
        component={BlameThemSlash}
        durationInFrames={540}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemBarrage"
        component={BlameThemBarrage}
        durationInFrames={780}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BadgeOnly"
        component={() => <BrandCornerBadge top={158} />}
        durationInFrames={1}
        fps={60}
        width={1080}
        height={1920}
      />
    </>
  );
};
