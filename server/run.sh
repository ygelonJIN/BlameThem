#!/usr/bin/env bash
# 虚拟账号自动发货 —— 自愈式启动器
# 用法：./run.sh            默认 8000，被占就顺延
#       PORT=8010 ./run.sh  指定端口
# 首次或 venv 损坏时会自动重建、自动装依赖，不需要手动 activate。
set -uo pipefail

cd "$(dirname "$0")" || exit 1

VENV=".venv"
PY_BOOTSTRAP="${PY_BOOTSTRAP:-$HOME/.local/bin/python3.11}"

log()  { printf '\033[36m[run]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[run]\033[0m %s\n' "$*"; }
die()  { printf '\033[31m[run]\033[0m %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- 1. 解释器
# 优先用稳定的绝对路径；都不在就退到 PATH 里的 python3
if [[ ! -x "$PY_BOOTSTRAP" ]]; then
  for c in /opt/homebrew/opt/python@3.12/bin/python3.12 /usr/bin/python3 "$(command -v python3 2>/dev/null)"; do
    [[ -n "${c:-}" && -x "$c" ]] && { PY_BOOTSTRAP="$c"; break; }
  done
fi
[[ -x "${PY_BOOTSTRAP:-}" ]] || die "找不到可用的 python3（建议装 python3.11）"

# ---------------------------------------------------------------- 2. 依赖自检
# venv 不是搬动/拷贝就能用的：activate 和脚本 shebang 里写死了绝对路径。
# 所以这里不判断"文件在不在"，而是真跑一次 import，坏了就重建。
venv_ok() {
  [[ -x "$VENV/bin/python" ]] || return 1
  "$VENV/bin/python" -c 'import fastapi, uvicorn, cryptography' >/dev/null 2>&1
}

if ! venv_ok; then
  log "虚拟环境缺失或已损坏 → 重建（$("$PY_BOOTSTRAP" -V 2>&1)）"
  rm -rf "$VENV"
  "$PY_BOOTSTRAP" -m venv "$VENV" || die "创建 venv 失败"
  "$VENV/bin/python" -m pip install -q -U pip || die "升级 pip 失败"
  "$VENV/bin/python" -m pip install -q -r requirements.txt || die "安装依赖失败"
  venv_ok || die "依赖装完仍无法 import，看上面 pip 输出"
  log "依赖就绪"
fi

# ---------------------------------------------------------------- 3. .env
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
  log "已加载 .env"
fi

log "收款模式：电子卡充余额 + 余额秒买（核验模式在 /admin 设置页热切换）"

if [[ -n "${MASTER_KEY:-}" ]]; then
  warn "检测到环境变量 MASTER_KEY，它会覆盖 .master.key —— 换过值就等于换库，旧库存全解不开"
fi

# ---------------------------------------------------------------- 4. 端口
port_free() {
  local p="$1"
  "$VENV/bin/python" - "$p" <<'PY' 2>/dev/null
import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
try:
    s.bind(("0.0.0.0", int(sys.argv[1])))
except OSError:
    sys.exit(1)
finally:
    s.close()
PY
}

PORT="${PORT:-8000}"
if ! port_free "$PORT"; then
  base="$PORT"
  for i in $(seq 1 30); do
    PORT=$((base + i))
    port_free "$PORT" && break
  done
  warn "$base 已被占用（多半是别的项目），改用 $PORT"
fi

# ---------------------------------------------------------------- 5. 启动
export PORT
log "启动：http://127.0.0.1:$PORT"
if [[ "${DEV:-1}" == "1" ]]; then
  export DEV=1
  exec "$VENV/bin/uvicorn" app:app --host 0.0.0.0 --port "$PORT" --reload --reload-include "*.py"
else
  export DEV=0
  exec "$VENV/bin/python" app.py
fi
