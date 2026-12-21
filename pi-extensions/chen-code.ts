// 尘 code — Pi 扩展（与 chen 的 chen-tools 同款指令集，适配在线 API 的独立配置）
//
// 指令：
//   /exit              退出尘 code
//   /chen-new          开始新会话（内置 /new 也可用）
//   /create-key [名]   设置/更新在线 API Key（隐藏输入，不回显）
//   /URL [setting]     查看当前 API Base URL；/URL setting 设置新的 Base URL
//   /url               /URL 的别名
//   /kill key <名>     清除已保存的在线 API Key
//   /chat ...          加密对话管理：列对话 / 改名 / 删除 / 恢复（同 chen）
//   /ctx [N]           查看或修改在线模型的上下文窗口 contextWindow
//   /t [N]             线程数（在线 API 不适用；仅 chen 本地 llama-server 使用）
//   /models            列出当前在线模型与已添加的云端模型
//   /add-model         添加一个 OpenAI 兼容云端模型（URL、模型名可输入 all 获取全部、API Key 不回显）
//   /del-model <名>    删除一个云端模型
//   /chen-model        切换当前在线模型或已添加的云端模型（/model 内置为选择器）
//
// 配置：~/.config/chen-code/config.json（600 权限，可用 CHEN_CODE_CONFIG_DIR 覆盖）
//   base_url / api_key / model / context_window / max_tokens / extra_models
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as zlib from "node:zlib";
import { registerChatManager, handleChatKill, finalizeChatSession } from "./chen-chat.ts";

// ---- /chat：加密会话管理（纯 Node 实现，直接解开 CSV2 加密 zip）----
function chatSessionDir(): string {
  const c = "/storage/emulated/0/AI工作区/会话";
  const c2 = "/sdcard/AI工作区/会话";
  try { if (fs.existsSync(c)) return c; } catch {}
  return c2;
}
function chatTopicOf(fn: string): string {
  const base = fn.toLowerCase().endsWith(".zip") ? fn.slice(0, -4) : fn;
  const m = base.match(/^\d{8}_(.+)$/);
  return m ? m[1] : base;
}
function chatArchivePath(name: string): string {
  const dir = chatSessionDir();
  let entries: string[] = [];
  try { entries = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".zip")); } catch {}
  // 精确匹配 完整文件名 / 去 zip / 主题名
  for (const fn of entries) {
    const base = fn.slice(0, -4);
    const topic = chatTopicOf(fn);
    if (name === fn || name === base || name === topic) return path.join(dir, fn);
  }
  for (const fn of entries) {
    if (fn.includes(name) || chatTopicOf(fn).includes(name)) return path.join(dir, fn);
  }
  return "";
}
// 直接在 Node 里解开 CSV2/CSV1/普通 zip（不依赖 Termux 是否装了 Python 的 cryptography/pyzipper）
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  // 先找中央目录（EOCD）
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是有效的 zip");
  const count = buf.readUInt16LE(eocd + 10);
  let cdOff = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(cdOff) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdOff + 10);
    const compSize = buf.readUInt32LE(cdOff + 20);
    const nameLen = buf.readUInt16LE(cdOff + 28);
    const extraLen = buf.readUInt16LE(cdOff + 30);
    const commentLen = buf.readUInt16LE(cdOff + 32);
    const localOff = buf.readUInt32LE(cdOff + 42);
    const name = buf.subarray(cdOff + 46, cdOff + 46 + nameLen).toString("utf8");
    // 本地头
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (method === 0) data = comp;
    else if (method === 8) data = zlib.inflateRawSync(comp);
    else throw new Error("unsupported zip method " + method);
    out.set(name, data);
    cdOff += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
type ChatMsg = { role: string; content: string };
function unzipMessages(zipData: Buffer): { messages: ChatMsg[]; meta: any } {
  const entries = readZipEntries(zipData);
  const messages: ChatMsg[] = [];
  const mraw = entries.get("messages.jsonl");
  if (mraw) {
    for (const line of mraw.toString("utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try { messages.push(JSON.parse(t)); } catch {}
    }
  }
  let meta: any = {};
  const met = entries.get("meta.json");
  if (met) { try { meta = JSON.parse(met.toString("utf8")); } catch {} }
  return { messages, meta };
}
function decryptChatArchive(blob: Buffer, password: string): { messages: ChatMsg[]; meta: any } {
  const MAGIC = Buffer.from("CSV2");
  const MAGIC_V1 = Buffer.from("CSV1");
  const AAD = Buffer.from("chen-session-archive");
  const USER_SALT_LEN = 16, SALT_LEN = 16, NONCE_LEN = 12;
  const derive = (userSalt: Buffer, salt: Buffer) =>
    crypto.scryptSync(Buffer.from(password, "utf8"), Buffer.concat([userSalt, salt]), 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  if (blob.subarray(0, 4).equals(MAGIC)) {
    if (blob.length < 4 + USER_SALT_LEN + SALT_LEN + NONCE_LEN + 16) throw new Error("存档不完整");
    let off = 4;
    const userSalt = blob.subarray(off, off + USER_SALT_LEN); off += USER_SALT_LEN;
    const salt = blob.subarray(off, off + SALT_LEN); off += SALT_LEN;
    const nonce = blob.subarray(off, off + NONCE_LEN); off += NONCE_LEN;
    const ct = blob.subarray(off);
    const key = derive(userSalt, salt);
    const d = crypto.createDecipheriv("aes-256-gcm", key, nonce);
    d.setAAD(AAD);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    return unzipMessages(pt);
  }
  if (blob.subarray(0, 4).equals(MAGIC_V1)) {
    let userSalt: Buffer;
    const usf = path.join(chenConfigDir(), "chat", "user_salt.bin");
    if (!fs.existsSync(usf)) throw new Error("旧格式存档需要 user_salt.bin");
    userSalt = fs.readFileSync(usf);
    let off = 4;
    const salt = blob.subarray(off, off + SALT_LEN); off += SALT_LEN;
    const nonce = blob.subarray(off, off + NONCE_LEN); off += NONCE_LEN;
    const ct = blob.subarray(off);
    const key = derive(userSalt, salt);
    const d = crypto.createDecipheriv("aes-256-gcm", key, nonce);
    d.setAAD(AAD);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    return unzipMessages(pt);
  }
  // 普通 zip（初始无密码）
  return unzipMessages(blob);
}

function listChatConversations(): Array<{ file: string; topic: string; size: number; mtime: Date }> {
  const dir = chatSessionDir();
  let entries: string[] = [];
  try { entries = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".zip")); } catch {}
  const out = entries.map((fn) => {
    const p = path.join(dir, fn);
    let st: fs.Stats;
    try { st = fs.statSync(p); } catch { st = null as any; }
    return { file: fn, topic: chatTopicOf(fn), size: st ? st.size : 0, mtime: st ? st.mtime : new Date(0) };
  });
  out.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  return out;
}

function chatSafeName(s: string, limit = 80): string {
  let out = "";
  for (const c of String(s || "").trim()) {
    out += /[A-Za-z0-9\u4e00-\u9fff\-_. ]/.test(c) ? c : "_";
  }
  out = out.replace(/^[ .]+|[ .]+$/g, "").slice(0, limit).replace(/[ .]+$/g, "").replace(/^[ .]+/g, "");
  return out || "未命名";
}
function chatRenameConversation(oldName: string, newName: string): { ok: boolean; message: string } {
  const dir = chatSessionDir();
  let entries: string[] = [];
  try { entries = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".zip")); } catch {}
  const newSafe = chatSafeName(newName);
  if (!newSafe) return { ok: false, message: "新名字为空" };
  let src = "";
  for (const fn of entries) {
    const base = fn.slice(0, -4);
    if (oldName === fn || oldName === base || oldName === chatTopicOf(fn)) { src = fn; break; }
  }
  if (!src) for (const fn of entries) { if (fn.includes(oldName) || chatTopicOf(fn).includes(oldName)) { src = fn; break; } }
  if (!src) return { ok: false, message: `找不到对话：${oldName}` };
  const prefix = src.includes("_") ? src.split("_")[0] : (() => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`; })();
  const dst = `${prefix}_${newSafe}.zip`;
  if (dst === src) return { ok: true, message: `对话名未变：${newSafe}` };
  const dstPath = path.join(dir, dst);
  if (fs.existsSync(dstPath)) return { ok: false, message: `目标已存在：${dst}` };
  try { fs.renameSync(path.join(dir, src), dstPath); } catch (e: any) { return { ok: false, message: `改名失败：${e?.message || e}` }; }
  return { ok: true, message: `已把「${oldName}」改名为「${newSafe}」` };
}
function chatDeleteConversation(name: string): { ok: boolean; message: string } {
  const dir = chatSessionDir();
  let entries: string[] = [];
  try { entries = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".zip")); } catch {}
  let target = "";
  for (const fn of entries) {
    const base = fn.slice(0, -4);
    if (name === fn || name === base || name === chatTopicOf(fn)) { target = fn; break; }
  }
  if (!target) for (const fn of entries) { if (fn.includes(name) || chatTopicOf(fn).includes(name)) { target = fn; break; } }
  if (!target) return { ok: false, message: `找不到对话：${name}` };
  try { fs.unlinkSync(path.join(dir, target)); } catch (e: any) { return { ok: false, message: `删除失败：${e?.message || e}` }; }
  return { ok: true, message: `已清掉对话「${chatTopicOf(target)}」` };
}

// Hidden key input (TUI only). The typed characters are never echoed or stored
// in the session; only the final value is returned.
async function askSecret(ctx: any, title: string): Promise<string | undefined> {
  if (ctx.mode !== "tui" || !ctx.ui?.custom) {
    // RPC / print: standard input dialog (the RPC client controls its own echo).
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

function ccEnv(k: string, d = ""): string {
  const v = process.env[k];
  return v !== undefined && String(v).trim() !== "" ? String(v).trim() : d;
}
function ccDir(): string {
  return ccEnv("CHEN_CODE_CONFIG_DIR", path.join(os.homedir(), ".config", "chen-code"));
}
function ccFile(name: string): string {
  return path.join(ccDir(), name);
}
function ccReadJson<T = any>(file: string, fallback: T): T {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
function ccWritePrivate(file: string, text: string): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = file + ".tmp." + process.pid;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}
function ccReadConfig(): any {
  const d = ccReadJson<any>(ccFile("config.json"), {});
  return d && typeof d === "object" ? d : {};
}
function ccSaveConfig(cfg: any): void {
  ccWritePrivate(ccFile("config.json"), JSON.stringify(cfg, null, 2) + "\n");
}
function ccAgentDir(): string {
  return ccEnv("PI_CODING_AGENT_DIR", path.join(ccDir(), "pi-agent"));
}
function ccModelsPath(): string {
  return path.join(ccAgentDir(), "models.json");
}
function ccExtras(cfg: any): any[] {
  return Array.isArray(cfg.extra_models) ? cfg.extra_models : [];
}
function ccMainProviderConfig(cfg: any): any {
  const model = String(cfg.model || "");
  return {
    name: "尘 code",
    baseUrl: String(cfg.base_url || "").replace(/\/+$/, ""),
    api: "openai-completions",
    apiKey: "$CHEN_CODE_API_KEY",
    models: [
      {
        id: model,
        name: model,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: Number(cfg.context_window || 128000),
        maxTokens: Number(cfg.max_tokens || 16384),
      },
    ],
  };
}
function ccProviderConfig(m: any): any {
  const id = String(m.id || m.model || "").trim();
  return {
    name: `cloud: ${m.name || id}`,
    baseUrl: String(m.base_url || m.baseUrl || "").replace(/\/+$/, ""),
    api: "openai-completions",
    apiKey: String(m.api_key || m.apiKey || ""),
    models: [
      {
        id,
        name: m.name || id,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: Number(m.context_window || m.contextWindow || 128000),
        maxTokens: Number(m.max_tokens || m.maxTokens || 16384),
      },
    ],
  };
}
function ccSyncModelsJson(cfg: any): void {
  const mf = ccModelsPath();
  let data: any = { "$schema": "https://pi.dev/schemas/models.schema.json", providers: {} };
  if (fs.existsSync(mf)) {
    const cur = ccReadJson<any>(mf, null);
    if (cur && typeof cur === "object") data = cur;
  }
  if (!data.providers || typeof data.providers !== "object") data.providers = {};
  data.providers["chen-code"] = ccMainProviderConfig(cfg);
  ccWritePrivate(mf, JSON.stringify(data, null, 2) + "\n");
}
function ccApplyLive(pi: any, ctx: any, cfg: any): void {
  if (cfg.api_key) {
    try { process.env.CHEN_CODE_API_KEY = String(cfg.api_key); } catch {}
  }
  const provider = ccMainProviderConfig(cfg);
  try { pi.registerProvider("chen-code", provider); } catch {}
  try { ctx.modelRegistry?.registerProvider?.("chen-code", provider); } catch {}
}

// 获取 OpenAI 兼容 API 的模型列表（用于 /add-model 的 all）
function apiModelListEndpoints(baseUrl: string): string[] {
  let b = String(baseUrl || "").trim().replace(/\/+$/, "");
  const suffix = "/chat/completions";
  if (b.endsWith(suffix)) b = b.slice(0, -suffix.length);
  if (b.endsWith("/models")) return [b];
  const out = [b + "/models"];
  if (!b.endsWith("/v1")) out.push(b + "/v1/models");
  return Array.from(new Set(out));
}
async function fetchApiModelIds(baseUrl: string, apiKey: string, timeoutMs = 15000): Promise<{ ids: string[]; error: string }> {
  const doFetch = (globalThis as any).fetch;
  if (typeof doFetch !== "function") return { ids: [], error: "当前环境不支持网络请求" };
  let lastErr = "";
  for (const endpoint of apiModelListEndpoints(baseUrl)) {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) headers.Authorization = "Bearer " + apiKey;
    const AC = (globalThis as any).AbortController;
    const ctrl = typeof AC === "function" ? new AC() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, timeoutMs) : null;
    try {
      const res = await doFetch(endpoint, { method: "GET", headers, signal: ctrl ? ctrl.signal : undefined });
      const text = await res.text();
      if (!res.ok) {
        lastErr = `HTTP ${res.status} ${String(text || "").slice(0, 120)}`.trim();
        continue;
      }
      let payload: any;
      try { payload = JSON.parse(text); } catch { lastErr = "返回不是 JSON"; continue; }
      const arr = Array.isArray(payload)
        ? payload
        : (Array.isArray(payload?.data) ? payload.data
          : (Array.isArray(payload?.models) ? payload.models
            : (Array.isArray(payload?.result) ? payload.result : [])));
      const ids: string[] = [];
      for (const it of arr) {
        const v = typeof it === "string" ? it : (it?.id || it?.name || it?.model || it?.model_name);
        const s = typeof v === "string" ? v.trim() : "";
        if (s && !ids.includes(s)) ids.push(s);
      }
      if (ids.length) return { ids, error: "" };
      lastErr = "返回中没有模型列表";
    } catch (e: any) {
      lastErr = e?.name === "AbortError" ? "请求超时" : (e?.message || String(e));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return { ids: [], error: lastErr };
}

export default function (pi: any) {
  registerChatManager(pi, { provider: "chen-code", model: "尘 code" });
  // 启动时注册已保存的云端模型；界面头部/标题定制
  pi.on("session_start", async (_event: any, ctx: any) => {
    const cfg0 = ccReadConfig();
    for (const m of ccExtras(cfg0)) {
      const id = String(m.id || m.model || "").trim();
      if (!id) continue;
      const provider = ccProviderConfig(m);
      try { pi.registerProvider(`cloud:${id}`, provider); } catch {}
      try { ctx.modelRegistry.registerProvider(`cloud:${id}`, provider); } catch {}
    }
    if (ctx.mode !== "tui") return;
    if (ctx.ui && typeof ctx.ui.setTitle === "function") {
      ctx.ui.setTitle("尘 code");
      try {
        setTimeout(() => { try { ctx.ui.setTitle("尘 code"); } catch {} }, 400);
      } catch {}
    }
    if (ctx.ui && typeof ctx.ui.setHeader === "function") {
      const cfg = ccReadConfig();
      const model = String(cfg.model || (ctx.model && ctx.model.id) || "未配置");
      let cwd = "";
      try {
        const p = process.cwd();
        const h = os.homedir();
        cwd = p.startsWith(h) ? "~" + p.slice(h.length) : p;
      } catch {}
      ctx.ui.setHeader((_tui: any, theme: any) => ({
        render(_width: number): string[] {
          const accent = (s: string) => theme.fg("accent", s);
          const muted = (s: string) => theme.fg("muted", s);
          const dim = (s: string) => theme.fg("dim", s);
          const text = (s: string) => theme.fg("text", s);
          return [
            "",
            "  " + accent("✻ 尘 code") + dim("  v0.2.0") + muted("  ·  终端编码助手（在线 API）"),
            "",
            "  " + dim("模型  ") + text(model) + dim("   (/model 或 /chen-model 切换)"),
            "  " + dim("目录  ") + text(cwd),
            "",
            "  " + accent("Tips for getting started"),
            "  " + muted("· 直接描述需求：我会先读文件/查项目，再改代码并运行验证"),
            "  " + muted("· 输入 ") + text("/") + muted(" 打开命令菜单，") + text("Tab") + muted(" 补全；") + text("@") + muted(" 引用文件"),
            "  " + muted("· ") + text("/new") + muted(" 新会话  ") + text("/resume") + muted(" 继续会话  ") + text("/chat") + muted(" 管理加密对话  ") + text("/help") + muted(" 全部指令  ") + text("/exit") + muted(" 退出"),
            "  " + muted("· 长对话可用 ") + text("/compact") + muted(" 压缩上下文；输入消息即可开始"),
            "",
          ];
        },
        invalidate() {},
      }));
    }
  });

  pi.registerCommand("exit", {
    description: "退出尘 code（退出前把对话保存为加密 zip）",
    handler: async (_args: any, ctx: any) => {
      try {
        const r = await finalizeChatSession(ctx, { interactive: true, reason: "exit" });
        if (r?.message) ctx.ui?.notify?.(r.message, r.ok ? "info" : "warning");
      } catch {}
      try { ctx.ui.notify("正在退出尘 code ...", "info"); } catch {}
      ctx.shutdown();
    },
  });

  pi.registerCommand("chen-new", {
    description: "开始新会话（清空聊天记录；内置 /new 也可用）",
    handler: async (_args: any, ctx: any) => {
      try { await finalizeChatSession(ctx, { interactive: true, reason: "new" }); } catch {}
      await ctx.newSession({});
      try { ctx.ui.notify("已开始新会话。", "info"); } catch {}
    },
  });

  pi.registerCommand("create-key", {
    description: "设置/更新在线 API Key（隐藏输入，不回显）：/create-key [备注名]",
    handler: async (args: any, ctx: any) => {
      const label = String(args || "").trim();
      const key = await askSecret(ctx, "新的在线 API Key（不回显）:");
      if (key === undefined) return;
      const v = String(key).trim();
      if (!v) { ctx.ui.notify("API Key 为空，未修改", "error"); return; }
      const cfg = ccReadConfig();
      cfg.api_key = v;
      ccSaveConfig(cfg);
      try { process.env.CHEN_CODE_API_KEY = v; } catch {}
      ctx.ui.notify(`已保存在线 API Key${label ? "（" + label + "）" : ""}（配置 600 权限，不回显）。`, "info");
    },
  });

  async function showOrSetURL(pi2: any, ctx: any, args: string) {
    const cfg = ccReadConfig();
    const arg = String(args || "").trim();
    if (!arg || arg !== "setting") {
      const base = String(cfg.base_url || "（未配置）").replace(/\/+$/, "");
      ctx.ui.notify(
        [
          `当前在线 API Base URL：${cfg.base_url || "（未配置）"}`,
          `OpenAI 端点：${cfg.base_url ? base + "/chat/completions" : "（未配置）"}`,
          `模型：${cfg.model || "（未配置）"}`,
          "用法: /URL setting  设置新的 Base URL",
        ].join("\n"),
        "info",
      );
      return;
    }
    const next = await ctx.ui.input(`新的 API Base URL（当前 ${cfg.base_url || "未配置"}）:`);
    if (!next || !String(next).trim()) return;
    const v = String(next).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(v)) { ctx.ui.notify("请输入 http:// 或 https:// 开头的 URL", "error"); return; }
    cfg.base_url = v;
    ccSaveConfig(cfg);
    ccSyncModelsJson(cfg);
    ccApplyLive(pi2, ctx, cfg);
    ctx.ui.notify(`已设置在线 API Base URL：${v}\n模型配置已同步。`, "info");
  }

  pi.registerCommand("URL", {
    description: "查看/设置在线 API Base URL：/URL setting 设置新的 Base URL",
    handler: async (args: any, ctx: any) => { await showOrSetURL(pi, ctx, String(args || "")); },
  });
  pi.registerCommand("url", {
    description: "/URL 的别名：查看/设置在线 API Base URL",
    handler: async (args: any, ctx: any) => { await showOrSetURL(pi, ctx, String(args || "")); },
  });

  pi.registerCommand("kill", {
    description: "清除在线 API Key：/kill key <名称>；删除对话：/kill chat <对话名称>（输入密码并二次确认）",
    handler: async (args: any, ctx: any) => {
      if (await handleChatKill(String(args || ""), ctx)) return;
      const parts = String(args || "").trim().split(/\s+/);
      if (parts[0] !== "key" || !parts[1]) { ctx.ui.notify("用法: /kill key <名称>", "info"); return; }
      const cfg = ccReadConfig();
      if (!cfg.api_key) { ctx.ui.notify("当前没有保存的在线 API Key", "info"); return; }
      delete cfg.api_key;
      ccSaveConfig(cfg);
      try { process.env.CHEN_CODE_API_KEY = ""; } catch {}
      ctx.ui.notify(`已清除在线 API Key（名称：${parts[1]}）。下次发消息前可用 /create-key 重新设置。`, "info");
    },
  });



  pi.registerCommand("ctx", {
    description: "查看或修改在线模型的上下文窗口（contextWindow）：/ctx <tokens>",
    handler: async (args: any, ctx: any) => {
      const cfg = ccReadConfig();
      const cur = Number(cfg.context_window || 128000);
      const arg = String(args || "").trim();
      if (!arg) {
        ctx.ui.notify(
          `当前上下文窗口: ${cur} tokens\n用法: /ctx <tokens>（在线 API 下修改模型 contextWindow 配置，例如 /ctx 200000）`,
          "info",
        );
        return;
      }
      const n = Number(arg);
      if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
        ctx.ui.notify("请输入正整数，例如 /ctx 128000", "error");
        return;
      }
      if (n < 256) { ctx.ui.notify("上下文太小，至少 256", "error"); return; }
      cfg.context_window = n;
      ccSaveConfig(cfg);
      ccSyncModelsJson(cfg);
      ccApplyLive(pi, ctx, cfg);
      ctx.ui.notify(`上下文窗口已设为 ${n} tokens（已写入配置并同步 models.json）。`, "info");
    },
  });

  pi.registerCommand("t", {
    description: "线程数设置（在线 API 不适用；仅 chen 本地 llama-server 使用）",
    handler: async (args: any, ctx: any) => {
      const arg = String(args || "").trim();
      if (!arg) {
        ctx.ui.notify(
          "在线 API 模式不使用本地推理线程数（/t 仅适用于 chen 的本地 llama-server）。\n如需调整上下文窗口请用 /ctx <tokens>。",
          "info",
        );
      } else {
        ctx.ui.notify("在线 API 模式不适用线程数设置（/t 仅适用于 chen 本地 llama-server）；已忽略。", "info");
      }
    },
  });

  pi.registerCommand("models", {
    description: "列出当前在线模型与已添加的云端模型",
    handler: async (_args: any, ctx: any) => {
      const cfg = ccReadConfig();
      const lines = [
        `当前: ${cfg.model || "（未配置）"} (provider chen-code, ${cfg.base_url || "未配置 Base URL"}, ctx=${cfg.context_window || 128000})`,
      ];
      const list = ccExtras(cfg);
      if (list.length) {
        lines.push("云端:");
        for (const m of list) {
          lines.push(`  - ${m.id}  ← ${m.base_url || m.baseUrl}  (key: ${m.api_key || m.apiKey ? "已配置" : "未配置"})`);
        }
      } else {
        lines.push("云端: （还没有，用 /add-model 添加）");
      }
      const cur = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : `chen-code/${cfg.model || "?"}`;
      lines.push(`当前模型: ${cur}`);
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });

  pi.registerCommand("add-model", {
    description: "添加一个 OpenAI 兼容的云端模型（接口地址、模型名可输入 all 自动获取该 URL 的全部模型、API Key；Key 不回显）",
    handler: async (_args: any, ctx: any) => {
      const url = await ctx.ui.input("接口地址（Base URL，如 https://api.example.com/v1）:");
      if (!url) return;
      const modelInput = await ctx.ui.input("模型名（model id，如 gpt-4o-mini；输入 all 自动获取该 URL 的全部模型）:");
      if (!modelInput) return;
      const key = await askSecret(ctx, "API Key（不回显）:");
      if (key === undefined) return;
      const baseUrl = String(url).trim().replace(/\/+$/, "");
      const apiKey = String(key || "").trim();
      let ids: string[] = [String(modelInput).trim()];
      if (String(modelInput).trim().toLowerCase() === "all") {
        try { ctx.ui.notify("正在获取该 URL 的全部模型...", "info"); } catch {}
        const got = await fetchApiModelIds(baseUrl, apiKey);
        if (!got.ids.length) {
          ctx.ui.notify(`获取模型列表失败：${got.error || "未知错误"}\n请手动添加模型名。`, "warning");
          const manual = await ctx.ui.input("请手动添加模型名（model id，如 gpt-4o-mini）:");
          if (!manual || !String(manual).trim()) return;
          ids = [String(manual).trim()];
        } else {
          ids = got.ids;
        }
      }
      const cfg = ccReadConfig();
      const list = ccExtras(cfg);
      const kept = list.filter((m: any) => !ids.includes(String(m.id || m.model || "").trim()));
      const added: any[] = [];
      for (const id of ids) {
        if (!id) continue;
        const entry = {
          id, name: id, base_url: baseUrl, api_key: apiKey,
          context_window: 128000, max_tokens: 16384,
        };
        kept.push(entry);
        added.push(entry);
      }
      cfg.extra_models = kept;
      ccSaveConfig(cfg);
      for (const entry of added) {
        const provider = ccProviderConfig(entry);
        try { pi.registerProvider(`cloud:${entry.id}`, provider); } catch {}
        try { ctx.modelRegistry?.registerProvider?.(`cloud:${entry.id}`, provider); } catch {}
      }
      if (added.length === 1) {
        ctx.ui.notify(
          `已保存云端模型「${added[0].id}」（API Key 保存在本机配置，600 权限，不回显）。\n用 /model 或 /chen-model 切换。`,
          "info",
        );
      } else {
        const shown = added.slice(0, 30).map((e) => e.id).join("、");
        ctx.ui.notify(
          `已自动获取并保存 ${added.length} 个云端模型${added.length > 30 ? `（${shown} 等）` : `：${shown}`}。API Key 保存在本机配置（600 权限，不回显）。\n用 /model 或 /chen-model 切换。`,
          "info",
        );
      }
    },
  });

  pi.registerCommand("del-model", {
    description: "删除一个云端模型：/del-model <模型名>",
    handler: async (args: any, ctx: any) => {
      const id = String(args || "").trim();
      if (!id) { ctx.ui.notify("用法: /del-model <模型名>", "info"); return; }
      const cfg = ccReadConfig();
      const list = ccExtras(cfg);
      const kept = list.filter((m: any) => m.id !== id);
      if (kept.length === list.length) { ctx.ui.notify(`没有找到云端模型「${id}」`, "error"); return; }
      cfg.extra_models = kept;
      ccSaveConfig(cfg);
      try { pi.unregisterProvider(`cloud:${id}`); } catch {}
      try { ctx.modelRegistry.unregisterProvider(`cloud:${id}`); } catch {}
      ctx.ui.notify(`已删除云端模型「${id}」。`, "info");
    },
  });

  pi.registerCommand("chen-model", {
    description: "切换模型：当前在线模型 或已添加的云端模型（/model 内置为模型选择器）",
    handler: async (_args: any, ctx: any) => {
      const cfg = ccReadConfig();
      const extras = ccExtras(cfg);
      const mainLabel = `当前: ${cfg.model} (${cfg.base_url || "未配置"})`;
      const options = [mainLabel];
      for (const m of extras) options.push(`云端: ${m.id} (${m.base_url || m.baseUrl})`);
      const choice = await ctx.ui.select("选择模型（切换到其它服务商时内容会发给该服务商）", options);
      if (!choice) return;
      if (choice === mainLabel) {
        ccApplyLive(pi, ctx, cfg);
        const model = ctx.modelRegistry.find("chen-code", cfg.model);
        if (!model) { ctx.ui.notify("找不到当前在线模型（请检查配置）", "error"); return; }
        const ok = await pi.setModel(model);
        if (!ok) { ctx.ui.notify("切换模型失败（缺少认证或模型未加载）", "error"); return; }
        ctx.ui.notify(`已切换到在线模型 ${cfg.model}。`, "info");
        return;
      }
      const id = choice.replace(/^云端:\s*/, "").split(" ")[0];
      const m = extras.find((x: any) => x.id === id);
      if (!m) return;
      ctx.ui.notify("⚠ 云端模型：接下来的对话内容会发送到该服务商。", "warning");
      const provider = ccProviderConfig(m);
      try { pi.registerProvider(`cloud:${m.id}`, provider); } catch {}
      try { ctx.modelRegistry.registerProvider(`cloud:${m.id}`, provider); } catch {}
      try {
        await ctx.newSession({
          withSession: async (newCtx: any) => {
            const model = newCtx.modelRegistry.find(`cloud:${m.id}`, m.id);
            if (model) await pi.setModel(model);
          },
        });
      } catch {
        const model = ctx.modelRegistry.find(`cloud:${m.id}`, m.id);
        if (model) await pi.setModel(model);
      }
    },
  });
}
