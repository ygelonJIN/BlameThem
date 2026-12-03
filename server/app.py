#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
虚拟账号自动发货 —— 单文件后端
================================

能力：
  1. SKU 列表 / 库存计数
  2. 下单锁定库存 + 分配独立收款地址 + 生成带随机尾数的应付金额
  3. TRC20 (USDT) 链上轮询 -> 金额匹配 -> 确认数达标 -> 自动发货
  4. 库存密文落库 (AES-GCM)，发货时才解密，一次性展示
  5. 订单过期自动释放库存 / 地址
  6. 静态页面托管

运行：
  cd server
  pip install -r requirements.txt
  export MASTER_KEY=$(python -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())")
  export WALLET_ADDRESSES="TAddr1,TAddr2,TAddr3"
  python app.py
  # 打开 http://127.0.0.1:8000

注意：不记录买家明文 IP，只存加盐哈希。
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import random
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from contextlib import closing
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:  # pragma: no cover
    raise SystemExit("缺少依赖：pip install cryptography")

try:
    import qrcode
    HAS_QR = True
except ImportError:  # pragma: no cover
    HAS_QR = False

BASE = Path(__file__).resolve().parent
WEB = BASE.parent / "web"
DB_PATH = os.environ.get("DB_PATH", str(BASE / "shop.db"))
KEY_FILE = BASE / ".master.key"

PORT = int(os.environ.get("PORT", "8000"))
DEV = os.environ.get("DEV", "1") == "1"
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "20"))
CONFIRMATIONS = int(os.environ.get("CONFIRMATIONS", "19"))
ORDER_TTL = int(os.environ.get("ORDER_TTL", "900"))
TRON_API = os.environ.get("TRON_API", "https://api.trongrid.io")
TRON_KEY = os.environ.get("TRON_API_KEY", "")
USDT_CONTRACT = os.environ.get("USDT_CONTRACT", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")
IP_SALT = os.environ.get("IP_SALT", "change-me-" + secrets.token_hex(4))


# ============================================================================
# 密钥：库存加密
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
    print(f"[!] 已生成新主密钥 {KEY_FILE}，请立刻备份；丢失后所有库存无法解密。")
    return k


MASTER = _load_master_key()
AEAD = AESGCM(MASTER)


def enc(plain: str) -> bytes:
    nonce = os.urandom(12)
    return nonce + AEAD.encrypt(nonce, plain.encode("utf-8"), b"stock")


def dec(blob: bytes) -> str:
    return AEAD.decrypt(blob[:12], blob[12:], b"stock").decode("utf-8")


def ip_tag(req: Request) -> str:
    ip = (req.client.host if req.client else "0.0.0.0") or "0.0.0.0"
    return hashlib.sha256((IP_SALT + ip).encode()).hexdigest()[:16]


# ============================================================================
# 数据库
# ============================================================================

DB_LOCK = threading.RLock()

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;

CREATE TABLE IF NOT EXISTS sku (
  id        TEXT PRIMARY KEY,
  title     TEXT NOT NULL,
  subtitle  TEXT DEFAULT '',
  price     INTEGER NOT NULL,          -- 单位：分
  badge     TEXT DEFAULT '',
  active    INTEGER DEFAULT 1,
  sort      INTEGER DEFAULT 100
);

CREATE TABLE IF NOT EXISTS stock (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sku        TEXT NOT NULL,
  payload    BLOB NOT NULL,            -- AES-GCM 密文
  status     TEXT NOT NULL DEFAULT 'available',   -- available / locked / sold
  order_no   TEXT,
  locked_at  INTEGER,
  sold_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_stock_pick ON stock(sku, status, id);

CREATE TABLE IF NOT EXISTS addresses (
  addr       TEXT PRIMARY KEY,
  label      TEXT DEFAULT '',
  busy_order TEXT,
  last_used  INTEGER
);

CREATE TABLE IF NOT EXISTS orders (
  order_no   TEXT PRIMARY KEY,
  sku        TEXT NOT NULL,
  amount     INTEGER NOT NULL,          -- 单位：分（含随机尾数）
  address    TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'awaiting',  -- awaiting/paid/delivered/expired/cancelled
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  paid_at    INTEGER,
  txid       TEXT UNIQUE,
  ip_tag     TEXT,
  viewed     INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_orders_await ON orders(status, expires_at);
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


def init_db() -> None:
    with DB_LOCK, closing(conn()) as c:
        c.executescript(SCHEMA)
        c.commit()
    seed()


# ============================================================================
# 种子数据（首次启动自动写入，可删）
# ============================================================================

DEMO_SKUS = [
    ("gmail-aged", "Gmail 老号 2021", "注册满 3 年 / 双绑定 / 辅助邮箱全给", 3800, "HOT", 1, 10),
    ("steam-zero", "Steam 零级号", "无游戏 / 可换绑 / 地区 CN", 2500, "", 1, 20),
    ("ig-10k", "Instagram 1万粉", "真人粉 / 已绑手机 / 可直接发帖", 18000, "HOT", 1, 30),
    ("tg-age", "Telegram 老号 +1", "美区号段 / 未实名 / 秒登", 4500, "", 1, 40),
    ("x-2019", "X 2019 年老号", "蓝标历史 / 无违规记录", 12000, "", 1, 50),
    ("outlook-10", "Outlook 批量 10 个", "独立 IP 注册 / 可注册第三方", 1200, "BULK", 1, 60),
    ("gpt-plus", "ChatGPT Plus 成品", "已订阅 / 含邮箱 / 剩余 28 天", 9500, "", 1, 70),
    ("disney-share", "Disney+ 共享位", "年付 / 独立子账号", 1500, "", 1, 80),
]


def seed() -> None:
    if q1("SELECT COUNT(*) n FROM sku")["n"]:
        return
    with DB_LOCK, closing(conn()) as c:
        c.executemany(
            "INSERT INTO sku(id,title,subtitle,price,badge,active,sort) VALUES(?,?,?,?,?,?,?)",
            DEMO_SKUS,
        )
        for i, (sid, title, *_rest) in enumerate(DEMO_SKUS):
            n = 0 if sid == "disney-share" else (3 if sid in ("gmail-aged", "ig-10k", "gpt-plus") else 6)
            for k in range(n):
                payload = (
                    f"账号: {sid}_{k + 1}@example.com\n"
                    f"密码: Demo-{random.randint(100000, 999999)}\n"
                    f"绑定邮箱: bind_{sid}_{k + 1}@example.com\n"
                    f"辅助邮箱: aux_{sid}_{k + 1}@example.com\n"
                    f"密保: {secrets.token_hex(4)}\n"
                    f"备注: 示例数据，上线前请替换为真实库存。"
                )
                c.execute("INSERT INTO stock(sku,payload) VALUES(?,?)", (sid, enc(payload)))
        c.commit()

    addrs = [a.strip() for a in os.environ.get("WALLET_ADDRESSES", "").split(",") if a.strip()]
    if not addrs:
        # 演示用占位地址，务必替换
        addrs = ["TPLEASE_REPLACE_WITH_YOUR_TRC20_ADDRESS_01",
                 "TPLEASE_REPLACE_WITH_YOUR_TRC20_ADDRESS_02"]
    with DB_LOCK, closing(conn()) as c:
        for a in addrs:
            c.execute("INSERT OR IGNORE INTO addresses(addr,label) VALUES(?,?)", (a, "pool"))
        c.commit()


# ============================================================================
# 工具
# ============================================================================

ALPH = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # Crockford base32，去掉易混字符


def order_no() -> str:
    n = int(time.time() * 1000)
    s = ""
    while n:
        s = ALPH[n % 32] + s
        n //= 32
    return f"VA{s}{''.join(secrets.choice(ALPH) for _ in range(6))}"


def secret_hash(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def make_qr_datauri(text: str) -> str | None:
    if not HAS_QR:
        return None
    img = qrcode.make(text, box_size=6, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def http_get(url: str, timeout: float = 8.0) -> Any:
    headers = {"User-Agent": "curl/8.4.0", "Accept": "application/json"}
    if TRON_KEY:
        headers["TRON-PRO-API-KEY"] = TRON_KEY
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def now_block() -> int:
    try:
        d = http_get(f"{TRON_API}/wallet/getnowblock")
        return int(d["block_header"]["raw_data"]["number"])
    except Exception:
        return 0


def tx_meta(txid: str) -> tuple[int, int]:
    """返回 (区块高度, 确认数)；失败返回 (0,0)。"""
    try:
        d = http_get(f"{TRON_API}/wallet/gettransactioninfobyid?value={txid}")
        bn = int(d.get("blockNumber") or 0)
        return bn, bn
    except Exception:
        return 0, 0


def trc20_incoming(addr: str, limit: int = 20) -> list[dict]:
    url = (
        f"{TRON_API}/v1/accounts/{addr}/transactions/trc20"
        f"?only_to=true&limit={limit}&contract_address={USDT_CONTRACT}"
    )
    d = http_get(url)
    out = []
    for it in d.get("data", []):
        info = it.get("token_info", {})
        dec = int(info.get("decimals", 6))
        raw = int(it.get("value", "0"))
        out.append(
            {
                "txid": it.get("transaction_id", ""),
                "amount": raw / (10 ** dec),
                "raw": raw,
                "ts": int(it.get("block_timestamp", 0) // 1000),
                "from": it.get("from", ""),
                "to": it.get("to", ""),
            }
        )
    return out


# ============================================================================
# FastAPI
# ============================================================================

app = FastAPI(title="BlameThem.shop", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class OrderIn(BaseModel):
    sku: str


@app.get("/api/skus")
def api_skus():
    rows = q(
        """SELECT s.id, s.title, s.subtitle, s.price, s.badge,
                  (SELECT COUNT(*) FROM stock k WHERE k.sku = s.id AND k.status='available') AS stock
           FROM sku s WHERE s.active=1 ORDER BY s.sort, s.id"""
    )
    return {
        "items": [
            {
                "id": r["id"],
                "title": r["title"],
                "desc": r["subtitle"],
                "price": r["price"] / 100,
                "badge": r["badge"],
                "stock": r["stock"],
            }
            for r in rows
        ]
    }


@app.post("/api/orders")
def api_create_order(body: OrderIn, req: Request):
    sku = body.sku.strip()
    row = q1("SELECT * FROM sku WHERE id=? AND active=1", (sku,))
    if not row:
        raise HTTPException(404, "商品不存在")

    no = order_no()
    secret = secrets.token_urlsafe(24)
    now = int(time.time())
    exp = now + ORDER_TTL
    # 随机尾数：同价位多单可区分
    amount_cents = int(row["price"]) + random.randint(1, 99)

    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            cur = c.execute(
                """UPDATE stock SET status='locked', locked_at=?, order_no=?
                   WHERE id = (SELECT id FROM stock WHERE sku=? AND status='available' ORDER BY id LIMIT 1)
                     AND status='available'""",
                (now, no, sku),
            )
            if cur.rowcount != 1:
                c.execute("ROLLBACK")
                raise HTTPException(409, "已售罄")

            a = c.execute(
                "SELECT addr FROM addresses WHERE busy_order IS NULL ORDER BY COALESCE(last_used,0) ASC LIMIT 1"
            ).fetchone()
            if not a:
                c.execute("ROLLBACK")
                raise HTTPException(503, "收款地址池耗尽，请稍后再试")
            addr = a["addr"]

            c.execute("UPDATE addresses SET busy_order=?, last_used=? WHERE addr=?", (no, now, addr))
            c.execute(
                """INSERT INTO orders(order_no,sku,amount,address,secret_hash,status,created_at,expires_at,ip_tag)
                   VALUES(?,?,?,?,?,'awaiting',?,?,?)""",
                (no, sku, amount_cents, addr, secret_hash(secret), now, exp, ip_tag(req)),
            )
            c.execute("COMMIT")
        except HTTPException:
            raise
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            raise HTTPException(500, f"下单失败: {e}")

    amount = amount_cents / 100
    return {
        "order_no": no,
        "secret": secret,
        "amount": amount,
        "address": addr,
        "network": "TRC20",
        "asset": "USDT",
        "expires_at": exp,
        "qr": make_qr_datauri(f"tron:{addr}?amount={amount:.2f}"),
    }


@app.get("/api/orders/{no}")
def api_order(no: str, k: str = ""):
    row = q1("SELECT * FROM orders WHERE order_no=?", (no,))
    if not row or not k or row["secret_hash"] != secret_hash(k):
        raise HTTPException(404, "订单不存在")

    out = {
        "order_no": row["order_no"],
        "sku": row["sku"],
        "status": row["status"],
        "amount": row["amount"] / 100,
        "address": row["address"],
        "expires_at": row["expires_at"],
        "delivered_at": row["paid_at"],
    }

    if row["status"] == "delivered":
        if row["viewed"]:
            out["payload"] = None
            out["note"] = "已封存（一次性展示，关闭后不再提供）"
        else:
            st = q1(
                "SELECT payload FROM stock WHERE order_no=? AND status='sold'", (no,)
            )
            if st:
                try:
                    out["payload"] = dec(st["payload"])
                except Exception:
                    out["payload"] = None
            x("UPDATE orders SET viewed=1 WHERE order_no=?", (no,))
    return out


# ============================================================================
# 发货核心
# ============================================================================

def deliver(no: str, txid: str) -> bool:
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            o = c.execute("SELECT status, address FROM orders WHERE order_no=?", (no,)).fetchone()
            if not o or o["status"] != "awaiting":
                c.execute("ROLLBACK")
                return False
            cur = c.execute(
                "UPDATE stock SET status='sold', sold_at=? WHERE order_no=? AND status='locked'",
                (now, no),
            )
            if cur.rowcount != 1:
                # 库存异常：不发货，标记人工
                c.execute("UPDATE orders SET status='paid' WHERE order_no=?", (no,))
                c.execute("COMMIT")
                print(f"[!] 订单 {no} 库存缺失，需人工处理")
                return False
            c.execute(
                "UPDATE orders SET status='delivered', paid_at=?, txid=? WHERE order_no=?",
                (now, txid, no),
            )
            c.execute("UPDATE addresses SET busy_order=NULL WHERE addr=?", (o["address"],))
            c.execute("COMMIT")
            print(f"[+] 已发货 {no} txid={txid}")
            return True
        except Exception as e:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            print(f"[x] 发货失败 {no}: {e}")
            return False


def expire_sweep() -> int:
    now = int(time.time())
    with DB_LOCK, closing(conn()) as c:
        try:
            c.execute("BEGIN IMMEDIATE")
            rows = c.execute(
                "SELECT order_no, address FROM orders WHERE status='awaiting' AND expires_at < ?", (now,)
            ).fetchall()
            for r in rows:
                c.execute(
                    "UPDATE stock SET status='available', order_no=NULL, locked_at=NULL "
                    "WHERE order_no=? AND status='locked'",
                    (r["order_no"],),
                )
                c.execute("UPDATE addresses SET busy_order=NULL WHERE addr=?", (r["address"],))
                c.execute("UPDATE orders SET status='expired' WHERE order_no=?", (r["order_no"],))
            c.execute("COMMIT")
            return len(rows)
        except Exception:
            try:
                c.execute("ROLLBACK")
            except Exception:
                pass
            return 0


def poll_once() -> None:
    rows = q("SELECT * FROM orders WHERE status='awaiting' AND expires_at > ?", (int(time.time()),))
    if not rows:
        return
    head = now_block()
    for o in rows:
        addr = o["address"]
        try:
            txs = trc20_incoming(addr)
        except Exception as e:
            print(f"[!] 拉取 {addr} 失败: {e}")
            continue

        need = int(round((o["amount"] / 100) * 1_000_000))
        for tx in txs:
            if tx["txid"].lower() in {r["txid"].lower() for r in rows if r["txid"]}:
                continue
            if q1("SELECT 1 FROM orders WHERE txid=?", (tx["txid"],)):
                continue
            if abs(tx["raw"] - need) > 0:
                continue
            if tx["ts"] + 600 < o["created_at"]:
                continue

            bn, _ = tx_meta(tx["txid"])
            if head and bn and (head - bn) < CONFIRMATIONS:
                print(f"[~] {o['order_no']} 到账待确认 {head - bn}/{CONFIRMATIONS}")
                continue
            if head and bn and (head - bn) < 0:
                continue
            deliver(o["order_no"], tx["txid"])
            break


def poll_loop() -> None:
    while True:
        try:
            expire_sweep()
            poll_once()
        except Exception as e:
            print(f"[!] 轮询异常: {e}")
        time.sleep(POLL_SECONDS)


@app.on_event("startup")
def _startup():
    init_db()
    threading.Thread(target=poll_loop, daemon=True, name="chain-poller").start()
    print(f"[*] 服务启动 http://127.0.0.1:{PORT}  DEV={DEV}  POLL={POLL_SECONDS}s")


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "dev": DEV,
        "confirmations": CONFIRMATIONS,
        "qr": HAS_QR,
        "orders_awaiting": q1("SELECT COUNT(*) n FROM orders WHERE status='awaiting'")["n"],
        "stock_available": q1("SELECT COUNT(*) n FROM stock WHERE status='available'")["n"],
    }


# ---------------------------------------------------------------------------
# 仅开发环境：手动把订单标记为已到账，用于本地联调
# ---------------------------------------------------------------------------

@app.post("/api/dev/pay/{no}")
def dev_pay(no: str):
    if not DEV:
        raise HTTPException(404, "not found")
    o = q1("SELECT * FROM orders WHERE order_no=?", (no,))
    if not o:
        raise HTTPException(404, "订单不存在")
    ok = deliver(no, "DEV-" + secrets.token_hex(8))
    return {"ok": ok, "status": q1("SELECT status FROM orders WHERE order_no=?", (no,))["status"]}


# ---------------------------------------------------------------------------
# 静态页
# ---------------------------------------------------------------------------

@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/", StaticFiles(directory=str(WEB), html=True), name="web")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="info")
