#!/usr/bin/env bash
# 一键拉取「尘」模型（ModelScope: qingqinjun/chen-spark26-4b-q4-km）
#
# 用法：
#   chen pull                # 下载到 尘-基座试用 目录（脚本所在目录）
#   chen pull /目标目录      # 或指定目录
#   bash pull-model.sh [目录]
#
# 特性：只用 curl；公开仓库无需 token；自动跳过已存在且大小正确的文件；
#       支持断点续传（中断后重跑即可继续）；下载后校验字节数。
set -euo pipefail

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  echo "用法: chen pull [目标目录]"
  echo "  从 ModelScope 拉取尘模型（qingqinjun/chen-spark26-4b-q4-km）"
  echo "  默认目录: 尘-基座试用（在模型目录内运行则用脚本所在目录）或 \$CHEN_MODEL_DIR"
  echo "  已存在且大小正确的文件会跳过；中断后重跑会断点续传。"
  exit 0
fi

REPO="${CHEN_MODEL_REPO:-qingqinjun/chen-spark26-4b-q4-km}"
REVISION="${CHEN_MODEL_REVISION:-master}"
BASE="https://modelscope.cn/api/v1/models/${REPO}/repo"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_DEST="/storage/emulated/0/AI模型/06_模型/尘-基座试用"
if [ -n "${1:-}" ]; then
  DEST_DIR="$1"
elif [ -n "${CHEN_MODEL_DIR:-}" ]; then
  DEST_DIR="$CHEN_MODEL_DIR"
elif [ -f "$SCRIPT_DIR/start.sh" ] || [ "$(basename "$SCRIPT_DIR")" = "尘-基座试用" ]; then
  # 在模型部署目录里运行：直接下载到脚本所在目录
  DEST_DIR="$SCRIPT_DIR"
elif [ -d "$DEFAULT_DEST" ] || [ -d "/storage/emulated/0/AI模型/06_模型" ]; then
  # 在克隆的 GitHub 仓库里运行：默认放到尘的模型目录
  DEST_DIR="$DEFAULT_DEST"
else
  DEST_DIR="$SCRIPT_DIR"
fi
mkdir -p "$DEST_DIR"

if ! command -v curl >/dev/null 2>&1; then
  echo "[chen pull] 需要 curl，请先安装 curl" >&2
  exit 1
fi

file_size() { stat -c %s "$1" 2>/dev/null || wc -c < "$1" | tr -d ' '; }

# 源文件名|保存文件名|字节数
FILES=(
  "尘-基座-Q4_K_M.gguf|尘-基座-Q4_K_M.gguf|2600230752"
  "chat_template.jinja|chat_template.jinja|5717"
  "使用说明.md|使用说明.md|5434"
  "LICENSE|LICENSE|11358"
  "README.md|模型卡.md|1461"
  "pi-extensions/web-tools.ts|pi-extensions/web-tools.ts|0"
  "pi-extensions/vision-tools.ts|pi-extensions/vision-tools.ts|0"
  "vision_proxy.mjs|vision_proxy.mjs|0"
  "start-llava.sh|start-llava.sh|0"
  "pi-skills/human-writing/SKILL.md|pi-skills/human-writing/SKILL.md|0"
  "pi-prompts/humanize.md|pi-prompts/humanize.md|0"
  "install-plugins.sh|install-plugins.sh|0"
)

echo "== 从魔搭（ModelScope）拉取尘模型 =="
echo "   仓库: $REPO"
echo "   目录: $DEST_DIR"

for entry in "${FILES[@]}"; do
  IFS='|' read -r src dst expect <<< "$entry"
  out="$DEST_DIR/$dst"

  mkdir -p "$(dirname "$out")"
  if [ -f "$out" ]; then
    cur="$(file_size "$out")"
    if [ "$expect" = "0" ]; then
      echo "   [更新] $dst"
      rm -f "$out"
    elif [ "$cur" = "$expect" ]; then
      echo "   [跳过] $dst 已存在且大小正确（$cur 字节）"
      continue
    elif [ "$cur" -gt "$expect" ]; then
      echo "   [警告] $dst 大小异常（$cur ≠ $expect），删除后重下"
      rm -f "$out"
    else
      echo "   [续传] $dst 已有 $cur / $expect 字节"
    fi
  else
    if [ "$expect" != "0" ] && [ "$expect" -gt 10000000 ]; then
      echo "   [下载] $dst（约 $((expect/1024/1024)) MB，支持断点续传）"
    else
      echo "   [下载] $dst"
    fi
  fi

  if ! curl -fL --retry 5 --retry-delay 3 --connect-timeout 20 -C - \
        -G "$BASE" \
        --data-urlencode "Revision=$REVISION" \
        --data-urlencode "FilePath=$src" \
        -o "$out"; then
    echo "   [失败] $dst 下载失败；重新运行本命令可续传" >&2
    exit 1
  fi

  cur="$(file_size "$out")"
  if [ "$expect" != "0" ] && [ "$cur" != "$expect" ]; then
    echo "   [失败] $dst 大小不符：实际 $cur，期望 $expect" >&2
    exit 1
  fi
  echo "   [完成] $dst（$cur 字节）"
done

# 默认安装自带插件到 chen 与 chen code 的 Pi agent 目录
if [ -f "$DEST_DIR/install-plugins.sh" ]; then
  chmod +x "$DEST_DIR/install-plugins.sh" 2>/dev/null || true
  echo "== 安装自带插件 =="
  CHEN_PLUGIN_SRC="$DEST_DIR" bash "$DEST_DIR/install-plugins.sh"
else
  echo "提示: 未找到 install-plugins.sh，跳过插件安装（可重新运行本命令或 install.sh）"
fi

echo "== 拉取完成 =="
echo "   模型: $DEST_DIR/尘-基座-Q4_K_M.gguf"
echo "   启动: chen（或 bash $DEST_DIR/start.sh）"
