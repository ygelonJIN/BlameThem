#!/usr/bin/env python3
"""
Synthesize dual-voice MiMo-v2.5-TTS dialogue + synced SFX + broadcast loudness mix
for 02_最狂客服_对话反转.mp4, and export exact frame-synced timeline to src/chatTimeline.json.
"""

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
TMP_DIR = "/tmp/bt_mimo_chat"
os.makedirs(TMP_DIR, exist_ok=True)
sys.path.insert(0, SCRIPT_DIR)

from mimo_tts import synthesize  # noqa: E402

FPS = 60
SR = 44100

# Voice cast:
# - Buyer: 苏打 (青年男声 — 好奇/惊讶/无奈)
# - Seller: 白桦 (低沉男声 — 极致冷漠/高冷/磁性，两字杀伤力拉满)
LINES = [
    {"id": "m0", "side": "buyer",  "voice": "苏打", "style": "忐忑、好奇、自然口语，语速略快。", "text": "在吗，这个 Pro 账号能保多久？", "gap_after": 0.24},
    {"id": "m1", "side": "seller", "voice": "白桦", "style": "极其冷漠、高冷、磁性、干脆利落。", "text": "不保。", "gap_after": 0.34},
    {"id": "m2", "side": "buyer",  "voice": "苏打", "style": "惊讶、追问、语速略快。", "text": "那封了能退款吗？", "gap_after": 0.22},
    {"id": "m3", "side": "seller", "voice": "白桦", "style": "冷漠、高冷、磁性、不带感情。", "text": "不能。", "gap_after": 0.34},
    {"id": "m4", "side": "buyer",  "voice": "苏打", "style": "无奈、急切追问。", "text": "有问题找谁售后？", "gap_after": 0.22},
    {"id": "m5", "side": "seller", "voice": "白桦", "style": "冷漠、高冷、干脆。", "text": "没人。", "gap_after": 0.34},
    {"id": "m6", "side": "buyer",  "voice": "苏打", "style": "试探、好奇、语速自然。", "text": "那我买完自己加价倒卖呢？", "gap_after": 0.24},
    {"id": "m7", "side": "seller", "voice": "白桦", "style": "慵懒、冷漠、高冷、磁性。", "text": "随便。", "gap_after": 0.40},
    {"id": "m8", "side": "buyer",  "voice": "苏打", "style": "无奈又佩服、干脆利落。", "text": "行吧，网址发我。", "gap_after": 0.36},
    {"id": "outro", "side": "outro", "voice": "白桦", "style": "深沉、磁性、凌厉、有压迫感。", "text": "懂规矩的进，玻璃心别来。", "gap_after": 0.65},
]


def get_duration(path: str) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
        text=True,
    ).strip()
    return float(out)


def trim_silence(in_path: str, out_path: str) -> float:
    # Trim leading/trailing silence cleanly and normalize sample rate to 44100 stereo wav
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error", "-i", in_path,
            "-af", "silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.05,areverse,aresample=44100",
            "-ac", "2", "-c:a", "pcm_s16le", out_path,
        ],
        check=True,
    )
    dur = get_duration(out_path)
    if dur < 0.15:
        # Fallback if aggressive trim ate a tiny word
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", in_path, "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", out_path],
            check=True,
        )
        dur = get_duration(out_path)
    return dur


def build_sfx_bed(total_dur: float, events: list, laser_t: float, out_path: str) -> None:
    n = int(SR * total_dur)
    l = [0.0] * n
    r = [0.0] * n
    rng = random.Random(707)

    def add(i: int, lv: float, rv: float) -> None:
        if 0 <= i < n:
            l[i] += lv
            r[i] += rv

    def pop_bubble(t0: float, freq: float, amp: float) -> None:
        s = int(t0 * SR)
        ln = int(0.075 * SR)
        ph = 0.0
        for i in range(ln):
            t = i / SR
            f = freq * (1.0 + 0.55 * math.exp(-t * 45.0))
            ph += 2.0 * math.pi * f / SR
            env = math.exp(-t * 44.0) * (1.0 - math.exp(-t * 500.0))
            v = math.sin(ph) * env * amp
            add(s + i, v, v)

    def sub_hit(t0: float, amp: float, decay: float = 0.35, f0: float = 130.0, f1: float = 36.0) -> None:
        s = int(t0 * SR)
        ln = int(min(decay * 2.4, total_dur - t0) * SR)
        ph = 0.0
        for i in range(max(0, ln)):
            t = i / SR
            f = f1 + (f0 - f1) * math.exp(-t * 22.0)
            ph += 2.0 * math.pi * f / SR
            env = math.exp(-t / decay) * (1.0 - math.exp(-t * 380.0))
            v = (math.sin(ph) + 0.22 * math.sin(ph * 2.0)) * env * amp
            add(s + i, v, v)

    def laser_slice(t0: float, amp: float = 0.78) -> None:
        s = int(t0 * SR)
        dur = 0.62
        ln = int(dur * SR)
        ph = 0.0
        lp = 0.0
        for i in range(ln):
            t = i / SR
            f = 1800.0 * math.exp(-t * 11.0) + 55.0
            ph += 2.0 * math.pi * f / SR
            zap = math.sin(ph) * math.exp(-t * 7.5)
            alpha = max(0.02, 0.5 * math.exp(-t * 4.8))
            lp += alpha * (rng.uniform(-1.0, 1.0) - lp)
            whoosh = lp * math.exp(-t * 4.2) * (1.0 - math.exp(-t * 120.0))
            v = (zap * 0.55 + whoosh * 0.85) * amp
            add(s + i, v, v)

    # Very subtle dark pulse bed (kept quiet so voices stay crystal clear)
    beat = 60.0 / 124.0
    for i in range(n):
        t = i / SR
        fi = min(1.0, t / 0.3)
        fo = min(1.0, max(0.0, (total_dur - 0.15 - t) / 0.7))
        throb = 0.65 + 0.35 * math.sin(2.0 * math.pi * (t / beat))
        s = math.sin(2.0 * math.pi * 55.0 * t) * 0.65 + math.sin(2.0 * math.pi * 110.0 * t) * 0.20
        v = s * 0.055 * throb * fi * fo
        add(i, v, v)

    for ev in events:
        if ev["side"] == "buyer":
            pop_bubble(max(0.0, ev["start"] - 0.04), freq=640.0, amp=0.38)
        elif ev["side"] == "seller":
            pop_bubble(max(0.0, ev["start"] - 0.04), freq=340.0, amp=0.45)
            sub_hit(ev["start"], amp=0.32, decay=0.22, f0=105.0, f1=40.0)

    laser_slice(laser_t, amp=0.80)
    sub_hit(laser_t + 0.05, amp=0.72, decay=0.65)

    frames = bytearray()
    for i in range(n):
        lv = math.tanh(l[i] * 1.1) * 0.85
        rv = math.tanh(r[i] * 1.1) * 0.85
        frames += struct.pack("<hh", int(lv * 32767), int(rv * 32767))

    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(frames)


def main() -> None:
    clips = []
    cur_t = 0.35  # Start first buyer line at 0.35s
    laser_t = 0.0

    for line in LINES:
        raw_wav = os.path.join(TMP_DIR, f"{line['id']}_raw.wav")
        trim_wav = os.path.join(TMP_DIR, f"{line['id']}.wav")
        print(f"Synthesizing [{line['voice']}] {line['text']} ...")
        synthesize(
            line["text"],
            voice=line["voice"],
            style=line["style"],
            fmt="wav",
            out=raw_wav,
        )
        dur = trim_silence(raw_wav, trim_wav)

        if line["side"] == "outro":
            # Laser slices right before outro voice!
            laser_t = cur_t
            cur_t += 0.32  # brief laser hit before outro voice starts

        clips.append({
            "id": line["id"],
            "side": line["side"],
            "text": line["text"] if line["id"] != "m8" else "……行吧，网址发我。",
            "wav": trim_wav,
            "start": round(cur_t, 3),
            "dur": round(dur, 3),
            "at": round(cur_t * FPS),
        })
        print(f"  -> start={cur_t:.2f}s dur={dur:.2f}s (frame {round(cur_t * FPS)})")
        cur_t += dur + line["gap_after"]

    total_dur = round(cur_t + 0.25, 2)
    total_frames = int(math.ceil(total_dur * FPS))
    laser_frame = round(laser_t * FPS)

    # 1. Generate synced SFX bed
    bed_wav = os.path.join(TMP_DIR, "bed.wav")
    build_sfx_bed(total_dur, clips, laser_t, bed_wav)

    # 2. Mix SFX bed + all 10 voice clips at exact ms delays + Douyin -14 LUFS loudness norm
    out_wav = os.path.join(VIDEO_DIR, "public", "sfx-v1-chat.wav")
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", bed_wav]
    for c in clips:
        cmd += ["-i", c["wav"]]

    filter_parts = ["[0:a]volume=0.85[bed]"]
    mix_inputs = ["[bed]"]
    for idx, c in enumerate(clips, start=1):
        delay_ms = int(round(c["start"] * 1000))
        # Slight boost for seller's ultra-short punchy replies
        vol = "1.22" if c["side"] in ("seller", "outro") else "1.08"
        filter_parts.append(f"[{idx}:a]adelay={delay_ms}|{delay_ms},volume={vol}[v{idx}]")
        mix_inputs.append(f"[v{idx}]")

    n_mix = len(mix_inputs)
    filter_parts.append(
        f"{''.join(mix_inputs)}amix=inputs={n_mix}:duration=first:dropout_transition=0:normalize=0,"
        f"loudnorm=I=-14:TP=-1.5:LRA=11[out]"
    )

    cmd += [
        "-filter_complex", ";".join(filter_parts),
        "-map", "[out]",
        "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
        out_wav,
    ]
    subprocess.run(cmd, check=True)
    print(f"Mixed audio -> {out_wav} ({total_dur:.2f}s, {total_frames} frames)")

    # 3. Export exact frame timeline for BlameThemChat.tsx
    timeline = {
        "durationInFrames": total_frames,
        "laserFrame": laser_frame,
        "messages": [
            {"side": c["side"], "text": c["text"], "at": c["at"]}
            for c in clips if c["side"] in ("buyer", "seller")
        ],
    }
    tl_path = os.path.join(VIDEO_DIR, "src", "chatTimeline.json")
    with open(tl_path, "w", encoding="utf-8") as f:
        json.dump(timeline, f, ensure_ascii=False, indent=2)
    print(f"Wrote timeline -> {tl_path}")


if __name__ == "__main__":
    main()
