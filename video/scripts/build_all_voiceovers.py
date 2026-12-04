#!/usr/bin/env python3
"""
Synthesize snappy (1.18x-1.20x) MiMo-v2.5-TTS voiceovers for ALL 7 videos,
mix with existing synced SFX beds (auto-ducked + -14 LUFS broadcast loudness),
and update chatTimeline.json for 02_最狂客服_对话反转.mp4.
"""

import json
import math
import os
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_DIR = os.path.dirname(SCRIPT_DIR)
PUB_DIR = os.path.join(VIDEO_DIR, "public")
TMP_DIR = "/tmp/bt_mimo_all"
os.makedirs(TMP_DIR, exist_ok=True)
sys.path.insert(0, SCRIPT_DIR)

from mimo_tts import synthesize  # noqa: E402
from build_chat_audio import build_sfx_bed  # noqa: E402

FPS = 60


def get_dur(path: str) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
        text=True,
    ).strip()
    return float(out)


def prep_voice(text: str, voice: str, style: str, tag: str, tempo: float = 1.18) -> tuple[str, float]:
    raw_wav = os.path.join(TMP_DIR, f"{tag}_raw.wav")
    out_wav = os.path.join(TMP_DIR, f"{tag}.wav")
    if not os.path.exists(raw_wav):
        print(f"  [TTS] {tag} ({voice}): {text}")
        synthesize(text, voice=voice, style=style, fmt="wav", out=raw_wav)
    else:
        print(f"  [CACHE] {tag} ({voice}): {text}")

    # Trim silence + speed up cleanly via atempo + 44.1k stereo PCM
    af = (
        f"silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02,"
        f"areverse,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.04,areverse,"
        f"atempo={tempo:.2f},aresample=44100"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", raw_wav, "-af", af, "-ac", "2", "-c:a", "pcm_s16le", out_wav],
        check=True,
    )
    dur = get_dur(out_wav)
    if dur < 0.14:
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", raw_wav, "-af", f"atempo={tempo:.2f},aresample=44100", "-ac", "2", "-c:a", "pcm_s16le", out_wav],
            check=True,
        )
        dur = get_dur(out_wav)
    return out_wav, dur


def mix_onto_bed(bed_wav: str, clips: list[tuple[float, str, float]], out_wav: str, bed_vol: float = 0.42) -> None:
    """Mix voice clips at exact start seconds onto an existing SFX bed with -14 LUFS loudnorm."""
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
    cmd += ["-filter_complex", ";".join(filters), "-map", "[out]", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", out_wav]
    subprocess.run(cmd, check=True)
    print(f"  => Mixed {out_wav}")


def backup_bed(name: str) -> str:
    """Keep pristine original SFX bed in /tmp so re-runs never double-mix voices."""
    src = os.path.join(PUB_DIR, name)
    bak = os.path.join(TMP_DIR, f"orig_{name}")
    if not os.path.exists(bak) and os.path.exists(src):
        subprocess.run(["cp", src, bak], check=True)
    return bak


def build_01_hook() -> None:
    print("\n=== 01 猎奇封条_后果自负 ===")
    bed = backup_bed("sfx.wav")
    lines = [
        (0.10, "白桦", "深沉、高冷、磁性、干练。", "全网最狂的个人网站，进门先逼你手打四个字。", 1.15),
        (5.25, "白桦", "冷漠、凌厉、磁性。", "买了，发了，概不负责。", 1.20),
        (7.40, "白桦", "冷漠、干脆。", "绝不退款。", 1.22),
        (8.20, "白桦", "冷漠、干脆。", "绝无售后。", 1.22),
        (9.00, "白桦", "冷漠、凌厉。", "后果自负。", 1.22),
        (9.80, "白桦", "慵懒、冷漠。", "随意倒卖。", 1.22),
        (10.65, "白桦", "深沉、磁性、凌厉。", "懂规矩的进，玻璃心别来。", 1.22),
    ]
    clips = []
    for i, (t, v, st, txt, vol) in enumerate(lines):
        w, _ = prep_voice(txt, v, st, f"v01_{i}", tempo=1.22)
        clips.append((t, w, vol))
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx.wav"), bed_vol=0.45)


def build_02_chat_fast() -> None:
    print("\n=== 02 最狂客服_对话反转 (加速紧凑版) ===")
    # Reuse already-synthesized raw clips from /tmp/bt_mimo_chat if present!
    prev_dir = "/tmp/bt_mimo_chat"
    spec = [
        ("m0", "buyer",  "苏打", "忐忑、好奇、自然口语，语速略快。", "在吗，这个 Pro 账号能保多久？", 0.14),
        ("m1", "seller", "白桦", "极其冷漠、高冷、磁性、干脆利落。", "不保。", 0.22),
        ("m2", "buyer",  "苏打", "惊讶、追问、语速略快。", "那封了能退款吗？", 0.14),
        ("m3", "seller", "白桦", "冷漠、高冷、磁性、不带感情。", "不能。", 0.22),
        ("m4", "buyer",  "苏打", "无奈、急切追问。", "有问题找谁售后？", 0.14),
        ("m5", "seller", "白桦", "冷漠、高冷、干脆。", "没人。", 0.22),
        ("m6", "buyer",  "苏打", "试探、好奇、语速自然。", "那我买完自己加价倒卖呢？", 0.14),
        ("m7", "seller", "白桦", "慵懒、冷漠、高冷、磁性。", "随便。", 0.26),
        ("m8", "buyer",  "苏打", "无奈又佩服、干脆利落。", "行吧，网址发我。", 0.24),
        ("outro", "outro", "白桦", "深沉、磁性、凌厉、有压迫感。", "懂规矩的进，玻璃心别来。", 0.45),
    ]
    clips_meta = []
    cur_t = 0.25
    laser_t = 0.0
    for cid, side, v, st, txt, gap in spec:
        prev_raw = os.path.join(prev_dir, f"{cid}_raw.wav")
        target_raw = os.path.join(TMP_DIR, f"v02_{cid}_raw.wav")
        if os.path.exists(prev_raw) and not os.path.exists(target_raw):
            subprocess.run(["cp", prev_raw, target_raw], check=True)
        w, dur = prep_voice(txt, v, st, f"v02_{cid}", tempo=1.22)
        if side == "outro":
            laser_t = cur_t
            cur_t += 0.26
        clips_meta.append({
            "id": cid,
            "side": side,
            "text": "……行吧，网址发我。" if cid == "m8" else txt,
            "wav": w,
            "start": round(cur_t, 3),
            "at": round(cur_t * FPS),
        })
        cur_t += dur + gap

    total_dur = round(cur_t + 0.20, 2)
    total_frames = int(math.ceil(total_dur * FPS))
    laser_frame = round(laser_t * FPS)

    bed_wav = os.path.join(TMP_DIR, "v02_bed.wav")
    build_sfx_bed(total_dur, clips_meta, laser_t, bed_wav)
    mix_clips = [(c["start"], c["wav"], 1.24 if c["side"] in ("seller", "outro") else 1.10) for c in clips_meta]
    mix_onto_bed(bed_wav, mix_clips, os.path.join(PUB_DIR, "sfx-v1-chat.wav"), bed_vol=0.80)

    tl_path = os.path.join(VIDEO_DIR, "src", "chatTimeline.json")
    with open(tl_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "durationInFrames": total_frames,
                "laserFrame": laser_frame,
                "messages": [{"side": c["side"], "text": c["text"], "at": c["at"]} for c in clips_meta if c["side"] in ("buyer", "seller")],
            },
            f,
            ensure_ascii=False,
            indent=2,
        )
    print(f"  => Updated {tl_path} ({total_dur:.2f}s, {total_frames} frames)")


def build_03_delivery() -> None:
    print("\n=== 03 全自动秒发_阅后即焚 ===")
    bed = backup_bed("sfx-v2-delivery.wav")
    lines = [
        (0.15, "白桦", "干练、磁性、冷漠、语速偏快。", "下单，零点三秒自动解密发货。", 1.18),
        (2.85, "白桦", "干练、清晰、语速偏快。", "账密、辅邮、二步验证一次给齐，全站仅展示一次。", 1.18),
        (7.20, "白桦", "冷漠、凌厉、磁性。", "关闭即永久封存，概不补发。", 1.22),
        (9.25, "白桦", "深沉、磁性、干练。", "全自动秒发，不废话，不扯皮。", 1.22),
    ]
    clips = []
    for i, (t, v, st, txt, vol) in enumerate(lines):
        w, _ = prep_voice(txt, v, st, f"v03_{i}", tempo=1.20)
        clips.append((t, w, vol))
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v2-delivery.wav"), bed_vol=0.45)


def build_04_slash() -> None:
    print("\n=== 04 9秒激光斩价_39元 ===")
    bed = backup_bed("sfx-v3-slash.wav")
    lines = [
        (0.10, "白桦", "干练、略带不屑、磁性。", "官方三个月四百三十五？", 1.18),
        (2.65, "白桦", "凌厉、兴奋、有冲击力。", "直接砍到三十九！", 1.25),
        (4.35, "白桦", "干练、磁性、语速偏快。", "顶级模型全套可用。", 1.18),
        (6.65, "白桦", "冷漠、干练、磁性。", "现货秒发，随意倒卖。", 1.22),
    ]
    clips = []
    for i, (t, v, st, txt, vol) in enumerate(lines):
        w, _ = prep_voice(txt, v, st, f"v04_{i}", tempo=1.22)
        clips.append((t, w, vol))
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v3-slash.wav"), bed_vol=0.48)


def build_05_barrage() -> None:
    print("\n=== 05 自黑弹幕墙_丑话说前头 ===")
    bed = backup_bed("sfx-v4-barrage.wav")
    lines = [
        (0.10, "冰糖", "俏皮、惊讶、语速偏快。", "把网友骂我的话全做进了官网！", 1.16),
        (2.35, "冰糖", "活泼、吐槽、自然口语。", "绝不退款、绝无售后、居然还鼓励加价倒卖？", 1.15),
        (6.85, "白桦", "冷漠、深沉、凌厉、磁性。", "丑话说前头，省得以后扯皮。", 1.24),
        (10.65, "白桦", "深沉、高冷、磁性。", "懂规矩的进，玻璃心别来。", 1.24),
    ]
    clips = []
    for i, (t, v, st, txt, vol) in enumerate(lines):
        w, _ = prep_voice(txt, v, st, f"v05_{i}", tempo=1.20)
        clips.append((t, w, vol))
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-v4-barrage.wav"), bed_vol=0.45)


def build_06_tour() -> None:
    print("\n=== 06 主站5页_全流程一镜到底 ===")
    bed = backup_bed("sfx-tour.wav")
    lines = [
        (0.40, "白桦", "深沉、磁性、干练。", "手打后果自负，切开封条。", 1.18),
        (2.80, "白桦", "磁性、干练、语速偏快。", "纯代码搓的五页黑红工业风。", 1.18),
        (5.70, "白桦", "冷漠、凌厉、磁性。", "绝不退款，绝无售后，后果自负，随意倒卖。", 1.22),
        (10.60, "白桦", "干练、严肃。", "八条交易条款，没有商量余地。", 1.18),
        (14.80, "白桦", "干练、磁性。", "现货全自动秒发，三十九直接带走。", 1.20),
        (17.10, "白桦", "深沉、高冷、磁性。", "交易终止，懂规矩的进。", 1.22),
    ]
    clips = []
    for i, (t, v, st, txt, vol) in enumerate(lines):
        w, _ = prep_voice(txt, v, st, f"v06_{i}", tempo=1.20)
        clips.append((t, w, vol))
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-tour.wav"), bed_vol=0.42)


def build_07_guide() -> None:
    print("\n=== 07 Google账号使用教程_防风控 ===")
    bed = backup_bed("sfx-guide.wav")
    lines = [
        (0.50, "茉莉", "清亮、干练、专业口播，语速偏快。", "拿到新账号别乱改，四步防风控教程记住。", 1.16),
        (3.45, "茉莉", "清晰、干练、语速偏快。", "第一步，复制密钥生成六位验证码直接登录。", 1.16),
        (6.75, "茉莉", "清晰、干练、专业口播，语速偏快。", "第二步，显示Free用不了模型，就扫码自拍过年龄认证，全程免费，两分钟刷新额度。", 1.18),
        (11.80, "茉莉", "严肃、清晰、干练、语速偏快。", "第三步，立刻换自己的验证器，七天内严禁改密码，顺手清掉邮件转发。", 1.18),
        (16.95, "茉莉", "清晰、干练、语速偏快。", "第四步，稳用满七天后再绑手机、踢设备，最后一步才改密码。", 1.18),
    ]
    clips = []
    for i, (t, v, st, txt, vol) in enumerate(lines):
        w, _ = prep_voice(txt, v, st, f"v07v2_{i}", tempo=1.20)
        clips.append((t, w, vol))
    mix_onto_bed(bed, clips, os.path.join(PUB_DIR, "sfx-guide.wav"), bed_vol=0.40)


def main() -> None:
    build_01_hook()
    build_02_chat_fast()
    build_03_delivery()
    build_04_slash()
    build_05_barrage()
    build_06_tour()
    build_07_guide()
    print("\nALL 7 VOICED AUDIO TRACKS READY!")


if __name__ == "__main__":
    main()
