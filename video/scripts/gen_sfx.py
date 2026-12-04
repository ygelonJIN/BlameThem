#!/usr/bin/env python3
"""Generate synchronized procedural industrial SFX & pulse for BlameThemHook (13.0s, 60fps)."""

import math
import os
import random
import struct
import wave

SR = 44100
DURATION = 13.0
N = int(SR * DURATION)

buf_l = [0.0] * N
buf_r = [0.0] * N

rng = random.Random(42)


def add_sample(idx: int, l_val: float, r_val: float) -> None:
    if 0 <= idx < N:
        buf_l[idx] += l_val
        buf_r[idx] += r_val


def add_sub_impact(t0: float, amp: float = 0.85, decay: float = 0.42, f_start: float = 130.0, f_end: float = 36.0) -> None:
    start = int(t0 * SR)
    length = int(min(decay * 2.2, DURATION - t0) * SR)
    phase = 0.0
    for i in range(max(0, length)):
        t = i / SR
        freq = f_end + (f_start - f_end) * math.exp(-t * 24.0)
        phase += 2.0 * math.pi * freq / SR
        env = math.exp(-t / decay) * (1.0 - math.exp(-t * 400.0))
        sub = math.sin(phase) + 0.28 * math.sin(phase * 2.0)
        # Short punchy transient click
        click = (rng.uniform(-1.0, 1.0) * math.exp(-t * 180.0)) * 0.45
        val = (sub * 0.85 + click) * env * amp
        add_sample(start + i, val, val)


def add_key_click(t0: float, amp: float = 0.45, pitch: float = 1.0) -> None:
    start = int(t0 * SR)
    length = int(0.055 * SR)
    for i in range(length):
        t = i / SR
        # Sharp mechanical switch click + low plastic thock
        hi = math.sin(2.0 * math.pi * (2400.0 * pitch) * t) * math.exp(-t * 220.0)
        lo = math.sin(2.0 * math.pi * (320.0 * pitch) * t) * math.exp(-t * 95.0)
        noise = rng.uniform(-1.0, 1.0) * math.exp(-t * 260.0)
        val = (hi * 0.45 + lo * 0.55 + noise * 0.5) * amp
        # Slight stereo spread
        add_sample(start + i, val * 0.95, val * 1.05)


def add_laser_charge(t0: float, dur: float = 0.65, amp: float = 0.38) -> None:
    start = int(t0 * SR)
    length = int(dur * SR)
    phase = 0.0
    phase2 = 0.0
    for i in range(length):
        t = i / SR
        p = t / dur
        freq = 140.0 + 1350.0 * (p ** 2.2)
        phase += 2.0 * math.pi * freq / SR
        phase2 += 2.0 * math.pi * (freq * 1.503) / SR
        env = (p ** 1.6) * (1.0 - math.exp(-(dur - t) * 80.0))
        val = (math.sin(phase) * 0.65 + math.sin(phase2) * 0.35) * env * amp
        add_sample(start + i, val, val)


def add_laser_slice(t0: float, amp: float = 0.85) -> None:
    start = int(t0 * SR)
    dur = 0.68
    length = int(dur * SR)
    phase = 0.0
    lp = 0.0
    for i in range(length):
        t = i / SR
        # Fast downward laser zap + wide stereo noise whoosh
        freq = 1800.0 * math.exp(-t * 11.0) + 55.0
        phase += 2.0 * math.pi * freq / SR
        zap = math.sin(phase) * math.exp(-t * 7.5)
        raw_n = rng.uniform(-1.0, 1.0)
        alpha = max(0.02, 0.55 * math.exp(-t * 5.0))
        lp += alpha * (raw_n - lp)
        whoosh = lp * math.exp(-t * 4.5) * (1.0 - math.exp(-t * 120.0))
        pan = math.sin(min(1.0, t / 0.25) * math.pi) * 0.35
        val = (zap * 0.6 + whoosh * 0.9) * amp
        add_sample(start + i, val * (1.0 - pan), val * (1.0 + pan))


def add_tick(t0: float, amp: float = 0.16) -> None:
    start = int(t0 * SR)
    length = int(0.025 * SR)
    for i in range(length):
        t = i / SR
        val = rng.uniform(-1.0, 1.0) * math.exp(-t * 320.0) * amp
        add_sample(start + i, val, val)


def add_dark_pulse() -> None:
    # Subtle dark bass bed from 0.0s to 12.6s with 150 BPM eighth-note subtle throb
    bpm = 150.0
    beat_dur = 60.0 / bpm
    for i in range(N):
        t = i / SR
        if t > 12.7:
            continue
        fade_in = min(1.0, t / 0.3)
        fade_out = min(1.0, max(0.0, (12.7 - t) / 0.9))
        # Quiet during typing gate (1.9s - 4.7s) for tension
        gate_duck = 1.0
        if 1.85 <= t <= 4.75:
            gate_duck = 0.38
        pulse = 0.65 + 0.35 * math.sin(2.0 * math.pi * (t / beat_dur))
        base = (
            math.sin(2.0 * math.pi * 55.0 * t) * 0.65
            + math.sin(2.0 * math.pi * 110.0 * t) * 0.22
            + math.sin(2.0 * math.pi * 82.41 * t) * 0.13
        )
        val = base * 0.12 * pulse * fade_in * fade_out * gate_duck
        add_sample(i, val, val)


def main() -> None:
    add_dark_pulse()

    # Scene 1: Hook slams
    add_sub_impact(0.04, amp=0.72, decay=0.35, f_start=125.0, f_end=42.0)
    add_sub_impact(0.33, amp=0.88, decay=0.45, f_start=140.0, f_end=38.0)
    add_key_click(0.80, amp=0.35, pitch=1.1)

    # Scene 2: Gate lock + typing "后 果 自 负"
    add_sub_impact(1.80, amp=0.65, decay=0.30, f_start=110.0, f_end=44.0)
    add_key_click(2.50, amp=0.52, pitch=0.96)
    add_key_click(2.80, amp=0.55, pitch=1.02)
    add_key_click(3.10, amp=0.52, pitch=0.98)
    add_key_click(3.40, amp=0.58, pitch=1.06)

    # Button press + laser charge
    add_key_click(4.10, amp=0.68, pitch=0.65)
    add_laser_charge(4.15, dur=0.65, amp=0.42)

    # Scene 3: Laser slice
    add_laser_slice(4.80, amp=0.92)
    add_sub_impact(4.82, amp=0.75, decay=0.38, f_start=150.0, f_end=36.0)

    # Scene 4: Hero slam ("买了，发了，概不负责。")
    add_sub_impact(5.40, amp=0.95, decay=0.55, f_start=145.0, f_end=35.0)

    # Scene 5: 4-beat Manifesto rapid fire (7.40, 8.20, 9.00, 9.80)
    for beat_t in (7.40, 8.20, 9.00, 9.80):
        add_sub_impact(beat_t, amp=0.92, decay=0.38, f_start=140.0, f_end=36.0)
        add_tick(beat_t + 0.20, amp=0.22)
        add_tick(beat_t + 0.40, amp=0.28)
        add_tick(beat_t + 0.60, amp=0.20)

    # Scene 6: Final 3D outro drop
    add_sub_impact(10.60, amp=0.96, decay=0.85, f_start=135.0, f_end=34.0)

    # Soft-clip / normalize
    out_dir = os.path.join(os.path.dirname(__file__), "..", "public")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "sfx.wav")

    frames = bytearray()
    for i in range(N):
        l = math.tanh(buf_l[i] * 1.15) * 0.88
        r = math.tanh(buf_r[i] * 1.15) * 0.88
        frames += struct.pack("<hh", int(l * 32767), int(r * 32767))

    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(frames)

    print(f"Wrote {out_path} ({os.path.getsize(out_path)} bytes)")


if __name__ == "__main__":
    main()
