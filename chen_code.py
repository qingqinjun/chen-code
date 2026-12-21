#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
chen code —— 一个类似 Qwen Code / Claude Code 的终端编码助手（agentic CLI）。

特性：
  - 调用在线 OpenAI 兼容 API（base_url / api_key / model 由配置提供，密钥不写进代码）
  - agentic：模型可调用工具读文件、列目录、写文件、执行只读/受控命令
  - 代码生成 + 解释：回复里的 ```代码块``` 会高亮提示，可用 /save 存到文件
  - 多行输入、对话历史、/file 引用文件内容

用法：
  python3 chen_code.py            # 首次运行进入配置向导
  python3 chen_code.py --config   # 重新配置
  python3 chen_code.py --mock     # 离线演示（无需 API，测试界面/工具）

配置存 ~/.config/chen-code/config.json（权限 600），密钥从环境变量 CHEN_CODE_API_KEY
或向导输入读取，绝不写进源码。
"""
import os
import sys
import json
import getpass
import argparse
import shutil
import subprocess
import urllib.error
import urllib.request
from pathlib import Path

# 仅使用标准库（urllib），不需要额外安装 requests，Termux / 本地都可直接运行。

CONFIG_DIR = Path(os.environ.get("CHEN_CODE_CONFIG_DIR", "~/.config/chen-code")).expanduser()
CONFIG_FILE = CONFIG_DIR / "config.json"
HISTORY_FILE = CONFIG_DIR / "history.jsonl"
# 独立于 chen 的 Pi agent 目录（settings/模型/身份提示/扩展/会话都隔离）
AGENT_DIR = CONFIG_DIR / "pi-agent"
DEFAULT_BASE = "https://api.openai.com/v1"
DEFAULT_CONTEXT_WINDOW = 128000
DEFAULT_MAX_TOKENS = 16384
VERSION = "0.2.0"

HELP_TEXT = """尘 code —— 终端编码助手（Pi 全屏界面，类似 chen / Qwen Code / Claude Code）

用法:
  chen code                    启动尘 code 全屏界面（首次运行进入 API 配置向导）
  chen code --config           重新配置在线 API（Base URL / API Key / 模型；模型输入 all 可自动获取该 URL 的全部模型）
  chen code --setup            只生成 Pi 独立配置并退出（不启动界面）
  chen code pull [目录]        一键从魔搭拉取尘模型（同 chen pull，支持断点续传）
  chen code download [目录]    pull 的别名
  chen code --simple [--mock]  旧版简单终端 REPL（--mock 为离线演示）
  chen code --help             显示本帮助
  chen code [Pi 参数...]       其余参数透传给 Pi，例如 --print "..." / --continue / --resume

环境变量:
  CHEN_CODE_API_KEY / CHEN_CODE_BASE_URL / CHEN_CODE_MODEL  临时覆盖在线 API 配置
  CHEN_CODE_PI_BIN            指定 pi 可执行文件路径
  CHEN_CODE_CONFIG_DIR        配置目录（默认 ~/.config/chen-code）
"""

# 注入到 Pi 系统提示的身份说明（写入独立 agent 目录的 APPEND_SYSTEM.md）
APPEND_SYSTEM = """# 身份（尘 code）
- 你是「尘 code」，一个运行在用户终端里的中文编码助手（在线 API），擅长代码生成、解释与轻量工程协助。
- 用户叫你“尘 code”“尘code”“chen code”等，是在称呼你；不要把这个名字当成用户的名字。
- 被问到“你是谁 / 你叫什么名字”时，回答：“我是尘 code，你的终端编码助手。”
- 默认用中文回复，回答简洁直接；写代码时给出完整可运行的代码（```语言 代码块），并用一小段话解释关键点。
- 修改文件前先读取原内容；不臆造文件内容或执行结果；执行有副作用的命令前先确认。
"""

# Pi 扩展：自定义启动头部与终端标题，让尘 code 成为独立界面（不影响 chen 的 ~/.pi/agent）
EXTENSION_TS = r'''export default function (pi: any) {
  pi.on("session_start", async (_event: any, ctx: any) => {
    if (ctx.mode !== "tui") return;
    if (ctx.ui && typeof ctx.ui.setTitle === "function") {
      ctx.ui.setTitle("尘 code");
    }
    if (ctx.ui && typeof ctx.ui.setHeader === "function") {
      ctx.ui.setHeader((_tui: any, theme: any) => ({
        render(_width: number): string[] {
          const title = theme.fg("accent", "尘 code");
          const sub = theme.fg("muted", "  终端编码助手 · 在线 API");
          const hint = theme.fg("dim", "输入需求开始，/help 查看命令；/exit 或 Ctrl+C 退出");
          return ["", "  " + title + sub, "  " + hint, ""];
        },
        invalidate() {},
      }));
    }
  });

  pi.registerCommand("exit", {
    description: "退出尘 code",
    handler: async (_args: any, ctx: any) => {
      try { ctx.ui.notify("正在退出尘 code ...", "info"); } catch {}
      ctx.shutdown();
    },
  });
}
'''

SYSTEM_PROMPT = """你是「尘 code」，一个运行在用户终端里的编码助手。你的行为类似 Claude Code / Qwen Code：
- 直接、简洁，用中文回复（用户用中文时）。
- 用户要求写代码时，给出可运行的代码（用 ```语言 代码块），并在代码后用一小段话解释关键点；不要长篇大论。
- 你可以调用工具读取本地文件、列目录、写文件、执行受控命令。需要看文件内容时先调用 read_file，不要凭空猜测。
- 修改文件前先读取原内容，写文件要用 write_file 给出完整内容。
- 执行命令要谨慎，只做用户要求的、非破坏性的操作；run_command 会要求用户确认。
- 一次只做必要的工具调用，拿到结果后给出结论。不要臆造文件内容或执行结果。"""

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "读取本地文本文件内容（最多 20000 字符）。",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string", "description": "文件绝对路径或相对当前目录的路径"}},
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_dir",
            "description": "列出本地目录内容。",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string", "description": "目录路径，默认当前目录"}},
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "把完整内容写入本地文件（覆盖）。调用前通常应先 read_file。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "目标文件路径"},
                    "content": {"type": "string", "description": "要写入的完整文件内容"},
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_command",
            "description": "执行一条 shell 命令并返回输出（需用户确认；只读/非破坏性优先）。",
            "parameters": {
                "type": "object",
                "properties": {"command": {"type": "string", "description": "要执行的 shell 命令"}},
                "required": ["command"],
            },
        },
    },
]


# ---------------------------------------------------------------- 配置
def atomic_write_json(path: Path, data: dict, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp~")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def load_config():
    if CONFIG_FILE.exists():
        try:
            return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _model_endpoints(base_url: str):
    """OpenAI 兼容的模型列表端点候选（基于 /v1、/models 或裸域名）。"""
    b = str(base_url or "").strip().rstrip("/")
    if b.endswith("/chat/completions"):
        b = b[: -len("/chat/completions")]
    if b.endswith("/models"):
        return [b]
    out = [b + "/models"]
    if not b.endswith("/v1"):
        out.append(b + "/v1/models")
    seen = []
    for u in out:
        if u not in seen:
            seen.append(u)
    return seen


def _extract_model_ids(payload):
    items = None
    if isinstance(payload, list):
        items = payload
    elif isinstance(payload, dict):
        for key in ("data", "models", "result", "items"):
            v = payload.get(key)
            if isinstance(v, list):
                items = v
                break
    ids = []
    for item in items or []:
        if isinstance(item, str):
            v = item
        elif isinstance(item, dict):
            v = item.get("id") or item.get("name") or item.get("model") or item.get("model_name")
        else:
            v = None
        if isinstance(v, str):
            v = v.strip()
            if v and v not in ids:
                ids.append(v)
    return ids


def fetch_model_ids(base_url, api_key="", timeout=15):
    """GET /models 获取该 API 的全部模型 id；返回 (ids, error)。"""
    errors = []
    for endpoint in _model_endpoints(base_url):
        headers = {"Accept": "application/json", "User-Agent": "chen-code"}
        if api_key:
            headers["Authorization"] = "Bearer " + str(api_key)
        req = urllib.request.Request(endpoint, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", "replace")
            try:
                data = json.loads(raw)
            except Exception:
                errors.append(f"{endpoint}: 返回不是 JSON")
                continue
            ids = _extract_model_ids(data)
            if ids:
                return ids, ""
            errors.append(f"{endpoint}: 返回中没有模型列表")
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", "replace")[:120]
            except Exception:
                pass
            errors.append(f"{endpoint}: HTTP {e.code} {detail}".strip())
        except Exception as e:
            errors.append(f"{endpoint}: {e}")
    return [], "; ".join(errors[-2:])[:300]


def setup_config(force=False):
    cfg = load_config()
    if cfg and not force:
        return cfg
    old = cfg or {}
    print("== 尘 code 配置向导 ==")
    base_default = os.environ.get("CHEN_CODE_BASE_URL", "").strip() or old.get("base_url") or DEFAULT_BASE
    base = input(f"API Base URL（OpenAI 兼容，回车用 {base_default}）: ").strip() or base_default
    key_env = os.environ.get("CHEN_CODE_API_KEY", "").strip()
    old_key = old.get("api_key", "")
    if key_env:
        print("API Key: 已从环境变量 CHEN_CODE_API_KEY 读取")
        key = key_env
    else:
        prompt = "API Key（隐藏输入，回车沿用已保存的 Key）: " if old_key else "API Key（隐藏输入）: "
        entered = getpass.getpass(prompt).strip()
        key = entered or old_key
    model_default = os.environ.get("CHEN_CODE_MODEL", "").strip() or old.get("model") or "gpt-4o-mini"
    model = ""
    fetched_models = None
    while not model:
        entered = input(
            f"模型名（如 gpt-4o-mini / deepseek-v4.1-flash；输入 all 自动获取该 URL 的全部模型，回车用 {model_default}）: "
        ).strip()
        if entered.lower() == "all":
            print("正在获取该 API 的模型列表...")
            ids, err = fetch_model_ids(base, key)
            if not ids:
                print(f"获取模型列表失败：{err or '未知错误'}")
                print("获取失败，请手动添加模型名：")
                continue
            print(f"获取到 {len(ids)} 个模型：")
            for i, mid in enumerate(ids, 1):
                print(f"  {i}. {mid}")
            choice = input(f"请选择要使用的模型（输入编号或模型名，回车用第 1 个 {ids[0]}）: ").strip()
            if not choice:
                model = ids[0]
            elif choice.isdigit() and 1 <= int(choice) <= len(ids):
                model = ids[int(choice) - 1]
            elif choice in ids:
                model = choice
            else:
                print(f"列表里没有「{choice}」，请重新输入模型名（或输入 all 重新获取）。")
                continue
            fetched_models = ids
            break
        if entered:
            model = entered
        elif model_default:
            model = model_default
        else:
            print("模型名不能为空，请重新输入。")
    cfg = {"base_url": base.rstrip("/"), "api_key": key, "model": model}
    for k in ("context_window", "max_tokens"):
        if k in old:
            cfg[k] = old[k]
    old_extras = old.get("extra_models")
    if isinstance(old_extras, list):
        cfg["extra_models"] = old_extras
    if fetched_models:
        # 输入 all 成功获取后：选中的作为主模型，其余全部存为云端模型，方便 /model 切换。
        norm_base = base.rstrip("/")
        keep = []
        if isinstance(old_extras, list):
            for m in old_extras:
                if not isinstance(m, dict):
                    continue
                bu = str(m.get("base_url") or m.get("baseUrl") or "").rstrip("/")
                if bu == norm_base:
                    continue
                if str(m.get("id") or "").strip() == model:
                    continue
                keep.append(m)
        existing = {str(m.get("id") or "").strip() for m in keep if isinstance(m, dict)}
        ctx_w = int(cfg.get("context_window", DEFAULT_CONTEXT_WINDOW))
        max_t = int(cfg.get("max_tokens", DEFAULT_MAX_TOKENS))
        for mid in fetched_models:
            if mid == model or mid in existing:
                continue
            keep.append({
                "id": mid, "name": mid, "base_url": norm_base, "api_key": key,
                "context_window": ctx_w, "max_tokens": max_t,
            })
        cfg["extra_models"] = keep
        other = len([m for m in fetched_models if m != model])
        if other:
            print(f"已把其余 {other} 个模型加入云端模型列表（可用 /model 或 /chen-model 切换）。")
    atomic_write_json(CONFIG_FILE, cfg)
    print(f"配置已保存到 {CONFIG_FILE}（权限 600）")
    return cfg


def effective_config(cfg):
    """在配置基础上应用环境变量覆盖，并补齐默认值。"""
    out = dict(cfg or {})
    env_base = os.environ.get("CHEN_CODE_BASE_URL", "").strip()
    env_key = os.environ.get("CHEN_CODE_API_KEY", "").strip()
    env_model = os.environ.get("CHEN_CODE_MODEL", "").strip()
    out["base_url"] = (env_base or out.get("base_url") or DEFAULT_BASE).rstrip("/")
    out["api_key"] = env_key or out.get("api_key") or ""
    out["model"] = env_model or out.get("model") or "gpt-4o-mini"
    out.setdefault("context_window", DEFAULT_CONTEXT_WINDOW)
    out.setdefault("max_tokens", DEFAULT_MAX_TOKENS)
    return out


def load_append_system():
    """加载提示词文件（prompts/APPEND_SYSTEM.md）；找不到时回退到内置精简版。"""
    p = Path(__file__).resolve().parent / "prompts" / "APPEND_SYSTEM.md"
    if not p.exists():
        p = Path("/root/默认工作区/chen-code/prompts/APPEND_SYSTEM.md")
    if p.exists():
        try:
            text = p.read_text(encoding="utf-8").strip()
            if text:
                return text + "\n"
        except Exception:
            pass
    return APPEND_SYSTEM


def sync_pi_agent(cfg):
    """生成尘 code 专用的 Pi agent 目录（与 chen 的 ~/.pi/agent 隔离）。
    在线 API 密钥不写入 models.json，使用 $CHEN_CODE_API_KEY 环境变量插值。"""
    agent_dir = AGENT_DIR
    (agent_dir / "extensions").mkdir(parents=True, exist_ok=True)

    model = cfg["model"]
    models = {
        "$schema": "https://pi.dev/schemas/models.schema.json",
        "providers": {
            "chen-code": {
                "name": "尘 code",
                "baseUrl": cfg["base_url"].rstrip("/"),
                "api": "openai-completions",
                "apiKey": "$CHEN_CODE_API_KEY",
                "models": [
                    {
                        "id": model,
                        "name": model,
                        "reasoning": False,
                        "contextWindow": int(cfg.get("context_window", DEFAULT_CONTEXT_WINDOW)),
                        "maxTokens": int(cfg.get("max_tokens", DEFAULT_MAX_TOKENS)),
                    }
                ],
            }
        },
    }
    atomic_write_json(agent_dir / "models.json", models)

    settings_path = agent_dir / "settings.json"
    settings = {}
    if settings_path.exists():
        try:
            loaded = json.loads(settings_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                settings = loaded
        except Exception:
            settings = {}
    settings["$schema"] = "https://pi.dev/schemas/settings.schema.json"
    settings["defaultProvider"] = "chen-code"
    settings["defaultModel"] = model
    settings.setdefault("defaultThinkingLevel", "off")
    settings.setdefault("hideThinkingBlock", False)
    settings.setdefault("tuiMode", "fullscreen")
    settings.setdefault("quietStartup", "header")
    settings.setdefault("compaction", {"enabled": True})
    atomic_write_json(settings_path, settings)

    # 身份提示（APPEND_SYSTEM.md）
    (agent_dir / "APPEND_SYSTEM.md").write_text(load_append_system(), encoding="utf-8")

    # 扩展 / 技能 / 提示词模板：优先从部署目录加载，找不到时回退源码仓库
    src_root = Path(__file__).resolve().parent
    if not (src_root / "pi-extensions").is_dir():
        alt = Path("/root/默认工作区/chen-code")
        if (alt / "pi-extensions").is_dir():
            src_root = alt

    ext_src_dir = src_root / "pi-extensions"
    copied_any_ext = False
    if ext_src_dir.is_dir():
        for f in sorted(ext_src_dir.glob("*.ts")):
            shutil.copyfile(f, agent_dir / "extensions" / f.name)
            copied_any_ext = True
    if not copied_any_ext:
        # 兜底：至少保留内嵌的精简扩展（仅自定义头部与 /exit）
        (agent_dir / "extensions" / "chen-code.ts").write_text(EXTENSION_TS, encoding="utf-8")

    # 技能（skills/<name>/SKILL.md）：人味写作等
    skills_src = src_root / "pi-skills"
    if skills_src.is_dir():
        for sk in sorted(skills_src.iterdir()):
            if sk.is_dir() and (sk / "SKILL.md").exists():
                dst = agent_dir / "skills" / sk.name
                dst.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(sk / "SKILL.md", dst / "SKILL.md")

    # 提示词模板（prompts/<name>.md → /name 命令）：/humanize 等
    prompts_src = src_root / "pi-prompts"
    if prompts_src.is_dir():
        (agent_dir / "prompts").mkdir(parents=True, exist_ok=True)
        for f in sorted(prompts_src.glob("*.md")):
            shutil.copyfile(f, agent_dir / "prompts" / f.name)
    return agent_dir


def find_pi():
    """定位 Pi 可执行文件：环境变量 > PATH > chen-tools 缓存 > Termux/本机常见位置。"""
    cands = []
    env = os.environ.get("CHEN_CODE_PI_BIN", "").strip()
    if env:
        cands.append(env)
    w = shutil.which("pi")
    if w:
        cands.append(w)
    home = Path.home()
    prefix = os.environ.get("PREFIX", "")
    if prefix:
        cands.append(os.path.join(prefix, "bin", "pi"))
    cands += [
        str(home / ".cache/chen-tools/pi/node_modules/.bin/pi"),
        "/root/.cache/chen-tools/pi/node_modules/.bin/pi",
        str(home / ".npm-global/bin/pi"),
        str(home / ".local/bin/pi"),
        "/usr/local/bin/pi",
        "/usr/bin/pi",
    ]
    for c in cands:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


def launch_pi(cfg, extra_args):
    """用独立 agent dir 启动 Pi（与 chen 相同的全屏界面），在线 API 由 models.json 提供。"""
    pi = find_pi()
    if not pi:
        print("[chen-code] 找不到 Pi（pi 命令）。请先部署 chen（termux/deploy.sh 会安装 Pi 1.10.0），"
              "或用 CHEN_CODE_PI_BIN 指定 pi 路径。", file=sys.stderr)
        return 1
    agent_dir = sync_pi_agent(cfg)
    env = os.environ.copy()
    env["PI_CODING_AGENT_DIR"] = str(agent_dir)
    env["CHEN_CODE_API_KEY"] = cfg.get("api_key", "")

    # 会话存档统一放共享目录（与 chen 共用）；旧的私有 sessions/ 里的记录首次启动时自动复制过去。
    session_dir = Path(
        os.environ.get("CHEN_SESSION_DIR")
        or os.environ.get("CHEN_CODE_SESSION_DIR")
        or "/storage/emulated/0/AI工作区/会话"
    )
    use_session_dir = False
    try:
        session_dir.mkdir(parents=True, exist_ok=True)
        use_session_dir = os.access(session_dir, os.W_OK)
    except Exception:
        use_session_dir = False

    cmd = [pi, "--agent-dir", str(agent_dir)]
    if use_session_dir:
        old_sessions = agent_dir / "sessions"
        if old_sessions.is_dir():
            for old in old_sessions.rglob("*.jsonl"):
                dst = session_dir / old.name
                if not dst.exists():
                    try:
                        shutil.copyfile(old, dst)
                    except Exception:
                        pass
        cmd += ["--session-dir", str(session_dir)]
    cmd += ["--provider", "chen-code", "--model", cfg["model"]]
    cmd += list(extra_args)
    os.execvpe(pi, cmd, env)


# ---------------------------------------------------------------- API
class Client:
    def __init__(self, cfg, mock=False):
        self.cfg = cfg
        self.mock = mock
        self.base = cfg.get("base_url", DEFAULT_BASE).rstrip("/")
        self.model = cfg.get("model", "gpt-4o-mini")
        self.key = cfg.get("api_key", "")

    def chat(self, messages, tools=None):
        if self.mock:
            return self._mock_reply(messages)
        url = f"{self.base}/chat/completions"
        payload = {"model": self.model, "messages": messages, "temperature": 0.3, "stream": False}
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {self.key}"}
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                body = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", errors="replace")[:400] if e.fp else ""
            raise RuntimeError(f"API {e.code}: {detail}")
        except urllib.error.URLError as e:
            raise RuntimeError(f"网络错误: {e.reason}")
        try:
            resp_json = json.loads(body)
        except Exception as e:
            raise RuntimeError(f"API 返回非 JSON: {body[:200]}")
        return resp_json["choices"][0]["message"]

    def _mock_reply(self, messages):
        # 离线演示：若上一条是工具结果，则总结；否则返回一段示例代码
        last = messages[-1]
        if last.get("role") == "tool":
            return {"role": "assistant", "content": f"（演示）已读到工具结果，长度 {len(str(last.get('content','')))} 字符。"}
        return {
            "role": "assistant",
            "content": "（离线演示模式）\n```python\ndef hello(name: str) -> str:\n    return f\"你好，{name}\"\n```\n示例函数，接收名字并返回问候语。",
        }


# ---------------------------------------------------------------- 工具执行
def tool_read_file(path: str) -> str:
    p = Path(path).expanduser()
    if not p.is_absolute():
        p = Path.cwd() / p
    if not p.exists():
        return f"[错误] 文件不存在: {p}"
    if p.stat().st_size > 200000:
        return "[错误] 文件过大（>200KB），请用更精确的路径"
    try:
        text = p.read_text(encoding="utf-8", errors="replace")
        return text[:20000]
    except Exception as e:
        return f"[错误] {e}"


def tool_list_dir(path: str) -> str:
    p = Path(path or ".").expanduser()
    if not p.is_absolute():
        p = Path.cwd() / p
    if not p.is_dir():
        return f"[错误] 不是目录: {p}"
    try:
        items = sorted(p.iterdir())
        lines = []
        for it in items[:200]:
            kind = "d" if it.is_dir() else "-"
            size = it.stat().st_size if it.is_file() else 0
            lines.append(f"{kind} {size:>10}  {it.name}")
        return "\n".join(lines) or "（空目录）"
    except Exception as e:
        return f"[错误] {e}"


def tool_write_file(path: str, content: str) -> str:
    p = Path(path).expanduser()
    if not p.is_absolute():
        p = Path.cwd() / p
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        return f"已写入 {p}（{len(content)} 字符）"
    except Exception as e:
        return f"[错误] 写入失败: {e}"


DANGEROUS = ("rm -rf", "mkfs", "dd if=", "shutdown", "reboot", ":(){", "chmod -R 777", "sudo ")


def tool_run_command(command: str) -> str:
    print(f"\n[执行命令] {command}")
    if any(d in command for d in DANGEROUS):
        return "[拒绝] 检测到危险命令，未执行"
    ans = input("确认执行？[y/N]: ").strip().lower()
    if ans != "y":
        return "[取消] 用户未确认"
    try:
        r = subprocess.run(command, shell=True, cwd=str(Path.cwd()), capture_output=True, text=True, timeout=120)
        out = (r.stdout or "") + ("\n[stderr]\n" + r.stderr if r.stderr else "")
        return (out[:20000] or f"（无输出，退出码 {r.returncode}）")
    except Exception as e:
        return f"[错误] {e}"


def execute_tool(name, args):
    try:
        if name == "read_file":
            return tool_read_file(args["path"])
        if name == "list_dir":
            return tool_list_dir(args.get("path", "."))
        if name == "write_file":
            return tool_write_file(args["path"], args["content"])
        if name == "run_command":
            return tool_run_command(args["command"])
        return f"[错误] 未知工具: {name}"
    except Exception as e:
        return f"[错误] 参数或执行失败: {e}"


# ---------------------------------------------------------------- 渲染/历史
def render_content(text: str):
    """简单渲染：把代码块用醒目分隔线包起来。"""
    parts = text.split("```")
    for i, p in enumerate(parts):
        if i % 2 == 1:
            print("  ┌─ 代码 " + "─" * 50)
            body = p.split("\n", 1)
            lang = body[0].strip() if body else ""
            code = body[1] if len(body) > 1 else p
            if lang:
                print(f"  │ [{lang}]")
            for line in code.rstrip("\n").split("\n"):
                print("  │ " + line)
            print("  └" + "─" * 58)
        else:
            for line in p.rstrip("\n").split("\n"):
                if line.strip():
                    print("  " + line)


def extract_last_code(messages):
    for m in reversed(messages):
        if m.get("role") == "assistant":
            text = m.get("content") or ""
            parts = text.split("```")
            for i in range(1, len(parts), 2):
                body = parts[i].split("\n", 1)
                code = body[1] if len(body) > 1 else parts[i]
                return code.rstrip("\n")
    return None


def append_history(role, content):
    try:
        with open(HISTORY_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps({"role": role, "content": content}, ensure_ascii=False) + "\n")
    except Exception:
        pass


# ---------------------------------------------------------------- 主循环
def read_multiline(first):
    """读取用户输入；支持三引号包裹多行，或首行以 \\ 结尾续行。"""
    lines = [first]
    buf = first.strip()
    if buf.startswith('"""') or buf.startswith("'''"):
        q = buf[:3]
        if buf.count(q) >= 2 and len(buf) > 6:
            return buf[3:-3]
        while True:
            nxt = input("... ")
            lines.append(nxt)
            if q in nxt:
                return "\n".join(lines)[3:-3]
    while lines[-1].rstrip().endswith("\\"):
        lines[-1] = lines[-1].rstrip()[:-1]
        nxt = input("... ")
        lines.append(nxt)
    return "\n".join(lines)


def show_help():
    print("命令：")
    print("  /help            显示帮助")
    print("  /clear           清空当前对话上下文")
    print("  /file <路径>     把文件内容作为下一条消息附上")
    print("  /save <路径>     把上一条回复中的代码块存到文件")
    print("  /history         查看最近历史（保存于 ~/.config/chen-code/history.jsonl）")
    print("  /config          重新配置 API")
    print("  /mock            切换离线演示模式（无需 API）")
    print("  /exit            退出")
    print("提示：输入用三引号 \"\"\"...\"\"\" 包裹可写多行；行尾加 \\ 可续行。")


def interactive(client, mock=False):
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    print("尘 code 已就绪。输入需求开始；/help 查看命令，/exit 退出。")
    if mock:
        print("[离线演示模式] 无需 API，工具调用会返回占位结果。")
    while True:
        try:
            first = input("\n> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not first:
            continue
        if first in ("/exit", "/quit", "/q"):
            break
        if first == "/help":
            show_help(); continue
        if first == "/clear":
            messages = [{"role": "system", "content": SYSTEM_PROMPT}]
            print("上下文已清空。"); continue
        if first == "/config":
            client.cfg = setup_config(force=True)
            client.base = client.cfg.get("base_url", DEFAULT_BASE).rstrip("/")
            client.model = client.cfg.get("model", "gpt-4o-mini")
            client.key = client.cfg.get("api_key", "")
            continue
        if first == "/mock":
            mock = not mock
            client.mock = mock
            print(f"离线演示模式：{'开' if mock else '关'}")
            continue
        if first == "/history":
            if HISTORY_FILE.exists():
                for l in HISTORY_FILE.read_text(encoding="utf-8").splitlines()[-10:]:
                    try:
                        d = json.loads(l)
                        print(f"[{d['role']}] {d['content'][:120]}")
                    except Exception:
                        pass
            else:
                print("（暂无历史）")
            continue
        if first.startswith("/save "):
            path = first[6:].strip()
            code = extract_last_code(messages)
            if not code:
                print("上一条回复里没有代码块")
            else:
                print(tool_write_file(path, code))
            continue
        if first.startswith("/file "):
            path = first[6:].strip()
            content = tool_read_file(path)
            first = f"请参考下面这个文件的内容：\n\n--- {path} ---\n{content}\n--- 文件结束 ---\n\n（用户未提出其它要求时，先简述文件内容。）"
        else:
            first = read_multiline(first)

        messages.append({"role": "user", "content": first})
        append_history("user", first)

        # agentic 循环：模型可能多次调用工具
        for _ in range(12):
            try:
                msg = client.chat(messages, tools=TOOLS)
            except Exception as e:
                print(f"[API 错误] {e}")
                break
            tool_calls = msg.get("tool_calls") or []
            content = msg.get("content") or ""
            if not tool_calls:
                messages.append({"role": "assistant", "content": content})
                append_history("assistant", content)
                print()
                render_content(content)
                break
            messages.append({"role": "assistant", "content": content, "tool_calls": tool_calls})
            for tc in tool_calls:
                fn = tc.get("function") or {}
                name = fn.get("name", "")
                raw = fn.get("arguments", "{}")
                try:
                    args = json.loads(raw) if isinstance(raw, str) else (raw or {})
                except Exception:
                    args = {}
                print(f"\n[调用工具] {name} {json.dumps(args, ensure_ascii=False)[:200]}")
                result = execute_tool(name, args)
                print(f"[工具结果] {result[:400]}")
                messages.append({"role": "tool", "tool_call_id": tc.get("id", ""), "content": result})
        else:
            print("[提示] 达到工具调用上限，已停止本轮。")


def main():
    argv = list(sys.argv[1:])
    force_config = False
    while argv and argv[0] == "--config":
        force_config = True
        argv = argv[1:]

    if argv and argv[0] in ("--help", "-h"):
        print(HELP_TEXT)
        return 0
    if argv and argv[0] == "--version":
        print(f"chen code {VERSION}")
        return 0

    # 快捷下载：chen code pull / download → 复用 pull-model.sh 从魔搭拉取模型
    if argv and argv[0] in ("pull", "download"):
        rest = argv[1:]
        script = Path(__file__).resolve().parent / "pull-model.sh"
        if not script.exists():
            script = Path("/storage/emulated/0/AI模型/06_模型/尘-基座试用/pull-model.sh")
        if not script.exists():
            print("[chen code] 找不到 pull-model.sh，无法拉取模型。", file=sys.stderr)
            return 1
        return subprocess.call(["bash", str(script), *rest])

    # 旧版简单终端 REPL（保留为 --simple；--mock 为离线演示）
    if argv and argv[0] in ("--simple", "--mock"):
        mock = False
        rest = []
        for a in argv:
            if a == "--mock":
                mock = True
            elif a == "--simple":
                continue
            elif a == "--config":
                force_config = True
            else:
                rest.append(a)
        if rest:
            print(f"未知参数: {' '.join(rest)}", file=sys.stderr)
            return 2
        if mock:
            cfg = {"base_url": DEFAULT_BASE, "api_key": "mock", "model": "mock"}
        else:
            cfg = effective_config(setup_config(force=force_config))
        client = Client(cfg, mock=mock)
        interactive(client, mock=mock)
        return 0

    # 只生成 Pi 独立配置，不启动界面（便于排查/脚本使用）
    if argv and argv[0] == "--setup":
        cfg = effective_config(setup_config(force=force_config))
        agent_dir = sync_pi_agent(cfg)
        print(f"Pi agent 目录: {agent_dir}")
        print(f"provider: chen-code   model: {cfg['model']}")
        print(f"base_url: {cfg['base_url']}")
        print("api_key: 已设置" if cfg.get("api_key") else "api_key: 未设置")
        return 0

    # 默认：配置向导（首次/--config）→ 生成独立 agent 目录 → 启动 Pi 全屏界面
    cfg = effective_config(setup_config(force=force_config))
    if not cfg.get("api_key"):
        print("[chen-code] API Key 为空，请运行 `chen code --config` 配置。", file=sys.stderr)
        return 1
    rc = launch_pi(cfg, argv)
    return rc or 0


if __name__ == "__main__":
    sys.exit(main())
