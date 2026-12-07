#!/usr/bin/env python3
"""
Batch 5 (Three.js + GLSL 3D cinematic promo batch, 23-27)
Synced spatial SFX beds + MiMo-v2.5-TTS voiceovers + frame-locked timelines:
  23_反重力额度红了_3D能量核续命   -> public/sfx-v20-reactor.wav
  24_一步跳过门槛_3D黑曜石闸门击穿 -> public/sfx-v21-gate.wav
  25_拼车vs独享_3D粒子流对比       -> public/sfx-v22-pipe.wav
  26_账单粉碎_145元与39元3D金属卡  -> public/sfx-v23-forge.wav
  27_收藏备存_3D全息保险库         -> public/sfx-v24-vault.wav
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
TMP_DIR = "/tmp/bt_mimo_batch5"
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


def add_tone(buf: list[float], t0: float, dur: float, f0: float, f1: float, amp: float, wave_type: str = "sine", decay: float = 4.2) -> None:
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
        env = math.sin(math.pi * min(1.0, p / 0.05)) if p < 0.05 else math.exp(-decay * (p - 0.05))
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


def add_sub_boom(buf: list[float], t0: float, dur: float = 0.45, amp: float = 0.92) -> None:
    add_tone(buf, t0, dur, 132.0, 30.0, amp, "sine", decay=3.6)
    add_noise_hit(buf, t0, 0.09, amp * 0.40, decay=16.0, seed=int(t0 * 1000))


def add_power_up(buf: list[float], t0: float, dur: float = 0.72, amp: float = 0.72) -> None:
    add_tone(buf, t0, dur, 95.0, 920.0, amp * 0.65, "sine", decay=1.2)
    add_tone(buf, t0 + 0.08, dur * 0.85, 190.0, 1480.0, amp * 0.35, "saw", decay=1.8)
    add_sub_boom(buf, t0 + dur * 0.78, 0.36, amp * 0.9)


def add_power_down(buf: list[float], t0: float, dur: float = 0.60, amp: float = 0.66) -> None:
    add_tone(buf, t0, dur, 580.0, 62.0, amp * 0.7, "sine", decay=2.2)
    add_tone(buf, t0, dur * 0.6, 320.0, 48.0, amp * 0.3, "saw", decay=3.0)


def add_shatter(buf: list[float], t0: float, amp: float = 0.88) -> None:
    add_sub_boom(buf, t0, 0.26, amp * 0.85)
    add_noise_hit(buf, t0, 0.28, amp * 0.68, decay=9.5, seed=int(t0 * 1000) + 55)
    for k, freq in enumerate((2400, 3300, 1850, 4200, 2750, 1420)):
        add_tone(buf, t0 + k * 0.018, 0.075, freq, freq * 0.58, amp * 0.24, "square", decay=6.0)


def add_laser_sweep(buf: list[float], t0: float, dur: float = 0.46, amp: float = 0.82) -> None:
    add_tone(buf, t0, dur, 3200.0, 180.0, amp * 0.52, "saw", decay=2.8)
    add_tone(buf, t0, dur, 1180.0, 72.0, amp * 0.62, "sine", decay=2.4)
    add_noise_hit(buf, t0, dur * 0.85, amp * 0.42, decay=6.0, seed=int(t0 * 1000) + 23)


def add_metal_lock(buf: list[float], t0: float, amp: float = 0.72, base_freq: float = 1280.0) -> None:
    add_tone(buf, t0, 0.055, base_freq, base_freq * 0.52, amp * 0.7, "square", decay=9.0)
    add_tone(buf, t0 + 0.02, 0.16, base_freq * 1.5, base_freq * 1.48, amp * 0.42, "sine", decay=7.5)
    add_noise_hit(buf, t0, 0.035, amp * 0.45, decay=22.0, seed=int(t0 * 1000) + 11)


def add_whoosh(buf: list[float], t0: float, dur: float = 0.28, amp: float = 0.58) -> None:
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
    add_tone(buf, t0, dur, 170.0, 680.0, amp * 0.28, "sine", decay=2.2)


def add_cinema_drone(buf: list[float], amp: float = 0.072, freq: float = 48.0, bpm: float = 128.0) -> None:
    beat_s = 60.0 / bpm
    for i in range(len(buf)):
        t = i / SR
        beat_p = (t % beat_s) / beat_s
        pulse = 0.55 + 0.45 * math.exp(-4.8 * beat_p)
        s = (
            math.sin(2.0 * math.pi * freq * t) * 0.65
            + math.sin(2.0 * math.pi * freq * 1.5 * t) * 0.20
            + math.sin(2.0 * math.pi * freq * 2.0 * t) * 0.15
        )
        buf[i] += s * amp * pulse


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


def mix_onto_bed(bed_wav: str, clips: list[tuple[float, str, float]], out_wav: str, bed_vol: float = 0.52) -> None:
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


def run_spec(prefix: str, spec: list[tuple[str, str, str, str, float, float, float]], tail_s: float = 1.20):
    cur = 0.08
    clips, items = [], {}
    for key, voice, style, text, tempo, vol, gap in spec:
        wav, dur = prep_voice(text, voice, style, f"{prefix}_{key}", tempo=tempo)
        clips.append((cur, wav, vol))
        items[key] = {"at": s2f(cur), "end": s2f(cur + dur), "text": text}
        cur += dur + gap
    outro_at = cur + 0.05
    total_s = outro_at + tail_s
    return clips, items, outro_at, total_s


# ---------------- 23: 反重力额度红了 · 3D 能量核续命 ----------------
def build_23_reactor() -> dict:
    print("\n=== 23 反重力额度红了_3D能量核续命 ===")
    spec = [
        ("h1", "白桦", "紧迫、锋利。", "写代码写到一半，", 1.28, 1.26, 0.05),
        ("h2", "白桦", "沉重警示。", "反重力额度见底？", 1.28, 1.28, 0.14),
        ("m1", "白桦", "利落果断。", "别干等重置，", 1.28, 1.26, 0.08),
        ("m2", "白桦", "低沉有力量。", "一颗独立成品插上，", 1.28, 1.28, 0.10),
        ("e1", "白桦", "干脆霸气。", "瞬间满血，接着干。", 1.26, 1.30, 0.0),
    ]
    clips, items, outro_at, total_s = run_spec("v23", spec, tail_s=1.25)
    buf = make_buf(total_s)
    add_cinema_drone(buf, amp=0.072, freq=46.0, bpm=132.0)
    add_power_down(buf, items["h1"]["at"] / FPS, dur=0.75, amp=0.68)
    add_tone(buf, items["h2"]["at"] / FPS, 0.25, 880.0, 880.0, 0.35, "square", decay=6.0)
    add_tone(buf, items["h2"]["at"] / FPS + 0.32, 0.25, 880.0, 880.0, 0.35, "square", decay=6.0)
    insert_t = items["m2"]["at"] / FPS
    add_whoosh(buf, insert_t - 0.12, dur=0.25, amp=0.62)
    add_metal_lock(buf, insert_t + 0.18, amp=0.78, base_freq=1400.0)
    add_power_up(buf, items["e1"]["at"] / FPS - 0.15, dur=0.78, amp=0.84)
    add_sub_boom(buf, outro_at, dur=0.45, amp=0.88)

    bed = os.path.join(TMP_DIR, "bed_23.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v20-reactor.wav"), bed_vol=0.54)
    return {
        "durationInFrames": s2f(total_s),
        "outroAt": s2f(outro_at),
        "insertAt": s2f(insert_t),
        "surgeAt": items["e1"]["at"],
        "items": items,
    }


# ---------------- 24: 一步跳过门槛 · 3D 黑曜石闸门击穿 ----------------
def build_24_gate() -> dict:
    print("\n=== 24 一步跳过门槛_3D黑曜石闸门击穿 ===")
    spec = [
        ("g1", "白桦", "快速压迫感。", "卡地区、卡验证、", 1.30, 1.26, 0.05),
        ("g2", "白桦", "冷峻讽刺。", "还要国际卡？", 1.28, 1.28, 0.12),
        ("b1", "白桦", "干脆利落。", "别自己撞墙了。", 1.28, 1.26, 0.10),
        ("b2", "白桦", "有力量、果断。", "独立原生成品直接穿门，", 1.28, 1.28, 0.08),
        ("e1", "白桦", "低沉磁性收尾。", "Gemini配反重力，到手开干。", 1.26, 1.30, 0.0),
    ]
    clips, items, outro_at, total_s = run_spec("v24", spec, tail_s=1.25)
    buf = make_buf(total_s)
    add_cinema_drone(buf, amp=0.074, freq=50.0, bpm=136.0)
    add_sub_boom(buf, 0.06, dur=0.30, amp=0.65)
    # 3 consecutive obsidian gate shatters during b1 -> b2
    b1_t = items["b1"]["at"] / FPS
    b2_t = items["b2"]["at"] / FPS
    e1_t = items["e1"]["at"] / FPS
    shatter1 = b1_t + 0.25
    shatter2 = b2_t + 0.12
    shatter3 = b2_t + 0.68
    for st in (shatter1, shatter2, shatter3):
        add_whoosh(buf, st - 0.14, dur=0.22, amp=0.58)
        add_shatter(buf, st, amp=0.90)
    add_power_up(buf, e1_t - 0.10, dur=0.60, amp=0.62)
    add_sub_boom(buf, outro_at, dur=0.42, amp=0.85)

    bed = os.path.join(TMP_DIR, "bed_24.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v21-gate.wav"), bed_vol=0.54)
    return {
        "durationInFrames": s2f(total_s),
        "outroAt": s2f(outro_at),
        "shatters": [s2f(shatter1), s2f(shatter2), s2f(shatter3)],
        "items": items,
    }


# ---------------- 25: 拼车 vs 独享 · 3D 粒子流对比 ----------------
def build_25_pipe() -> dict:
    print("\n=== 25 拼车vs独享_3D粒子流对比 ===")
    spec = [
        ("c1", "苏打", "吐槽、无奈惊讶。", "几块钱拼的，用两天就掉线降智？", 1.28, 1.24, 0.12),
        ("c2", "白桦", "冷漠直白。", "几十个人挤一根管子，能不卡吗。", 1.28, 1.28, 0.14),
        ("p1", "白桦", "干脆利落。", "三十九块独立原生成品，", 1.28, 1.28, 0.08),
        ("p2", "白桦", "低沉自信。", "满血通道，只跑你一个人。", 1.26, 1.30, 0.0),
    ]
    clips, items, outro_at, total_s = run_spec("v25", spec, tail_s=1.25)
    buf = make_buf(total_s)
    add_cinema_drone(buf, amp=0.068, freq=48.0, bpm=132.0)
    # Crowded tube friction hits
    for k in range(5):
        t = 0.20 + k * 0.42
        if t < items["p1"]["at"] / FPS - 0.2:
            add_noise_hit(buf, t, 0.08, 0.36, decay=18.0, seed=300 + k)
            add_tone(buf, t, 0.09, 240.0, 110.0, 0.28, "saw", decay=9.0)
    flip_t = items["p1"]["at"] / FPS - 0.10
    add_whoosh(buf, flip_t, dur=0.35, amp=0.76)
    add_power_up(buf, flip_t + 0.12, dur=0.85, amp=0.78)
    add_metal_lock(buf, items["p2"]["at"] / FPS + 0.25, amp=0.58, base_freq=1680.0)
    add_sub_boom(buf, outro_at, dur=0.45, amp=0.86)

    bed = os.path.join(TMP_DIR, "bed_25.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v22-pipe.wav"), bed_vol=0.52)
    return {
        "durationInFrames": s2f(total_s),
        "outroAt": s2f(outro_at),
        "flipAt": s2f(flip_t),
        "items": items,
    }


# ---------------- 26: 账单粉碎 · 145 元与 39 元 3D 金属卡 ----------------
def build_26_forge() -> dict:
    print("\n=== 26 账单粉碎_145元与39元3D金属卡 ===")
    spec = [
        ("f1", "白桦", "沉稳压低。", "官方一百四十多，还得折腾国际卡。", 1.28, 1.26, 0.14),
        ("f2", "白桦", "利落反转。", "同样的满血Gemini和反重力，", 1.28, 1.28, 0.08),
        ("f3", "白桦", "干脆有质感。", "三十九块独立成品，", 1.28, 1.30, 0.08),
        ("e1", "白桦", "轻松收尾。", "省下的钱留着喝咖啡。", 1.26, 1.28, 0.0),
    ]
    clips, items, outro_at, total_s = run_spec("v26", spec, tail_s=1.25)
    buf = make_buf(total_s)
    add_cinema_drone(buf, amp=0.068, freq=44.0, bpm=124.0)
    add_sub_boom(buf, 0.08, dur=0.38, amp=0.72)
    dissolve_t = items["f2"]["at"] / FPS - 0.12
    forge_t = items["f3"]["at"] / FPS - 0.08
    add_laser_sweep(buf, dissolve_t, dur=0.55, amp=0.86)
    add_whoosh(buf, dissolve_t + 0.30, dur=0.40, amp=0.68)
    add_sub_boom(buf, forge_t, dur=0.45, amp=0.92)
    add_metal_lock(buf, forge_t + 0.04, amp=0.80, base_freq=1920.0)
    add_sub_boom(buf, outro_at, dur=0.42, amp=0.84)

    bed = os.path.join(TMP_DIR, "bed_26.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v23-forge.wav"), bed_vol=0.54)
    return {
        "durationInFrames": s2f(total_s),
        "outroAt": s2f(outro_at),
        "dissolveAt": s2f(dissolve_t),
        "forgeAt": s2f(forge_t),
        "items": items,
    }


# ---------------- 27: 收藏备存 · 3D 全息保险库 ----------------
def build_27_vault() -> dict:
    print("\n=== 27 收藏备存_3D全息保险库 ===")
    spec = [
        ("v1", "茉莉", "清亮干练、带提醒感。", "别等半夜额度用光，", 1.28, 1.24, 0.05),
        ("v2", "茉莉", "干脆利落。", "才满世界找靠谱入口。", 1.28, 1.24, 0.12),
        ("v3", "白桦", "低沉稳重。", "先把这个藏好，", 1.26, 1.28, 0.10),
        ("v4", "白桦", "磁性清晰。", "Gemini、反重力独立成品，", 1.26, 1.28, 0.08),
        ("e1", "白桦", "沉稳收口。", "随时缺，随时拿。", 1.24, 1.30, 0.0),
    ]
    clips, items, outro_at, total_s = run_spec("v27", spec, tail_s=1.25)
    buf = make_buf(total_s)
    add_cinema_drone(buf, amp=0.068, freq=52.0, bpm=126.0)
    add_whoosh(buf, 0.10, dur=0.35, amp=0.55)
    add_shatter(buf, items["v2"]["at"] / FPS + 0.15, amp=0.62)
    lock_t = items["v3"]["at"] / FPS
    add_metal_lock(buf, lock_t, amp=0.76, base_freq=1120.0)
    add_metal_lock(buf, lock_t + 0.28, amp=0.80, base_freq=1420.0)
    add_metal_lock(buf, lock_t + 0.56, amp=0.86, base_freq=1780.0)
    add_power_up(buf, items["v4"]["at"] / FPS - 0.05, dur=0.65, amp=0.68)
    add_sub_boom(buf, outro_at, dur=0.45, amp=0.86)

    bed = os.path.join(TMP_DIR, "bed_27.wav")
    write_wav(buf, bed)
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v24-vault.wav"), bed_vol=0.52)
    return {
        "durationInFrames": s2f(total_s),
        "outroAt": s2f(outro_at),
        "lockAt": s2f(lock_t),
        "items": items,
    }


def main() -> None:
    timelines = {
        "reactor": build_23_reactor(),
        "gate": build_24_gate(),
        "pipe": build_25_pipe(),
        "forge": build_26_forge(),
        "vault": build_27_vault(),
    }
    out_json = os.path.join(SRC_DIR, "batch5Timelines.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(timelines, f, ensure_ascii=False, indent=2)
    print(f"\nAll Batch 5 audio + timelines written to {out_json}")


if __name__ == "__main__":
    main()
