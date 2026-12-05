#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BlameThem.shop —— 咸鱼暗语下单 + 站内订单号放行提货后端（方案 1B）
===================================================================

核心能力：
  1. 商品与暗语步骤配置：每个商品可在后台配置多步暗语及咸鱼引导，前台分步复制打勾解锁
  2. 后台订单放行（方案 1B）：店主在咸鱼确认「确认收货 + 好评」后，将咸鱼订单号录入后台一键放行，
     单事务自动从 AES-GCM 加密库存中扣减并绑定至该订单号
  3. 买家免登录提货：买家凭 19 位咸鱼订单号在本站查询提货（支持随时复查），带按 IP 防爆破限流
  4. 保留完整的仓库补货、人工出货/撤销出货、进货成本与营收净利统计（兼容历史站内订单数据）
  5. 后台物理隔离（/admin）+ 买家静态站托管（/）

注意：不记录买家明文 IP，只存加盐哈希。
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
import threading
import time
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
DB_PATH = os.environ.get("DB_PATH", str(BASE / "shop.db"))
KEY_FILE = BASE / ".master.key"

PORT = int(os.environ.get("PORT", "8000"))
DEV = os.environ.get("DEV", "0") == "1"

IP_SALT = os.environ.get("IP_SALT", "change-me-" + secrets.token_hex(4))
ADMIN_DIR = BASE / "admin"
ADMIN_COOKIE = "bt_admin_sid"
SESSION_TTL = 30 * 86400
ENV_ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "").strip()

DEFAULT_RULE_BANNER = "必须先在咸鱼完成【确认收货】+【好评】（两者缺一不可），店主核对放行后才可在本站凭订单号提货。"
DEFAULT_SHOP_TIP = "请在咸鱼找到对应店铺并按上方步骤依次发送暗语；拍下后必须先确认收货并给予好评，再复制你的咸鱼订单号回到本站提货。"
DEFAULT_MSG_NOT_FOUND = "订单暂未生效：请确认已在咸鱼完成【确认收货】+【好评】（两者缺一不可），店主核对放行后即可在此提货。"
DEFAULT_MSG_NEED_CONFIRM = "核对状态：尚未确认收货。请先在咸鱼点击【确认收货】并提交【好评】（两者缺一不可），完成后稍等店主放行再查。"
DEFAULT_MSG_NEED_REVIEW = "核对状态：已确认收货，但尚未好评。请先在咸鱼完成【好评】，好评后店主立即放行发货。"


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


def normalize_xianyu_order_no(raw: str) -> str:
    """清洗咸鱼订单号：去空格/横杠，要求 6~40 位字母或数字。"""
    cleaned = re.sub(r"[\s\-]+", "", (raw or "").strip())
    if not re.fullmatch(r"[A-Za-z0-9]{6,40}", cleaned):
        raise HTTPException(400, "咸鱼订单号格式不对：请粘贴 6~40 位纯数字或字母订单号")
    return cleaned


def stock_ref_for_xianyu(order_no: str) -> str:
    return f"XY:{order_no}"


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
  sort          INTEGER DEFAULT 100,
  xianyu_hint   TEXT DEFAULT '',           -- 对应咸鱼商品指引（可选）
  secret_steps  TEXT DEFAULT '[]'          -- JSON 数组：[{"label":"...","phrase":"..."}]
);

CREATE TABLE IF NOT EXISTS stock (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sku        TEXT NOT NULL,
  payload    BLOB NOT NULL,            -- AES-GCM 密文
  status     TEXT NOT NULL DEFAULT 'available',   -- available / locked / sold
  order_no   TEXT,                     -- MANUAL* 人工出货 / XY:<咸鱼订单号> 咸鱼放行 / VA* 历史站内单
  locked_at  INTEGER,
  sold_at    INTEGER,
  sold_price INTEGER                   -- 实际成交/出货单价（分，可空）
);
CREATE INDEX IF NOT EXISTS idx_stock_pick ON stock(sku, status, id);
CREATE INDEX IF NOT EXISTS idx_stock_order ON stock(order_no);

CREATE TABLE IF NOT EXISTS xianyu_orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no       TEXT UNIQUE NOT NULL,         -- 咸鱼订单号
  sku            TEXT NOT NULL,
  sku_title      TEXT NOT NULL DEFAULT '',
  amount         INTEGER NOT NULL DEFAULT 0,   -- 成交金额（分）
  qty            INTEGER NOT NULL DEFAULT 1,   -- 放行条数
  note           TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'released',  -- released / claimed
  created_at     INTEGER NOT NULL,             -- 放行时间
  first_claim_at INTEGER,                      -- 首次提货时间
  last_claim_at  INTEGER,                      -- 最近查询时间
  claim_count    INTEGER NOT NULL DEFAULT 0,   -- 提货查询次数
  claim_ip_tag   TEXT
);
CREATE INDEX IF NOT EXISTS idx_xy_orders_created ON xianyu_orders(created_at DESC);

CREATE TABLE IF NOT EXISTS orders (
  order_no      TEXT PRIMARY KEY,
  user_id       INTEGER,
  sku           TEXT NOT NULL,
  amount        INTEGER NOT NULL,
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
  category   TEXT NOT NULL DEFAULT 'other', -- account | verify_key | pro_key | other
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


def cfg_xianyu_shop_name() -> str:
    return get_setting("xianyu_shop_name", "").strip()


def cfg_xianyu_shop_tip() -> str:
    return get_setting("xianyu_shop_tip", DEFAULT_SHOP_TIP).strip() or DEFAULT_SHOP_TIP


def cfg_xianyu_rule_banner() -> str:
    return get_setting("xianyu_rule_banner", DEFAULT_RULE_BANNER).strip() or DEFAULT_RULE_BANNER


def cfg_msg_not_found() -> str:
    return get_setting("msg_not_found", DEFAULT_MSG_NOT_FOUND).strip() or DEFAULT_MSG_NOT_FOUND


def cfg_msg_need_confirm() -> str:
    return get_setting("msg_need_confirm", DEFAULT_MSG_NEED_CONFIRM).strip() or DEFAULT_MSG_NEED_CONFIRM


def cfg_msg_need_review() -> str:
    return get_setting("msg_need_review", DEFAULT_MSG_NEED_REVIEW).strip() or DEFAULT_MSG_NEED_REVIEW


def parse_secret_steps(raw: Any) -> list[dict[str, str]]:
    """安全解析商品暗语步骤 JSON。"""
    if isinstance(raw, list):
        arr = raw
    else:
        try:
            arr = json.loads(raw or "[]")
        except Exception:
            arr = []
    if not isinstance(arr, list):
        return []
    out: list[dict[str, str]] = []
    for item in arr:
        if not isinstance(item, dict):
            continue
        label = str(item.get("label") or "").strip()[:120]
        phrase = str(item.get("phrase") or "").strip()[:500]
        if phrase:
            out.append({"label": label or f"暗语 {len(out) + 1}", "phrase": phrase})
    return out


def migrate() -> None:
    with DB_LOCK, closing(conn()) as c:
        sku_cols = {r["name"] for r in c.execute("PRAGMA table_info(sku)")}
        for col, ty in (
            ("detail", "TEXT DEFAULT ''"),
            ("notice", "TEXT DEFAULT ''"),
            ("promo_price", "INTEGER"),
            ("promo_ends_at", "INTEGER"),
            ("xianyu_hint", "TEXT DEFAULT ''"),
            ("secret_steps", "TEXT DEFAULT '[]'"),
        ):
            if col not in sku_cols:
                c.execute(f"ALTER TABLE sku ADD COLUMN {col} {ty}")
        stock_cols = {r["name"] for r in c.execute("PRAGMA table_info(stock)")}
        if "sold_price" not in stock_cols:
            c.execute("ALTER TABLE stock ADD COLUMN sold_price INTEGER")
        cost_cols = {r["name"] for r in c.execute("PRAGMA table_info(purchase_costs)")}
        if "category" not in cost_cols:
            c.execute("ALTER TABLE purchase_costs ADD COLUMN category TEXT NOT NULL DEFAULT 'other'")
        if "qty" not in cost_cols:
            c.execute("ALTER TABLE purchase_costs ADD COLUMN qty INTEGER NOT NULL DEFAULT 1")
        # 清理已废弃的京东E卡与钱包旧表（保留 sku / stock / orders / purchase_costs / settings / admin_sessions / restock_requests）
        for old_tbl in ("addresses", "users", "user_sessions", "wallet_logs", "card_links", "card_submissions"):
            c.execute(f"DROP TABLE IF EXISTS {old_tbl}")
        # 清理已废弃的核卡/回收商配置键
        for old_key in (
            "verify_mode",
            "require_claimed_face",
            "recycler_api_base",
            "recycler_mch_id",
            "recycler_api_key",
            "recycler_notify_url",
            "recycler_card_type",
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
    if ono.startswith("XY:"):
        return "xianyu"
    return "auto"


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
    print(f"[*] 服务启动 http://127.0.0.1:{PORT}  MODE=xianyu_1b  DEV={DEV}")


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "dev": DEV,
        "mode": "xianyu_1b",
        "stock_available": q1("SELECT COUNT(*) n FROM stock WHERE status='available'")["n"],
        "orders_released": q1("SELECT COUNT(*) n FROM xianyu_orders")["n"],
    }


# ============================================================================
# 买家公开接口（免登录：配置、商品与暗语、补货登记、咸鱼订单号提货）
# ============================================================================

@app.get("/api/config")
def api_public_config():
    return {
        "xianyu_shop_name": cfg_xianyu_shop_name(),
        "xianyu_shop_tip": cfg_xianyu_shop_tip(),
        "xianyu_rule_banner": cfg_xianyu_rule_banner(),
        "msg_not_found": cfg_msg_not_found(),
        "msg_need_confirm": cfg_msg_need_confirm(),
        "msg_need_review": cfg_msg_need_review(),
    }


@app.get("/api/skus")
def api_skus():
    now = int(time.time())
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.detail, s.notice, s.price, s.promo_price, s.promo_ends_at,
                  s.badge, s.xianyu_hint, s.secret_steps,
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
                "xianyu_hint": r["xianyu_hint"] or "",
                "secret_steps": parse_secret_steps(r["secret_steps"]),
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


class ClaimIn(BaseModel):
    order_no: str


@app.post("/api/claim")
def api_claim_order(body: ClaimIn, req: Request):
    """买家凭咸鱼订单号免登录提货（支持随时复查，按 IP 防爆破限流）。"""
    tag = ip_tag(req)
    rate_limit(f"claim:req:{tag}", limit=25, window_sec=300, msg="查询过于频繁，请 5 分钟后再试")
    rate_check_only(f"claim:miss:{tag}", limit=6, window_sec=600, msg="连续多次未查到订单，请 10 分钟后再试")

    order_no = normalize_xianyu_order_no(body.order_no)
    row = q1("SELECT * FROM xianyu_orders WHERE order_no=?", (order_no,))
    if not row:
        rate_record(f"claim:miss:{tag}", window_sec=600)
        return {
            "found": False,
            "state": "not_found",
            "order_no": order_no,
            "message": cfg_msg_not_found(),
        }

    if row["status"] == "need_confirm":
        return {
            "found": False,
            "state": "need_confirm",
            "order_no": row["order_no"],
            "sku_title": row["sku_title"] or row["sku"],
            "message": cfg_msg_need_confirm(),
        }

    if row["status"] == "need_review":
        return {
            "found": False,
            "state": "need_review",
            "order_no": row["order_no"],
            "sku_title": row["sku_title"] or row["sku"],
            "message": cfg_msg_need_review(),
        }

    ref = stock_ref_for_xianyu(order_no)
    st_rows = q("SELECT id, payload FROM stock WHERE order_no=? AND status='sold' ORDER BY id ASC", (ref,))
    items: list[str] = []
    for sr in st_rows:
        try:
            items.append(dec(sr["payload"], b"stock"))
        except Exception:
            items.append("[解密失败，请联系店主核对]")

    now = int(time.time())
    x(
        """UPDATE xianyu_orders
           SET status='claimed',
               first_claim_at = COALESCE(first_claim_at, ?),
               last_claim_at = ?,
               claim_count = claim_count + 1,
               claim_ip_tag = COALESCE(claim_ip_tag, ?)
           WHERE order_no=?""",
        (now, now, tag, order_no),
    )
    updated = q1("SELECT first_claim_at, last_claim_at, claim_count FROM xianyu_orders WHERE order_no=?", (order_no,))
    return {
        "found": True,
        "order_no": row["order_no"],
        "sku": row["sku"],
        "sku_title": row["sku_title"] or row["sku"],
        "qty": row["qty"],
        "amount": row["amount"] / 100,
        "released_at": row["created_at"],
        "first_claim_at": updated["first_claim_at"] if updated else now,
        "last_claim_at": updated["last_claim_at"] if updated else now,
        "claim_count": updated["claim_count"] if updated else 1,
        "items": items,
    }


# ============================================================================
# 后台：单密码登录 + 订单放行（1B）+ 仓库与暗语 + 设置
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


class SecretStepIn(BaseModel):
    label: str = ""
    phrase: str = ""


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
    xianyu_hint: str = ""
    secret_steps: list[SecretStepIn] | None = None


class SkuActiveIn(BaseModel):
    active: bool


class SkuReorderIn(BaseModel):
    ids: list[str]


class StockOneIn(BaseModel):
    sku: str
    payload: str


class StockBatchIn(BaseModel):
    sku: str
    items: list[str]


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
    category: str = "other"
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


class XianyuReleaseIn(BaseModel):
    order_no: str
    sku: str
    qty: int = 1
    amount: float | None = None
    note: str = ""


class XianyuMarkIn(BaseModel):
    order_no: str
    sku: str
    status: str  # need_confirm / need_review
    qty: int = 1
    amount: float | None = None
    note: str = ""


class SettingsIn(BaseModel):
    xianyu_shop_name: str = ""
    xianyu_shop_tip: str = ""
    xianyu_rule_banner: str = ""
    msg_not_found: str = ""
    msg_need_confirm: str = ""
    msg_need_review: str = ""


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
# 概览（完整保留历史成交 + 咸鱼放行 + 人工出货 + 进货成本）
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
              SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') LIKE 'XY:%' THEN 1 ELSE 0 END) AS sold_xianyu,
              SUM(CASE WHEN status='sold' AND COALESCE(order_no,'') NOT LIKE 'MANUAL%' AND COALESCE(order_no,'') NOT LIKE 'XY:%' THEN 1 ELSE 0 END) AS sold_legacy
           FROM stock"""
    )

    xy_total = q1(
        """SELECT
                  COALESCE(SUM(CASE WHEN status IN ('released','claimed') THEN amount ELSE 0 END), 0) s,
                  SUM(CASE WHEN status IN ('released','claimed') THEN 1 ELSE 0 END) n,
                  COALESCE(SUM(CASE WHEN status IN ('released','claimed') THEN qty ELSE 0 END), 0) q,
                  SUM(CASE WHEN status='claimed' THEN 1 ELSE 0 END) claimed,
                  SUM(CASE WHEN status='released' THEN 1 ELSE 0 END) waiting,
                  SUM(CASE WHEN status IN ('need_confirm','need_review') THEN 1 ELSE 0 END) remind
           FROM xianyu_orders"""
    )
    xy_today = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n, COALESCE(SUM(qty),0) q FROM xianyu_orders WHERE status IN ('released','claimed') AND created_at >= ?",
        (today_start,),
    )
    xy_week = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n, COALESCE(SUM(qty),0) q FROM xianyu_orders WHERE status IN ('released','claimed') AND created_at >= ?",
        (week_start,),
    )

    # 兼容保留历史站内成交（orders 表）
    rev_legacy_total = q1("SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM orders WHERE status='delivered'")
    rev_legacy_today = q1(
        "SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM orders WHERE status='delivered' AND COALESCE(paid_at, created_at) >= ?",
        (today_start,),
    )
    rev_legacy_week = q1(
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

    recent_xy_rows = q(
        """SELECT order_no, sku, sku_title, qty, amount, status, created_at, first_claim_at, claim_count
           FROM xianyu_orders ORDER BY created_at DESC LIMIT 8"""
    )

    cost_total = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs")
    cost_today = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE cost_date = ?", (today_str,))
    cost_week = q1("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) n FROM purchase_costs WHERE cost_date >= ?", (week_str,))
    cost_cat_rows = q("SELECT COALESCE(category, 'other') AS cat, COALESCE(SUM(amount), 0) AS s, COUNT(*) AS n FROM purchase_costs GROUP BY cat")
    cost_by_cat = {r["cat"]: {"total": r["s"] / 100, "count": r["n"]} for r in cost_cat_rows}
    recent_cost_rows = q(
        "SELECT id, amount, note, COALESCE(category, 'other') AS category, COALESCE(qty, 1) AS qty, cost_date, created_at FROM purchase_costs ORDER BY cost_date DESC, id DESC LIMIT 20"
    )

    restock_row = q1("SELECT COUNT(*) n, COUNT(DISTINCT sku_id) s FROM restock_requests")

    total_sales_total_cents = xy_total["s"] + rev_legacy_total["s"] + manual_total["est"]
    total_sales_today_cents = xy_today["s"] + rev_legacy_today["s"] + manual_today["est"]
    total_sales_week_cents = xy_week["s"] + rev_legacy_week["s"] + manual_week["est"]

    return {
        "today_date": today_str,
        "stock": {
            "available": (stock_row["available"] or 0) if stock_row else 0,
            "locked": (stock_row["locked"] or 0) if stock_row else 0,
            "sold": (stock_row["sold"] or 0) if stock_row else 0,
            "sold_manual": (stock_row["sold_manual"] or 0) if stock_row else 0,
            "sold_xianyu": (stock_row["sold_xianyu"] or 0) if stock_row else 0,
            "sold_legacy": (stock_row["sold_legacy"] or 0) if stock_row else 0,
        },
        "xianyu": {
            "total": xy_total["s"] / 100,
            "total_count": xy_total["n"] or 0,
            "total_qty": xy_total["q"] or 0,
            "claimed_count": xy_total["claimed"] or 0,
            "waiting_count": xy_total["waiting"] or 0,
            "remind_count": xy_total["remind"] or 0,
            "today": xy_today["s"] / 100,
            "today_count": xy_today["n"],
            "week": xy_week["s"] / 100,
            "week_count": xy_week["n"],
        },
        "legacy_revenue": {
            "total": rev_legacy_total["s"] / 100,
            "total_count": rev_legacy_total["n"],
            "today": rev_legacy_today["s"] / 100,
            "today_count": rev_legacy_today["n"],
            "week": rev_legacy_week["s"] / 100,
            "week_count": rev_legacy_week["n"],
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
            "total_count": (xy_total["q"] or 0) + rev_legacy_total["n"] + manual_total["n"],
            "today": total_sales_today_cents / 100,
            "today_count": (xy_today["q"] or 0) + rev_legacy_today["n"] + manual_today["n"],
            "week": total_sales_week_cents / 100,
            "week_count": (xy_week["q"] or 0) + rev_legacy_week["n"] + manual_week["n"],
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
        "recent_xianyu": [
            {
                "order_no": r["order_no"],
                "sku": r["sku"],
                "sku_title": r["sku_title"] or r["sku"],
                "qty": r["qty"],
                "amount": r["amount"] / 100,
                "status": r["status"],
                "created_at": r["created_at"],
                "first_claim_at": r["first_claim_at"],
                "claim_count": r["claim_count"],
            }
            for r in recent_xy_rows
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
        "dev": DEV,
    }


_VALID_COST_CATS = {"account", "verify_key", "pro_key", "other"}


def _norm_cost_cat(cat: str | None) -> str:
    c = (cat or "other").strip()
    return c if c in _VALID_COST_CATS else "other"


@app.post("/api/admin/costs")
def admin_cost_add(body: PurchaseCostIn, _: None = Depends(admin_guard)):
    now = int(time.time())
    cents = int(round(float(body.amount) * 100))
    if cents <= 0:
        raise HTTPException(400, "进货成本必须大于 0")
    qty = max(1, min(int(body.qty or 1), 9999))
    cat = _norm_cost_cat(body.category)
    cost_date = (body.cost_date or "").strip() or time.strftime("%Y-%m-%d", time.localtime(now))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cost_date):
        raise HTTPException(400, "日期格式须为 YYYY-MM-DD")
    note = (body.note or "").strip()[:120]
    with DB_LOCK, closing(conn()) as c:
        cur = c.execute(
            "INSERT INTO purchase_costs(amount, note, category, qty, cost_date, created_at) VALUES(?,?,?,?,?,?)",
            (cents, note, cat, qty, cost_date, now),
        )
        c.commit()
        new_id = cur.lastrowid
    return {"ok": True, "id": new_id}


@app.put("/api/admin/costs/{cost_id}")
def admin_cost_update(cost_id: int, body: PurchaseCostIn, _: None = Depends(admin_guard)):
    now = int(time.time())
    cents = int(round(float(body.amount) * 100))
    if cents <= 0:
        raise HTTPException(400, "进货成本必须大于 0")
    qty = max(1, min(int(body.qty or 1), 9999))
    cat = _norm_cost_cat(body.category)
    cost_date = (body.cost_date or "").strip() or time.strftime("%Y-%m-%d", time.localtime(now))
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cost_date):
        raise HTTPException(400, "日期格式须为 YYYY-MM-DD")
    note = (body.note or "").strip()[:120]
    n = x(
        "UPDATE purchase_costs SET amount=?, note=?, category=?, qty=?, cost_date=? WHERE id=?",
        (cents, note, cat, qty, cost_date, cost_id),
    )
    if not n:
        raise HTTPException(404, "该成本记录不存在")
    return {"ok": True, "id": cost_id}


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
    keys = q("SELECT id, type, site_id, code, assigned_item_id, created_at FROM workbench_keys ORDER BY id ASC")
    items = q(
        """SELECT id, payload, source, source_note,
                  verify_status, verify_key_id, pro_status, pro_key_id,
                  stocked_sku, stocked_sku_title, stocked_stock_id, stocked_at, created_at
           FROM workbench_items ORDER BY id DESC LIMIT 300"""
    )
    items_out = []
    for r in items:
        try:
            plain = dec(r["payload"], b"workbench")
            preview = _extract_account_preview(plain)
        except Exception:
            preview = "[解密失败]"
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
                "stocked_stock_id": r["stocked_stock_id"],
                "stocked_at": r["stocked_at"],
                "created_at": r["created_at"],
            }
        )
    return {
        "sites": [dict(r) for r in sites],
        "keys": [dict(r) for r in keys],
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
        for code in clean_codes:
            cur = c.execute(
                "INSERT OR IGNORE INTO workbench_keys(type, site_id, code, assigned_item_id, created_at) VALUES(?,?,?,NULL,?)",
                (ktype, body.site_id, code, now),
            )
            if cur.rowcount == 1:
                inserted += 1
            else:
                skipped += 1
        if inserted > 0 and body.sync_cost and body.total_cost and body.total_cost > 0:
            cents = int(round(float(body.total_cost) * 100))
            if cents > 0:
                cat = "verify_key" if ktype == "verify" else "pro_key"
                label = "反重力卡密" if ktype == "verify" else "Pro卡密"
                note = f"{site_name} {label}".strip() if site_name else label
                ccur = c.execute(
                    "INSERT INTO purchase_costs(amount, note, category, qty, cost_date, created_at) VALUES(?,?,?,?,?,?)",
                    (cents, note[:120], cat, inserted, today_str, now),
                )
                cost_id = ccur.lastrowid
        c.commit()
    return {"ok": True, "inserted": inserted, "skipped": skipped, "cost_id": cost_id}


@app.delete("/api/admin/workbench/keys/{key_id}")
def admin_wb_key_delete(key_id: int, _: None = Depends(admin_guard)):
    r = q1("SELECT id, assigned_item_id FROM workbench_keys WHERE id=?", (key_id,))
    if not r:
        raise HTTPException(404, "卡密不存在")
    if r["assigned_item_id"] is not None:
        raise HTTPException(409, "该卡密正在账号中使用，请先在账号卡片点「成功」或「失败回池」")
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
            if body.site_id is not None:
                krow = c.execute(
                    "SELECT id, code FROM workbench_keys WHERE type=? AND assigned_item_id IS NULL AND site_id=? ORDER BY id ASC LIMIT 1",
                    (track, body.site_id),
                ).fetchone()
            else:
                krow = c.execute(
                    "SELECT id, code FROM workbench_keys WHERE type=? AND assigned_item_id IS NULL ORDER BY id ASC LIMIT 1",
                    (track,),
                ).fetchone()
            if not krow:
                c.execute("ROLLBACK")
                raise HTTPException(409, "对应卡密池暂无可用卡密，请先录入卡密")
            c.execute("UPDATE workbench_keys SET assigned_item_id=? WHERE id=?", (item_id, krow["id"]))
            c.execute(f"UPDATE workbench_items SET {st_col}='checking', {key_col}=? WHERE id=?", (krow["id"], item_id))
            assigned_key_code = krow["code"]
        elif action == "self_done":
            if item["kid"] is not None:
                c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE id=?", (item["kid"],))
            c.execute(f"UPDATE workbench_items SET {st_col}='done', {key_col}=NULL WHERE id=?", (item_id,))
        elif action == "key_ok":
            # 确认成功：彻底删除该卡密
            if item["kid"] is not None:
                c.execute("DELETE FROM workbench_keys WHERE id=?", (item["kid"],))
            c.execute(f"UPDATE workbench_items SET {st_col}='done', {key_col}=NULL WHERE id=?", (item_id,))
        elif action == "key_fail":
            # 失败：卡密退回可用池，账号该项恢复未开始
            if item["kid"] is not None:
                c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE id=?", (item["kid"],))
            c.execute(f"UPDATE workbench_items SET {st_col}='todo', {key_col}=NULL WHERE id=?", (item_id,))
        elif action == "reset":
            if item["kid"] is not None:
                c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE id=?", (item["kid"],))
            c.execute(f"UPDATE workbench_items SET {st_col}='todo', {key_col}=NULL WHERE id=?", (item_id,))
        else:
            c.execute("ROLLBACK")
            raise HTTPException(400, "不支持的操作")
        c.commit()
    return {"ok": True, "code": assigned_key_code}


@app.post("/api/admin/workbench/stock-push")
def admin_wb_stock_push(body: WorkbenchStockPushIn, _: None = Depends(admin_guard)):
    sku_id = (body.sku or "").strip()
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
            scur = c.execute("INSERT INTO stock(sku, payload) VALUES(?,?)", (sku_id, enc(plain, b"stock")))
            stock_id = scur.lastrowid
            # 若铺货时仍占着未核销卡密，安全释放回池避免卡密死锁
            c.execute("UPDATE workbench_keys SET assigned_item_id=NULL WHERE assigned_item_id=?", (wr["id"],))
            c.execute(
                """UPDATE workbench_items
                   SET stocked_sku=?, stocked_sku_title=?, stocked_stock_id=?, stocked_at=?,
                       verify_key_id=NULL, pro_key_id=NULL
                   WHERE id=?""",
                (sku_id, srow["title"], stock_id, now, wr["id"]),
            )
            pushed += 1
        if pushed > 0:
            c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sku_id,))
        c.commit()
    return {"ok": True, "pushed": pushed, "skipped": skipped, "sku_title": srow["title"]}


# ---------------------------------------------------------------------------
# 咸鱼订单放行（方案 1B）
# ---------------------------------------------------------------------------

@app.get("/api/admin/xianyu-orders")
def admin_xianyu_orders(q_str: str = "", status: str = "", limit: int = 120, _: None = Depends(admin_guard)):
    conds, args = [], []
    kw = q_str.strip()
    if kw:
        conds.append("(order_no LIKE ? OR sku LIKE ? OR sku_title LIKE ? OR note LIKE ?)")
        like = f"%{kw}%"
        args.extend([like, like, like, like])
    st = status.strip()
    if st in ("need_confirm", "need_review", "released", "claimed"):
        conds.append("status=?")
        args.append(st)
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    rows = q(
        f"""SELECT id, order_no, sku, sku_title, amount, qty, note, status,
                   created_at, first_claim_at, last_claim_at, claim_count
            FROM xianyu_orders {where}
            ORDER BY id DESC LIMIT ?""",
        tuple(args) + (max(1, min(limit, 500)),),
    )
    return {
        "items": [
            {
                "id": r["id"],
                "order_no": r["order_no"],
                "sku": r["sku"],
                "sku_title": r["sku_title"] or r["sku"],
                "amount": r["amount"] / 100,
                "qty": r["qty"],
                "note": r["note"],
                "status": r["status"],
                "created_at": r["created_at"],
                "first_claim_at": r["first_claim_at"],
                "last_claim_at": r["last_claim_at"],
                "claim_count": r["claim_count"],
            }
            for r in rows
        ]
    }


@app.post("/api/admin/xianyu-orders/release")
def admin_xianyu_release(body: XianyuReleaseIn, _: None = Depends(admin_guard)):
    order_no = normalize_xianyu_order_no(body.order_no)
    sku_id = body.sku.strip()
    qty = int(body.qty or 1)
    if qty < 1 or qty > 20:
        raise HTTPException(400, "单笔放行数量须在 1~20 之间")
    note = (body.note or "").strip()[:200]
    now = int(time.time())
    ref = stock_ref_for_xianyu(order_no)

    custom_total_cents: int | None = None
    if body.amount is not None:
        if body.amount < 0:
            raise HTTPException(400, "成交金额不能为负数")
        custom_total_cents = int(round(float(body.amount) * 100))

    picked_plain: list[str] = []
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            existing_xy = c.execute("SELECT id, status FROM xianyu_orders WHERE order_no=?", (order_no,)).fetchone()
            if existing_xy and existing_xy["status"] in ("released", "claimed"):
                c.execute("ROLLBACK")
                raise HTTPException(409, f"咸鱼订单号 {order_no} 已经放行过了，请勿重复放行")

            srow = c.execute("SELECT id, title, price, promo_price, promo_ends_at FROM sku WHERE id=?", (sku_id,)).fetchone()
            if not srow:
                c.execute("ROLLBACK")
                raise HTTPException(404, "商品不存在")

            st_rows = c.execute(
                "SELECT id, payload FROM stock WHERE sku=? AND status='available' ORDER BY id ASC LIMIT ?",
                (sku_id, qty),
            ).fetchall()
            if len(st_rows) < qty:
                c.execute("ROLLBACK")
                raise HTTPException(409, f"可用库存不足：当前仅剩 {len(st_rows)} 条，无法放行 {qty} 条")

            eff_unit_cents = resolve_sku_pricing(srow, now)["effective_cents"]
            total_cents = custom_total_cents if custom_total_cents is not None else eff_unit_cents * qty
            unit_cents = int(round(total_cents / qty))

            for sr in st_rows:
                cur = c.execute(
                    "UPDATE stock SET status='sold', locked_at=?, sold_at=?, order_no=?, sold_price=? WHERE id=? AND status='available'",
                    (now, now, ref, unit_cents, sr["id"]),
                )
                if cur.rowcount != 1:
                    c.execute("ROLLBACK")
                    raise HTTPException(409, "库存状态刚刚发生变化，请重试")

            if existing_xy:
                c.execute(
                    """UPDATE xianyu_orders
                       SET sku=?, sku_title=?, amount=?, qty=?, note=?, status='released', created_at=?
                       WHERE order_no=?""",
                    (sku_id, srow["title"], total_cents, qty, note, now, order_no),
                )
            else:
                c.execute(
                    """INSERT INTO xianyu_orders(
                         order_no, sku, sku_title, amount, qty, note, status, created_at
                       ) VALUES(?,?,?,?,?,?,'released',?)""",
                    (order_no, sku_id, srow["title"], total_cents, qty, note, now),
                )
            c.execute("COMMIT")

            for sr in st_rows:
                try:
                    picked_plain.append(dec(sr["payload"], b"stock"))
                except Exception:
                    picked_plain.append("[解密失败：主密钥不匹配]")
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"放行失败: {e}")

    return {
        "ok": True,
        "order_no": order_no,
        "sku": sku_id,
        "sku_title": srow["title"],
        "qty": qty,
        "amount": total_cents / 100,
        "items": picked_plain,
    }


@app.get("/api/admin/xianyu-orders/{order_no}/detail")
def admin_xianyu_order_detail(order_no: str, _: None = Depends(admin_guard)):
    ono = normalize_xianyu_order_no(order_no)
    row = q1("SELECT * FROM xianyu_orders WHERE order_no=?", (ono,))
    if not row:
        raise HTTPException(404, "该咸鱼放行记录不存在")
    ref = stock_ref_for_xianyu(ono)
    st_rows = q("SELECT id, payload, sold_at FROM stock WHERE order_no=? AND status='sold' ORDER BY id ASC", (ref,))
    items = []
    for sr in st_rows:
        try:
            plain = dec(sr["payload"], b"stock")
        except Exception:
            plain = "[解密失败：主密钥不匹配]"
        items.append({"id": sr["id"], "payload": plain, "sold_at": sr["sold_at"]})
    return {
        "ok": True,
        "order_no": row["order_no"],
        "sku": row["sku"],
        "sku_title": row["sku_title"] or row["sku"],
        "qty": row["qty"],
        "amount": row["amount"] / 100,
        "note": row["note"],
        "status": row["status"],
        "created_at": row["created_at"],
        "first_claim_at": row["first_claim_at"],
        "last_claim_at": row["last_claim_at"],
        "claim_count": row["claim_count"],
        "items": items,
    }


@app.post("/api/admin/xianyu-orders/mark")
def admin_xianyu_mark(body: XianyuMarkIn, _: None = Depends(admin_guard)):
    """仅标记订单为「未确认收货」或「未好评」（不扣库存），供买家回本站查询时看到精准提醒。"""
    order_no = normalize_xianyu_order_no(body.order_no)
    st = (body.status or "").strip()
    if st not in ("need_confirm", "need_review"):
        raise HTTPException(400, "提醒状态只能是 need_confirm 或 need_review")
    sku_id = body.sku.strip()
    qty = max(1, min(20, int(body.qty or 1)))
    note = (body.note or "").strip()[:200]
    now = int(time.time())

    srow = q1("SELECT id, title, price, promo_price, promo_ends_at FROM sku WHERE id=?", (sku_id,))
    if not srow:
        raise HTTPException(404, "商品不存在")

    eff_unit_cents = resolve_sku_pricing(srow, now)["effective_cents"]
    if body.amount is not None and body.amount >= 0:
        total_cents = int(round(float(body.amount) * 100))
    else:
        total_cents = eff_unit_cents * qty

    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        ex = c.execute("SELECT id, status FROM xianyu_orders WHERE order_no=?", (order_no,)).fetchone()
        if ex and ex["status"] in ("released", "claimed"):
            c.execute("ROLLBACK")
            raise HTTPException(409, f"订单 {order_no} 已正式放行，不能再改为提醒状态")
        if ex:
            c.execute(
                "UPDATE xianyu_orders SET sku=?, sku_title=?, amount=?, qty=?, note=?, status=?, created_at=? WHERE order_no=?",
                (sku_id, srow["title"], total_cents, qty, note, st, now, order_no),
            )
        else:
            c.execute(
                """INSERT INTO xianyu_orders(
                     order_no, sku, sku_title, amount, qty, note, status, created_at
                   ) VALUES(?,?,?,?,?,?,?,?)""",
                (order_no, sku_id, srow["title"], total_cents, qty, note, st, now),
            )
        c.execute("COMMIT")
    return {"ok": True, "order_no": order_no, "status": st}


@app.post("/api/admin/xianyu-orders/{order_no}/promote")
def admin_xianyu_promote(order_no: str, _: None = Depends(admin_guard)):
    """将已标记「未收货/未好评」的提醒单一键转为正式放行（自动扣库存）。"""
    ono = normalize_xianyu_order_no(order_no)
    row = q1("SELECT * FROM xianyu_orders WHERE order_no=?", (ono,))
    if not row:
        raise HTTPException(404, "订单记录不存在")
    if row["status"] not in ("need_confirm", "need_review"):
        raise HTTPException(409, "该订单已放行，无需重复操作")
    return admin_xianyu_release(
        XianyuReleaseIn(
            order_no=ono,
            sku=row["sku"],
            qty=row["qty"],
            amount=row["amount"] / 100,
            note=row["note"],
        )
    )


@app.post("/api/admin/xianyu-orders/{order_no}/revoke")
def admin_xianyu_order_revoke(order_no: str, _: None = Depends(admin_guard)):
    """删除未放行的提醒单，或撤销买家尚未提货的放行单并退回库存。"""
    ono = normalize_xianyu_order_no(order_no)
    ref = stock_ref_for_xianyu(ono)
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            row = c.execute("SELECT id, status, claim_count FROM xianyu_orders WHERE order_no=?", (ono,)).fetchone()
            if not row:
                c.execute("ROLLBACK")
                raise HTTPException(404, "订单记录不存在")
            if row["status"] in ("need_confirm", "need_review"):
                c.execute("DELETE FROM xianyu_orders WHERE order_no=?", (ono,))
                c.execute("COMMIT")
                return {"ok": True, "order_no": ono, "restored": 0}
            if row["claim_count"] > 0 or row["status"] == "claimed":
                c.execute("ROLLBACK")
                raise HTTPException(409, "买家已经提货查看过账号，禁止撤销退回库存")
            cur = c.execute(
                "UPDATE stock SET status='available', order_no=NULL, locked_at=NULL, sold_at=NULL, sold_price=NULL WHERE order_no=? AND status='sold'",
                (ref,),
            )
            c.execute("DELETE FROM xianyu_orders WHERE order_no=?", (ono,))
            c.execute("COMMIT")
            return {"ok": True, "order_no": ono, "restored": cur.rowcount}
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"撤销失败: {e}")


# ---------------------------------------------------------------------------
# 商品与库存管理（含暗语步骤配置）
# ---------------------------------------------------------------------------

@app.get("/api/admin/skus")
def admin_skus(_: None = Depends(admin_guard)):
    now = int(time.time())
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.detail, s.notice, s.price, s.promo_price, s.promo_ends_at,
                  s.badge, s.active, s.sort, s.xianyu_hint, s.secret_steps,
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
                "xianyu_hint": r["xianyu_hint"] or "",
                "secret_steps": parse_secret_steps(r["secret_steps"]),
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
    existing = q1("SELECT active, sort, secret_steps FROM sku WHERE id=?", (sid,))
    act = (1 if body.active else 0) if body.active is not None else (existing["active"] if existing else 1)
    if body.sort is not None:
        sort_val = body.sort
    elif existing:
        sort_val = existing["sort"]
    else:
        mx = q1("SELECT COALESCE(MAX(sort), 0) m FROM sku")["m"]
        sort_val = int(mx) + 10

    if body.secret_steps is not None:
        clean_steps = parse_secret_steps([s.model_dump() for s in body.secret_steps])
        steps_json = json.dumps(clean_steps, ensure_ascii=False)
    elif existing:
        steps_json = existing["secret_steps"] or "[]"
    else:
        steps_json = "[]"

    x(
        """INSERT INTO sku(id,title,subtitle,detail,notice,price,promo_price,promo_ends_at,badge,active,sort,xianyu_hint,secret_steps)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             title=excluded.title, subtitle=excluded.subtitle,
             detail=excluded.detail, notice=excluded.notice,
             price=excluded.price, promo_price=excluded.promo_price,
             promo_ends_at=excluded.promo_ends_at, badge=excluded.badge,
             active=excluded.active, sort=excluded.sort,
             xianyu_hint=excluded.xianyu_hint, secret_steps=excluded.secret_steps""",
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
            body.xianyu_hint.strip(),
            steps_json,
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


@app.post("/api/admin/stock/batch")
def admin_stock_add_batch(body: StockBatchIn, _: None = Depends(admin_guard)):
    sku = body.sku.strip()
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
            cur = c.execute("INSERT INTO stock(sku,payload) VALUES(?,?)", (sku, enc(item, b"stock")))
            inserted_ids.append(cur.lastrowid)
        if inserted_ids:
            c.execute("DELETE FROM restock_requests WHERE sku_id=?", (sku,))
        c.commit()
    return {"ok": True, "sku": sku, "inserted": len(inserted_ids), "skipped": skipped, "ids": inserted_ids}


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
        f"""SELECT k.id, k.sku, s.title AS sku_title, k.payload, k.status, k.order_no, k.locked_at, k.sold_at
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
    r = q1("SELECT id, sku, payload, status, order_no, locked_at, sold_at FROM stock WHERE id=?", (item_id,))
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
    if text in ("咸鱼放行-待买家提货", "已放行-待提货"):
        return 11  # 黄
    if text in ("咸鱼放行-买家已提货", "已放行-已提货", "咸鱼订单"):
        return 12  # 蓝
    if text in ("人工出货", "已出货", "历史站内单"):
        return 13  # 紫
    if text in ("锁定中", "提醒：未确认收货", "提醒：未好评", "进货成本", "成本支出"):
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
                  k.payload, k.status, k.order_no, k.locked_at, k.sold_at, k.sold_price,
                  xo.status AS xy_status, xo.note AS xy_note, xo.claim_count AS xy_claim_count,
                  xo.first_claim_at AS xy_first_claim_at
           FROM stock k
           LEFT JOIN sku s ON s.id = k.sku
           LEFT JOIN xianyu_orders xo
             ON k.order_no LIKE 'XY:%' AND xo.order_no = substr(k.order_no, 4)"""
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
        clean_ono = ono[3:] if ono.startswith("XY:") else ono

        if st_val == "available":
            avail_items.append(
                (
                    r["sku_sort"],
                    r["sku"],
                    r["id"],
                    [
                        "未发货",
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
        elif ono.startswith("XY:"):
            cat_label = "咸鱼放行-买家已提货" if (r["xy_status"] == "claimed" or (r["xy_claim_count"] or 0) > 0) else "咸鱼放行-待买家提货"
            sort_ts = int(r["sold_at"] or 0)
        elif ono.startswith("MANUAL"):
            cat_label = "人工出货"
            sort_ts = int(r["sold_at"] or 0)
        else:
            cat_label = "历史站内单"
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
                    clean_ono,
                    price_val,
                    _fmt_ts(r["sold_at"] or r["locked_at"]),
                    r["xy_note"] or "",
                    int(r["xy_claim_count"]) if ono.startswith("XY:") else "",
                    _fmt_ts(r["xy_first_claim_at"]) if ono.startswith("XY:") else "",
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
    xy_status_map = {
        "need_confirm": "提醒：未确认收货",
        "need_review": "提醒：未好评",
        "released": "已放行-待提货",
        "claimed": "已放行-已提货",
    }

    # Sheet 1：出货记录（咸鱼订单 + 人工出货批次，统一按创建/出库时间从新到旧）
    dispatch_rows: list[tuple[int, str, list[Any]]] = []

    xy_rows = q(
        """SELECT order_no, sku, sku_title, amount, qty, note, status,
                  created_at, first_claim_at, claim_count
           FROM xianyu_orders"""
    )
    for r in xy_rows:
        ts = int(r["created_at"] or 0)
        dispatch_rows.append(
            (
                ts,
                str(r["order_no"]),
                [
                    "咸鱼订单",
                    xy_status_map.get(r["status"], r["status"]),
                    str(r["order_no"]),
                    r["sku_title"] or r["sku"],
                    r["sku"],
                    int(r["qty"]),
                    round(r["amount"] / 100, 2),
                    r["note"] or "",
                    _fmt_ts(ts),
                    _fmt_ts(r["first_claim_at"]),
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
    return {
        "xianyu_shop_name": cfg_xianyu_shop_name(),
        "xianyu_shop_tip": cfg_xianyu_shop_tip(),
        "xianyu_rule_banner": cfg_xianyu_rule_banner(),
        "msg_not_found": cfg_msg_not_found(),
        "msg_need_confirm": cfg_msg_need_confirm(),
        "msg_need_review": cfg_msg_need_review(),
        "dev": DEV,
        "env_password": bool(ENV_ADMIN_PASSWORD),
    }


@app.post("/api/admin/settings")
def admin_save_settings(body: SettingsIn, _: None = Depends(admin_guard)):
    set_setting("xianyu_shop_name", body.xianyu_shop_name.strip()[:120])
    set_setting("xianyu_shop_tip", body.xianyu_shop_tip.strip()[:500] or DEFAULT_SHOP_TIP)
    set_setting("xianyu_rule_banner", body.xianyu_rule_banner.strip()[:300] or DEFAULT_RULE_BANNER)
    set_setting("msg_not_found", body.msg_not_found.strip()[:300] or DEFAULT_MSG_NOT_FOUND)
    set_setting("msg_need_confirm", body.msg_need_confirm.strip()[:300] or DEFAULT_MSG_NEED_CONFIRM)
    set_setting("msg_need_review", body.msg_need_review.strip()[:300] or DEFAULT_MSG_NEED_REVIEW)
    return {"ok": True}


@app.post("/api/admin/reset")
def admin_reset(body: ResetIn, _: None = Depends(admin_guard)):
    if body.confirm.strip().upper() != "RESET":
        raise HTTPException(400, "确认词不对，需要输入 RESET")
    with DB_LOCK, closing(conn()) as c:
        c.execute("BEGIN IMMEDIATE")
        for t in ("stock", "xianyu_orders", "orders", "sku", "restock_requests", "purchase_costs"):
            c.execute(f"DELETE FROM {t}")
        c.execute("COMMIT")
    return {"ok": True, "note": "商品、库存、放行订单与成本记录已清空；店铺配置与后台密码保留"}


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
