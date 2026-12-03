#!/usr/bin/env bash
# 根目录快捷入口 —— 从任何目录都能起服务
#   ./run.sh             默认端口（8000 被占自动顺延）
#   PORT=8010 ./run.sh   指定端口
# 真正的逻辑都在 server/run.sh：自愈 venv、装依赖、加载 .env、挑空闲端口。
set -uo pipefail
cd "$(dirname "$0")" || exit 1
exec ./server/run.sh "$@"
