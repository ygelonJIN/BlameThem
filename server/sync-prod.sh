#!/usr/bin/env bash
# 本机手动触发“同步正式服”脚本（平时绝不自动运行）
# 用法：
#   ./server/sync-prod.sh          # 检查本机已推送后，通知树莓派拉取并重启
#   ./server/sync-prod.sh --push   # 先 git push origin main，再通知树莓派拉取并重启
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROD_HOST="${PROD_HOST:-ygelonpi}"
PROD_DIR="${PROD_DIR:-~/BlameThem.shop}"
AUTO_PUSH=0

if [[ "${1:-}" == "--push" ]]; then
  AUTO_PUSH=1
fi

log() { printf '\033[36m[sync-prod]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[sync-prod]\033[0m %s\n' "$*" >&2; exit 1; }

cd "$REPO_DIR"

# 1. 仅允许从 main 分支发布
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[[ "$BRANCH" == "main" ]] || die "当前分支为 ${BRANCH}，仅允许从 main 分支同步正式服。"

# 2. 检查工作区是否有未提交改动
if [[ -n "$(git status --porcelain)" ]]; then
  git status -sb >&2
  die "本机有未提交改动，请先 commit（或确认无需发布）后再同步正式服。"
fi

# 3. 检查本地与远端 main 是否已同步
git fetch origin main
LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse origin/main)"

if [[ "$LOCAL_SHA" != "$REMOTE_SHA" ]]; then
  if [[ "$AUTO_PUSH" == "1" ]]; then
    log "推送 main 到 origin..."
    git push origin main
  else
    die "本机 main 与 origin/main 不一致。请先 git push origin main，或使用 ./server/sync-prod.sh --push"
  fi
fi

# 4. 通知树莓派拉取最新代码并重启（只传代码，不传库和密钥）
log "连接正式服（${PROD_HOST}）执行发布..."
ssh -o BatchMode=yes -o ConnectTimeout=10 "$PROD_HOST" "bash ${PROD_DIR}/server/deploy-pi.sh"
log "正式服同步完成。"
