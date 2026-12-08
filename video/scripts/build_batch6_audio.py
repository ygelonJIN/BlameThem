#!/usr/bin/env python3
"""
Batch 6 (Script-first high-contrast narrative short: 28)
  28_账号死因_法医解剖报告 -> public/sfx-v26-autopsy.wav   (白桦)
Outputs exact 60fps timeline -> src/batch6Timelines.json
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
TMP_DIR = "/tmp/bt_mimo_story6"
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
    return out_wav, get_dur(out_wav)


def make_buf(dur: float) -> list[float]:
    return [0.0] * int(math.ceil(dur * SR))


def add_tone(
    buf: list[float],
    t0: float,
    dur: float,
    f0: float,
    f1: float,
    amp: float,
    wave_type: str = "sine",
    decay: float = 4.0,
    attack: float = 0.04,
) -> None:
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
        env = math.sin(math.pi * 0.5 * (p / max(1e-5, attack))) if p < attack else math.exp(-decay * (p - attack))
        if wave_type == "sine":
            s = math.sin(phase)
        elif wave_type == "tri":
            u = (phase / (2.0 * math.pi)) % 1.0
            s = 4.0 * abs(u - 0.5) - 1.0
        elif wave_type == "square":
            s = 1.0 if math.sin(phase) >= 0 else -1.0
        else:
            s = 2.0 * ((phase / (2.0 * math.pi)) % 1.0) - 1.0
        buf[idx] += s * amp * env


def add_noise(buf: list[float], t0: float, dur: float, amp: float, a0: float, a1: float, seed: int) -> None:
    rng = random.Random(seed)
    i0 = max(0, int(t0 * SR))
    n = int(dur * SR)
    lp = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(buf):
            break
        p = k / max(1, n - 1)
        env = math.sin(math.pi * p) ** 1.15
        lp += (a0 + (a1 - a0) * p) * ((rng.random() * 2.0 - 1.0) - lp)
        buf[idx] += lp * amp * env


def add_stamp_slam(buf: list[float], t0: float, amp: float = 0.94) -> None:
    add_tone(buf, t0, 0.34, 155.0, 32.0, amp, "sine", decay=4.2, attack=0.015)
    add_noise(buf, t0, 0.09, amp * 0.52, 0.55, 0.10, seed=int(t0 * 1000) + 17)
    add_tone(buf, t0, 0.05, 1180.0, 420.0, amp * 0.42, "tri", decay=12.0, attack=0.01)


def add_typing_burst(buf: list[float], t0: float, count: int, step: float = 0.065, amp: float = 0.30) -> None:
    for i in range(count):
        ts = t0 + i * step
        add_tone(buf, ts, 0.024, 1750 + (i % 4) * 210, 580, amp, "tri", decay=15.0, attack=0.02)


def add_pop(buf: list[float], t0: float, freq: float = 680.0, amp: float = 0.45) -> None:
    add_tone(buf, t0, 0.08, freq * 0.7, freq * 1.4, amp, "sine", decay=9.0, attack=0.05)


def write_wav(path: str, buf: list[float]) -> None:
    peak = max((abs(x) for x in buf), default=1.0)
    scale = 0.90 / max(peak, 1e-6)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        frames = bytearray()
        for s in buf:
            v = int(max(-32767, min(32767, s * scale * 32767)))
            frames.extend(struct.pack("<hh", v, v))
        wf.writeframes(bytes(frames))


def mix_track(tag: str, sfx_buf: list[float], clips: list[tuple[str, float]], total_dur: float, out_name: str) -> None:
    sfx_path = os.path.join(TMP_DIR, f"{tag}_sfx.wav")
    write_wav(sfx_path, sfx_buf)
    inputs = ["-i", sfx_path]
    filters = ["[0:a]volume=0.44[sfx]"]
    labels = ["[sfx]"]
    for idx, (wpath, st) in enumerate(clips, start=1):
        inputs.extend(["-i", wpath])
        ms = int(round(st * 1000))
        filters.append(f"[{idx}:a]adelay={ms}|{ms},volume=1.18[v{idx}]")
        labels.append(f"[v{idx}]")
    filters.append(
        f"{''.join(labels)}amix=inputs={len(labels)}:duration=first:dropout_transition=0:normalize=0,"
        f"loudnorm=I=-14:TP=-1.5:LRA=11[out]"
    )
    out_wav = os.path.join(PUB_DIR, out_name)
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            *inputs,
            "-filter_complex", ";".join(filters),
            "-map", "[out]",
            "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le",
            "-t", f"{total_dur:.3f}",
            out_wav,
        ],
        check=True,
    )
    print(f"  [MIX] {out_wav} ({total_dur:.2f}s)")


def f(sec: float) -> int:
    return int(round(sec * FPS))


def main() -> None:
    print("=== Building Batch 6 Narrative Audio (28, 29, 30) ===")
    timelines: dict = {}

    # -------------------------------------------------------------------------
    # 28: 账号死因解剖报告 (法医档案风 · 白桦)
    # -------------------------------------------------------------------------
    print("\n--- 28: 账号死因解剖报告 ---")
    st_doc = "冷静、克制、严肃法医播报感、吐字利落"
    a1, at1 = prep_voice("验尸报告：八八四二号成品，存活时间，三分钟。", "白桦", st_doc, "s28_1", 1.28)
    a2, at2 = prep_voice("死因一，刚到手就挂万人共享脏环境。", "白桦", st_doc, "s28_2", 1.30)
    a3, at3 = prep_voice("死因二，三分钟连跳三大洲。", "白桦", st_doc, "s28_3", 1.30)
    a4, at4 = prep_voice("死因三，弹验证不看站内自救攻略，狂点十次重试。", "白桦", st_doc, "s28_4", 1.30)
    a5, at5 = prep_voice("结论：死于手欠，自助绝无售后。不想当下一个案例，加二十选人工包登。", "白桦", "冷漠、克制、微带嘲讽、利落", "s28_5", 1.28)

    t1 = 0.08
    t2 = t1 + at1 + 0.16
    t3 = t2 + at2 + 0.14
    t4 = t3 + at3 + 0.14
    t5 = t4 + at4 + 0.20
    end_t = t5 + at5 + 0.30
    tot = end_t + 1.10

    buf = make_buf(tot)
    # ECG beep -> flatline right after opening
    add_tone(buf, 0.04, 0.09, 1020, 1020, 0.35, "sine", decay=2.0)
    add_tone(buf, 0.55, 0.09, 1020, 1020, 0.35, "sine", decay=2.0)
    add_tone(buf, 1.05, 0.72, 980, 980, 0.28, "sine", decay=0.8)  # Flatline!
    # 3 Heavy forensic stamp slams!
    add_stamp_slam(buf, t2 + at2 - 0.15, 0.92)
    add_stamp_slam(buf, t3 + at3 - 0.15, 0.94)
    add_stamp_slam(buf, t4 + at4 - 0.15, 0.96)
    # Paper rip transition into verdict
    add_noise(buf, t5 - 0.12, 0.22, 0.55, 0.42, 0.10, 281)
    add_stamp_slam(buf, t5 + at5 - 0.25, 0.85)

    mix_track("28", buf, [(a1, t1), (a2, t2), (a3, t3), (a4, t4), (a5, t5)], tot, "sfx-v26-autopsy.wav")
    timelines["autopsy"] = {
        "durationInFrames": f(tot),
        "c1At": f(t2),
        "c1Stamp": f(t2 + at2 - 0.15),
        "c2At": f(t3),
        "c2Stamp": f(t3 + at3 - 0.15),
        "c3At": f(t4),
        "c3Stamp": f(t4 + at4 - 0.15),
        "verdictAt": f(t5),
        "endStart": f(end_t),
    }

    tl_path = os.path.join(SRC_DIR, "batch6Timelines.json")
    with open(tl_path, "w", encoding="utf-8") as fp:
        json.dump(timelines, fp, indent=2, ensure_ascii=False)
    print(f"\n[28 AUTOPSY AUDIO DONE] -> {tl_path}")
    print(json.dumps(timelines, indent=2))


if __name__ == "__main__":
    main()
