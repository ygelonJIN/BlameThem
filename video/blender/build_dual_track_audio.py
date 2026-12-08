#!/usr/bin/env python3
"""
Blender 5.3 Promo A: 双轨建筑 · 自助秒发 vs +20元人工包登
Synthesizes MiMo-v2.5-TTS voiceover (白桦) + spatial industrial SFX bed
(concrete rumble, pneumatic gate slam, titanium eject, warm lamp switch, power chord)
normalized to -14 LUFS, and writes exact 30fps timeline JSON for Blender bpy.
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

BLENDER_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_DIR = os.path.dirname(BLENDER_DIR)
SCRIPTS_DIR = os.path.join(VIDEO_DIR, "scripts")
PUB_DIR = os.path.join(VIDEO_DIR, "public")
TMP_DIR = "/tmp/bt_blender_dualtrack"
os.makedirs(TMP_DIR, exist_ok=True)
sys.path.insert(0, SCRIPTS_DIR)

from mimo_tts import synthesize  # noqa: E402

SR = 44100
FPS = 30


def get_dur(path: str) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
        text=True,
    ).strip()
    return float(out)


def prep_voice(text: str, voice: str, style: str, tag: str, tempo: float = 1.24) -> tuple[str, float]:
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


def make_buf(duration_s: float) -> list[float]:
    return [0.0] * int(math.ceil(duration_s * SR))


def add_tone(
    buf: list[float],
    t0: float,
    dur: float,
    f0: float,
    f1: float,
    amp: float,
    wave_type: str = "sine",
    decay: float = 4.0,
    attack_frac: float = 0.04,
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
        if p < attack_frac:
            env = math.sin(math.pi * 0.5 * (p / max(1e-5, attack_frac)))
        else:
            env = math.exp(-decay * (p - attack_frac))
        if wave_type == "sine":
            s = math.sin(phase)
        elif wave_type == "tri":
            u = (phase / (2.0 * math.pi)) % 1.0
            s = 4.0 * abs(u - 0.5) - 1.0
        else:
            s = 2.0 * ((phase / (2.0 * math.pi)) % 1.0) - 1.0
        buf[idx] += s * amp * env


def add_filtered_noise(buf: list[float], t0: float, dur: float, amp: float, a0: float, a1: float, seed: int) -> None:
    rng = random.Random(seed)
    i0 = max(0, int(t0 * SR))
    n = int(dur * SR)
    lp = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(buf):
            break
        p = k / max(1, n - 1)
        env = math.sin(math.pi * p) ** 1.2
        alpha = a0 + (a1 - a0) * p
        lp += alpha * ((rng.random() * 2.0 - 1.0) - lp)
        buf[idx] += lp * amp * env


def add_sub_boom(buf: list[float], t0: float, dur: float = 0.52, amp: float = 0.92) -> None:
    add_tone(buf, t0, dur, 136.0, 28.0, amp, "sine", decay=3.3, attack_frac=0.02)
    add_filtered_noise(buf, t0, 0.14, amp * 0.42, 0.40, 0.06, seed=int(t0 * 1000) + 17)


def add_ambient_hall(buf: list[float], t0: float, dur: float, amp: float = 0.13) -> None:
    i0 = max(0, int(t0 * SR))
    n = int(dur * SR)
    for k in range(n):
        idx = i0 + k
        if idx >= len(buf):
            break
        p = k / max(1, n - 1)
        env = min(1.0, p / 0.06) * min(1.0, (1.0 - p) / 0.10)
        t = k / SR
        s = 0.65 * math.sin(2 * math.pi * 48.0 * t) + 0.35 * math.sin(2 * math.pi * 96.3 * t)
        buf[idx] += s * amp * env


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


def main() -> None:
    print("=== Building Blender Promo A Audio (双轨建筑 · 自助秒发 vs 人工包登) ===")
    voice = "白桦"
    style = "低沉、克制、高级、电影大片旁白质感"

    lines = [
        ("d1", "同一款号，两种拿法。", 1.20),
        ("d2", "会折腾的选自助，付款秒发，绝无售后。", 1.24),
        ("d3", "怕风控的加二十，现场现做，包登反重力。", 1.24),
        ("d4", "按需自选，不废话。", 1.20),
    ]

    clips = []
    for tag, text, tempo in lines:
        w, d = prep_voice(text, voice, style, tag, tempo=tempo)
        clips.append({"tag": tag, "text": text, "wav": w, "dur": d})

    # 4-act cinema pacing (30fps)
    a1_start = 0.0
    a1_end = max(2.25, 0.14 + clips[0]["dur"] + 0.35)

    a2_start = a1_end
    a2_eject = a2_start + 0.55
    a2_end = max(a2_start + 3.10, a2_start + 0.15 + clips[1]["dur"] + 0.40)

    a3_start = a2_end
    a3_lamp = a3_start + 0.45
    a3_end = max(a3_start + 3.25, a3_start + 0.15 + clips[2]["dur"] + 0.40)

    # Act 4: Dual track wide hero hold >= 1.6s + 1.2s clean brand end card
    a4_start = a3_end
    a4_voice = a4_start + 0.15
    a5_start = max(a4_start + 1.85, a4_voice + clips[3]["dur"] + 0.55)
    total_dur = a5_start + 1.20
    total_frames = int(round(total_dur * FPS))

    sfx = make_buf(total_dur)
    add_ambient_hall(sfx, 0.0, a5_start, amp=0.14)
    # Act 1 opening architectural boom
    add_sub_boom(sfx, 0.06, 0.55, amp=0.78)
    # Act 2 cut whoosh + pneumatic gate slam + metallic titanium eject
    add_filtered_noise(sfx, a2_start - 0.16, 0.28, 0.48, 0.08, 0.42, seed=21)
    add_sub_boom(sfx, a2_eject, 0.42, amp=0.92)
    add_tone(sfx, a2_eject, 0.07, 1950.0, 720.0, 0.55, "tri", decay=11.0)
    add_filtered_noise(sfx, a2_eject + 0.08, 0.35, 0.52, 0.45, 0.08, seed=22)
    # Act 3 whip pan whoosh + warm desk lamp relay click + hum
    add_filtered_noise(sfx, a3_start - 0.16, 0.30, 0.52, 0.10, 0.46, seed=31)
    add_tone(sfx, a3_lamp, 0.04, 2400.0, 900.0, 0.48, "tri", decay=14.0)
    add_sub_boom(sfx, a3_lamp + 0.02, 0.46, amp=0.72)
    # Act 4 wide dual-track power lock chord
    add_sub_boom(sfx, a4_start, 0.50, amp=0.88)
    for freq in (220.0, 329.63, 440.0, 659.25):
        add_tone(sfx, a4_start + 0.02, 0.75, freq, freq, 0.15, "sine", decay=3.6)
    # Act 5 clean end tail
    add_tone(sfx, a5_start, 0.55, 440.0, 220.0, 0.24, "sine", decay=4.8)

    sfx_only = os.path.join(TMP_DIR, "sfx_only.wav")
    write_wav(sfx_only, sfx)

    voice_starts = [0.14, a2_start + 0.15, a3_start + 0.15, a4_voice]
    inputs = ["-i", sfx_only]
    filter_parts = ["[0:a]volume=0.46[sfx]"]
    mix_labels = ["[sfx]"]
    for idx, (clip, st) in enumerate(zip(clips, voice_starts), start=1):
        inputs.extend(["-i", clip["wav"]])
        ms = int(round(st * 1000))
        filter_parts.append(f"[{idx}:a]adelay={ms}|{ms},volume=1.18[v{idx}]")
        mix_labels.append(f"[v{idx}]")

    filter_parts.append(
        f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=first:dropout_transition=0:normalize=0,"
        f"loudnorm=I=-14:TP=-1.5:LRA=11[out]"
    )

    out_wav = os.path.join(PUB_DIR, "sfx-v28-dualtrack.wav")
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            *inputs,
            "-filter_complex", ";".join(filter_parts),
            "-map", "[out]",
            "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le",
            "-t", f"{total_dur:.3f}",
            out_wav,
        ],
        check=True,
    )

    tl = {
        "fps": FPS,
        "durationInSeconds": round(total_dur, 3),
        "durationInFrames": total_frames,
        "acts": {
            "a1Start": 1,
            "a2Start": int(round(a2_start * FPS)) + 1,
            "a2Eject": int(round(a2_eject * FPS)) + 1,
            "a3Start": int(round(a3_start * FPS)) + 1,
            "a3Lamp": int(round(a3_lamp * FPS)) + 1,
            "a4Start": int(round(a4_start * FPS)) + 1,
            "a5Start": int(round(a5_start * FPS)) + 1,
        },
        "voiceStarts": [round(x, 3) for x in voice_starts],
    }

    tl_path = os.path.join(BLENDER_DIR, "dual_track_timeline.json")
    with open(tl_path, "w", encoding="utf-8") as fp:
        json.dump(tl, fp, indent=2, ensure_ascii=False)

    print(f"[DONE] Audio -> {out_wav} ({total_dur:.2f}s / {total_frames}f @ {FPS}fps)")
    print(json.dumps(tl, indent=2))


if __name__ == "__main__":
    main()
