# 尘 code（chen code）

一个类似 Qwen Code / Claude Code 的**终端编码助手（agentic CLI）**：在终端里用自然语言提需求，它调用在线 OpenAI 兼容 API，读写本地文件、执行受控命令，生成代码并解释。

仓库：<https://github.com/qingqinjun/chen-code>

## 特性

- **agentic 工具调用**：模型可调用 `read_file` / `list_dir` / `write_file` / `run_command`，先看文件再改文件，不臆造内容。
- **代码生成 + 解释**：回复中的代码块会醒目显示，可用 `/save` 一键存到文件。
- **多轮上下文**、对话历史持久化、`/file` 把本地文件内容附上作为参考。
- **安全**：`run_command` 需用户确认；危险命令（rm -rf、mkfs、dd if=、sudo 等）直接拒绝。
- **密钥不进代码**：配置存 `~/.config/chen-code/config.json`（权限 600），密钥从环境变量 `CHEN_CODE_API_KEY` 或隐藏输入读取。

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
chen code            # 启动尘 code（首次运行进入 API 配置向导）
chen code --config   # 重新配置 API
chen code --mock     # 离线演示（无需 API）
```

> `install.sh` 自动识别普通 Linux 容器 / Termux（`PREFIX` 含 `com.termux`）。
> 仅用 Python 标准库（urllib），不需要 `requests` 或额外 pip 包。
> 以后重新部署/覆盖了 `chen` 启动器，再跑一次 `bash install.sh` 即可恢复 `chen code`。

## 直接运行（不安装）

```bash
cd /root/默认工作区/chen-code
python3 chen_code.py            # 首次运行进入配置向导
python3 chen_code.py --config   # 重新配置
python3 chen_code.py --mock     # 离线演示（无需 API，测试界面/工具）
```

首次运行向导会问三项：
1. API Base URL（OpenAI 兼容，默认 `https://api.openai.com/v1`）
2. API Key（隐藏输入，或设环境变量 `CHEN_CODE_API_KEY`）
3. 模型名（如 `gpt-4o-mini`、`deepseek-v4.1-flash`）

任何兼容 OpenAI `/chat/completions` 的服务都可用（含本地 llama-server：把 Base URL 填 `http://127.0.0.1:8080/v1`，模型填 `尘`）。

## 命令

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

输入用三引号 `"""..."""` 包裹可写多行；行尾加 `\` 可续行。

## 示例

```
> 帮我写个 Python 函数，判断一个数是不是质数
（返回代码 + 解释）

> /save /tmp/is_prime.py
已写入 /tmp/is_prime.py（... 字符）

> /file ./README.md  用一句话总结这个文件
（附上 README 内容，模型总结）

> 在当前目录建一个 foo 子目录，里面写一个 hello.txt
（模型调用 list_dir → write_file）
```

## 目录

```
chen-code/
├── chen_code.py   主程序（单文件）
└── README.md      本说明
配置：~/.config/chen-code/{config.json(600), history.jsonl}
```
