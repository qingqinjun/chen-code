#!/usr/bin/env bash
# 启动本地 LLaVA 视觉服务（llama-server + --mmproj，OpenAI 兼容 /v1），供 vision_describe 使用
# 用法：
#   bash start-llava.sh <llava模型.gguf> <mmproj.gguf> [端口，默认 8081]
# 环境变量：
#   LLAMA_SERVER        指定 llama-server 可执行文件
#   LLAVA_HOST          监听地址（默认 127.0.0.1）
#   LLAVA_PORT          端口（默认 8081）
#   LLAVA_ALIAS         模型别名（默认 llava，/vision 里模型名填这个）
#   LLAVA_THREADS       线程数（默认 6）
#   LLAVA_CTX           上下文长度（默认 4096）
#   LLAVA_LOG           日志文件（默认 /tmp/llava-server.log）
#   LLAVA_PIDFILE       PID 文件（默认 /tmp/llava-server.pid）
#   LLAVA_EXTRA_ARGS    额外传给 llama-server 的参数（空格分隔）
# 启动后到 chen / chen code 里运行 /vision 选择“设置本地 LLaVA”，URL 填 http://127.0.0.1:<端口>/v1，模型填别名（默认 llava）。
set -euo pipefail

if [ "$#" -lt 2 ] || [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  echo "用法: bash start-llava.sh <llava模型.gguf> <mmproj.gguf> [端口，默认 8081]"
  echo "  mmproj 是 LLaVA 的多模态投影文件（*mmproj*.gguf），必须与主模型配套。"
  echo "  启动后运行 /vision → 设置本地 LLaVA；URL 填 http://127.0.0.1:<端口>/v1，模型名填别名（默认 llava）。"
  echo "  停止: kill \$(cat \${LLAVA_PIDFILE:-/tmp/llava-server.pid})"
  exit 0
fi

MODEL="$1"
MMPROJ="$2"
PORT="${3:-${LLAVA_PORT:-8081}}"
HOST="${LLAVA_HOST:-127.0.0.1}"
ALIAS="${LLAVA_ALIAS:-llava}"
THREADS="${LLAVA_THREADS:-${CHEN_THREADS:-6}}"
CTX="${LLAVA_CTX:-4096}"
LOG="${LLAVA_LOG:-/tmp/llava-server.log}"
PIDFILE="${LLAVA_PIDFILE:-/tmp/llava-server.pid}"

[ -f "$MODEL" ] || { echo "找不到 LLaVA 模型文件: $MODEL" >&2; exit 1; }
[ -f "$MMPROJ" ] || { echo "找不到 mmproj 文件: $MMPROJ" >&2; exit 1; }

SERVER="${LLAMA_SERVER:-}"
if [ -z "$SERVER" ]; then
  for cand in \
    "/root/.cache/chen-llama/llama-server" \
    "/root/.cache/chen-tools/llama.cpp/llama-server" \
    "/storage/emulated/0/AI模型/03_工具/llama.cpp/llama-server" \
    "$(command -v llama-server 2>/dev/null || true)"; do
    if [ -n "$cand" ] && [ -f "$cand" ] && [ -x "$cand" ]; then SERVER="$cand"; break; fi
  done
fi
if [ -z "$SERVER" ] || [ ! -x "$SERVER" ]; then
  echo "找不到可执行的 llama-server；请设置 LLAMA_SERVER=/path/to/llama-server" >&2
  exit 1
fi

# 已在运行则提示，不重复起
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE" 2>/dev/null || echo 0)" 2>/dev/null; then
  echo "已有 LLaVA llama-server 在运行 (PID $(cat "$PIDFILE"))；如需重启请先 kill $(cat "$PIDFILE")"
  exit 0
fi

echo "启动 LLaVA 服务:"
echo "  模型: $MODEL"
echo "  mmproj: $MMPROJ"
echo "  地址: http://${HOST}:${PORT}/v1  (别名: ${ALIAS})"
echo "  日志: $LOG"

# shellcheck disable=SC2086
nohup "$SERVER" \
  -m "$MODEL" \
  --mmproj "$MMPROJ" \
  --alias "$ALIAS" \
  --host "$HOST" --port "$PORT" \
  --ctx-size "$CTX" \
  --threads "$THREADS" --threads-batch "$THREADS" \
  ${LLAVA_EXTRA_ARGS:-} \
  > "$LOG" 2>&1 &
PID=$!
echo "$PID" > "$PIDFILE"

for i in $(seq 1 90); do
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "llama-server 已退出，日志末尾：" >&2
    tail -n 30 "$LOG" >&2 || true
    exit 1
  fi
  if curl -fsS --max-time 2 "http://${HOST}:${PORT}/health" >/dev/null 2>&1; then
    echo "已启动 (PID $PID)。"
    echo "下一步：在 chen / chen code 中运行 /vision → 选择“设置本地 LLaVA”"
    echo "  URL: http://${HOST}:${PORT}/v1  模型: ${ALIAS}"
    echo "停止: kill $PID"
    exit 0
  fi
  sleep 1
done
echo "等待服务就绪超时（90 秒）；看日志: $LOG" >&2
tail -n 20 "$LOG" >&2 || true
exit 1
