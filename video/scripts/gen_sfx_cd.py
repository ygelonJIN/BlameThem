#!/usr/bin/env python3
"""Generate synchronized procedural SFX tracks for Video C (14.0s) and Video D (15.0s)."""

import math
import os
import random
import struct
import wave

SR = 44100


class Track:
    def __init__(self, duration: float, seed: int = 100) -> None:
        self.duration = duration
        self.n = int(SR * duration)
        self.l = [0.0] * self.n
        self.r = [0.0] * self.n
        self.rng = random.Random(seed)

    def add(self, idx: int, lv: float, rv: float) -> None:
        if 0 <= idx < self.n:
            self.l[idx] += lv
            self.r[idx] += rv

    def sub_impact(self, t0: float, amp: float = 0.85, decay: float = 0.42, f_start: float = 135.0, f_end: float = 36.0) -> None:
        start = int(t0 * SR)
        length = int(min(decay * 2.2, self.duration - t0) * SR)
        phase = 0.0
        for i in range(max(0, length)):
            t = i / SR
            freq = f_end + (f_start - f_end) * math.exp(-t * 24.0)
            phase += 2.0 * math.pi * freq / SR
            env = math.exp(-t / decay) * (1.0 - math.exp(-t * 400.0))
            sub = math.sin(phase) + 0.25 * math.sin(phase * 2.0)
            click = (self.rng.uniform(-1.0, 1.0) * math.exp(-t * 190.0)) * 0.42
            val = (sub * 0.85 + click) * env * amp
            self.add(start + i, val, val)

    def key_click(self, t0: float, amp: float = 0.38, pitch: float = 1.0) -> None:
        start = int(t0 * SR)
        length = int(0.045 * SR)
        for i in range(length):
            t = i / SR
            hi = math.sin(2.0 * math.pi * (2300.0 * pitch) * t) * math.exp(-t * 240.0)
            lo = math.sin(2.0 * math.pi * (340.0 * pitch) * t) * math.exp(-t * 110.0)
            noise = self.rng.uniform(-1.0, 1.0) * math.exp(-t * 280.0)
            val = (hi * 0.45 + lo * 0.55 + noise * 0.45) * amp
            self.add(start + i, val * 0.96, val * 1.04)

    def whoosh(self, t0: float, dur: float = 0.45, amp: float = 0.65) -> None:
        start = int(t0 * SR)
        length = int(dur * SR)
        lp = 0.0
        for i in range(length):
            t = i / SR
            p = t / dur
            env = math.sin(p * math.pi) ** 1.4
            alpha = 0.05 + 0.42 * math.sin(p * math.pi)
            lp += alpha * (self.rng.uniform(-1.0, 1.0) - lp)
            pan = (p - 0.5) * 0.5
            val = lp * env * amp
            self.add(start + i, val * (1.0 - pan), val * (1.0 + pan))

    def chime(self, t0: float, freq: float = 880.0, amp: float = 0.35, dur: float = 0.35) -> None:
        start = int(t0 * SR)
        length = int(dur * SR)
        for i in range(length):
            t = i / SR
            env = math.exp(-t * 9.0) * (1.0 - math.exp(-t * 300.0))
            val = (math.sin(2.0 * math.pi * freq * t) * 0.7 + math.sin(2.0 * math.pi * freq * 1.5 * t) * 0.3) * env * amp
            self.add(start + i, val, val)

    def riser(self, t0: float, dur: float = 0.65, amp: float = 0.35) -> None:
        start = int(t0 * SR)
        length = int(dur * SR)
        phase = 0.0
        for i in range(length):
            t = i / SR
            p = t / dur
            freq = 160.0 + 1200.0 * (p ** 2.1)
            phase += 2.0 * math.pi * freq / SR
            env = (p ** 1.5) * (1.0 - math.exp(-(dur - t) * 70.0))
            val = math.sin(phase) * env * amp
            self.add(start + i, val, val)

    def pulse_bed(self, bpm: float = 138.0, base_hz: float = 55.0) -> None:
        beat = 60.0 / bpm
        for i in range(self.n):
            t = i / SR
            if t > self.duration - 0.3:
                continue
            fi = min(1.0, t / 0.3)
            fo = min(1.0, max(0.0, (self.duration - 0.3 - t) / 0.8))
            throb = 0.62 + 0.38 * math.sin(2.0 * math.pi * (t / beat))
            s = (
                math.sin(2.0 * math.pi * base_hz * t) * 0.65
                + math.sin(2.0 * math.pi * base_hz * 2.0 * t) * 0.22
                + math.sin(2.0 * math.pi * base_hz * 1.5 * t) * 0.13
            )
            val = s * 0.11 * throb * fi * fo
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


def build_c() -> None:
    tr = Track(14.0, seed=101)
    tr.pulse_bed(bpm=142.0, base_hz=55.0)
    # Scene 1: Hook (0 - 2.0s)
    tr.sub_impact(0.04, amp=0.78)
    tr.sub_impact(0.38, amp=0.90)
    tr.key_click(0.95, amp=0.40, pitch=1.1)

    # Scene 2: Prompt + Code Streaming (2.0s - 5.5s)
    tr.whoosh(1.92, dur=0.35, amp=0.55)
    for k in range(14):
        tr.key_click(2.15 + k * 0.085, amp=0.28 + (k % 3) * 0.06, pitch=0.92 + (k % 5) * 0.04)
    # Code compile burst + riser
    for k in range(12):
        tr.key_click(3.55 + k * 0.095, amp=0.22, pitch=1.25 + (k % 4) * 0.08)
    tr.riser(4.65, dur=0.72, amp=0.38)
    tr.chime(5.32, freq=1046.5, amp=0.45, dur=0.4)

    # Scene 3: 3 Visual Showcases (5.5s, 7.15s, 8.85s)
    tr.sub_impact(5.50, amp=0.92, decay=0.48)
    tr.whoosh(7.05, dur=0.30, amp=0.55)
    tr.sub_impact(7.15, amp=0.88, decay=0.42)
    tr.whoosh(8.75, dur=0.30, amp=0.55)
    tr.sub_impact(8.85, amp=0.90, decay=0.44)

    # Scene 4: Outro hook (10.5s - 14.0s)
    tr.sub_impact(10.50, amp=0.95, decay=0.75)
    tr.chime(11.35, freq=784.0, amp=0.28, dur=0.5)
    tr.save("sfx-c.wav")


def build_d() -> None:
    tr = Track(15.0, seed=202)
    tr.pulse_bed(bpm=132.0, base_hz=49.0)
    # Scene 1: Hook (0 - 2.0s)
    tr.sub_impact(0.04, amp=0.80)
    tr.sub_impact(0.36, amp=0.92)
    tr.key_click(0.92, amp=0.38, pitch=0.95)

    # Scene 2: Price Comparison Chart (2.0s - 5.8s)
    tr.whoosh(1.92, dur=0.35, amp=0.55)
    tr.sub_impact(2.25, amp=0.65, decay=0.30)  # Official bar rises
    tr.whoosh(3.20, dur=0.28, amp=0.72)       # Red slash across official price
    tr.sub_impact(3.32, amp=0.85, decay=0.36)
    tr.sub_impact(3.95, amp=0.94, decay=0.50)  # Pro ¥3x pops in!
    tr.chime(4.02, freq=987.8, amp=0.40, dur=0.42)

    # Scene 3: 3 Pitfalls (5.8s, 7.8s, 9.8s)
    for t_card in (5.80, 7.80, 9.80):
        tr.whoosh(t_card - 0.10, dur=0.28, amp=0.50)
        tr.sub_impact(t_card, amp=0.90, decay=0.42)
        tr.key_click(t_card + 0.45, amp=0.32, pitch=1.15)

    # Scene 4: Outro (11.8s - 15.0s)
    tr.sub_impact(11.80, amp=0.95, decay=0.82)
    tr.chime(12.50, freq=659.25, amp=0.30, dur=0.55)
    tr.save("sfx-d.wav")


if __name__ == "__main__":
    build_c()
    build_d()
