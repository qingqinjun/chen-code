#!/usr/bin/env bash
# 尘 code — 公有文件夹启动脚本（当前 Ubuntu/proot 部署）
# 位置: /storage/emulated/0/AI模型/06_模型/尘-基座试用/chen-code.sh
# 用法: chen code [参数...] 或 chen-code [参数...]
# 私有入口 /usr/local/bin/chen-code 仅两行转发到此文件；改启动路径只需改这里。
set -euo pipefail

BASE="/storage/emulated/0/AI模型"
RUNTIME_DIR="$BASE/06_模型/尘-基座试用"
CODE_SCRIPT="$RUNTIME_DIR/chen_code.py"
PYTHON_BIN="${CHEN_CODE_PYTHON:-}"
if [ -z "$PYTHON_BIN" ]; then
  if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="$(command -v python3)"
  elif [ -x /usr/bin/python3 ]; then
    PYTHON_BIN="/usr/bin/python3"
  else
    PYTHON_BIN="python3"
  fi
fi

exec "$PYTHON_BIN" "$CODE_SCRIPT" "$@"
