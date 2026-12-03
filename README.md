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

## 4. 收款：怎么做到不暴露你是谁（重点）

先把问题说透。**收款码 = 实名**。支付宝/微信个人收款码背后是实名账户，买家付一次款，就拿到了：
你的收款账户 → 平台可查实名 → 一张转账凭证（时间、金额、户名尾字）→ 民事起诉时这就是主体线索。
所以「用支付宝收款码」这件事，和「不透露信息」是互斥的。要么放弃匿名，要么换收款通道。

### 四条路线的匿名度对照

| 方案 | 买家侧体验 | 你的暴露面 | 到账速度 | 费率 | 结论 |
|---|---|---|---|---|---|
| **A. USDT-TRC20 直收** | 扫码转币，需要有钱包 | 只有链上地址，与实名无必然关联 | 1~3 分钟（19 确认） | 链上手续费 ~1 USDT/笔 | 匿名性最好，本实现默认 |
| **B. 礼品卡/卡密核销** | 买家先买 Steam/Apple 卡，把卡密发你 | 零身份暴露 | 取决于核销渠道 | 折价 5~15% | 匿名但体验差、易收到黑卡 |
| **C. 第四方代收 / 码支付 / 免签** | 和正常扫码一样 | **仍然暴露**：免签挂的是你本人收款码；代收平台要你的提现卡 | 即时 | 3~10% 抽成 | 不解决匿名，还多一个跑路方 |
| **D. 代理/二级代收** | 正常扫码 | 暴露的是代理 | 即时 | 分成 | 匿名，但资金与责任都在代理手上 |
| **E. Stripe / Paddle 等境外收单** | 信用卡 | 要公司主体 + KYC，直接实名 | 即时 | 3~4% | 与目标相反 |

**推荐：A 为主，B 作补充，C 不碰。**

你在需求里担心的「代收平台也可能会找我麻烦」是对的——第四方支付的商业模式就是把你当风险承接方，出事第一件事是冻结你的余额并交出你的资料。自建链上收款没有这个中间人。

### A 方案落地细节

1. **地址池，不是单地址**。一个地址收所有单 = 所有买家在链上被聚类成一个资金图，一笔纠纷就能把所有交易串起来。至少准备 10~20 个地址轮转，本项目的 `addresses` 表就是干这个的。
   生成方式（离线做，别在服务器上）：
   ```bash
   # 用离线机器 + 硬件钱包或 air-gapped 环境派生
   # BIP44: m/44'/195'/0'/0/{i}   （TRON 的 coin type 是 195）
   ```
   把**只有地址**的部分导入服务器，私钥永远不落服务器。
2. **金额尾数匹配**。应付 = 商品价 + 随机 0.01~0.99。买家必须精确转账，系统按 (地址, 金额) 二元组匹配订单。
3. **确认数**。TRC20 建议 `CONFIRMATIONS=19`（约 1 分钟 SR 确认）。设 1 会被回滚攻击，设太高买家等得烦。
4. **提现分离**。收款地址不要直接绑到实名交易所充值地址。路径建议：
   `收款地址 → 中间地址（多次拆分/合并）→ 兑换 → 出金`。
   注意：链上分析公司（Chainalysis 类）就是靠「收款地址 → 交易所充值地址」这条边给你做实名的，这一步是唯一的命门。
5. **前端不要放任何实名线索**：不要备案号、不要微信/QQ、不要真实邮箱、不要 ICP、不要「客服电话」。图片全部本地，不引第三方 CDN。

### B 方案（补充通道）

适合小额、熟客：
- 买家在任意渠道买 Steam 充值卡 / Apple Gift Card / 游戏点卡，把**卡号+密码**发你；
- 你在核销渠道验余额 → 核销 → 发货；
- 风险：黑卡（盗刷卡买的）、已核销、区域限制。所以**必须「先核销成功再发货」**，绝不接受「截图证明」。
- 这一条可以写进页面：`支持礼品卡支付，联系 [TG_BOT] 获取流程`。

### 关于「他能不能起诉我」

客观说：匿名化能降低**被定位**的概率，但不能让交易变成「无法律后果」。真正会引爆纠纷的是这三件事，比收款方式重要得多：

1. **号被原主找回**（最高频）。买家付了钱第二天登不上，这是绝大多数纠纷的来源。对策：卖之前自己先改一遍全部绑定（辅助邮箱、手机、二次验证），把「原主还能找回」的路径掐掉，再上架。
2. **号本身是盗来的**。这条一旦成立，性质就变了，不是民事纠纷。库存来源决定你的真实风险，比任何收款方案都关键。
3. **批量注册号 / 平台明确禁止转让的号**。平台侧封号 → 买家来找你 → 你不退 → 他去投诉支付通道。

页面上把 1、2、3 全部写进「买家自担」，能挡掉大部分事后扯皮，但挡不住刑事层面的定性。这一点自己掂量。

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

## 7. 运维

| 需求 | 做法 |
|---|---|
| 看有多少单在等 | `curl /api/health` |
| 手动发货 | `curl -X POST /api/dev/pay/{no}`（需 DEV=1） |
| 补库存 | 直接 INSERT 密文，见上 |
| 改价格 | `UPDATE sku SET price=3800 WHERE id='gmail-aged'`（单位：分） |
| 下架商品 | `UPDATE sku SET active=0 WHERE id=...` |
| 备份 | `shop.db` + `.master.key` 一起备，缺一不可 |
| 日志 | `journalctl -u virtual-shop -f` |

---

## 8. 需要你替换的占位符

| 占位符 | 位置 | 说明 |
|---|---|---|
| `WALLET_ADDRESSES` | 环境变量 | 你的 TRC20 收款地址池 |
| `MASTER_KEY` | 环境变量 / `.master.key` | 库存加密主密钥，务必离线备份 |
| `DEMO_SKUS` | `server/app.py` | 示例商品，改成你的真实品类 |
| 库存 payload | `server/app.py` `seed()` | 示例账号数据，上线前清库重灌 |
| `TICKER_TOP` | `web/app.js` | 跑马灯声明文案 |
| 条款正文 | `web/index.html` | `gate__list` / `slab__word small` / `terms ol` |

---

## 9. 没做但你可能要的

- **Telegram 机器人发货**：比网页更省事，订单确认后直接私聊发号，网页只做展示。接口层加一个 `notify_tg(order_no)` 即可。
- **库存自动补货接口**：给上游供货商一个带签名的 POST 入口，批量灌号。
- **多币种**：ERC20 / BEP20 只要改 `trc20_incoming` 的 RPC 和合约地址，逻辑不变。
- **风控**：同 IP 短时间下多单 → 加验证；`ip_tag` 字段已经留好了。

---

## 10. 一句实话

页面能把「不退款、不售后、后果自负」喊到最大声，这在**交易纠纷**层面确实有用（买家付款前已经知情）。
但有两件事喊再大声也挡不住：一是号本身来源有问题，二是你留下了可归因的真实身份。前者是刑事风险，后者是民事风险。
本项目的设计目标是把第二件事尽量掐掉；第一件事只能靠你自己控制货源。
