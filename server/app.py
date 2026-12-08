#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BlameThem.shop —— 支付宝经营码（码支付 / 易支付协议）全自动发货与申诉留痕后端
=============================================================================

核心能力：
  1. 接入 pay.xioz.cn（/xpay/epay/ 易支付兼容协议），仅开启支付宝通道，24 小时自动收款秒发
  2. 全链路防纠纷留痕：记录买前勾选协议时间戳/版本/原文、买家 IP/设备 UA、精确实付金额、
     平台流水号、自动发货脱敏指纹、查看次数及「一键复制」打点，支持后台一键生成多图申诉举证套件
  3. 买家免登录凭订单号随时复查提货（带按 IP 防爆破限流 + 主动查单兜底）
  4. 保留完整的仓库补货、人工出货/撤销出货、工作台、进货成本与营收净利统计
  5. 后台物理隔离（/admin）+ 买家静态站托管（/）
"""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import os
import re
import secrets
import sqlite3
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict, deque
from contextlib import closing
from pathlib import Path
from typing import Any
from urllib.parse import quote
from xml.sax.saxutils import escape as xml_escape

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
UPLOADS_DIR = BASE / "uploads"
DOUYIN_GROUP_TTL_SEC = 7 * 86400
DEFAULT_DOUYIN_GROUP_ID = "997068769557"
DEFAULT_DOUYIN_OWNER_ID = "allforhumans"
DB_PATH = os.environ.get("DB_PATH", str(BASE / "shop.db"))
KEY_FILE = BASE / ".master.key"

PORT = int(os.environ.get("PORT", "8000"))
DEV = os.environ.get("DEV", "0") == "1"

IP_SALT = os.environ.get("IP_SALT", "change-me-" + secrets.token_hex(4))
ADMIN_DIR = BASE / "admin"
ADMIN_COOKIE = "bt_admin_sid"
SESSION_TTL = 30 * 86400
ENV_ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "").strip()
ENV_EPAY_GATEWAY = os.environ.get("EPAY_GATEWAY", "").strip().rstrip("/")
ENV_EPAY_PID = os.environ.get("EPAY_PID", "").strip()
ENV_EPAY_KEY = os.environ.get("EPAY_KEY", "").strip()
ENV_SITE_ORIGIN = os.environ.get("SITE_ORIGIN", "").strip().rstrip("/")

DEFAULT_EPAY_GATEWAY = "https://pay.xioz.cn"
DEFAULT_MERCHANT_NAME = "数字服务工作室"
DEFAULT_MERCHANT_CATEGORY = "信息技术 / 数字内容服务"
DEFAULT_PAY_NAME = "数字资料解锁-即时交付售出不退不换"
DEFAULT_RULE_BANNER = "本商品为在线即时交付数字凭证，无实体快递物流，一经发出无法回收，售出不退不换、无任何售后。"
DEFAULT_AGREE_TEXT = "我已知晓并确认：支付宝扫码后需手动输入并严格核对页面显示的精确金额（金额不对无法自动发货）；支付成功后系统自动发放数字凭证，即视为履约完成，不支持任何理由退款、换货或售后。"
AGREE_VER = "v2026.12"
ORDER_TTL_SEC = 15 * 60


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


def client_ip(req: Request) -> str:
    """获取买家真实 IP（优先反代头 X-Forwarded-For / X-Real-IP）。"""
    xff = (req.headers.get("x-forwarded-for") or "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first[:64]
    xri = (req.headers.get("x-real-ip") or "").strip()
    if xri:
        return xri[:64]
    return ((req.client.host if req.client else "0.0.0.0") or "0.0.0.0")[:64]


def client_ua(req: Request) -> str:
    return (req.headers.get("user-agent") or "").strip()[:300]


def ip_tag(req: Request) -> str:
    ip = client_ip(req)
    return hashlib.sha256((IP_SALT + ip).encode()).hexdigest()[:16]


def normalize_order_no(raw: str) -> str:
    """清洗本站订单号：去空格/横杠，要求 6~40 位字母或数字。"""
    cleaned = re.sub(r"[\s\-]+", "", (raw or "").strip()).upper()
    if not re.fullmatch(r"[A-Za-z0-9]{6,40}", cleaned):
        raise HTTPException(400, "订单号格式不对：请粘贴正确的订单号")
    return cleaned


def normalize_stock_pool(raw: str | None) -> str:
    return "manual" if str(raw or "").strip().lower() == "manual" else "auto"


def mask_delivered_text(plain: str) -> str:
    """生成用于申诉举证单的脱敏摘要（绝不泄露账号密码原文）。"""
    s = re.sub(r"\s+", " ", (plain or "").strip())
    if not s:
        return "***"
    if len(s) <= 8:
        return s[:1] + "***" + s[-1:]
    return s[:3] + "***" + s[-3:]


def detect_epay_device(ua: str) -> str:
    low = (ua or "").lower()
    if "alipayclient" in low:
        return "alipay"
    if "micromessenger" in low:
        return "wechat"
    if "qq/" in low:
        return "qq"
    if any(k in low for k in ("iphone", "ipad", "android", "mobile")):
        return "mobile"
    return "pc"


def truncate_utf8_bytes(text: str, max_bytes: int = 120) -> str:
    raw = (text or "").strip().encode("utf-8")
    if len(raw) <= max_bytes:
        return raw.decode("utf-8")
    return raw[:max_bytes].decode("utf-8", errors="ignore")


def epay_sign(params: dict[str, Any], key: str) -> str:
    """pay.xioz.cn / 易支付 MD5 签名（ASCII 升序拼接 + 末尾直拼 KEY + 小写 MD5）。"""
    items = sorted(
        (k, str(v))
        for k, v in params.items()
        if k not in ("sign", "sign_type") and v is not None and str(v) != ""
    )
    raw = "&".join(f"{k}={v}" for k, v in items) + key
    return hashlib.md5(raw.encode("utf-8")).hexdigest()


def _http_post_form_json(url: str, data: dict[str, Any], timeout: int = 12) -> dict[str, Any]:
    encoded = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={
            "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
            "User-Agent": "BlameThem-EpayClient/1.0",
        },
        method="POST",
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            body = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        print(f"[epay] POST {url} HTTP {e.code}: {body[:200]}", flush=True)
        raise HTTPException(503, f"支付网关返回异常 HTTP {e.code}")
    except Exception as e:
        print(f"[epay] POST {url} failed: {e}", flush=True)
        raise HTTPException(503, f"无法连接支付网关：{e}")
    try:
        return json.loads(body)
    except Exception:
        print(f"[epay] POST {url} non-JSON: {body[:200]}", flush=True)
        raise HTTPException(503, "支付网关返回非 JSON 数据，请稍后重试")


def _http_get_json(url: str, timeout: int = 10) -> dict[str, Any]:
    req = urllib.request.Request(url, headers={"User-Agent": "BlameThem-EpayClient/1.0"}, method="GET")
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            body = resp.read().decode("utf-8", errors="replace")
    except Exception as e:
        print(f"[epay] GET {url} failed: {e}", flush=True)
        raise HTTPException(503, f"查询支付网关失败：{e}")
    try:
        return json.loads(body)
    except Exception:
        print(f"[epay] GET {url} non-JSON: {body[:200]}", flush=True)
        raise HTTPException(503, "支付网关返回非 JSON 数据，请稍后重试")


# ============================================================================
# 内存滑动窗口限流（防爆破扫号）
# ============================================================================

_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)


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


def rate_check_only(key: str, limit: int, window_sec: int, msg: str = "操作过于频繁，请稍后再试") -> None:
    now = time.time()
    cutoff = now - window_sec
    with _RATE_LOCK:
        q_ = _RATE_BUCKETS[key]
        while q_ and q_[0] < cutoff:
            q_.popleft()
        if len(q_) >= limit:
            raise HTTPException(429, msg)


def rate_record(key: str, window_sec: int) -> None:
    now = time.time()
    cutoff = now - window_sec
    with _RATE_LOCK:
        q_ = _RATE_BUCKETS[key]
        while q_ and q_[0] < cutoff:
            q_.popleft()
        q_.append(now)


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
  manual_enabled INTEGER NOT NULL DEFAULT 1,
  manual_surcharge INTEGER NOT NULL DEFAULT 2000,
  sort          INTEGER DEFAULT 100
);

CREATE TABLE IF NOT EXISTS stock (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sku        TEXT NOT NULL,
  payload    BLOB NOT NULL,            -- AES-GCM 密文
  status     TEXT NOT NULL DEFAULT 'available',   -- available / locked / sold
  pool       TEXT NOT NULL DEFAULT 'auto',        -- auto(自助仓) / manual(人工仓)
  order_no   TEXT,                     -- MANUAL* 人工出货 / BT* 站内扫码自动发货 / 历史订单
  locked_at  INTEGER,
  sold_at    INTEGER,
  sold_price INTEGER                   -- 实际成交/出货单价（分，可空）
);
CREATE INDEX IF NOT EXISTS idx_stock_pick ON stock(sku, status, id);
CREATE INDEX IF NOT EXISTS idx_stock_order ON stock(order_no);

CREATE TABLE IF NOT EXISTS orders (
  order_no       TEXT PRIMARY KEY,
  user_id        INTEGER,
  sku            TEXT NOT NULL,
  sku_title      TEXT DEFAULT '',
  pay_name       TEXT DEFAULT '',
  qty            INTEGER NOT NULL DEFAULT 1,
  amount         INTEGER NOT NULL,
  actual_money   TEXT DEFAULT '',
  pay_type       TEXT DEFAULT 'alipay',
  epay_trade_no  TEXT DEFAULT '',
  api_trade_no   TEXT DEFAULT '',
  pay_url        TEXT DEFAULT '',
  qrcode_url     TEXT DEFAULT '',
  address        TEXT DEFAULT 'ALIPAY',
  secret_hash    TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'pending', -- pending / delivered / expired
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL DEFAULT 0,
  paid_at        INTEGER,
  delivered_at   INTEGER,
  txid           TEXT UNIQUE,
  ip_tag         TEXT,
  client_ip      TEXT DEFAULT '',
  client_ua      TEXT DEFAULT '',
  viewed         INTEGER DEFAULT 0,
  agreed_at      INTEGER,
  agree_ver      TEXT,
  agree_text     TEXT DEFAULT '',
  delivered_sha  TEXT,
  delivered_mask TEXT DEFAULT '',
  first_view_at  INTEGER,
  last_claim_at  INTEGER,
  claim_count    INTEGER NOT NULL DEFAULT 0,
  view_ip        TEXT,
  view_ua        TEXT DEFAULT '',
  first_copy_at  INTEGER,
  copy_count     INTEGER NOT NULL DEFAULT 0,
  copy_ip        TEXT DEFAULT '',
  confirmed_at   INTEGER,
  note           TEXT DEFAULT '',
  delivery_mode  TEXT NOT NULL DEFAULT 'auto',
  manual_done_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);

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
  amount     INTEGER NOT NULL,         -- 金额（分）
  note       TEXT NOT NULL DEFAULT '',
  category   TEXT NOT NULL DEFAULT 'other', -- account | verify_key | pro_key | refund | service | extra | other
  direction  TEXT NOT NULL DEFAULT 'out',   -- out(支出) | in(其他收入)
  qty        INTEGER NOT NULL DEFAULT 1,
  cost_date  TEXT NOT NULL,            -- YYYY-MM-DD
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_costs_date ON purchase_costs(cost_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS workbench_sites (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL DEFAULT 'verify', -- verify(反重力) | pro(Pro) | tool(工具)
  name       TEXT NOT NULL,
  verify_url TEXT NOT NULL DEFAULT '',       -- 核验/使用网址
  buy_url    TEXT NOT NULL DEFAULT '',       -- 购买卡密网址
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workbench_keys (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  type             TEXT NOT NULL,            -- verify | pro
  site_id          INTEGER,
  code             TEXT NOT NULL,
  assigned_item_id INTEGER,                  -- NULL=可用，非NULL=正绑定于某工作台账号
  created_at       INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wb_keys_code ON workbench_keys(type, code);
CREATE INDEX IF NOT EXISTS idx_wb_keys_avail ON workbench_keys(type, assigned_item_id, site_id);

CREATE TABLE IF NOT EXISTS workbench_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  payload          BLOB NOT NULL,            -- AES-GCM 密文
  source           TEXT NOT NULL DEFAULT '进货',
  source_note      TEXT NOT NULL DEFAULT '',
  verify_status    TEXT NOT NULL DEFAULT 'todo', -- todo | checking | done
  verify_key_id    INTEGER,
  pro_status       TEXT NOT NULL DEFAULT 'todo', -- todo | checking | done
  pro_key_id       INTEGER,
  stocked_sku      TEXT NOT NULL DEFAULT '',
  stocked_sku_title TEXT NOT NULL DEFAULT '',
  stocked_pool     TEXT NOT NULL DEFAULT 'auto',
  stocked_stock_id INTEGER,
  stocked_at       INTEGER,
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wb_items_stocked ON workbench_items(stocked_at, id DESC);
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


def cfg_epay_gateway() -> str:
    return (ENV_EPAY_GATEWAY or get_setting("epay_gateway", DEFAULT_EPAY_GATEWAY)).strip().rstrip("/") or DEFAULT_EPAY_GATEWAY


def cfg_epay_pid() -> str:
    return (ENV_EPAY_PID or get_setting("epay_pid", "")).strip()


def cfg_epay_key() -> str:
    return (ENV_EPAY_KEY or get_setting("epay_key", "")).strip()


def cfg_site_origin(req: Request | None = None) -> str:
    val = (ENV_SITE_ORIGIN or get_setting("site_origin", "")).strip().rstrip("/")
    if val:
        return val
    if req is not None:
        return str(req.base_url).rstrip("/")
    return ""


def cfg_merchant_name() -> str:
    return get_setting("merchant_name", DEFAULT_MERCHANT_NAME).strip() or DEFAULT_MERCHANT_NAME


def cfg_merchant_category() -> str:
    return get_setting("merchant_category", DEFAULT_MERCHANT_CATEGORY).strip() or DEFAULT_MERCHANT_CATEGORY


def cfg_pay_name() -> str:
    return truncate_utf8_bytes(get_setting("pay_name", DEFAULT_PAY_NAME).strip() or DEFAULT_PAY_NAME, 120)


def cfg_rule_banner() -> str:
    return get_setting("rule_banner", DEFAULT_RULE_BANNER).strip() or DEFAULT_RULE_BANNER


def cfg_agree_text() -> str:
    return get_setting("agree_text", DEFAULT_AGREE_TEXT).strip() or DEFAULT_AGREE_TEXT


def cfg_epay_channel_id() -> str:
    return get_setting("epay_channel_id", "").strip()


def migrate() -> None:
    with DB_LOCK, closing(conn()) as c:
        sku_cols = {r["name"] for r in c.execute("PRAGMA table_info(sku)")}
        for col, ty in (
            ("detail", "TEXT DEFAULT ''"),
            ("notice", "TEXT DEFAULT ''"),
            ("promo_price", "INTEGER"),
            ("promo_ends_at", "INTEGER"),
            ("manual_enabled", "INTEGER NOT NULL DEFAULT 1"),
            ("manual_surcharge", "INTEGER NOT NULL DEFAULT 2000"),
        ):
            if col not in sku_cols:
                c.execute(f"ALTER TABLE sku ADD COLUMN {col} {ty}")

        stock_cols = {r["name"] for r in c.execute("PRAGMA table_info(stock)")}
        if "sold_price" not in stock_cols:
            c.execute("ALTER TABLE stock ADD COLUMN sold_price INTEGER")
        if "pool" not in stock_cols:
            c.execute("ALTER TABLE stock ADD COLUMN pool TEXT NOT NULL DEFAULT 'auto'")
        c.execute("CREATE INDEX IF NOT EXISTS idx_stock_pool_pick ON stock(sku, pool, status, id)")

        wbi_cols = {r["name"] for r in c.execute("PRAGMA table_info(workbench_items)")}
        if "stocked_pool" not in wbi_cols:
            c.execute("ALTER TABLE workbench_items ADD COLUMN stocked_pool TEXT NOT NULL DEFAULT 'auto'")

        order_cols = {r["name"] for r in c.execute("PRAGMA table_info(orders)")}
        for col, ty in (
            ("sku_title", "TEXT DEFAULT ''"),
            ("pay_name", "TEXT DEFAULT ''"),
            ("qty", "INTEGER NOT NULL DEFAULT 1"),
            ("actual_money", "TEXT DEFAULT ''"),
            ("pay_type", "TEXT DEFAULT 'alipay'"),
            ("epay_trade_no", "TEXT DEFAULT ''"),
            ("api_trade_no", "TEXT DEFAULT ''"),
            ("pay_url", "TEXT DEFAULT ''"),
            ("qrcode_url", "TEXT DEFAULT ''"),
            ("delivered_at", "INTEGER"),
            ("client_ip", "TEXT DEFAULT ''"),
            ("client_ua", "TEXT DEFAULT ''"),
            ("agree_text", "TEXT DEFAULT ''"),
            ("delivered_mask", "TEXT DEFAULT ''"),
            ("last_claim_at", "INTEGER"),
            ("claim_count", "INTEGER NOT NULL DEFAULT 0"),
            ("view_ua", "TEXT DEFAULT ''"),
            ("first_copy_at", "INTEGER"),
            ("copy_count", "INTEGER NOT NULL DEFAULT 0"),
            ("copy_ip", "TEXT DEFAULT ''"),
            ("note", "TEXT DEFAULT ''"),
            ("delivery_mode", "TEXT NOT NULL DEFAULT 'auto'"),
            ("manual_done_at", "INTEGER"),
        ):
            if col not in order_cols:
                c.execute(f"ALTER TABLE orders ADD COLUMN {col} {ty}")

        cost_cols = {r["name"] for r in c.execute("PRAGMA table_info(purchase_costs)")}
        if "category" not in cost_cols:
            c.execute("ALTER TABLE purchase_costs ADD COLUMN category TEXT NOT NULL DEFAULT 'other'")
        if "qty" not in cost_cols:
            c.execute("ALTER TABLE purchase_costs ADD COLUMN qty INTEGER NOT NULL DEFAULT 1")
        if "direction" not in cost_cols:
            c.execute("ALTER TABLE purchase_costs ADD COLUMN direction TEXT NOT NULL DEFAULT 'out'")

        wbk_cols = {r["name"] for r in c.execute("PRAGMA table_info(workbench_keys)")}
        if "total_uses" not in wbk_cols:
            c.execute("ALTER TABLE workbench_keys ADD COLUMN total_uses INTEGER NOT NULL DEFAULT 1")
        if "remaining_uses" not in wbk_cols:
            c.execute("ALTER TABLE workbench_keys ADD COLUMN remaining_uses INTEGER NOT NULL DEFAULT 1")

        # 清理已废弃的京东E卡、钱包与咸鱼旧表
        for old_tbl in ("addresses", "users", "user_sessions", "wallet_logs", "card_links", "card_submissions", "xianyu_orders"):
            c.execute(f"DROP TABLE IF EXISTS {old_tbl}")
        for old_key in (
            "verify_mode",
            "require_claimed_face",
            "recycler_api_base",
            "recycler_mch_id",
            "recycler_api_key",
            "recycler_notify_url",
            "recycler_card_type",
            "xianyu_shop_name",
            "xianyu_shop_tip",
            "xianyu_rule_banner",
            "msg_not_found",
            "msg_need_confirm",
            "msg_need_review",
        ):
            c.execute("DELETE FROM settings WHERE k=?", (old_key,))
        c.commit()


def init_db() -> None:
    with DB_LOCK, closing(conn()) as c:
        c.executescript(SCHEMA)
        c.commit()
    migrate()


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


def _dispatch_type_of(status: str, order_no: str | None) -> str:
    if status != "sold":
        return status
    ono = str(order_no or "")
    if ono.startswith("MANUAL"):
        return "manual"
    return "auto"


# ============================================================================
# 码支付（pay.xioz.cn / Epay）核心发货与查单逻辑
# ============================================================================

def _fulfill_order_tx(
    order_no: str,
    *,
    epay_trade_no: str = "",
    api_trade_no: str = "",
    actual_money: str = "",
    note: str = "",
    paid_at: int | None = None,
) -> dict[str, Any]:
    """单事务幂等发货：扣减 1 条可用加密库存绑定至订单，并写入完整脱敏指纹留痕。"""
    now = int(time.time())
    p_at = int(paid_at or now)
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            orow = c.execute("SELECT * FROM orders WHERE order_no=?", (order_no,)).fetchone()
            if not orow:
                c.execute("ROLLBACK")
                raise HTTPException(404, "订单不存在")

            if orow["status"] == "delivered":
                # 已发货则补全可能缺失的流水号后幂等返回
                if (api_trade_no and not orow["api_trade_no"]) or (epay_trade_no and not orow["epay_trade_no"]):
                    c.execute(
                        """UPDATE orders
                           SET epay_trade_no = CASE WHEN COALESCE(epay_trade_no,'')='' THEN ? ELSE epay_trade_no END,
                               api_trade_no  = CASE WHEN COALESCE(api_trade_no,'')=''  THEN ? ELSE api_trade_no  END
                           WHERE order_no=?""",
                        (epay_trade_no, api_trade_no, order_no),
                    )
                    c.execute("COMMIT")
                else:
                    c.execute("ROLLBACK")
                return {"ok": True, "already": True, "order_no": order_no}

            qty = max(1, int(orow["qty"] or 1))
            dmode = str(orow["delivery_mode"] or "auto").strip().lower()
            final_money = actual_money or orow["actual_money"] or f"{int(orow['amount']) / 100:.2f}"
            final_note = (note or orow["note"] or "").strip()[:300]

            if dmode == "manual":
                d_sha = hashlib.sha256(f"MANUAL:{order_no}:{p_at}:{qty}".encode("utf-8")).hexdigest()
                d_mask = f"人工现做包登单（待交付 · {qty} 件）"
            else:
                st_rows = c.execute(
                    "SELECT id, payload FROM stock WHERE sku=? AND pool='auto' AND status='available' ORDER BY id ASC LIMIT ?",
                    (orow["sku"], qty),
                ).fetchall()
                if len(st_rows) < qty:
                    c.execute("ROLLBACK")
                    raise HTTPException(409, f"自助可用库存不足：订单 {order_no} 需要 {qty} 条，当前自助仓仅剩 {len(st_rows)} 条")

                unit_cents = int(round(int(orow["amount"]) / qty))
                plains: list[str] = []
                for sr in st_rows:
                    cur = c.execute(
                        "UPDATE stock SET status='sold', locked_at=?, sold_at=?, order_no=?, sold_price=? WHERE id=? AND pool='auto' AND status='available'",
                        (now, now, order_no, unit_cents, sr["id"]),
                    )
                    if cur.rowcount != 1:
                        c.execute("ROLLBACK")
                        raise HTTPException(409, "库存状态并发变化，请重试")
                    try:
                        plains.append(dec(sr["payload"], b"stock"))
                    except Exception:
                        plains.append("[解密失败]")

                joined = "\n---\n".join(plains)
                d_sha = hashlib.sha256(joined.encode("utf-8")).hexdigest()
                first_mask = mask_delivered_text(plains[0] if plains else "")
                d_mask = f"{first_mask} 等 {qty} 件" if qty > 1 else first_mask

            c.execute(
                """UPDATE orders
                   SET status='delivered',
                       paid_at = COALESCE(paid_at, ?),
                       delivered_at = ?,
                       epay_trade_no = CASE WHEN ?<>'' THEN ? ELSE epay_trade_no END,
                       api_trade_no  = CASE WHEN ?<>'' THEN ? ELSE api_trade_no  END,
                       actual_money  = ?,
                       delivered_sha = ?,
                       delivered_mask = ?,
                       note = ?
                   WHERE order_no=?""",
                (
                    p_at,
                    now,
                    epay_trade_no,
                    epay_trade_no,
                    api_trade_no,
                    api_trade_no,
                    final_money,
                    d_sha,
                    d_mask,
                    final_note,
                    order_no,
                ),
            )
            c.execute("COMMIT")
            return {"ok": True, "already": False, "order_no": order_no}
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"发货处理失败: {e}")


def _query_epay_order_and_sync(order_no: str) -> bool:
    """调用 pay.xioz.cn /xpay/epay/api.php?act=order 主动查单；若已支付则自动触发发货。"""
    pid = cfg_epay_pid()
    key = cfg_epay_key()
    if not pid or not key:
        return False
    gw = cfg_epay_gateway()
    url = f"{gw}/xpay/epay/api.php?" + urllib.parse.urlencode(
        {"act": "order", "pid": pid, "key": key, "out_trade_no": order_no}
    )
    try:
        res = _http_get_json(url, timeout=8)
    except Exception:
        return False
    if str(res.get("code")) != "1":
        return False
    if str(res.get("status")) != "1":
        return False
    _fulfill_order_tx(
        order_no,
        epay_trade_no=str(res.get("trade_no") or "").strip(),
        api_trade_no=str(res.get("api_trade_no") or "").strip(),
        actual_money=str(res.get("money") or "").strip(),
    )
    return True


def _load_order_items_plain(order_no: str) -> list[str]:
    rows = q("SELECT id, payload FROM stock WHERE order_no=? AND status='sold' ORDER BY id ASC", (order_no,))
    items: list[str] = []
    for sr in rows:
        try:
            items.append(dec(sr["payload"], b"stock"))
        except Exception:
            items.append("[解密失败，请联系店主核对]")
    return items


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


@app.middleware("http")
async def _no_cache_assets(request: Request, call_next):
    resp = await call_next(request)
    p = request.url.path
    if p in ("/", "/admin") or p.endswith((".html", ".js", ".css")):
        resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    return resp


@app.on_event("startup")
def _startup():
    init_db()
    print(f"[*] 服务启动 http://127.0.0.1:{PORT}  MODE=epay_alipay  DEV={DEV}")


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "dev": DEV,
        "mode": "epay_alipay",
        "pay_ready": bool(cfg_epay_pid() and cfg_epay_key()),
        "stock_available": q1("SELECT COUNT(*) n FROM stock WHERE status='available' AND pool='auto'")["n"],
        "stock_manual_available": q1("SELECT COUNT(*) n FROM stock WHERE status='available' AND pool='manual'")["n"],
        "orders_delivered": q1("SELECT COUNT(*) n FROM orders WHERE status='delivered'")["n"],
    }


# ============================================================================
# 买家公开接口（免登录：配置、商品、支付宝扫码下单、回调自动发货、留痕打点、提货）
# ============================================================================

def _find_qr_file(kind: str) -> Path | None:
    if kind not in ("douyin-group", "douyin-owner"):
        return None
    for ext in ("jpg", "jpeg", "png", "webp"):
        p = UPLOADS_DIR / f"{kind}.{ext}"
        if p.is_file():
            return p
    fallback = WEB / f"{kind}.jpg"
    return fallback if fallback.is_file() else None


def _qr_info() -> dict[str, Any]:
    now = int(time.time())
    group_id = (get_setting("douyin_group_id", DEFAULT_DOUYIN_GROUP_ID) or DEFAULT_DOUYIN_GROUP_ID).strip()
    owner_id = (get_setting("douyin_owner_id", DEFAULT_DOUYIN_OWNER_ID) or DEFAULT_DOUYIN_OWNER_ID).strip()

    grp_file = _find_qr_file("douyin-group")
    own_file = _find_qr_file("douyin-owner")
    grp_ts_raw = get_setting("douyin_group_qr_ts", "").strip()
    own_ts_raw = get_setting("douyin_owner_qr_ts", "").strip()
    grp_ts = int(grp_ts_raw) if grp_ts_raw.isdigit() else (int(grp_file.stat().st_mtime) if grp_file else now)
    own_ts = int(own_ts_raw) if own_ts_raw.isdigit() else (int(own_file.stat().st_mtime) if own_file else now)

    expires_at = grp_ts + DOUYIN_GROUP_TTL_SEC
    remain_sec = expires_at - now
    return {
        "douyin_group_id": group_id,
        "douyin_owner_id": owner_id,
        "douyin_group_updated_at": grp_ts,
        "douyin_group_expires_at": expires_at,
        "douyin_group_remain_sec": remain_sec,
        "douyin_group_expired": remain_sec <= 0,
        "douyin_group_expiring_soon": 0 < remain_sec <= 2 * 86400,
        "douyin_group_qr_url": f"/api/media/douyin-group?v={grp_ts}",
        "douyin_owner_updated_at": own_ts,
        "douyin_owner_qr_url": f"/api/media/douyin-owner?v={own_ts}",
    }


@app.get("/api/media/{kind}")
def api_media_qr(kind: str):
    if kind not in ("douyin-group", "douyin-owner"):
        raise HTTPException(404, "资源不存在")
    p = _find_qr_file(kind)
    if not p:
        raise HTTPException(404, "二维码图片不存在")
    return FileResponse(p, headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/config")
def api_public_config():
    qr = _qr_info()
    return {
        "merchant_name": cfg_merchant_name(),
        "merchant_category": cfg_merchant_category(),
        "rule_banner": cfg_rule_banner(),
        "agree_text": cfg_agree_text(),
        "agree_ver": AGREE_VER,
        "pay_ready": bool(cfg_epay_pid() and cfg_epay_key()),
        "pay_types": ["alipay"],
        "douyin_group_id": qr["douyin_group_id"],
        "douyin_owner_id": qr["douyin_owner_id"],
        "douyin_group_qr_url": qr["douyin_group_qr_url"],
        "douyin_owner_qr_url": qr["douyin_owner_qr_url"],
    }


@app.get("/api/skus")
def api_skus():
    now = int(time.time())
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.detail, s.notice, s.price, s.promo_price, s.promo_ends_at,
                  s.badge,
                  COALESCE(s.manual_enabled, 1) AS manual_enabled,
                  COALESCE(s.manual_surcharge, 2000) AS manual_surcharge,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku = s.id AND k.status='available' AND k.pool='auto') AS stock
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
                "manual_enabled": bool(r["manual_enabled"]),
                "manual_surcharge": max(0, int(r["manual_surcharge"] or 0)) / 100,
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

    avail = q1("SELECT COUNT(*) n FROM stock WHERE sku=? AND status='available' AND pool='auto'", (sid,))["n"]
    if avail > 0:
        return {"ok": True, "already_in_stock": True}

    added = x(
        "INSERT OR IGNORE INTO restock_requests(sku_id, visitor_hash, created_at) VALUES(?,?,?)",
        (sid, tag, int(time.time())),
    )
    return {"ok": True, "already_requested": added == 0}


MANUAL_SURCHARGE_CENTS = 2000
MANUAL_MAX_QTY = 999


class OrderCreateIn(BaseModel):
    sku: str
    qty: int = 1
    agreed: bool = False
    delivery_mode: str = "auto"


class ClaimIn(BaseModel):
    order_no: str


@app.post("/api/orders/create")
def api_create_order(body: OrderCreateIn, req: Request):
    """买家勾选不退不换条款后创建支付宝码支付订单（零输入、自动留痕）。"""
    if not body.agreed:
        raise HTTPException(400, "请先勾选同意《一次性数字交付售出不退不换条款》后再发起支付")

    tag = ip_tag(req)
    rate_limit(f"order:create:{tag}", limit=15, window_sec=300, msg="下单过于频繁，请 5 分钟后再试")

    pid = cfg_epay_pid()
    key = cfg_epay_key()
    dev_mock = bool(DEV and (not pid or not key))
    if not dev_mock and (not pid or not key):
        raise HTTPException(503, "支付通道尚未配置完成，请联系店主在后台设置 PID 与 KEY")

    sid = body.sku.strip()
    srow = q1(
        """SELECT id, title, price, promo_price, promo_ends_at, active,
                  COALESCE(manual_enabled, 1) AS manual_enabled,
                  COALESCE(manual_surcharge, 2000) AS manual_surcharge
           FROM sku WHERE id=? AND active=1""",
        (sid,),
    )
    if not srow:
        raise HTTPException(404, "商品不存在或已下架")

    qty = int(body.qty)
    if qty < 1:
        raise HTTPException(400, "购买数量至少为 1")

    manual_en = bool(srow["manual_enabled"])
    manual_surcharge_cents = max(0, int(srow["manual_surcharge"] or 0))
    dmode = "manual" if str(body.delivery_mode or "").strip().lower() == "manual" else "auto"
    if dmode == "manual":
        if not manual_en:
            raise HTTPException(400, "该商品暂不开放人工包登，请选择自助秒发")
        if qty > MANUAL_MAX_QTY:
            raise HTTPException(400, f"单次人工现做订单最多 {MANUAL_MAX_QTY} 件")
    else:
        avail = q1("SELECT COUNT(*) n FROM stock WHERE sku=? AND status='available' AND pool='auto'", (sid,))["n"]
        if avail < 1:
            msg = "自助现货暂时缺货，可切换「人工包登」现场现做" if manual_en else "该商品自助现货已售罄"
            raise HTTPException(409, msg)
        if qty > avail:
            raise HTTPException(409, f"自助库存不足：当前最多可购买 {avail} 件")

    now = int(time.time())
    pr = resolve_sku_pricing(srow, now)
    unit_cents = pr["effective_cents"] + (manual_surcharge_cents if dmode == "manual" else 0)
    amount_cents = unit_cents * qty
    money_str = f"{amount_cents / 100:.2f}"
    order_sku_title = f"{srow['title']}（人工包登）" if dmode == "manual" else srow["title"]

    order_no = gen_id("BT")
    pay_name = cfg_pay_name()
    origin = cfg_site_origin(req)
    notify_url = f"{origin}/api/pay/epay/notify"
    return_url = f"{origin}/?order={order_no}"
    ip = client_ip(req)
    ua = client_ua(req)
    device = detect_epay_device(ua)
    agree_text = cfg_agree_text()

    if dev_mock:
        epay_trade_no = f"DEV_{order_no}"
        pay_url = ""
        qrcode_url = f"DEV_MOCK_ALIPAY://{order_no}?money={money_str}&qty={qty}"
        actual_money = money_str
    else:
        epay_params: dict[str, Any] = {
            "pid": pid,
            "type": "alipay",
            "out_trade_no": order_no,
            "notify_url": notify_url,
            "return_url": return_url,
            "name": pay_name,
            "money": money_str,
            "clientip": ip,
            "device": device,
            "param": sid,
        }
        ch_id = cfg_epay_channel_id()
        if ch_id.isdigit():
            epay_params["channel_id"] = int(ch_id)
        epay_params["sign"] = epay_sign(epay_params, key)
        epay_params["sign_type"] = "MD5"

        gw = cfg_epay_gateway()
        res = _http_post_form_json(f"{gw}/xpay/epay/mapi.php", epay_params, timeout=15)
        if str(res.get("code")) != "1":
            msg = str(res.get("msg") or res.get("message") or "拉起支付失败")
            print(f"[epay] mapi rejected order={order_no} money={money_str}: {msg}", flush=True)
            raise HTTPException(503, f"支付通道返回失败：{msg}")

        epay_trade_no = str(res.get("trade_no") or "").strip()
        pay_url = str(res.get("payurl") or "").strip()
        qrcode_url = str(res.get("qrcode") or res.get("urlscheme") or "").strip()
        actual_money = str(res.get("money") or money_str).strip()
    expires_at = now + ORDER_TTL_SEC

    x(
        """INSERT INTO orders(
             order_no, sku, sku_title, pay_name, qty, amount, actual_money, pay_type,
             epay_trade_no, pay_url, qrcode_url, address, secret_hash, status,
             created_at, expires_at, ip_tag, client_ip, client_ua,
             agreed_at, agree_ver, agree_text, delivery_mode
           ) VALUES(?,?,?,?,?,?,?,'alipay',?,?,?,'ALIPAY','','pending',?,?,?,?,?,?,?,?,?)""",
        (
            order_no,
            sid,
            order_sku_title,
            pay_name,
            qty,
            amount_cents,
            actual_money,
            epay_trade_no,
            pay_url,
            qrcode_url,
            now,
            expires_at,
            tag,
            ip,
            ua,
            now,
            AGREE_VER,
            agree_text,
            dmode,
        ),
    )

    return {
        "ok": True,
        "order_no": order_no,
        "sku": sid,
        "sku_title": order_sku_title,
        "delivery_mode": dmode,
        "pay_name": pay_name,
        "qty": qty,
        "unit_amount": unit_cents / 100,
        "amount": amount_cents / 100,
        "actual_money": actual_money,
        "pay_type": "alipay",
        "epay_trade_no": epay_trade_no,
        "pay_url": pay_url,
        "qrcode_url": qrcode_url,
        "expires_at": expires_at,
        "server_now": now,
        "dev_mock": dev_mock,
    }


@app.post("/api/dev/orders/{order_no}/mock-pay")
def api_dev_mock_pay(order_no: str):
    """仅本地开发模式（DEV=1）可用：模拟支付宝付款到账并触发真实发货事务。"""
    if not DEV:
        raise HTTPException(404, "Not Found")
    ono = normalize_order_no(order_no)
    orow = q1("SELECT order_no, amount, actual_money FROM orders WHERE order_no=?", (ono,))
    if not orow:
        raise HTTPException(404, "订单不存在")
    actual = orow["actual_money"] or f"{int(orow['amount']) / 100:.2f}"
    res = _fulfill_order_tx(
        ono,
        epay_trade_no=f"DEV_{ono}",
        actual_money=actual,
        note="本地 DEV 模式模拟付款",
    )
    return {"ok": True, "already": res["already"], "order_no": ono}


async def _handle_epay_notify(req: Request) -> PlainTextResponse:
    """pay.xioz.cn 异步回调（GET/POST 均兼容），4 重校验通过后单事务自动发货。"""
    params: dict[str, str] = {}
    for k, v in req.query_params.items():
        params[k] = v
    if req.method == "POST":
        try:
            form = await req.form()
            for k, v in form.items():
                params[k] = str(v)
        except Exception:
            pass

    trade_status = str(params.get("trade_status") or "").strip()
    if trade_status != "TRADE_SUCCESS":
        return PlainTextResponse("fail", status_code=400)

    key = cfg_epay_key()
    pid = cfg_epay_pid()
    if not key or not pid:
        return PlainTextResponse("fail", status_code=503)

    if str(params.get("pid") or "").strip() != pid:
        return PlainTextResponse("fail", status_code=400)

    got_sign = str(params.get("sign") or "").strip().lower()
    expected_sign = epay_sign(params, key)
    if not got_sign or not secrets.compare_digest(got_sign, expected_sign):
        return PlainTextResponse("fail", status_code=400)

    order_no = str(params.get("out_trade_no") or "").strip().upper()
    orow = q1("SELECT order_no, amount, status FROM orders WHERE order_no=?", (order_no,))
    if not orow:
        return PlainTextResponse("fail", status_code=404)

    # 金额核对（防止 0.01 元篡改白嫖；允许码支付常规 0.10 元以内尾数微调）
    try:
        paid_cents = int(round(float(params.get("money") or "0") * 100))
    except Exception:
        return PlainTextResponse("fail", status_code=400)
    expected_cents = int(orow["amount"])
    if paid_cents <= 0 or (expected_cents >= 100 and abs(paid_cents - expected_cents) > 10) or (expected_cents < 100 and paid_cents < expected_cents):
        return PlainTextResponse("fail", status_code=400)

    try:
        _fulfill_order_tx(
            order_no,
            epay_trade_no=str(params.get("trade_no") or "").strip(),
            actual_money=str(params.get("money") or "").strip(),
        )
    except HTTPException as e:
        if e.status_code == 409:
            return PlainTextResponse("stock_empty", status_code=409)
        return PlainTextResponse("fail", status_code=500)
    return PlainTextResponse("success")


@app.get("/api/pay/epay/notify")
async def api_epay_notify_get(req: Request):
    return await _handle_epay_notify(req)


@app.post("/api/pay/epay/notify")
async def api_epay_notify_post(req: Request):
    return await _handle_epay_notify(req)


def _record_view_and_build_delivery(order_no: str, req: Request) -> dict[str, Any]:
    now = int(time.time())
    ip = client_ip(req)
    ua = client_ua(req)
    x(
        """UPDATE orders
           SET viewed = 1,
               first_view_at = COALESCE(first_view_at, ?),
               last_claim_at = ?,
               claim_count = COALESCE(claim_count, 0) + 1,
               view_ip = CASE WHEN COALESCE(view_ip,'')='' THEN ? ELSE view_ip END,
               view_ua = CASE WHEN COALESCE(view_ua,'')='' THEN ? ELSE view_ua END
           WHERE order_no=?""",
        (now, now, ip, ua, order_no),
    )
    row = q1("SELECT * FROM orders WHERE order_no=?", (order_no,))
    items = _load_order_items_plain(order_no)
    return {
        "found": True,
        "status": "delivered",
        "order_no": row["order_no"],
        "sku": row["sku"],
        "sku_title": row["sku_title"] or row["sku"],
        "delivery_mode": row["delivery_mode"] or "auto",
        "manual_done_at": row["manual_done_at"],
        "qty": row["qty"] or 1,
        "amount": row["amount"] / 100,
        "actual_money": row["actual_money"] or f"{row['amount'] / 100:.2f}",
        "paid_at": row["paid_at"],
        "delivered_at": row["delivered_at"] or row["paid_at"] or row["created_at"],
        "first_view_at": row["first_view_at"] or now,
        "claim_count": row["claim_count"] or 1,
        "items": items,
    }


def _sweep_expired_orders(grace_sec: int = 30) -> int:
    """将已超过有效期的 pending 订单批量归档为 expired（不锁库存，不影响已发货订单）。"""
    cutoff = int(time.time()) - max(0, int(grace_sec))
    return x(
        """UPDATE orders
           SET status='expired'
           WHERE status='pending'
             AND (
               (expires_at > 0 AND expires_at < ?)
               OR (COALESCE(expires_at, 0) <= 0 AND created_at > 0 AND created_at + ? < ?)
             )""",
        (cutoff, ORDER_TTL_SEC, cutoff),
    )


@app.get("/api/orders/{order_no}/status")
def api_order_status(order_no: str, req: Request):
    """前端扫码页轮询订单状态；若未收到异步回调则自动主动查单兜底。"""
    ono = normalize_order_no(order_no)
    row = q1("SELECT * FROM orders WHERE order_no=?", (ono,))
    if not row:
        raise HTTPException(404, "订单不存在")

    now = int(time.time())
    if row["status"] == "pending":
        if now - int(row["created_at"]) >= 5:
            if _query_epay_order_and_sync(ono):
                row = q1("SELECT * FROM orders WHERE order_no=?", (ono,))
        if row["status"] == "pending" and row["expires_at"] and now > int(row["expires_at"]):
            x("UPDATE orders SET status='expired' WHERE order_no=? AND status='pending'", (ono,))
            return {
                "found": True,
                "status": "expired",
                "order_no": ono,
                "message": "订单已超时关闭，请重新下单",
            }
        if row["status"] == "pending":
            return {
                "found": True,
                "status": "pending",
                "order_no": ono,
                "qty": row["qty"] or 1,
                "amount": row["amount"] / 100,
                "actual_money": row["actual_money"] or f"{row['amount'] / 100:.2f}",
                "expires_at": row["expires_at"],
                "server_now": now,
            }

    if row["status"] == "delivered":
        return _record_view_and_build_delivery(ono, req)

    return {
        "found": True,
        "status": row["status"],
        "order_no": ono,
        "message": "订单已失效，请重新下单",
    }


@app.post("/api/orders/{order_no}/copied")
def api_order_copied(order_no: str, req: Request):
    """买家点击「一键复制」时的静默留痕打点（用于支付宝投诉举证）。"""
    ono = normalize_order_no(order_no)
    row = q1("SELECT status FROM orders WHERE order_no=?", (ono,))
    if not row or row["status"] != "delivered":
        return {"ok": False}
    now = int(time.time())
    ip = client_ip(req)
    x(
        """UPDATE orders
           SET first_copy_at = COALESCE(first_copy_at, ?),
               copy_count = COALESCE(copy_count, 0) + 1,
               copy_ip = CASE WHEN COALESCE(copy_ip,'')='' THEN ? ELSE copy_ip END
           WHERE order_no=?""",
        (now, ip, ono),
    )
    return {"ok": True}


@app.post("/api/claim")
def api_claim_order(body: ClaimIn, req: Request):
    """买家凭本站订单号免登录查询/复查提货（带按 IP 防爆破限流 + 主动查单兜底）。"""
    tag = ip_tag(req)
    rate_limit(f"claim:req:{tag}", limit=25, window_sec=300, msg="查询过于频繁，请 5 分钟后再试")
    rate_check_only(f"claim:miss:{tag}", limit=6, window_sec=600, msg="连续多次未查到订单，请 10 分钟后再试")

    order_no = normalize_order_no(body.order_no)
    row = q1("SELECT * FROM orders WHERE order_no=?", (order_no,))
    if not row:
        rate_record(f"claim:miss:{tag}", window_sec=600)
        return {
            "found": False,
            "state": "not_found",
            "order_no": order_no,
            "message": "未查到该订单号，请核对是否复制完整（如 BT 开头的本站订单号）。",
        }

    if row["status"] == "pending":
        if _query_epay_order_and_sync(order_no):
            row = q1("SELECT * FROM orders WHERE order_no=?", (order_no,))
        else:
            now = int(time.time())
            exp = int(row["expires_at"] or 0) or (int(row["created_at"] or 0) + ORDER_TTL_SEC)
            if exp > 0 and now > exp:
                x("UPDATE orders SET status='expired' WHERE order_no=? AND status='pending'", (order_no,))
                row = q1("SELECT * FROM orders WHERE order_no=?", (order_no,))

    if row["status"] == "pending":
        return {
            "found": False,
            "state": "pending",
            "order_no": order_no,
            "sku_title": row["sku_title"] or row["sku"],
            "message": "该订单尚未检测到支付到账。若你刚刚完成支付宝付款，请等待 3~5 秒后再次点击查询。",
        }

    if row["status"] == "expired":
        return {
            "found": False,
            "state": "expired",
            "order_no": order_no,
            "sku_title": row["sku_title"] or row["sku"],
            "message": "该订单已超时未支付。若你实际已付款但超时未到账，请凭支付宝账单截图联系店主人工补发。",
        }

    return _record_view_and_build_delivery(order_no, req)


# ============================================================================
# 后台：单密码登录 + 订单与申诉举证 + 仓库 + 设置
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
    manual_enabled: int | bool | None = None
    manual_surcharge: float | None = None


class SkuActiveIn(BaseModel):
    active: bool


class SkuReorderIn(BaseModel):
    ids: list[str]


class StockOneIn(BaseModel):
    sku: str
    payload: str
    pool: str = "auto"


class StockBatchIn(BaseModel):
    sku: str
    items: list[str]
    pool: str = "auto"


class StockEditIn(BaseModel):
    payload: str


class StockBatchDeleteIn(BaseModel):
    ids: list[int]


class StockTransferIn(BaseModel):
    ids: list[int]
    target_sku: str = ""
    target_pool: str | None = None


class StockManualDispatchIn(BaseModel):
    sku: str = ""
    qty: int = 0
    ids: list[int] = []
    pool: str = "auto"
    unit_price: float | None = None
    note: str = ""


class StockBatchRestoreIn(BaseModel):
    ids: list[int] = []
    batch_no: str = ""


class PurchaseCostIn(BaseModel):
    amount: float
    note: str = ""
    cost_date: str = ""
    category: str = "other"
    direction: str = "out"
    qty: int = 1


class WorkbenchSiteIn(BaseModel):
    type: str = "verify"
    name: str
    verify_url: str = ""
    buy_url: str = ""


class WorkbenchKeyBatchIn(BaseModel):
    type: str
    site_id: int | None = None
    codes: list[str]
    uses_per_key: int = 1
    total_cost: float | None = None
    sync_cost: bool = False


class WorkbenchItemBatchIn(BaseModel):
    items: list[str]
    source: str = "进货"
    source_note: str = ""
    total_cost: float | None = None
    sync_cost: bool = False


class WorkbenchItemUpdateIn(BaseModel):
    payload: str
    source: str | None = None
    source_note: str | None = None


class WorkbenchTrackActionIn(BaseModel):
    track: str  # verify | pro
    action: str  # assign_key | self_done | key_ok | key_fail | reset
    site_id: int | None = None


class WorkbenchStockPushIn(BaseModel):
    ids: list[int]
    sku: str
    pool: str = "auto"


class WorkbenchIdsIn(BaseModel):
    ids: list[int]


class WorkbenchBatchTrackIn(BaseModel):
    ids: list[int]
    track: str  # verify | pro
    action: str = "self_done"  # self_done | reset


class WorkbenchBatchAssignIn(BaseModel):
    ids: list[int]
    track: str  # verify | pro
    site_id: int | None = None


class WorkbenchKeyUsesIn(BaseModel):
    remaining_uses: int
    total_uses: int | None = None


class OrderFulfillIn(BaseModel):
    note: str = ""
    actual_money: str = ""


class SettingsIn(BaseModel):
    epay_gateway: str = ""
    epay_pid: str = ""
    epay_key: str = ""
    epay_channel_id: str = ""
    site_origin: str = ""
    merchant_name: str = ""
    merchant_category: str = ""
    pay_name: str = ""
    rule_banner: str = ""
    agree_text: str = ""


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
# 概览（扫码自动成交 + 人工出货 + 进货成本）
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
    _sweep_expired_orders()
    now = int(time.time())
    lt = time.localtime(now)
    today_start = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)))
    week_start = today_start - 6 * 86400
    today_str = time.strftime("%Y-%m-%d", lt)
    week_str = time.strftime("%Y-%m-%d", time.localtime(week_start))

    stock_row = q1(
        """SELECT
              SUM(CASE WHEN status='available' THEN 1 ELSE 0 END) AS available,
              SUM(CASE WHEN status='available' AND COALESCE(pool,'auto')='auto' THEN 1 ELSE 0 END) AS available_auto,
              SUM(CASE WHEN status='available' AND COALESCE(pool,'auto')='manual' THEN 1 ELSE 0 END) AS available_manual,
              SUM(CASE WHEN status='locked' THEN 1 ELSE 0 END) AS locked,
              SUM(CASE WHEN status='sold' THEN 1 ELSE 0 END) AS sold,
              SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_manual,
              SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') NOT LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_auto
           FROM stock"""
    )

    ord_total = q1(
        """SELECT
                  COALESCE(SUM(CASE WHEN status='delivered' THEN amount ELSE 0 END), 0) s,
                  SUM(CASE WHEN status='delivered' THEN 1 ELSE 0 END) n,
                  COALESCE(SUM(CASE WHEN status='delivered' THEN COALESCE(qty,1) ELSE 0 END), 0) q,
                  SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending_n,
                  SUM(CASE WHEN status='delivered' AND COALESCE(claim_count,0) > 0 THEN 1 ELSE 0 END) viewed_n
           FROM orders"""
    )
    ord_today = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n, COALESCE(SUM(COALESCE(qty,1)),0) q FROM orders WHERE status='delivered' AND COALESCE(paid_at, created_at) >= ?",
        (today_start,),
    )
    ord_week = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n, COALESCE(SUM(COALESCE(qty,1)),0) q FROM orders WHERE status='delivered' AND COALESCE(paid_at, created_at) >= ?",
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

    recent_order_rows = q(
        """SELECT order_no, sku, sku_title, qty, amount, actual_money, status,
                  created_at, paid_at, first_view_at, claim_count, copy_count
           FROM orders ORDER BY created_at DESC LIMIT 8"""
    )

    cost_total = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE COALESCE(direction,'out')='out'")
    cost_today = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE COALESCE(direction,'out')='out' AND cost_date = ?", (today_str,))
    cost_week = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE COALESCE(direction,'out')='out' AND cost_date >= ?", (week_str,))
    extra_in_total = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE COALESCE(direction,'out')='in'")
    extra_in_today = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE COALESCE(direction,'out')='in' AND cost_date = ?", (today_str,))
    extra_in_week = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE COALESCE(direction,'out')='in' AND cost_date >= ?", (week_str,))
    cost_cat_rows = q("SELECT COALESCE(category, 'other') AS cat, COALESCE(SUM(amount), 0) AS s, COUNT(*) AS n FROM purchase_costs WHERE COALESCE(direction,'out')='out' GROUP BY cat")
    cost_by_cat = {r["cat"]: {"total": r["s"] / 100, "count": r["n"]} for r in cost_cat_rows}
    recent_cost_rows = q(
        "SELECT id, amount, note, COALESCE(category, 'other') AS category, COALESCE(direction, 'out') AS direction, COALESCE(qty, 1) AS qty, cost_date, created_at FROM purchase_costs ORDER BY cost_date DESC, id DESC LIMIT 30"
    )

    restock_row = q1("SELECT COUNT(*) n, COUNT(DISTINCT sku_id) s FROM restock_requests")

    total_sales_total_cents = ord_total["s"] + manual_total["est"] + extra_in_total["s"]
    total_sales_today_cents = ord_today["s"] + manual_today["est"] + extra_in_today["s"]
    total_sales_week_cents = ord_week["s"] + manual_week["est"] + extra_in_week["s"]

    return {
        "today_date": today_str,
        "pay_ready": bool(cfg_epay_pid() and cfg_epay_key()),
        "stock": {
            "available": (stock_row["available"] or 0) if stock_row else 0,
            "available_auto": (stock_row["available_auto"] or 0) if stock_row else 0,
            "available_manual": (stock_row["available_manual"] or 0) if stock_row else 0,
            "locked": (stock_row["locked"] or 0) if stock_row else 0,
            "sold": (stock_row["sold"] or 0) if stock_row else 0,
            "sold_manual": (stock_row["sold_manual"] or 0) if stock_row else 0,
            "sold_auto": (stock_row["sold_auto"] or 0) if stock_row else 0,
        },
        "orders": {
            "total": ord_total["s"] / 100,
            "total_count": ord_total["n"] or 0,
            "total_qty": ord_total["q"] or 0,
            "pending_count": ord_total["pending_n"] or 0,
            "viewed_count": ord_total["viewed_n"] or 0,
            "today": ord_today["s"] / 100,
            "today_count": ord_today["n"],
            "week": ord_week["s"] / 100,
            "week_count": ord_week["n"],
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
        "extra_income": {
            "total": extra_in_total["s"] / 100,
            "total_count": extra_in_total["n"],
            "today": extra_in_today["s"] / 100,
            "today_count": extra_in_today["n"],
            "week": extra_in_week["s"] / 100,
            "week_count": extra_in_week["n"],
        },
        "total_sales": {
            "total": total_sales_total_cents / 100,
            "total_count": (ord_total["q"] or 0) + manual_total["n"] + extra_in_total["n"],
            "today": total_sales_today_cents / 100,
            "today_count": (ord_today["q"] or 0) + manual_today["n"] + extra_in_today["n"],
            "week": total_sales_week_cents / 100,
            "week_count": (ord_week["q"] or 0) + manual_week["n"] + extra_in_week["n"],
        },
        "cost": {
            "total": cost_total["s"] / 100,
            "total_count": cost_total["n"],
            "today": cost_today["s"] / 100,
            "today_count": cost_today["n"],
            "week": cost_week["s"] / 100,
            "week_count": cost_week["n"],
            "by_category": cost_by_cat,
        },
        "profit": {
            "total": (total_sales_total_cents - cost_total["s"]) / 100,
            "today": (total_sales_today_cents - cost_today["s"]) / 100,
            "week": (total_sales_week_cents - cost_week["s"]) / 100,
        },
        "recent_orders": [
            {
                "order_no": r["order_no"],
                "sku": r["sku"],
                "sku_title": r["sku_title"] or r["sku"],
                "qty": r["qty"] or 1,
                "amount": r["amount"] / 100,
                "actual_money": r["actual_money"] or f"{r['amount'] / 100:.2f}",
                "status": r["status"],
                "created_at": r["created_at"],
                "paid_at": r["paid_at"],
                "first_view_at": r["first_view_at"],
                "claim_count": r["claim_count"] or 0,
                "copy_count": r["copy_count"] or 0,
            }
            for r in recent_order_rows
        ],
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
                "category": r["category"] or "other",
                "direction": r["direction"] or "out",
                "qty": r["qty"] or 1,
                "cost_date": r["cost_date"],
                "created_at": r["created_at"],
            }
            for r in recent_cost_rows
        ],
        "restock": {
            "total": restock_row["n"],
            "skus": restock_row["s"],
        },
        "qr": _qr_info(),
        "dev": DEV,
    }


_VALID_COST_CATS = {"account", "verify_key", "pro_key", "refund", "service", "extra", "other"}


def _norm_cost_cat(cat: str | None) -> str:
    c = (cat or "other").strip()
    return c if c in _VALID_COST_CATS else "other"


def _norm_cost_dir(direction: str | None) -> str:
    return "in" if str(direction or "").strip().lower() == "in" else "out"


@app.post("/api/admin/costs")
def admin_cost_add(body: PurchaseCostIn, _: None = Depends(admin_guard)):
    now = int(time.time())
    cents = int(round(float(body.amount) * 100))
    if cents <= 0:
        raise HTTPException(400, "金额必须大于 0")
    qty = max(1, min(int(body.qty or 1), 9999))
    cat = _norm_cost_cat(body.category)
    direction = _norm_cost_dir(body.direction)
    cost_date = (body.cost_date or "").strip() or time.strftime("%Y-%m-%d", time.localtime(now))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cost_date):
        raise HTTPException(400, "日期格式须为 YYYY-MM-DD")
    note = (body.note or "").strip()[:120]
    with DB_LOCK, closing(conn()) as c:
        cur = c.execute(
            "INSERT INTO purchase_costs(amount, note, category, direction, qty, cost_date, created_at) VALUES(?,?,?,?,?,?,?)",
            (cents, note, cat, direction, qty, cost_date, now),
        )
        c.commit()
        new_id = cur.lastrowid
    return {"ok": True, "id": new_id, "direction": direction}


@app.put("/api/admin/costs/{cost_id}")
def admin_cost_update(cost_id: int, body: PurchaseCostIn, _: None = Depends(admin_guard)):
    now = int(time.time())
    cents = int(round(float(body.amount) * 100))
    if cents <= 0:
        raise HTTPException(400, "金额必须大于 0")
    qty = max(1, min(int(body.qty or 1), 9999))
    cat = _norm_cost_cat(body.category)
    direction = _norm_cost_dir(body.direction)
    cost_date = (body.cost_date or "").strip() or time.strftime("%Y-%m-%d", time.localtime(now))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cost_date):
        raise HTTPException(400, "日期格式须为 YYYY-MM-DD")
    note = (body.note or "").strip()[:120]
    n = x(
        "UPDATE purchase_costs SET amount=?, note=?, category=?, direction=?, qty=?, cost_date=? WHERE id=?",
        (cents, note, cat, direction, qty, cost_date, cost_id),
    )
    if not n:
        raise HTTPException(404, "该流水记录不存在")
    return {"ok": True, "id": cost_id, "direction": direction}


@app.delete("/api/admin/costs/{cost_id}")
def admin_cost_delete(cost_id: int, _: None = Depends(admin_guard)):
    n = x("DELETE FROM purchase_costs WHERE id=?", (cost_id,))
    if not n:
        raise HTTPException(404, "该成本记录不存在")
    return {"ok": True}


# ---------------------------------------------------------------------------
# 工作台（渠道网址 / 卡密池 / 账号加工 / 一键铺货入库）
# ---------------------------------------------------------------------------

@app.get("/api/admin/workbench")
def admin_workbench_overview(_: None = Depends(admin_guard)):
    sites = q("SELECT id, type, name, verify_url, buy_url, created_at FROM workbench_sites ORDER BY id ASC")
    keys = q(
        """SELECT id, type, site_id, code, assigned_item_id,
                  COALESCE(total_uses, 1) AS total_uses,
                  COALESCE(remaining_uses, 1) AS remaining_uses,
                  created_at
           FROM workbench_keys ORDER BY id ASC"""
    )
    items = q(
        """SELECT id, payload, source, source_note,
                  verify_status, verify_key_id, pro_status, pro_key_id,
                  stocked_sku, stocked_sku_title, COALESCE(stocked_pool, 'auto') AS stocked_pool,
                  stocked_stock_id, stocked_at, created_at
           FROM workbench_items ORDER BY id DESC LIMIT 300"""
    )
    items_out = []
    key_usage_map: dict[int, list[str]] = defaultdict(list)
    for r in items:
        try:
            plain = dec(r["payload"], b"workbench")
            preview = _extract_account_preview(plain)
        except Exception:
            preview = "[解密失败]"
        if r["stocked_at"] is None:
            if r["verify_key_id"] is not None:
                key_usage_map[int(r["verify_key_id"])].append(preview or f"#{r['id']}")
            if r["pro_key_id"] is not None:
                key_usage_map[int(r["pro_key_id"])].append(preview or f"#{r['id']}")
        items_out.append(
            {
                "id": r["id"],
                "preview": preview,
                "source": r["source"],
                "source_note": r["source_note"],
                "verify_status": r["verify_status"],
                "verify_key_id": r["verify_key_id"],
                "pro_status": r["pro_status"],
                "pro_key_id": r["pro_key_id"],
                "stocked_sku": r["stocked_sku"],
                "stocked_sku_title": r["stocked_sku_title"],
                "stocked_pool": r["stocked_pool"] or "auto",
                "stocked_stock_id": r["stocked_stock_id"],
                "stocked_at": r["stocked_at"],
                "created_at": r["created_at"],
            }
        )
    keys_out = []
    for r in keys:
        used_list = key_usage_map.get(int(r["id"]), [])
        d = dict(r)
        d["total_uses"] = int(r["total_uses"] or 1)
        d["remaining_uses"] = int(r["remaining_uses"] or 1)
        d["in_use_count"] = len(used_list)
        d["in_use_previews"] = used_list[:5]
        keys_out.append(d)
    return {
        "sites": [dict(r) for r in sites],
        "keys": keys_out,
        "items": items_out,
    }


@app.post("/api/admin/workbench/sites")
def admin_wb_site_add(body: WorkbenchSiteIn, _: None = Depends(admin_guard)):
    stype = body.type.strip()
    if stype not in ("verify", "pro", "account", "tool"):
        stype = "verify"
    name = body.name.strip()[:60]
    verify_url = body.verify_url.strip()[:500]
    buy_url = body.buy_url.strip()[:500]
    if not name:
        raise HTTPException(400, "请填写渠道名称")
    if not verify_url and not buy_url:
        raise HTTPException(400, "核验网址和购买网址至少填写一个")
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        cur = c.execute(
            "INSERT INTO workbench_sites(type, name, verify_url, buy_url, created_at) VALUES(?,?,?,?,?)",
            (stype, name, verify_url, buy_url, now),
        )
        c.commit()
        new_id = cur.lastrowid
    return {"ok": True, "id": new_id}


@app.put("/api/admin/workbench/sites/{site_id}")
def admin_wb_site_update(site_id: int, body: WorkbenchSiteIn, _: None = Depends(admin_guard)):
    stype = body.type.strip()
    if stype not in ("verify", "pro", "account", "tool"):
        stype = "verify"
    name = body.name.strip()[:60]
    verify_url = body.verify_url.strip()[:500]
    buy_url = body.buy_url.strip()[:500]
    if not name:
        raise HTTPException(400, "请填写渠道名称")
    if not verify_url and not buy_url:
        raise HTTPException(400, "核验网址和购买网址至少填写一个")
    n = x(
        "UPDATE workbench_sites SET type=?, name=?, verify_url=?, buy_url=? WHERE id=?",
        (stype, name, verify_url, buy_url, site_id),
    )
    if not n:
        raise HTTPException(404, "渠道不存在")
    return {"ok": True, "id": site_id}


@app.delete("/api/admin/workbench/sites/{site_id}")
def admin_wb_site_delete(site_id: int, _: None = Depends(admin_guard)):
    with DB_LOCK, closing(conn()) as c:
        c.execute("UPDATE workbench_keys SET site_id=NULL WHERE site_id=?", (site_id,))
        cur = c.execute("DELETE FROM workbench_sites WHERE id=?", (site_id,))
        c.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "渠道不存在")
    return {"ok": True}


@app.post("/api/admin/workbench/keys/batch")
def admin_wb_keys_batch(body: WorkbenchKeyBatchIn, _: None = Depends(admin_guard)):
    ktype = body.type.strip()
    if ktype not in ("verify", "pro"):
        raise HTTPException(400, "卡密类型仅支持反重力或 Pro")
    clean_codes = list(dict.fromkeys(c.strip() for c in (body.codes or []) if isinstance(c, str) and c.strip()))
    if not clean_codes:
        raise HTTPException(400, "请输入至少一张卡密")
    if len(clean_codes) > 500:
        raise HTTPException(400, "单次最多录入 500 张卡密")
    now = int(time.time())
    today_str = time.strftime("%Y-%m-%d", time.localtime(now))
    inserted = 0
    skipped = 0
    cost_id = None
    with DB_LOCK, closing(conn()) as c:
        site_name = ""
        if body.site_id:
            sr = c.execute("SELECT name FROM workbench_sites WHERE id=?", (body.site_id,)).fetchone()
            if sr:
                site_name = sr["name"]
        uses = max(1, min(1000, int(body.uses_per_key or 1)))
        for code in clean_codes:
            cur = c.execute(
                "INSERT OR IGNORE INTO workbench_keys(type, site_id, code, assigned_item_id, total_uses, remaining_uses, created_at) VALUES(?,?,?,NULL,?,?,?)",
                (ktype, body.site_id, code, uses, uses, now),
            )
            if cur.rowcount == 1:
                inserted += 1
            else:
                skipped += 1
        if inserted > 0 and body.sync_cost and body.total_cost and body.total_cost > 0:
            cents = int(round(float(body.total_cost) * 100))
            total_qty = inserted * uses
            if cents > 0:
                cat = "verify_key" if ktype == "verify" else "pro_key"
                label = "反重力卡密" if ktype == "verify" else "Pro卡密"
                suffix = f"（{inserted}张×{uses}次）" if uses > 1 else ""
                note = (f"{site_name} {label}{suffix}".strip() if site_name else f"{label}{suffix}")
                ccur = c.execute(
                    "INSERT INTO purchase_costs(amount, note, category, qty, cost_date, created_at) VALUES(?,?,?,?,?,?)",
                    (cents, note[:120], cat, total_qty, today_str, now),
                )
                cost_id = ccur.lastrowid
        c.commit()
    return {"ok": True, "inserted": inserted, "skipped": skipped, "cost_id": cost_id}


@app.patch("/api/admin/workbench/keys/{key_id}/uses")
def admin_wb_key_update_uses(key_id: int, body: WorkbenchKeyUsesIn, _: None = Depends(admin_guard)):
    """修改已有卡密的剩余次数/总次数（老卡密秒改多次卡）。"""
    rem = int(body.remaining_uses)
    if rem < 1 or rem > 1000:
        raise HTTPException(400, "剩余次数须在 1~1000 之间")
    r = q1("SELECT id, COALESCE(total_uses, 1) AS total_uses FROM workbench_keys WHERE id=?", (key_id,))
    if not r:
        raise HTTPException(404, "卡密不存在")
    in_use = q1(
        "SELECT COUNT(*) n FROM workbench_items WHERE stocked_at IS NULL AND (verify_key_id=? OR pro_key_id=?)",
        (key_id, key_id),
    )["n"]
    if rem < in_use:
        raise HTTPException(409, f"当前已有 {in_use} 个账号正在待查占用该卡密，剩余次数不能小于 {in_use}")
    tot = int(body.total_uses) if body.total_uses is not None and int(body.total_uses) >= rem else max(int(r["total_uses"]), rem)
    x("UPDATE workbench_keys SET remaining_uses=?, total_uses=? WHERE id=?", (rem, tot, key_id))
    return {"ok": True, "id": key_id, "remaining_uses": rem, "total_uses": tot}


@app.delete("/api/admin/workbench/keys/{key_id}")
def admin_wb_key_delete(key_id: int, _: None = Depends(admin_guard)):
    r = q1("SELECT id FROM workbench_keys WHERE id=?", (key_id,))
    if not r:
        raise HTTPException(404, "卡密不存在")
    in_use = q1(
        "SELECT COUNT(*) n FROM workbench_items WHERE stocked_at IS NULL AND (verify_key_id=? OR pro_key_id=?)",
        (key_id, key_id),
    )["n"]
    if in_use > 0:
        raise HTTPException(409, f"该卡密正被 {in_use} 个账号使用中，请先在账号卡片点「成功」或「失败回池」")
    x("DELETE FROM workbench_keys WHERE id=?", (key_id,))
    return {"ok": True}


@app.post("/api/admin/workbench/items/batch")
def admin_wb_items_batch(body: WorkbenchItemBatchIn, _: None = Depends(admin_guard)):
    clean_items = [it for it in (body.items or []) if isinstance(it, str) and it.strip()]
    if not clean_items:
        raise HTTPException(400, "没有可录入的有效账号内容")
    if len(clean_items) > 500:
        raise HTTPException(400, "单次最多录入 500 个账号")
    source = (body.source or "进货").strip()[:30]
    source_note = (body.source_note or "").strip()[:80]
    now = int(time.time())
    today_str = time.strftime("%Y-%m-%d", time.localtime(now))
    inserted_ids: list[int] = []
    skipped = 0
    cost_id = None
    with DB_LOCK, closing(conn()) as c:
        existing_rows = c.execute("SELECT payload FROM workbench_items WHERE stocked_at IS NULL").fetchall()
        seen: set[str] = set()
        for row in existing_rows:
            try:
                seen.add(dec(row["payload"], b"workbench"))
            except Exception:
                pass
        for item in clean_items:
            if item in seen:
                skipped += 1
                continue
            seen.add(item)
            cur = c.execute(
                """INSERT INTO workbench_items(payload, source, source_note, created_at)
                   VALUES(?,?,?,?)""",
                (enc(item, b"workbench"), source, source_note, now),
            )
            inserted_ids.append(cur.lastrowid)
        if inserted_ids and body.sync_cost and body.total_cost and body.total_cost > 0:
            cents = int(round(float(body.total_cost) * 100))
            if cents > 0:
                note = source_note or f"{source}账号"
                ccur = c.execute(
                    "INSERT INTO purchase_costs(amount, note, category, qty, cost_date, created_at) VALUES(?,?,?,?,?,?)",
                    (cents, note[:120], "account", len(inserted_ids), today_str, now),
                )
                cost_id = ccur.lastrowid
        c.commit()
    return {"ok": True, "inserted": len(inserted_ids), "skipped": skipped, "ids": inserted_ids, "cost_id": cost_id}


@app.get("/api/admin/workbench/items/{item_id}")
def admin_wb_item_detail(item_id: int, _: None = Depends(admin_guard)):
    r = q1(
        """SELECT id, payload, source, source_note, verify_status, verify_key_id,
                  pro_status, pro_key_id, stocked_sku, stocked_sku_title, stocked_stock_id, stocked_at, created_at
           FROM workbench_items WHERE id=?""",
        (item_id,),
    )
    if not r:
        raise HTTPException(404, "账号不存在")
    try:
        plain = dec(r["payload"], b"workbench")
    except Exception:
        plain = "[解密失败：主密钥不匹配]"
    return {
        "id": r["id"],
        "payload": plain,
        "source": r["source"],
        "source_note": r["source_note"],
        "verify_status": r["verify_status"],
        "pro_status": r["pro_status"],
        "stocked_sku": r["stocked_sku"],
        "stocked_sku_title": r["stocked_sku_title"],
        "stocked_stock_id": r["stocked_stock_id"],
        "stocked_at": r["stocked_at"],
    }


@app.put("/api/admin/workbench/items/{item_id}")
def admin_wb_item_update(item_id: int, body: WorkbenchItemUpdateIn, _: None = Depends(admin_guard)):
    if not body.payload or not body.payload.strip():
        raise HTTPException(400, "账号内容不能为空")
    with DB_LOCK, closing(conn()) as c:
        r = c.execute("SELECT id, source, source_note, stocked_at FROM workbench_items WHERE id=?", (item_id,)).fetchone()
        if not r:
            raise HTTPException(404, "账号不存在")
        if r["stocked_at"] is not None:
            raise HTTPException(409, "已铺货入库的记录不可修改，请到仓库中操作")
        src = (body.source if body.source is not None else r["source"]).strip()[:30]
        note = (body.source_note if body.source_note is not None else r["source_note"]).strip()[:80]
        c.execute(
            "UPDATE workbench_items SET payload=?, source=?, source_note=? WHERE id=?",
            (enc(body.payload, b"workbench"), src, note, item_id),
        )
        c.commit()
    return {"ok": True, "id": item_id}


@app.delete("/api/admin/workbench/items/{item_id}")
def admin_wb_item_delete(item_id: int, _: None = Depends(admin_guard)):
    with DB_LOCK, closing(conn()) as c:
        c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE assigned_item_id=?", (item_id,))
        cur = c.execute("DELETE FROM workbench_items WHERE id=?", (item_id,))
        c.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "账号不存在")
    return {"ok": True}


@app.post("/api/admin/workbench/items/{item_id}/track")
def admin_wb_item_track(item_id: int, body: WorkbenchTrackActionIn, _: None = Depends(admin_guard)):
    track = body.track.strip()
    action = body.action.strip()
    if track not in ("verify", "pro"):
        raise HTTPException(400, "无效的进度类型")
    st_col = "verify_status" if track == "verify" else "pro_status"
    key_col = "verify_key_id" if track == "verify" else "pro_key_id"

    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        item = c.execute(f"SELECT id, {st_col} AS st, {key_col} AS kid, stocked_at FROM workbench_items WHERE id=?", (item_id,)).fetchone()
        if not item:
            c.execute("ROLLBACK")
            raise HTTPException(404, "账号不存在")
        if item["stocked_at"] is not None:
            c.execute("ROLLBACK")
            raise HTTPException(409, "该账号已铺货入库")

        assigned_key_code = None
        if action == "assign_key":
            if item["kid"] is not None:
                c.execute("ROLLBACK")
                raise HTTPException(409, "该项已绑定卡密，请先点成功或失败回池")
            k_sql = """SELECT k.id, k.code
                       FROM workbench_keys k
                       WHERE k.type=?
                         AND COALESCE(k.remaining_uses, 1) > (
                           SELECT COUNT(*) FROM workbench_items w
                           WHERE w.stocked_at IS NULL AND (w.verify_key_id = k.id OR w.pro_key_id = k.id)
                         )"""
            k_args: list[Any] = [track]
            if body.site_id is not None:
                k_sql += " AND k.site_id=?"
                k_args.append(body.site_id)
            k_sql += " ORDER BY k.id ASC LIMIT 1"
            krow = c.execute(k_sql, tuple(k_args)).fetchone()
            if not krow:
                c.execute("ROLLBACK")
                raise HTTPException(409, "对应卡密池暂无可用次数，请先录入卡密")
            c.execute(f"UPDATE workbench_items SET {st_col}='checking', {key_col}=? WHERE id=?", (krow["id"], item_id))
            assigned_key_code = krow["code"]
        elif action == "self_done":
            c.execute(f"UPDATE workbench_items SET {st_col}='done', {key_col}=NULL WHERE id=?", (item_id,))
        elif action == "key_ok":
            # 确认成功：扣减 1 次剩余次数；扣至 0 才自动删除，多次卡继续留在池里
            if item["kid"] is not None:
                kr = c.execute("SELECT COALESCE(remaining_uses, 1) AS rem FROM workbench_keys WHERE id=?", (item["kid"],)).fetchone()
                if kr:
                    new_rem = int(kr["rem"]) - 1
                    if new_rem <= 0:
                        c.execute("DELETE FROM workbench_keys WHERE id=?", (item["kid"],))
                    else:
                        c.execute("UPDATE workbench_keys SET remaining_uses=? WHERE id=?", (new_rem, item["kid"]))
            c.execute(f"UPDATE workbench_items SET {st_col}='done', {key_col}=NULL WHERE id=?", (item_id,))
        elif action == "key_fail":
            # 失败：不扣次数，仅解除本账号绑定并恢复未开始
            c.execute(f"UPDATE workbench_items SET {st_col}='todo', {key_col}=NULL WHERE id=?", (item_id,))
        elif action == "reset":
            c.execute(f"UPDATE workbench_items SET {st_col}='todo', {key_col}=NULL WHERE id=?", (item_id,))
        else:
            c.execute("ROLLBACK")
            raise HTTPException(400, "不支持的操作")
        c.commit()
    return {"ok": True, "code": assigned_key_code}


@app.post("/api/admin/workbench/items/batch-assign")
def admin_wb_items_batch_assign(body: WorkbenchBatchAssignIn, _: None = Depends(admin_guard)):
    """批量为勾选的未开始账号领取卡密（多次卡自动复用剩余次数派发给多个账号）。"""
    track = (body.track or "").strip()
    if track not in ("verify", "pro"):
        raise HTTPException(400, "轨道只能是 verify 或 pro")
    ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    if not ids:
        raise HTTPException(400, "请先勾选要领卡密的账号")
    st_col = "verify_status" if track == "verify" else "pro_status"
    key_col = "verify_key_id" if track == "verify" else "pro_key_id"

    assigned = 0
    skipped = 0
    shortage = 0
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        for iid in ids:
            item = c.execute(
                f"SELECT id, {st_col} AS st, {key_col} AS kid, stocked_at FROM workbench_items WHERE id=?",
                (iid,),
            ).fetchone()
            if not item or item["stocked_at"] is not None or item["st"] != "todo" or item["kid"] is not None:
                skipped += 1
                continue
            k_sql = """SELECT k.id
                       FROM workbench_keys k
                       WHERE k.type=?
                         AND COALESCE(k.remaining_uses, 1) > (
                           SELECT COUNT(*) FROM workbench_items w
                           WHERE w.stocked_at IS NULL AND (w.verify_key_id = k.id OR w.pro_key_id = k.id)
                         )"""
            k_args: list[Any] = [track]
            if body.site_id is not None:
                k_sql += " AND k.site_id=?"
                k_args.append(body.site_id)
            k_sql += " ORDER BY k.id ASC LIMIT 1"
            krow = c.execute(k_sql, tuple(k_args)).fetchone()
            if not krow:
                shortage += 1
                continue
            c.execute(f"UPDATE workbench_items SET {st_col}='checking', {key_col}=? WHERE id=?", (krow["id"], iid))
            assigned += 1
        c.commit()
    return {"ok": True, "assigned": assigned, "skipped": skipped, "shortage": shortage}


@app.post("/api/admin/workbench/items/copy")
def admin_wb_items_copy(body: WorkbenchIdsIn, _: None = Depends(admin_guard)):
    """批量解密选中账号，每个账号整理为干净的一行，供一键复制批量过验证/订阅。"""
    ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    if not ids:
        raise HTTPException(400, "请先勾选要复制的账号")
    if len(ids) > 500:
        raise HTTPException(400, "单次最多复制 500 个账号")
    ph = ",".join("?" for _ in ids)
    rows = q(f"SELECT id, payload FROM workbench_items WHERE id IN ({ph})", tuple(ids))
    by_id = {r["id"]: r["payload"] for r in rows}
    lines: list[str] = []
    for iid in ids:
        blob = by_id.get(iid)
        if not blob:
            continue
        try:
            plain = dec(blob, b"workbench")
            one_line = re.sub(r"\s*\r?\n\s*", " ", plain.strip())
            if one_line:
                lines.append(one_line)
        except Exception:
            lines.append(f"[#{iid} 解密失败]")
    return {"ok": True, "count": len(lines), "text": "\n".join(lines)}


@app.post("/api/admin/workbench/items/batch-track")
def admin_wb_items_batch_track(body: WorkbenchBatchTrackIn, _: None = Depends(admin_guard)):
    """批量将勾选账号的反重力或 Pro 轨道标记为已完成（自动跳过已入库账号）。"""
    track = (body.track or "").strip()
    action = (body.action or "self_done").strip()
    if track not in ("verify", "pro"):
        raise HTTPException(400, "轨道只能是 verify 或 pro")
    if action not in ("self_done", "reset"):
        raise HTTPException(400, "不支持的批量操作")
    ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    if not ids:
        raise HTTPException(400, "请先勾选账号")
    status_col = "verify_status" if track == "verify" else "pro_status"
    key_col = "verify_key_id" if track == "verify" else "pro_key_id"
    next_status = "done" if action == "self_done" else "todo"
    updated = 0
    skipped = 0
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        ph = ",".join("?" for _ in ids)
        rows = c.execute(
            f"SELECT id, stocked_at, {key_col} AS kid FROM workbench_items WHERE id IN ({ph})",
            tuple(ids),
        ).fetchall()
        for r in rows:
            if r["stocked_at"] is not None:
                skipped += 1
                continue
            if r["kid"] is not None:
                c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE id=?", (r["kid"],))
            c.execute(
                f"UPDATE workbench_items SET {status_col}=?, {key_col}=NULL WHERE id=?",
                (next_status, r["id"]),
            )
            updated += 1
        c.commit()
    return {"ok": True, "updated": updated, "skipped": skipped}


@app.post("/api/admin/workbench/stock-push")
def admin_wb_stock_push(body: WorkbenchStockPushIn, _: None = Depends(admin_guard)):
    sku_id = (body.sku or "").strip()
    pool = normalize_stock_pool(body.pool)
    ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    if not sku_id or not ids:
        raise HTTPException(400, "请选择目标商品和要铺货的账号")
    now = int(time.time())
    pushed = 0
    skipped = 0
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        srow = c.execute("SELECT id, title FROM sku WHERE id=?", (sku_id,)).fetchone()
        if not srow:
            c.execute("ROLLBACK")
            raise HTTPException(404, "目标商品不存在")
        ph = ",".join("?" for _ in ids)
        wb_rows = c.execute(
            f"SELECT id, payload, verify_key_id, pro_key_id, stocked_at FROM workbench_items WHERE id IN ({ph}) ORDER BY id ASC",
            tuple(ids),
        ).fetchall()
        if not wb_rows:
            c.execute("ROLLBACK")
            raise HTTPException(404, "未找到对应的工作台账号")
        existing_stock = c.execute("SELECT payload FROM stock WHERE sku=? AND status='available'", (sku_id,)).fetchall()
        seen_stock: set[str] = set()
        for r in existing_stock:
            try:
                seen_stock.add(dec(r["payload"], b"stock"))
            except Exception:
                pass
        for wr in wb_rows:
            if wr["stocked_at"] is not None:
                skipped += 1
                continue
            try:
                plain = dec(wr["payload"], b"workbench")
            except Exception:
                c.execute("ROLLBACK")
                raise HTTPException(500, f"工作台账号 #{wr['id']} 解密失败")
            if plain in seen_stock:
                skipped += 1
                continue
            seen_stock.add(plain)
            scur = c.execute("INSERT INTO stock(sku, payload, pool) VALUES(?,?,?)", (sku_id, enc(plain, b"stock"), pool))
            stock_id = scur.lastrowid
            # 若铺货时仍占着未核销卡密，安全释放回池避免卡密死锁
            c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE assigned_item_id=?", (wr["id"],))
            c.execute(
                """UPDATE workbench_items
                   SET stocked_sku=?, stocked_sku_title=?, stocked_pool=?, stocked_stock_id=?, stocked_at=?,
                       verify_key_id=NULL, pro_key_id=NULL
                   WHERE id=?""",
                (sku_id, srow["title"], pool, stock_id, now, wr["id"]),
            )
            pushed += 1
        if pushed > 0 and pool == "auto":
            c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sku_id,))
        c.commit()
    return {"ok": True, "pushed": pushed, "skipped": skipped, "sku_title": srow["title"], "pool": pool}


# ---------------------------------------------------------------------------
# 后台订单管理（扫码自动发货 + 申诉举证套件 + 查单同步 + 人工补单）
# ---------------------------------------------------------------------------

@app.get("/api/admin/orders")
def admin_orders(q_str: str = "", status: str = "", limit: int = 120, _: None = Depends(admin_guard)):
    _sweep_expired_orders()
    conds, args = [], []
    kw = q_str.strip()
    if kw:
        conds.append("(order_no LIKE ? OR sku LIKE ? OR sku_title LIKE ? OR epay_trade_no LIKE ? OR api_trade_no LIKE ? OR client_ip LIKE ? OR note LIKE ?)")
        like = f"%{kw}%"
        args.extend([like] * 7)
    st = status.strip()
    if st in ("pending", "delivered", "expired"):
        conds.append("status=?")
        args.append(st)
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    rows = q(
        f"""SELECT o.order_no, o.sku, o.sku_title, o.pay_name, o.qty, o.amount, o.actual_money, o.pay_type,
                   o.epay_trade_no, o.api_trade_no, o.status, o.created_at, o.paid_at, o.delivered_at,
                   o.agreed_at, o.client_ip, o.first_view_at, o.last_claim_at, o.claim_count,
                   o.first_copy_at, o.copy_count, o.note, o.delivery_mode, o.manual_done_at,
                   (SELECT COUNT(*) FROM stock s WHERE s.order_no = o.order_no AND s.status = 'sold') AS delivered_items_count
            FROM orders o {where}
            ORDER BY o.created_at DESC LIMIT ?""",
        tuple(args) + (max(1, min(limit, 500)),),
    )
    manual_pool_rows = q(
        "SELECT sku, COUNT(*) n FROM stock WHERE status='available' AND COALESCE(pool,'auto')='manual' GROUP BY sku"
    )
    manual_pool_avail = {r["sku"]: int(r["n"] or 0) for r in manual_pool_rows}
    pending_manual_row = q1(
        """SELECT COUNT(*) n FROM orders o
           WHERE o.status='delivered'
             AND COALESCE(o.delivery_mode,'auto')='manual'
             AND o.manual_done_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM stock s WHERE s.order_no = o.order_no AND s.status = 'sold')"""
    )
    return {
        "manual_pool_avail": manual_pool_avail,
        "pending_manual_orders_count": int(pending_manual_row["n"] or 0) if pending_manual_row else 0,
        "items": [
            {
                "order_no": r["order_no"],
                "sku": r["sku"],
                "sku_title": r["sku_title"] or r["sku"],
                "delivery_mode": r["delivery_mode"] or "auto",
                "manual_done_at": r["manual_done_at"],
                "delivered_items_count": int(r["delivered_items_count"] or 0),
                "pay_name": r["pay_name"] or cfg_pay_name(),
                "qty": r["qty"] or 1,
                "amount": r["amount"] / 100,
                "actual_money": r["actual_money"] or f"{r['amount'] / 100:.2f}",
                "pay_type": r["pay_type"] or "alipay",
                "epay_trade_no": r["epay_trade_no"] or "",
                "api_trade_no": r["api_trade_no"] or "",
                "status": r["status"],
                "created_at": r["created_at"],
                "paid_at": r["paid_at"],
                "delivered_at": r["delivered_at"],
                "agreed_at": r["agreed_at"],
                "client_ip": r["client_ip"] or "",
                "first_view_at": r["first_view_at"],
                "last_claim_at": r["last_claim_at"],
                "claim_count": r["claim_count"] or 0,
                "first_copy_at": r["first_copy_at"],
                "copy_count": r["copy_count"] or 0,
                "note": r["note"] or "",
            }
            for r in rows
        ]
    }


@app.get("/api/admin/orders/{order_no}/detail")
def admin_order_detail(order_no: str, req: Request, _: None = Depends(admin_guard)):
    ono = normalize_order_no(order_no)
    row = q1("SELECT * FROM orders WHERE order_no=?", (ono,))
    if not row:
        raise HTTPException(404, "订单不存在")
    st_rows = q("SELECT id, payload, sold_at FROM stock WHERE order_no=? AND status='sold' ORDER BY id ASC", (ono,))
    items = []
    for sr in st_rows:
        try:
            plain = dec(sr["payload"], b"stock")
        except Exception:
            plain = "[解密失败：主密钥不匹配]"
        items.append({"id": sr["id"], "payload": plain, "sold_at": sr["sold_at"]})
    manual_pool_avail = q1(
        "SELECT COUNT(*) n FROM stock WHERE sku=? AND status='available' AND COALESCE(pool,'auto')='manual'",
        (row["sku"],),
    )["n"]
    return {
        "ok": True,
        "order_no": row["order_no"],
        "sku": row["sku"],
        "sku_title": row["sku_title"] or row["sku"],
        "delivery_mode": row["delivery_mode"] or "auto",
        "manual_done_at": row["manual_done_at"],
        "manual_pool_avail": int(manual_pool_avail or 0),
        "pay_name": row["pay_name"] or cfg_pay_name(),
        "qty": row["qty"] or 1,
        "amount": row["amount"] / 100,
        "actual_money": row["actual_money"] or f"{row['amount'] / 100:.2f}",
        "pay_type": row["pay_type"] or "alipay",
        "epay_trade_no": row["epay_trade_no"] or "",
        "api_trade_no": row["api_trade_no"] or "",
        "status": row["status"],
        "created_at": row["created_at"],
        "expires_at": row["expires_at"],
        "paid_at": row["paid_at"],
        "delivered_at": row["delivered_at"] or row["paid_at"],
        "agreed_at": row["agreed_at"] or row["created_at"],
        "agree_ver": row["agree_ver"] or AGREE_VER,
        "agree_text": row["agree_text"] or cfg_agree_text(),
        "client_ip": row["client_ip"] or "",
        "client_ua": row["client_ua"] or "",
        "delivered_sha": row["delivered_sha"] or "",
        "delivered_mask": row["delivered_mask"] or (mask_delivered_text(items[0]["payload"]) if items else ""),
        "first_view_at": row["first_view_at"],
        "last_claim_at": row["last_claim_at"],
        "claim_count": row["claim_count"] or 0,
        "view_ip": row["view_ip"] or "",
        "view_ua": row["view_ua"] or "",
        "first_copy_at": row["first_copy_at"],
        "copy_count": row["copy_count"] or 0,
        "copy_ip": row["copy_ip"] or "",
        "note": row["note"] or "",
        "merchant_name": cfg_merchant_name(),
        "merchant_category": cfg_merchant_category(),
        "site_origin": cfg_site_origin(req),
        "items": items,
    }


@app.post("/api/admin/orders/{order_no}/sync")
def admin_order_sync(order_no: str, _: None = Depends(admin_guard)):
    """手动向 pay.xioz.cn 主动查单，若已支付则自动补发。"""
    ono = normalize_order_no(order_no)
    row = q1("SELECT status FROM orders WHERE order_no=?", (ono,))
    if not row:
        raise HTTPException(404, "订单不存在")
    if row["status"] == "delivered":
        return {"ok": True, "synced": False, "message": "订单已发货"}
    paid = _query_epay_order_and_sync(ono)
    if paid:
        return {"ok": True, "synced": True, "message": "已查到付款记录并自动完成发货"}
    return {"ok": True, "synced": False, "message": "支付平台暂未返回已支付状态"}


@app.post("/api/admin/orders/{order_no}/fulfill")
def admin_order_fulfill(order_no: str, body: OrderFulfillIn, _: None = Depends(admin_guard)):
    """人工补单发货：先静默查一次支付平台以尽可能补全流水号，查不到则直接人工扣库存发货。"""
    ono = normalize_order_no(order_no)
    try:
        if _query_epay_order_and_sync(ono):
            return {"ok": True, "already": False, "order_no": ono, "synced": True}
    except HTTPException:
        raise
    except Exception:
        pass
    note = (body.note or "店主核对支付宝到账后人工补单").strip()[:200]
    res = _fulfill_order_tx(ono, actual_money=(body.actual_money or "").strip(), note=note)
    return {"ok": True, "already": res["already"], "order_no": ono}


class OrderBackfillIn(BaseModel):
    items: list[str] = []
    cost_yuan: float | None = None
    cost_note: str = ""
    order_note: str = ""


@app.post("/api/admin/orders/{order_no}/backfill")
def admin_order_backfill(order_no: str, body: OrderBackfillIn, _: None = Depends(admin_guard)):
    """人工包登单回填现做账号，并可选顺手记一笔成本到 purchase_costs。"""
    ono = normalize_order_no(order_no)
    clean_items = [str(s).strip() for s in (body.items or []) if str(s).strip()]
    cost_cents = int(round(float(body.cost_yuan) * 100)) if (body.cost_yuan is not None and float(body.cost_yuan) > 0) else 0
    if not clean_items and cost_cents <= 0:
        raise HTTPException(400, "请至少填写现做账号凭据或本单成本")

    now = int(time.time())
    today_str = time.strftime("%Y-%m-%d", time.localtime(now))
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            orow = c.execute("SELECT * FROM orders WHERE order_no=?", (ono,)).fetchone()
            if not orow:
                c.execute("ROLLBACK")
                raise HTTPException(404, "订单不存在")
            if orow["status"] != "delivered":
                c.execute("ROLLBACK")
                raise HTTPException(409, "仅已付款/已发货订单支持回填账号")

            dmode = str(orow["delivery_mode"] or "auto").strip().lower()
            qty = max(1, int(orow["qty"] or 1))
            saved_items = 0
            if clean_items:
                if dmode == "manual":
                    c.execute("DELETE FROM stock WHERE order_no=? AND status='sold'", (ono,))
                unit_cents = int(round(int(orow["amount"]) / max(1, len(clean_items))))
                for txt in clean_items:
                    c.execute(
                        "INSERT INTO stock(sku, payload, status, pool, locked_at, sold_at, order_no, sold_price) VALUES(?, ?, 'sold', 'manual', ?, ?, ?, ?)",
                        (orow["sku"], enc(txt, b"stock"), now, now, ono, unit_cents),
                    )
                saved_items = len(clean_items)
                joined = "\n---\n".join(clean_items)
                d_sha = hashlib.sha256(joined.encode("utf-8")).hexdigest()
                first_mask = mask_delivered_text(clean_items[0])
                d_mask = f"{first_mask} 等 {saved_items} 件" if saved_items > 1 else first_mask
                final_note = (body.order_note or orow["note"] or "").strip()[:300]
                c.execute(
                    """UPDATE orders
                       SET delivered_sha=?, delivered_mask=?, delivered_at=COALESCE(delivered_at, ?), note=?
                       WHERE order_no=?""",
                    (d_sha, d_mask, now, final_note, ono),
                )
            elif body.order_note:
                c.execute("UPDATE orders SET note=? WHERE order_no=?", (body.order_note.strip()[:300], ono))

            cost_id = None
            if cost_cents > 0:
                cnote = (body.cost_note or f"人工现做成本 · {ono}").strip()[:200]
                cur = c.execute(
                    "INSERT INTO purchase_costs(amount, note, category, qty, cost_date, created_at) VALUES(?,?,?,?,?,?)",
                    (cost_cents, cnote, "account", saved_items or qty, today_str, now),
                )
                cost_id = cur.lastrowid

            c.execute("COMMIT")
            return {"ok": True, "order_no": ono, "saved_items": saved_items, "cost_id": cost_id}
        except HTTPException:
            raise
        except Exception:
            c.execute("ROLLBACK")
            raise


def _bind_manual_pool_to_order_tx(c: sqlite3.Connection, orow: sqlite3.Row, now: int) -> dict[str, Any]:
    """在已开启事务内，从人工仓扣减对应数量的账号绑定给该人工包登单。"""
    ono = orow["order_no"]
    qty = max(1, int(orow["qty"] or 1))
    st_rows = c.execute(
        "SELECT id, payload FROM stock WHERE sku=? AND COALESCE(pool,'auto')='manual' AND status='available' ORDER BY id ASC LIMIT ?",
        (orow["sku"], qty),
    ).fetchall()
    if len(st_rows) < qty:
        return {"ok": False, "reason": f"人工仓库存不足（需 {qty} 条，当前仅剩 {len(st_rows)} 条）", "needed": qty, "avail": len(st_rows)}
    unit_cents = int(round(int(orow["amount"]) / qty))
    plains: list[str] = []
    for sr in st_rows:
        cur = c.execute(
            "UPDATE stock SET status='sold', locked_at=?, sold_at=?, order_no=?, sold_price=? WHERE id=? AND COALESCE(pool,'auto')='manual' AND status='available'",
            (now, now, ono, unit_cents, sr["id"]),
        )
        if cur.rowcount != 1:
            return {"ok": False, "reason": "人工仓库存状态并发变化，请重试", "needed": qty, "avail": len(st_rows)}
        try:
            plains.append(dec(sr["payload"], b"stock"))
        except Exception:
            plains.append("[解密失败]")
    joined = "\n---\n".join(plains)
    d_sha = hashlib.sha256(joined.encode("utf-8")).hexdigest()
    first_mask = mask_delivered_text(plains[0] if plains else "")
    d_mask = f"{first_mask} 等 {qty} 件" if qty > 1 else first_mask
    c.execute(
        """UPDATE orders
           SET delivered_sha=?, delivered_mask=?, delivered_at=COALESCE(delivered_at, ?)
           WHERE order_no=?""",
        (d_sha, d_mask, now, ono),
    )
    return {"ok": True, "order_no": ono, "dispatched": len(st_rows)}


@app.post("/api/admin/orders/{order_no}/fulfill-from-manual-pool")
def admin_order_fulfill_from_manual_pool(order_no: str, _: None = Depends(admin_guard)):
    """从人工仓库直接扣号发给指定已付款的人工包登订单。"""
    ono = normalize_order_no(order_no)
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            orow = c.execute("SELECT * FROM orders WHERE order_no=?", (ono,)).fetchone()
            if not orow:
                c.execute("ROLLBACK")
                raise HTTPException(404, "订单不存在")
            if orow["status"] != "delivered":
                c.execute("ROLLBACK")
                raise HTTPException(409, "仅已付款订单支持从人工仓库发货")
            if str(orow["delivery_mode"] or "auto").strip().lower() != "manual":
                c.execute("ROLLBACK")
                raise HTTPException(409, "该订单为自助秒发订单，不支持从人工仓库发货")
            already = c.execute("SELECT COUNT(*) n FROM stock WHERE order_no=? AND status='sold'", (ono,)).fetchone()["n"]
            if already > 0:
                c.execute("ROLLBACK")
                raise HTTPException(409, f"该订单已绑定 {already} 条账号，请勿重复发货")
            res = _bind_manual_pool_to_order_tx(c, orow, now)
            if not res["ok"]:
                c.execute("ROLLBACK")
                raise HTTPException(409, res["reason"])
            c.execute("COMMIT")
            return {"ok": True, "order_no": ono, "dispatched": res["dispatched"]}
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"人工仓发货失败: {e}")


class OrderManualDoneIn(BaseModel):
    done: bool = True
    note: str = ""


@app.post("/api/admin/orders/{order_no}/manual-done")
def admin_order_manual_done(order_no: str, body: OrderManualDoneIn, _: None = Depends(admin_guard)):
    """将人工/专拍订单直接标为已交付（无需填内容），适用于补价专拍或已在站外发完的批量单。"""
    ono = normalize_order_no(order_no)
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        orow = c.execute("SELECT * FROM orders WHERE order_no=?", (ono,)).fetchone()
        if not orow:
            raise HTTPException(404, "订单不存在")
        if orow["status"] != "delivered":
            raise HTTPException(409, "仅已付款订单支持标记交付完成")
        if str(orow["delivery_mode"] or "auto").strip().lower() != "manual":
            raise HTTPException(409, "该订单为自助秒发订单，无需人工标记完成")
        qty = max(1, int(orow["qty"] or 1))
        note = (body.note or "").strip()[:300]
        if body.done:
            final_note = note or (orow["note"] or "")
            new_mask = orow["delivered_mask"] or ""
            if not new_mask or "待交付" in new_mask:
                new_mask = f"人工已交付（无需填内容 · {qty} 件）"
            c.execute(
                "UPDATE orders SET manual_done_at=?, delivered_mask=?, note=? WHERE order_no=?",
                (now, new_mask, final_note, ono),
            )
        else:
            c.execute("UPDATE orders SET manual_done_at=NULL WHERE order_no=?", (ono,))
        c.commit()
    return {"ok": True, "order_no": ono, "manual_done_at": now if body.done else None}


@app.post("/api/admin/orders/batch-fulfill-manual-pool")
def admin_orders_batch_fulfill_manual_pool(_: None = Depends(admin_guard)):
    """按付款时间先后，一键从人工仓库发完所有待回填的人工包登订单。"""
    now = int(time.time())
    fulfilled: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            pending_orders = c.execute(
                """SELECT o.* FROM orders o
                   WHERE o.status='delivered'
                     AND COALESCE(o.delivery_mode,'auto')='manual'
                     AND o.manual_done_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM stock s WHERE s.order_no = o.order_no AND s.status = 'sold')
                   ORDER BY COALESCE(o.paid_at, o.created_at) ASC, o.order_no ASC"""
            ).fetchall()
            for orow in pending_orders:
                res = _bind_manual_pool_to_order_tx(c, orow, now)
                if res["ok"]:
                    fulfilled.append({"order_no": orow["order_no"], "sku": orow["sku"], "qty": res["dispatched"]})
                else:
                    skipped.append({"order_no": orow["order_no"], "sku": orow["sku"], "reason": res["reason"]})
            c.execute("COMMIT")
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"批量人工仓发货失败: {e}")
    return {
        "ok": True,
        "fulfilled_count": len(fulfilled),
        "skipped_count": len(skipped),
        "fulfilled": fulfilled,
        "skipped": skipped,
    }


@app.get("/api/admin/epay/test")
def admin_epay_test(_: None = Depends(admin_guard)):
    """一键测试 pay.xioz.cn 商户信息连通性（/xpay/epay/api.php?act=query）。"""
    pid = cfg_epay_pid()
    key = cfg_epay_key()
    if not pid or not key:
        raise HTTPException(400, "请先配置商户 PID 与 KEY（环境变量或下方设置）")
    gw = cfg_epay_gateway()
    url = f"{gw}/xpay/epay/api.php?" + urllib.parse.urlencode({"act": "query", "pid": pid, "key": key})
    res = _http_get_json(url, timeout=10)
    if str(res.get("code")) != "1":
        raise HTTPException(502, f"商户查询失败：{res.get('msg') or res.get('message') or res}")
    return {
        "ok": True,
        "pid": res.get("pid"),
        "active": res.get("active"),
        "money": res.get("money"),
        "orders": res.get("orders"),
        "order_today": res.get("order_today"),
        "order_lastday": res.get("order_lastday"),
    }


# ---------------------------------------------------------------------------
# 商品与库存管理
# ---------------------------------------------------------------------------

@app.get("/api/admin/skus")
def admin_skus(_: None = Depends(admin_guard)):
    now = int(time.time())
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.detail, s.notice, s.price, s.promo_price, s.promo_ends_at,
                  s.badge, s.active,
                  COALESCE(s.manual_enabled, 1) AS manual_enabled,
                  COALESCE(s.manual_surcharge, 2000) AS manual_surcharge,
                  s.sort,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='available') AS avail,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='available' AND COALESCE(k.pool,'auto')='auto') AS avail_auto,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku=s.id AND k.status='available' AND COALESCE(k.pool,'auto')='manual') AS avail_manual,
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
                "manual_enabled": bool(r["manual_enabled"]),
                "manual_surcharge": max(0, int(r["manual_surcharge"] or 0)) / 100,
                "sort": r["sort"],
                "available": r["avail"],
                "available_auto": r["avail_auto"],
                "available_manual": r["avail_manual"],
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
    existing = q1(
        """SELECT active, sort,
                  COALESCE(manual_enabled, 1) AS manual_enabled,
                  COALESCE(manual_surcharge, 2000) AS manual_surcharge
           FROM sku WHERE id=?""",
        (sid,),
    )
    act = (1 if body.active else 0) if body.active is not None else (existing["active"] if existing else 1)
    manual_en = (1 if body.manual_enabled else 0) if body.manual_enabled is not None else (existing["manual_enabled"] if existing else 1)
    if body.manual_surcharge is not None:
        manual_surcharge_cents = int(round(float(body.manual_surcharge) * 100))
        if manual_surcharge_cents < 0:
            raise HTTPException(400, "人工加价不能为负数")
    else:
        manual_surcharge_cents = int(existing["manual_surcharge"]) if existing else MANUAL_SURCHARGE_CENTS
    if body.sort is not None:
        sort_val = body.sort
    elif existing:
        sort_val = existing["sort"]
    else:
        mx = q1("SELECT COALESCE(MAX(sort), 0) m FROM sku")["m"]
        sort_val = int(mx) + 10

    x(
        """INSERT INTO sku(id,title,subtitle,detail,notice,price,promo_price,promo_ends_at,badge,active,manual_enabled,manual_surcharge,sort)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             title=excluded.title, subtitle=excluded.subtitle,
             detail=excluded.detail, notice=excluded.notice,
             price=excluded.price, promo_price=excluded.promo_price,
             promo_ends_at=excluded.promo_ends_at, badge=excluded.badge,
             active=excluded.active, manual_enabled=excluded.manual_enabled,
             manual_surcharge=excluded.manual_surcharge, sort=excluded.sort""",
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
            manual_en,
            manual_surcharge_cents,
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
        if c.execute("SELECT 1 FROM stock WHERE sku=? AND status='locked' LIMIT 1", (sid,)).fetchone():
            c.execute("ROLLBACK")
            raise HTTPException(409, "该商品存在锁定中的库存，无法删除")
        c.execute("DELETE FROM stock WHERE sku=?", (sid,))
        c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sid,))
        c.execute("DELETE FROM sku WHERE id=?", (sid,))
        c.execute("COMMIT")
    return {"ok": True, "id": sid}


_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")


def _extract_account_preview(plain: str) -> str:
    """从解密后的账号原文提取易辨识的展示标识：优先完整邮箱，无邮箱则取首行摘要。"""
    if not plain:
        return ""
    m = _EMAIL_RE.search(plain)
    if m:
        return m.group(0)
    for line in plain.splitlines():
        s = line.strip()
        if s:
            return s if len(s) <= 48 else s[:47] + "…"
    return ""


@app.post("/api/admin/stock")
def admin_stock_add_one(body: StockOneIn, _: None = Depends(admin_guard)):
    sku = body.sku.strip()
    pool = normalize_stock_pool(body.pool)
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
        cur = c.execute("INSERT INTO stock(sku,payload,pool) VALUES(?,?,?)", (sku, enc(body.payload, b"stock"), pool))
        if pool == "auto":
            c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sku,))
        c.commit()
        new_id = cur.lastrowid
    return {"ok": True, "id": new_id, "sku": sku, "pool": pool}


@app.post("/api/admin/stock/batch")
def admin_stock_add_batch(body: StockBatchIn, _: None = Depends(admin_guard)):
    sku = body.sku.strip()
    pool = normalize_stock_pool(body.pool)
    if not q1("SELECT 1 FROM sku WHERE id=?", (sku,)):
        raise HTTPException(404, "商品不存在")
    clean_items = [it for it in (body.items or []) if isinstance(it, str) and it.strip()]
    if not clean_items:
        raise HTTPException(400, "没有可入库的有效内容")
    if len(clean_items) > 500:
        raise HTTPException(400, "单次批量入库最多 500 条")
    inserted_ids: list[int] = []
    skipped = 0
    with DB_LOCK, closing(conn()) as c:
        existing_rows = c.execute("SELECT payload FROM stock WHERE sku=? AND status='available'", (sku,)).fetchall()
        seen: set[str] = set()
        for row in existing_rows:
            try:
                seen.add(dec(row["payload"], b"stock"))
            except Exception:
                pass
        for item in clean_items:
            if item in seen:
                skipped += 1
                continue
            seen.add(item)
            cur = c.execute("INSERT INTO stock(sku,payload,pool) VALUES(?,?,?)", (sku, enc(item, b"stock"), pool))
            inserted_ids.append(cur.lastrowid)
        if inserted_ids and pool == "auto":
            c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sku,))
        c.commit()
    return {"ok": True, "sku": sku, "pool": pool, "inserted": len(inserted_ids), "skipped": skipped, "ids": inserted_ids}


@app.get("/api/admin/stock")
def admin_stock(sku: str = "", status: str = "", pool: str = "", limit: int = 200, _: None = Depends(admin_guard)):
    conds, args = [], []
    if sku:
        conds.append("k.sku=?")
        args.append(sku)
    p_filter = pool.strip().lower()
    if p_filter in ("auto", "manual"):
        conds.append("COALESCE(k.pool,'auto')=?")
        args.append(p_filter)
    if status == "sold_manual":
        conds.append("k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%'")
    elif status == "sold_auto":
        conds.append("k.status='sold' AND COALESCE(k.order_no,'') NOT LIKE 'MANUAL%'")
    elif status:
        conds.append("k.status=?")
        args.append(status)
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    rows = q(
        f"""SELECT k.id, k.sku, s.title AS sku_title, k.payload, k.status, COALESCE(k.pool,'auto') AS pool, k.order_no, k.locked_at, k.sold_at
            FROM stock k LEFT JOIN sku s ON s.id=k.sku {where}
            ORDER BY k.id DESC LIMIT ?""",
        tuple(args) + (max(1, min(limit, 500)),),
    )

    counts = None
    if sku:
        pool_cond = " AND COALESCE(pool,'auto')=?" if p_filter in ("auto", "manual") else ""
        pool_args = (sku, p_filter) if p_filter in ("auto", "manual") else (sku,)
        cr = q1(
            f"""SELECT
                  SUM(CASE WHEN status='available' THEN 1 ELSE 0 END) AS available,
                  SUM(CASE WHEN status='locked' THEN 1 ELSE 0 END) AS locked,
                  SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_manual,
                  SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') NOT LIKE 'MANUAL%' THEN 1 ELSE 0 END) AS sold_auto
               FROM stock WHERE sku=?{pool_cond}""",
            pool_args,
        )
        pr = q1(
            """SELECT
                  SUM(CASE WHEN status='available' AND COALESCE(pool,'auto')='auto' THEN 1 ELSE 0 END) AS available_auto,
                  SUM(CASE WHEN status='available' AND COALESCE(pool,'auto')='manual' THEN 1 ELSE 0 END) AS available_manual
               FROM stock WHERE sku=?""",
            (sku,),
        )
        counts = {
            "available": (cr["available"] or 0) if cr else 0,
            "available_auto": (pr["available_auto"] or 0) if pr else 0,
            "available_manual": (pr["available_manual"] or 0) if pr else 0,
            "locked": (cr["locked"] or 0) if cr else 0,
            "sold_manual": (cr["sold_manual"] or 0) if cr else 0,
            "sold_auto": (cr["sold_auto"] or 0) if cr else 0,
        }

    items_out = []
    for r in rows:
        try:
            plain = dec(r["payload"], b"stock")
            preview = _extract_account_preview(plain)
        except Exception:
            preview = "[解密失败]"
        items_out.append(
            {
                "id": r["id"],
                "sku": r["sku"],
                "sku_title": r["sku_title"] or r["sku"],
                "preview": preview,
                "status": r["status"],
                "pool": r["pool"] or "auto",
                "dispatch_type": _dispatch_type_of(r["status"], r["order_no"]),
                "order_no": r["order_no"],
                "locked_at": r["locked_at"],
                "sold_at": r["sold_at"],
            }
        )

    return {
        "counts": counts,
        "items": items_out,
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
    r = q1("SELECT id, sku, payload, status, COALESCE(pool,'auto') AS pool, order_no, locked_at, sold_at FROM stock WHERE id=?", (item_id,))
    if not r:
        raise HTTPException(404, "库存不存在")
    try:
        plain = dec(r["payload"], b"stock")
    except Exception:
        plain = "[解密失败：主密钥不匹配]"
    return {
        "id": r["id"],
        "sku": r["sku"],
        "status": r["status"],
        "pool": r["pool"] or "auto",
        "dispatch_type": _dispatch_type_of(r["status"], r["order_no"]),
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
                pool = normalize_stock_pool(body.pool)
                rows = c.execute(
                    "SELECT id, sku, status, payload FROM stock WHERE sku=? AND COALESCE(pool,'auto')=? AND status='available' ORDER BY id ASC LIMIT ?",
                    (sku, pool, qty),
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
                    raise HTTPException(409, "仅支持撤销人工出货批次，订单出货请到「02 放行」操作")
                rows = c.execute("SELECT id FROM stock WHERE status='sold' AND order_no=?", (batch_no,)).fetchall()
                if not rows:
                    c.execute("ROLLBACK")
                    raise HTTPException(404, "该批次没有可撤销的人工出货库存")
                target_ids = [r["id"] for r in rows]
            else:
                ph = ",".join("?" for _ in raw_ids)
                rows = c.execute(f"SELECT id, status, order_no FROM stock WHERE id IN ({ph})", tuple(raw_ids)).fetchall()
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
                    raise HTTPException(409, "仅支持撤销人工出货的库存，订单出货或未出货条目不可撤销")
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
        raise HTTPException(409, "仅支持退回人工出货的库存")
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
        raise HTTPException(409, "已关联订单的库存不可直接删除，以免买家无法查看账号")
    x("DELETE FROM stock WHERE id=?", (item_id,))
    return {"ok": True}


@app.post("/api/admin/stock/transfer")
def admin_stock_transfer(body: StockTransferIn, _: None = Depends(admin_guard)):
    """将选中的未出货库存转移至另一个商品或另一个仓库池（自助仓 <-> 人工仓）。"""
    ids = list(dict.fromkeys(int(i) for i in (body.ids or []) if int(i) > 0))
    target_sku = (body.target_sku or "").strip()
    target_pool = normalize_stock_pool(body.target_pool) if body.target_pool is not None else None
    if not ids or (not target_sku and target_pool is None):
        raise HTTPException(400, "请选择要转移的库存以及目标商品或目标仓库")
    trow = None
    if target_sku:
        trow = q1("SELECT id, title FROM sku WHERE id=?", (target_sku,))
        if not trow:
            raise HTTPException(404, "目标商品不存在")

    moved = 0
    skipped = 0
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        seen: set[str] = set()
        if target_sku:
            existing_rows = c.execute(
                "SELECT payload FROM stock WHERE sku=? AND status='available'",
                (target_sku,),
            ).fetchall()
            for er in existing_rows:
                try:
                    seen.add(dec(er["payload"], b"stock"))
                except Exception:
                    pass
        ph = ",".join("?" for _ in ids)
        rows = c.execute(
            f"SELECT id, sku, COALESCE(pool,'auto') AS pool, payload, status FROM stock WHERE id IN ({ph})",
            tuple(ids),
        ).fetchall()
        for r in rows:
            if r["status"] != "available":
                skipped += 1
                continue
            dst_sku = target_sku or r["sku"]
            dst_pool = target_pool if target_pool is not None else (r["pool"] or "auto")
            if dst_sku == r["sku"] and dst_pool == (r["pool"] or "auto"):
                skipped += 1
                continue
            plain = None
            if dst_sku != r["sku"]:
                try:
                    plain = dec(r["payload"], b"stock")
                except Exception:
                    plain = None
                if plain is not None and plain in seen:
                    skipped += 1
                    continue
            cur = c.execute(
                "UPDATE stock SET sku=?, pool=? WHERE id=? AND status='available'",
                (dst_sku, dst_pool, r["id"]),
            )
            if cur.rowcount == 1:
                moved += 1
                if plain is not None and dst_sku == target_sku:
                    seen.add(plain)
            else:
                skipped += 1
        if moved > 0 and target_sku and (target_pool in (None, "auto")):
            c.execute("DELETE FROM restock_requests WHERE sku_id=?", (target_sku,))
        c.commit()
    return {
        "ok": True,
        "moved": moved,
        "skipped": skipped,
        "target_title": trow["title"] if trow else "",
        "target_pool": target_pool,
    }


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
        raise HTTPException(409, "包含锁定中或已关联订单的库存，无法删除")
    deleted = x(f"DELETE FROM stock WHERE id IN ({placeholders})", tuple(ids))
    return {"ok": True, "deleted": deleted}


# ---------------------------------------------------------------------------
# 数据导出（纯标准库生成多 Sheet .xlsx，带表头冻结、自动筛选、状态配色与列宽自适应）
# ---------------------------------------------------------------------------

_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _fmt_ts(ts: int | None) -> str:
    if not ts:
        return ""
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(int(ts)))


def _xml_clean(val: Any) -> str:
    s = "" if val is None else str(val)
    return xml_escape(_XML_CTRL_RE.sub("", s))


def _col_letter(idx: int) -> str:
    """1-based 列号转 Excel 列字母（1->A, 27->AA）。"""
    out = []
    n = idx
    while n > 0:
        n, rem = divmod(n - 1, 26)
        out.append(chr(65 + rem))
    return "".join(reversed(out))


def _display_width(s: str) -> int:
    """估算单元格显示宽度（取最长单行，中文按 2 格计）。"""
    best = 0
    for line in s.splitlines() or [""]:
        w = sum(2 if ord(ch) > 127 else 1 for ch in line)
        if w > best:
            best = w
    return best


def _badge_style_for(text: str) -> int | None:
    if text in ("未发货",):
        return 10  # 绿
    if text in ("待支付",):
        return 11  # 黄
    if text in ("扫码自动发货", "已发货", "支付宝扫码单"):
        return 12  # 蓝
    if text in ("人工出货", "已出货"):
        return 13  # 紫
    if text in ("锁定中", "已过期", "进货成本", "成本支出"):
        return 14  # 红
    return None


def _build_xlsx_styles() -> str:
    return """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="8">
    <font><sz val="10"/><color rgb="FF1F2328"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FF137333"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FFB06000"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FF1967D2"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FF7627BB"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FFC5221F"/><name val="PingFang SC"/></font>
    <font><sz val="10"/><color rgb="FF111111"/><name val="Menlo"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF141413"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF7F8FA"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE6F4EA"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF7E0"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F0FE"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3E8FD"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFCE8E6"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE2E5E9"/></left>
      <right style="thin"><color rgb="FFE2E5E9"/></right>
      <top style="thin"><color rgb="FFE2E5E9"/></top>
      <bottom style="thin"><color rgb="FFE2E5E9"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="15">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="7" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="5" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="6" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
  </cellXfs>
</styleSheet>"""


def _build_worksheet_xml(
    headers: list[str],
    rows: list[list[Any]],
    *,
    badge_cols: set[int] | None = None,
    mono_wrap_cols: set[int] | None = None,
    money_cols: set[int] | None = None,
    center_cols: set[int] | None = None,
) -> str:
    badge_cols = badge_cols or set()
    mono_wrap_cols = mono_wrap_cols or set()
    money_cols = money_cols or set()
    center_cols = center_cols or set()

    ncols = len(headers)
    col_widths = [_display_width(h) + 4 for h in headers]
    for row in rows:
        for idx, val in enumerate(row):
            if idx >= ncols:
                break
            s = "" if val is None else (f"{val:.2f}" if (idx in money_cols and isinstance(val, (int, float))) else str(val))
            w = _display_width(s) + 3
            if w > col_widths[idx]:
                col_widths[idx] = w

    cols_xml_parts = []
    for idx, w in enumerate(col_widths, start=1):
        max_w = 56 if (idx - 1) in mono_wrap_cols else 36
        clamped = max(10, min(w, max_w))
        cols_xml_parts.append(f'<col min="{idx}" max="{idx}" width="{clamped}" customWidth="1"/>')
    cols_xml = "<cols>" + "".join(cols_xml_parts) + "</cols>"

    sheet_rows = []
    # Header row
    h_cells = []
    for idx, h in enumerate(headers, start=1):
        ref = f"{_col_letter(idx)}1"
        h_cells.append(f'<c r="{ref}" t="inlineStr" s="1"><is><t>{_xml_clean(h)}</t></is></c>')
    sheet_rows.append(f'<row r="1" ht="26" customHeight="1">{"".join(h_cells)}</row>')

    # Data rows
    for r_idx, row in enumerate(rows, start=2):
        zebra = (r_idx % 2 == 1)
        max_lines = 1
        c_parts = []
        for c_idx, val in enumerate(row, start=1):
            col0 = c_idx - 1
            ref = f"{_col_letter(c_idx)}{r_idx}"
            if val is None or val == "":
                st = 3 if zebra else 2
                c_parts.append(f'<c r="{ref}" s="{st}"/>')
                continue

            if col0 in money_cols and isinstance(val, (int, float)):
                st = 7 if zebra else 6
                c_parts.append(f'<c r="{ref}" s="{st}"><v>{val:.2f}</v></c>')
            elif isinstance(val, int) and not isinstance(val, bool):
                st = (9 if zebra else 8) if col0 in center_cols else (3 if zebra else 2)
                c_parts.append(f'<c r="{ref}" s="{st}"><v>{val}</v></c>')
            else:
                text = str(val)
                lines = text.count("\n") + 1
                if lines > max_lines:
                    max_lines = lines
                st = None
                if col0 in badge_cols:
                    st = _badge_style_for(text)
                if st is None:
                    if col0 in mono_wrap_cols:
                        st = 5 if zebra else 4
                    elif col0 in center_cols:
                        st = 9 if zebra else 8
                    else:
                        st = 3 if zebra else 2
                space_attr = ' xml:space="preserve"' if (text.startswith(" ") or text.endswith(" ") or "\n" in text) else ""
                c_parts.append(f'<c r="{ref}" t="inlineStr" s="{st}"><is><t{space_attr}>{_xml_clean(text)}</t></is></c>')

        ht = min(22 + max(0, max_lines - 1) * 15, 160)
        sheet_rows.append(f'<row r="{r_idx}" ht="{ht}" customHeight="1">{"".join(c_parts)}</row>')

    last_col = _col_letter(ncols)
    last_row = max(1, len(rows) + 1)
    auto_filter = f'<autoFilter ref="A1:{last_col}{last_row}"/>'

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<sheetViews><sheetView workbookViewId="0">'
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        "</sheetView></sheetViews>"
        '<sheetFormatPr defaultRowHeight="22"/>'
        f"{cols_xml}"
        f'<sheetData>{"".join(sheet_rows)}</sheetData>'
        f"{auto_filter}"
        "</worksheet>"
    )


def _xlsx_response(sheets: list[tuple[str, str]], filename_zh: str, fallback_ascii: str) -> Response:
    """将多个 (sheet_name, worksheet_xml) 打包为标准 .xlsx 响应，支持中文文件名。"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        overrides = [
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
        ]
        wb_sheets = []
        wb_rels = [
            '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        ]
        for idx, (name, xml_body) in enumerate(sheets, start=1):
            safe_name = re.sub(r"[\[\]:*?/\\]", "_", name)[:31]
            overrides.append(
                f'<Override PartName="/xl/worksheets/sheet{idx}.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            )
            wb_sheets.append(f'<sheet name="{_xml_clean(safe_name)}" sheetId="{idx}" r:id="rId{idx}"/>')
            wb_rels.append(
                f'<Relationship Id="rId{idx}" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
                f'Target="worksheets/sheet{idx}.xml"/>'
            )
            zf.writestr(f"xl/worksheets/sheet{idx}.xml", xml_body.encode("utf-8"))

        zf.writestr(
            "[Content_Types].xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                '<Default Extension="xml" ContentType="application/xml"/>'
                f'{"".join(overrides)}'
                "</Types>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "_rels/.rels",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                "</Relationships>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "xl/workbook.xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                f'<sheets>{"".join(wb_sheets)}</sheets>'
                "</workbook>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                f'{"".join(wb_rels)}'
                "</Relationships>"
            ).encode("utf-8"),
        )
        zf.writestr("xl/styles.xml", _build_xlsx_styles().encode("utf-8"))

    encoded_zh = quote(filename_zh, safe="")
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename=\"{fallback_ascii}\"; filename*=UTF-8''{encoded_zh}",
            "Cache-Control": "no-store",
        },
    )


@app.get("/api/admin/export/stock.xlsx")
def admin_export_stock_xlsx(_: None = Depends(admin_guard)):
    """导出仓库账号明细（.xlsx 双 Sheet：未发货 / 已出货与锁定）。"""
    rows = q(
        """SELECT k.id, k.sku, COALESCE(s.title, k.sku) AS sku_title, COALESCE(s.sort, 9999) AS sku_sort,
                  k.payload, k.status, COALESCE(k.pool,'auto') AS pool, k.order_no, k.locked_at, k.sold_at, k.sold_price,
                  o.note AS ord_note, o.claim_count AS ord_claim_count,
                  o.first_view_at AS ord_first_view_at
           FROM stock k
           LEFT JOIN sku s ON s.id = k.sku
           LEFT JOIN orders o ON o.order_no = k.order_no"""
    )

    avail_items = []
    dispatched_items = []

    for r in rows:
        try:
            plain = dec(r["payload"], b"stock")
        except Exception:
            plain = "[解密失败：主密钥不匹配]"

        st_val = r["status"]
        ono = str(r["order_no"] or "")

        if st_val == "available":
            pool_label = "未发货(人工仓)" if (r["pool"] or "auto") == "manual" else "未发货(自助仓)"
            avail_items.append(
                (
                    r["sku_sort"],
                    r["sku"],
                    r["id"],
                    [
                        pool_label,
                        r["sku_title"],
                        r["sku"],
                        int(r["id"]),
                        plain,
                    ],
                )
            )
            continue

        if st_val == "locked":
            cat_label = "锁定中"
            sort_ts = int(r["locked_at"] or 0)
        elif ono.startswith("MANUAL"):
            cat_label = "人工出货"
            sort_ts = int(r["sold_at"] or 0)
        else:
            cat_label = "扫码自动发货"
            sort_ts = int(r["sold_at"] or 0)

        price_val = round(r["sold_price"] / 100, 2) if r["sold_price"] is not None else ""
        dispatched_items.append(
            (
                sort_ts,
                int(r["id"]),
                [
                    cat_label,
                    r["sku_title"],
                    r["sku"],
                    int(r["id"]),
                    plain,
                    ono,
                    price_val,
                    _fmt_ts(r["sold_at"] or r["locked_at"]),
                    r["ord_note"] or "",
                    int(r["ord_claim_count"] or 0) if not ono.startswith("MANUAL") else "",
                    _fmt_ts(r["ord_first_view_at"]) if not ono.startswith("MANUAL") else "",
                ],
            )
        )

    # 未发货按商品顺序 + 入库 ID 升序；已出货与锁定按出货时间从新到旧
    avail_items.sort(key=lambda x: (x[0], x[1], x[2]))
    dispatched_items.sort(key=lambda x: (x[0], x[1]), reverse=True)

    sheet_avail = _build_worksheet_xml(
        ["状态分类", "商品名称", "商品ID", "库存ID", "账号原文"],
        [x[3] for x in avail_items],
        badge_cols={0},
        center_cols={2, 3},
        mono_wrap_cols={4},
    )
    sheet_dispatched = _build_worksheet_xml(
        [
            "状态分类",
            "商品名称",
            "商品ID",
            "库存ID",
            "账号原文",
            "绑定订单/批次号",
            "出货单价(元)",
            "出货时间",
            "订单备注",
            "提货次数",
            "首次提货时间",
        ],
        [x[2] for x in dispatched_items],
        badge_cols={0},
        center_cols={2, 3, 7, 9, 10},
        mono_wrap_cols={4, 5},
        money_cols={6},
    )

    ts_tag = time.strftime("%Y%m%d-%H%M%S", time.localtime())
    return _xlsx_response(
        [("未发货", sheet_avail), ("已出货与锁定", sheet_dispatched)],
        filename_zh=f"仓库账号明细-{ts_tag}.xlsx",
        fallback_ascii=f"warehouse-stock-{ts_tag}.xlsx",
    )


@app.get("/api/admin/export/orders.xlsx")
def admin_export_orders_xlsx(_: None = Depends(admin_guard)):
    """导出订单与账目明细（.xlsx 双 Sheet：出货记录 / 进货成本，均按时间从新到旧）。"""
    _sweep_expired_orders()
    ord_status_map = {
        "pending": "待支付",
        "delivered": "已发货",
        "expired": "已过期",
    }

    # Sheet 1：出货记录（站内扫码订单 + 人工出货批次，统一按创建/出库时间从新到旧）
    dispatch_rows: list[tuple[int, str, list[Any]]] = []

    ord_rows = q(
        """SELECT order_no, sku, sku_title, amount, actual_money, qty, note, status,
                  created_at, first_view_at, claim_count
           FROM orders"""
    )
    for r in ord_rows:
        ts = int(r["created_at"] or 0)
        dispatch_rows.append(
            (
                ts,
                str(r["order_no"]),
                [
                    "支付宝扫码单",
                    ord_status_map.get(r["status"], r["status"]),
                    str(r["order_no"]),
                    r["sku_title"] or r["sku"],
                    r["sku"],
                    int(r["qty"] or 1),
                    round(r["amount"] / 100, 2),
                    r["note"] or "",
                    _fmt_ts(ts),
                    _fmt_ts(r["first_view_at"]),
                    int(r["claim_count"] or 0),
                ],
            )
        )

    manual_rows = q(
        """SELECT k.order_no AS batch_no, k.sku, COALESCE(s.title, k.sku) AS sku_title,
                  COUNT(*) AS qty,
                  COALESCE(SUM(COALESCE(k.sold_price, s.price, 0)), 0) AS total_amount,
                  MAX(k.sold_at) AS sold_at
           FROM stock k
           LEFT JOIN sku s ON s.id = k.sku
           WHERE k.status='sold' AND COALESCE(k.order_no,'') LIKE 'MANUAL%'
           GROUP BY k.order_no, k.sku"""
    )
    for r in manual_rows:
        ts = int(r["sold_at"] or 0)
        dispatch_rows.append(
            (
                ts,
                str(r["batch_no"]),
                [
                    "人工出货",
                    "已出货",
                    str(r["batch_no"]),
                    r["sku_title"],
                    r["sku"],
                    int(r["qty"]),
                    round(r["total_amount"] / 100, 2),
                    "",
                    _fmt_ts(ts),
                    "",
                    "",
                ],
            )
        )

    dispatch_rows.sort(key=lambda x: (x[0], x[1]), reverse=True)

    # Sheet 2：进货成本（按进货日期 + 登记时间从新到旧）
    cost_rows = q(
        """SELECT id, amount, note, cost_date, created_at
           FROM purchase_costs
           ORDER BY cost_date DESC, created_at DESC, id DESC"""
    )
    cost_table = [
        [
            "进货成本",
            f"COST-{r['id']}",
            r["cost_date"],
            round(r["amount"] / 100, 2),
            r["note"] or "",
            _fmt_ts(r["created_at"]),
        ]
        for r in cost_rows
    ]

    sheet_dispatch = _build_worksheet_xml(
        [
            "记录类型",
            "状态分类",
            "订单/批次号",
            "商品名称",
            "商品ID",
            "数量",
            "金额(元)",
            "备注",
            "创建/出库时间",
            "首次提货时间",
            "提货次数",
        ],
        [x[2] for x in dispatch_rows],
        badge_cols={0, 1},
        mono_wrap_cols={2},
        center_cols={4, 5, 8, 9, 10},
        money_cols={6},
    )
    sheet_costs = _build_worksheet_xml(
        ["记录类型", "成本编号", "进货日期", "成本金额(元)", "备注", "登记时间"],
        cost_table,
        badge_cols={0},
        center_cols={1, 2, 5},
        money_cols={3},
    )

    ts_tag = time.strftime("%Y%m%d-%H%M%S", time.localtime())
    return _xlsx_response(
        [("出货记录", sheet_dispatch), ("进货成本", sheet_costs)],
        filename_zh=f"订单与账目明细-{ts_tag}.xlsx",
        fallback_ascii=f"orders-and-costs-{ts_tag}.xlsx",
    )


# ---------------------------------------------------------------------------
# 店铺设置 & 危险区
# ---------------------------------------------------------------------------

@app.get("/api/admin/settings")
def admin_get_settings(_: None = Depends(admin_guard)):
    key_raw = cfg_epay_key()
    key_mask = (key_raw[:4] + "****" + key_raw[-4:]) if len(key_raw) >= 8 else ("已配置" if key_raw else "")
    return {
        "epay_gateway": cfg_epay_gateway(),
        "epay_pid": cfg_epay_pid(),
        "epay_key_set": bool(key_raw),
        "epay_key_mask": key_mask,
        "epay_channel_id": cfg_epay_channel_id(),
        "env_epay": bool(ENV_EPAY_PID or ENV_EPAY_KEY),
        "site_origin": cfg_site_origin(),
        "merchant_name": cfg_merchant_name(),
        "merchant_category": cfg_merchant_category(),
        "pay_name": cfg_pay_name(),
        "rule_banner": cfg_rule_banner(),
        "agree_text": cfg_agree_text(),
        "agree_ver": AGREE_VER,
        "dev": DEV,
        "env_password": bool(ENV_ADMIN_PASSWORD),
        "qr": _qr_info(),
    }


class QrUploadIn(BaseModel):
    data_url: str = ""
    account_id: str = ""


@app.post("/api/admin/qr/{kind}")
def admin_upload_qr(kind: str, body: QrUploadIn, _: None = Depends(admin_guard)):
    if kind not in ("douyin-group", "douyin-owner"):
        raise HTTPException(400, "不支持的二维码类型")

    now = int(time.time())
    acc = (body.account_id or "").strip()[:64]
    if acc:
        set_setting("douyin_group_id" if kind == "douyin-group" else "douyin_owner_id", acc)

    raw_url = (body.data_url or "").strip()
    if raw_url:
        m = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$", raw_url)
        if not m:
            raise HTTPException(400, "仅支持 PNG / JPG / WEBP 图片上传")
        ext = "jpg" if m.group(1) in ("jpeg", "jpg") else m.group(1)
        try:
            img_bytes = base64.b64decode(m.group(2), validate=False)
        except Exception:
            raise HTTPException(400, "图片解码失败，请重新选择图片")
        if len(img_bytes) < 64 or len(img_bytes) > 5 * 1024 * 1024:
            raise HTTPException(400, "图片大小需在 5MB 以内")
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        for old_ext in ("jpg", "jpeg", "png", "webp"):
            old_p = UPLOADS_DIR / f"{kind}.{old_ext}"
            if old_p.is_file():
                try:
                    old_p.unlink()
                except Exception:
                    pass
        (UPLOADS_DIR / f"{kind}.{ext}").write_bytes(img_bytes)
        set_setting("douyin_group_qr_ts" if kind == "douyin-group" else "douyin_owner_qr_ts", str(now))
    elif not acc:
        raise HTTPException(400, "请选择新二维码图片或填写号码")

    return {"ok": True, "qr": _qr_info()}


@app.post("/api/admin/settings")
def admin_save_settings(body: SettingsIn, _: None = Depends(admin_guard)):
    gw = (body.epay_gateway or "").strip().rstrip("/")
    if gw:
        if not gw.startswith(("http://", "https://")):
            raise HTTPException(400, "支付网关地址必须以 http:// 或 https:// 开头")
        set_setting("epay_gateway", gw[:200])
    if not ENV_EPAY_PID:
        set_setting("epay_pid", (body.epay_pid or "").strip()[:64])
    if not ENV_EPAY_KEY and (body.epay_key or "").strip():
        set_setting("epay_key", (body.epay_key or "").strip()[:128])
    set_setting("epay_channel_id", (body.epay_channel_id or "").strip()[:32])
    origin = (body.site_origin or "").strip().rstrip("/")
    if origin and not origin.startswith(("http://", "https://")):
        raise HTTPException(400, "本站公网回调地址必须以 http:// 或 https:// 开头")
    set_setting("site_origin", origin[:200])
    set_setting("merchant_name", (body.merchant_name or "").strip()[:120] or DEFAULT_MERCHANT_NAME)
    set_setting("merchant_category", (body.merchant_category or "").strip()[:120] or DEFAULT_MERCHANT_CATEGORY)
    set_setting("pay_name", truncate_utf8_bytes((body.pay_name or "").strip() or DEFAULT_PAY_NAME, 120))
    set_setting("rule_banner", (body.rule_banner or "").strip()[:300] or DEFAULT_RULE_BANNER)
    set_setting("agree_text", (body.agree_text or "").strip()[:500] or DEFAULT_AGREE_TEXT)
    return {"ok": True}


@app.post("/api/admin/reset")
def admin_reset(body: ResetIn, _: None = Depends(admin_guard)):
    if body.confirm.strip().upper() != "RESET":
        raise HTTPException(400, "确认词不对，需要输入 RESET")
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        for t in ("stock", "orders", "sku", "restock_requests", "purchase_costs"):
            c.execute(f"DELETE FROM {t}")
        c.execute("COMMIT")
    return {"ok": True, "note": "商品、库存、订单与成本记录已清空；支付与店铺配置及后台密码保留"}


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
