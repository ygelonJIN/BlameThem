#!/usr/bin/env python3
"""
Batch 4 (v2 - zero dead frames, ultra-tight pacing, 1.28x-1.32x tempo)
Synced SFX beds + MiMo-v2.5-TTS voiceovers + frame-locked timelines for 18-22:
  18_扒源码_没写退款键     -> public/sfx-v15-norefund.wav
  19_12字协议_激光劈书     -> public/sfx-v16-twelve.wav
  20_赶走顾客_碎裂按钮     -> public/sfx-v17-kickout.wav
  21_72小时_极致解压动效   -> public/sfx-v18-kinetic.wav
  22_半夜别开_CRT关机      -> public/sfx-v19-taboo.wav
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
TMP_DIR = "/tmp/bt_mimo_batch4_v2"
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


def prep_voice(text: str, voice: str, style: str, tag: str, tempo: float = 1.28) -> tuple[str, float]:
    raw_wav = os.path.join(TMP_DIR, f"{tag}_raw.wav")
    out_wav = os.path.join(TMP_DIR, f"{tag}.wav")
    if not os.path.exists(raw_wav):
        print(f"  [TTS] {tag} ({voice}): {text}")
        synthesize(text, voice=voice, style=style, fmt="wav", out=raw_wav)
    else:
        print(f"  [CACHE] {tag} ({voice}): {text}")

    af = (
        f"silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.015,"
        f"areverse,silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.03,areverse,"
        f"atempo={tempo:.2f},aresample={SR}"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", raw_wav, "-af", af, "-ac", "2", "-c:a", "pcm_s16le", out_wav],
        check=True,
    )
    dur = get_dur(out_wav)
    if dur < 0.12:
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", raw_wav, "-af", f"atempo={tempo:.2f},aresample={SR}", "-ac", "2", "-c:a", "pcm_s16le", out_wav],
            check=True,
        )
        dur = get_dur(out_wav)
    return out_wav, dur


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
        env = math.sin(math.pi * min(1.0, p / 0.05)) if p < 0.05 else math.exp(-4.2 * (p - 0.05))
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


def add_sub_boom(buf: list[float], t0: float, dur: float = 0.42, amp: float = 0.90) -> None:
    add_tone(buf, t0, dur, 128.0, 32.0, amp, "sine")
    add_noise_hit(buf, t0, 0.08, amp * 0.38, decay=18.0, seed=int(t0 * 1000))


def add_whoosh(buf: list[float], t0: float, dur: float = 0.24, amp: float = 0.55) -> None:
    rng = random.Random(int(t0 * 1000) + 99)
    i0 = max(0, int(t0 * SR))
    n = int(dur * SR)
    lp = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(buf):
            break
        p = k / max(1, n - 1)
        env = math.sin(math.pi * p) ** 1.4
        alpha = 0.03 + 0.36 * math.sin(math.pi * p)
        lp = lp + alpha * ((rng.random() * 2.0 - 1.0) - lp)
        buf[idx] += lp * amp * env
    add_tone(buf, t0, dur, 190.0, 640.0, amp * 0.28, "sine")


def add_laser(buf: list[float], t0: float, dur: float = 0.34, amp: float = 0.86) -> None:
    add_tone(buf, t0, dur, 2900.0, 140.0, amp * 0.56, "saw")
    add_tone(buf, t0, dur, 1120.0, 65.0, amp * 0.64, "sine")
    add_noise_hit(buf, t0, dur * 0.72, amp * 0.48, decay=7.5, seed=int(t0 * 1000) + 19)


def add_shatter(buf: list[float], t0: float, amp: float = 0.82) -> None:
    add_sub_boom(buf, t0, 0.20, amp * 0.7)
    add_noise_hit(buf, t0, 0.22, amp * 0.65, decay=11.0, seed=int(t0 * 1000) + 55)
    for k, freq in enumerate((2600, 3400, 1950, 4100, 2900)):
        add_tone(buf, t0 + k * 0.02, 0.065, freq, freq * 0.62, amp * 0.25, "square")


def add_click(buf: list[float], t0: float, amp: float = 0.52, pitch: float = 1480.0) -> None:
    add_tone(buf, t0, 0.038, pitch, pitch * 0.45, amp, "square")
    add_noise_hit(buf, t0, 0.02, amp * 0.38, decay=28.0, seed=int(t0 * 1000) + 7)


def add_crt_off(buf: list[float], t0: float, amp: float = 0.94) -> None:
    add_tone(buf, t0, 0.16, 4200.0, 160.0, amp * 0.55, "sine")
    add_tone(buf, t0, 0.24, 180.0, 36.0, amp * 0.85, "sine")
    add_noise_hit(buf, t0, 0.06, amp * 0.55, decay=24.0, seed=int(t0 * 1000) + 77)


def add_ambient_pulse(buf: list[float], amp: float = 0.065, freq: float = 52.0, bpm: float = 136.0) -> None:
    beat_s = 60.0 / bpm
    for i in range(len(buf)):
        t = i / SR
        beat_p = (t % beat_s) / beat_s
        pulse = 0.52 + 0.48 * math.exp(-5.0 * beat_p)
        buf[i] += (math.sin(2.0 * math.pi * freq * t) * 0.72 + math.sin(2.0 * math.pi * freq * 2.0 * t) * 0.28) * amp * pulse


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


def mix_onto_bed(bed_wav: str, clips: list[tuple[float, str, float]], out_wav: str, bed_vol: float = 0.50) -> None:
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


# ---------------- 18: 扒源码 · 没写退款键 (IDE 审计终端风) ----------------
def build_18_norefund() -> dict:
    print("\n=== 18 扒源码_没写退款键 (v2) ===")
    spec = [
        ("h1",  "白桦", "极快、悬疑冲击。", "扒开这个站源码。", 1.30, 1.24, 0.06),
        ("h2",  "白桦", "利落震惊。", "压根没写退款键。", 1.30, 1.26, 0.12),
        ("d1",  "白桦", "冷酷干脆。", "退款接口，删。", 1.30, 1.24, 0.08),
        ("d2",  "白桦", "冷酷干脆。", "售后工单，删。", 1.30, 1.24, 0.08),
        ("d3",  "白桦", "冷酷干脆。", "人工客服，四零四。", 1.30, 1.26, 0.14),
        ("e1",  "白桦", "霸气收尾。", "零扯皮代码。", 1.28, 1.26, 0.06),
        ("e2",  "白桦", "低沉磁性。", "全自动秒发。", 1.26, 1.26, 0.0),
    ]
    cur = 0.05
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v15r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": s2f(cur), "endFrame": s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = make_buf(total_s)
    add_ambient_pulse(buf, amp=0.06, freq=52.0, bpm=140.0)
    # Typing clicks during h1
    for i in range(10):
        add_click(buf, 0.06 + i * 0.07, 0.34, 1500.0 + i * 45)
    add_sub_boom(buf, items["h2"]["startSec"], 0.36, 0.88)
    add_whoosh(buf, items["d1"]["startSec"] - 0.10, 0.20, 0.62)
    for k in ("d1", "d2", "d3"):
        t_cut = items[k]["startSec"] + items[k]["durSec"] * 0.42
        add_laser(buf, t_cut, 0.28, 0.86)
        add_shatter(buf, t_cut + 0.05, 0.58)
    add_sub_boom(buf, items["e1"]["startSec"], 0.42, 0.90)
    add_sub_boom(buf, items["e2"]["startSec"], 0.44, 0.90)
    add_whoosh(buf, items["e2"]["endSec"] if "endSec" in items["e2"] else items["e2"]["startSec"] + items["e2"]["durSec"], 0.22, 0.60)

    bed = os.path.join(TMP_DIR, "bed_v15.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v15-norefund.wav"), bed_vol=0.52)

    return {
        "durationInFrames": s2f(total_s),
        "hookEndFrame": items["d1"]["startFrame"] - 4,
        "items": items,
        "endRevealFrame": items["e1"]["startFrame"],
        "outroFrame": items["e2"]["endFrame"] + 6,
    }


# ---------------- 19: 12 字协议 · 激光劈书 (白纸合同狂翻风) ----------------
def build_19_twelve() -> dict:
    print("\n=== 19 12字协议_激光劈书 (v2) ===")
    spec = [
        ("h1",  "苏打", "语速极快、吐槽感。", "别人家协议三万字。", 1.30, 1.24, 0.06),
        ("h2",  "苏打", "惊讶反差。", "他的只有十二字。", 1.30, 1.26, 0.16),
        ("w1",  "白桦", "极其冷酷、干脆。", "售出不退。", 1.24, 1.30, 0.10),
        ("w2",  "白桦", "极其冷酷、干脆。", "绝无售后。", 1.24, 1.30, 0.10),
        ("w3",  "白桦", "狂傲干脆。", "爱买不买。", 1.22, 1.32, 0.16),
        ("end", "白桦", "低沉磁性。", "丑话说死，彼此省心。", 1.26, 1.26, 0.0),
    ]
    cur = 0.05
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v16r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": s2f(cur), "endFrame": s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = make_buf(total_s)
    add_ambient_pulse(buf, amp=0.06, freq=50.0, bpm=140.0)
    t_cleave = items["w1"]["startSec"] - 0.14
    t = 0.08
    while t < t_cleave:
        add_click(buf, t, 0.26, 1680.0)
        t += 0.06
    add_laser(buf, t_cleave, 0.36, 0.94)
    add_shatter(buf, t_cleave + 0.05, 0.68)
    for k in ("w1", "w2", "w3"):
        add_sub_boom(buf, items[k]["startSec"], 0.32, 0.92)
        add_click(buf, items[k]["startSec"], 0.45, 1100.0)
    add_whoosh(buf, items["end"]["startSec"] - 0.10, 0.22, 0.62)
    add_sub_boom(buf, items["end"]["startSec"], 0.45, 0.88)

    bed = os.path.join(TMP_DIR, "bed_v16.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v16-twelve.wav"), bed_vol=0.52)

    return {
        "durationInFrames": s2f(total_s),
        "cleaveFrame": s2f(t_cleave),
        "items": items,
        "outroFrame": items["end"]["startFrame"],
    }


# ---------------- 20: 赶走顾客 · 碎裂按钮 (拟物系统弹窗风) ----------------
def build_20_kickout() -> dict:
    print("\n=== 20 赶走顾客_碎裂按钮 (v2) ===")
    spec = [
        ("hook", "白桦", "极快、狂傲干脆。", "全网最爱赶客的站。", 1.30, 1.26, 0.12),
        ("b1",   "苏打", "试探、语速快。", "能便宜吗？", 1.28, 1.20, 0.20),
        ("b2",   "苏打", "试探、语速快。", "包售后吗？", 1.28, 1.20, 0.20),
        ("b3",   "苏打", "懵住、语速快。", "客服在哪？", 1.28, 1.20, 0.22),
        ("gate", "白桦", "冷酷重压。", "不认同，立刻关闭。", 1.24, 1.30, 0.18),
        ("end",  "白桦", "低沉磁性。", "懂规矩的直接冲。", 1.26, 1.26, 0.0),
    ]
    cur = 0.05
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v17r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": s2f(cur), "endFrame": s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = make_buf(total_s)
    add_ambient_pulse(buf, amp=0.06, freq=54.0, bpm=138.0)
    add_sub_boom(buf, 0.04, 0.36, 0.88)
    for k in ("b1", "b2", "b3"):
        t_hit = items[k]["startSec"] + items[k]["durSec"] * 0.68
        add_click(buf, t_hit - 0.05, 0.55, 1650.0)
        add_shatter(buf, t_hit, 0.84)
    add_sub_boom(buf, items["gate"]["startSec"], 0.44, 0.94)
    add_laser(buf, items["end"]["startSec"] - 0.14, 0.34, 0.85)
    add_sub_boom(buf, items["end"]["startSec"], 0.42, 0.86)

    bed = os.path.join(TMP_DIR, "bed_v17.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v17-kickout.wav"), bed_vol=0.52)

    return {
        "durationInFrames": s2f(total_s),
        "buttonsStartFrame": items["b1"]["startFrame"] - 10,
        "shatterFrames": [
            s2f(items["b1"]["startSec"] + items["b1"]["durSec"] * 0.68),
            s2f(items["b2"]["startSec"] + items["b2"]["durSec"] * 0.68),
            s2f(items["b3"]["startSec"] + items["b3"]["durSec"] * 0.68),
        ],
        "gateFrame": items["gate"]["startFrame"],
        "outroFrame": items["end"]["startFrame"],
        "items": items,
    }


# ---------------- 21: 72 小时 · 极致解压动效 (精密几何仪表风) ----------------
def build_21_kinetic() -> dict:
    print("\n=== 21 72小时_极致解压动效 (v2) ===")
    spec = [
        ("hook", "白桦", "低沉干脆、极快。", "熬七十二小时手搓的解压站。", 1.30, 1.24, 0.18),
        ("s1",   "白桦", "极短卡点。", "激光劈封条。", 1.28, 1.24, 1.15),
        ("s2",   "白桦", "极短卡点。", "百叶窗撕裂。", 1.28, 1.24, 1.15),
        ("s3",   "白桦", "极短卡点。", "百格多米诺。", 1.28, 1.24, 1.25),
        ("end",  "白桦", "低沉酷感。", "纯代码，零模板。", 1.24, 1.26, 0.0),
    ]
    cur = 0.05
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v18r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": s2f(cur), "endFrame": s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = make_buf(total_s)
    add_ambient_pulse(buf, amp=0.075, freq=56.0, bpm=142.0)
    # Rapid counter ticks during 00H -> 72H
    for i in range(14):
        add_click(buf, 0.08 + i * 0.10, 0.30, 1000.0 + i * 70)

    t1 = items["s1"]["startSec"]
    for i in range(4):
        add_click(buf, t1 + 0.12 + i * 0.09, 0.55, 1350.0 + i * 110)
    add_laser(buf, t1 + 0.58, 0.38, 0.92)
    add_sub_boom(buf, t1 + 0.62, 0.36, 0.85)

    t2 = items["s2"]["startSec"]
    add_whoosh(buf, t2 - 0.08, 0.22, 0.65)
    for i in range(10):
        add_click(buf, t2 + 0.18 + i * 0.068, 0.42, 900.0 + i * 140)
    add_sub_boom(buf, t2 + 0.92, 0.34, 0.86)

    t3 = items["s3"]["startSec"]
    add_whoosh(buf, t3 - 0.08, 0.22, 0.65)
    for i in range(16):
        add_click(buf, t3 + 0.16 + i * 0.058, 0.38, 1100.0 + i * 95)
    add_sub_boom(buf, t3 + 1.15, 0.42, 0.90)

    add_whoosh(buf, items["end"]["startSec"] - 0.10, 0.22, 0.60)
    add_sub_boom(buf, items["end"]["startSec"], 0.46, 0.88)

    bed = os.path.join(TMP_DIR, "bed_v18.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v18-kinetic.wav"), bed_vol=0.58)

    return {
        "durationInFrames": s2f(total_s),
        "s1Frame": items["s1"]["startFrame"] - 6,
        "s1CleaveFrame": s2f(t1 + 0.58),
        "s2Frame": items["s2"]["startFrame"] - 6,
        "s3Frame": items["s3"]["startFrame"] - 6,
        "outroFrame": items["end"]["startFrame"] - 4,
        "items": items,
    }


# ---------------- 22: 半夜别开 · CRT 关机 (深夜监控 VHS 风) ----------------
def build_22_taboo() -> dict:
    print("\n=== 22 半夜别开_CRT关机 (v2) ===")
    spec = [
        ("hook", "白桦", "低沉警告、极快。", "半夜别开这个黑红站。", 1.28, 1.26, 0.08),
        ("sub",  "白桦", "紧凑压迫。", "三秒直接劝退。", 1.30, 1.26, 0.14),
        ("c3",   "白桦", "冷酷倒计时。", "三。", 1.24, 1.30, 0.16),
        ("c2",   "白桦", "冷酷倒计时。", "二。", 1.24, 1.30, 0.16),
        ("c1",   "白桦", "冷酷加重。", "一。", 1.24, 1.32, 1.48),
        ("end",  "白桦", "冷漠轻蔑。", "都说了，别打开。", 1.20, 1.28, 0.0),
    ]
    cur = 0.12
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"v19r_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"startFrame": s2f(cur), "endFrame": s2f(cur + dur), "startSec": round(cur, 3), "durSec": round(dur, 3)}
        cur += dur + gap

    total_s = cur + 1.15
    buf = make_buf(total_s)
    add_ambient_pulse(buf, amp=0.065, freq=48.0, bpm=136.0)
    add_tone(buf, 0.02, 0.18, 180.0, 2600.0, 0.42, "sine")
    add_sub_boom(buf, 0.12, 0.36, 0.88)
    for k in ("c3", "c2", "c1"):
        add_sub_boom(buf, items[k]["startSec"], 0.28, 0.92)
        add_click(buf, items[k]["startSec"], 0.50, 950.0)

    t_flash = items["c1"]["startSec"] + items["c1"]["durSec"] + 0.04
    for i in range(4):
        add_laser(buf, t_flash + i * 0.30, 0.20, 0.74)
        add_sub_boom(buf, t_flash + i * 0.30, 0.16, 0.72)

    t_crt_off = items["end"]["startSec"] - 0.26
    add_crt_off(buf, t_crt_off, 0.95)
    i_off = int((t_crt_off + 0.14) * SR)
    i_end = int((items["end"]["startSec"] + 0.04) * SR)
    for i in range(max(0, i_off), min(len(buf), i_end)):
        buf[i] *= 0.04

    bed = os.path.join(TMP_DIR, "bed_v19.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v19-taboo.wav"), bed_vol=0.52)

    return {
        "durationInFrames": s2f(total_s),
        "c3Frame": items["c3"]["startFrame"],
        "c2Frame": items["c2"]["startFrame"],
        "c1Frame": items["c1"]["startFrame"],
        "flashStartFrame": s2f(t_flash),
        "crtOffFrame": s2f(t_crt_off),
        "outroFrame": items["end"]["startFrame"],
        "items": items,
    }


def main() -> None:
    timelines = {
        "norefund": build_18_norefund(),
        "twelve": build_19_twelve(),
        "kickout": build_20_kickout(),
        "kinetic": build_21_kinetic(),
        "taboo": build_22_taboo(),
    }
    out_json = os.path.join(SRC_DIR, "batch4Timelines.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(timelines, f, ensure_ascii=False, indent=2)
    print(f"\n[DONE] Wrote {out_json}")


if __name__ == "__main__":
    main()
