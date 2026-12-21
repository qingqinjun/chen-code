# 尘 code（chen code）

一个类似 Qwen Code / Claude Code 的**终端编码助手**。界面使用与 `chen` 相同的 Pi 全屏 TUI（Pi 1.10.0），但拥有**独立配置、独立会话、在线 API 模型和独立「尘 code」标题**；部署后在终端输入 `chen code` 即可启动。

仓库：<https://github.com/qingqinjun/chen-code>

## 一键开始（只需访问 GitHub）

本仓库包含全部安装脚本、一键下载脚本和自带插件；模型文件（约 2.6GB）托管在魔搭 CDN，`pull-model.sh` 会自动下载，**不需要另外去魔搭找地址**。直接照着下面做即可：

```bash
git clone --depth 1 https://github.com/qingqinjun/chen-code.git
cd chen-code
bash install.sh          # 安装 chen code + 把联网搜索/玄学随机/人味写作/视觉插件装到 chen 与 chen code
bash pull-model.sh       # 一键下载模型、对话模板、使用说明并更新插件（断点续传，默认到 AI模型 文件夹）
chen code                # 启动尘 code（首次按提示配置在线 API）；或输入 chen 启动本地尘
```

安装后也可以直接用快捷命令（等价于 `bash pull-model.sh`）：

```bash
chen code pull           # 或 chen pull
```

只取下载脚本、不克隆整个仓库（从 GitHub 获取脚本）：

```bash
curl -fsSL https://raw.githubusercontent.com/qingqinjun/chen-code/main/pull-model.sh -o /tmp/pull-model.sh
bash /tmp/pull-model.sh "/storage/emulated/0/AI模型"
```

> 模型文件本身（`尘-v2-EQ轻代码写作-Q4_K_M.gguf` 等）因体积放在魔搭：<https://modelscope.cn/models/qingqinjun/chen-spark26-4b-q4-km>；GitHub 仓库里放的是下载脚本、插件与说明。你只需记住 GitHub 这个入口，命令会自动从魔搭拉取。Cherry Studio 直接识图的配置见下文「Cherry Studio 等客户端直接识图（视觉桥接代理）」。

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
chen code pull       # 一键从魔搭拉取模型并自动安装自带插件（同 chen pull，支持断点续传）
chen code download   # pull 的别名
```

> `install.sh` 自动识别普通 Linux 容器 / Termux（`PREFIX` 含 `com.termux`）。
> 仅用 Python 标准库（urllib），不需要 `requests` 或额外 pip 包。
> 界面由 Pi（`pi` 命令，chen 部署时已安装）提供；如 `pi` 不在默认位置，可用 `CHEN_CODE_PI_BIN` 指定。
> 以后重新部署/覆盖了 `chen` 启动器，再跑一次 `bash install.sh` 即可恢复 `chen code`。

## 配置

首次运行 `chen code` 会进入配置向导，询问三项：
1. **API Base URL**（OpenAI 兼容，默认 `https://api.openai.com/v1`）
2. **API Key**（隐藏输入，或设环境变量 `CHEN_CODE_API_KEY`）
3. **模型名**（如 `gpt-4o-mini`、`deepseek-v4.1-flash`；输入 `all` 会自动请求该 Base URL 的 `/models`，列出全部模型供你选择一个作为当前模型，其余自动加入云端模型列表；获取失败会提示「请手动添加模型名」并让你手动输入）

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

## 自带插件

安装 `chen code` 时会把以下插件同时装到 **chen**（`~/.pi/agent`）和 **chen code**（`~/.config/chen-code/pi-agent`）的 Pi agent 目录，两边都能直接用；运行 `chen pull` / `chen code pull` 快捷下载时也会自动下载并安装这些插件。

### 1. 联网搜索（`pi-extensions/web-tools.ts`）

注册两个模型可调用的工具（无需 API Key），同时提供对话界面里可直接输入的斜杠命令：

- `web_search`：用必应 RSS 搜索互联网，返回标题、链接、摘要；参数 `query`、可选 `max_results`（1-10，默认 5）。
- `web_fetch`：抓取指定 URL 的网页正文（自动去 HTML 标签，也支持文本/JSON），返回标题与正文；参数 `url`、可选 `max_chars`（500-20000，默认 8000）。
- **命令 `/search <关键词>`**：直接联网搜索，结果显示在对话中并加入上下文，之后可以继续追问；`/search 3 关键词` 可指定返回条数（1-10）。
- **命令 `/fetch <URL> [最大字符数]`**：抓取指定网页正文并加入对话上下文。

使用示例：输入 `/search 今天的科技新闻` 查看搜索结果；或直接问「帮我搜一下 XXX 最新消息」让模型自动调用 `web_search`，需要细读某条结果时再用 `web_fetch`。

### 2. 玄学随机取象（`pi-extensions/yixue-tools.ts`）

用真随机打破“模型总是按套路选数/写角色”的毛病；核心是把随机数、抽法和卦象交给脚本，模型只负责按结果做创作取象。

- 工具 `random_number` + 命令 `/random [min] [max]`：密码学安全的真随机整数，默认 1–100（`/random 100` 等价 1–100）。用户要求随机报数、抽签、在选项里随机选一个时，模型调用工具，不自己猜数。
- 工具 `yixue_cast` + 命令 `/divine [问题]`：
  - **第一层**：脚本用真随机抽取方法，六选一：六爻、梅花易数、六壬、奇门遁甲、四柱八字、紫微斗数；只有用户明确指定方法时才由模型传 `method`。
  - **第二层**：六爻（三枚硬币六次）、梅花易数（随机取数）、六壬（随机取象）由脚本起卦/起课；奇门遁甲、四柱八字、紫微斗数属于时间起局，脚本给出准确时间（Asia/Shanghai），由模型根据该时间自行排盘起局。
- 在写作卡住、主角/反派行动套路化、需要新的意象扰动时使用；卦象只作创作取象，不作确定性预测。模型会结合既有设定给出 2–3 个具体、可执行、不套路的走向。
- 示例：`/random 1 100`、`/divine 主角雨夜发现了旧账本，下一步怎么走？`；或直接说“随机报个数/我没思路了，起一卦帮我”。

### 3. 人味写作（`pi-skills/human-writing/SKILL.md` + `pi-prompts/humanize.md`）

- 技能 `human-writing`：写小说、故事、文章、文案或润色/改写时自动加载，核心是具体细节、长短句交错、情绪靠情境、去 AI 腔与套话，并附去 AI 味清单和改写流程。
- 命令 `/humanize <文字或要求>`：提示词模板，直接对文本做“人味改写”（保持原意与事实、不编造）。
- 在 Pi 中也可以用 `/skill:human-writing` 显式调用技能。

### 4. 视觉描述（`pi-extensions/vision-tools.ts` + `start-llava.sh`）

注册工具 `vision_describe` 和配置命令 `/vision`，让模型查看图片并描述/回答问题。两种后端共用 OpenAI 兼容 `/chat/completions`，配置同时供 chen 与 chen code 使用（默认存 `~/.config/chen/vision.json`，600 权限，可用环境变量 `VISION_BASE_URL` / `VISION_MODEL` / `VISION_API_KEY` 覆盖）：

- **在线视觉 API（推荐，省资源）**：在 chen / chen code 里运行 `/vision` → 选择“设置在线视觉 API（OpenAI 兼容）”，填入 Base URL、支持图片输入的模型名和 API Key（隐藏输入）。例如兼容 OpenAI 的视觉模型。
- **本地 LLaVA（不需要视觉 API Key）**：准备配套的 LLaVA GGUF 主模型与 `mmproj` 投影文件（本项目不附带，需自行下载），然后：

```bash
bash start-llava.sh /path/to/llava.gguf /path/to/mmproj.gguf 8081
# 然后在 chen / chen code 里运行 /vision → 选择“设置本地 LLaVA”
# URL 填 http://127.0.0.1:8081/v1，模型名填 llava（与脚本 --alias 对应）
```

`start-llava.sh` 会调用本机支持 `--mmproj` 的 llama-server（默认 `/root/.cache/chen-llama/llama-server`，也可用 `LLAMA_SERVER` 指定），日志和 PID 分别在 `/tmp/llava-server.log`、`/tmp/llava-server.pid`。本地 LLaVA 在手机上会额外占内存/算力，建议空闲时用或优先选在线视觉 API。

使用示例：
- 「用 `vision_describe` 看看 `screenshots/error.png` 里报了什么错」
- 「用 `vision_describe` 看一下这张 UI 截图，`prompt` 填：布局有什么问题」

## Cherry Studio 等客户端直接识图（视觉桥接代理）

GGUF 权重本身是纯文本模型，不能把插件“写进权重”。这里的做法是把视觉桥接做进 **chen 的对外服务**：`start.sh` 启动时让 `llama-server` 监听内部端口 `18080`，对外仍由 [vision_proxy.mjs](vision_proxy.mjs) 占用原来的 `8080`（同一路径前缀与 HTTPS 证书，`chen --url` / Cherry 里的 Base URL 不变）。

代理行为：
- **无图请求**：原样（含流式）转发给主模型，不调用视觉后端，等同于默认关闭；
- **带图请求**（OpenAI `image_url`，如 Cherry 发来的图片）：调用 `/vision` 配置的视觉后端得到图片内容描述（含用户问题），把图片替换为文本描述后交给「尘」，所以 Cherry 里就像模型直接看图一样；
- 视觉后端未配置时，带图请求返回 502 和明确提示，纯文本对话不受影响；
- 同一张图片 + 同一提示会在当前代理进程内缓存描述，多轮对话历史里的旧图片不会反复调用视觉模型。
- 设置 `CHEN_VISION_PROXY=0` 可关闭代理（恢复 llama-server 直接监听 8080）。

使用步骤：
1. 先在 `chen` 或 `chen code` 中运行 `/vision` 配置在线视觉 API（OpenAI 兼容，需支持图片输入）；或者用 `start-llava.sh` 启动本地 LLaVA 并设置为本地 LLaVA（见上一节）。
2. 正常启动 `chen`（或 `bash start.sh`）。启动日志里会看到“视觉桥接：已启用”。`chen --url` 输出的 OpenAI Base URL 不变，Cherry 无需改地址。
3. 在 Cherry Studio 的模型设置里给「尘」勾选「视觉 / 图片输入」能力（Cherry 需要知道这个模型可接收图片，否则可能隐藏图片上传按钮）。之后直接发图片即可。
4. 停止服务继续用 `stop.sh`（会同时停止视觉桥接代理和 llama-server）。

> 注意：若使用在线视觉 API，图片会发给该视觉服务；隐私图片请改用本地 LLaVA。`start.sh` 与 `stop.sh` 的代理接入改动位于部署目录（`/storage/emulated/0/AI模型/06_模型/尘-基座试用/`），原文件已备份为 `*.bak-vision-proxy`。

## 加密对话与自动归档

- 退出或切换对话（`/exit`、`/chen-new`、内置 `/new`、`/resume`、Ctrl+C）时，当前对话会更新到**同一个**加密压缩包 `/storage/emulated/0/AI工作区/会话/聊天记录.zip`，并清理共享目录里的明文会话文件。所有对话都在这个 zip 里，不再每个对话生成一个单独的 zip。
- 压缩包内部结构：`index.json`（全部对话列表：标题、条数、时间等）+ `conversations/<对话名>.jsonl`（每个对话一个文件）。`/chat`、`/chat <名字>`、`/name chat`、`/kill chat` 都只操作这一个压缩包里的条目。
- 首次退出若尚未设置加密，会提示设置盐与密码；也可以随时用 `/chat setting` 设置。配置只保存盐和派生密钥（`~/.config/chen/chat/salt.txt`、`archive_key.txt`，600 权限），不保存明文密码。修改盐或密码时会自动重新加密现有 zip。
- 旧版本留下的“每个对话一个 zip”会在下次归档/列表/恢复/改名/删除时自动合并进 `聊天记录.zip`（合并成功后删除旧分文件 zip）；旧 `chat.py` 的 CSV2 二进制存档不兼容。
- **真正的 ZIP 加密**：标准 ZipCrypto 压缩包；ZIP 密码 = `PBKDF2-HMAC-SHA256(密码, 盐, 200000, 32 字节)` 的 64 位十六进制字符串，不是原始密码。所以手动解压时原密码打不开，必须先计算哈希：
  ```bash
  python3 -c "import hashlib; print(hashlib.pbkdf2_hmac('sha256', b'你的密码', b'你的盐', 200000, 32).hex())"
  ```
  把输出作为 ZIP 密码；盐也可查看 `~/.config/chen/chat/salt.txt`。解开后是一个 `聊天记录.zip`：`index.json` 列出全部对话，`conversations/` 下是每个对话的 `.jsonl` 内容。
- 初始标题从前 10 条用户消息中最早有实质内容的一句提炼（最多 10 字）；同名自动加序号，也可用 `/name chat` 改名。
- 命令：
  - `/chat setting`：设置/修改盐与密码（隐藏输入）
  - `/chat`：列出 `聊天记录.zip` 里的全部对话（回车后输入密码）
  - `/chat <名字>`：解密并读取/导入该对话到当前会话
  - `/kill chat <名字>`：回车后输入密码，再二次确认从压缩包删除该对话
  - `/name chat <旧名字> <新名字>`：回车后输入密码，无需二次确认，修改压缩包内该对话名

## 提示词与界面

- 系统提示词（追加到 Pi 的系统提示）：`prompts/APPEND_SYSTEM.md`，部署时写入 `~/.config/chen-code/pi-agent/APPEND_SYSTEM.md`。包含身份、理解→计划→实现→验证→报告的工作循环、编辑约束、安全边界、工具使用、沟通风格与特殊情况。
- 欢迎页/启动菜单由 `pi-extensions/chen-code.ts` 渲染：`✻ 尘 code` 标题、模型、工作目录、Tips 与快捷指令提示（`/new` `/resume` `/chat` `/help` `/exit` 等）。
- 参考了 [Claude Code](https://github.com/anthropics/claude-code)、[Qwen Code](https://github.com/QwenLM/qwen-code)、[OpenAI Codex](https://github.com/openai/codex) 的公开提示词与启动界面思路，并结合尘 code 的在线 API 与 Pi 工具集做了适配。

## 指令（与 chen 对齐，适配在线 API）

| 指令 | 说明 |
| --- | --- |
| `/exit` | 退出尘 code |
| `/chen-new` | 开始新会话（内置 `/new` 也可用） |
| `/create-key [备注名]` | 设置/更新在线 API Key（隐藏输入，不回显） |
| `/URL [setting]` | 查看当前在线 API Base URL；`/URL setting` 设置新的 Base URL |
| `/url` | `/URL` 的别名 |
| `/kill key <名称>` | 清除已保存的在线 API Key |
| `/kill chat <对话名称>` | 从 `聊天记录.zip` 删除指定对话（回车后输入密码，再二次确认） |
| `/chat setting` | 设置/修改加密对话的盐与密码（隐藏输入） |
| `/chat` | 列出 `聊天记录.zip` 中全部对话（回车后输入密码） |
| `/chat <名字>` | 解密并读取/导入某个对话 |
| `/name chat <旧名> <新名>` | 重命名压缩包内某个对话（回车后输入密码，无需二次确认） |
| `/ctx [N]` | 查看或修改在线模型的上下文窗口 `contextWindow`（默认 128000） |
| `/t [N]` | 线程数设置（在线 API 不适用，仅 chen 本地 llama-server 使用） |
| `/models` | 列出当前在线模型与已添加的云端模型 |
| `/add-model` | 添加一个 OpenAI 兼容云端模型（URL、模型名可输入 `all` 自动获取该 URL 全部模型、API Key 不回显；获取失败提示手动添加） |
| `/del-model <名称>` | 删除一个云端模型 |
| `/chen-model` | 切换当前在线模型或已添加的云端模型（`/model` 内置为选择器） |

> 与 chen 的区别：chen 的 `/create-key`、`/kill key`、`/URL setting`、`/ctx`、`/t` 面向本地 llama-server；
> 尘 code 是纯在线 API 工具，因此 `/create-key`、`/kill key`、`/URL setting`、`/ctx` 改为管理尘 code 自己的在线 API 配置，
> `/t` 保留指令名但提示在线 API 不适用；`/models`、`/add-model`、`/del-model`、`/chen-model` 管理额外的云端模型并保存到 `~/.config/chen-code/config.json`。
> `/add-model` 和 `chen code --config` 的模型名输入 `all` 时，会调用该 URL 的 `/models`（先试 `{base}/models`，必要时再试 `{base}/v1/models`，带 `Authorization: Bearer <Key>`）自动获取全部模型；获取失败则提示「请手动添加模型名」。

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
├── install.sh     部署与 chen code 快捷启动安装（并安装自带插件到 chen / chen code）
├── pull-model.sh  一键从魔搭拉取模型并安装插件（chen pull / chen code pull 调用）
├── install-plugins.sh  把自带插件安装到 chen 与 chen code 的 Pi agent 目录
├── start-llava.sh  本地 LLaVA 视觉服务启动脚本（供 vision_describe 使用）
├── prompts/APPEND_SYSTEM.md     尘 code 系统提示词
├── pi-extensions/chen-code.ts   Pi 扩展：chen 同款指令集 + 欢迎页 + 自定义标题
├── pi-extensions/chen-chat.ts   共用模块：加密对话自动归档、ZIP 加解密、/chat /kill /name 逻辑
├── pi-extensions/web-tools.ts   自带插件：/search、/fetch 命令 + web_search/web_fetch 工具
├── pi-extensions/yixue-tools.ts 自带插件：/random、/divine 命令 + random_number/yixue_cast 工具（真随机与玄学取象）
├── pi-extensions/vision-tools.ts 自带插件：vision_describe 视觉描述 + /vision 配置
├── pi-skills/human-writing/SKILL.md   自带插件：人味写作技能
├── pi-prompts/humanize.md       自带插件：/humanize 提示词模板
└── README.md      本说明

~/.config/chen-code/
├── config.json                 在线 API 配置（600 权限）
└── pi-agent/                   尘 code 专属的 Pi agent 目录（与 chen 隔离）
    ├── models.json             provider chen-code（apiKey: $CHEN_CODE_API_KEY）
    ├── settings.json           默认 provider/model、全屏 TUI、安静启动等
    ├── APPEND_SYSTEM.md        尘 code 系统提示词（工作准则）
    ├── extensions/chen-code.ts 界面欢迎页/标题 + chen 同款指令集
    ├── extensions/web-tools.ts 联网搜索/网页抓取插件
    ├── extensions/vision-tools.ts 视觉描述 vision_describe + /vision
    ├── skills/human-writing/   人味写作技能
    └── prompts/humanize.md     /humanize 命令
```
