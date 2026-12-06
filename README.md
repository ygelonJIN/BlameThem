# BlameThem.shop — 虚拟账号全自动发货站

一套可直接上线运行的成品：前端采用 5 页整屏黑红工业风舞台 + WebGL/Canvas 背景 + 本地 GSAP 动效，后端基于 FastAPI + SQLite + AES-GCM + 支付宝经营码（`pay.xioz.cn` 易支付兼容协议），实现 **免注册、免登录、扫码自动秒发、全链路留痕与 3 图申诉举证**，并配套 Remotion 抖音宣发视频工程与树莓派一键同步发版脚本。

```text
BlameThem.shop/
├── web/                    买家站静态资源（由后端托管，与后台完全隔离）
│   ├── index.html          5 页整屏舞台（首屏 / 免责宣言 / 交易条款 / 现货清单 / 终章）
│   ├── tokens.css          全局 Design Token（前后台共享）
│   ├── style.css           视觉与响应式布局
│   ├── shaders.js          3 套 WebGL 着色器背景（dither / microslats / gridvault）
│   ├── app.js              进场闸门、翻页与视差、2D Canvas、扫码下单/查单/提货/教程弹窗
│   └── vendor/             本地化 GSAP 及插件（零外部 CDN 依赖）
├── server/
│   ├── app.py              单文件后端（FastAPI + SQLite + AES-GCM + 码支付对接 + 后台 API）
│   ├── admin/              独立店主后台（5 页静态资源，与 web/ 隔离）
│   ├── requirements.txt    仅 3 个依赖：fastapi / uvicorn[standard] / cryptography
│   ├── run.sh              本地自愈启动器（自动校验/重建 venv、端口自动顺延）
│   ├── sync-prod.sh        本机手动触发「同步正式服」脚本（经 Tailscale SSH 触发树莓派拉取）
│   ├── deploy-pi.sh        树莓派正式服发版脚本（git pull + 按需装依赖 + 热备 db + 重启验活）
│   └── .env.example        环境变量模板（.env / .master.key / shop.db / .venv 均不入库）
├── video/                  抖音宣发视频工程（Remotion 60fps + MiMo-v2.5-TTS + 文案库）
├── 经验文档/               分领域操作与避坑手册（见 AGENTS.md 索引）
├── AGENTS.md               工作区说明、读取规则与经验索引
├── run.sh                  根目录入口，转发到 server/run.sh
└── README.md
```

---

## 1. 本地跑起来

```bash
cd "BlameThem.shop"
./run.sh
```

从任何目录调用均可（路径含空格务必加引号）：

```bash
"/Volumes/TUF ESD-T1A Media/BlameThem.shop/run.sh"
```

首次启动前按需生成配置（不入库）：

```bash
cp server/.env.example server/.env
```

`run.sh` 会自动完成四件事，**无需手动 `activate`**：
1. 实测 `import fastapi, uvicorn, cryptography`，异常则自动删除重建 `.venv`；
2. 优先使用 `~/.local/bin/python3.11`（缺失时回退系统 `python3`）安装依赖；
3. 加载 `server/.env`；
4. 默认监听 `8000`，端口被占自动顺延（8001、8002…），实际地址见终端输出。

> ⚠️ **两条铁律**：
> - **不要把随机值 `export MASTER_KEY=...`**：程序首次启动会自动生成 `server/.master.key`（32 字节 Base64，AES-GCM 加密库存的主密钥）。请离线备份该文件；丢失后已加密库存不可恢复。
> - **`.venv` 不能拷也不能搬**：换目录或换机器直接删掉 `.venv`，由 `./run.sh` 重建。详见 [Python环境.md](经验文档/Python环境.md)。

---

## 2. 系统架构与交易闭环

```text
         买家浏览器（免注册 / 免登录）
                     │  HTTPS（Cloudflare Tunnel -> 树莓派 127.0.0.1:8000）
                     ▼
     ┌────────────────────────────────────────┐
     │  FastAPI 单文件服务（/ 买家站 + /admin） │
     └──────────┬─────────────────────┬───────┘
                │                     │
                ▼                     ▼
     ┌──────────────────┐   ┌─────────────────────────────┐
     │ SQLite (shop.db) │   │ pay.xioz.cn（易支付协议）     │
     │ · sku 商品       │   │ · mapi.php 服务端下单拿码    │
     │ · stock AES密文  │   │ · /api/pay/epay/notify 回调  │
     │ · orders 留痕    │   │   （4 重防白嫖验签 + 幂等）   │
     │ · purchase_costs │   │ · api.php?act=order 主动兜底 │
     │ · settings 热配置│   └─────────────────────────────┘
     └──────────────────┘
```

### 免注册扫码自动发货流程
1. **买前强制勾选**：买家在现货页点击下单前必须勾选条款确认框，后端落库记录 `agreed_at`、`agree_text`、`client_ip`、`client_ua`（未勾选直接拒单）。
2. **扫码付款**：后端调用 `pay.xioz.cn` 的 `/xpay/epay/mapi.php` 生成支付宝经营码并返回本站 `BT` 订单号。
3. **4 重验签 + 主动查单兜底**：付款后平台异步回调 `/api/pay/epay/notify`（校验 `TRADE_SUCCESS`、MD5 签名、订单金额一致、订单幂等），同时前端轮询触发 `/xpay/epay/api.php?act=order` 主动兜底，在 SQLite 事务内原子扣减加密库存并绑定订单，2～5 秒自动弹出账号。
4. **随时复查与复制打点**：买家可凭 `BT` 订单号随时在「提货」入口复查账号；点击「一键复制」时静默记录 `first_copy_at`、`copy_count`、`copy_ip`。
5. **多图申诉举证**：如遇恶意投诉，在后台「02 订单」一键生成白底黑字 3 张脱敏凭证图（买前同意 / 订单核对 / 交付时间轴）与申诉说明话术。

> 支付接口参数、MD5 签名算法、商品 `name` 风控规范与举证细节见 [支付对接.md](经验文档/支付对接.md)。

---

## 3. 前端：5 页整屏舞台

原生 HTML / CSS / JS + 本地 GSAP 实现，无构建步骤，零第三方统计脚本：
- **进场闸门**：锁定整屏并隐藏顶栏，确认前置免责后劈开封条进入舞台。
- **5 页整屏舞台**（`data-slide="0"` ~ `4`）：
  1. `01 首屏`：`dither` WebGL 着色器（Bayer 4×4 有序抖动暗红波浪 + 鼠标有机聚光）。
  2. `02 免责宣言`：内部垂直滚动视差页 + `blinds` 2D Canvas 长虹玻璃光栅百叶。
  3. `03 交易条款`：硬边框编号条款 + `microslats` WebGL 微栅纹理。
  4. `04 现货清单`：磨砂卡片网格、余量徽标、扫码下单、提货复查与缺货登记 + `gridvault` WebGL 柱面光影。
  5. `05 终章`：`finaleMatrix` 2D Canvas 乱码矩阵斜向锁死为高密度纯白 `×` 墙。
- **站内教程弹窗（`#guideModal`）**：内置「下单与发货」和「Google 账号防风控使用教程」双模式。

> 修改页面翻页、视差或着色器前请先读 [前端架构与动效.md](经验文档/前端架构与动效.md)。

---

## 4. 店主后台（`/admin`）

`server/admin/` 与买家站完全隔离，单密码登录（HttpOnly Cookie 保持 30 天，PBKDF2-HMAC-SHA256 加盐哈希落库；忘记密码可在 `server/.env` 设 `ADMIN_PASSWORD` 应急覆盖）：

| 页面 | 功能 |
|---|---|
| **01 概览** | 今日 / 近 7 天 / 累计切换，收入 / 成本 / 净利润大数、可售库存与待付状态条、进货成本登记 |
| **02 订单** | 扫码订单列表、主动查单同步、人工补单发货、查看绑定账号原文、一键打开 3 图《申诉举证套件》、导出 `.xlsx` |
| **03 工作台** | 渠道双网址管理、卡密池、账号加工与一键铺货入库 |
| **04 仓库** | 商品上下架 / 调价、补货与人工出货分窗管理（原样 AES-GCM 加密，不切分不清洗）、导出全仓 `.xlsx` |
| **05 设置** | `pay.xioz.cn` 网关与 PID/KEY、公网回调域名、商户信息、中性支付商品名、协议文案、连通性测试、改密、危险区 `RESET` |

> 库存状态保护与表级回退说明见 [后台与上架.md](经验文档/后台与上架.md)。

---

## 5. 树莓派正式服与同步发版

- **测试服 vs 正式服**：本机（`DEV=1`）专用于开发测试；树莓派（`DEV=0`，Tailscale SSH 别名 `ygelonpi`，目录 `~/BlameThem.shop`）为唯一真实数据源，由 `blamethem.service` 常驻托管，经 `cloudflared.service`（Cloudflare Tunnel）对外提供 `https://blamethem.shop` 访问。
- **代码同步方式（GitHub `origin/main` 拉取）**：
  ```bash
  # 在本机 main 分支 commit 后执行（加 --push 会自动先 push 再同步）
  ./server/sync-prod.sh --push
  ```
  `sync-prod.sh` 通过 SSH 调用树莓派上的 `server/deploy-pi.sh`，自动完成：`git pull --ff-only origin main` → 仅 `requirements.txt` 变化时更新 `.venv` → `sqlite3.backup()` 热备 `shop.db`（留最近 10 份）→ 重启 `blamethem` 服务 → `/api/skus` 健康检查。全程**不覆盖**正式服数据库、密钥与 `.env`。

> 完整开发 SOP、Cloudflare Tunnel 路由配置、日志排查与代码/数据库回退规程见 [开发与部署运维.md](经验文档/开发与部署运维.md)。

---

## 6. 宣发视频工程（`video/`）

基于 Remotion（`1080×1920` 竖屏、`60fps`）+ MiMo-v2.5-TTS 配音 + 纯 Python 合成同步音效，已沉淀多批 9～16 秒抖音短片与配套文案：

```bash
cd video
npm run studio        # 本地浏览器实时预览
npm run render:v10    # 按需渲染单条成片（成片输出到 video/out/，不入库）
```

> 制作规范、语音驱动时间轴、抖音安全区与敏感词红线见 [宣发视频制作.md](经验文档/宣发视频制作.md)，全套发布标题与置顶话术见 [抖音文案.md](video/抖音文案.md)。

---

## 7. 环境变量一览（`server/.env`）

| 变量 | 说明 |
|---|---|
| `PORT` | 监听端口（默认 `8000`，本地 `run.sh` 遇占用自动顺延） |
| `DEV` | 运行模式，正式服必须为 `0`，本机开发为 `1` |
| `ADMIN_PASSWORD` | 选填；应急覆盖后台登录密码，留空则使用库内自设密码 |
| `EPAY_GATEWAY` | 码支付网关地址（默认 `https://pay.xioz.cn`） |
| `EPAY_PID` / `EPAY_KEY` | 商户 ID 与商户密钥（**严禁入库或写入文档**） |
| `SITE_ORIGIN` | 公网回调根地址（如 `https://blamethem.shop`，末尾不带 `/`） |
| `MASTER_KEY` | 选填；多机共用时填 `server/.master.key` 固定值，单机留空自动生成 |
