# Python 运行环境

## 什么时候读
建或重建 venv、`activate` 报错、`python: command not found`、启动本地服务、改 `run.sh`、动 `.master.key`，或整体迁移后端到新机器之前。
（树莓派正式服、`systemd`、`cloudflared` 隧道与「同步正式服」发版/回退见 `经验文档/开发与部署运维.md`。）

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
