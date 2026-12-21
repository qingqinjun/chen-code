#!/usr/bin/env bash
# 安装尘（chen/chen code）自带插件到两者的 Pi agent 目录
# 用法：
#   bash install-plugins.sh                    # 安装插件（web-tools、human-writing、/humanize）
#   bash install-plugins.sh --with-chen-code   # 同时复制 chen-code.ts 到 chen code 的 agent 目录
# 环境变量：
#   CHEN_PLUGIN_SRC       插件源目录（默认脚本所在目录）
#   CHEN_AGENT_DIR        chen 的 agent 目录（默认 ${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}）
#   CHEN_CODE_AGENT_DIR   chen code 的 agent 目录（默认 ~/.config/chen-code/pi-agent）
set -euo pipefail

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  echo "用法: bash install-plugins.sh [--with-chen-code]"
  echo "  将自带插件（联网搜索 /search /fetch + web_search/web_fetch、玄学随机 /random /divine + random_number/yixue_cast、人味写作 human-writing、/humanize）"
  echo "  安装到 chen 与 chen code 的 Pi agent 目录。"
  exit 0
fi

SRC_DIR="${CHEN_PLUGIN_SRC:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
WITH_CC_EXT=0
for arg in "$@"; do
  case "$arg" in
    --with-chen-code) WITH_CC_EXT=1 ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done

CHEN_AGENT_DIR="${CHEN_AGENT_DIR:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}}"
CC_AGENT_DIR="${CHEN_CODE_AGENT_DIR:-${CHEN_CODE_CONFIG_DIR:-$HOME/.config/chen-code}/pi-agent}"

copy_plugins_to() {
  local agent_dir="$1" include_cc_ext="$2"
  mkdir -p "$agent_dir/extensions" "$agent_dir/skills" "$agent_dir/prompts"
  local f base sk
  if [ -d "$SRC_DIR/pi-extensions" ]; then
    for f in "$SRC_DIR"/pi-extensions/*.ts; do
      [ -f "$f" ] || continue
      base="$(basename "$f")"
      if [ "$base" = "chen-code.ts" ] && [ "$include_cc_ext" != "1" ]; then continue; fi
      cp -f "$f" "$agent_dir/extensions/$base"
    done
  fi
  if [ -d "$SRC_DIR/pi-skills" ]; then
    for sk in "$SRC_DIR"/pi-skills/*/; do
      [ -f "$sk/SKILL.md" ] || continue
      mkdir -p "$agent_dir/skills/$(basename "$sk")"
      cp -f "$sk/SKILL.md" "$agent_dir/skills/$(basename "$sk")/SKILL.md"
    done
  fi
  if [ -d "$SRC_DIR/pi-prompts" ]; then
    for f in "$SRC_DIR"/pi-prompts/*.md; do
      [ -f "$f" ] || continue
      cp -f "$f" "$agent_dir/prompts/$(basename "$f")"
    done
  fi
}

copy_plugins_to "$CHEN_AGENT_DIR" 0
copy_plugins_to "$CC_AGENT_DIR" "$WITH_CC_EXT"

echo "已安装自带插件:"
echo "  chen      -> $CHEN_AGENT_DIR  (联网搜索 /search /fetch，玄学随机 /random /divine，人味写作 human-writing /humanize，视觉描述 vision_describe /vision)"
echo "  chen code -> $CC_AGENT_DIR  (联网搜索 /search /fetch，玄学随机 /random /divine，人味写作 human-writing /humanize，视觉描述 vision_describe /vision)"
