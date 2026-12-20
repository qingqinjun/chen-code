#!/bin/bash
# 启动 尘（Spark-X2.6-4B 混合微调 v2）本地服务：llama.cpp llama-server + MCP（催更姬）
# 用法: bash start.sh
set -euo pipefail

BASE="/storage/emulated/0/AI模型"
MD="$BASE/06_模型/尘-基座试用/"
MODEL_DIR="$BASE"
MODEL="$MODEL_DIR/尘-v2-EQ轻代码写作-Q4_K_M.gguf"
TEMPLATE="$MODEL_DIR/chat_template.jinja"
MCP_CFG="$MD/mcp_servers.json"
LOG="$MD/llama-server.log"
PIDFILE="$MD/llama-server.pid"
LLAMA_DIR="/root/.cache/chen-llama"
HOST="127.0.0.1"
PORT="${CHEN_PORT:-8080}"

if [ ! -f "$MODEL" ]; then
  echo "模型文件不存在: $MODEL（请先完成下载）" >&2
  exit 1
fi

# ---- URL 后缀（随机 8 位字母数字）----
# 配置：~/.config/chen/url.json（suffix 8位；public_base 可为空，表示仅本地路径）
CFG_DIR="/root/.config/chen"
URL_CFG="$CFG_DIR/url.json"
mkdir -p "$CFG_DIR"
ensure_url_suffix() {
  python3 - "$URL_CFG" <<'PY'
import json, sys, os, secrets, string
p=sys.argv[1]
data={}
try:
    data=json.load(open(p,encoding="utf-8"))
except Exception:
    data={}
s=data.get("suffix","")
alpha=string.ascii_letters+string.digits
if not (isinstance(s,str) and len(s)==8 and all(c in alpha for c in s)):
    s="".join(secrets.choice(alpha) for _ in range(8))
    data["suffix"]=s
    os.makedirs(os.path.dirname(p),exist_ok=True)
    tmp=p+".tmp~"
    open(tmp,"w",encoding="utf-8").write(json.dumps(data,ensure_ascii=False,indent=2)+"\n")
    os.chmod(tmp,0o600); os.replace(tmp,p)
print(s)
PY
}
URL_SUFFIX="${CHEN_URL_SUFFIX:-$(ensure_url_suffix)}"
API_PREFIX="/$URL_SUFFIX"
# public_base（可选）：如 https://xxx.example；设置后显示完整公网 URL
PUBLIC_BASE="$(python3 - "$URL_CFG" <<'PY'
import json,sys
try: print(json.load(open(sys.argv[1],encoding="utf-8")).get("public_base","") or "")
except Exception: print("")
PY
)"

# 本机 HTTPS（自签证书）：/chat 等要 https；证书存在则启用
TLS_DIR="/root/.config/chen/tls"
TLS_KEY="$TLS_DIR/key.pem"
TLS_CERT="$TLS_DIR/cert.pem"
SCHEME="http"
TLS_ARGS=()
if [ "${CHEN_HTTPS:-1}" = "1" ] && [ -f "$TLS_KEY" ] && [ -f "$TLS_CERT" ]; then
  SCHEME="https"
  TLS_ARGS=(--ssl-key-file "$TLS_KEY" --ssl-cert-file "$TLS_CERT")
fi

# VISION_PROXY_ENABLED_MARKER
# 视觉桥接代理（透明）：对外保持 $PORT（含 TLS 与路径前缀），llama-server 跑内部端口；
# 无图请求原样转发，有图请求才调用视觉后端（/vision 配置）。CHEN_VISION_PROXY=0 可关闭。
PROXY_SCRIPT="$MD/vision_proxy.mjs"
PROXY_LOG="$MD/vision-proxy.log"
PROXY_PIDFILE="$MD/vision-proxy.pid"
# 注意：18080 已被 DSH 模型容错中继占用，内部端口默认改用 18090
UPSTREAM_PORT="${CHEN_UPSTREAM_PORT:-18090}"
PROXY_MODE=0
if [ "${CHEN_VISION_PROXY:-1}" = "1" ] && [ -f "$PROXY_SCRIPT" ] && command -v node >/dev/null 2>&1; then
  PROXY_MODE=1
  LLAMA_PORT="$UPSTREAM_PORT"
else
  LLAMA_PORT="$PORT"
fi

# 运行文件放内部可执行目录（/storage 是 noexec）
if [ ! -x "$LLAMA_DIR/llama-server" ]; then
  echo "准备 llama.cpp 运行文件 -> $LLAMA_DIR"
  mkdir -p "$LLAMA_DIR"
  cp -rL "$BASE/03_工具/llama.cpp/." "$LLAMA_DIR/"
  chmod +x "$LLAMA_DIR"/llama-* 2>/dev/null || true
fi

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "已经在运行: PID $(cat "$PIDFILE")"
  exit 0
fi

# 若 MCP 桥接脚本缺失（容器缓存被清），自动重建并安装 mcp-remote
if [ ! -f /root/.cache/chen-tools/mcp-cuigengji.sh ] || [ ! -f /root/.cache/chen-tools/node_modules/mcp-remote/dist/proxy.js ]; then
  mkdir -p /root/.cache/chen-tools
  if [ ! -f /root/.cache/chen-tools/node_modules/mcp-remote/dist/proxy.js ]; then
    /root/dsh-bin/npm install --prefix /root/.cache/chen-tools --silent --no-audit --no-fund mcp-remote@0.18.3 >/dev/null 2>&1 || true
  fi
  cat > /root/.cache/chen-tools/mcp-cuigengji.sh <<'EOS'
#!/bin/bash
set -e
STATUS_URL="http://127.0.0.1:44561/cuigengji-mcp-plugin/api/status"
TOKEN=$(curl -s --max-time 5 "$STATUS_URL" | python3 -c "import sys,json;d=json.load(sys.stdin);print((d.get('cuigengjiMcp') or {}).get('authToken',''))" 2>/dev/null || true)
if [ -z "$TOKEN" ]; then echo "cuigengji MCP status unavailable" >&2; exit 1; fi
exec /usr/local/bin/node /root/.cache/chen-tools/node_modules/mcp-remote/dist/proxy.js "http://127.0.0.1:8787/mcp" --header "Authorization: Bearer $TOKEN"
EOS
  chmod +x /root/.cache/chen-tools/mcp-cuigengji.sh
fi

cd "$LLAMA_DIR"
export LD_LIBRARY_PATH="$LLAMA_DIR"
# 本地调试用：MCP 服务器可在需要时通过环境变量关闭（CHEN_MCP=0），减少启动与预填充开销
EXTRA_ARGS=()
if [ "${CHEN_MCP:-1}" = "1" ] && [ -f "$MCP_CFG" ]; then
  EXTRA_ARGS+=(--mcp-servers-config "$MCP_CFG" --ui-config '{"enableMcp": true}' --ui-mcp-proxy --ui-mcp-proxy-allow-private-urls)
fi
# API key 文件（Cherry Studio 等客户端用 /create-key 生成）。
# 仓库脚本默认关闭外部鉴权：CHEN_REQUIRE_AUTH=1 时用 --api-key-file 启用；
# 注：该文件行格式为 "<name> <key>"，与 llama-server --api-key-file 的逐行 key 格式可能不一致，
# 需要在 Termux 实测后再切换。
# 默认强制鉴权（CHEN_REQUIRE_AUTH=1）；没有 key 时自动创建 default 并打印。
AUTH_ENABLED="${CHEN_REQUIRE_AUTH:-1}"
if [ "$AUTH_ENABLED" = "1" ]; then
  mkdir -p /root/.config/chen
  if [ ! -s /root/.config/chen/api-keys.txt ]; then
    if command -v openssl >/dev/null 2>&1; then NEWKEY="$(openssl rand -hex 24)"; else NEWKEY="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"; fi
    printf 'default %s\n' "$NEWKEY" > /root/.config/chen/api-keys.txt
    chmod 600 /root/.config/chen/api-keys.txt 2>/dev/null || true
    echo "已自动创建 API key「default」：$NEWKEY"
  fi
  awk 'NF >= 2 && $1 !~ /^#/ {print $2}' /root/.config/chen/api-keys.txt > /root/.config/chen/api-keys.bare.txt 2>/dev/null || true
  if [ -s /root/.config/chen/api-keys.bare.txt ]; then
    EXTRA_ARGS+=(--api-key-file /root/.config/chen/api-keys.bare.txt)
  fi
fi
# 预加载提示：空闲时先发一个 1-token 请求，让第一次真实对话不用再等完整模型初始化（warmup）
LLAMA_TLS_ARGS=()
if [ "$PROXY_MODE" = "1" ]; then LLAMA_TLS_ARGS=(); else LLAMA_TLS_ARGS=("${TLS_ARGS[@]}"); fi
nohup ./llama-server \
  -m "$MODEL" \
  --alias "尘" \
  --api-prefix "$API_PREFIX" \
  --host "$HOST" --port "$LLAMA_PORT" \
  "${LLAMA_TLS_ARGS[@]}" \
  --ctx-size "${CHEN_CTX:-328000}" \
  --parallel "${CHEN_PARALLEL:-1}" \
  --batch-size 2048 --ubatch-size 512 \
  --cache-type-k "${CHEN_KV_TYPE:-q4_0}" --cache-type-v "${CHEN_KV_TYPE:-q4_0}" \
  --flash-attn on \
  --threads "${CHEN_THREADS:-6}" --threads-batch "${CHEN_THREADS:-6}" \
  --chat-template-file "$TEMPLATE" \
  --jinja \
  --reasoning off \
  --no-reasoning-preserve \
  "${EXTRA_ARGS[@]}" \
  > "$LOG" 2>&1 &
echo $! > "$PIDFILE"

echo "启动中：PID $(cat "$PIDFILE")，日志 $LOG"
if [ "$PROXY_MODE" = "1" ]; then
  PROXY_ARGS=(--listen-host "$HOST" --listen-port "$PORT" --upstream "http://127.0.0.1:$LLAMA_PORT")
  if [ "$SCHEME" = "https" ]; then
    PROXY_ARGS+=(--tls-key "$TLS_KEY" --tls-cert "$TLS_CERT")
  fi
  if [ -f "$PROXY_PIDFILE" ]; then
    OLD_PP="$(cat "$PROXY_PIDFILE" 2>/dev/null || true)"
    if [ -n "$OLD_PP" ] && kill -0 "$OLD_PP" 2>/dev/null; then kill "$OLD_PP" 2>/dev/null || true; fi
  fi
  nohup node "$PROXY_SCRIPT" "${PROXY_ARGS[@]}" > "$PROXY_LOG" 2>&1 &
  echo $! > "$PROXY_PIDFILE"
  echo "视觉桥接代理：PID $(cat "$PROXY_PIDFILE")（仅图片请求时启用视觉后端），日志 $PROXY_LOG"
fi
for i in $(seq 1 60); do
  if ! kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    echo "进程已退出，看日志：" >&2
    tail -30 "$LOG" >&2
    exit 1
  fi
  if [ "$PROXY_MODE" = "1" ]; then
    PP="$(cat "$PROXY_PIDFILE" 2>/dev/null || true)"
    if [ -z "$PP" ] || ! kill -0 "$PP" 2>/dev/null; then
      echo "视觉桥接代理已退出，看日志：" >&2
      tail -30 "$PROXY_LOG" >&2 || true
      kill "$(cat "$PIDFILE" 2>/dev/null || echo 0)" 2>/dev/null || true
      exit 1
    fi
  fi
  CURL_TLS=(); [ "$SCHEME" = "https" ] && CURL_TLS=(-k)
  CURL_AUTH=()
  if [ "$AUTH_ENABLED" = "1" ] && [ -s /root/.config/chen/api-keys.bare.txt ]; then
    CURL_AUTH=(-H "Authorization: Bearer $(head -n 1 /root/.config/chen/api-keys.bare.txt)")
  fi
  if curl -s "${CURL_TLS[@]}" "${CURL_AUTH[@]}" --max-time 2 "$SCHEME://$HOST:$PORT$API_PREFIX/health" | grep -q '"ok"'; then
    # 预热：立即发一个极小的 chat 请求，触发模型 prompt 预填充/缓存初始化，
    # 这样用户进入 Pi 后第一句话不用再等约半分钟的首次初始化。
    if [ "${CHEN_WARMUP:-1}" = "1" ]; then
      echo "预热中（首次初始化，可能需要约 15-30 秒）..."
      WARM_AUTH=()
      if [ "$AUTH_ENABLED" = "1" ]; then
        WARM_KEY="$(head -n 1 /root/.config/chen/api-keys.bare.txt 2>/dev/null || true)"
        WARM_AUTH=(-H "Authorization: Bearer $WARM_KEY")
      fi
      curl -s "${CURL_TLS[@]}" --max-time 90 "${WARM_AUTH[@]}" "$SCHEME://$HOST:$PORT$API_PREFIX/v1/chat/completions" \
        -H 'Content-Type: application/json' \
        -d '{"model":"尘","messages":[{"role":"user","content":"hi"}],"max_tokens":1,"temperature":0,"stream":false}' \
        -o "$MD/warmup.json" || true
    fi
    LOCAL_URL="$SCHEME://$HOST:$PORT$API_PREFIX"
    echo "就绪：$SCHEME://$HOST:$PORT$API_PREFIX  （Llama Chat 网页）"
    echo "OpenAI 兼容接口：$SCHEME://$HOST:$PORT$API_PREFIX/v1  （模型名 alias: 尘）"
    if [ "$PROXY_MODE" = "1" ]; then
      echo "视觉桥接：已启用（无图请求直接透传；图片请求自动调用 /vision 配置的视觉后端）"
    else
      echo "视觉桥接：未启用（直接连接 llama-server）"
    fi
    if [ -n "${PUBLIC_BASE:-}" ]; then
      echo "公网 URL：${PUBLIC_BASE%/}$API_PREFIX"
      echo "公网 OpenAI 接口：${PUBLIC_BASE%/}$API_PREFIX/v1"
    fi
    echo "$LOCAL_URL" > "$MD/.chen-url"
    exit 0
  fi
  sleep 3
done
echo "等待超时，看日志：" >&2; tail -40 "$LOG" >&2; exit 1

# Keep Pi's models.json contextWindow in sync with the real llama-server ctx (after start/fallback)
MF="/root/.pi/agent/models.json"
if [ -f "$MF" ] && command -v node >/dev/null 2>&1; then
  MODELS_FILE="$MF" NEW_CTX="${CHEN_CTX:-328000}" node -e 'const fs=require("fs");try{const f=process.env.MODELS_FILE,n=Number(process.env.NEW_CTX);const d=JSON.parse(fs.readFileSync(f,"utf8"));const p=d.providers&&d.providers.chen;if(p&&Array.isArray(p.models)){for(const m of p.models){if(m&&m.id==="尘")m.contextWindow=n}fs.writeFileSync(f,JSON.stringify(d,null,2)+"\n")}}catch(e){}' 2>/dev/null || true
fi
