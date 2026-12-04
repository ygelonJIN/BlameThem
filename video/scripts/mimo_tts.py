#!/usr/bin/env python3
"""MiMo TTS 独立客户端（零依赖，只靠标准库）。

给任何 agent / 任何项目直接用，不需要本仓库的其他东西。

用法（命令行）：
    python3 mimo_tts.py "要念的文字" -o out.mp3
    python3 mimo_tts.py "要念的文字" -o out.mp3 --voice 茉莉
    python3 mimo_tts.py -f 稿子.txt -o out.mp3 --voice Mia --format wav
    python3 mimo_tts.py "复刻这句" -o out.mp3 --clone 参考音.mp3
    python3 mimo_tts.py "设计音色念这句" -o out.mp3 --design "低沉温和的男声，语速偏慢"
    python3 mimo_tts.py --list-voices
    python3 mimo_tts.py --selftest

用法（当库）：
    from mimo_tts import synthesize
    audio = synthesize("要念的文字", voice="茉莉")      # -> mp3 bytes
    synthesize("要念的文字", out="out.mp3")             # 顺手落盘

Key 读取顺序：环境变量 MIMO_API_KEY → shell rc（~/.zshrc 等）→ 当前目录 .env
出错不会打印 Key；只报「哪个文件读到」。
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_BASE_URL = "https://api.xiaomimimo.com/v1"

# Base 地址可选项：key -> URL。也接受直接传 URL。
BASE_URLS = {
    "default": DEFAULT_BASE_URL,
    "cn": "https://token-plan-cn.xiaomimimo.com/v1",
    "sgp": "https://token-plan-sgp.xiaomimimo.com/v1",
    "ams": "https://token-plan-ams.xiaomimimo.com/v1",
    "默认": DEFAULT_BASE_URL,
    "默认（按量付费）": DEFAULT_BASE_URL,
    "Token Plan - 中国": "https://token-plan-cn.xiaomimimo.com/v1",
    "Token Plan - 新加坡": "https://token-plan-sgp.xiaomimimo.com/v1",
    "Token Plan - 欧洲": "https://token-plan-ams.xiaomimimo.com/v1",
    "api": DEFAULT_BASE_URL,
}

# 服务端直接返回的可用预置音色
VOICES = ["mimo_default", "冰糖", "茉莉", "苏打", "白桦", "Mia", "Chloe", "Milo", "Dean"]

# 只支持这四种
FORMATS = ["mp3", "wav", "pcm", "pcm16"]

MODEL_PRESET = "mimo-v2.5-tts"            # 预置音色
MODEL_CLONE = "mimo-v2.5-tts-voiceclone"  # 参考音频复刻音色
MODEL_DESIGN = "mimo-v2.5-tts-voicedesign"  # 用文字描述现场设计音色

DEFAULT_STYLE = "自然、清晰、适合中文口播的语气。"

RC_FILES = [
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".bashrc",
    ".bash_profile",
    ".profile",
]


class MimoError(RuntimeError):
    """带退出码的失败：缺 Key / 鉴权 / 参数 / 网络。"""

    def __init__(self, message: str, exit_code: int = 1):
        super().__init__(message)
        self.exit_code = exit_code


def resolve_base_url(value: str | None) -> str:
    text = str(value or "").strip()
    if not text:
        return DEFAULT_BASE_URL
    return BASE_URLS.get(text, text)


def _key_from_file(path: Path, name: str = "MIMO_API_KEY") -> str:
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return ""
    pattern = re.compile(r"^\s*(?:export\s+)?" + re.escape(name) + r"\s*=\s*['\"]?([^'\"\n#]+)", re.M)
    match = pattern.search(text)
    if not match:
        return ""
    value = match.group(1).strip()
    if not value or value.startswith("$"):
        return ""
    return value


def resolve_api_key(explicit: str | None = None) -> str:
    """环境变量 → shell rc → 当前目录 .env，只返回 Key，不打印。"""
    key = str(explicit or "").strip()
    if key:
        return key
    key = os.environ.get("MIMO_API_KEY", "").strip()
    if key:
        return key
    home = Path.home()
    for name in RC_FILES:
        key = _key_from_file(home / name)
        if key:
            print("MIMO_API_KEY 来自 ~/%s（内容不打印）" % name, file=sys.stderr)
            return key
    for env_file in (Path.cwd() / ".env", Path.cwd() / "桌面端" / ".env"):
        key = _key_from_file(env_file)
        if key:
            print("MIMO_API_KEY 来自 %s（内容不打印）" % env_file, file=sys.stderr)
            return key
    raise MimoError(
        "缺少 MIMO_API_KEY：export MIMO_API_KEY=... 后重试（也可以放进 .env 或 shell rc）",
        exit_code=2,
    )


def _reference_data_url(path: str | Path) -> str:
    raw = Path(path).read_bytes()
    if len(raw) < 1000:
        raise MimoError("参考音频太短，至少给几秒钟清晰的人声", exit_code=4)
    suffix = Path(path).suffix.lower().lstrip(".")
    mime = {"mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4", "ogg": "audio/ogg"}.get(suffix, "audio/mpeg")
    return "data:%s;base64,%s" % (mime, base64.b64encode(raw).decode())


def build_payload(
    text: str,
    voice: str = "mimo_default",
    model: str | None = None,
    style: str | None = None,
    fmt: str = "mp3",
    design: str | None = None,
    ref_audio: str | Path | None = None,
) -> dict:
    """拼请求体。三种模型走三套 audio 字段，别混。"""
    text = str(text or "").strip()
    if not text:
        raise MimoError("要念的文字是空的", exit_code=4)
    fmt = str(fmt or "mp3").strip().lower()
    if fmt not in FORMATS:
        raise MimoError("不支持的格式 %s，只能是 %s" % (fmt, "/".join(FORMATS)), exit_code=4)

    style_text = str(style or "").strip() or DEFAULT_STYLE

    if ref_audio:
        # 复刻：audio.voice 必须是参考音频的 data URL，模型固定为 clone
        chosen_model = model or MODEL_CLONE
        audio = {"format": fmt, "voice": _reference_data_url(ref_audio)}
    elif design:
        # 设计：不要 audio.voice，音色描述写在第一条 user 消息里
        chosen_model = model or MODEL_DESIGN
        style_text = str(design).strip()
        audio = {"format": fmt}
    else:
        chosen_model = model or MODEL_PRESET
        voice = str(voice or "mimo_default").strip() or "mimo_default"
        if voice not in VOICES:
            raise MimoError(
                "未知音色 %s；可用：%s" % (voice, ", ".join(VOICES)), exit_code=4
            )
        audio = {"format": fmt, "voice": voice}

    return {
        "model": chosen_model,
        "messages": [
            {"role": "user", "content": style_text},
            {"role": "assistant", "content": text},
        ],
        "audio": audio,
        "stream": False,
    }


def synthesize(
    text: str,
    out: str | Path | None = None,
    voice: str = "mimo_default",
    model: str | None = None,
    style: str | None = None,
    fmt: str = "mp3",
    base_url: str | None = None,
    api_key: str | None = None,
    design: str | None = None,
    ref_audio: str | Path | None = None,
    timeout: int = 300,
) -> bytes:
    """把文字合成为音频字节；给 out 就顺手写盘。返回 bytes。"""
    key = resolve_api_key(api_key)
    endpoint = resolve_base_url(base_url).rstrip("/") + "/chat/completions"
    payload = build_payload(text, voice=voice, model=model, style=style, fmt=fmt, design=design, ref_audio=ref_audio)

    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": "Bearer " + key,
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "ignore")[:400]
        if exc.code in (401, 403):
            raise MimoError(
                "鉴权失败（HTTP %d）：Key 与 Base 地址要对得上，%s\n%s" % (exc.code, endpoint, detail),
                exit_code=3,
            ) from exc
        if exc.code == 400:
            raise MimoError("参数错误（HTTP 400）：%s" % detail, exit_code=4) from exc
        if exc.code == 429:
            raise MimoError("限流（HTTP 429）：降并发或等一下再试\n%s" % detail, exit_code=5) from exc
        raise MimoError("请求失败（HTTP %d）：%s" % (exc.code, detail), exit_code=1) from exc
    except urllib.error.URLError as exc:
        raise MimoError("网络失败：%s（Base=%s）" % (exc.reason, endpoint), exit_code=1) from exc
    except TimeoutError as exc:
        raise MimoError("超时：文本太长就分段合成", exit_code=1) from exc

    try:
        data = json.loads(body)
    except Exception as exc:
        raise MimoError("响应不是 JSON：%s" % body[:200], exit_code=1) from exc

    if isinstance(data.get("error"), dict):
        raise MimoError("接口报错：%s" % json.dumps(data["error"], ensure_ascii=False)[:300], exit_code=4)

    try:
        audio_b64 = data["choices"][0]["message"]["audio"]["data"]
    except Exception as exc:
        raise MimoError("响应里没有 choices[0].message.audio.data：%s" % body[:300], exit_code=1) from exc

    audio = base64.b64decode(audio_b64)
    if len(audio) < 500:
        raise MimoError("返回的音频太短（%d 字节），当成失败处理" % len(audio), exit_code=1)

    if out:
        path = Path(out)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(audio)
    return audio


def _selftest() -> int:
    print("音色：", ", ".join(VOICES))
    print("格式：", ", ".join(FORMATS))
    print("Base：", DEFAULT_BASE_URL)
    audio = synthesize("这是一次自检，用默认音色念一句话。")
    print("默认音色 OK：%d 字节" % len(audio))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="MiMo TTS 独立客户端")
    parser.add_argument("text", nargs="?", help="要念的文字；也可以用 -f 读文件")
    parser.add_argument("-f", "--file", help="从文本文件读稿子")
    parser.add_argument("-o", "--out", help="输出音频路径，默认 out.mp3")
    parser.add_argument("--voice", default="mimo_default", help="预置音色，默认 mimo_default")
    parser.add_argument("--model", help="模型名，默认按模式自动选")
    parser.add_argument("--format", default="mp3", choices=FORMATS, help="音频格式，默认 mp3")
    parser.add_argument("--style", help="语气描述，写在第一条消息里")
    parser.add_argument("--design", help="用文字设计音色（走 voicedesign 模型）")
    parser.add_argument("--clone", dest="ref_audio", help="参考音频路径（走 voiceclone 模型）")
    parser.add_argument("--base-url", help="Base 地址或别名：default/cn/sgp/ams，默认 default")
    parser.add_argument("--api-key", help="临时传入 Key（默认读环境变量）")
    parser.add_argument("--list-voices", action="store_true", help="列出可用音色")
    parser.add_argument("--selftest", action="store_true", help="跑一次真实调用确认可用")
    args = parser.parse_args(argv)

    if args.list_voices:
        print("\n".join(VOICES))
        return 0
    if args.selftest:
        try:
            return _selftest()
        except MimoError as exc:
            print("自检失败：%s" % exc, file=sys.stderr)
            return exc.exit_code

    text = args.text
    if args.file:
        text = Path(args.file).read_text(encoding="utf-8")
    if not text:
        parser.error("给文字，或用 -f 指定文件")

    out = args.out or ("out." + args.format)
    try:
        audio = synthesize(
            text,
            out=out,
            voice=args.voice,
            model=args.model,
            style=args.style,
            fmt=args.format,
            base_url=args.base_url,
            api_key=args.api_key,
            design=args.design,
            ref_audio=args.ref_audio,
        )
    except MimoError as exc:
        print("失败：%s" % exc, file=sys.stderr)
        return exc.exit_code

    print("OK %s（%d 字节）" % (out, len(audio)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
