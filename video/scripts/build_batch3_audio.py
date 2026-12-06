#!/usr/bin/env python3
"""
Generate synced SFX beds + MiMo-v2.5-TTS voiceovers + voice-driven frame timelines
for batch 3 videos (13-17):
  13_同行破防_进货倒卖     -> public/sfx-v10-rival.wav
  14_凌晨三点_算力断电     -> public/sfx-v11-midnight.wav
  15_三个死刑操作_防风控   -> public/sfx-v12-deadly.wav
  16_三题劝退测试_敢进吗   -> public/sfx-v13-quiz.wav
  17_拒绝套壳降智_原生直连 -> public/sfx-v14-native.wav

Outputs video/src/batch3Timelines.json so every visual cue is frame-locked to voice.
"""

from __future__ import annotations

import json
import math
import os
import random
import struct
import subprocess
import sys
import wave

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_DIR = os.path.dirname(SCRIPT_DIR)
PUB_DIR = os.path.join(VIDEO_DIR, "public")
SRC_DIR = os.path.join(VIDEO_DIR, "src")
TMP_DIR = "/tmp/bt_mimo_batch3"
os.makedirs(TMP_DIR, exist_ok=True)
sys.path.insert(0, SCRIPT_DIR)

from mimo_tts import synthesize  # noqa: E402

SR = 44100
FPS = 60


def get_dur(path: str) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
        text=True,
    ).strip()
    return float(out)


def prep_voice(text: str, voice: str, style: str, tag: str, tempo: float = 1.20) -> tuple[str, float]:
    raw_wav = os.path.join(TMP_DIR, f"{tag}_raw.wav")
    out_wav = os.path.join(TMP_DIR, f"{tag}.wav")
    if not os.path.exists(raw_wav):
        print(f"  [TTS] {tag} ({voice}): {text}")
        synthesize(text, voice=voice, style=style, fmt="wav", out=raw_wav)
    else:
        print(f"  [CACHE] {tag} ({voice}): {text}")

    af = (
        f"silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02,"
        f"areverse,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.04,areverse,"
        f"atempo={tempo:.2f},aresample={SR}"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", raw_wav, "-af", af, "-ac", "2", "-c:a", "pcm_s16le", out_wav],
        check=True,
    )
    dur = get_dur(out_wav)
    if dur < 0.14:
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", raw_wav, "-af", f"atempo={tempo:.2f},aresample={SR}", "-ac", "2", "-c:a", "pcm_s16le", out_wav],
            check=True,
        )
        dur = get_dur(out_wav)
    return out_wav, dur


# ---------------- Pure Python SFX primitives ----------------
def make_buf(duration_s: float) -> list[float]:
    return [0.0] * int(math.ceil(duration_s * SR))


def add_tone(buf: list[float], t0: float, dur: float, f0: float, f1: float, amp: float, wave_type: str = "sine") -> None:
    i0 = max(0, int(t0 * SR))
    n = int(dur * SR)
    phase = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(buf):
            break
        p = k / max(1, n - 1)
        freq = f0 + (f1 - f0) * p
        phase += 2.0 * math.pi * freq / SR
        env = math.sin(math.pi * min(1.0, p / 0.06)) if p < 0.06 else math.exp(-4.5 * (p - 0.06))
        if wave_type == "sine":
            s = math.sin(phase)
        elif wave_type == "square":
            s = 1.0 if math.sin(phase) >= 0 else -1.0
        elif wave_type == "saw":
            s = 2.0 * ((phase / (2.0 * math.pi)) % 1.0) - 1.0
        else:
            s = math.sin(phase)
        buf[idx] += s * amp * env


def add_noise_hit(buf: list[float], t0: float, dur: float, amp: float, decay: float = 12.0, seed: int = 42) -> None:
    rng = random.Random(seed)
    i0 = max(0, int(t0 * SR))
    n = int(dur * SR)
    for k in range(n):
        idx = i0 + k
        if idx >= len(buf):
            break
        p = k / max(1, n - 1)
        env = math.exp(-decay * p)
        buf[idx] += (rng.random() * 2.0 - 1.0) * amp * env


def add_sub_boom(buf: list[float], t0: float, dur: float = 0.45, amp: float = 0.85) -> None:
    add_tone(buf, t0, dur, 115.0, 34.0, amp, "sine")
    add_noise_hit(buf, t0, 0.08, amp * 0.35, decay=18.0, seed=int(t0 * 1000))


def add_click(buf: list[float], t0: float, amp: float = 0.55, pitch: float = 1400.0) -> None:
    add_tone(buf, t0, 0.045, pitch, pitch * 0.45, amp, "square")
    add_noise_hit(buf, t0, 0.025, amp * 0.4, decay=28.0, seed=int(t0 * 1000) + 7)


def add_pop(buf: list[float], t0: float, amp: float = 0.45, pitch: float = 680.0) -> None:
    add_tone(buf, t0, 0.075, pitch, pitch * 1.45, amp, "sine")


def add_laser(buf: list[float], t0: float, dur: float = 0.40, amp: float = 0.78) -> None:
    add_tone(buf, t0, dur, 2400.0, 170.0, amp * 0.55, "saw")
    add_tone(buf, t0, dur, 980.0, 72.0, amp * 0.62, "sine")
    add_noise_hit(buf, t0, dur * 0.72, amp * 0.45, decay=7.5, seed=int(t0 * 1000) + 19)


def add_error_beep(buf: list[float], t0: float, amp: float = 0.48, pitch: float = 520.0) -> None:
    add_tone(buf, t0, 0.09, pitch, pitch * 0.92, amp, "square")
    add_tone(buf, t0 + 0.095, 0.11, pitch * 0.78, pitch * 0.72, amp * 0.9, "square")


def add_stamp_thud(buf: list[float], t0: float, amp: float = 0.88) -> None:
    add_tone(buf, t0, 0.28, 150.0, 38.0, amp, "sine")
    add_noise_hit(buf, t0, 0.09, amp * 0.55, decay=16.0, seed=int(t0 * 1000) + 31)
    add_click(buf, t0, amp * 0.45, 920.0)


def add_ambient_drone(buf: list[float], amp: float = 0.07, freq: float = 55.0) -> None:
    for i in range(len(buf)):
        t = i / SR
        mod = 0.75 + 0.25 * math.sin(2.0 * math.pi * 0.5 * t)
        buf[i] += (math.sin(2.0 * math.pi * freq * t) * 0.7 + math.sin(2.0 * math.pi * freq * 1.5 * t) * 0.3) * amp * mod


def write_wav(buf: list[float], path: str) -> None:
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        frames = bytearray()
        for s in buf:
            v = max(-0.98, min(0.98, s))
            iv = int(v * 32767.0)
            frames += struct.pack("<hh", iv, iv)
        wf.writeframes(bytes(frames))


def mix_onto_bed(bed_wav: str, clips: list[tuple[float, str, float]], out_wav: str, bed_vol: float = 0.44) -> None:
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", bed_wav]
    for _, wav_path, _ in clips:
        cmd += ["-i", wav_path]

    filters = [f"[0:a]volume={bed_vol:.2f}[bed]"]
    mix_in = ["[bed]"]
    for idx, (start_s, _, vol) in enumerate(clips, start=1):
        d_ms = max(0, int(round(start_s * 1000)))
        filters.append(f"[{idx}:a]adelay={d_ms}|{d_ms},volume={vol:.2f}[v{idx}]")
        mix_in.append(f"[v{idx}]")

    filters.append(
        f"{''.join(mix_in)}amix=inputs={len(mix_in)}:duration=first:dropout_transition=0:normalize=0,"
        f"loudnorm=I=-14:TP=-1.5:LRA=11[out]"
    )
    cmd += ["-filter_complex", ";".join(filters), "-map", "[out]", "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", out_wav]
    subprocess.run(cmd, check=True)
    print(f"  => Mixed {out_wav}")


def s2f(sec: float) -> int:
    return int(round(sec * FPS))


# ---------------- 13: 同行破防 · 进货倒卖 ----------------
def build_13_rival() -> dict:
    print("\n=== 13 同行破防_进货倒卖 ===")
    spec = [
        ("m1", "rival",  "苏打", "暴躁、气急败坏、质问语气、语速快。", "你卖三十九是不是有病？", 1.22, 1.18, 0.12),
        ("m2", "seller", "白桦", "极其冷漠、敷衍、单字平淡。", "哦。", 1.20, 1.24, 0.14),
        ("m3", "rival",  "苏打", "激动、破防、语速紧凑。", "外面都卖一百多，你把行情全砸穿了！", 1.22, 1.18, 0.16),
        ("m4", "seller", "白桦", "低沉、玩味、慢条斯理又冷酷。", "那你可以从我这进货，再去卖一百多。", 1.20, 1.24, 0.42),
        ("m5", "rival",  "苏打", "愣住后突然服气、压低声音、有点尴尬。", "行吧，网址发我。", 1.20, 1.20, 0.24),
        ("outro", "outro", "白桦", "低沉、高冷、磁性收尾。", "三十九随便转手，懂的自己来。", 1.20, 1.24, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, side, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v13_{key}", tempo=tempo)
        marks[key] = {"side": side, "startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    laser_s = marks["m5"]["endS"] + 0.05
    total_s = max(11.0, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.06, 52.0)
    for k in ["m1", "m3", "m5"]:
        add_pop(buf, marks[k]["startS"], 0.46, 620.0)
    for k in ["m2", "m4"]:
        add_sub_boom(buf, marks[k]["startS"], 0.24, 0.62)
        add_click(buf, marks[k]["startS"], 0.40, 1280.0)
    add_laser(buf, laser_s, 0.40, 0.84)
    add_sub_boom(buf, marks["outro"]["startS"], 0.52, 0.88)

    bed = os.path.join(TMP_DIR, "bed_13.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v10-rival.wav"), bed_vol=0.44)
    return {"durationInFrames": s2f(total_s), "laserFrame": s2f(laser_s), "marks": marks}


# ---------------- 14: 凌晨三点 · 算力断电 ----------------
def build_14_midnight() -> dict:
    print("\n=== 14 凌晨三点_算力断电 ===")
    spec = [
        ("crash", "苏打", "崩溃、焦躁、熬夜疲惫又抓狂。", "凌晨三点改代码，免费额度又卡死了！", 1.22, 1.18, 0.22),
        ("slash", "白桦", "低沉、凌厉、反问有压迫感。", "关键时刻掉链子，省那点钱够你熬几个通宵？", 1.22, 1.24, 0.20),
        ("outro", "白桦", "冷漠、干脆、磁性收尾。", "三十九，买个不断电。", 1.18, 1.24, 0.0),
    ]
    t = 0.14
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v14_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    slash_s = marks["crash"]["endS"] + 0.04
    total_s = max(10.0, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.07, 50.0)
    # Alarm beeps during crash
    c_start = marks["crash"]["startS"]
    c_dur = marks["crash"]["endS"] - c_start
    for i in range(4):
        add_error_beep(buf, c_start + c_dur * (i / 4.2), 0.44, 460.0 + i * 45.0)
    add_laser(buf, slash_s, 0.44, 0.86)
    add_sub_boom(buf, marks["slash"]["startS"], 0.48, 0.85)
    # Crisp terminal success chime right before outro
    add_tone(buf, marks["outro"]["startS"] - 0.12, 0.14, 880.0, 1320.0, 0.42, "sine")
    add_sub_boom(buf, marks["outro"]["startS"], 0.50, 0.88)

    bed = os.path.join(TMP_DIR, "bed_14.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v11-midnight.wav"), bed_vol=0.42)
    return {"durationInFrames": s2f(total_s), "slashFrame": s2f(slash_s), "marks": marks}


# ---------------- 15: 三个死刑操作 · 防风控 ----------------
def build_15_deadly() -> dict:
    print("\n=== 15 三个死刑操作_防风控 ===")
    spec = [
        ("intro", "茉莉", "清亮、干练、专业口播、语速紧凑。", "拿到干净美区号，这三条千万别碰。", 1.22, 1.18, 0.14),
        ("d1",    "茉莉", "干练、警告语气、落点有力。", "一，刚到手就改密码，秒废。", 1.22, 1.20, 0.16),
        ("d2",    "茉莉", "干练、警告语气、落点有力。", "二，环境来回横跳，秒废。", 1.22, 1.20, 0.16),
        ("d3",    "茉莉", "干练、严肃提醒。", "三，不开两步验证，高危。", 1.22, 1.20, 0.24),
        ("outro", "白桦", "低沉、磁性、格局打开、收尾干脆。", "避坑手册免费放站里顶栏，买不买都能看。", 1.20, 1.24, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v15_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    # Stamp hits right near the end of d1/d2/d3 ("秒废"/"高危")
    stamp_frames = {}
    for k in ["d1", "d2", "d3"]:
        st = marks[k]["endS"] - 0.34
        stamp_frames[k] = s2f(max(marks[k]["startS"] + 0.35, st))

    laser_s = marks["d3"]["endS"] + 0.05
    total_s = max(11.5, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.06, 56.0)
    add_click(buf, marks["intro"]["startS"], 0.45, 1350.0)
    for k in ["d1", "d2", "d3"]:
        add_click(buf, marks[k]["startS"], 0.42, 1150.0)
        add_stamp_thud(buf, stamp_frames[k] / FPS, 0.88)
    add_laser(buf, laser_s, 0.38, 0.80)
    add_sub_boom(buf, marks["outro"]["startS"], 0.48, 0.84)

    bed = os.path.join(TMP_DIR, "bed_15.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v12-deadly.wav"), bed_vol=0.44)
    return {
        "durationInFrames": s2f(total_s),
        "laserFrame": s2f(laser_s),
        "stampFrames": stamp_frames,
        "marks": marks,
    }


# ---------------- 16: 三题劝退测试 · 敢进吗 ----------------
def build_16_quiz() -> dict:
    print("\n=== 16 三题劝退测试_敢进吗 ===")
    spec = [
        ("intro", "白桦", "低沉、冷漠、带点挑衅。", "三道题，测测你配不配进门。", 1.22, 1.20, 0.14),
        ("q1",    "白桦", "干脆、节奏紧凑、冷酷。", "第一天乱改资料？直接劝退。", 1.22, 1.20, 0.14),
        ("q2",    "白桦", "冷漠、不耐烦、凌厉。", "搞崩了找客服哭？没客服，快跑。", 1.22, 1.20, 0.14),
        ("q3",    "白桦", "低沉、果断。", "三十九买断不退，后果自负？", 1.22, 1.22, 0.22),
        ("outro", "白桦", "玩味、磁性、互动收尾。", "全过算你入门。评论区报一下，第几题劝退的？", 1.20, 1.24, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v16_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    laser_s = marks["q3"]["endS"] + 0.05
    total_s = max(11.5, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.07, 50.0)
    add_sub_boom(buf, 0.06, 0.35, 0.58)
    for k, pitch in [("q1", 1180.0), ("q2", 1360.0), ("q3", 1580.0)]:
        add_click(buf, marks[k]["startS"], 0.58, pitch)
        # Verdict sound near mid-end of each question
        v_t = marks[k]["startS"] + (marks[k]["endS"] - marks[k]["startS"]) * 0.58
        add_sub_boom(buf, v_t, 0.22, 0.55)
    add_laser(buf, laser_s, 0.40, 0.84)
    add_sub_boom(buf, marks["outro"]["startS"], 0.50, 0.86)

    bed = os.path.join(TMP_DIR, "bed_16.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v13-quiz.wav"), bed_vol=0.44)
    return {"durationInFrames": s2f(total_s), "laserFrame": s2f(laser_s), "marks": marks}


# ---------------- 17: 拒绝套壳降智 · 原生直连 ----------------
def build_17_native() -> dict:
    print("\n=== 17 拒绝套壳降智_原生直连 ===")
    spec = [
        ("bad",   "苏打", "吐槽、嫌弃、语速快。", "中转限流、共享降智、用两天还跑路？", 1.22, 1.18, 0.20),
        ("good",  "白桦", "低沉、凌厉、果断有力。", "别交套壳智商税了。", 1.22, 1.24, 0.14),
        ("outro", "白桦", "磁性、高冷、干脆收尾。", "三十九，上原生独享，一步到位。", 1.20, 1.24, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v17_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    slash_s = marks["bad"]["endS"] + 0.04
    total_s = max(9.5, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.07, 54.0)
    b_start = marks["bad"]["startS"]
    b_dur = marks["bad"]["endS"] - b_start
    for i in range(3):
        add_error_beep(buf, b_start + b_dur * (i / 3.2), 0.42, 470.0 + i * 50.0)
    add_laser(buf, slash_s, 0.44, 0.88)
    add_sub_boom(buf, marks["good"]["startS"], 0.48, 0.86)
    add_sub_boom(buf, marks["outro"]["startS"], 0.52, 0.90)

    bed = os.path.join(TMP_DIR, "bed_17.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v14-native.wav"), bed_vol=0.43)
    return {"durationInFrames": s2f(total_s), "slashFrame": s2f(slash_s), "marks": marks}


def main() -> None:
    timelines = {
        "rival": build_13_rival(),
        "midnight": build_14_midnight(),
        "deadly": build_15_deadly(),
        "quiz": build_16_quiz(),
        "native": build_17_native(),
    }
    out_json = os.path.join(SRC_DIR, "batch3Timelines.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(timelines, f, ensure_ascii=False, indent=2)
    print(f"\nALL DONE -> {out_json}")


if __name__ == "__main__":
    main()
