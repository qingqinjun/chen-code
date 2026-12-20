#!/usr/bin/env bash
# 尘 (Chen) — 公有文件夹启动脚本（当前 Ubuntu/proot 部署）
# 位置: /storage/emulated/0/AI模型/06_模型/尘-基座试用/chen.sh
# 用法: chen [Pi 参数...]
# 说明: 确保 llama-server 在运行，显示信息面板，然后在终端进入 Pi 对话界面。
#       私有入口 /usr/local/bin/chen 仅两行转发到此文件；改启动路径只需改这里和 start.sh。
set -euo pipefail

BASE="/storage/emulated/0/AI模型"
RUNTIME_DIR="$BASE/06_模型/尘-基座试用"
START="$RUNTIME_DIR/start.sh"
CODE_LAUNCHER="$RUNTIME_DIR/chen-code.sh"
PULL_SCRIPT="${CHEN_PULL_SCRIPT:-$RUNTIME_DIR/pull-model.sh}"
STOP_SCRIPT="$RUNTIME_DIR/stop.sh"
PI="/root/.cache/chen-tools/pi/node_modules/.bin/pi"
PORT="${CHEN_PORT:-8080}"
LOG="${CHEN_LOG:-/tmp/chen-start.log}"
export PATH="/usr/local/bin:/root/.cache/chen-tools/pi/node_modules/.bin:${PATH}"
CFG_DIR="/root/.config/chen"
KEYS_FILE="$CFG_DIR/api-keys.txt"
URL_CFG="$CFG_DIR/url.json"
THINKING=""

# URL 后缀（随机 8 位字母数字）：读取或生成；与 start.sh 共用 url.json
ensure_suffix() {
  CHEN_URL_CFG="$URL_CFG" node -e '
    const fs=require("fs"),crypto=require("crypto");
    const p=process.env.CHEN_URL_CFG; let d={};
    try{d=JSON.parse(fs.readFileSync(p,"utf8"));}catch(e){}
    const ok=/^[A-Za-z0-9]{8}$/.test(d.suffix||"");
    if(!ok){
      const a="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
      let s=""; const b=crypto.randomBytes(8);
      for(let i=0;i<8;i++) s+=a[b[i]%a.length];
      d.suffix=s;
      fs.mkdirSync(require("path").dirname(p),{recursive:true});
      const t=p+".tmp~";
      fs.writeFileSync(t,JSON.stringify(d,null,2)+"\n"); fs.chmodSync(t,0o600); fs.renameSync(t,p);
    }
    process.stdout.write(d.suffix);
  '
}
get_public_base() {
  CHEN_URL_CFG="$URL_CFG" node -e '
    const fs=require("fs");try{const d=JSON.parse(fs.readFileSync(process.env.CHEN_URL_CFG,"utf8"));process.stdout.write(d.public_base||"")}catch(e){}
  '
}
url_reset() {
  CHEN_URL_CFG="$URL_CFG" node -e '
    const fs=require("fs"),crypto=require("crypto"),path=require("path");
    const p=process.env.CHEN_URL_CFG; let d={};
    try{d=JSON.parse(fs.readFileSync(p,"utf8"));}catch(e){}
    const a="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let s=""; const b=crypto.randomBytes(8);
    for(let i=0;i<8;i++) s+=a[b[i]%a.length];
    d.suffix=s; fs.mkdirSync(path.dirname(p),{recursive:true});
    const t=p+".tmp~"; fs.writeFileSync(t,JSON.stringify(d,null,2)+"\n"); fs.chmodSync(t,0o600); fs.renameSync(t,p);
    process.stdout.write(s);
  '
}
print_url() {
  local suffix pub scheme
  suffix="$(ensure_suffix)"
  pub="$(get_public_base)"
  scheme="$(get_scheme)"
  echo "  URL: $scheme://127.0.0.1:${PORT}/${suffix}   (OpenAI: /${suffix}/v1, 网页: /${suffix})"
  if [ -n "$pub" ]; then
    echo "  公网 URL: ${pub%/}/${suffix}   (OpenAI: ${pub%/}/${suffix}/v1)"
  fi
}
get_scheme() { local d=/root/.config/chen/tls; if [ -f "$d/key.pem" ] && [ -f "$d/cert.pem" ]; then echo https; else echo http; fi; }
health_ok() { local suffix scheme key; suffix="$(ensure_suffix)"; scheme="$(get_scheme)"; key="$(head -n 1 "$CFG_DIR/api-keys.bare.txt" 2>/dev/null || true)"; if [ -n "$key" ]; then curl -fsSk --max-time 2 -H "Authorization: Bearer $key" "$scheme://127.0.0.1:${PORT}/${suffix}/health" 2>/dev/null | grep -q '"ok"'; else curl -fsSk --max-time 2 "$scheme://127.0.0.1:${PORT}/${suffix}/health" 2>/dev/null | grep -q '"ok"'; fi; }
kill_key() {
  local name="$1"
  [ -n "$name" ] || { echo "用法: chen --kill-key <名字>"; return 2; }
  [ -s "$KEYS_FILE" ] || { echo "没有 API key 文件"; return 1; }
  awk -v n="$name" '$1 != n' "$KEYS_FILE" > "$KEYS_FILE.tmp" || true
  if cmp -s "$KEYS_FILE" "$KEYS_FILE.tmp" 2>/dev/null; then echo "没有名为「$name」的 key"; rm -f "$KEYS_FILE.tmp"; return 1; fi
  mv "$KEYS_FILE.tmp" "$KEYS_FILE"; chmod 600 "$KEYS_FILE" 2>/dev/null || true
  awk 'NF>=2 {print $2}' "$KEYS_FILE" > "$CFG_DIR/api-keys.bare.txt" 2>/dev/null || true
  echo "已清除 API key「$name」（重启 chen 后生效）"
}

while [ $# -gt 0 ]; do
  case "$1" in
    # CHEN_CODE_SUBCOMMAND
    code) shift; exec /bin/bash "$CODE_LAUNCHER" "$@" ;;
    pull) shift; if [ ! -f "$PULL_SCRIPT" ]; then echo "[chen] 找不到拉取脚本: $PULL_SCRIPT" >&2; exit 1; fi; exec bash "$PULL_SCRIPT" "$@" ;;
    --thinking) THINKING="$2"; shift 2 ;;
    --ctx) CHEN_CTX="$2"; shift 2 ;;
    --create-key) NAME="$(printf '%s' "${2:-client}" | tr -cs 'A-Za-z0-9_.-' '-' | sed 's/^-//; s/-$//')"; [ -n "$NAME" ] || NAME=client; mkdir -p "$CFG_DIR"; touch "$KEYS_FILE"; chmod 600 "$KEYS_FILE" 2>/dev/null || true; KEY="$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"; awk -v n="$NAME" '$1 != n' "$KEYS_FILE" > "$KEYS_FILE.tmp" 2>/dev/null || true; printf '%s %s\n' "$NAME" "$KEY" >> "$KEYS_FILE.tmp"; mv "$KEYS_FILE.tmp" "$KEYS_FILE"; awk 'NF>=2 {print $2}' "$KEYS_FILE" > "$CFG_DIR/api-keys.bare.txt"; SUF="$(ensure_suffix)"; PUB="$(get_public_base)"; SCHEME="$(get_scheme)"; echo "已创建/更新 API key「$NAME」："; echo "  $KEY"; echo "客户端配置（Cherry Studio 等）："; if [ -n "$PUB" ]; then echo "  Base URL（API 地址）：${PUB%/}/$SUF/v1"; else echo "  Base URL（API 地址）：$SCHEME://127.0.0.1:${PORT}/$SUF/v1"; fi; echo "  API Key：$KEY"; echo "  模型 ID：尘"; exit 0 ;;
    --list-keys) [ -s "$KEYS_FILE" ] && awk '{print "  - "$1}' "$KEYS_FILE" || echo "还没有 API key。用 chen --create-key <名字> 创建。"; exit 0 ;;
    --kill-key) kill_key "${2:-}"; shift 2; exit 0 ;;
    --status) if health_ok; then suffix="$(ensure_suffix)"; scheme="$(get_scheme)"; echo "llama-server: 运行中 $scheme://127.0.0.1:${PORT}/${suffix}"; else echo "llama-server: 未运行"; fi; exit 0 ;;
    --url) print_url; exit 0 ;;
    --url-reset) NEW="$(url_reset)"; SCHEME="$(get_scheme)"; echo "已重置 URL 后缀: $NEW"; echo "  URL: $SCHEME://127.0.0.1:${PORT}/${NEW}   (OpenAI: /${NEW}/v1)"; echo "注意：正在运行的 llama-server 需要重启后使用新后缀（或 /exit 后重新 chen）。"; exit 0 ;;
    --help|-h) echo "尘 (Chen) — 本地终端快捷启动"; echo "用法: chen [选项] [Pi 参数...]"; echo "  --thinking off|low|high|max  启动时的思考档位（默认 off）"; echo "  --create-key <名字>        生成/更新 API key（Cherry Studio 等）"; echo "  --list-keys                列出 key 名字"; echo "  --kill-key <名字>          清除一个 API key"; echo "  --url                      显示当前 URL（带 8 位后缀）"; echo "  --url-reset                重置 URL 后缀（随机）"; echo "  --status                   服务状态"; echo "直接输入 chen 即可启动服务并进入 Pi。"; echo "  chen pull                  一键从魔搭拉取模型到 尘-基座试用 目录"; echo "  chen code                  启动尘 code 终端编码助手"; exit 0 ;;
    *) break ;;
  esac
done

STOP_ON_EXIT=0
cleanup() {
  if [ "${STOP_ON_EXIT:-0}" = "1" ] && [ "${CHEN_KEEP_SERVER:-0}" != "1" ]; then
    bash "$STOP_SCRIPT" >/dev/null 2>&1 || true
    echo "[chen] 已关闭本地服务"
  fi
}
trap cleanup EXIT INT TERM
if [ ! -x "$PI" ]; then
  echo "[chen] 找不到 Pi（$PI）。请重新安装/部署。" >&2
  exit 1
fi

# 1) 确保 llama-server 健康；没运行就调用现有启动脚本
if ! health_ok; then
  echo "[chen] 正在启动尘的本地服务 ..."
  STOP_ON_EXIT=1
  if ! bash "$START" >"$LOG" 2>&1; then
    echo "[chen] 启动失败，日志末尾：" >&2
    tail -n 25 "$LOG" >&2 || true
    exit 1
  fi
fi

# 2) 交互式终端时显示信息面板（--print 等非交互模式不打印，避免污染输出）
if [ -t 1 ]; then
  SUFFIX="$(ensure_suffix)"
  PUB="$(get_public_base)"
  echo
  echo "=============================================================="
  echo "  尘 (Chen) — 本地终端对话"
  echo "  模型: 尘 · v2 混合版 (Spark-X2.6-4B Q4_K_M)"
  SCHEME="$(get_scheme)"
  echo "  服务: $SCHEME://127.0.0.1:${PORT}/${SUFFIX}   (OpenAI: /${SUFFIX}/v1, 网页: /${SUFFIX})"
  if [ -n "$PUB" ]; then
    echo "  公网 URL: ${PUB%/}/${SUFFIX}   (OpenAI: ${PUB%/}/${SUFFIX}/v1)"
  fi
  echo "  上下文: ${CHEN_CTX:-328000} tokens (默认 328000；失败自动回退 16384)"
  echo "  思考档位: off / low / high / max   (默认 off；在 Pi 里用 /thinking 切换)"
  echo "  鉴权: 已启用（Cherry Studio 的 API Key 用 chen --create-key 生成；默认 key 见 api-keys.txt）"
  echo "  Pi 命令: /ctx 改上下文  /t 改线程  /URL setting 重置 URL  /kill key <名字> 清除 key"
  echo "  常用: /model  /thinking  /mcp  /help    Ctrl+C 退出"
  echo "=============================================================="
  echo
fi

export PI_CODING_AGENT_DIR="${PI_CODING_AGENT_DIR:-/root/.pi/agent}"
# 会话存档统一放共享目录；旧的私有 sessions/ 里的记录首次启动时自动复制过去。
SESSION_DIR="${CHEN_SESSION_DIR:-/storage/emulated/0/AI工作区/会话}"
mkdir -p "$SESSION_DIR" 2>/dev/null || true
if [ -d "$PI_CODING_AGENT_DIR/sessions" ] && [ -w "$SESSION_DIR" ]; then
  shopt -s nullglob globstar 2>/dev/null || true
  for _sf in "$PI_CODING_AGENT_DIR/sessions"/**/*.jsonl; do
    _base="${_sf##*/}"
    if [ ! -e "$SESSION_DIR/$_base" ]; then cp -f "$_sf" "$SESSION_DIR/$_base" 2>/dev/null || true; fi
  done
fi
# 本机自签 https：让 Node/Pi 信任 ~/.config/chen/tls/cert.pem
if [ -f /root/.config/chen/tls/cert.pem ]; then
  export NODE_EXTRA_CA_CERTS="/root/.config/chen/tls/cert.pem"
fi
# 3) 进入 Pi（本地 provider chen / 模型 尘）
# 默认 --thinking off：本地 CPU 推理关闭思考更快；需要时在 Pi 里用 /thinking 切换 low/high/max
HAS_ARGS=0
for a in "$@"; do case "$a" in --print|-p|--mode|--help|-h|--version) HAS_ARGS=1;; esac; done
if [ "$HAS_ARGS" = "0" ]; then
  exec "$PI" --provider chen --model "尘" --thinking "${THINKING:-off}" --session-dir "$SESSION_DIR" "$@"
else
  exec "$PI" --provider chen --model "尘" ${THINKING:+--thinking "$THINKING"} --session-dir "$SESSION_DIR" "$@"
fi
