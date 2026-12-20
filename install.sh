#!/usr/bin/env bash
# chen-code 本地部署 + 快捷启动安装
# 用法（在 chen-code 目录里）：
#   bash install.sh
# 部署后即可输入：
#   chen code              # 启动尘 code（首次运行进入 API 配置向导）
#   chen code --config     # 重新配置 API
#   chen code --mock       # 离线演示（无需 API）
#   chen-code              # 独立命令，等价于 chen code
#
# 默认安装（启动）位置：
#   /storage/emulated/0/AI模型/06_模型/尘-基座试用/
# 可用环境变量覆盖：CHEN_CODE_HOME=/path/to/dir
# 自动识别 Termux（PREFIX 含 com.termux）或普通 Linux 容器（/usr/local/bin）。
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IS_TERMUX=0
if [ -n "${PREFIX:-}" ] && [[ "${PREFIX}" == *com.termux* ]]; then IS_TERMUX=1; fi

# 1) 安装位置：默认用共享存储里的尘-基座试用目录（模型/启动脚本所在处）
DEFAULT_DEST="/storage/emulated/0/AI模型/06_模型/尘-基座试用"
if [ -n "${CHEN_CODE_HOME:-}" ]; then
  DEST_DIR="$CHEN_CODE_HOME"
elif mkdir -p "$DEFAULT_DEST" 2>/dev/null && [ -w "$DEFAULT_DEST" ]; then
  DEST_DIR="$DEFAULT_DEST"
else
  DEST_DIR="$HOME/.local/share/chen-code"
  echo "提示: $DEFAULT_DEST 不可写，改用 $DEST_DIR"
fi
mkdir -p "$DEST_DIR"
if [ "$(cd "$DEST_DIR" && pwd)" != "$SRC_DIR" ]; then
  cp -f "$SRC_DIR/chen_code.py" "$DEST_DIR/chen_code.py"
  chmod +x "$DEST_DIR/chen_code.py"
  [ -f "$SRC_DIR/README.md" ] && cp -f "$SRC_DIR/README.md" "$DEST_DIR/README.md"
  [ -f "$SRC_DIR/install.sh" ] && cp -f "$SRC_DIR/install.sh" "$DEST_DIR/install.sh"
  if [ -d "$SRC_DIR/pi-extensions" ]; then
    mkdir -p "$DEST_DIR/pi-extensions"
    cp -f "$SRC_DIR/pi-extensions/"*.ts "$DEST_DIR/pi-extensions/" 2>/dev/null || true
  fi
  if [ -d "$SRC_DIR/prompts" ]; then
    mkdir -p "$DEST_DIR/prompts"
    cp -f "$SRC_DIR/prompts/"*.md "$DEST_DIR/prompts/" 2>/dev/null || true
  fi
  if [ -d "$SRC_DIR/pi-skills" ]; then
    mkdir -p "$DEST_DIR/pi-skills"
    cp -rf "$SRC_DIR/pi-skills/." "$DEST_DIR/pi-skills/" 2>/dev/null || true
  fi
  if [ -d "$SRC_DIR/pi-prompts" ]; then
    mkdir -p "$DEST_DIR/pi-prompts"
    cp -f "$SRC_DIR/pi-prompts/"*.md "$DEST_DIR/pi-prompts/" 2>/dev/null || true
  fi
fi
echo "已安装 chen code 到: $DEST_DIR/chen_code.py"

# 1.5) 安装自带插件到 chen 与 chen code 的 Pi agent 目录
install_plugins_to_agent() {
  local agent_dir="$1"
  mkdir -p "$agent_dir/extensions" "$agent_dir/skills" "$agent_dir/prompts"
  local f base sk
  if [ -d "$DEST_DIR/pi-extensions" ]; then
    for f in "$DEST_DIR"/pi-extensions/*.ts; do
      [ -f "$f" ] || continue
      base="$(basename "$f")"
      [ "$base" = "chen-code.ts" ] && continue
      cp -f "$f" "$agent_dir/extensions/$base"
    done
  fi
  if [ -d "$DEST_DIR/pi-skills" ]; then
    for sk in "$DEST_DIR"/pi-skills/*/; do
      [ -f "$sk/SKILL.md" ] || continue
      mkdir -p "$agent_dir/skills/$(basename "$sk")"
      cp -f "$sk/SKILL.md" "$agent_dir/skills/$(basename "$sk")/SKILL.md"
    done
  fi
  if [ -d "$DEST_DIR/pi-prompts" ]; then
    for f in "$DEST_DIR"/pi-prompts/*.md; do
      [ -f "$f" ] || continue
      cp -f "$f" "$agent_dir/prompts/$(basename "$f")"
    done
  fi
}
CHEN_AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
install_plugins_to_agent "$CHEN_AGENT_DIR"
CC_AGENT_DIR="${CHEN_CODE_CONFIG_DIR:-$HOME/.config/chen-code}/pi-agent"
install_plugins_to_agent "$CC_AGENT_DIR"
# chen code 自己的界面扩展也一并放好（完整同步在 chen code 启动时还会再做）
if [ -f "$DEST_DIR/pi-extensions/chen-code.ts" ]; then
  mkdir -p "$CC_AGENT_DIR/extensions"
  cp -f "$DEST_DIR/pi-extensions/chen-code.ts" "$CC_AGENT_DIR/extensions/chen-code.ts"
fi
echo "已为 chen 和 chen code 安装自带插件: 联网搜索(web_search/web_fetch)、人味写作(human-writing / /humanize)"

# 2) 选择 Python（优先系统 python3；Termux 下是 $PREFIX/bin/python3）
if [ -n "${CHEN_CODE_PYTHON:-}" ]; then
  PYTHON_BIN="$CHEN_CODE_PYTHON"
elif [ "$IS_TERMUX" = "1" ] && [ -x "$PREFIX/bin/python3" ]; then
  PYTHON_BIN="$PREFIX/bin/python3"
elif [ -x /usr/bin/python3 ]; then
  PYTHON_BIN=/usr/bin/python3
else
  PYTHON_BIN="$(command -v python3 || true)"
fi
if [ -z "$PYTHON_BIN" ] || [ ! -x "$PYTHON_BIN" ]; then
  echo "[chen-code] 找不到 python3，无法安装" >&2
  exit 1
fi
if ! "$PYTHON_BIN" -c 'import urllib.request, json, argparse' >/dev/null 2>&1; then
  echo "[chen-code] $PYTHON_BIN 缺少标准库" >&2
  exit 1
fi
echo "使用 Python: $PYTHON_BIN"

# 3) bin 目录
if [ "$IS_TERMUX" = "1" ]; then
  BIN_DIR="$PREFIX/bin"
elif [ -w /usr/local/bin ]; then
  BIN_DIR=/usr/local/bin
else
  BIN_DIR="$HOME/.local/bin"
  mkdir -p "$BIN_DIR"
fi
mkdir -p "$BIN_DIR"

# 4) 安装独立命令 chen-code
cat > "$BIN_DIR/chen-code" <<EOF
#!/usr/bin/env bash
exec "$PYTHON_BIN" "$DEST_DIR/chen_code.py" "\$@"
EOF
chmod +x "$BIN_DIR/chen-code"
echo "已安装独立命令: $BIN_DIR/chen-code"

# 5) 把 code 子命令接入现有的 chen 启动器（幂等；已存在则更新指向的路径）
CHEN_FILE="$(command -v chen 2>/dev/null || true)"
if [ -n "$CHEN_FILE" ] && [ -f "$CHEN_FILE" ] && [ "$CHEN_FILE" != "$BIN_DIR/chen-code" ]; then
  CHEN_FILE="$CHEN_FILE" PYTHON_BIN="$PYTHON_BIN" DEST_PY="$DEST_DIR/chen_code.py" "$PYTHON_BIN" - <<'PY'
import os, re, shutil, sys
path = os.environ["CHEN_FILE"]
py = os.environ["PYTHON_BIN"]
dest = os.environ["DEST_PY"]
src = open(path, encoding="utf-8").read()

def write_out(out):
    bak = path + ".bak.chen-code"
    if not os.path.exists(bak):
        try: shutil.copy2(path, bak)
        except OSError: pass
    tmp = path + ".chen-code.tmp"
    open(tmp, "w", encoding="utf-8").write(out)
    os.replace(tmp, path)
    print("已把 code 子命令接入 chen 启动器: " + path + "（原文件备份: " + bak + "）")

pat = re.compile(r'(?m)^([ \t]*)# CHEN_CODE_SUBCOMMAND\n[ \t]*code\)[^\n]*\n')
if pat.search(src):
    def repl(m):
        ind = m.group(1)
        return (f'{ind}# CHEN_CODE_SUBCOMMAND\n'
                f'{ind}code) shift; exec "{py}" "{dest}" "$@" ;;\n')
    write_out(pat.sub(repl, src, count=1))
    sys.exit(0)

m = re.search(r'(?m)^([ \t]*)case "\$1" in[ \t]*$', src)
if not m:
    print("已找到 chen (" + path + ") 但结构未识别，未修改；可用 chen-code 启动。", file=sys.stderr)
    sys.exit(1)
indent = m.group(1) + "  "
line = (f'{indent}# CHEN_CODE_SUBCOMMAND\n'
        f'{indent}code) shift; exec "{py}" "{dest}" "$@" ;;\n')
out = src[:m.end()] + "\n" + line.rstrip("\n") + src[m.end():]
write_out(out)
PY
  chmod 755 "$CHEN_FILE" 2>/dev/null || true
else
  # 没有现成 chen：创建只支持 code 的 chen 包装
  cat > "$BIN_DIR/chen" <<EOF
#!/usr/bin/env bash
if [ "\${1:-}" = "code" ]; then shift; exec "$PYTHON_BIN" "$DEST_DIR/chen_code.py" "\$@"; fi
echo "用法: chen code [chen_code 参数...]" >&2
EOF
  chmod +x "$BIN_DIR/chen"
  echo "未找到现有 chen，已创建 chen 包装（支持 chen code）: $BIN_DIR/chen"
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "提示: $BIN_DIR 不在 PATH 中，请先加入 PATH 才能直接输入 chen code" ;;
esac
echo "完成。现在可以直接输入: chen code   （首次运行会进入 API 配置向导）"
