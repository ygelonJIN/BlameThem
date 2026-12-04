#!/usr/bin/env python3
"""Generate synced procedural SFX for frontend-tour.mp4 (22.5s) and frontend-guide.mp4 (16.5s)."""

import math
import os
import random
import struct
import wave

SR = 44100


class Track:
    def __init__(self, duration: float, seed: int = 300) -> None:
        self.duration = duration
        self.n = int(SR * duration)
        self.l = [0.0] * self.n
        self.r = [0.0] * self.n
        self.rng = random.Random(seed)

    def add(self, idx: int, lv: float, rv: float) -> None:
        if 0 <= idx < self.n:
            self.l[idx] += lv
            self.r[idx] += rv

    def sub_impact(self, t0: float, amp: float = 0.85, decay: float = 0.45, f0: float = 135.0, f1: float = 36.0) -> None:
        start = int(t0 * SR)
        length = int(min(decay * 2.4, self.duration - t0) * SR)
        phase = 0.0
        for i in range(max(0, length)):
            t = i / SR
            freq = f1 + (f0 - f1) * math.exp(-t * 22.0)
            phase += 2.0 * math.pi * freq / SR
            env = math.exp(-t / decay) * (1.0 - math.exp(-t * 360.0))
            sub = math.sin(phase) + 0.24 * math.sin(phase * 2.0)
            click = (self.rng.uniform(-1.0, 1.0) * math.exp(-t * 180.0)) * 0.35
            val = (sub * 0.85 + click) * env * amp
            self.add(start + i, val, val)

    def key_click(self, t0: float, amp: float = 0.48, pitch: float = 1.0) -> None:
        start = int(t0 * SR)
        length = int(0.05 * SR)
        for i in range(length):
            t = i / SR
            hi = math.sin(2.0 * math.pi * (2350.0 * pitch) * t) * math.exp(-t * 230.0)
            lo = math.sin(2.0 * math.pi * (330.0 * pitch) * t) * math.exp(-t * 105.0)
            noise = self.rng.uniform(-1.0, 1.0) * math.exp(-t * 260.0)
            val = (hi * 0.45 + lo * 0.55 + noise * 0.45) * amp
            self.add(start + i, val * 0.96, val * 1.04)

    def laser_slice(self, t0: float, amp: float = 0.88) -> None:
        start = int(t0 * SR)
        dur = 0.65
        length = int(dur * SR)
        phase = 0.0
        lp = 0.0
        for i in range(length):
            t = i / SR
            freq = 1750.0 * math.exp(-t * 11.0) + 55.0
            phase += 2.0 * math.pi * freq / SR
            zap = math.sin(phase) * math.exp(-t * 7.5)
            alpha = max(0.02, 0.52 * math.exp(-t * 4.8))
            lp += alpha * (self.rng.uniform(-1.0, 1.0) - lp)
            whoosh = lp * math.exp(-t * 4.2) * (1.0 - math.exp(-t * 120.0))
            pan = math.sin(min(1.0, t / 0.25) * math.pi) * 0.35
            val = (zap * 0.58 + whoosh * 0.88) * amp
            self.add(start + i, val * (1.0 - pan), val * (1.0 + pan))

    def whoosh(self, t0: float, dur: float = 0.45, amp: float = 0.55) -> None:
        start = int(t0 * SR)
        length = int(dur * SR)
        lp = 0.0
        for i in range(length):
            t = i / SR
            p = t / dur
            env = math.sin(p * math.pi) ** 1.4
            alpha = 0.04 + 0.38 * math.sin(p * math.pi)
            lp += alpha * (self.rng.uniform(-1.0, 1.0) - lp)
            val = lp * env * amp
            self.add(start + i, val, val)

    def drone(self, base_hz: float = 55.0, bpm: float = 124.0) -> None:
        beat = 60.0 / bpm
        for i in range(self.n):
            t = i / SR
            if t > self.duration - 0.2:
                continue
            fi = min(1.0, t / 0.35)
            fo = min(1.0, max(0.0, (self.duration - 0.2 - t) / 1.1))
            pulse = 0.65 + 0.35 * math.sin(2.0 * math.pi * (t / beat))
            s = (
                math.sin(2.0 * math.pi * base_hz * t) * 0.65
                + math.sin(2.0 * math.pi * base_hz * 2.0 * t) * 0.22
                + math.sin(2.0 * math.pi * base_hz * 1.5 * t) * 0.13
            )
            val = s * 0.11 * pulse * fi * fo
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


def build_tour() -> None:
    tr = Track(22.5, seed=401)
    tr.drone(base_hz=55.0, bpm=124.0)
    # Typing "后 果 自 负"
    tr.key_click(0.60, amp=0.52, pitch=0.96)
    tr.key_click(0.88, amp=0.55, pitch=1.02)
    tr.key_click(1.16, amp=0.52, pitch=0.98)
    tr.key_click(1.44, amp=0.58, pitch=1.06)
    # 1.9s-2.0s submit -> laser slice!
    tr.key_click(1.90, amp=0.65, pitch=0.68)
    tr.laser_slice(1.96, amp=0.92)
    tr.sub_impact(2.22, amp=0.90, decay=0.55)
    # 5.0s Slide 2 (Manifesto)
    tr.whoosh(4.95, dur=0.45, amp=0.60)
    tr.sub_impact(5.05, amp=0.75, decay=0.42)
    # 10.35s Slide 3 (Terms) + scroll ticks through 01..08
    tr.whoosh(10.30, dur=0.45, amp=0.60)
    tr.sub_impact(10.40, amp=0.75, decay=0.40)
    for k in range(7):
        tr.key_click(11.4 + k * 0.42, amp=0.22, pitch=1.05 + k * 0.04)
    # 14.7s Slide 4 (Stock)
    tr.whoosh(14.65, dur=0.45, amp=0.60)
    tr.sub_impact(14.75, amp=0.80, decay=0.45)
    # 17.3s Slide 5 (Finale X matrix — 5 second hold!)
    tr.whoosh(17.22, dur=0.45, amp=0.68)
    tr.sub_impact(17.32, amp=0.95, decay=1.25)
    tr.save("sfx-tour.wav")


def build_guide() -> None:
    tr = Track(22.0, seed=402)
    tr.drone(base_hz=49.0, bpm=118.0)
    # 0.75s open guide modal
    tr.whoosh(0.72, dur=0.35, amp=0.55)
    tr.sub_impact(0.80, amp=0.72, decay=0.40)
    # 6.55s Tab 02 (年龄认证)
    tr.key_click(6.55, amp=0.55, pitch=0.95)
    tr.whoosh(6.57, dur=0.32, amp=0.50)
    tr.sub_impact(6.62, amp=0.82, decay=0.45)
    # 11.60s Tab 03 (必守红线)
    tr.key_click(11.60, amp=0.55, pitch=1.02)
    tr.whoosh(11.62, dur=0.32, amp=0.50)
    tr.sub_impact(11.68, amp=0.82, decay=0.45)
    # 16.75s Tab 04 (7天后加固)
    tr.key_click(16.75, amp=0.55, pitch=1.10)
    tr.whoosh(16.77, dur=0.32, amp=0.50)
    tr.sub_impact(16.82, amp=0.82, decay=0.50)
    tr.save("sfx-guide.wav")


if __name__ == "__main__":
    build_tour()
    build_guide()
