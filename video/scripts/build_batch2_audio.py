#!/usr/bin/env python3
"""
Generate synced SFX beds + MiMo-v2.5-TTS voiceovers + voice-driven frame timelines
for batch 2 videos (08-12):
  08_霸王条款_强迫勾选  -> public/sfx-v5-checkbox.wav
  09_红字报错_换个干净的 -> public/sfx-v6-error.wav
  10_地下接头_暗号放行  -> public/sfx-v7-cipher.wav
  11_极简对比_少点废话  -> public/sfx-v8-compare.wav
  12_物价反差_39元入场券 -> public/sfx-v9-price.wav

Outputs video/src/batch2Timelines.json so every visual cue is frame-locked to voice.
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
TMP_DIR = "/tmp/bt_mimo_batch2"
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


def add_laser(buf: list[float], t0: float, dur: float = 0.38, amp: float = 0.72) -> None:
    add_tone(buf, t0, dur, 2200.0, 180.0, amp * 0.55, "saw")
    add_tone(buf, t0, dur, 950.0, 75.0, amp * 0.6, "sine")
    add_noise_hit(buf, t0, dur * 0.7, amp * 0.45, decay=7.5, seed=int(t0 * 1000) + 19)


def add_error_beep(buf: list[float], t0: float, amp: float = 0.48, pitch: float = 520.0) -> None:
    add_tone(buf, t0, 0.09, pitch, pitch * 0.92, amp, "square")
    add_tone(buf, t0 + 0.095, 0.11, pitch * 0.78, pitch * 0.72, amp * 0.9, "square")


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


# ---------------- 08: 霸王条款 · 强迫勾选 ----------------
def build_08_checkbox() -> dict:
    print("\n=== 08 霸王条款_强迫勾选 ===")
    spec = [
        ("intro", "白桦", "冷漠、高冷、磁性、干脆。", "下单之前，先把这四条勾了。", 1.20, 1.15, 0.14),
        ("c1",    "白桦", "冷漠、干脆利落。", "知道买啥。", 1.24, 1.20, 0.14),
        ("c2",    "白桦", "冷漠、干脆利落。", "售出不退。", 1.24, 1.20, 0.14),
        ("c3",    "白桦", "冷漠、凌厉。", "搞崩别找我。", 1.24, 1.20, 0.14),
        ("c4",    "白桦", "低沉、冷漠、一口气紧凑连读，中间不要停顿。", "三十九后果自负。", 1.24, 1.22, 0.20),
        ("slash", "白桦", "玩味、冷漠、磁性。", "哦，不同意？那没这个选项。", 1.22, 1.20, 0.22),
        ("outro", "白桦", "深沉、高冷、收尾有力。", "想好了再进。", 1.18, 1.22, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v08_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    total_s = max(11.5, t + 1.1)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.07, 52.0)
    add_sub_boom(buf, 0.05, 0.35, 0.55)
    for k, pitch in [("c1", 1100), ("c2", 1250), ("c3", 1400), ("c4", 1650)]:
        ts = marks[k]["startS"]
        add_click(buf, ts, 0.65, pitch)
        add_sub_boom(buf, ts + 0.02, 0.22, 0.45)
    slash_s = marks["slash"]["startS"] + 0.55
    add_laser(buf, slash_s, 0.42, 0.80)
    add_sub_boom(buf, slash_s + 0.05, 0.45, 0.75)
    add_sub_boom(buf, marks["outro"]["startS"], 0.48, 0.80)

    bed = os.path.join(TMP_DIR, "bed_08.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v5-checkbox.wav"), bed_vol=0.44)
    return {"durationInFrames": s2f(total_s), "slashFrame": s2f(slash_s), "marks": marks}


# ---------------- 09: 红字报错 · 换个干净的 ----------------
def build_09_error() -> dict:
    print("\n=== 09 红字报错_换个干净的 ===")
    spec = [
        ("err1",  "苏打", "焦躁、崩溃、语速快、自然口语。", "又验证失败？又地区不可用？折腾一晚上了！", 1.22, 1.18, 0.20),
        ("clean", "白桦", "低沉、冷漠、干脆利落、有压迫感。", "别折腾了。换个干净的，三十九，直接用。", 1.20, 1.22, 0.25),
        ("outro", "白桦", "高冷、磁性。", "懂的自己来。", 1.18, 1.22, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v09_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    slash_s = marks["err1"]["endS"] + 0.04
    total_s = max(10.0, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.07, 58.0)
    # Rapid error popup beeps during err1
    err_dur = marks["err1"]["endS"] - marks["err1"]["startS"]
    popup_times = [marks["err1"]["startS"] + err_dur * (i / 5.0) for i in range(5)]
    for idx, pt in enumerate(popup_times):
        add_error_beep(buf, pt, 0.45, 480.0 + idx * 55.0)
    add_laser(buf, slash_s, 0.45, 0.85)
    add_sub_boom(buf, marks["clean"]["startS"], 0.50, 0.85)
    add_sub_boom(buf, marks["outro"]["startS"], 0.45, 0.78)

    bed = os.path.join(TMP_DIR, "bed_09.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v6-error.wav"), bed_vol=0.42)
    return {
        "durationInFrames": s2f(total_s),
        "slashFrame": s2f(slash_s),
        "popupFrames": [s2f(p) for p in popup_times],
        "marks": marks,
    }


# ---------------- 10: 地下接头 · 暗号放行 ----------------
def build_10_cipher() -> dict:
    print("\n=== 10 地下接头_暗号放行 ===")
    spec = [
        ("r0",    "白桦", "低沉、压低声音、神秘、干脆。", "规矩很简单。", 1.20, 1.18, 0.16),
        ("r1",    "白桦", "冷漠、节奏紧凑。", "别问在不在，别问怎么用。", 1.22, 1.20, 0.22),
        ("r2",    "白桦", "低沉、凌厉、像特工下指令。", "对上暗号，填上单号，核验放行。", 1.20, 1.22, 0.26),
        ("outro", "白桦", "高冷、磁性、干脆。", "三十九，拿完就走，互不打扰。", 1.20, 1.22, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v10_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    stamp_s = marks["r2"]["endS"] - 0.12
    total_s = max(10.5, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.08, 48.0)
    # Typewriter clicks during r0..r1
    kt = 0.10
    while kt < marks["r1"]["endS"]:
        add_click(buf, kt, 0.28, 1600.0 + ((int(kt * 100) % 3) * 180.0))
        kt += 0.14
    # Cipher scan sweep during r2
    add_tone(buf, marks["r2"]["startS"], 0.9, 320.0, 1380.0, 0.30, "sine")
    add_click(buf, marks["r2"]["startS"] + 0.95, 0.65, 1950.0)
    add_sub_boom(buf, stamp_s, 0.50, 0.90)
    add_sub_boom(buf, marks["outro"]["startS"], 0.42, 0.72)

    bed = os.path.join(TMP_DIR, "bed_10.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v7-cipher.wav"), bed_vol=0.44)
    return {"durationInFrames": s2f(total_s), "stampFrame": s2f(stamp_s), "marks": marks}


# ---------------- 11: 极简对比 · 少点废话 ----------------
def build_11_compare() -> dict:
    print("\n=== 11 极简对比_少点废话 ===")
    rounds = [
        ("l1", "left",  "冰糖", "甜美、热情、淘系客服腔、语速快。", "亲在的呢！", 1.20, 1.15, 0.08),
        ("r1", "right", "白桦", "极其冷漠、冰冷、干脆两字。", "没人。", 1.22, 1.24, 0.14),
        ("l2", "left",  "冰糖", "甜美、热情、客服腔。", "请问有什么帮您？", 1.22, 1.15, 0.08),
        ("r2", "right", "白桦", "冷漠、不耐烦、极短。", "自己看。", 1.24, 1.24, 0.14),
        ("l3", "left",  "苏打", "试探、讨价还价、自然口语。", "能便宜点吗亲？", 1.22, 1.16, 0.08),
        ("r3", "right", "白桦", "冷酷、斩钉截铁。", "一口价。", 1.24, 1.24, 0.14),
        ("l4", "left",  "冰糖", "甜美、热情、撒娇客服腔。", "亲亲给个好评哦！", 1.22, 1.15, 0.08),
        ("r4", "right", "白桦", "极其冷漠、霸气、高冷。", "爱买不买。", 1.24, 1.24, 0.22),
        ("outro", "both", "白桦", "低沉、磁性、凌厉收尾。", "不陪聊，不扯皮，三十九自己拿走。", 1.20, 1.24, 0.0),
    ]
    t = 0.10
    clips = []
    marks = {}
    for key, side, voice, style, text, tempo, vol, gap in rounds:
        wav, dur = prep_voice(text, voice, style, f"v11_{key}", tempo=tempo)
        marks[key] = {"side": side, "startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    smash_s = marks["r4"]["endS"] + 0.05
    total_s = max(10.5, t + 1.10)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.06, 55.0)
    for k, m in marks.items():
        if m["side"] == "left":
            add_tone(buf, m["startS"], 0.08, 720.0, 960.0, 0.35, "sine")
        elif m["side"] == "right":
            add_sub_boom(buf, m["startS"], 0.24, 0.65)
            add_click(buf, m["startS"], 0.45, 1300.0)
    add_laser(buf, smash_s, 0.36, 0.80)
    add_sub_boom(buf, smash_s + 0.04, 0.55, 0.92)

    bed = os.path.join(TMP_DIR, "bed_11.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v8-compare.wav"), bed_vol=0.42)
    return {"durationInFrames": s2f(total_s), "smashFrame": s2f(smash_s), "marks": marks}


# ---------------- 12: 物价反差 · 39元入场券 ----------------
def build_12_price() -> dict:
    print("\n=== 12 物价反差_39元入场券 ===")
    spec = [
        ("i1",    "苏打", "轻快、自然、语速略快、有节奏感。", "一杯奶茶三十二，", 1.22, 1.15, 0.14),
        ("i2",    "苏打", "轻快、自然、语速略快。", "一顿外卖四十五，", 1.22, 1.15, 0.14),
        ("i3",    "苏打", "轻快、自然、语速略快。", "一张电影票五十八。", 1.22, 1.15, 0.34),
        ("p39",   "白桦", "低沉、磁性、重音落在三十九。", "三十九，够买一张干净的美区入场券。", 1.20, 1.24, 0.20),
        ("outro", "白桦", "冷漠、玩味、磁性。", "用一年还是用一天，看你本事。", 1.18, 1.24, 0.0),
    ]
    t = 0.12
    clips = []
    marks = {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v12_{key}", tempo=tempo)
        marks[key] = {"startS": round(t, 3), "endS": round(t + dur, 3), "at": s2f(t), "end": s2f(t + dur)}
        clips.append((t, wav, vol))
        t += dur + gap

    brake_s = marks["i3"]["endS"] + 0.06
    total_s = max(10.5, t + 1.15)
    buf = make_buf(total_s)
    add_ambient_drone(buf, 0.06, 52.0)
    for k, pitch in [("i1", 640), ("i2", 780), ("i3", 940)]:
        add_tone(buf, marks[k]["startS"], 0.10, pitch, pitch * 1.15, 0.38, "sine")
        add_click(buf, marks[k]["startS"], 0.35, 1100.0)
    # Record scratch / sharp brake
    add_tone(buf, brake_s, 0.22, 1450.0, 160.0, 0.55, "saw")
    add_sub_boom(buf, marks["p39"]["startS"], 0.55, 0.92)
    add_sub_boom(buf, marks["outro"]["startS"], 0.45, 0.78)

    bed = os.path.join(TMP_DIR, "bed_12.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v9-price.wav"), bed_vol=0.44)
    return {"durationInFrames": s2f(total_s), "brakeFrame": s2f(brake_s), "marks": marks}


def main() -> None:
    timelines = {
        "checkbox": build_08_checkbox(),
        "error": build_09_error(),
        "cipher": build_10_cipher(),
        "compare": build_11_compare(),
        "price": build_12_price(),
    }
    out_json = os.path.join(SRC_DIR, "batch2Timelines.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(timelines, f, ensure_ascii=False, indent=2)
    print(f"\nALL DONE -> {out_json}")


if __name__ == "__main__":
    main()
