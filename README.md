# 尘 code（chen code）

一个类似 Qwen Code / Claude Code 的**终端编码助手**。界面使用与 `chen` 相同的 Pi 全屏 TUI（Pi 1.10.0），但拥有**独立配置、独立会话、在线 API 模型和独立「尘 code」标题**；部署后在终端输入 `chen code` 即可启动。

仓库：<https://github.com/qingqinjun/chen-code>

## 特性

- **与 chen 相同的全屏终端界面**（Pi TUI）：头部显示「尘 code · 终端编码助手 · 在线 API」，终端标题为「尘 code」。
- **完全独立于 chen**：使用专用 agent 目录 `~/.config/chen-code/pi-agent/`（与 chen 的 `~/.pi/agent` 隔离：模型、设置、身份提示、扩展、会话互不影响）。
- **在线 OpenAI 兼容 API**：`base_url` / `model` / `api_key` 由配置向导填写；任何兼容 `/chat/completions` 的服务都可用。
- **Pi 内置编码工具**：读写/编辑文件、bash、grep/find/ls，以及会话续聊 `/resume`、分支、压缩 `/compact` 等。
- **密钥不写进代码与 models.json**：`models.json` 用 `$CHEN_CODE_API_KEY` 环境变量插值，配置存 `~/.config/chen-code/config.json`（权限 600）。
- **旧版简单 REPL 仍可用**：`chen code --simple`（`--mock` 为离线演示）。

## 安装与快捷启动

```bash
cd /storage/emulated/0/AI模型/06_模型/尘-基座试用
bash install.sh
# 或在源码目录 /root/默认工作区/chen-code 直接：bash install.sh（也会装到上面这个目录）
```

安装后会：
- 把 `chen_code.py` 部署到 `/storage/emulated/0/AI模型/06_模型/尘-基座试用/`（可用 `CHEN_CODE_HOME` 覆盖）；
- 生成独立命令 `chen-code`（`/usr/local/bin/chen-code` 或 Termux 的 `$PREFIX/bin/chen-code`）；
- 把 `code` 子命令接入现有的 `chen` 启动器，之后直接输入：

```bash
chen code            # 启动尘 code 全屏界面（首次运行进入 API 配置向导）
chen code --config   # 重新配置在线 API
chen code --setup    # 只生成 Pi 独立配置并退出（不启动）
chen code --simple   # 旧版简单终端 REPL
chen code --mock     # 离线演示（旧版简单 REPL，无需 API）
```

> `install.sh` 自动识别普通 Linux 容器 / Termux（`PREFIX` 含 `com.termux`）。
> 仅用 Python 标准库（urllib），不需要 `requests` 或额外 pip 包。
> 界面由 Pi（`pi` 命令，chen 部署时已安装）提供；如 `pi` 不在默认位置，可用 `CHEN_CODE_PI_BIN` 指定。
> 以后重新部署/覆盖了 `chen` 启动器，再跑一次 `bash install.sh` 即可恢复 `chen code`。

## 配置

首次运行 `chen code` 会进入配置向导，询问三项：
1. **API Base URL**（OpenAI 兼容，默认 `https://api.openai.com/v1`）
2. **API Key**（隐藏输入，或设环境变量 `CHEN_CODE_API_KEY`）
3. **模型名**（如 `gpt-4o-mini`、`deepseek-v4.1-flash`）

配置保存到 `~/.config/chen-code/config.json`（权限 600）。可选字段 `context_window`（默认 128000）与 `max_tokens`（默认 16384）可手动编辑该文件调整。

临时覆盖（不写盘）：
```bash
CHEN_CODE_API_KEY=sk-xxx chen code
CHEN_CODE_BASE_URL=https://opencode.ai/inference/go/v1 CHEN_CODE_MODEL=deepseek-v4.1-flash chen code
```

## 使用

启动后就是与 `chen` 相同的 Pi 全屏界面，直接在输入框里用自然语言提需求，例如：
- 「帮我写一个 Python 脚本统计当前目录下各类型文件数量，并解释关键行」
- 「读一下 README.md，用三句话总结」
- 「在当前目录建一个 foo/hello.txt」

常用 Pi 命令：`/help`、`/model`、`/new`、`/resume`、`/compact`、`/thinking`；退出用 `/exit` 或 `Ctrl+C`。其余 Pi 参数直接透传，例如 `chen code --continue`、`chen code --print "写个快排"`。

### 旧版简单 REPL（`--simple`）

| 命令 | 说明 |
| --- | --- |
| `/help` | 帮助 |
| `/clear` | 清空当前对话上下文 |
| `/file <路径>` | 把文件内容附上作为下一条消息的参考 |
| `/save <路径>` | 把上一条回复里的代码块存到文件 |
| `/history` | 查看最近 10 条历史 |
| `/config` | 重新配置 API |
| `/mock` | 切换离线演示模式 |
| `/exit` | 退出 |

## 目录结构

```
chen-code/
├── chen_code.py   入口（配置向导 + 生成独立 Pi agent 目录 + 启动 Pi；--simple 为旧 REPL）
├── install.sh     部署与 chen code 快捷启动安装
└── README.md      本说明

~/.config/chen-code/
├── config.json                 在线 API 配置（600 权限）
└── pi-agent/                   尘 code 专属的 Pi agent 目录（与 chen 隔离）
    ├── models.json             provider chen-code（apiKey: $CHEN_CODE_API_KEY）
    ├── settings.json           默认 provider/model、全屏 TUI、安静启动等
    ├── APPEND_SYSTEM.md        「你是尘 code」身份提示
    └── extensions/chen-code.ts 自定义界面头部/终端标题 + /exit 命令
```
