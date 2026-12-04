#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BlameThem.shop —— 虚拟账号自动发货后端（纯电子卡充余额 + 余额秒买秒发）
========================================================================

核心能力：
  1. 极简钱包账号（用户名 + 密码，无手机/邮箱，带 IP 限流、本地防刷算术题、空号自动清理）
  2. 后台可维护的官方电子卡购卡链接（京东E卡各面额随时增删改/启停）
  3. 电子卡充值双核验架构：
       - manual       ：人工自用绑卡核验（填实测面额一键入账或驳回）
       - recycler_api ：回收商 API 自动核销（验签回调 + 主动轮询 + 异常自动转人工）
  4. 纯余额秒买秒发：单事务扣余额 + 锁库存 + 一次性交付 + 完整证据链
  5. 库存与卡密均采用 AES-GCM 密文落库，仅在交付/核验时按需解密
  6. 后台物理隔离（/admin）+ 买家静态站托管（/）

注意：不记录买家明文 IP，只存加盐哈希。
"""

from __future__ import annotations

import base64
import csv
import hashlib
import hmac
import io
import json
import os
import random
import re
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from collections import defaultdict, deque
from contextlib import closing
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:  # pragma: no cover
    raise SystemExit("缺少依赖：pip install cryptography")

BASE = Path(__file__).resolve().parent
WEB = BASE.parent / "web"
DB_PATH = os.environ.get("DB_PATH", str(BASE / "shop.db"))
KEY_FILE = BASE / ".master.key"

PORT = int(os.environ.get("PORT", "8000"))
DEV = os.environ.get("DEV", "0") == "1"

IP_SALT = os.environ.get("IP_SALT", "change-me-" + secrets.token_hex(4))
ADMIN_DIR = BASE / "admin"
ADMIN_COOKIE = "bt_admin_sid"
USER_COOKIE = "bt_user_sid"
SESSION_TTL = 30 * 86400
ENV_ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "").strip()
MAINT_INTERVAL = int(os.environ.get("MAINT_INTERVAL", "30"))
ZOMBIE_USER_TTL = 24 * 3600
ZOMBIE_CLEAN_INTERVAL = 300
POW_BITS = max(12, min(22, int(os.environ.get("POW_BITS", "18"))))
RECYCLER_VERIFY_TIMEOUT = 600  # 回收商接口超过 10 分钟无结果自动转人工

TERMS_VER = "v2-ecard-wallet"


# ============================================================================
# 密钥与加解密
# ============================================================================

def _load_master_key() -> bytes:
    raw = os.environ.get("MASTER_KEY", "").strip()
    if raw:
        try:
            k = base64.b64decode(raw)
            if len(k) == 32:
                return k
            raise ValueError
        except Exception:
            raise SystemExit("MASTER_KEY 必须是 32 字节的 base64")

    if KEY_FILE.exists():
        return base64.b64decode(KEY_FILE.read_text().strip())

    k = os.urandom(32)
    KEY_FILE.write_text(base64.b64encode(k).decode())
    os.chmod(KEY_FILE, 0o600)
    print(f"[!] 已生成新主密钥 {KEY_FILE}，请立刻备份；丢失后所有密文无法解密。")
    return k


MASTER = _load_master_key()
AEAD = AESGCM(MASTER)


def hash_password(pw: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), bytes.fromhex(salt), 200_000)
    return f"pbkdf2_sha256$200000${salt}${dk.hex()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        alg, iters, salt, digest = stored.split("$", 3)
        if alg != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), bytes.fromhex(salt), int(iters))
        return secrets.compare_digest(dk.hex(), digest)
    except Exception:
        return False


def enc(plain: str, aad: bytes = b"stock") -> bytes:
    nonce = os.urandom(12)
    return nonce + AEAD.encrypt(nonce, plain.encode("utf-8"), aad)


def dec(blob: bytes, aad: bytes = b"stock") -> str:
    return AEAD.decrypt(blob[:12], blob[12:], aad).decode("utf-8")


def ip_tag(req: Request) -> str:
    ip = (req.client.host if req.client else "0.0.0.0") or "0.0.0.0"
    return hashlib.sha256((IP_SALT + ip).encode()).hexdigest()[:16]


def normalize_card_code(raw: str) -> str:
    """清洗京东E卡等电子卡卡密：去除空格、横杠、换行，统一转大写。"""
    cleaned = re.sub(r"[\s\-_]+", "", (raw or "").strip()).upper()
    if not re.fullmatch(r"[A-Z0-9]{16}", cleaned):
        raise HTTPException(400, "卡密格式不对：应为 16 位字母或数字（可带横杠，如 XXXX-XXXX-XXXX-XXXX）")
    return cleaned


def mask_card_code(code: str) -> str:
    return f"{code[:4]}-****-****-{code[-4:]}"


def format_card_code(code: str) -> str:
    return "-".join(code[i:i + 4] for i in range(0, len(code), 4))


def card_hash(code: str) -> str:
    return hmac.new(MASTER, f"ecard:{code}".encode("utf-8"), hashlib.sha256).hexdigest()


# ============================================================================
# 内存滑动窗口限流 + 图形算术验证码 + 客户端 PoW（零树莓派负担）
# ============================================================================

_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_USED_CHALLENGES_LOCK = threading.Lock()
_USED_CHALLENGES: dict[str, int] = {}

_GLYPHS: dict[str, list[list[tuple[float, float]]]] = {
    "0": [[(2, 1), (8, 1), (9, 3), (9, 13), (8, 15), (2, 15), (1, 13), (1, 3), (2, 1)]],
    "1": [[(3, 4), (6, 1), (6, 15)], [(3, 15), (9, 15)]],
    "2": [[(1, 4), (3, 1), (8, 1), (9, 4), (9, 6), (1, 15), (9, 15)]],
    "3": [[(1, 3), (3, 1), (8, 1), (9, 4), (8, 7), (4, 8)], [(4, 8), (8, 9), (9, 12), (8, 15), (3, 15), (1, 13)]],
    "4": [[(7, 15), (7, 1), (1, 10), (9, 10)]],
    "5": [[(9, 1), (2, 1), (1, 7), (7, 7), (9, 9), (9, 13), (7, 15), (2, 15), (1, 13)]],
    "6": [[(8, 2), (6, 1), (3, 1), (1, 4), (1, 13), (3, 15), (7, 15), (9, 13), (9, 9), (7, 7), (1, 8)]],
    "7": [[(1, 1), (9, 1), (4, 15)]],
    "8": [[(3, 8), (1, 5), (2, 2), (5, 1), (8, 2), (9, 5), (7, 8), (3, 8), (1, 11), (2, 14), (5, 15), (8, 14), (9, 11), (7, 8)]],
    "9": [[(9, 7), (7, 9), (3, 9), (1, 7), (1, 3), (3, 1), (7, 1), (9, 3), (9, 12), (7, 15), (3, 15), (2, 14)]],
    "+": [[(5, 4), (5, 12)], [(1, 8), (9, 8)]],
    "-": [[(2, 8), (8, 8)]],
    "=": [[(1, 6), (9, 6)], [(1, 10), (9, 10)]],
    "?": [[(2, 4), (3, 1), (7, 1), (9, 3), (9, 6), (5, 9), (5, 11)], [(5, 14), (5, 15)]],
}


def rate_limit(key: str, limit: int, window_sec: int, msg: str = "操作过于频繁，请稍后再试") -> None:
    now = time.time()
    cutoff = now - window_sec
    with _RATE_LOCK:
        q_ = _RATE_BUCKETS[key]
        while q_ and q_[0] < cutoff:
            q_.popleft()
        if len(q_) >= limit:
            raise HTTPException(429, msg)
        q_.append(now)


def _has_leading_zero_bits(digest: bytes, bits: int) -> bool:
    full_bytes, rem_bits = divmod(bits, 8)
    for i in range(full_bytes):
        if digest[i] != 0:
            return False
    if rem_bits:
        mask = (0xFF << (8 - rem_bits)) & 0xFF
        if (digest[full_bytes] & mask) != 0:
            return False
    return True


def _render_captcha_svg(expr: str) -> str:
    """用纯矢量 <path> 拼出干扰算术图（无 <text> 节点，零外部依赖，耗时 <0.1ms）。"""
    w, h = 152, 44
    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
        f'<rect width="{w}" height="{h}" fill="#170b0c"/>',
    ]
    # 干扰曲线
    for _ in range(5):
        x1, y1 = random.uniform(0, 28), random.uniform(4, h - 4)
        cx, cy = random.uniform(40, w - 40), random.uniform(2, h - 2)
        x2, y2 = random.uniform(w - 28, w), random.uniform(4, h - 4)
        op = random.uniform(0.22, 0.42)
        parts.append(
            f'<path d="M{x1:.1f},{y1:.1f} Q{cx:.1f},{cy:.1f} {x2:.1f},{y2:.1f}" '
            f'fill="none" stroke="rgba(255,66,66,{op:.2f})" stroke-width="{random.uniform(0.9, 1.5):.1f}"/>'
        )
    # 干扰噪点
    for _ in range(22):
        parts.append(
            f'<circle cx="{random.uniform(4, w - 4):.1f}" cy="{random.uniform(4, h - 4):.1f}" '
            f'r="{random.uniform(0.7, 1.4):.1f}" fill="rgba(255,255,255,{random.uniform(0.16, 0.36):.2f})"/>'
        )
    # 字符路径
    chars = [ch for ch in expr if ch != " "]
    step = (w - 22) / max(len(chars), 1)
    for idx, ch in enumerate(chars):
        strokes = _GLYPHS.get(ch)
        if not strokes:
            continue
        ox = 11 + idx * step + random.uniform(-1.5, 1.5)
        oy = 11 + random.uniform(-3.0, 3.0)
        rot = random.uniform(-13.0, 13.0)
        scale = random.uniform(1.12, 1.32)
        sw = random.uniform(1.75, 2.25)
        path_segs: list[str] = []
        for stroke in strokes:
            pts = [f"{px + random.uniform(-0.65, 0.65):.1f},{py + random.uniform(-0.65, 0.65):.1f}" for px, py in stroke]
            path_segs.append("M" + " L".join(pts))
        d = " ".join(path_segs)
        color = "#f6f1eb" if ch.isdigit() else "#ff5c5c"
        parts.append(
            f'<g transform="translate({ox:.1f},{oy:.1f}) rotate({rot:.1f} 6 8) scale({scale:.2f})">'
            f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw:.2f}" '
            f'stroke-linecap="round" stroke-linejoin="round"/></g>'
        )
    parts.append("</svg>")
    svg_bytes = "".join(parts).encode("utf-8")
    return "data:image/svg+xml;base64," + base64.b64encode(svg_bytes).decode("ascii")


def make_challenge() -> dict[str, Any]:
    if random.random() < 0.65:
        a = random.randint(4, 19)
        b = random.randint(2, 15)
        ans = a + b
        expr = f"{a}+{b}=?"
    else:
        a = random.randint(11, 25)
        b = random.randint(2, a - 1)
        ans = a - b
        expr = f"{a}-{b}=?"
    exp = int(time.time()) + 300
    nonce = secrets.token_hex(12)
    bits = POW_BITS
    payload = f"{ans}:{exp}:{nonce}:{bits}"
    sig = hmac.new(MASTER, f"chg:{payload}".encode(), hashlib.sha256).hexdigest()[:24]
    token = f"{exp}.{nonce}.{bits}.{sig}"
    return {
        "image": _render_captcha_svg(expr),
        "token": token,
        "nonce": nonce,
        "bits": bits,
    }


def verify_challenge(token: str, answer: str, pow_nonce: str) -> tuple[bool, str]:
    try:
        exp_s, nonce, bits_s, sig = (token or "").strip().split(".", 3)
        exp = int(exp_s)
        bits = int(bits_s)
        now = int(time.time())
        if exp < now:
            return False, "验证码已过期，请点击图片刷新"
        if bits < 12 or bits > 24:
            return False, "安全参数无效，请刷新重试"
        ans = int((answer or "").strip())
        payload = f"{ans}:{exp}:{nonce}:{bits}"
        expected = hmac.new(MASTER, f"chg:{payload}".encode(), hashlib.sha256).hexdigest()[:24]
        if not secrets.compare_digest(expected, sig):
            return False, "图形算术结果不对，请重新计算"

        p_str = (pow_nonce or "").strip()
        if not p_str or len(p_str) > 32:
            return False, "安全校验未完成，请重试"
        digest = hashlib.sha256(f"{nonce}:{p_str}".encode("utf-8")).digest()
        if not _has_leading_zero_bits(digest, bits):
            return False, "安全校验未通过，请刷新重试"

        # 一次性消费，防止同一道题重放
        with _USED_CHALLENGES_LOCK:
            if len(_USED_CHALLENGES) > 2000:
                expired_keys = [k for k, v in _USED_CHALLENGES.items() if v < now]
                for k in expired_keys:
                    _USED_CHALLENGES.pop(k, None)
            if nonce in _USED_CHALLENGES:
                return False, "验证码已失效，请点击图片刷新"
            _USED_CHALLENGES[nonce] = exp
        return True, ""
    except Exception:
        return False, "验证码格式无效，请刷新重试"


# ============================================================================
# 数据库
# ============================================================================

DB_LOCK = threading.RLock()

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;

CREATE TABLE IF NOT EXISTS sku (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  subtitle      TEXT DEFAULT '',
  detail        TEXT DEFAULT '',
  notice        TEXT DEFAULT '',
  price         INTEGER NOT NULL,          -- 原价，单位：分
  promo_price   INTEGER,                   -- 限时优惠价，单位：分（NULL=无优惠）
  promo_ends_at INTEGER,                   -- 限时截止 Unix 秒级时间戳（NULL=不限时）
  badge         TEXT DEFAULT '',
  active        INTEGER DEFAULT 1,
  sort          INTEGER DEFAULT 100
);

CREATE TABLE IF NOT EXISTS stock (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sku        TEXT NOT NULL,
  payload    BLOB NOT NULL,            -- AES-GCM 密文
  status     TEXT NOT NULL DEFAULT 'available',   -- available / locked / sold
  order_no   TEXT,
  locked_at  INTEGER,
  sold_at    INTEGER,
  sold_price INTEGER                   -- 实际成交/出货单价（分，可空，旧数据按商品生效价回退）
);
CREATE INDEX IF NOT EXISTS idx_stock_pick ON stock(sku, status, id);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT UNIQUE NOT NULL,
  pw_hash       TEXT NOT NULL,
  balance       INTEGER NOT NULL DEFAULT 0,       -- 单位：分
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER,
  ip_tag        TEXT
);

CREATE TABLE IF NOT EXISTS user_sessions (
  sid        TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usess_uid ON user_sessions(user_id);

CREATE TABLE IF NOT EXISTS wallet_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL,
  delta         INTEGER NOT NULL,      -- 正数充值，负数消费（分）
  balance_after INTEGER NOT NULL,
  kind          TEXT NOT NULL,         -- card_topup / order_pay / admin_adjust
  ref_id        TEXT,
  note          TEXT DEFAULT '',
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wlog_uid ON wallet_logs(user_id, id DESC);

CREATE TABLE IF NOT EXISTS card_links (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  face_value INTEGER NOT NULL,         -- 单位：分
  url        TEXT NOT NULL,
  note       TEXT DEFAULT '',
  active     INTEGER DEFAULT 1,
  sort       INTEGER DEFAULT 100
);

CREATE TABLE IF NOT EXISTS card_submissions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  sub_no            TEXT UNIQUE NOT NULL,
  user_id           INTEGER NOT NULL,
  card_hash         TEXT UNIQUE NOT NULL,
  card_enc          BLOB NOT NULL,     -- AES-GCM 密文 (aad=b"giftcard")
  card_mask         TEXT NOT NULL,
  claimed_face      INTEGER DEFAULT 0, -- 单位：分，0 表示未填
  real_face         INTEGER DEFAULT 0, -- 单位：分，核验确认后的真实面额
  status            TEXT NOT NULL DEFAULT 'pending', -- pending / verifying / verified / rejected
  verify_mode       TEXT NOT NULL DEFAULT 'manual',  -- manual / recycler_api
  recycler_order_no TEXT,
  reject_reason     TEXT DEFAULT '',
  ip_tag            TEXT,
  created_at        INTEGER NOT NULL,
  verified_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_cards_uid ON card_submissions(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_cards_status ON card_submissions(status, created_at);

CREATE TABLE IF NOT EXISTS orders (
  order_no      TEXT PRIMARY KEY,
  user_id       INTEGER,
  sku           TEXT NOT NULL,
  amount        INTEGER NOT NULL,      -- 单位：分
  address       TEXT DEFAULT 'WALLET',
  secret_hash   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'delivered',
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL DEFAULT 0,
  paid_at       INTEGER,
  txid          TEXT UNIQUE,
  ip_tag        TEXT,
  viewed        INTEGER DEFAULT 0,
  agreed_at     INTEGER,
  agree_ver     TEXT,
  delivered_sha TEXT,
  first_view_at INTEGER,
  view_ip       TEXT,
  confirmed_at  INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  sid        TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS restock_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  sku_id       TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  UNIQUE(sku_id, visitor_hash)
);
CREATE INDEX IF NOT EXISTS idx_restock_sku ON restock_requests(sku_id);

CREATE TABLE IF NOT EXISTS purchase_costs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  amount     INTEGER NOT NULL,         -- 进货成本（分）
  note       TEXT NOT NULL DEFAULT '',
  cost_date  TEXT NOT NULL,            -- YYYY-MM-DD
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_costs_date ON purchase_costs(cost_date DESC, id DESC);
"""


def conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB_PATH, timeout=10, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def q(sql: str, args: tuple = ()) -> list[sqlite3.Row]:
    with DB_LOCK, closing(conn()) as c:
        return c.execute(sql, args).fetchall()


def q1(sql: str, args: tuple = ()):
    with DB_LOCK, closing(conn()) as c:
        return c.execute(sql, args).fetchone()


def x(sql: str, args: tuple = ()) -> int:
    with DB_LOCK, closing(conn()) as c:
        cur = c.execute(sql, args)
        c.commit()
        return cur.rowcount


def get_setting(k: str, default: str = "") -> str:
    r = q1("SELECT v FROM settings WHERE k=?", (k,))
    return r["v"] if r else default


def set_setting(k: str, v: str) -> None:
    x("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, v))


def cfg_verify_mode() -> str:
    m = get_setting("verify_mode", "manual").strip().lower()
    return m if m in ("manual", "recycler_api") else "manual"


def cfg_require_claimed_face() -> bool:
    return get_setting("require_claimed_face", "0") == "1"


def cfg_pay_contact() -> str:
    return get_setting("pay_contact", "").strip()


def cfg_recycler() -> dict[str, str]:
    return {
        "api_base": get_setting("recycler_api_base", "").strip().rstrip("/"),
        "mch_id": get_setting("recycler_mch_id", "").strip(),
        "api_key": get_setting("recycler_api_key", "").strip(),
        "notify_url": get_setting("recycler_notify_url", "").strip(),
        "card_type": get_setting("recycler_card_type", "JDE").strip() or "JDE",
    }


def recycler_ready() -> bool:
    rc = cfg_recycler()
    return bool(rc["api_base"] and rc["mch_id"] and rc["api_key"])


ORDER_EXTRA_COLS = {
    "user_id": "INTEGER",
    "agreed_at": "INTEGER",
    "agree_ver": "TEXT",
    "delivered_sha": "TEXT",
    "first_view_at": "INTEGER",
    "view_ip": "TEXT",
    "confirmed_at": "INTEGER",
}


def migrate() -> None:
    with DB_LOCK, closing(conn()) as c:
        have = {r["name"] for r in c.execute("PRAGMA table_info(orders)")}
        for col, ty in ORDER_EXTRA_COLS.items():
            if col not in have:
                c.execute(f"ALTER TABLE orders ADD COLUMN {col} {ty}")
        sku_cols = {r["name"] for r in c.execute("PRAGMA table_info(sku)")}
        for col, ty in (
            ("detail", "TEXT DEFAULT ''"),
            ("notice", "TEXT DEFAULT ''"),
            ("promo_price", "INTEGER"),
            ("promo_ends_at", "INTEGER"),
        ):
            if col not in sku_cols:
                c.execute(f"ALTER TABLE sku ADD COLUMN {col} {ty}")
        stock_cols = {r["name"] for r in c.execute("PRAGMA table_info(stock)")}
        if "sold_price" not in stock_cols:
            c.execute("ALTER TABLE stock ADD COLUMN sold_price INTEGER")
        c.execute("CREATE INDEX IF NOT EXISTS idx_orders_uid ON orders(user_id, created_at DESC)")
        c.execute("DROP TABLE IF EXISTS addresses")
        c.commit()


def seed_default_card_links() -> None:
    if q1("SELECT COUNT(*) n FROM card_links")["n"]:
        return
    defaults = [
        ("京东E卡 50元 电子卡", 5000, "https://item.m.jd.com/product/1107851.html", 10),
        ("京东E卡 100元 电子卡", 10000, "https://item.jd.com/1107845.html", 20),
        ("京东E卡 200元 电子卡", 20000, "https://item.jd.com/1107847.html", 30),
        ("京东E卡 500元 电子卡", 50000, "https://item.jd.com/1107843.html", 40),
    ]
    note = "京东官方自营电子卡，买完复制16位卡密粘贴充值"
    for title, face_value, url, sort in defaults:
        x(
            "INSERT INTO card_links(title, face_value, url, note, active, sort) VALUES(?,?,?,?,1,?)",
            (title, face_value, url, note, sort),
        )


def init_db() -> None:
    with DB_LOCK, closing(conn()) as c:
        c.executescript(SCHEMA)
        c.commit()
    migrate()
    seed_default_card_links()


# ============================================================================
# ID 与工具
# ============================================================================

ALPH = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def gen_id(prefix: str) -> str:
    n = int(time.time() * 1000)
    s = ""
    while n:
        s = ALPH[n % 32] + s
        n //= 32
    return f"{prefix}{s}{''.join(secrets.choice(ALPH) for _ in range(6))}"


def secret_hash(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


# ============================================================================
# 电子卡核验与入账核心（统一闸门 + 回收商适配器）
# ============================================================================

def credit_card_submission(
    sub_no: str,
    real_face_cents: int,
    verify_mode: str = "manual",
    recycler_order_no: str = "",
) -> bool:
    """
    唯一入账闸门：
      - real_face_cents 必须 > 0
      - 仅 pending / verifying 状态允许入账，严防重复回调/双击导致双倍入账
      - 事务内同步更新卡状态、用户余额、钱包流水
    """
    if real_face_cents <= 0:
        return False
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            row = c.execute(
                "SELECT id, user_id, status FROM card_submissions WHERE sub_no=?",
                (sub_no,),
            ).fetchone()
            if not row or row["status"] not in ("pending", "verifying"):
                c.execute("ROLLBACK")
                return False
            uid = row["user_id"]
            c.execute(
                """UPDATE card_submissions
                   SET status='verified', real_face=?, verify_mode=?,
                       recycler_order_no=COALESCE(NULLIF(?, ''), recycler_order_no),
                       verified_at=?, reject_reason=''
                   WHERE sub_no=?""",
                (real_face_cents, verify_mode, recycler_order_no, now, sub_no),
            )
            c.execute("UPDATE users SET balance = balance + ? WHERE id=?", (real_face_cents, uid))
            bal = c.execute("SELECT balance FROM users WHERE id=?", (uid,)).fetchone()["balance"]
            note = "电子卡充值入账"
            c.execute(
                """INSERT INTO wallet_logs(user_id, delta, balance_after, kind, ref_id, note, created_at)
                   VALUES(?,?,?,'card_topup',?,?,?)""",
                (uid, real_face_cents, bal, sub_no, note, now),
            )
            c.execute("COMMIT")
            print(f"[+] 卡密入账 {sub_no} user={uid} +{real_face_cents / 100:.2f}元 mode={verify_mode}")
            return True
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            print(f"[x] 卡密入账失败 {sub_no}: {e}")
            return False


def reject_card_submission(sub_no: str, reason: str) -> bool:
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        row = c.execute("SELECT status FROM card_submissions WHERE sub_no=?", (sub_no,)).fetchone()
        if not row or row["status"] not in ("pending", "verifying"):
            c.execute("ROLLBACK")
            return False
        c.execute(
            "UPDATE card_submissions SET status='rejected', reject_reason=?, verified_at=? WHERE sub_no=?",
            ((reason or "卡密无效或已被使用").strip()[:200], now, sub_no),
        )
        c.execute("COMMIT")
        return True


def _recycler_sign(params: dict[str, Any], api_key: str) -> str:
    items = [(k, str(v)) for k, v in params.items() if k != "sign" and v not in ("", None)]
    items.sort(key=lambda kv: kv[0])
    raw = "&".join(f"{k}={v}" for k, v in items)
    return hmac.new(api_key.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()


def recycler_submit_card(sub_no: str, card_code: str, claimed_face_cents: int = 0) -> tuple[bool, str]:
    """
    回收商 API 适配器（提交销卡）：
      - 任何配置缺失、网络异常、非 2xx 响应，均返回 (False, 原因)，
        调用方会把卡留在 pending（人工队列），绝不当作通过。
      - 接入具体回收商时，只需按对方文档微调此处请求字段与签名函数即可。
    """
    rc = cfg_recycler()
    if not (rc["api_base"] and rc["mch_id"] and rc["api_key"]):
        return False, "回收商 API 未配置完整"

    payload: dict[str, Any] = {
        "mch_id": rc["mch_id"],
        "out_trade_no": sub_no,
        "card_type": rc["card_type"],
        "card_pwd": card_code,
        "timestamp": str(int(time.time())),
    }
    if claimed_face_cents > 0:
        payload["claimed_face"] = f"{claimed_face_cents / 100:.2f}"
    if rc["notify_url"]:
        payload["notify_url"] = rc["notify_url"]
    payload["sign"] = _recycler_sign(payload, rc["api_key"])

    try:
        req = urllib.request.Request(
            f"{rc['api_base']}/submit",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        if str(body.get("code")) in ("0", "200", "ok", "OK") or body.get("ok") is True:
            rno = str(body.get("order_no") or body.get("trade_no") or "")
            return True, rno
        return False, str(body.get("message") or body.get("msg") or "回收商拒绝受理")
    except Exception as e:
        return False, f"回收商接口异常: {e}"


def recycler_poll_verifying() -> None:
    """定时轮询 verifying 中的卡：超时或异常一律退回人工核验队列。"""
    rows = q("SELECT sub_no, created_at FROM card_submissions WHERE status='verifying'")
    if not rows:
        return
    now = int(time.time())
    rc = cfg_recycler()
    for r in rows:
        sub_no = r["sub_no"]
        if now - r["created_at"] > RECYCLER_VERIFY_TIMEOUT:
            x(
                "UPDATE card_submissions SET status='pending', verify_mode='manual', "
                "reject_reason='已转入常规核验队列' WHERE sub_no=? AND status='verifying'",
                (sub_no,),
            )
            print(f"[!] {sub_no} 回收商核验超时，已转人工队列")
            continue
        if not (rc["api_base"] and rc["mch_id"] and rc["api_key"]):
            continue
        params = {
            "mch_id": rc["mch_id"],
            "out_trade_no": sub_no,
            "timestamp": str(now),
        }
        params["sign"] = _recycler_sign(params, rc["api_key"])
        try:
            req = urllib.request.Request(
                f"{rc['api_base']}/query",
                data=json.dumps(params).encode("utf-8"),
                headers={"Content-Type": "application/json", "Accept": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            st = str(body.get("status") or "").lower()
            if st in ("success", "verified", "paid"):
                face_yuan = float(body.get("real_face") or body.get("face_value") or 0)
                cents = int(round(face_yuan * 100))
                if cents > 0:
                    credit_card_submission(sub_no, cents, "recycler_api", str(body.get("order_no") or ""))
            elif st in ("failed", "rejected", "invalid"):
                reject_card_submission(sub_no, str(body.get("reason") or body.get("msg") or "卡密无效或已被使用"))
        except Exception:
            # 查询网络抖动不误判，下次继续或等超时转人工
            pass


def cleanup_zombies() -> None:
    """清理过期会话和超过 24 小时无余额、无有效充值、无订单的僵尸空账号（被驳回的假卡密不保活）。"""
    now = int(time.time())
    cutoff = now - ZOMBIE_USER_TTL
    with DB_LOCK, closing(conn()) as c:
        c.execute("DELETE FROM user_sessions WHERE expires_at < ?", (now,))
        c.execute("DELETE FROM admin_sessions WHERE expires_at < ?", (now,))
        zombies = c.execute(
            """SELECT id FROM users
               WHERE balance = 0
                 AND created_at < ?
                 AND COALESCE(last_login_at, created_at) < ?
                 AND NOT EXISTS (
                   SELECT 1 FROM card_submissions s
                   WHERE s.user_id = users.id AND s.status != 'rejected'
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM orders o WHERE o.user_id = users.id
                 )""",
            (cutoff, cutoff),
        ).fetchall()
        if zombies:
            ids = [(r["id"],) for r in zombies]
            c.executemany("DELETE FROM user_sessions WHERE user_id = ?", ids)
            c.executemany("DELETE FROM card_submissions WHERE user_id = ? AND status = 'rejected'", ids)
            c.executemany("DELETE FROM users WHERE id = ?", ids)
        c.commit()


def maintenance_loop() -> None:
    last_zombie_clean = 0.0
    while True:
        try:
            now_mono = time.monotonic()
            if now_mono - last_zombie_clean >= ZOMBIE_CLEAN_INTERVAL:
                cleanup_zombies()
                last_zombie_clean = now_mono
            recycler_poll_verifying()
        except Exception as e:
            print(f"[!] 后台维护异常: {e}")
        time.sleep(MAINT_INTERVAL)


# ============================================================================
# FastAPI 初始化
# ============================================================================

app = FastAPI(title="BlameThem.shop", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup():
    init_db()
    threading.Thread(target=maintenance_loop, daemon=True, name="maint-loop").start()
    print(f"[*] 服务启动 http://127.0.0.1:{PORT}  VERIFY={cfg_verify_mode()}  DEV={DEV}")


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "dev": DEV,
        "verify_mode": cfg_verify_mode(),
        "recycler_ready": recycler_ready(),
        "cards_pending": q1("SELECT COUNT(*) n FROM card_submissions WHERE status='pending'")["n"],
        "stock_available": q1("SELECT COUNT(*) n FROM stock WHERE status='available'")["n"],
    }


# ============================================================================
# 买家极简账号 & 钱包鉴权
# ============================================================================

def _create_user_session(user_id: int, resp: Response) -> str:
    sid = secrets.token_urlsafe(32)
    now = int(time.time())
    exp = now + SESSION_TTL
    x("INSERT INTO user_sessions(sid, user_id, created_at, expires_at) VALUES(?,?,?,?)", (sid, user_id, now, exp))
    x("UPDATE users SET last_login_at=? WHERE id=?", (now, user_id))
    resp.set_cookie(
        key=USER_COOKIE,
        value=sid,
        max_age=SESSION_TTL,
        httponly=True,
        samesite="lax",
        path="/",
    )
    return sid


def _current_user(req: Request):
    sid = req.cookies.get(USER_COOKIE, "")
    if not sid:
        return None
    row = q1(
        """SELECT u.id, u.username, u.balance, u.created_at, s.expires_at
           FROM user_sessions s JOIN users u ON u.id = s.user_id
           WHERE s.sid=?""",
        (sid,),
    )
    if not row:
        return None
    if row["expires_at"] < int(time.time()):
        x("DELETE FROM user_sessions WHERE sid=?", (sid,))
        return None
    return row


def user_guard(req: Request):
    u = _current_user(req)
    if not u:
        raise HTTPException(401, "请先登录钱包账号")
    return u


class UserRegisterIn(BaseModel):
    username: str
    password: str
    challenge_token: str
    challenge_answer: str
    pow_nonce: str = ""


class UserLoginIn(BaseModel):
    username: str
    password: str


class CardSubmitIn(BaseModel):
    card_code: str
    claimed_face: float | None = None


class OrderIn(BaseModel):
    sku: str
    agree: bool = False


@app.get("/api/auth/challenge")
def api_auth_challenge(req: Request):
    tag = ip_tag(req)
    rate_limit(f"chg:{tag}", limit=30, window_sec=300, msg="刷新验证码过于频繁，请稍后再试")
    return make_challenge()


@app.post("/api/auth/register")
def api_auth_register(body: UserRegisterIn, req: Request, resp: Response):
    tag = ip_tag(req)
    rate_limit("reg:global:min", limit=12, window_sec=60, msg="当前注册人数较多，请 1 分钟后再试")
    rate_limit("reg:global:hour", limit=60, window_sec=3600, msg="当前注册繁忙，请稍后再试")
    rate_limit(f"reg:{tag}", limit=3, window_sec=3600, msg="注册过于频繁，请 1 小时后再试")

    username = body.username.strip()
    if not re.fullmatch(r"[a-zA-Z0-9_\-]{3,24}", username):
        raise HTTPException(400, "用户名仅限 3~24 位字母、数字、下划线或横杠")
    if len(body.password) < 6 or len(body.password) > 64:
        raise HTTPException(400, "密码长度需在 6~64 位之间")

    ok, err_msg = verify_challenge(body.challenge_token, body.challenge_answer, body.pow_nonce)
    if not ok:
        raise HTTPException(400, err_msg)

    # 先查重再算 PBKDF2，避免重复用户名消耗树莓派 CPU
    if q1("SELECT 1 FROM users WHERE username=?", (username,)):
        raise HTTPException(409, "该用户名已被占用")

    now = int(time.time())
    pw_h = hash_password(body.password)
    with DB_LOCK, closing(conn()) as c:
        try:
            cur = c.execute(
                "INSERT INTO users(username, pw_hash, balance, created_at, last_login_at, ip_tag) VALUES(?,?,0,?,?,?)",
                (username, pw_h, now, now, tag),
            )
            c.commit()
            uid = cur.lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(409, "该用户名已被占用")

    _create_user_session(uid, resp)
    return {"ok": True, "username": username, "balance": 0.0}


@app.post("/api/auth/login")
def api_auth_login(body: UserLoginIn, req: Request, resp: Response):
    tag = ip_tag(req)
    rate_limit(f"login:{tag}", limit=20, window_sec=900, msg="登录尝试过于频繁，请稍后再试")

    username = body.username.strip()
    row = q1("SELECT id, username, pw_hash, balance FROM users WHERE username=?", (username,))
    if not row or not verify_password(body.password, row["pw_hash"]):
        raise HTTPException(401, "用户名或密码错误")

    _create_user_session(row["id"], resp)
    return {"ok": True, "username": row["username"], "balance": row["balance"] / 100}


@app.post("/api/auth/logout")
def api_auth_logout(req: Request, resp: Response):
    sid = req.cookies.get(USER_COOKIE, "")
    if sid:
        x("DELETE FROM user_sessions WHERE sid=?", (sid,))
    resp.delete_cookie(USER_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/wallet/me")
def api_wallet_me(req: Request):
    u = _current_user(req)
    if not u:
        return {"authenticated": False}
    uid = u["id"]
    cards = q(
        """SELECT sub_no, card_mask, claimed_face, real_face, status, verify_mode,
                  reject_reason, created_at, verified_at
           FROM card_submissions WHERE user_id=? ORDER BY id DESC LIMIT 30""",
        (uid,),
    )
    orders = q(
        """SELECT o.order_no, o.sku, s.title, o.amount, o.status, o.created_at, o.viewed, o.confirmed_at
           FROM orders o LEFT JOIN sku s ON s.id=o.sku
           WHERE o.user_id=? ORDER BY o.created_at DESC LIMIT 30""",
        (uid,),
    )
    logs = q(
        """SELECT delta, balance_after, kind, ref_id, note, created_at
           FROM wallet_logs WHERE user_id=? ORDER BY id DESC LIMIT 30""",
        (uid,),
    )
    return {
        "authenticated": True,
        "username": u["username"],
        "balance": u["balance"] / 100,
        "cards": [
            {
                "sub_no": r["sub_no"],
                "card_mask": r["card_mask"],
                "claimed_face": r["claimed_face"] / 100,
                "real_face": r["real_face"] / 100,
                "status": r["status"],
                "verify_mode": r["verify_mode"],
                "reject_reason": r["reject_reason"],
                "created_at": r["created_at"],
                "verified_at": r["verified_at"],
            }
            for r in cards
        ],
        "orders": [
            {
                "order_no": r["order_no"],
                "sku": r["sku"],
                "title": r["title"] or r["sku"],
                "amount": r["amount"] / 100,
                "status": r["status"],
                "created_at": r["created_at"],
                "viewed": bool(r["viewed"]),
                "confirmed": bool(r["confirmed_at"]),
            }
            for r in orders
        ],
        "logs": [
            {
                "delta": r["delta"] / 100,
                "balance_after": r["balance_after"] / 100,
                "kind": r["kind"],
                "ref_id": r["ref_id"],
                "note": r["note"],
                "created_at": r["created_at"],
            }
            for r in logs
        ],
    }


# ============================================================================
# 电子卡购卡链接 & 充值提交 & 回收商回调
# ============================================================================

@app.get("/api/cards/links")
def api_card_links():
    rows = q(
        "SELECT id, title, face_value, url, note FROM card_links WHERE active=1 ORDER BY sort ASC, face_value ASC, id ASC"
    )
    return {
        "verify_mode": cfg_verify_mode(),
        "require_claimed_face": cfg_require_claimed_face(),
        "contact": cfg_pay_contact(),
        "items": [
            {
                "id": r["id"],
                "title": r["title"],
                "face_value": r["face_value"] / 100,
                "url": r["url"],
                "note": r["note"],
            }
            for r in rows
        ],
    }


@app.post("/api/cards/submit")
def api_card_submit(body: CardSubmitIn, req: Request, u=Depends(user_guard)):
    tag = ip_tag(req)
    rate_limit(f"card:{tag}", limit=5, window_sec=60, msg="提交卡密过于频繁，请 1 分钟后再试")

    code = normalize_card_code(body.card_code)
    chash = card_hash(code)
    cmask = mask_card_code(code)

    claimed_cents = 0
    if body.claimed_face is not None and body.claimed_face > 0:
        claimed_cents = int(round(body.claimed_face * 100))
    if cfg_require_claimed_face() and claimed_cents <= 0:
        raise HTTPException(400, "请选择卡面金额")

    sub_no = gen_id("GC")
    now = int(time.time())
    mode = cfg_verify_mode()
    use_recycler = mode == "recycler_api" and recycler_ready()

    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute(
                """INSERT INTO card_submissions(
                     sub_no, user_id, card_hash, card_enc, card_mask, claimed_face,
                     status, verify_mode, ip_tag, created_at
                   ) VALUES(?,?,?,?,?,?,?, ?,?,?)""",
                (
                    sub_no,
                    u["id"],
                    chash,
                    enc(code, b"giftcard"),
                    cmask,
                    claimed_cents,
                    "verifying" if use_recycler else "pending",
                    "recycler_api" if use_recycler else "manual",
                    tag,
                    now,
                ),
            )
            c.commit()
        except sqlite3.IntegrityError:
            raise HTTPException(409, "这张卡密已经提交过了，请勿重复提交")

    final_status = "pending"
    note = "卡密已提交，核验通过后按实际面额入账，可稍后刷新查看"

    if use_recycler:
        ok, info = recycler_submit_card(sub_no, code, claimed_cents)
        if ok:
            if info:
                x("UPDATE card_submissions SET recycler_order_no=? WHERE sub_no=?", (info, sub_no))
            final_status = "verifying"
            note = "已提交自动核验，通常几秒至 1 分钟内按实际面额自动入账"
        else:
            # 回收商接口异常一律自动退回人工队列，绝不当作通过
            x(
                "UPDATE card_submissions SET status='pending', verify_mode='manual', reject_reason=? WHERE sub_no=?",
                ("已转入常规核验队列", sub_no),
            )
            final_status = "pending"
            note = "已转入常规核验队列，核验通过后自动入账"

    return {
        "ok": True,
        "sub_no": sub_no,
        "card_mask": cmask,
        "status": final_status,
        "note": note,
    }


@app.post("/api/cards/recycler/callback")
async def api_recycler_callback(req: Request):
    """回收商异步核验回调接口：严格验签 + 幂等入账。"""
    rc = cfg_recycler()
    if not rc["api_key"]:
        raise HTTPException(503, "回收商密钥未配置")
    try:
        data = await req.json()
    except Exception:
        data = dict(await req.form())

    got_sign = str(data.get("sign") or "").lower()
    expected = _recycler_sign(data, rc["api_key"]).lower()
    if not got_sign or not secrets.compare_digest(got_sign, expected):
        print(f"[!] 回收商回调验签失败: {data.get('out_trade_no')}")
        return PlainTextResponse("fail", status_code=400)

    sub_no = str(data.get("out_trade_no") or "").strip()
    st = str(data.get("status") or "").lower()
    if not sub_no:
        return PlainTextResponse("fail", status_code=400)

    if st in ("success", "verified", "paid"):
        try:
            real_yuan = float(data.get("real_face") or data.get("face_value") or 0)
        except Exception:
            real_yuan = 0.0
        cents = int(round(real_yuan * 100))
        if cents <= 0:
            return PlainTextResponse("fail", status_code=400)
        credit_card_submission(sub_no, cents, "recycler_api", str(data.get("order_no") or ""))
    elif st in ("failed", "rejected", "invalid"):
        reject_card_submission(sub_no, str(data.get("reason") or data.get("msg") or "卡密无效或已被使用"))

    return PlainTextResponse("success")


# ============================================================================
# 商品列表 & 余额秒买秒发 & 一次性交付证据链
# ============================================================================

def resolve_sku_pricing(row, now: int | None = None) -> dict[str, Any]:
    now_ts = int(time.time()) if now is None else int(now)
    orig_cents = int(row["price"])
    keys = row.keys()
    raw_promo = row["promo_price"] if "promo_price" in keys else None
    raw_ends = row["promo_ends_at"] if "promo_ends_at" in keys else None
    promo_cents = int(raw_promo) if raw_promo is not None else None
    ends_at = int(raw_ends) if raw_ends is not None else None

    promo_active = bool(
        promo_cents is not None
        and 0 < promo_cents < orig_cents
        and (ends_at is None or ends_at > now_ts)
    )
    eff_cents = promo_cents if promo_active else orig_cents
    return {
        "effective_cents": eff_cents,
        "original_cents": orig_cents,
        "promo_cents": promo_cents,
        "promo_ends_at": ends_at,
        "promo_active": promo_active,
        "now": now_ts,
    }


@app.get("/api/skus")
def api_skus():
    now = int(time.time())
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.detail, s.notice, s.price, s.promo_price, s.promo_ends_at, s.badge,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku = s.id AND k.status='available') AS stock
           FROM sku s WHERE s.active=1 ORDER BY s.sort, s.id"""
    )
    items = []
    for r in rows:
        pr = resolve_sku_pricing(r, now)
        items.append(
            {
                "id": r["id"],
                "title": r["title"],
                "desc": r["subtitle"],
                "detail": r["detail"] or "",
                "notice": r["notice"] or "",
                "price": pr["effective_cents"] / 100,
                "original_price": pr["original_cents"] / 100,
                "promo_active": pr["promo_active"],
                "promo_ends_at": pr["promo_ends_at"] if pr["promo_active"] else None,
                "badge": r["badge"],
                "stock": r["stock"],
            }
        )
    return {"items": items, "server_now": now}


@app.post("/api/skus/{sku_id}/restock")
def api_restock_request(sku_id: str, req: Request):
    tag = ip_tag(req)
    rate_limit(f"restock:{tag}", limit=10, window_sec=60, msg="操作过于频繁，请稍后再试")

    sid = sku_id.strip()
    row = q1("SELECT id FROM sku WHERE id=? AND active=1", (sid,))
    if not row:
        raise HTTPException(404, "商品不存在")

    avail = q1("SELECT COUNT(*) n FROM stock WHERE sku=? AND status='available'", (sid,))["n"]
    if avail > 0:
        return {"ok": True, "already_in_stock": True}

    added = x(
        "INSERT OR IGNORE INTO restock_requests(sku_id, visitor_hash, created_at) VALUES(?,?,?)",
        (sid, tag, int(time.time())),
    )
    return {"ok": True, "already_requested": added == 0}


@app.post("/api/orders")
def api_create_order(body: OrderIn, req: Request, u=Depends(user_guard)):
    if not body.agree:
        raise HTTPException(400, "请先阅读并同意交易条款")

    sku = body.sku.strip()
    row = q1("SELECT * FROM sku WHERE id=? AND active=1", (sku,))
    if not row:
        raise HTTPException(404, "商品不存在")

    now = int(time.time())
    price_cents = resolve_sku_pricing(row, now)["effective_cents"]
    no = gen_id("VA")
    secret = secrets.token_urlsafe(24)
    tag = ip_tag(req)

    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            cur_u = c.execute("SELECT balance FROM users WHERE id=?", (u["id"],)).fetchone()
            if not cur_u or cur_u["balance"] < price_cents:
                c.execute("ROLLBACK")
                need = (price_cents - (cur_u["balance"] if cur_u else 0)) / 100
                raise HTTPException(402, f"余额不足，还差 ¥{need:.2f}，请先用电子卡充值")

            cur_st = c.execute(
                """UPDATE stock SET status='sold', locked_at=?, sold_at=?, order_no=?
                   WHERE id = (SELECT id FROM stock WHERE sku=? AND status='available' ORDER BY id LIMIT 1)
                     AND status='available'""",
                (now, now, no, sku),
            )
            if cur_st.rowcount != 1:
                c.execute("ROLLBACK")
                raise HTTPException(409, "该商品已售罄")

            cur_ded = c.execute(
                "UPDATE users SET balance = balance - ? WHERE id=? AND balance >= ?",
                (price_cents, u["id"], price_cents),
            )
            if cur_ded.rowcount != 1:
                c.execute("ROLLBACK")
                raise HTTPException(402, "余额不足")

            bal_after = c.execute("SELECT balance FROM users WHERE id=?", (u["id"],)).fetchone()["balance"]
            c.execute(
                """INSERT INTO wallet_logs(user_id, delta, balance_after, kind, ref_id, note, created_at)
                   VALUES(?,?,?,'order_pay',?,?,?)""",
                (u["id"], -price_cents, bal_after, no, f"购买 {row['title']}", now),
            )
            c.execute(
                """INSERT INTO orders(
                     order_no, user_id, sku, amount, address, secret_hash, status,
                     created_at, expires_at, paid_at, txid, ip_tag, agreed_at, agree_ver
                   ) VALUES(?,?,?,?,'WALLET',?,'delivered',?,0,?,?,?,?,?)""",
                (no, u["id"], sku, price_cents, secret_hash(secret), now, now, f"WALLET-{no}", tag, now, TERMS_VER),
            )
            c.execute("COMMIT")
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"购买失败: {e}")

    return {
        "order_no": no,
        "secret": secret,
        "status": "delivered",
        "amount": price_cents / 100,
        "balance_after": bal_after / 100,
    }


@app.get("/api/orders/{no}")
def api_order(no: str, req: Request, k: str = ""):
    row = q1("SELECT * FROM orders WHERE order_no=?", (no,))
    if not row:
        raise HTTPException(404, "订单不存在")

    u = _current_user(req)
    auth_ok = (bool(k) and row["secret_hash"] == secret_hash(k)) or (u is not None and row["user_id"] == u["id"])
    if not auth_ok:
        raise HTTPException(404, "订单不存在")

    out: dict[str, Any] = {
        "order_no": row["order_no"],
        "sku": row["sku"],
        "status": row["status"],
        "amount": row["amount"] / 100,
        "delivered_at": row["paid_at"],
        "confirmed_at": row["confirmed_at"],
    }

    if row["status"] == "delivered":
        if row["viewed"]:
            out["payload"] = None
            out["note"] = "已封存（一次性展示，关闭后不再提供）"
        else:
            st = q1("SELECT payload FROM stock WHERE order_no=? AND status='sold'", (no,))
            if st:
                try:
                    plain = dec(st["payload"], b"stock")
                    out["payload"] = plain
                    sha = hashlib.sha256(plain.encode("utf-8")).hexdigest()
                    x(
                        """UPDATE orders SET viewed=1, first_view_at=?, view_ip=?,
                           delivered_sha=COALESCE(delivered_sha, ?) WHERE order_no=?""",
                        (int(time.time()), ip_tag(req), sha, no),
                    )
                except Exception:
                    out["payload"] = None
                    x("UPDATE orders SET viewed=1 WHERE order_no=?", (no,))
            else:
                x("UPDATE orders SET viewed=1 WHERE order_no=?", (no,))
    return out


@app.post("/api/orders/{no}/confirm")
def api_order_confirm(no: str, req: Request, k: str = ""):
    row = q1("SELECT * FROM orders WHERE order_no=?", (no,))
    if not row:
        raise HTTPException(404, "订单不存在")
    u = _current_user(req)
    auth_ok = (bool(k) and row["secret_hash"] == secret_hash(k)) or (u is not None and row["user_id"] == u["id"])
    if not auth_ok:
        raise HTTPException(404, "订单不存在")
    if row["status"] != "delivered":
        raise HTTPException(409, "订单还没有交付")
    x("UPDATE orders SET confirmed_at=? WHERE order_no=? AND confirmed_at IS NULL", (int(time.time()), no))
    return {"ok": True, "confirmed_at": q1("SELECT confirmed_at FROM orders WHERE order_no=?", (no,))["confirmed_at"]}


# ============================================================================
# 后台：单密码登录 + 电子卡核验 + 购卡链接管理 + 仓库 + 设置
# ============================================================================

ADMIN_DIR.mkdir(parents=True, exist_ok=True)


def _admin_has_password() -> bool:
    return bool(ENV_ADMIN_PASSWORD or get_setting("admin_password_hash", ""))


def _verify_admin_password(pw: str) -> bool:
    if ENV_ADMIN_PASSWORD:
        return secrets.compare_digest(pw, ENV_ADMIN_PASSWORD)
    stored = get_setting("admin_password_hash", "")
    return bool(stored) and verify_password(pw, stored)


def _create_admin_session(resp: Response) -> str:
    sid = secrets.token_urlsafe(32)
    now = int(time.time())
    exp = now + SESSION_TTL
    x("DELETE FROM admin_sessions WHERE expires_at < ?", (now,))
    x("INSERT INTO admin_sessions(sid, created_at, expires_at) VALUES(?,?,?)", (sid, now, exp))
    resp.set_cookie(
        key=ADMIN_COOKIE,
        value=sid,
        max_age=SESSION_TTL,
        httponly=True,
        samesite="lax",
        path="/",
    )
    return sid


def _is_admin_authenticated(req: Request) -> bool:
    sid = req.cookies.get(ADMIN_COOKIE, "")
    if not sid:
        return False
    row = q1("SELECT expires_at FROM admin_sessions WHERE sid=?", (sid,))
    if not row:
        return False
    if row["expires_at"] < int(time.time()):
        x("DELETE FROM admin_sessions WHERE sid=?", (sid,))
        return False
    return True


def admin_guard(req: Request) -> None:
    if not _is_admin_authenticated(req):
        raise HTTPException(401, "未登录或登录已过期")


class AuthPasswordIn(BaseModel):
    password: str


class ChangePasswordIn(BaseModel):
    old_password: str
    new_password: str


class SkuIn(BaseModel):
    id: str = ""
    title: str
    subtitle: str = ""
    detail: str = ""
    notice: str = ""
    price: float
    promo_price: float | None = None
    promo_ends_at: int | None = None
    badge: str = ""
    sort: int | None = None
    active: int | None = None


class SkuActiveIn(BaseModel):
    active: bool


class SkuReorderIn(BaseModel):
    ids: list[str]


class StockOneIn(BaseModel):
    sku: str
    payload: str


class StockEditIn(BaseModel):
    payload: str


class StockBatchDeleteIn(BaseModel):
    ids: list[int]


class StockManualDispatchIn(BaseModel):
    sku: str = ""
    qty: int = 0
    ids: list[int] = []
    unit_price: float | None = None
    note: str = ""


class StockBatchRestoreIn(BaseModel):
    ids: list[int] = []
    batch_no: str = ""


class PurchaseCostIn(BaseModel):
    amount: float
    note: str = ""
    cost_date: str = ""


class CardApproveIn(BaseModel):
    real_face: float


class CardRejectIn(BaseModel):
    reason: str = "卡密无效或已被使用"


class CardLinkIn(BaseModel):
    id: int | None = None
    title: str
    face_value: float
    url: str
    note: str = ""
    sort: int = 100
    active: bool = True


class CardLinkActiveIn(BaseModel):
    active: bool


class SettingsIn(BaseModel):
    verify_mode: str = "manual"
    require_claimed_face: bool = False
    pay_contact: str = ""
    recycler_api_base: str = ""
    recycler_mch_id: str = ""
    recycler_api_key: str = ""
    recycler_notify_url: str = ""
    recycler_card_type: str = "JDE"


class ResetIn(BaseModel):
    confirm: str = ""


@app.get("/admin")
def admin_page():
    idx = ADMIN_DIR / "index.html"
    if not idx.exists():
        raise HTTPException(404, "admin/index.html 未部署")
    return FileResponse(idx)


@app.get("/api/admin/auth/status")
def admin_auth_status(req: Request):
    return {
        "needs_setup": not _admin_has_password(),
        "authenticated": _is_admin_authenticated(req),
        "env_override": bool(ENV_ADMIN_PASSWORD),
    }


@app.post("/api/admin/auth/setup")
def admin_auth_setup(body: AuthPasswordIn, resp: Response):
    if _admin_has_password():
        raise HTTPException(409, "密码已设置，请直接登录")
    if len(body.password) < 4:
        raise HTTPException(400, "密码至少 4 位")
    set_setting("admin_password_hash", hash_password(body.password))
    _create_admin_session(resp)
    return {"ok": True}


@app.post("/api/admin/auth/login")
def admin_auth_login(body: AuthPasswordIn, resp: Response):
    if not _admin_has_password():
        raise HTTPException(409, "请先设置后台密码")
    if not _verify_admin_password(body.password):
        raise HTTPException(401, "密码错误")
    _create_admin_session(resp)
    return {"ok": True}


@app.post("/api/admin/auth/logout")
def admin_auth_logout(req: Request, resp: Response):
    sid = req.cookies.get(ADMIN_COOKIE, "")
    if sid:
        x("DELETE FROM admin_sessions WHERE sid=?", (sid,))
    resp.delete_cookie(ADMIN_COOKIE, path="/")
    return {"ok": True}


@app.post("/api/admin/auth/password")
def admin_change_password(body: ChangePasswordIn, resp: Response, _: None = Depends(admin_guard)):
    if ENV_ADMIN_PASSWORD:
        raise HTTPException(400, "当前由环境变量 ADMIN_PASSWORD 控制密码，请修改环境变量")
    if not _verify_admin_password(body.old_password):
        raise HTTPException(401, "原密码错误")
    if len(body.new_password) < 4:
        raise HTTPException(400, "新密码至少 4 位")
    set_setting("admin_password_hash", hash_password(body.new_password))
    x("DELETE FROM admin_sessions")
    _create_admin_session(resp)
    return {"ok": True}


# ---------------------------------------------------------------------------
# 概览
# ---------------------------------------------------------------------------

MANUAL_PRICE_SQL = """COALESCE(
    k.sold_price,
    CASE
        WHEN s.promo_price IS NOT NULL
             AND s.promo_price > 0
             AND s.promo_price < s.price
             AND (s.promo_ends_at IS NULL OR s.promo_ends_at > COALESCE(k.sold_at, 0))
        THEN s.promo_price
        ELSE COALESCE(s.price, 0)
    END
)"""


@app.get("/api/admin/overview")
def admin_overview(_: None = Depends(admin_guard)):
    now = int(time.time())
    lt = time.localtime(now)
    today_start = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)))
    week_start = today_start - 6 * 86400
    today_str = time.strftime("%Y-%m-%d", lt)
    week_str = time.strftime("%Y-%m-%d", time.localtime(week_start))

    stock_row = q1(
        """SELECT
              SUM(CASE WHEN status='available' THEN 1 ELSE 0 END) AS available,
              SUM(CASE WHEN status='locked' THEN 1 ELSE 0 END) AS locked,
              SUM(CASE WHEN status='sold' THEN 1 ELSE 0 END) AS sold,
              SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_manual,
              SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') NOT LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_auto
           FROM stock"""
    )
    cards = {r["status"]: r["n"] for r in q("SELECT status, COUNT(*) n FROM card_submissions GROUP BY status")}

    topup_total = q1("SELECT COALESCE(SUM(real_face),0) s, COUNT(*) n FROM card_submissions WHERE status='verified'")
    topup_today = q1(
        "SELECT COALESCE(SUM(real_face),0) s, COUNT(*) n FROM card_submissions WHERE status='verified' AND COALESCE(verified_at, created_at) >= ?",
        (today_start,),
    )
    topup_week = q1(
        "SELECT COALESCE(SUM(real_face),0) s, COUNT(*) n FROM card_submissions WHERE status='verified' AND COALESCE(verified_at, created_at) >= ?",
        (week_start,),
    )

    rev_total = q1("SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM orders WHERE status='delivered'")
    rev_today = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM orders WHERE status='delivered' AND COALESCE(paid_at, created_at) >= ?",
        (today_start,),
    )
    rev_week = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM orders WHERE status='delivered' AND COALESCE(paid_at, created_at) >= ?",
        (week_start,),
    )

    manual_total = q1(
        f"""SELECT COUNT(*) n, COUNT(DISTINCT k.order_no) b, COALESCE(SUM({MANUAL_PRICE_SQL}), 0) est
           FROM stock k LEFT JOIN sku s ON s.id=k.sku
           WHERE k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%'"""
    )
    manual_today = q1(
        f"""SELECT COUNT(*) n, COUNT(DISTINCT k.order_no) b, COALESCE(SUM({MANUAL_PRICE_SQL}), 0) est
           FROM stock k LEFT JOIN sku s ON s.id=k.sku
           WHERE k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%' AND COALESCE(k.sold_at, 0) >= ?""",
        (today_start,),
    )
    manual_week = q1(
        f"""SELECT COUNT(*) n, COUNT(DISTINCT k.order_no) b, COALESCE(SUM({MANUAL_PRICE_SQL}), 0) est
           FROM stock k LEFT JOIN sku s ON s.id=k.sku
           WHERE k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%' AND COALESCE(k.sold_at, 0) >= ?""",
        (week_start,),
    )
    recent_manual_rows = q(
        f"""SELECT k.order_no AS batch_no, k.sku, COALESCE(s.title, k.sku) AS sku_title,
                  COUNT(*) AS qty, COALESCE(SUM({MANUAL_PRICE_SQL}), 0) AS est,
                  MAX(k.sold_at) AS sold_at
           FROM stock k LEFT JOIN sku s ON s.id=k.sku
           WHERE k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%'
           GROUP BY k.order_no, k.sku
           ORDER BY sold_at DESC LIMIT 8"""
    )

    cost_total = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs")
    cost_today = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE cost_date = ?", (today_str,))
    cost_week = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE cost_date >= ?", (week_str,))
    recent_cost_rows = q(
        "SELECT id, amount, note, cost_date, created_at FROM purchase_costs ORDER BY cost_date DESC, id DESC LIMIT 12"
    )

    users_row = q1("SELECT COUNT(*) n, COALESCE(SUM(balance),0) b FROM users")
    restock_row = q1("SELECT COUNT(*) n, COUNT(DISTINCT sku_id) s FROM restock_requests")

    total_sales_total_cents = rev_total["s"] + manual_total["est"]
    total_sales_today_cents = rev_today["s"] + manual_today["est"]
    total_sales_week_cents = rev_week["s"] + manual_week["est"]

    return {
        "today_date": today_str,
        "stock": {
            "available": (stock_row["available"] or 0) if stock_row else 0,
            "locked": (stock_row["locked"] or 0) if stock_row else 0,
            "sold": (stock_row["sold"] or 0) if stock_row else 0,
            "sold_manual": (stock_row["sold_manual"] or 0) if stock_row else 0,
            "sold_auto": (stock_row["sold_auto"] or 0) if stock_row else 0,
        },
        "cards": {
            "pending": cards.get("pending", 0),
            "verifying": cards.get("verifying", 0),
            "verified": cards.get("verified", 0),
            "rejected": cards.get("rejected", 0),
        },
        "topup": {
            "total": topup_total["s"] / 100,
            "total_count": topup_total["n"],
            "today": topup_today["s"] / 100,
            "today_count": topup_today["n"],
            "week": topup_week["s"] / 100,
            "week_count": topup_week["n"],
        },
        "revenue": {
            "total": rev_total["s"] / 100,
            "total_count": rev_total["n"],
            "today": rev_today["s"] / 100,
            "today_count": rev_today["n"],
            "week": rev_week["s"] / 100,
            "week_count": rev_week["n"],
        },
        "manual_dispatch": {
            "total_count": manual_total["n"],
            "total_batches": manual_total["b"],
            "total_est": manual_total["est"] / 100,
            "today_count": manual_today["n"],
            "today_batches": manual_today["b"],
            "today_est": manual_today["est"] / 100,
            "week_count": manual_week["n"],
            "week_batches": manual_week["b"],
            "week_est": manual_week["est"] / 100,
        },
        "total_sales": {
            "total": total_sales_total_cents / 100,
            "total_count": rev_total["n"] + manual_total["n"],
            "today": total_sales_today_cents / 100,
            "today_count": rev_today["n"] + manual_today["n"],
            "week": total_sales_week_cents / 100,
            "week_count": rev_week["n"] + manual_week["n"],
        },
        "cost": {
            "total": cost_total["s"] / 100,
            "total_count": cost_total["n"],
            "today": cost_today["s"] / 100,
            "today_count": cost_today["n"],
            "week": cost_week["s"] / 100,
            "week_count": cost_week["n"],
        },
        "profit": {
            "total": (total_sales_total_cents - cost_total["s"]) / 100,
            "today": (total_sales_today_cents - cost_today["s"]) / 100,
            "week": (total_sales_week_cents - cost_week["s"]) / 100,
        },
        "recent_manual": [
            {
                "batch_no": r["batch_no"],
                "sku": r["sku"],
                "sku_title": r["sku_title"],
                "qty": r["qty"],
                "est": r["est"] / 100,
                "sold_at": r["sold_at"],
            }
            for r in recent_manual_rows
        ],
        "recent_costs": [
            {
                "id": r["id"],
                "amount": r["amount"] / 100,
                "note": r["note"],
                "cost_date": r["cost_date"],
                "created_at": r["created_at"],
            }
            for r in recent_cost_rows
        ],
        "users": {
            "count": users_row["n"],
            "total_balance": users_row["b"] / 100,
        },
        "restock": {
            "total": restock_row["n"],
            "skus": restock_row["s"],
        },
        "verify_mode": cfg_verify_mode(),
        "recycler_ready": recycler_ready(),
        "dev": DEV,
    }


@app.post("/api/admin/costs")
def admin_cost_add(body: PurchaseCostIn, _: None = Depends(admin_guard)):
    now = int(time.time())
    cents = int(round(float(body.amount) * 100))
    if cents <= 0:
        raise HTTPException(400, "进货成本必须大于 0")
    cost_date = (body.cost_date or "").strip() or time.strftime("%Y-%m-%d", time.localtime(now))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cost_date):
        raise HTTPException(400, "日期格式须为 YYYY-MM-DD")
    note = (body.note or "").strip()[:120]
    with DB_LOCK, closing(conn()) as c:
        cur = c.execute(
            "INSERT INTO purchase_costs(amount, note, cost_date, created_at) VALUES(?,?,?,?)",
            (cents, note, cost_date, now),
        )
        c.commit()
        new_id = cur.lastrowid
    return {"ok": True, "id": new_id}


@app.delete("/api/admin/costs/{cost_id}")
def admin_cost_delete(cost_id: int, _: None = Depends(admin_guard)):
    n = x("DELETE FROM purchase_costs WHERE id=?", (cost_id,))
    if not n:
        raise HTTPException(404, "该成本记录不存在")
    return {"ok": True}


# ---------------------------------------------------------------------------
# 电子卡核验队列
# ---------------------------------------------------------------------------

@app.get("/api/admin/cards")
def admin_cards(status: str = "", limit: int = 100, _: None = Depends(admin_guard)):
    where, args = ("WHERE c.status=?", (status,)) if status else ("", ())
    rows = q(
        f"""SELECT c.id, c.sub_no, c.user_id, u.username, c.card_mask, c.claimed_face,
                   c.real_face, c.status, c.verify_mode, c.recycler_order_no,
                   c.reject_reason, c.created_at, c.verified_at
            FROM card_submissions c LEFT JOIN users u ON u.id = c.user_id
            {where}
            ORDER BY CASE c.status WHEN 'pending' THEN 0 WHEN 'verifying' THEN 1 ELSE 2 END, c.id DESC
            LIMIT ?""",
        args + (max(1, min(limit, 500)),),
    )
    return {
        "items": [
            {
                "id": r["id"],
                "sub_no": r["sub_no"],
                "username": r["username"] or f"UID#{r['user_id']}",
                "card_mask": r["card_mask"],
                "claimed_face": r["claimed_face"] / 100,
                "real_face": r["real_face"] / 100,
                "status": r["status"],
                "verify_mode": r["verify_mode"],
                "recycler_order_no": r["recycler_order_no"],
                "reject_reason": r["reject_reason"],
                "created_at": r["created_at"],
                "verified_at": r["verified_at"],
            }
            for r in rows
        ]
    }


@app.get("/api/admin/cards/{sub_no}/code")
def admin_card_reveal(sub_no: str, _: None = Depends(admin_guard)):
    r = q1("SELECT sub_no, card_enc, status FROM card_submissions WHERE sub_no=?", (sub_no,))
    if not r:
        raise HTTPException(404, "充值记录不存在")
    try:
        plain = dec(r["card_enc"], b"giftcard")
    except Exception:
        raise HTTPException(500, "解密失败：主密钥不匹配")
    return {
        "sub_no": r["sub_no"],
        "code_raw": plain,
        "code_formatted": format_card_code(plain),
        "status": r["status"],
    }


@app.post("/api/admin/cards/{sub_no}/approve")
def admin_card_approve(sub_no: str, body: CardApproveIn, _: None = Depends(admin_guard)):
    cents = int(round(body.real_face * 100))
    if cents <= 0:
        raise HTTPException(400, "实测面额必须大于 0")
    ok = credit_card_submission(sub_no, cents, "manual")
    if not ok:
        raise HTTPException(409, "该卡密不存在，或已核验/已驳回，无法重复入账")
    return {"ok": True, "sub_no": sub_no, "real_face": cents / 100}


@app.post("/api/admin/cards/{sub_no}/reject")
def admin_card_reject(sub_no: str, body: CardRejectIn, _: None = Depends(admin_guard)):
    ok = reject_card_submission(sub_no, body.reason)
    if not ok:
        raise HTTPException(409, "该卡密不存在，或已核验/已驳回")
    return {"ok": True, "sub_no": sub_no}


# ---------------------------------------------------------------------------
# 购卡链接管理（可维护的京东E卡等官方面额链接）
# ---------------------------------------------------------------------------

@app.get("/api/admin/card-links")
def admin_card_links(_: None = Depends(admin_guard)):
    rows = q("SELECT id, title, face_value, url, note, active, sort FROM card_links ORDER BY sort ASC, face_value ASC, id ASC")
    return {
        "items": [
            {
                "id": r["id"],
                "title": r["title"],
                "face_value": r["face_value"] / 100,
                "url": r["url"],
                "note": r["note"],
                "active": bool(r["active"]),
                "sort": r["sort"],
            }
            for r in rows
        ]
    }


@app.post("/api/admin/card-links")
def admin_card_link_upsert(body: CardLinkIn, _: None = Depends(admin_guard)):
    title = body.title.strip()
    url = body.url.strip()
    cents = int(round(body.face_value * 100))
    if not title:
        raise HTTPException(400, "链接名称必填")
    if cents <= 0:
        raise HTTPException(400, "面额必须大于 0")
    if not re.match(r"^https?://", url, re.I):
        raise HTTPException(400, "链接必须以 http:// 或 https:// 开头")

    act = 1 if body.active else 0
    if body.id:
        n = x(
            "UPDATE card_links SET title=?, face_value=?, url=?, note=?, active=?, sort=? WHERE id=?",
            (title, cents, url, body.note.strip(), act, body.sort, body.id),
        )
        if not n:
            raise HTTPException(404, "链接不存在")
        return {"ok": True, "id": body.id}

    with DB_LOCK, closing(conn()) as c:
        cur = c.execute(
            "INSERT INTO card_links(title, face_value, url, note, active, sort) VALUES(?,?,?,?,?,?)",
            (title, cents, url, body.note.strip(), act, body.sort),
        )
        c.commit()
        return {"ok": True, "id": cur.lastrowid}


@app.patch("/api/admin/card-links/{link_id}/active")
def admin_card_link_active(link_id: int, body: CardLinkActiveIn, _: None = Depends(admin_guard)):
    n = x("UPDATE card_links SET active=? WHERE id=?", (1 if body.active else 0, link_id))
    if not n:
        raise HTTPException(404, "链接不存在")
    return {"ok": True}


@app.delete("/api/admin/card-links/{link_id}")
def admin_card_link_delete(link_id: int, _: None = Depends(admin_guard)):
    n = x("DELETE FROM card_links WHERE id=?", (link_id,))
    if not n:
        raise HTTPException(404, "链接不存在")
    return {"ok": True}


# ---------------------------------------------------------------------------
# 商品与库存管理
# ---------------------------------------------------------------------------

@app.get("/api/admin/skus")
def admin_skus(_: None = Depends(admin_guard)):
    now = int(time.time())
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.detail, s.notice, s.price, s.promo_price, s.promo_ends_at,
                  s.badge, s.active, s.sort,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='available') AS avail,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='locked') AS locked,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='sold') AS sold,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%') AS sold_manual,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='sold' AND COALESCE(k.order_no,'') NOT LIKE 'MANUAL%') AS sold_auto,
                  (SELECT COUNT(*) FROM restock_requests r WHERE r.sku_id=s.id) AS restock_count
           FROM sku s ORDER BY s.sort ASC, s.id ASC"""
    )
    items = []
    for r in rows:
        pr = resolve_sku_pricing(r, now)
        items.append(
            {
                "id": r["id"],
                "title": r["title"],
                "subtitle": r["subtitle"],
                "detail": r["detail"] or "",
                "notice": r["notice"] or "",
                "price": r["price"] / 100,
                "effective_price": pr["effective_cents"] / 100,
                "promo_price": (pr["promo_cents"] / 100) if pr["promo_cents"] is not None else None,
                "promo_ends_at": pr["promo_ends_at"],
                "promo_active": pr["promo_active"],
                "badge": r["badge"],
                "active": bool(r["active"]),
                "sort": r["sort"],
                "available": r["avail"],
                "locked": r["locked"],
                "sold": r["sold"],
                "sold_manual": r["sold_manual"],
                "sold_auto": r["sold_auto"],
                "restock_count": r["restock_count"],
            }
        )
    return {"items": items, "server_now": now}


@app.post("/api/admin/skus")
def admin_sku_upsert(body: SkuIn, _: None = Depends(admin_guard)):
    title = body.title.strip()
    if not title:
        raise HTTPException(400, "商品标题必填")
    sid = body.id.strip()
    if sid:
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{1,31}", sid):
            raise HTTPException(400, "id 只能用小写字母、数字和 - _，2~32 位")
    else:
        for _ in range(10):
            cand = "p-" + secrets.token_hex(4)
            if not q1("SELECT 1 FROM sku WHERE id=?", (cand,)):
                sid = cand
                break
    cents = int(round(body.price * 100))
    if cents <= 0:
        raise HTTPException(400, "原价必须大于 0")
    promo_cents: int | None = None
    promo_ends_at: int | None = None
    if body.promo_price is not None:
        promo_cents = int(round(body.promo_price * 100))
        if promo_cents <= 0:
            raise HTTPException(400, "限时价必须大于 0")
        if promo_cents >= cents:
            raise HTTPException(400, "限时价必须低于原价")
        if body.promo_ends_at is not None and body.promo_ends_at > 0:
            promo_ends_at = int(body.promo_ends_at)
    existing = q1("SELECT active, sort FROM sku WHERE id=?", (sid,))
    act = (1 if body.active else 0) if body.active is not None else (existing["active"] if existing else 1)
    if body.sort is not None:
        sort_val = body.sort
    elif existing:
        sort_val = existing["sort"]
    else:
        mx = q1("SELECT COALESCE(MAX(sort), 0) m FROM sku")["m"]
        sort_val = int(mx) + 10
    x(
        """INSERT INTO sku(id,title,subtitle,detail,notice,price,promo_price,promo_ends_at,badge,active,sort)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             title=excluded.title, subtitle=excluded.subtitle,
             detail=excluded.detail, notice=excluded.notice,
             price=excluded.price, promo_price=excluded.promo_price,
             promo_ends_at=excluded.promo_ends_at, badge=excluded.badge,
             active=excluded.active, sort=excluded.sort""",
        (
            sid,
            title,
            body.subtitle.strip(),
            body.detail.strip(),
            body.notice.strip(),
            cents,
            promo_cents,
            promo_ends_at,
            body.badge.strip(),
            act,
            sort_val,
        ),
    )
    return {"ok": True, "id": sid}


@app.patch("/api/admin/skus/{sid}/active")
def admin_sku_set_active(sid: str, body: SkuActiveIn, _: None = Depends(admin_guard)):
    n = x("UPDATE sku SET active=? WHERE id=?", (1 if body.active else 0, sid))
    if not n:
        raise HTTPException(404, "商品不存在")
    return {"ok": True, "id": sid, "active": body.active}


@app.post("/api/admin/skus/reorder")
def admin_sku_reorder(body: SkuReorderIn, _: None = Depends(admin_guard)):
    ids = [i.strip() for i in body.ids if i and i.strip()]
    if not ids:
        raise HTTPException(400, "排序列表不能为空")
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        for idx, sid in enumerate(ids):
            c.execute("UPDATE sku SET sort=? WHERE id=?", ((idx + 1) * 10, sid))
        c.execute("COMMIT")
    return {"ok": True, "count": len(ids)}


@app.delete("/api/admin/skus/{sid}/hard")
def admin_sku_purge(sid: str, _: None = Depends(admin_guard)):
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        c.execute("DELETE FROM stock WHERE sku=?", (sid,))
        c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sid,))
        c.execute("DELETE FROM sku WHERE id=?", (sid,))
        c.execute("COMMIT")
    return {"ok": True, "id": sid}


@app.post("/api/admin/stock")
def admin_stock_add_one(body: StockOneIn, _: None = Depends(admin_guard)):
    sku = body.sku.strip()
    if not q1("SELECT 1 FROM sku WHERE id=?", (sku,)):
        raise HTTPException(404, "商品不存在")
    if not body.payload or not body.payload.strip():
        raise HTTPException(400, "内容不能为空")
    with DB_LOCK, closing(conn()) as c:
        existing = c.execute("SELECT id, payload FROM stock WHERE sku=? AND status='available'", (sku,)).fetchall()
        for row in existing:
            try:
                if dec(row["payload"], b"stock") == body.payload:
                    raise HTTPException(409, f"重复入库：该账号原文已在未出货库存中（#{row['id']}）")
            except HTTPException:
                raise
            except Exception:
                pass
        cur = c.execute("INSERT INTO stock(sku,payload) VALUES(?,?)", (sku, enc(body.payload, b"stock")))
        c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sku,))
        c.commit()
        new_id = cur.lastrowid
    return {"ok": True, "id": new_id, "sku": sku}


@app.get("/api/admin/stock")
def admin_stock(sku: str = "", status: str = "", limit: int = 200, _: None = Depends(admin_guard)):
    conds, args = [], []
    if sku:
        conds.append("k.sku=?")
        args.append(sku)
    if status == "sold_manual":
        conds.append("k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%'")
    elif status == "sold_auto":
        conds.append("k.status='sold' AND COALESCE(k.order_no,'') NOT LIKE 'MANUAL%'")
    elif status:
        conds.append("k.status=?")
        args.append(status)
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    rows = q(
        f"""SELECT k.id, k.sku, s.title AS sku_title, k.status, k.order_no, k.locked_at, k.sold_at
            FROM stock k LEFT JOIN sku s ON s.id=k.sku {where}
            ORDER BY k.id DESC LIMIT ?""",
        tuple(args) + (max(1, min(limit, 500)),),
    )

    counts = None
    if sku:
        cr = q1(
            """SELECT
                  SUM(CASE WHEN status='available' THEN 1 ELSE 0 END) AS available,
                  SUM(CASE WHEN status='locked' THEN 1 ELSE 0 END) AS locked,
                  SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_manual,
                  SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') NOT LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_auto
               FROM stock WHERE sku=?""",
            (sku,),
        )
        counts = {
            "available": (cr["available"] or 0) if cr else 0,
            "locked": (cr["locked"] or 0) if cr else 0,
            "sold_manual": (cr["sold_manual"] or 0) if cr else 0,
            "sold_auto": (cr["sold_auto"] or 0) if cr else 0,
        }

    def _dispatch_type(r):
        if r["status"] == "sold":
            return "manual" if str(r["order_no"] or "").startswith("MANUAL") else "auto"
        return r["status"]

    return {
        "counts": counts,
        "items": [
            {
                "id": r["id"],
                "sku": r["sku"],
                "sku_title": r["sku_title"] or r["sku"],
                "status": r["status"],
                "dispatch_type": _dispatch_type(r),
                "order_no": r["order_no"],
                "locked_at": r["locked_at"],
                "sold_at": r["sold_at"],
            }
            for r in rows
        ],
    }


@app.get("/api/admin/stock/batch/{batch_no}")
def admin_stock_batch_detail(batch_no: str, _: None = Depends(admin_guard)):
    bn = batch_no.strip()
    if not bn.startswith("MANUAL"):
        raise HTTPException(400, "仅支持查询人工出货批次")
    rows = q(
        "SELECT id, sku, payload, sold_at FROM stock WHERE status='sold' AND order_no=? ORDER BY id ASC",
        (bn,),
    )
    if not rows:
        raise HTTPException(404, "该人工出货批次不存在或已全部撤销")
    items = []
    for r in rows:
        try:
            plain = dec(r["payload"], b"stock")
        except Exception:
            plain = "[解密失败：主密钥不匹配]"
        items.append({"id": r["id"], "sku": r["sku"], "sold_at": r["sold_at"], "payload": plain})
    return {"ok": True, "batch_no": bn, "count": len(items), "items": items}


@app.get("/api/admin/stock/{item_id}")
def admin_stock_detail(item_id: int, _: None = Depends(admin_guard)):
    r = q1("SELECT id, sku, payload, status, order_no, locked_at, sold_at FROM stock WHERE id=?", (item_id,))
    if not r:
        raise HTTPException(404, "库存不存在")
    try:
        plain = dec(r["payload"], b"stock")
    except Exception:
        plain = "[解密失败：主密钥不匹配]"
    dispatch_type = (
        ("manual" if str(r["order_no"] or "").startswith("MANUAL") else "auto")
        if r["status"] == "sold"
        else r["status"]
    )
    return {
        "id": r["id"],
        "sku": r["sku"],
        "status": r["status"],
        "dispatch_type": dispatch_type,
        "order_no": r["order_no"],
        "locked_at": r["locked_at"],
        "sold_at": r["sold_at"],
        "payload": plain,
    }


@app.put("/api/admin/stock/{item_id}")
def admin_stock_update(item_id: int, body: StockEditIn, _: None = Depends(admin_guard)):
    if not body.payload or not body.payload.strip():
        raise HTTPException(400, "内容不能为空")
    n = x("UPDATE stock SET payload=? WHERE id=? AND status='available'", (enc(body.payload, b"stock"), item_id))
    if not n:
        raise HTTPException(409, "不存在，或已售出无法修改")
    return {"ok": True, "id": item_id}


@app.post("/api/admin/stock/manual-dispatch")
def admin_stock_manual_dispatch(body: StockManualDispatchIn, _: None = Depends(admin_guard)):
    now = int(time.time())
    batch_no = gen_id("MANUAL")
    raw_ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    sku = (body.sku or "").strip()
    qty = int(body.qty or 0)

    if not raw_ids and not (sku and qty > 0):
        raise HTTPException(400, "请指定出货数量，或勾选要出货的库存")
    if qty > 500 or len(raw_ids) > 500:
        raise HTTPException(400, "单次人工出货最多 500 条")

    custom_price_cents: int | None = None
    if body.unit_price is not None:
        if body.unit_price < 0:
            raise HTTPException(400, "单价不能为负数")
        custom_price_cents = int(round(float(body.unit_price) * 100))

    picked: list[dict[str, Any]] = []
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            if raw_ids:
                placeholders = ",".join("?" for _ in raw_ids)
                rows = c.execute(
                    f"SELECT id, sku, status, payload FROM stock WHERE id IN ({placeholders}) ORDER BY id ASC",
                    tuple(raw_ids),
                ).fetchall()
                if len(rows) != len(raw_ids):
                    c.execute("ROLLBACK")
                    raise HTTPException(404, "部分勾选的库存不存在，请刷新后重试")
                bad_ids = [r["id"] for r in rows if r["status"] != "available"]
                if bad_ids:
                    c.execute("ROLLBACK")
                    sample = "、".join(f"#{i}" for i in bad_ids[:5])
                    more = f" 等 {len(bad_ids)} 条" if len(bad_ids) > 5 else ""
                    raise HTTPException(409, f"库存 {sample}{more} 已出货或不可用，无法重复出货")
            else:
                if not c.execute("SELECT 1 FROM sku WHERE id=?", (sku,)).fetchone():
                    c.execute("ROLLBACK")
                    raise HTTPException(404, "商品不存在")
                rows = c.execute(
                    "SELECT id, sku, status, payload FROM stock WHERE sku=? AND status='available' ORDER BY id ASC LIMIT ?",
                    (sku, qty),
                ).fetchall()
                if len(rows) < qty:
                    c.execute("ROLLBACK")
                    raise HTTPException(409, f"未出货库存不足：当前仅剩 {len(rows)} 条，无法出货 {qty} 条")

            sku_price_cache: dict[str, int] = {}
            for r in rows:
                if custom_price_cents is not None:
                    u_cents = custom_price_cents
                else:
                    sid = r["sku"]
                    if sid not in sku_price_cache:
                        srow = c.execute("SELECT price, promo_price, promo_ends_at FROM sku WHERE id=?", (sid,)).fetchone()
                        sku_price_cache[sid] = resolve_sku_pricing(srow, now)["effective_cents"] if srow else 0
                    u_cents = sku_price_cache[sid]
                cur = c.execute(
                    "UPDATE stock SET status='sold', locked_at=?, sold_at=?, order_no=?, sold_price=? WHERE id=? AND status='available'",
                    (now, now, batch_no, u_cents, r["id"]),
                )
                if cur.rowcount != 1:
                    c.execute("ROLLBACK")
                    raise HTTPException(409, "库存状态刚刚发生变化，请刷新后重试")
            c.execute("COMMIT")
            for r in rows:
                try:
                    plain = dec(r["payload"], b"stock")
                except Exception:
                    plain = "[解密失败：主密钥不匹配]"
                picked.append({"id": r["id"], "sku": r["sku"], "payload": plain})
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"人工出货失败: {e}")

    return {
        "ok": True,
        "batch_no": batch_no,
        "count": len(picked),
        "skipped": 0,
        "items": picked,
    }


@app.post("/api/admin/stock/batch-restore")
def admin_stock_batch_restore(body: StockBatchRestoreIn, _: None = Depends(admin_guard)):
    batch_no = (body.batch_no or "").strip()
    raw_ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    if not batch_no and not raw_ids:
        raise HTTPException(400, "请指定要撤销的批号或库存条目")

    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            if batch_no:
                if not batch_no.startswith("MANUAL"):
                    c.execute("ROLLBACK")
                    raise HTTPException(409, "仅支持撤销人工出货批次，站内自动出货订单不可退回")
                rows = c.execute(
                    "SELECT id FROM stock WHERE status='sold' AND order_no=?",
                    (batch_no,),
                ).fetchall()
                if not rows:
                    c.execute("ROLLBACK")
                    raise HTTPException(404, "该批次没有可撤销的人工出货库存")
                target_ids = [r["id"] for r in rows]
            else:
                ph = ",".join("?" for _ in raw_ids)
                rows = c.execute(
                    f"SELECT id, status, order_no FROM stock WHERE id IN ({ph})",
                    tuple(raw_ids),
                ).fetchall()
                if not rows:
                    c.execute("ROLLBACK")
                    raise HTTPException(404, "未找到对应库存")
                bad = [
                    r["id"]
                    for r in rows
                    if r["status"] != "sold" or not str(r["order_no"] or "").startswith("MANUAL")
                ]
                if bad:
                    c.execute("ROLLBACK")
                    raise HTTPException(409, "仅支持撤销人工出货的库存，自动出货订单或未出货条目不可撤销")
                target_ids = [r["id"] for r in rows]

            ph = ",".join("?" for _ in target_ids)
            c.execute(
                f"UPDATE stock SET status='available', order_no=NULL, locked_at=NULL, sold_at=NULL, sold_price=NULL WHERE id IN ({ph})",
                tuple(target_ids),
            )
            c.execute("COMMIT")
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"批量撤销失败: {e}")

    return {"ok": True, "restored": len(target_ids), "ids": target_ids}


@app.post("/api/admin/stock/{item_id}/restore")
def admin_stock_restore(item_id: int, _: None = Depends(admin_guard)):
    r = q1("SELECT id, status, order_no FROM stock WHERE id=?", (item_id,))
    if not r:
        raise HTTPException(404, "库存不存在")
    if r["status"] != "sold" or not str(r["order_no"] or "").startswith("MANUAL"):
        raise HTTPException(409, "仅支持退回人工出货的库存，站内真实买家订单不可退回")
    x(
        "UPDATE stock SET status='available', order_no=NULL, locked_at=NULL, sold_at=NULL, sold_price=NULL WHERE id=?",
        (item_id,),
    )
    return {"ok": True, "id": item_id}


@app.delete("/api/admin/stock/{item_id}")
def admin_stock_delete(item_id: int, _: None = Depends(admin_guard)):
    r = q1("SELECT id, status, order_no FROM stock WHERE id=?", (item_id,))
    if not r:
        raise HTTPException(404, "库存不存在")
    if r["status"] == "locked":
        raise HTTPException(409, "锁定中的库存无法删除")
    if r["status"] == "sold" and not str(r["order_no"] or "").startswith("MANUAL"):
        raise HTTPException(409, "站内自动出货的订单库存不可删除，以免买家无法查看卡密")
    x("DELETE FROM stock WHERE id=?", (item_id,))
    return {"ok": True}


@app.post("/api/admin/stock/batch-delete")
def admin_stock_batch_delete(body: StockBatchDeleteIn, _: None = Depends(admin_guard)):
    ids = list(dict.fromkeys(int(i) for i in body.ids if isinstance(i, int) and int(i) > 0))
    if not ids:
        raise HTTPException(400, "未选择任何库存")
    placeholders = ",".join("?" for _ in ids)
    rows = q(f"SELECT id, status, order_no FROM stock WHERE id IN ({placeholders})", tuple(ids))
    protected = [
        r["id"]
        for r in rows
        if r["status"] == "locked" or (r["status"] == "sold" and not str(r["order_no"] or "").startswith("MANUAL"))
    ]
    if protected:
        raise HTTPException(409, "包含锁定中或站内自动出货的订单库存，无法删除")
    deleted = x(f"DELETE FROM stock WHERE id IN ({placeholders})", tuple(ids))
    return {"ok": True, "deleted": deleted}


# ---------------------------------------------------------------------------
# 订单查询与导出
# ---------------------------------------------------------------------------

@app.get("/api/admin/orders")
def admin_orders(q_str: str = "", limit: int = 100, _: None = Depends(admin_guard)):
    conds, args = [], []
    kw = q_str.strip()
    if kw:
        conds.append("(o.order_no LIKE ? OR o.sku LIKE ? OR s.title LIKE ? OR u.username LIKE ?)")
        like = f"%{kw}%"
        args.extend([like, like, like, like])
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    rows = q(
        f"""SELECT o.order_no, o.sku, o.amount, o.status, o.created_at, o.paid_at,
                   o.viewed, o.agreed_at, o.delivered_sha, o.first_view_at, o.confirmed_at,
                   s.title, u.username
            FROM orders o
            LEFT JOIN sku s ON s.id=o.sku
            LEFT JOIN users u ON u.id=o.user_id
            {where}
            ORDER BY o.created_at DESC LIMIT ?""",
        tuple(args) + (max(1, min(limit, 500)),),
    )
    return {
        "items": [
            {
                "order_no": r["order_no"],
                "username": r["username"] or "—",
                "sku": r["sku"],
                "title": r["title"] or r["sku"],
                "amount": r["amount"] / 100,
                "status": r["status"],
                "created_at": r["created_at"],
                "paid_at": r["paid_at"],
                "agreed_at": r["agreed_at"],
                "delivered_sha": r["delivered_sha"],
                "first_view_at": r["first_view_at"],
                "confirmed_at": r["confirmed_at"],
                "viewed": bool(r["viewed"]),
            }
            for r in rows
        ]
    }


@app.get("/api/admin/orders/export")
def admin_orders_export(_: None = Depends(admin_guard)):
    rows = q(
        """SELECT o.order_no, u.username, o.sku, s.title, o.amount, o.status, o.created_at, o.confirmed_at
           FROM orders o LEFT JOIN sku s ON s.id=o.sku LEFT JOIN users u ON u.id=o.user_id
           ORDER BY o.created_at DESC LIMIT 2000"""
    )
    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.writer(buf)
    w.writerow(["订单号", "买家用户名", "商品ID", "商品标题", "金额", "状态", "下单时间", "确认保存时间"])
    for r in rows:
        t_c = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(r["created_at"])) if r["created_at"] else ""
        t_f = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(r["confirmed_at"])) if r["confirmed_at"] else ""
        w.writerow([r["order_no"], r["username"] or "", r["sku"], r["title"] or "", f"{r['amount'] / 100:.2f}", r["status"], t_c, t_f])
    return PlainTextResponse(
        buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="orders.csv"'},
    )


# ---------------------------------------------------------------------------
# 店铺设置 & 危险区
# ---------------------------------------------------------------------------

@app.get("/api/admin/settings")
def admin_get_settings(_: None = Depends(admin_guard)):
    rc = cfg_recycler()
    return {
        "verify_mode": cfg_verify_mode(),
        "require_claimed_face": cfg_require_claimed_face(),
        "pay_contact": cfg_pay_contact(),
        "recycler_api_base": rc["api_base"],
        "recycler_mch_id": rc["mch_id"],
        "recycler_api_key_set": bool(rc["api_key"]),
        "recycler_notify_url": rc["notify_url"],
        "recycler_card_type": rc["card_type"],
        "recycler_ready": recycler_ready(),
        "dev": DEV,
        "env_password": bool(ENV_ADMIN_PASSWORD),
    }


@app.post("/api/admin/settings")
def admin_save_settings(body: SettingsIn, _: None = Depends(admin_guard)):
    mode = body.verify_mode.strip().lower()
    if mode not in ("manual", "recycler_api"):
        raise HTTPException(400, "核验模式只能是 manual 或 recycler_api")
    set_setting("verify_mode", mode)
    set_setting("require_claimed_face", "1" if body.require_claimed_face else "0")
    set_setting("pay_contact", body.pay_contact.strip())
    set_setting("recycler_api_base", body.recycler_api_base.strip().rstrip("/"))
    set_setting("recycler_mch_id", body.recycler_mch_id.strip())
    if body.recycler_api_key.strip():
        set_setting("recycler_api_key", body.recycler_api_key.strip())
    set_setting("recycler_notify_url", body.recycler_notify_url.strip())
    set_setting("recycler_card_type", body.recycler_card_type.strip() or "JDE")
    return {"ok": True}


@app.post("/api/admin/reset")
def admin_reset(body: ResetIn, _: None = Depends(admin_guard)):
    if body.confirm.strip().upper() != "RESET":
        raise HTTPException(400, "确认词不对，需要输入 RESET")
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        for t in ("stock", "orders", "sku", "restock_requests", "card_submissions", "wallet_logs", "user_sessions", "users", "purchase_costs"):
            c.execute(f"DELETE FROM {t}")
        c.execute("COMMIT")
    return {"ok": True, "note": "商品、库存、订单、卡密与用户钱包已清空；购卡链接与后台密码保留"}


# ---------------------------------------------------------------------------
# 静态页托管
# ---------------------------------------------------------------------------

app.mount("/admin/assets", StaticFiles(directory=str(ADMIN_DIR)), name="admin_assets")


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/", StaticFiles(directory=str(WEB), html=True), name="web")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="info")
