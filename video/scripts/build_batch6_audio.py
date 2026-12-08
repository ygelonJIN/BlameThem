#!/usr/bin/env python3
"""
Batch 6 (Script-first high-contrast narrative shorts: 28, 29, 30)
  28_账号死因_法医解剖报告 -> public/sfx-v26-autopsy.wav   (白桦)
  29_嘴硬老板_凌晨三点提交 -> public/sfx-v27-gitlog.wav    (白桦)
  30_反向拿捏_39元真香反转 -> public/sfx-v28-reverse.wav   (冰糖)
Outputs exact 60fps timelines -> src/batch6Timelines.json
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

    # -------------------------------------------------------------------------
    # 29: 嘴硬老板的凌晨三点提交记录 (口嫌体正直 · 白桦)
    # -------------------------------------------------------------------------
    print("\n--- 29: 嘴硬老板凌晨三点提交 ---")
    g1, gt1 = prep_voice("全网最狂的店，首页写死绝无售后、后果自负。", "白桦", "冷漠、高冷、利落", "s29_1", 1.28)
    g2, gt2 = prep_voice("结果扒开他凌晨三点的提交记录。", "白桦", "低沉、神秘、反转感", "s29_2", 1.28)
    g3, gt3 = prep_voice("一点写两千字绑定教程，两点加冷门区自救攻略，三点还给单号加了一键复制。", "白桦", "语速快、憋笑反差感、清脆", "s29_3", 1.30)
    g4, gt4 = prep_voice("嘴上说爱用不用，真懒得看，加二十他直接帮你登。", "白桦", "冷漠、收尾有力", "s29_4", 1.26)

    gt_1 = 0.08
    gt_2 = gt_1 + gt1 + 0.14
    gt_3 = gt_2 + gt2 + 0.16
    gt_4 = gt_3 + gt3 + 0.18
    g_end = gt_4 + gt4 + 0.30
    gtot = g_end + 1.10

    buf = make_buf(gtot)
    add_stamp_slam(buf, 0.05, 0.78)
    add_stamp_slam(buf, gt_1 + gt1 * 0.55, 0.72)
    # Glitch tear into git terminal at gt_2
    add_noise(buf, gt_2 - 0.08, 0.24, 0.60, 0.50, 0.08, 291)
    add_tone(buf, gt_2 - 0.05, 0.18, 1600, 220, 0.45, "saw", decay=4.5)
    # Rapid mechanical typing & commit pop-ins during gt_3
    add_typing_burst(buf, gt_3, 18, 0.075, 0.28)
    for k in range(4):
        add_pop(buf, gt_3 + k * (gt3 / 4.2), 620 + k * 110, 0.48)
    add_stamp_slam(buf, gt_4, 0.80)

    mix_track("29", buf, [(g1, gt_1), (g2, gt_2), (g3, gt_3), (g4, gt_4)], gtot, "sfx-v27-gitlog.wav")
    timelines["gitlog"] = {
        "durationInFrames": f(gtot),
        "tearAt": f(gt_2),
        "commitsAt": f(gt_3),
        "commitStep": f(gt3 / 4.1),
        "punchAt": f(gt_4),
        "endStart": f(g_end),
    }

    # -------------------------------------------------------------------------
    # 30: 被离谱网站反向拿捏 (第一人称暴躁吐槽 -> 真香软化 · 冰糖)
    # -------------------------------------------------------------------------
    print("\n--- 30: 被离谱网站反向拿捏 ---")
    r1, rt1 = prep_voice("我就想拿个成品号，这网站居然先逼我手打后果自负？", "冰糖", "惊讶、吐槽、活泼语速快", "s30_1", 1.28)
    r2, rt2 = prep_voice("点进去自助卖空，旁边写着人工九九九，还警告我急单勿拍！", "冰糖", "无语、暴躁吐槽、语速快", "s30_2", 1.28)
    r3, rt3 = prep_voice("我正想骂什么破店这么狂，点开教程比官方文档还细，价格只要三十九。", "冰糖", "突然惊讶、转折、语气缓和", "s30_3", 1.26)
    r4, rt4 = prep_voice("行吧老板，单号发你了，你慢慢做。", "冰糖", "服气、乖巧搞笑、真香", "s30_4", 1.20)

    rt_1 = 0.08
    rt_2 = rt_1 + rt1 + 0.14
    rt_3 = rt_2 + rt2 + 0.14
    rt_4 = rt_3 + rt3 + 0.24  # 0.24s comedic pause before真香!
    r_end = rt_4 + rt4 + 0.30
    rtot = r_end + 1.10

    buf = make_buf(rtot)
    # Typing "后果自负" clicks
    add_typing_burst(buf, 0.25, 8, 0.085, 0.32)
    # Swipe + alert warning ding at rt_2
    add_noise(buf, rt_2 - 0.10, 0.18, 0.42, 0.12, 0.40, 301)
    add_tone(buf, rt_2 + 0.35, 0.12, 780, 520, 0.46, "square", decay=6.5)
    # Scroll whoosh + ¥39 sparkle chord at rt_3
    add_noise(buf, rt_3, 0.22, 0.38, 0.10, 0.35, 302)
    for freq in (523.25, 659.25, 783.99):
        add_tone(buf, rt_3 + rt3 - 0.45, 0.55, freq, freq, 0.20, "sine", decay=3.8)
    # Order sent message pop at rt_4
    add_pop(buf, rt_4 + 0.15, 880, 0.52)

    mix_track("30", buf, [(r1, rt_1), (r2, rt_2), (r3, rt_3), (r4, rt_4)], rtot, "sfx-v28-reverse.wav")
    timelines["reverse"] = {
        "durationInFrames": f(rtot),
        "s2At": f(rt_2),
        "s3At": f(rt_3),
        "priceAt": f(rt_3 + rt3 - 0.55),
        "s4At": f(rt_4),
        "endStart": f(r_end),
    }

    tl_path = os.path.join(SRC_DIR, "batch6Timelines.json")
    with open(tl_path, "w", encoding="utf-8") as fp:
        json.dump(timelines, fp, indent=2, ensure_ascii=False)
    print(f"\n[ALL 3 NARRATIVE AUDIO DONE] -> {tl_path}")
    print(json.dumps(timelines, indent=2))


if __name__ == "__main__":
    main()
