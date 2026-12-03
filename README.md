# BlameThem.shop — 虚拟账号自助售卖 · 电子卡充余额 · 自动秒发

一套可直接跑的成品：前端采用 5 页整屏舞台 + WebGL/Canvas 背景 + GSAP 动效，后端基于 FastAPI + SQLite + AES-GCM 实现「匿名钱包 → 官方链接购电子卡 → 卡密核验充余额 → 余额秒买秒发 → 一次性展示」。

```text
BlameThem.shop/
├── web/                    买家站静态资源（由后端托管，与后台完全隔离）
│   ├── index.html          5 页整屏舞台（首屏 / 免责宣言 / 交易条款 / 现货清单 / 终章）
│   ├── tokens.css          全局 Design Token（前后台共享）
│   ├── style.css           视觉与响应式布局
│   ├── shaders.js          3 套 WebGL 着色器背景（dither / microslats / gridvault）
│   ├── app.js              进场闸门、翻页与视差、2D Canvas、钱包/购卡/下单/缺货登记
│   └── vendor/             本地化 GSAP 及插件（无外部脚本依赖）
├── server/
│   ├── app.py              单文件后端（FastAPI + SQLite + AES-GCM + 电子卡核验 + 后台 API）
│   ├── admin/              独立店主后台（index.html / admin.css / admin.js，不进 web/）
│   ├── requirements.txt    仅 3 个依赖：fastapi / uvicorn[standard] / cryptography
│   ├── run.sh              自愈式启动器（缺依赖自动重建 venv、端口自动顺延）
│   └── .env.example        环境变量模板（.env / .master.key / shop.db / .venv 均不入库）
├── 经验文档/               分领域操作与避坑文档（Python环境 / 前端架构与动效 / 后台与上架）
├── AGENTS.md               工作区说明与经验索引
├── run.sh                  根目录入口，转发到 server/run.sh
└── README.md
```

---

## 0. 跑起来

```bash
cd "BlameThem.shop"
./run.sh
```

根目录的 `run.sh` 只是转发到 `server/run.sh`，从任何目录调用都可以（路径含空格时务必加引号）：

```bash
"/Volumes/TUF ESD-T1A Media/BlameThem.shop/run.sh"
```

首次启动前可按需创建 `server/.env`（不进版本库）：

```bash
cp server/.env.example server/.env
```

`run.sh` 会自动完成四件事，**不需要**手动 `activate`：

1. 真跑一次 `import fastapi, uvicorn, cryptography`，不通就删掉 `.venv` 重建
2. 优先使用 `~/.local/bin/python3.11`（缺失时自动回退到系统 `python3`）建 venv 并安装 `requirements.txt`
3. 加载 `server/.env`
4. 默认监听 `8000`，若被占用自动顺延（8001、8002…），实际访问地址打印在终端

想手动指定端口：`PORT=8010 ./run.sh`。

上线前必须做三件事：`DEV=0`、设置强随机 `IP_SALT`、离线备份 `server/.master.key`（丢了已加密的库存和卡密全部解不开）。

> ⚠️ **不要用 `export MASTER_KEY=$(python -c ...)` 那种写法。**
> `app.py` 中环境变量优先于 `.master.key`，每次启动随机生成新 key 等于每次换一把锁——
> 已经加密落库的库存与卡密全部解不开。让程序首次自动生成 `server/.master.key` 并离线备份；
> 多机共用或迁移时，再把那份固定值写进 `.env`。
>
> 另一个坑：**venv 不能拷也不能搬**。`bin/activate` 和脚本 shebang 里写死的是创建时的绝对路径，
> 换目录后会出现 `python: command not found`。遇到这种情况直接删掉 `server/.venv` 让 `run.sh` 重建。

---

## 1. 架构

```text
       买家浏览器
           │  HTTPS（Cloudflare 代理，隐藏源站 IP）
           ▼
   ┌──────────────────────────────────────────┐
   │  FastAPI 单文件服务 + 静态页 (/ + /admin) │
   └───────┬──────────────────────────┬───────┘
           │                          │
           ▼                          ▼
   ┌───────────────────┐     ┌────────────────────────┐
   │ SQLite (shop.db)  │     │ 电子卡核验（后台热切换）│
   │ · users 匿名钱包   │     │ · manual：人工绑卡核验 │
   │ · card_submissions│     │ · recycler_api：       │
   │   卡密 AES-GCM    │     │   回收商回调验签入账    │
   │ · stock 密文(AES) │     │   （异常自动降级人工）  │
   │ · orders 交付记录 │     └────────────────────────┘
   └───────────────────┘
```

关键设计：
- **极简匿名钱包**：无手机号、无邮箱、无实名；注册带人机挑战（`/api/auth/challenge`），HttpOnly Cookie 维持会话。
- **库存与卡密全量密文落库**：均使用 `AES-GCM`（主密钥 + 独立 AAD）加密；账号在买家首次查看订单时才解密，展示一次后永久封存。
- **不记录明文 IP**：只存 `sha256(IP_SALT + ip)[:16]`。
- **零第三方统计与外部脚本**：动效库（GSAP）全部本地化在 `web/vendor/`，不接 GA/百度统计。

---

## 2. 页面：5 页整屏舞台与视觉架构

前端用原生 HTML / CSS / JS + 本地 GSAP 实现，无框架构建步骤，前后台共用 `web/tokens.css` Design Token：

- **进场闸门**：锁定整屏、隐藏顶栏导航，须确认免责前置条件后方可进入舞台。
- **5 页整屏舞台**（`data-slide="0"` ~ `4`）：
  1. `01 首屏`：大标题视觉锚点 + `dither` WebGL 着色器（Bayer 4×4 有序抖动暗红波浪 + 鼠标有机热力聚光）。
  2. `02 免责宣言`：内部垂直滚动视差页（顶部吸顶巨字撕裂退场 + 三条交错无框文字雕塑，配合滚动惯性斜切与 3D 透视）+ `blinds` 2D Canvas 竖向长虹玻璃光栅百叶。
  3. `03 交易条款`：硬边框编号条款列表 + `microslats` WebGL 微栅纹理与高亮联动红光带。
  4. `04 现货清单`：半透明磨砂卡片网格（支持商品详情/须知弹窗、余量徽标、余额一键购买、缺货登记补货需求）+ `gridvault` WebGL 建筑柱面光影。
  5. `05 终章`：`finaleMatrix` 2D Canvas 乱码矩阵斜向推进锁死为高密度细体纯白 `×` 墙。
- **顶栏钱包与订单抽屉**：随时查看当前余额、打开官方购卡链接、提交 16 位卡密、查看充卡进度与历史已购订单。

> 修改页面结构、翻页索引或着色器前，请先阅读 [前端架构与动效.md](经验文档/前端架构与动效.md)。

---

## 3. 自动发货与并发控制

### 余额秒买闭环

因为收款与消费解耦（先充电子卡入余额，再用余额买号），下单时**不存在 15 分钟锁单等待**：

1. **单事务原子扣款 + 抢库存**：在 SQLite `BEGIN IMMEDIATE` 写锁事务内，先校验余额充足并原子扣减 `users.balance`，再执行单条 `UPDATE stock SET status='sold', order_no=? WHERE id=(SELECT id FROM stock WHERE sku=? AND status='available' ORDER BY id LIMIT 1) AND status='available'`；若 `rowcount != 1` 直接回滚并返 409 售罄，杜绝超卖与扣错钱。
2. **一次性展示 + 确认封存**：
   - `GET /api/orders/{no}`（校验订单所有权或 `k=secret`）首次查看时解密返回账号原文，同时记录 `viewed=1`、`first_view_at`、`delivered_sha`；
   - 再次访问只返回 `status=delivered, payload=null, note="已封存（一次性展示，关闭后不再提供）"`；
   - 另提供 `POST /api/orders/{no}/confirm` 记录买家确认收货时间。
3. **缺货登记**：无现货的 SKU 支持买家提交补货登记（`POST /api/skus/{sku_id}/restock`），方便后台按热度补货。

---

## 4. 收款：电子卡充余额（已实现）

> 旧的 USDT 链上 / 个人收款码 / 聚合平台 / 发卡网方案已全部清除，存档见文末附录。

### 一句话

**买家不把钱付给你，付给京东（或官方发卡方）。** 你收到的是一张电子卡。

### 流程

```text
买家注册匿名钱包
   → 点击页面展示的官方购卡链接（后台热维护）买电子卡
   → 买家在官方渠道用微信/支付宝付款（收款方 = 京东等官方）
   → 买家把 16 位卡密提交到本站（POST /api/cards/submit）
   → 卡密 AES-GCM 加密存库 + 全局 card_hash 去重（重复提交直接 409）
   → 核验入账（两种模式在 /admin「04 设置」热切换）：
        ├─ manual（默认）：店主在后台「02 核卡」解密卡密、自绑核实后填实测面额入账或驳回
        └─ recycler_api：自动交回收商销卡，回调 /api/cards/recycler/callback 验签幂等入账
                         （接口异常或超时自动降级回 manual 人工队列，绝不当作通过）
   → 钱包余额到账 → 现货页秒买秒发
```

### 为什么用它

| 之前的死结 | 电子卡怎么解 |
|---|---|
| 用自己的收款码 → 买家看到实名尾字 | 付款凭证上收款方是**官方平台（如京东）** |
| 用聚合平台 → 有投诉入口，随时退款 | 买家跟平台之间没有交易，**投诉无门** |
| 用跑分池 → 平台卷款、连累码商 | 全程无第三方资金池 |
| 用发卡网 → 售后不在自己手上 | 卡密核验、余额入账、发货节奏全部自己控 |

### 核验铁律与避坑

- **填 0 或负数拒绝入账**：人工核卡必须填写实际查到的有效面额。
- **京东 E 卡不支持未绑定查余额**：准备自用的卡走 `manual` 绑到自己号；准备变现的卡走 `recycler_api` 直接交回收商，**同一张卡不可混用**。
- **两个必须认的风险**：
  - **吞卡**：把卡密交给回收商，对方不结算但卡已被用 → 先用小额卡测通提现再加量。
  - **黑卡**：买家拿盗刷卡买的卡，平台原路追回并倒扣账户 → 必要时要求订单凭证、控制单人频次、只收官方渠道卡。

---

## 5. 匿名化清单（逐项打勾）

**域名**
- [ ] 境外注册商（Njalla / 1984 / Porkbun），加密货币付款
- [ ] 开 WHOIS 隐私代理
- [ ] 不用 `.cn`，不做 ICP 备案
- [ ] 域名邮箱别用 QQ / 163

**主机**
- [ ] 境外 VPS，支持加密货币付款
- [ ] 不用阿里云 / 腾讯云 / AWS 中国区
- [ ] SSH 只开密钥，禁 root 密码登录
- [ ] 全站走 Cloudflare 代理，源站 IP 不外泄（别开 mail 子域、别直连 IP）

**前端**
- [ ] 不接 Google Analytics / 百度统计 / 友盟
- [ ] 动效脚本已全部本地化（`web/vendor/`），无多余外链
- [ ] 页面无备案号、无真实联系方式、无「关于我们」

**后端**
- [ ] `DEV=0`
- [ ] 关闭或脱敏 access log（`uvicorn --no-access-log`）
- [ ] `shop.db`、`.master.key`、`.env` 权限 `600`，`.master.key` 离线备份
- [ ] 服务器时区/主机名不留个人痕迹

**沟通**
- [ ] 最多只留一次性渠道（Telegram 小号 / Session），明确「不答疑」
- [ ] 不用微信、不用手机号

---

## 6. 上线步骤

```bash
# 1. 服务器拉取并装依赖
git clone https://github.com/ygelonJIN/BlameThem.git /opt/BlameThem.shop
cd /opt/BlameThem.shop/server
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt

# 2. 环境变量（权限 600，别写进 shell history）
cat > /etc/blamethem.env <<'EOF'
DEV=0
PORT=8000
IP_SALT=<随机长字符串>
# MASTER_KEY=<可选：多机迁移时填固定 base64-32字节；单机留空由程序自动生成 .master.key>
# ADMIN_PASSWORD=<可选：应急覆盖后台密码；留空则用后台页面自行设置的密码>
EOF
chmod 600 /etc/blamethem.env

# 3. systemd 服务
cat > /etc/systemd/system/blamethem.service <<'EOF'
[Unit]
Description=BlameThem.shop Server
After=network.target

[Service]
WorkingDirectory=/opt/BlameThem.shop/server
EnvironmentFile=/etc/blamethem.env
ExecStart=/opt/BlameThem.shop/server/.venv/bin/python app.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl enable --now blamethem

# 4. Cloudflare 后面挂域名，开 Full(strict) + 禁止 origin 直连
```

---

## 6.5 后台（`/admin`）

`server/admin/`（`index.html`、`admin.css`、`admin.js`）+ `/api/admin/*` 与买家站完全隔离：**它不在 `web/` 目录里**，不会被静态站点托管误发布。

### 打开与登录方式

```bash
./run.sh
# 查看终端打印的实际端口，浏览器打开：
# http://127.0.0.1:<端口>/admin
```

- **单密码登录（HttpOnly Cookie 保持 30 天）**：
  - 首次打开 `/admin` 会引导在页面上设置后台密码（至少 4 位），服务端以 `PBKDF2-HMAC-SHA256` 加盐哈希存入 `settings` 表（不存明文）。
  - 后续直接输入密码登录，可在「04 设置」页随时修改密码。
  - **忘记密码 / 应急覆盖**：在 `server/.env` 中设置 `ADMIN_PASSWORD=你的新密码` 重启即可临时覆盖；或删除 `settings` 表的 `admin_password_hash` 记录后重新初始化。

### 四页功能

| 页面 | 能干什么 |
|---|---|
| **01 概览** | 今日/累计电子卡入账、余额成交、待核卡数、可用库存、钱包余款、订单导出 |
| **02 核卡** | 待核验卡密队列；按需解密查看 16 位明文卡密；填实测面额确认入账或驳回 |
| **03 仓库** | 商品与库存合一：上架、编辑、排序、一键上下架、补货、按需解密预览/修改库存原文、单删/批量删、硬删商品 |
| **04 设置** | 官方购卡链接增删改启停、`manual` / `recycler_api` 核验模式热切换与回收商 API 配置、修改密码、危险区 `RESET` |

### 库存录入规则

- 在「03 仓库」点对应商品的 **补货**，将**单条完整原始账号文本**（账号、密码、辅助邮箱、2FA 等）粘进输入框，按 `Enter` 直接入库（`Shift + Enter` 换行）。
- **不切分、不清洗、不改空格和换行**，原样 `AES-GCM` 加密存库、原样交付给买家。
- 仅 `available` 状态的库存允许在明细中修改原文或删除。

> 详细表级影响与回退注意事项见 [后台与上架.md](经验文档/后台与上架.md)。

---

## 7. 运维速查

| 需求 | 做法 |
|---|---|
| 健康检查 | `curl http://127.0.0.1:8000/api/health` |
| 核验电子卡 | `/admin` → `02 核卡` → 解密核实 → 填实测面额入账或驳回 |
| 上架 / 改价 / 排序 / 补库存 | `/admin` → `03 仓库` |
| 更换或停用购卡链接 | `/admin` → `04 设置` → 官方购卡链接管理（热生效，无需重启） |
| 导出订单 | `/admin` → 订单导出（`GET /api/admin/orders/export`） |
| 备份 | `server/shop.db` + `server/.master.key` 一起备份，缺一不可 |
| 彻底清空业务数据 | `/admin` → `04 设置` → `RESET`（清空商品/库存/订单/卡密/钱包，**保留购卡链接与后台密码**） |
| 查看日志 | `journalctl -u blamethem -f` |

---

## 8. 环境变量一览

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DEV` | `0`（`run.sh` 未配置时默认 `1` 热重载） | 正式上线必须设为 `0` |
| `PORT` | `8000` | 监听端口；`run.sh` 检测到占用会自动顺延 |
| `MASTER_KEY` | 读取 `server/.master.key` | 32 字节 Base64 主密钥；单机留空自动生成并离线备份 |
| `ADMIN_PASSWORD` | 空（使用库内自设密码） | 后台应急密码覆盖 |
| `IP_SALT` | 启动随机值 | IP 哈希盐值，上线前建议固定为随机长串 |
| `DB_PATH` | `server/shop.db` | SQLite 数据库路径 |
| `MAINT_INTERVAL` | `30` | 后台维护轮询间隔（秒） |

---

## 9. 没做但可扩展的方向

- **Telegram 机器人通知**：新卡密待核验、缺货登记、库存告警实时推送给店主。
- **上游自动补货接口**：给供货方提供带签名的 POST 入口批量灌号。
- **细粒度风控**：基于已留存的 `ip_tag` 对短时间高频注册/提交无效卡密做限流。

---

## 10. 一句实话

页面能把「不退款、不售后、后果自负」喊到最大声，这在**交易纠纷**层面确实有用（买家付款前已经知情）。
但有两件事它挡不住：一是号本身来源有问题，二是买家的付款凭证能指认出你。前者是刑事风险，后者是民事风险。

电子卡方案把第二件事掐掉了——付款凭证上的收款方是官方发卡平台。
第一件事只能靠你自己控制货源，任何支付方式都保护不了。

---

## 附录：作废的收款方案（存档，不再考虑）

| 方案 | 为什么废 |
|---|---|
| USDT-TRC20 链上收款 | 买家不用加密货币；出金口（交易所 KYC / P2P）必然实名 |
| 微信/支付宝个人收款码 | 买家付款页能看到实名尾字；风控按日单量掐，日超 10 单就限制 |
| 聚合平台代收 | 有投诉入口，金额越小平台越懒得审，直接退款 |
| 发卡网 | 发货权在平台手上，违反「售后自己控」 |
| 跑分池（Telegram） | 平台随时卷款；上游码商承担风险 |
| 游戏账号交易平台 | 只收游戏号，覆盖不了社媒账号 |
| 第三方代收人 | 连累具体个人 |

**结论：在当前品类与客单价下，电子卡充余额是唯一同时满足「微信/支付宝付款 + 买家找不到你 + 没有投诉入口」的闭环方案。**
