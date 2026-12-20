// 尘自带插件：视觉描述 vision_describe + /vision 配置
// 两种后端共用 OpenAI 兼容 /chat/completions：
//   1) 在线视觉 API（OpenAI 兼容，如 gpt-4o-mini、qwen-vl 等支持图片输入的模型）
//   2) 本地 LLaVA（llama-server --mmproj 启动的 OpenAI 兼容视觉服务）
// 配置默认存 ~/.config/chen/vision.json（600 权限，chen 与 chen code 共用）。
// 环境变量覆盖：CHEN_VISION_BASE_URL / CHEN_VISION_MODEL / CHEN_VISION_API_KEY / CHEN_VISION_TIMEOUT_MS
// 也可用 VISION_BASE_URL / VISION_MODEL / VISION_API_KEY / VISION_TIMEOUT_MS / CHEN_VISION_CONFIG
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
};

function visionConfigPath(): string {
  return process.env.CHEN_VISION_CONFIG || path.join(os.homedir(), ".config", "chen", "vision.json");
}

function readVisionFile(): any {
  try {
    const p = visionConfigPath();
    if (!fs.existsSync(p)) return {};
    const d = JSON.parse(fs.readFileSync(p, "utf8"));
    return d && typeof d === "object" ? d : {};
  } catch {
    return {};
  }
}

function writeVisionFile(cfg: any): void {
  const p = visionConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = p + ".tmp." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, p);
  try { fs.chmodSync(p, 0o600); } catch {}
}

function normalizeBase(u: string): string {
  return String(u || "").trim().replace(/\/+$/, "");
}

function effectiveVisionConfig() {
  const raw = readVisionFile();
  const base_url = normalizeBase(
    process.env.CHEN_VISION_BASE_URL || process.env.VISION_BASE_URL || raw.base_url || raw.baseUrl || ""
  );
  const model = String(
    process.env.CHEN_VISION_MODEL || process.env.VISION_MODEL || raw.model || ""
  ).trim();
  const api_key = String(
    process.env.CHEN_VISION_API_KEY || process.env.VISION_API_KEY || raw.api_key || raw.apiKey || ""
  ).trim();
  const timeout_ms = Math.max(
    5000,
    Number(
      process.env.CHEN_VISION_TIMEOUT_MS || process.env.VISION_TIMEOUT_MS || raw.timeout_ms || raw.timeoutMs || 180000
    ) || 180000
  );
  const max_tokens = Math.max(64, Number(raw.max_tokens || raw.maxTokens || 1024) || 1024);
  return { base_url, model, api_key, timeout_ms, max_tokens, config_path: visionConfigPath() };
}

function resolveImageUrl(image: string): string {
  const raw = String(image || "").trim();
  if (!raw) throw new Error("image 不能为空：请提供本地图片路径或图片 URL");
  if (/^data:image\//i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  let p = raw.replace(/^file:\/\//i, "");
  if (p === "~") p = os.homedir();
  else if (p.startsWith("~/")) p = path.join(os.homedir(), p.slice(2));
  if (!path.isAbsolute(p)) p = path.resolve(process.cwd(), p);
  if (!fs.existsSync(p)) throw new Error(`找不到图片文件：${p}`);
  const st = fs.statSync(p);
  if (!st.isFile()) throw new Error(`不是图片文件：${p}`);
  if (st.size > 20 * 1024 * 1024) {
    throw new Error(`图片过大（${(st.size / 1048576).toFixed(1)} MB），请压缩到 20MB 以内`);
  }
  const ext = path.extname(p).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) throw new Error(`不支持的图片格式 ${ext || "(无扩展名)"}；支持 png/jpg/jpeg/webp/gif/bmp`);
  const b64 = fs.readFileSync(p).toString("base64");
  return `data:${mime};base64,${b64}`;
}

async function visionDescribe(image: string, prompt?: string): Promise<string> {
  const cfg = effectiveVisionConfig();
  if (!cfg.base_url || !cfg.model) {
    throw new Error(
      `未配置视觉后端。请运行 /vision 选择“设置在线视觉 API”或“设置本地 LLaVA”，` +
      `或设置环境变量 VISION_BASE_URL、VISION_MODEL、VISION_API_KEY。`
    );
  }
  const imageUrl = resolveImageUrl(image);
  const promptText = String(prompt || "").trim() ||
    "请用中文客观、详细地描述这张图片：主体、可见文字、布局、颜色、场景和值得注意的细节。看不清或不确定的内容请明确说明，不要猜测。";
  let url = cfg.base_url;
  if (!/\/chat\/completions$/i.test(url)) url = url + "/chat/completions";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeout_ms);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cfg.api_key && cfg.api_key !== "local") headers.Authorization = `Bearer ${cfg.api_key}`;
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers,
      body: JSON.stringify({
        model: cfg.model,
        stream: false,
        temperature: 0.2,
        max_tokens: cfg.max_tokens,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: promptText },
              { type: "image_url", image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`视觉服务 HTTP ${res.status}：${text.slice(0, 400)}`);
    }
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      return `视觉服务返回了非 JSON 内容：${text.slice(0, 600)}`;
    }
    const msg = data?.choices?.[0]?.message?.content;
    let out = "";
    if (typeof msg === "string") out = msg;
    else if (Array.isArray(msg)) {
      out = msg.map((x: any) => (typeof x === "string" ? x : x?.text || "")).join("");
    } else if (typeof data?.response === "string") {
      out = data.response;
    }
    out = out.trim();
    return out || JSON.stringify(data).slice(0, 800);
  } catch (e: any) {
    if (e?.name === "AbortError") throw new Error(`视觉请求超时（${Math.round(cfg.timeout_ms / 1000)} 秒）`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// 隐藏输入（API Key 不回显）；复制自 chen-code.ts 的同款实现
async function askSecret(ctx: any, title: string): Promise<string | undefined> {
  if (ctx.mode !== "tui" || !ctx.ui?.custom) {
    try {
      const v = await ctx.ui.input(title);
      return v === undefined ? undefined : String(v);
    } catch {
      return undefined;
    }
  }
  let truncate: (s: string, w: number) => string = (s) => s;
  try {
    const mod: any = await import("@earendil-works/pi-tui");
    if (typeof mod?.truncateToWidth === "function") truncate = mod.truncateToWidth;
  } catch {}
  return await ctx.ui.custom(
    (tui: any, theme: any, keybindings: any, done: (v: string | undefined) => void) => {
      let value = "";
      let cachedWidth: number | undefined;
      let cachedLines: string[] | undefined;
      const invalidate = () => {
        cachedWidth = undefined;
        cachedLines = undefined;
      };
      return {
        render(width: number): string[] {
          if (cachedLines && cachedWidth === width) return cachedLines;
          cachedWidth = width;
          const masked = "•".repeat(Math.min(value.length, 40)) + (value.length > 40 ? "…" : "");
          cachedLines = [
            theme.fg("accent", title),
            `  ${masked}`,
            theme.fg("dim", "输入不回显 · Enter 确认 · Esc 取消"),
          ].map((l: string) => truncate(l, Math.max(10, width)));
          return cachedLines;
        },
        handleInput(data: string): void {
          if (keybindings?.matches?.(data, "tui.select.cancel") || data === "\x1b") {
            done(undefined);
            return;
          }
          if (data === "\r" || data === "\n" || keybindings?.matches?.(data, "tui.select.confirm")) {
            done(value);
            return;
          }
          if (data === "\x7f" || data === "\b") {
            value = value.slice(0, -1);
          } else if (data === "\x15") {
            value = "";
          } else if (typeof data === "string" && data.length > 0 && data >= " ") {
            value += data;
          }
          invalidate();
          tui.requestRender();
        },
        invalidate,
      };
    },
    { blocked: { kind: "auth", message: title } },
  );
}

function statusText(): string {
  const cfg = effectiveVisionConfig();
  const raw = readVisionFile();
  const keyState = cfg.api_key ? (raw.api_key || raw.apiKey ? "已设置（本地配置）" : "已设置（环境变量）") : "未设置";
  return [
    "视觉后端配置（vision_describe）",
    `  配置文件: ${cfg.config_path}`,
    `  Base URL: ${cfg.base_url || "（未设置）"}`,
    `  模型: ${cfg.model || "（未设置）"}`,
    `  API Key: ${keyState}`,
    `  超时: ${Math.round(cfg.timeout_ms / 1000)} 秒`,
    "",
    "配置命令: /vision",
    "本地 LLaVA 启动: bash start-llava.sh <llava.gguf> <mmproj.gguf> [端口]",
  ].join("\n");
}

export default function (pi: any) {
  pi.registerTool({
    name: "vision_describe",
    label: "视觉描述",
    description: "视觉描述（vision_describe）：让视觉模型查看并描述一张图片或回答关于图片的问题。image 可传本地图片路径或 http(s) 图片 URL；prompt 可指定关注点。需要先通过 /vision 配置在线视觉 API（OpenAI 兼容）或本地 LLaVA 服务（llama-server --mmproj）。",
    parameters: Type.Object({
      image: Type.String({ description: "本地图片路径（可相对当前工作目录）或 http/https 图片 URL" }),
      prompt: Type.Optional(Type.String({ description: "希望视觉模型关注或回答的问题；默认请它用中文详细描述图片" })),
    }),
    async execute(_toolCallId: string, params: any) {
      try {
        const text = await visionDescribe(String(params?.image ?? ""), params?.prompt ? String(params.prompt) : undefined);
        return { content: [{ type: "text", text }], details: {} };
      } catch (e: any) {
        return {
          content: [{ type: "text", text: `vision_describe 失败：${e?.message || String(e)}` }],
          details: { error: true },
        };
      }
    },
  });

  pi.registerCommand("vision", {
    description: "查看/配置视觉后端（vision_describe：在线视觉 API 或本地 LLaVA）",
    handler: async (args: any, ctx: any) => {
      try {
        const a = String(args || "").trim().toLowerCase();
        if (a === "status" || a === "show") {
          ctx.ui.notify(statusText(), "info");
          return;
        }
        const cur = effectiveVisionConfig();
        const raw = readVisionFile();
        const choice = await ctx.ui.select("视觉后端（vision_describe）", [
          "查看当前配置",
          "设置在线视觉 API（OpenAI 兼容）",
          "设置本地 LLaVA（llama-server）",
          "清除配置",
          "取消",
        ]);
        if (!choice || choice === "取消") return;

        if (choice === "查看当前配置") {
          ctx.ui.notify(statusText(), "info");
          return;
        }

        if (choice === "设置在线视觉 API（OpenAI 兼容）") {
          let base = await ctx.ui.input(
            "视觉 API Base URL（需支持图片输入，如 https://api.openai.com/v1）",
            raw.base_url || raw.baseUrl || cur.base_url || "https://api.openai.com/v1"
          );
          if (base === undefined) return;
          base = normalizeBase(base);
          if (!base) { ctx.ui.notify("Base URL 不能为空", "error"); return; }
          let model = await ctx.ui.input(
            "视觉模型名（需支持图片输入，例如 gpt-4o-mini / qwen-vl-plus）",
            raw.model || cur.model || "gpt-4o-mini"
          );
          if (model === undefined) return;
          model = String(model).trim();
          if (!model) { ctx.ui.notify("模型名不能为空", "error"); return; }
          const existingKey = String(raw.api_key || raw.apiKey || "").trim();
          const keyInput = await askSecret(
            ctx,
            existingKey ? "视觉 API Key（隐藏输入，留空保留当前）" : "视觉 API Key（隐藏输入）"
          );
          if (keyInput === undefined) return;
          const api_key = keyInput.trim() === "" ? existingKey : keyInput.trim();
          writeVisionFile({
            base_url: base,
            model,
            api_key,
            timeout_ms: Number(raw.timeout_ms || raw.timeoutMs || 180000) || 180000,
            max_tokens: Number(raw.max_tokens || raw.maxTokens || 1024) || 1024,
          });
          ctx.ui.notify(`已保存在线视觉后端：${base} · ${model}`, "info");
          return;
        }

        if (choice === "设置本地 LLaVA（llama-server）") {
          let base = await ctx.ui.input(
            "本地 LLaVA 服务 URL（start-llava.sh 默认 http://127.0.0.1:8081/v1）",
            raw.base_url || raw.baseUrl || "http://127.0.0.1:8081/v1"
          );
          if (base === undefined) return;
          base = normalizeBase(base);
          if (!base) { ctx.ui.notify("Base URL 不能为空", "error"); return; }
          let model = await ctx.ui.input(
            "模型名（llama-server 的 --alias，默认 llava）",
            raw.model || "llava"
          );
          if (model === undefined) return;
          model = String(model).trim() || "llava";
          writeVisionFile({
            base_url: base,
            model,
            api_key: "local",
            local: true,
            timeout_ms: Math.max(Number(raw.timeout_ms || raw.timeoutMs || 180000) || 180000, 180000),
            max_tokens: Number(raw.max_tokens || raw.maxTokens || 1024) || 1024,
          });
          ctx.ui.notify(
            `已保存本地 LLaVA 后端：${base} · ${model}。启动示例：bash start-llava.sh <llava.gguf> <mmproj.gguf> 8081`,
            "info"
          );
          return;
        }

        if (choice === "清除配置") {
          const ok = await ctx.ui.confirm("清除视觉配置", `确定删除 ${cur.config_path} 吗？`);
          if (!ok) return;
          try {
            if (fs.existsSync(cur.config_path)) fs.unlinkSync(cur.config_path);
          } catch (e: any) {
            ctx.ui.notify(`删除失败：${e?.message || e}`, "error");
            return;
          }
          ctx.ui.notify("已清除视觉后端配置。", "info");
          return;
        }
      } catch (e: any) {
        try { ctx.ui.notify(`/vision 出错：${e?.message || e}`, "error"); } catch {}
      }
    },
  });
}
