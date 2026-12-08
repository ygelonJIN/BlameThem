import React from "react";
import { Composition } from "remotion";
import { BlameThemHook } from "./BlameThemHook";
import { BlameThemChat } from "./BlameThemChat";
import { BlameThemDelivery } from "./BlameThemDelivery";
import { BlameThemSlash } from "./BlameThemSlash";
import { BlameThemBarrage } from "./BlameThemBarrage";
import { BlameThemCheckbox } from "./BlameThemCheckbox";
import { BlameThemError } from "./BlameThemError";
import { BlameThemCipher } from "./BlameThemCipher";
import { BlameThemCompare } from "./BlameThemCompare";
import { BlameThemPrice } from "./BlameThemPrice";
import { BlameThemRival } from "./BlameThemRival";
import { BlameThemMidnight } from "./BlameThemMidnight";
import { BlameThemDeadly } from "./BlameThemDeadly";
import { BlameThemQuiz } from "./BlameThemQuiz";
import { BlameThemNative } from "./BlameThemNative";
import { BlameThemNoRefund } from "./BlameThemNoRefund";
import { BlameThemTwelveWords } from "./BlameThemTwelveWords";
import { BlameThemKickOut } from "./BlameThemKickOut";
import { BlameThemKinetic } from "./BlameThemKinetic";
import { BlameThemMidnightTaboo } from "./BlameThemMidnightTaboo";
import { BlameThemReactor3D } from "./BlameThemReactor3D";
import { BlameThemForge3D } from "./BlameThemForge3D";
import { BlameThemAutopsy } from "./BlameThemAutopsy";
import { BlameThemGitLog } from "./BlameThemGitLog";
import { BlameThemReversePua } from "./BlameThemReversePua";
import { BrandCornerBadge } from "./BrandCornerBadge";
import chatTimeline from "./chatTimeline.json";
import batch2Timelines from "./batch2Timelines.json";
import batch3Timelines from "./batch3Timelines.json";
import batch4Timelines from "./batch4Timelines.json";
import batch5Timelines from "./batch5Timelines.json";
import batch6Timelines from "./batch6Timelines.json";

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
        id="BlameThemCheckbox"
        component={BlameThemCheckbox}
        durationInFrames={batch2Timelines.checkbox.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemError"
        component={BlameThemError}
        durationInFrames={batch2Timelines.error.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemCipher"
        component={BlameThemCipher}
        durationInFrames={batch2Timelines.cipher.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemCompare"
        component={BlameThemCompare}
        durationInFrames={batch2Timelines.compare.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemPrice"
        component={BlameThemPrice}
        durationInFrames={batch2Timelines.price.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemRival"
        component={BlameThemRival}
        durationInFrames={batch3Timelines.rival.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemMidnight"
        component={BlameThemMidnight}
        durationInFrames={batch3Timelines.midnight.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemDeadly"
        component={BlameThemDeadly}
        durationInFrames={batch3Timelines.deadly.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemQuiz"
        component={BlameThemQuiz}
        durationInFrames={batch3Timelines.quiz.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemNative"
        component={BlameThemNative}
        durationInFrames={batch3Timelines.native.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemNoRefund"
        component={BlameThemNoRefund}
        durationInFrames={batch4Timelines.norefund.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemTwelveWords"
        component={BlameThemTwelveWords}
        durationInFrames={batch4Timelines.twelve.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemKickOut"
        component={BlameThemKickOut}
        durationInFrames={batch4Timelines.kickout.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemKinetic"
        component={BlameThemKinetic}
        durationInFrames={batch4Timelines.kinetic.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemMidnightTaboo"
        component={BlameThemMidnightTaboo}
        durationInFrames={batch4Timelines.taboo.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemReactor3D"
        component={BlameThemReactor3D}
        durationInFrames={batch5Timelines.reactor.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemForge3D"
        component={BlameThemForge3D}
        durationInFrames={batch5Timelines.forge.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemAutopsy"
        component={BlameThemAutopsy}
        durationInFrames={batch6Timelines.autopsy.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemGitLog"
        component={BlameThemGitLog}
        durationInFrames={batch6Timelines.gitlog.durationInFrames}
        fps={60}
        width={1080}
        height={1920}
      />
      <Composition
        id="BlameThemReversePua"
        component={BlameThemReversePua}
        durationInFrames={batch6Timelines.reverse.durationInFrames}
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
