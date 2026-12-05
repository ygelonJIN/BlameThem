#!/usr/bin/env bash
# 树莓派正式服发版脚本（仅由手动触发或 server/sync-prod.sh 经 SSH 调用）
# 职责：拉取最新 main 代码 → 仅在依赖变更时安装依赖 → 热备 shop.db → 重启 systemd 服务 → 健康检查
# 铁律：绝不覆盖 shop.db / .master.key / .env
set -euo pipefail

SERVER_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SERVER_DIR/.." && pwd)"
SERVICE_NAME="${SERVICE_NAME:-blamethem}"
BACKUP_DIR="$SERVER_DIR/backups"
KEEP_BACKUPS="${KEEP_BACKUPS:-10}"

log()  { printf '\033[36m[deploy-pi]\033[0m %s\n' "$*"; }
die()  { printf '\033[31m[deploy-pi]\033[0m %s\n' "$*" >&2; exit 1; }

cd "$REPO_DIR"

# 1. 确认工作区干净，避免树莓派侧出现冲突
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  die "树莓派工作区存在已跟踪文件的本地改动，已中止发布。请先排查 git status。"
fi

REQ_FILE="$SERVER_DIR/requirements.txt"
OLD_REQ_SHA="$(sha256sum "$REQ_FILE" | awk '{print $1}')"
OLD_HEAD="$(git rev-parse --short HEAD)"

# 2. 拉取最新代码（仅 fast-forward）
log "拉取 origin/main..."
git fetch origin main
git pull --ff-only origin main
NEW_HEAD="$(git rev-parse --short HEAD)"
log "代码版本：${OLD_HEAD} -> ${NEW_HEAD}"

# 3. 依赖变化时才更新 .venv
NEW_REQ_SHA="$(sha256sum "$REQ_FILE" | awk '{print $1}')"
if [[ ! -x "$SERVER_DIR/.venv/bin/python" ]]; then
  log "未检测到 .venv，开始重建..."
  python3 -m venv "$SERVER_DIR/.venv"
  "$SERVER_DIR/.venv/bin/python" -m pip install -r "$REQ_FILE"
elif [[ "$OLD_REQ_SHA" != "$NEW_REQ_SHA" ]]; then
  log "检测到 requirements.txt 变更，更新依赖..."
  "$SERVER_DIR/.venv/bin/python" -m pip install -r "$REQ_FILE"
else
  log "requirements.txt 无变化，跳过依赖安装"
fi

# 4. 重启前热备 shop.db（自动合并 WAL，保留最近 N 份）
if [[ -f "$SERVER_DIR/shop.db" ]]; then
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  TS="$(date +%Y%m%d-%H%M%S)"
  BK_FILE="$BACKUP_DIR/shop-${TS}.db"
  "$SERVER_DIR/.venv/bin/python" - "$SERVER_DIR/shop.db" "$BK_FILE" <<'PY'
import sqlite3, sys
src = sqlite3.connect(sys.argv[1])
dst = sqlite3.connect(sys.argv[2])
with dst:
    src.backup(dst)
dst.close()
src.close()
PY
  chmod 600 "$BK_FILE"
  log "已热备数据库：$(basename "$BK_FILE")"
  # 清理超出保留份数的旧备份
  ls -1t "$BACKUP_DIR"/shop-*.db 2>/dev/null | tail -n +"$((KEEP_BACKUPS + 1))" | xargs -r rm -f
fi

# 5. 重启服务并做健康检查
PORT=8000
if [[ -f "$SERVER_DIR/.env" ]]; then
  ENV_PORT="$(grep -E '^PORT=' "$SERVER_DIR/.env" | tail -n 1 | cut -d= -f2- | tr -d '[:space:]')"
  [[ -n "${ENV_PORT:-}" ]] && PORT="$ENV_PORT"
fi

log "重启服务：${SERVICE_NAME}..."
sudo systemctl restart "$SERVICE_NAME"

for _ in $(seq 1 15); do
  if curl -sf "http://127.0.0.1:${PORT}/api/skus" >/dev/null 2>&1; then
    log "健康检查通过（127.0.0.1:${PORT}，版本 ${NEW_HEAD}）"
    exit 0
  fi
  sleep 1
done

printf '\033[31m[deploy-pi]\033[0m 健康检查失败，最近日志：\n' >&2
sudo journalctl -u "$SERVICE_NAME" -n 25 --no-pager >&2 || true
exit 1
