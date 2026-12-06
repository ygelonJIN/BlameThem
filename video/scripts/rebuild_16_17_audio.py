#!/usr/bin/env python3
"""
Rebuild fast, zero-dead-frame audio + timelines for 16 (quiz) & 17 (native),
updating ONLY 'quiz' and 'native' keys in video/src/batch3Timelines.json.
"""

from __future__ import annotations

import json
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_DIR = os.path.dirname(SCRIPT_DIR)
PUB_DIR = os.path.join(VIDEO_DIR, "public")
SRC_DIR = os.path.join(VIDEO_DIR, "src")
sys.path.insert(0, SCRIPT_DIR)

import build_batch4_audio as b4  # reuse clean SFX & TTS primitives


def build_16_quiz_v2() -> dict:
    print("\n=== 16 三题劝退测试_敢进吗 (v2) ===")
    spec = [
        ("q1",   "白桦", "极快、考官压迫感。", "第一题，到手就乱改资料？直接淘汰。", 1.30, 1.26, 0.14),
        ("q2",   "白桦", "极快、冷酷嘲讽。", "第二题，搞崩了找客服哭？压根没客服。", 1.30, 1.26, 0.14),
        ("q3",   "白桦", "低沉干脆、发问。", "第三题，能接受售出不退、后果自负吗？", 1.28, 1.28, 0.16),
        ("pass", "白桦", "磁性酷感、霸气收尾。", "三题全过，准许入场。", 1.24, 1.28, 0.0),
    ]
    cur = 0.06
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = b4.prep_voice(text, voice, style, f"v13r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": b4.s2f(cur), "endFrame": b4.s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = b4.make_buf(total_s)
    b4.add_ambient_pulse(buf, amp=0.06, freq=54.0, bpm=138.0)

    for k in ("q1", "q2"):
        t_st = items[k]["startSec"]
        t_hit = t_st + items[k]["durSec"] * 0.56
        b4.add_whoosh(buf, max(0.0, t_st - 0.08), 0.18, 0.52)
        b4.add_click(buf, t_hit - 0.06, 0.52, 1600.0)
        b4.add_shatter(buf, t_hit, 0.78)

    t3 = items["q3"]["startSec"]
    t3_ok = t3 + items["q3"]["durSec"] * 0.76
    b4.add_whoosh(buf, t3 - 0.08, 0.18, 0.52)
    b4.add_click(buf, t3_ok, 0.56, 1800.0)

    t_pass = items["pass"]["startSec"]
    b4.add_laser(buf, t_pass - 0.10, 0.32, 0.85)
    b4.add_sub_boom(buf, t_pass, 0.48, 0.92)

    bed = os.path.join(b4.TMP_DIR, "bed_v13r.wav")
    b4.write_wav(buf, bed)
    b4.mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v13-quiz.wav"), bed_vol=0.52)

    return {
        "durationInFrames": b4.s2f(total_s),
        "q1StampFrame": b4.s2f(items["q1"]["startSec"] + items["q1"]["durSec"] * 0.56),
        "q2StampFrame": b4.s2f(items["q2"]["startSec"] + items["q2"]["durSec"] * 0.56),
        "q3CheckFrame": b4.s2f(t3_ok),
        "passFrame": items["pass"]["startFrame"],
        "outroFrame": items["pass"]["endFrame"] + 4,
        "items": items,
    }


def build_17_native_v2() -> dict:
    print("\n=== 17 拒绝套壳降智_原生直连 (v2) ===")
    spec = [
        ("s1",  "苏打", "语速极快、嫌弃吐槽。", "中转限流、拼车降智，用两天还跑路？", 1.30, 1.24, 0.12),
        ("s2",  "白桦", "利落斩断、霸气。", "直接切原生独享环境。", 1.28, 1.28, 0.12),
        ("s3",  "白桦", "干脆有力、节奏快。", "全套原版满血直出，不拼车、不降智。", 1.28, 1.28, 0.14),
        ("end", "白桦", "低沉磁性收尾。", "用过原生，就回不去了。", 1.24, 1.28, 0.0),
    ]
    cur = 0.06
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = b4.prep_voice(text, voice, style, f"v14r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": b4.s2f(cur), "endFrame": b4.s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = b4.make_buf(total_s)
    b4.add_ambient_pulse(buf, amp=0.065, freq=52.0, bpm=140.0)

    # Glitch clicks during s1 split-screen lag
    for i in range(6):
        b4.add_click(buf, 0.20 + i * 0.24, 0.36, 720.0 + (i % 2) * 180)

    # Crush transition at s2
    t_crush = items["s2"]["startSec"] - 0.08
    b4.add_laser(buf, t_crush, 0.36, 0.90)
    b4.add_sub_boom(buf, items["s2"]["startSec"], 0.45, 0.92)
    b4.add_whoosh(buf, items["s3"]["startSec"] - 0.08, 0.22, 0.62)
    b4.add_sub_boom(buf, items["s3"]["startSec"], 0.38, 0.86)
    b4.add_sub_boom(buf, items["end"]["startSec"], 0.45, 0.88)

    bed = os.path.join(b4.TMP_DIR, "bed_v14r.wav")
    b4.write_wav(buf, bed)
    b4.mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v14-native.wav"), bed_vol=0.52)

    return {
        "durationInFrames": b4.s2f(total_s),
        "crushFrame": b4.s2f(t_crush),
        "nativeFullFrame": items["s2"]["startFrame"],
        "specsFrame": items["s3"]["startFrame"],
        "outroFrame": items["end"]["startFrame"],
        "items": items,
    }


def main() -> None:
    json_path = os.path.join(SRC_DIR, "batch3Timelines.json")
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    data["quiz"] = build_16_quiz_v2()
    data["native"] = build_17_native_v2()
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"\n[DONE] Updated quiz & native in {json_path}")


if __name__ == "__main__":
    main()
