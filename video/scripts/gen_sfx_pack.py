#!/usr/bin/env python3
"""Generate synced procedural SFX for Video 1 (Chat), Video 2 (Terminal), Video 3 (Slash), Video 4 (Barrage)."""

import math
import os
import random
import struct
import wave

SR = 44100


class Track:
    def __init__(self, duration: float, seed: int = 500) -> None:
        self.duration = duration
        self.n = int(SR * duration)
        self.l = [0.0] * self.n
        self.r = [0.0] * self.n
        self.rng = random.Random(seed)

    def add(self, idx: int, lv: float, rv: float) -> None:
        if 0 <= idx < self.n:
            self.l[idx] += lv
            self.r[idx] += rv

    def pop_bubble(self, t0: float, freq: float = 540.0, amp: float = 0.55) -> None:
        start = int(t0 * SR)
        length = int(0.08 * SR)
        phase = 0.0
        for i in range(length):
            t = i / SR
            f = freq * (1.0 + 0.55 * math.exp(-t * 45.0))
            phase += 2.0 * math.pi * f / SR
            env = math.exp(-t * 42.0) * (1.0 - math.exp(-t * 500.0))
            val = math.sin(phase) * env * amp
            self.add(start + i, val, val)

    def sub_impact(self, t0: float, amp: float = 0.88, decay: float = 0.45, f0: float = 140.0, f1: float = 35.0) -> None:
        start = int(t0 * SR)
        length = int(min(decay * 2.4, self.duration - t0) * SR)
        phase = 0.0
        for i in range(max(0, length)):
            t = i / SR
            freq = f1 + (f0 - f1) * math.exp(-t * 22.0)
            phase += 2.0 * math.pi * freq / SR
            env = math.exp(-t / decay) * (1.0 - math.exp(-t * 380.0))
            sub = math.sin(phase) + 0.25 * math.sin(phase * 2.0)
            click = (self.rng.uniform(-1.0, 1.0) * math.exp(-t * 190.0)) * 0.4
            val = (sub * 0.85 + click) * env * amp
            self.add(start + i, val, val)

    def key_click(self, t0: float, amp: float = 0.35, pitch: float = 1.0) -> None:
        start = int(t0 * SR)
        length = int(0.045 * SR)
        for i in range(length):
            t = i / SR
            hi = math.sin(2.0 * math.pi * (2400.0 * pitch) * t) * math.exp(-t * 240.0)
            lo = math.sin(2.0 * math.pi * (340.0 * pitch) * t) * math.exp(-t * 110.0)
            noise = self.rng.uniform(-1.0, 1.0) * math.exp(-t * 260.0)
            val = (hi * 0.45 + lo * 0.55 + noise * 0.45) * amp
            self.add(start + i, val * 0.96, val * 1.04)

    def laser_slice(self, t0: float, amp: float = 0.92) -> None:
        start = int(t0 * SR)
        dur = 0.65
        length = int(dur * SR)
        phase = 0.0
        lp = 0.0
        for i in range(length):
            t = i / SR
            freq = 1850.0 * math.exp(-t * 11.0) + 55.0
            phase += 2.0 * math.pi * freq / SR
            zap = math.sin(phase) * math.exp(-t * 7.5)
            alpha = max(0.02, 0.52 * math.exp(-t * 4.8))
            lp += alpha * (self.rng.uniform(-1.0, 1.0) - lp)
            whoosh = lp * math.exp(-t * 4.2) * (1.0 - math.exp(-t * 120.0))
            pan = math.sin(min(1.0, t / 0.25) * math.pi) * 0.35
            val = (zap * 0.6 + whoosh * 0.88) * amp
            self.add(start + i, val * (1.0 - pan), val * (1.0 + pan))

    def riser(self, t0: float, dur: float = 0.6, amp: float = 0.36) -> None:
        start = int(t0 * SR)
        length = int(dur * SR)
        phase = 0.0
        for i in range(length):
            t = i / SR
            p = t / dur
            freq = 160.0 + 1300.0 * (p ** 2.2)
            phase += 2.0 * math.pi * freq / SR
            env = (p ** 1.5) * (1.0 - math.exp(-(dur - t) * 70.0))
            val = math.sin(phase) * env * amp
            self.add(start + i, val, val)

    def beep(self, t0: float, freq: float = 880.0, dur: float = 0.09, amp: float = 0.32) -> None:
        start = int(t0 * SR)
        length = int(dur * SR)
        for i in range(length):
            t = i / SR
            env = math.exp(-t * 24.0) * (1.0 - math.exp(-t * 400.0))
            val = math.sin(2.0 * math.pi * freq * t) * env * amp
            self.add(start + i, val, val)

    def pulse_bed(self, bpm: float = 136.0, base_hz: float = 55.0, level: float = 0.10) -> None:
        beat = 60.0 / bpm
        for i in range(self.n):
            t = i / SR
            if t > self.duration - 0.25:
                continue
            fi = min(1.0, t / 0.3)
            fo = min(1.0, max(0.0, (self.duration - 0.25 - t) / 0.8))
            throb = 0.62 + 0.38 * math.sin(2.0 * math.pi * (t / beat))
            s = (
                math.sin(2.0 * math.pi * base_hz * t) * 0.65
                + math.sin(2.0 * math.pi * base_hz * 2.0 * t) * 0.22
                + math.sin(2.0 * math.pi * base_hz * 1.5 * t) * 0.13
            )
            val = s * level * throb * fi * fo
            self.add(i, val, val)

    def save(self, filename: str) -> None:
        out_dir = os.path.join(os.path.dirname(__file__), "..", "public")
        os.makedirs(out_dir, exist_ok=True)
        path = os.path.join(out_dir, filename)
        frames = bytearray()
        for i in range(self.n):
            lv = math.tanh(self.l[i] * 1.15) * 0.88
            rv = math.tanh(self.r[i] * 1.15) * 0.88
            frames += struct.pack("<hh", int(lv * 32767), int(rv * 32767))
        with wave.open(path, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(frames)
        print(f"Wrote {path} ({os.path.getsize(path)} bytes)")


def build_chat() -> None:
    tr = Track(12.0, seed=501)
    tr.pulse_bed(bpm=120.0, base_hz=55.0, level=0.06)
    # Buyer pops (higher pitch) vs Seller brutal short pops (deeper thock)
    for t in (0.40, 2.65, 4.85, 7.05, 9.25):
        tr.pop_bubble(t, freq=620.0, amp=0.55)
    for t in (1.55, 3.75, 5.95, 8.20):
        tr.pop_bubble(t, freq=360.0, amp=0.62)
        tr.sub_impact(t, amp=0.45, decay=0.22, f0=110.0, f1=42.0)
    # 10.05s crimson laser slice -> outro
    tr.laser_slice(10.05, amp=0.92)
    tr.sub_impact(10.12, amp=0.92, decay=0.68)
    tr.save("sfx-v1-chat.wav")


def build_delivery() -> None:
    tr = Track(11.5, seed=502)
    tr.pulse_bed(bpm=140.0, base_hz=55.0, level=0.10)
    tr.sub_impact(0.05, amp=0.70, decay=0.32)
    for k in range(10):
        tr.key_click(0.45 + k * 0.09, amp=0.28, pitch=0.95 + (k % 4) * 0.06)
    # 0.3s progress bar riser + chime
    tr.riser(2.15, dur=0.55, amp=0.40)
    tr.beep(2.72, freq=1046.5, dur=0.18, amp=0.45)
    tr.sub_impact(2.74, amp=0.85, decay=0.40)
    # 3s self-destruct countdown beeps (4.0s, 5.0s, 6.0s)
    tr.beep(4.20, freq=780.0, dur=0.08, amp=0.32)
    tr.beep(5.20, freq=880.0, dur=0.08, amp=0.38)
    tr.beep(6.20, freq=1020.0, dur=0.10, amp=0.45)
    # 7.2s SEALED stamp slam!
    tr.sub_impact(7.20, amp=0.98, decay=0.55, f0=160.0, f1=34.0)
    tr.laser_slice(7.18, amp=0.65)
    # 9.2s Outro
    tr.sub_impact(9.20, amp=0.88, decay=0.70)
    tr.save("sfx-v2-delivery.wav")


def build_slash() -> None:
    tr = Track(9.0, seed=503)
    tr.pulse_bed(bpm=144.0, base_hz=55.0, level=0.13)
    tr.sub_impact(0.05, amp=0.82, decay=0.40)
    tr.riser(1.55, dur=0.65, amp=0.46)
    # 2.2s LASER SLICE!
    tr.laser_slice(2.20, amp=0.96)
    tr.sub_impact(2.25, amp=0.92, decay=0.45)
    # 2.9s ¥3x EXPLOSION + 144 BPM kicks
    tr.sub_impact(2.90, amp=0.98, decay=0.55, f0=155.0, f1=34.0)
    for k in range(8):
        tr.sub_impact(3.32 + k * 0.416, amp=0.58 if k % 2 == 0 else 0.36, decay=0.20, f0=120.0, f1=40.0)
    # 6.6s Outro
    tr.sub_impact(6.60, amp=0.92, decay=0.75)
    tr.save("sfx-v3-slash.wav")


def build_barrage() -> None:
    tr = Track(13.0, seed=504)
    tr.pulse_bed(bpm=134.0, base_hz=55.0, level=0.09)
    tr.sub_impact(0.05, amp=0.78, decay=0.35)
    tr.sub_impact(0.35, amp=0.88, decay=0.42)
    # Barrage whoosh/pops 1.6s - 6.2s
    for k in range(11):
        tr.pop_bubble(1.70 + k * 0.41, freq=460.0 + (k % 4) * 90.0, amp=0.28)
    # 6.4s Freeze + Laser slice
    tr.laser_slice(6.40, amp=0.94)
    tr.sub_impact(6.45, amp=0.92, decay=0.50)
    # 7.2s Giant statement slam
    tr.sub_impact(7.20, amp=0.96, decay=0.55)
    tr.sub_impact(7.65, amp=0.90, decay=0.48)
    # 10.6s Outro
    tr.sub_impact(10.60, amp=0.94, decay=0.78)
    tr.save("sfx-v4-barrage.wav")


if __name__ == "__main__":
    build_chat()
    build_delivery()
    build_slash()
    build_barrage()
