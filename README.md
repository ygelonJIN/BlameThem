# BlameThem.shop — 虚拟账号自助售卖 · 自动发货 · 匿名收款

一套可直接跑的成品：前端复刻 wearetheromans.com 的视觉语言，后端做「下单 → 锁库存 → 链上收款 → 自动发货 → 一次性展示」。

```
virtual-shop/
├── web/
│   ├── index.html      页面结构（巨型警示 / 商品 / 条款 / 强制闸门）
│   ├── style.css       视觉系统（黑底 + Archivo Black 巨字 + 硬边框 + 噪点）
│   └── app.js          闸门、商品渲染、下单、支付轮询、发货展示
├── server/
│   ├── app.py          单文件后端（FastAPI + SQLite + AES-GCM + TRC20 轮询）
│   ├── requirements.txt
│   ├── run.sh          自愈式启动器（缺依赖自动重建 venv、端口自动顺延）
│   └── .env.example    WALLET_ADDRESSES / DEV 等配置模板
├── run.sh              根目录入口，转发到 server/run.sh
└── README.md
```

---

## 0. 跑起来

```bash
cd virtual-shop
./run.sh
```

根目录的 `run.sh` 只是转发到 `server/run.sh`，从任何目录调都行，绝对路径也可以：

```bash
"/Volumes/TUF ESD-T1A Media/virtual-shop/run.sh"
```

首次启动前把收款地址填好（`.env` 不进版本库）：

```bash
cp server/.env.example server/.env
# 编辑 server/.env，填 WALLET_ADDRESSES=T地址1,T地址2,T地址3
```

`run.sh` 干四件事，**不需要**手动 `activate`：

1. 真跑一次 `import fastapi, uvicorn, cryptography, qrcode`，不通就删掉 `.venv` 重建
2. 首次用 `~/.local/bin/python3.11` 建环境并装 `requirements.txt`
3. 读 `server/.env`
4. 8000 被别的项目占着就顺延到 8001，实际端口打在屏幕上

想手动指定端口：`PORT=8010 ./run.sh`。

本地联调用 DEV 模式手动标记到账：

```bash
curl -X POST http://127.0.0.1:8000/api/dev/pay/VAxxxxx
```

上线前必须做三件事：`DEV=0`、换掉 `WALLET_ADDRESSES`、备份 `.master.key`（丢了库存全解不开）。

> ⚠️ **不要用 `export MASTER_KEY=$(python -c ...)` 那种写法。**
> `app.py` 里环境变量优先于 `.master.key`，每次启动随机生成一个新 key，等于每次换一把锁——
> 已经加密落库的库存全部解不开。让程序自己生成 `.master.key` 然后备份它；
> 要多机共用，就把那份 key 的固定值写进 `.env`。
>
> 另一个坑：**venv 不能拷也不能搬**。`bin/activate` 和脚本 shebang 里写死的是创建时的绝对路径，
> 换个目录后 `source` 不报错但 PATH 指向空气，表现为 `python: command not found`。
> 遇到这种情况直接删掉 `.venv` 让 `run.sh` 重建，别手改 activate。

---

## 1. 架构

```
       买家浏览器
           │  HTTPS（Cloudflare 代理，隐藏源站 IP）
           ▼
   ┌───────────────────┐        轮询 USDT 入账
   │  静态页 + API      │◄──────────────┐
   │  (境外 VPS)        │               │
   └─────────┬─────────┘        ┌──────┴───────┐
             │                  │ TronGrid API │
             ▼                  └──────▲───────┘
   ┌───────────────────┐               │
   │ SQLite            │        多地址收款池（HD 派生）
   │ stock 密文(AES)    │               │
   │ orders 状态机      │         提现走链上拆分
   └───────────────────┘               ▼
                                  你的冷钱包
```

关键设计：
- **无用户系统**。下单只返回 `order_no + secret`，secret 只存哈希，页面凭它查订单。
- **密码/账号密文落库**，发货那一刻才解密，展示一次后永久封存。
- **不记录明文 IP**，只存 `sha256(salt+ip)[:16]`。
- **不接第三方统计**（GA/百度），要数据自己跑 umami。

---

## 2. 页面：wearetheromans.com 风格复刻

原站是 Next.js + Framer Motion + Lenis，字体 Roc Grotesk / Archivo，纯黑底、超大 grotesk 标题、硬边框、滚动巨字。本实现把它的设计 token 抽出来，用纯 CSS 重做，不依赖任何框架：

| 原站要素 | 本项目实现 |
|---|---|
| 字体 Roc Grotesk / Archivo | `Archivo Black`（标题）+ `Archivo`（正文）+ `Space Mono`（meta） |
| 纯黑底 / 纸白字 | `#0b0b0b` / `#edeae3`，强调色 `#ff2e00` 红 + `#c9ff2e` 酸绿 |
| 无圆角、硬边框 | 全局 `border-radius: 0`，`1px solid #262625` |
| 滚动巨字 | `.ticker__track` CSS marquee，可无限循环 |
| 大标题压屏 | `.mega` / `.slab__word`，`clamp(3.6rem, 17.5vw, 16rem)`，`line-height: .78`，`letter-spacing: -.05em` |
| 描边大字 | `-webkit-text-stroke` 镂空字 |
| 颗粒质感 | SVG `feTurbulence` 噪点叠层 |
| 光标交互 | `#cursor` rAF 跟随块，`mix-blend-mode: difference` |
| Lenis 平滑滚动 | `scroll-behavior: smooth` + 动效全部走 `cubic-bezier(.16,1,.3,1)` |

**「极致大」的免责声明**是本页的核心，不是脚注，是正文：

1. **进场闸门**（`.gate`）：整屏遮罩，必须手动敲 `NO REFUND` 才能进入，否则只能看不能买。
2. **三块反色巨幕**：`NO REFUND`（白底黑字）→ `NO SUPPORT`（红底黑字）→ `YOUR RISK`（酸绿底黑字），字号最大 14rem，一屏一个字。
3. **跑马灯常驻**：顶部红条 + 商品区上方酸绿条，8 条声明循环滚动。
4. **条款编号列表**：8 条，逐条硬边框，不可折叠。
5. **页脚**：`GOOD LUCK.` 镂空巨字。

要改文案，只动 `index.html` 里 `gate__list`、`slab__word small`、`terms ol` 三处，`app.js` 顶部 `TICKER_TOP` 改跑马灯。

---

## 3. 自动发货：怎么保证不超卖、不被重复领

### 状态机

```
orders.status:  awaiting ──付款到账──► delivered
                    │
                    └──15分钟超时──► expired（库存归还）
stock.status:   available ──下单──► locked ──到账──► sold
                                          └─超时─► available
```

### 三个必须做的并发控制

1. **原子取货**。不是「先查再改」，而是一条 SQL 抢：
   ```sql
   UPDATE stock SET status='locked', order_no=?
   WHERE id = (SELECT id FROM stock WHERE sku=? AND status='available' ORDER BY id LIMIT 1)
     AND status='available';
   -- rowcount 必须 == 1，否则回滚报 409 售罄
   ```
   SQLite 用 `BEGIN IMMEDIATE` 拿写锁；换 Postgres 就是 `SELECT ... FOR UPDATE SKIP LOCKED`。
2. **支付幂等**。`orders.txid UNIQUE`，同一笔链上交易只能触发一次发货。回调/轮询重复跑也不会发两次。
3. **过期释放**。后台线程每 `POLL_SECONDS` 扫 `awaiting AND expires_at < now`，把库存和地址一起还回池子。

### 一次性展示

`GET /api/orders/{no}?k=secret` 第一次返回明文并置 `viewed=1`；第二次只返回 `status=delivered, payload=null, note="已封存"`。
这样即使链接泄露，也换不出第二个号。想更狠就把展示窗口设成 5 分钟，过期直接锁死（改 `api_order` 里的判断）。

### 收货地址隔离

`addresses` 表是地址池，**一个待付订单独占一个地址**，付完/过期才释放。
意义：同一地址同一时刻只有一个待付单，金额匹配不会串单。金额本身也加随机尾数（`price + 0.01~0.99`），双保险。

---

## 4. 收款：电子卡（当前方案）

> 旧的 USDT 链上 / 聚合平台 / 发卡网方案全部作废，存档见文末。
> 完整决策过程见 `需求.md` 第 6 节。
>
> **状态：仅方案，尚未实现。** 之前写进代码的一版已按决定摘除，等正式开工时照本文重做。

### 一句话

**买家不把钱付给你，付给京东。** 你收到的是一张电子卡。

### 流程

```
买家下单（200 元账号）
   → 页面提示：去京东买一张 200 元京东E卡
   → 买家在京东 App 用微信/支付宝付款（收款方 = 京东）
   → 买家把卡号 + 卡密填回订单页
   → 你在后台核验（京东官方页面查余额）
        ├─ 通过 → 立即发货
        └─ 无效 / 余额不足 → 不发货，退回重填
   → 卡自己花掉（零损耗）或折价卖回收商（3~7%）
```

### 为什么用它

| 之前的死结 | 电子卡怎么解 |
|---|---|
| 用自己的收款码 → 买家看到实名尾字 | 付款凭证上收款方是**京东** |
| 用聚合平台 → 有投诉入口，随时退款 | 买家跟平台之间没有交易，**投诉无门** |
| 用跑分池 → 平台卷款、连累码商 | 全程无第三方 |
| 用发卡网 → 售后不在自己手上 | 卡密核验、发货节奏全部自己控 |

### 铁律：核验通过才发货

这三道闸是硬的，任何路径（自动回调、后台补发）都绕不过：

1. 订单必须有关联的卡记录
2. 卡状态必须是「已验证」（待核验 / 已驳回一律不放行）
3. 核验时必须填**实际查到的余额**，为 0 或低于订单金额不允许通过

### 实现时的配置（预留）

```bash
PAY_MODE=giftcard
GIFT_VERIFY=manual        # manual = 人工核验；api = 调回收商接口
GIFT_CARD_TYPE=jd_ecard
GIFT_FACE_SLACK=5         # 卡面额允许比订单少多少元
# GIFT_API_BASE=...       # 配了才走自动核验，异常一律转人工
# GIFT_API_KEY=...
```

没配 `GIFT_API_BASE` 就是纯人工核验，最稳。

### 两个必须认的风险

| 风险 | 是什么 | 防线 |
|---|---|---|
| **吞卡** | 把卡密交给回收商，对方不结算但卡已被用 | 先用 10 元卡测，确认能提现再加量 |
| **黑卡** | 买家拿盗刷卡买的卡，京东原路追回并倒扣你的账户 | 要京东订单截图；单人单日限 2 单；只收官方渠道卡 |

黑卡不只让你赔这张卡，**可能连累你的京东账户被冻**。这是本方案最大的经营风险。

### 代价

买家要多做两步（买卡 → 复制卡密），转化率会掉。适合高客单、刚需的商品；不适合冲动消费的小号。

---


## 5. 匿名化清单（逐项打勾）

**域名**
- [ ] 境外注册商（Njalla / 1984 / Porkbun），**加密货币付款**
- [ ] 开 WHOIS 隐私代理，注册信息填代理商的
- [ ] 不用 `.cn`，不做 ICP 备案（备案 = 实名 + 人脸）
- [ ] 域名邮箱别用 QQ/163 注册

**主机**
- [ ] 境外 VPS，接受加密货币付款的商家（FlokiNET / 1984 / BuyVM 之类）
- [ ] 不用阿里云/腾讯云/AWS 中国区（实名 + 备案 + 日志留存）
- [ ] 服务器 SSH 只开密钥，禁 root 密码登录
- [ ] 全站走 Cloudflare 代理，源站 IP 不外泄（别开 mail 子域、别直连 IP 测站）

**前端**
- [ ] 不接 Google Analytics / 百度统计 / 友盟
- [ ] 不引第三方字体以外的外部资源（字体也可自托管）
- [ ] 页面无备案号、无真实联系方式、无「关于我们」

**后端**
- [ ] `DEV=0`（否则任何人能白嫖发货接口）
- [ ] 日志关掉 access log 或脱敏（uvicorn `--no-access-log`）
- [ ] 数据库文件权限 600，`.master.key` 单独备份
- [ ] 服务器时区/语言别留个人痕迹

**收款**
- [ ] 地址池 ≥ 10 个，私钥离线
- [ ] 不用实名交易所地址直接收款
- [ ] 不在任何聊天工具里发过收款地址与身份信息的组合

**沟通**
- [ ] 只留一个一次性渠道（Telegram 小号 / Session），且明确写「不答疑」
- [ ] 不用微信、不用手机号

---

## 6. 上线步骤

```bash
# 1. 服务器上
git clone <你的仓库> && cd virtual-shop/server
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt

# 2. 环境变量（写进 systemd，别写进 shell history）
cat > /etc/virtual-shop.env <<'EOF'
DEV=0
PORT=8000
POLL_SECONDS=20
CONFIRMATIONS=19
ORDER_TTL=900
MASTER_KEY=<base64-32字节>
WALLET_ADDRESSES=<addr1>,<addr2>,...
IP_SALT=<随机串>
TRON_API_KEY=<可选，提高频控额度>
EOF
chmod 600 /etc/virtual-shop.env

# 3. systemd
cat > /etc/systemd/system/virtual-shop.service <<'EOF'
[Unit]
Description=Virtual Accounts Shop
After=network.target
[Service]
WorkingDirectory=/opt/virtual-shop/server
EnvironmentFile=/etc/virtual-shop.env
ExecStart=/opt/virtual-shop/server/.venv/bin/python app.py
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
systemctl enable --now virtual-shop

# 4. Cloudflare 后面挂域名，开 Full(strict) + 关掉 origin 直连
```

导入真实库存（不用改代码，直接写库）：

```python
# 用同一把 MASTER_KEY 加密后插入
from app import enc
import sqlite3
c = sqlite3.connect("shop.db")
c.execute("INSERT INTO stock(sku,payload) VALUES(?,?)",
          ("gmail-aged", enc("账号: xxx\n密码: yyy\n辅助邮箱: zzz")))
c.commit()
```

---

## 6.5 后台（上架用）

`/admin` 是给店主用的单页，和买家站完全隔离：**它不在 `web/` 里**，不会被 GitHub Pages 发布出去。

### 打开方式

```bash
cd server && ./run.sh
# 首次启动会生成 server/.admin.token，控制台会打印路径
cat server/.admin.token          # 复制这串
open http://127.0.0.1:8000/admin  # 粘贴令牌进入
```

令牌优先级：环境变量 `ADMIN_TOKEN` > 文件 `.admin.token`（自动生成，权限 600，已 gitignore）。换成环境变量后文件就失效了，适合上线时用。

### 四件事

| Tab | 能干什么 |
|---|---|
| 概览 | 可售/已售/待付款/累计收入/空闲地址数，最近订单 |
| 商品 | 新建、改价、改文案、下架、彻底删除（连库存一起） |
| 库存 | 选商品 → 粘贴一批账号 → 一键加密入库；按商品查明细、删单条 |
| 订单 | 按状态筛；**补发**（到账没发货时强推）、**取消**（释放库存和收款地址） |

### 库存粘贴格式

每段一个账号，段与段之间用**空行**或**`---`** 分隔，段内随便几行：

```
账号: a1@example.com
密码: xxxx
绑定邮箱: b1@example.com
---
账号: a2@example.com
密码: yyyy
```

导入时逐段 `AES-GCM` 加密落库，明文只在买家首次打开订单页的那一次被解出来，之后 `viewed=1` 永久封存。

### 安全注意

- 后台所有接口都要 `X-Admin-Token`，没有令牌一律 401。
- 上线时不要用 `?t=` 把令牌塞 URL 里（会进浏览器历史和 Cloudflare 日志），用页面输入框。
- `ADMIN_TOKEN` 和 `DEV` 是两个独立开关：后台补发是人工行为，`DEV=1` 是公开后门，上线必须 `DEV=0`。

---

## 7. 运维


| 需求 | 做法 |
|---|---|
| 看有多少单在等 | `curl /api/health` |
| 手动发货 | `/admin` → 订单 → 补发（或 `curl -X POST /api/dev/pay/{no}`，需 DEV=1） |
| 补库存 | `/admin` → 库存 → 粘贴导入（或直接 INSERT 密文，见上） |
| 改价格 | `/admin` → 商品 → 编辑（或 `UPDATE sku SET price=3800 WHERE id='gmail-aged'`，单位分） |
| 下架商品 | `UPDATE sku SET active=0 WHERE id=...` |
| 备份 | `shop.db` + `.master.key` 一起备，缺一不可 |
| 日志 | `journalctl -u virtual-shop -f` |

---

## 8. 需要你替换的占位符

| 占位符 | 位置 | 说明 |
|---|---|---|
| `PAY_MODE` | 环境变量 | `giftcard`（当前方案）/ `manual` / `agg` / `usdt`（后三个待清理） |
| `GIFT_*` | 环境变量 | 卡种、面额容差、可选回收商接口 |
| `MASTER_KEY` | 环境变量 / `.master.key` | 库存加密主密钥，务必离线备份 |
| `DEMO_SKUS` | `server/app.py` | 示例商品，改成你的真实品类 |
| 库存 payload | `server/app.py` `seed()` | 示例账号数据，上线前清库重灌 |
| `TICKER_TOP` | `web/app.js` | 跑马灯声明文案 |
| 条款正文 | `web/index.html` | `gate__list` / `slab__word small` / `terms ol` |

---

## 9. 没做但你可能要的

- **Telegram 机器人发货**：比网页更省事，订单确认后直接私聊发号，网页只做展示。接口层加一个 `notify_tg(order_no)` 即可。
- **库存自动补货接口**：给上游供货商一个带签名的 POST 入口，批量灌号。
- **风控**：同 IP 短时间下多单 → 加验证；`ip_tag` 字段已经留好了。

---

## 10. 一句实话

页面能把「不退款、不售后、后果自负」喊到最大声，这在**交易纠纷**层面确实有用（买家付款前已经知情）。
但有两件事它挡不住：一是号本身来源有问题，二是买家的付款凭证能指认出你。前者是刑事风险，后者是民事风险。

电子卡方案把第二件事掐掉了——付款凭证上的收款方是京东。
第一件事只能靠你自己控制货源，任何支付方式都保护不了。

---

## 附录：作废的收款方案（存档，不再考虑）

| 方案 | 为什么废 |
|---|---|
| USDT-TRC20 链上收款 | 买家不用加密货币；出金口（交易所 KYC / P2P）必然实名 |
| 微信/支付宝个人收款码 | 买家付款页能看到实名尾字；风控按日单量掐，日超 10 单就限制 |
| 聚合平台代收（支付FM / 8-pay / 蓝兔 / 微极速 / 启润） | 有投诉入口，金额越小平台越懒得审，直接退款 |
| 发卡网 | 发货权在平台手上，违反"售后自己控" |
| 跑分池（Telegram） | 平台随时卷款；上游码商在承担风险 |
| 游戏账号交易平台（交易猫等） | 唯一合规的路，但只收游戏号，覆盖不了社媒账号 |
| 第三方代收人 | 连累具体个人 |

**结论：以 200 元单价 + 社媒账号品类，电子卡是唯一同时满足「微信/支付宝付款 + 买家找不到你 + 没有投诉入口」的方案。**
