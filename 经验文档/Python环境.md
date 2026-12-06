# Python 运行环境

## 什么时候读
建或重建 venv、`activate` 报错、`python: command not found`、启动服务、改 `run.sh`、动 `.master.key`、迁移到树莓派或其他机器、执行「同步正式服」、排查树莓派 `systemd` 服务或回退线上库之前。

## venv 不能拷、不能搬
### 现象
`source .venv/bin/activate` 不报错，但紧接着 `python: command not found`；`.venv/bin/pip` 报 `bad interpreter`。

### 原因
venv 创建时把绝对路径写死在两处：`bin/activate` 里的 `VIRTUAL_ENV=`，和 `bin/` 下脚本的 shebang。
目录一换，PATH 前段指向一个不存在的路径，而 `source` 本身不校验目标是否存在。

### 怎么办
删掉 `.venv` 重建，不要手改 `activate`：
`cd server && rm -rf .venv && ./run.sh`

### 回退
`.venv` 里只有依赖，没有数据，重建即可。真数据只有 `shop.db` 和 `.master.key`，删 venv 不碰它们。

## run.sh 的职责边界
只做四件事：`import` 自检（失败则重建 `.venv`）、首次建环境并装 `requirements.txt`、读 `.env`、端口被占则顺延。
不再往里加功能。

## 主密钥与库存加密
### 是什么
`server/.master.key`：32 字节 base64，AES-GCM 加密库存用的主密钥，首次启动自动生成。

### 唯一规则
程序里环境变量 `MASTER_KEY` 优先于该文件。用随机值 `export` 它，等于每次启动换一把锁，
已加密落库的库存全部解不开。只让程序自己生成、然后离线备份这个文件；
要多机共用，把文件里的固定值写进 `.env`。

### 回退
文件丢了，历史库存不可恢复，只能清库重新灌。

## 端口
8000 常被同机其他项目占着（独立守护进程拉起的 uvicorn）。`run.sh` 会自动顺延，
实际端口以启动输出为准，不要凭记忆敲 URL。

## 迁移后端到树莓派或新机器（防丢库存）

### 步骤
1. 在原机器上先停掉后端服务（避免 SQLite WAL 缓存未落盘）。
2. 在新机器 `git clone` 仓库。
3. 把原机器 `server/` 下的运行期文件手动拷到新机器的 `server/`：
   - **必拷（成对缺一不可）**：`shop.db`、`.master.key`（若停机前有 `shop.db-wal` / `shop.db-shm` 一并拷走或先停机让 WAL 合并）。
   - **建议拷**：`.env`（正式对外时确认 `DEV=0`）。
   - **不要拷**：`.venv/`（路径与架构绑定，新机器跑 `./run.sh` 自动重建）。
4. 在新机器执行 `cd server && ./run.sh`，登录 `/admin` 抽查一条 `available` 库存点「原文」能正常解密，确认迁移成功。

### 坑
- `shop.db` 和 `.master.key` 都不入 Git；只 `git clone` 启动会生成空库和新密钥。
- 只拷 `shop.db` 漏拷 `.master.key`，已有库存虽然在库里，但会全部解不开（不可恢复）。

### 回退
新机器验证完库存能正常解密前，不要删原机器上的 `shop.db` 和 `.master.key`。

## 树莓派正式服与「同步正式服」规程

### 架构分工（测试服 vs 正式服）
- **本机（测试服，`DEV=1`）**：日常改代码、改表结构、本地测试用；本机 `shop.db` 为测试沙盒，**不反向同步**到树莓派。
- **树莓派（正式服，`DEV=0`，Tailscale SSH 别名 `ygelonpi`，目录 `~/BlameThem.shop`）**：唯一真实数据源。正式上架、调价、灌库存、处理订单统一在树莓派 `/admin` 操作。
- **常驻托管**：`/etc/systemd/system/blamethem.service`（开机自启、崩溃 3 秒自拉、读 `server/.env`、监听 `PORT=8000`）。
- **公网入口**：通过 Cloudflare Tunnel（`cloudflared` CLI 本地配置模式，免激活 Zero Trust、免绑卡）把 `blamethem.shop` 与 `www.blamethem.shop` 转发到树莓派 `http://127.0.0.1:8000`；配置位于树莓派 `/etc/cloudflared/config.yml`，已装为 `cloudflared.service` 开机自启。
  - 查看隧道状态：`ssh ygelonpi 'sudo systemctl status cloudflared --no-pager'`
  - 新增子域名路由：`ssh ygelonpi 'cloudflared tunnel route dns ygelonpi <子域名>'`，并在 `/etc/cloudflared/config.yml` 补一条 `ingress` 后 `sudo systemctl restart cloudflared`。

### 手动同步正式服（平时绝不自动触发）
仅当用户明确要求「同步正式服」时执行：
1. 确认本机 `main` 分支工作区干净并已推送到 `origin/main`（或传 `--push`）。
2. 在本机仓库根目录运行：`./server/sync-prod.sh`（需要连带推送则加 `--push`）。
3. 该脚本通过 `ssh ygelonpi` 调用树莓派上的 `server/deploy-pi.sh`，自动完成：
   - 校验树莓派工作区干净并 `git pull --ff-only origin main`；
   - 仅在 `requirements.txt` 哈希变化时更新 `.venv` 依赖；
   - 重启前用 Python `sqlite3.Connection.backup()` 热备 `shop.db` 到 `server/backups/shop-YYYYMMDD-HHMMSS.db`（自动保留最近 10 份，不入 Git）；
   - `sudo systemctl restart blamethem` 并请求 `http://127.0.0.1:8000/api/skus` 做健康检查。

### 表结构变更铁律
- 新表写进 `app.py` 的 `SCHEMA`（`CREATE TABLE IF NOT EXISTS`），新列/迁移写进 `migrate()`（幂等执行），严禁手工连树莓派改表。重启服务时自动升级表结构，不丢历史数据。

### 坑
- `sync-prod.sh` 只同步 Git 代码，**绝不覆盖**树莓派的 `shop.db`、`.master.key`、`.env`。
- 树莓派 Debian 64 位（Python 3.13）默认 pip 源含 `piwheels.org` 可能较慢，所以 `deploy-pi.sh` 仅在 `requirements.txt` 变化时才跑 `pip install`。

### 回退（代码或数据库异常）
1. 查日志：`ssh ygelonpi 'sudo journalctl -u blamethem -n 40 --no-pager'`
2. 回退代码：`ssh ygelonpi 'cd ~/BlameThem.shop && git reset --hard <上一稳定提交> && sudo systemctl restart blamethem'`
3. 回退数据库（如需）：先停服务 `sudo systemctl stop blamethem`，将 `server/backups/shop-<时间戳>.db` 拷回 `server/shop.db`（并删旧 `shop.db-wal` / `shop.db-shm`），再启动 `sudo systemctl start blamethem`。
