#!/bin/bash
# 停止本地 尘 服务（含视觉桥接代理）
MD="/storage/emulated/0/AI模型/06_模型/尘-基座试用/"

kill_one() {
  local name="$1" pidfile="$2" pattern="$3"
  if [ ! -f "$pidfile" ]; then
    return 0
  fi
  local pid
  pid="$(cat "$pidfile" 2>/dev/null || true)"
  if [ -n "$pid" ] && [ -d "/proc/$pid" ] && grep -qa "$pattern" "/proc/$pid/cmdline" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for i in $(seq 1 20); do [ -d "/proc/$pid" ] || break; sleep 0.5; done
    if [ -d "/proc/$pid" ]; then kill -9 "$pid" 2>/dev/null || true; fi
    echo "已停止$name PID $pid"
  else
    echo "$name 进程 ${pid:-?} 不在运行（或已不是目标进程）"
  fi
  rm -f "$pidfile"
}

# 先停视觉桥接代理，再停 llama-server
kill_one "视觉桥接代理" "$MD/vision-proxy.pid" "vision_proxy"
kill_one "llama-server" "$MD/llama-server.pid" "llama-server"
