# BlameThem.shop 工作区

## 读取规则
- 动 `server/`、装依赖、改运行方式、碰 `.master.key` 之前，先读 `经验文档/Python环境.md`。
- 动 `web/` 里的翻页、视差动效或 WebGL/Canvas 背景之前，先读 `经验文档/前端架构与动效.md`。
- 判断不了属于哪个领域，就把 `经验文档/` 全读一遍。

## 是什么
虚拟账号自动发货项目：`web/` 静态页 + `server/` FastAPI 单文件后端（SQLite + AES-GCM + TRC20 轮询）。
个人自有仓库，远端：`https://github.com/ygelonJIN/BlameThem.git`。`AGENTS.md` 和 `经验文档/` 随仓库一起提交，换电脑可带走。
目录在移动硬盘上，**路径含空格**，命令行里一律加引号。

## 目录
- `server/` —— 后端：`app.py`、`admin.html`（后台单页）、`requirements.txt`、`run.sh`、`.env.example`（运行期生成的 `.env`、`.master.key`、`.admin.token`、`shop.db`、`.venv/` 不入库）
- `web/` —— 前端静态页（5 页整屏舞台 + WebGL/Canvas 背景），由 server 直接托管
- `经验文档/` —— 领域经验，一个领域一篇
- `不推送/` —— 私人文件放这里，永远不提交

## 经验索引
- `经验文档/Python环境.md`
  - 什么时候读：建或重建 venv、`activate` 报错、`python: command not found`、启动服务、改 `run.sh`、动 `.master.key`
  - 包含什么：venv 为什么不能搬、`run.sh` 的职责边界、主密钥和库存加密的关系、端口占用
  - 不用读：只改 `web/` 里的 HTML/CSS/JS 时
- `经验文档/后台与上架.md`
  - 什么时候读：要上架/改价/灌库存、`/admin` 打不开、后台令牌丢了、库存导入条数不对、补发或取消订单之前
  - 包含什么：后台令牌优先级、库存批量导入的分隔符规则与坑、每个后台动作改哪些表（回退用）、后台与 `DEV` 开关的关系
  - 不用读：只想看买家站页面或改后端链上轮询逻辑时
- `经验文档/前端架构与动效.md`
  - 什么时候读：改 `web/` 的整屏翻页、第 2 页滚动视差、WebGL/Canvas 背景、现货页二次滑动、终章白色 `×` 矩阵或宣发录屏页 `promo.html`
  - 包含什么：5 页索引映射、WebGL 与 2D Canvas 背景分工、第 2 页防遮挡与反向翻页高亮踩坑、`promo.html` 宣发页画幅与改文案要点
  - 不用读：只改 `server/` 后端逻辑或部署环境时

## 禁止
- 禁止将 `server/.admin.token` 纳入提交。
- 禁止将 `server/.master.key`、`server/.env`、`server/shop.db`、`server/.venv/`、`不推送/` 纳入提交。
- 任何情况下不把密码、私钥、收款密钥或客户隐私写入代码与文档。
