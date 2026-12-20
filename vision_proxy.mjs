#!/usr/bin/env node
// 尘的视觉桥接代理（OpenAI 兼容，为 Cherry Studio 等客户端提供“直接看图”能力）
// 原理：
//   - 对外保持与 chen 相同的 HTTPS/HTTP 地址与路径前缀（如 https://127.0.0.1:8080/<suffix>/v1）
//   - 请求体没有图片时：原样（含流式）转发给内部 llama-server，不调用视觉后端
//   - 请求体带有 image_url 图片时：调用视觉后端（~/.config/chen/vision.json 配置的在线视觉 API
//     或本地 LLaVA 服务）得到图片描述，替换图片为文本后，再转发给主模型“尘”
// 用法（通常由 start.sh 启动，无需手动执行）：
//   node vision_proxy.mjs --listen-host 127.0.0.1 --listen-port 8080 \
//     --upstream http://127.0.0.1:18090 [--tls-key cert.key --tls-cert cert.pem]
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

function argVal(name, fallback = "") {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const LISTEN_HOST = argVal("listen-host", process.env.VISION_PROXY_HOST || "127.0.0.1");
const LISTEN_PORT = Number(argVal("listen-port", process.env.VISION_PROXY_PORT || "8080"));
const UPSTREAM = argVal("upstream", process.env.CHEN_UPSTREAM_URL || "http://127.0.0.1:18090").replace(/\/+$/, "");
const TLS_KEY = argVal("tls-key", process.env.VISION_PROXY_TLS_KEY || "");
const TLS_CERT = argVal("tls-cert", process.env.VISION_PROXY_TLS_CERT || "");
const VISION_CONFIG_PATH = process.env.CHEN_VISION_CONFIG || path.join(os.homedir(), ".config", "chen", "vision.json");
const MAX_BODY = 96 * 1024 * 1024;

function readJsonConfig() {
  try {
    if (fs.existsSync(VISION_CONFIG_PATH)) {
      const d = JSON.parse(fs.readFileSync(VISION_CONFIG_PATH, "utf8"));
      if (d && typeof d === "object") return d;
    }
  } catch {}
  return {};
}

function effectiveVisionConfig() {
  const raw = readJsonConfig();
  return {
    base_url: String(process.env.CHEN_VISION_BASE_URL || process.env.VISION_BASE_URL || raw.base_url || raw.baseUrl || "")
      .trim().replace(/\/+$/, ""),
    model: String(process.env.CHEN_VISION_MODEL || process.env.VISION_MODEL || raw.model || "").trim(),
    api_key: String(process.env.CHEN_VISION_API_KEY || process.env.VISION_API_KEY || raw.api_key || raw.apiKey || "").trim(),
    timeout_ms: Math.max(5000, Number(
      process.env.CHEN_VISION_TIMEOUT_MS || process.env.VISION_TIMEOUT_MS || raw.timeout_ms || raw.timeoutMs || 180000
    ) || 180000),
    max_tokens: Math.max(64, Number(raw.max_tokens || raw.maxTokens || 1024) || 1024),
  };
}

function isImagePart(part) {
  if (!part || typeof part !== "object") return false;
  const t = String(part.type || "").toLowerCase();
  if (t === "image_url" || t === "input_image" || t === "image") return true;
  return !!(part.image_url || part.imageUrl);
}

function imageUrlOf(part) {
  const v = part?.image_url ?? part?.imageUrl ?? part?.url ?? part?.data ?? part?.source?.url ?? part?.source?.data;
  if (typeof v === "string") return v;
  if (v && typeof v === "object") return String(v.url || v.image_url || v.data || "");
  return "";
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((p) => {
    if (typeof p === "string") return p;
    if (p && (p.type === "text" || p.type === "input_text" || (typeof p.text === "string" && !isImagePart(p)))) return String(p.text || "");
    return "";
  }).filter(Boolean).join("\n").trim();
}

function collectImageParts(messages) {
  const tasks = [];
  messages.forEach((m, mi) => {
    if (m && Array.isArray(m.content)) {
      m.content.forEach((p, pi) => {
        if (isImagePart(p)) tasks.push({ mi, pi, url: imageUrlOf(p) });
      });
    }
  });
  return tasks;
}

async function callVision(imageUrl, prompt) {
  const cfg = effectiveVisionConfig();
  if (!cfg.base_url || !cfg.model) {
    const err = new Error(
      "检测到图片，但视觉后端尚未配置。请在 chen / chen code 中运行 /vision 配置在线视觉 API（OpenAI 兼容），" +
      "或用 start-llava.sh 启动本地 LLaVA 后在 /vision 里设置为本地 LLaVA。"
    );
    err.code = "VISION_NOT_CONFIGURED";
    throw err;
  }
  let url = cfg.base_url;
  if (!/\/chat\/completions$/i.test(url)) url += "/chat/completions";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeout_ms);
  try {
    const headers = { "Content-Type": "application/json" };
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
        messages: [{
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: imageUrl } },
          ],
        }],
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`视觉服务 HTTP ${res.status}：${text.slice(0, 300)}`);
      err.code = "VISION_BACKEND_ERROR";
      throw err;
    }
    let data;
    try { data = JSON.parse(text); } catch { return `视觉服务返回非 JSON 内容：${text.slice(0, 400)}`; }
    const msg = data?.choices?.[0]?.message?.content;
    let out = "";
    if (typeof msg === "string") out = msg;
    else if (Array.isArray(msg)) out = msg.map((x) => (typeof x === "string" ? x : x?.text || "")).join("");
    else if (typeof data?.response === "string") out = data.response;
    out = out.trim();
    if (!out) throw new Error("视觉服务返回了空描述");
    return out;
  } catch (e) {
    if (e?.name === "AbortError") {
      const err = new Error(`视觉请求超时（${Math.round(cfg.timeout_ms / 1000)} 秒）`);
      err.code = "VISION_TIMEOUT";
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const visionCache = new Map();
async function describeWithCache(url, prompt) {
  const key = crypto.createHash("sha256").update(url).update("\u0000").update(prompt).digest("hex");
  if (visionCache.has(key)) return visionCache.get(key);
  const text = await callVision(url, prompt);
  if (visionCache.size >= 200) {
    const first = visionCache.keys().next().value;
    visionCache.delete(first);
  }
  visionCache.set(key, text);
  return text;
}

async function rewriteImageMessages(parsed) {
  const messages = parsed.messages;
  const tasks = collectImageParts(messages);
  if (!tasks.length) return null;
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") { lastUserIdx = i; break; }
  }
  const question = contentText(messages[lastUserIdx]?.content);
  const descs = new Map();
  // 逐张处理（视觉请求串行，避免本地 LLaVA 并发过载）
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (!t.url || typeof t.url !== "string") throw new Error("图片内容缺少有效的 image_url");
    const prompt = t.mi === lastUserIdx
      ? `你是一个严谨的视觉助手。请用中文客观、详细地描述这张图片中可见的内容（包括所有可见文字、界面元素、数字、场景、主体、布局等），并回答用户的问题。看不清或不确定的内容请明确说明，不要猜测。用户的问题或要求：${question || "请详细描述这张图片"}`
      : "你是一个严谨的视觉助手。请用中文客观、详细地描述这张图片中可见的内容（包括所有可见文字、界面元素、数字、场景、主体、布局等）。看不清或不确定的内容请明确说明，不要猜测。";
    descs.set(`${t.mi}:${t.pi}`, { n: i + 1, text: await describeWithCache(t.url, prompt) });
  }
  const newMessages = messages.map((m, mi) => {
    if (!m || !Array.isArray(m.content)) return m;
    const parts = [];
    m.content.forEach((p, pi) => {
      if (isImagePart(p)) {
        const d = descs.get(`${mi}:${pi}`);
        parts.push(`[图片 ${d ? d.n : 1} 内容（由视觉助手识别）]\n${d ? d.text : "（无描述）"}`);
      } else if (typeof p === "string") parts.push(p);
      else if (p && (p.type === "text" || p.type === "input_text" || typeof p.text === "string")) parts.push(String(p.text || ""));
    });
    return { ...m, content: parts.filter(Boolean).join("\n\n") };
  });
  return { ...parsed, messages: newMessages };
}

function collectBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > MAX_BODY) {
        const e = new Error("请求体过大（超过 96MB）");
        e.status = 413;
        reject(e);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function forward(req, res, pathAndQuery, bodyBuf, origHeaders) {
  const target = new URL(UPSTREAM + pathAndQuery);
  const headers = { ...origHeaders };
  delete headers["connection"];
  delete headers["keep-alive"];
  delete headers["proxy-authenticate"];
  delete headers["proxy-authorization"];
  delete headers["te"];
  delete headers["trailers"];
  delete headers["upgrade"];
  if (bodyBuf != null) {
    delete headers["transfer-encoding"];
    headers["content-length"] = String(bodyBuf.length);
  }
  headers["host"] = target.host;
  const lib = target.protocol === "https:" ? https : http;
  const upReq = lib.request({
    hostname: target.hostname,
    port: target.port || (target.protocol === "https:" ? 443 : 80),
    path: target.pathname + target.search,
    method: req.method,
    headers,
  }, (upRes) => {
    const outHeaders = { ...upRes.headers };
    delete outHeaders["transfer-encoding"];
    delete outHeaders["connection"];
    delete outHeaders["keep-alive"];
    res.writeHead(upRes.statusCode || 502, outHeaders);
    upRes.pipe(res);
  });
  upReq.on("error", (e) => {
    if (!res.headersSent) {
      try {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: { message: `转发到主模型失败：${e?.message || e}`, type: "proxy_error" } }));
      } catch {}
    } else {
      res.destroy();
    }
  });
  if (bodyBuf != null) upReq.end(bodyBuf);
  else req.pipe(upReq);
}

async function handle(req, res) {
  try {
    const u = new URL(req.url || "/", "http://vision-proxy.local");
    const isChat = req.method === "POST" && /\/chat\/completions\/?$/i.test(u.pathname);
    if (!isChat || !String(req.headers["content-type"] || "").toLowerCase().includes("json")) {
      return forward(req, res, req.url || "/", null, req.headers);
    }
    const bodyBuf = await collectBody(req);
    let parsed;
    try { parsed = JSON.parse(bodyBuf.toString("utf8")); } catch { parsed = null; }
    if (!parsed || !Array.isArray(parsed.messages)) {
      return forward(req, res, req.url || "/", bodyBuf, req.headers);
    }
    const tasks = collectImageParts(parsed.messages);
    if (!tasks.length) {
      return forward(req, res, req.url || "/", bodyBuf, req.headers);
    }
    let modified;
    try {
      modified = await rewriteImageMessages(parsed);
    } catch (e) {
      const status = e?.status || 502;
      if (!res.headersSent) {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({
          error: {
            message: e?.message || String(e),
            type: e?.code === "VISION_NOT_CONFIGURED" ? "vision_not_configured" : "vision_backend_error",
          },
        }));
      }
      return;
    }
    const outBuf = Buffer.from(JSON.stringify(modified), "utf8");
    console.log(`[vision-proxy] 图片请求：${tasks.length} 张图片 -> 已由视觉后端转换后转发主模型`);
    return forward(req, res, req.url || "/", outBuf, req.headers);
  } catch (e) {
    if (!res.headersSent) {
      const status = e?.status || 500;
      try {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: { message: e?.message || String(e), type: "proxy_error" } }));
      } catch {}
    } else {
      res.destroy();
    }
  }
}

let server;
if (TLS_KEY && TLS_CERT) {
  server = https.createServer({
    key: fs.readFileSync(TLS_KEY),
    cert: fs.readFileSync(TLS_CERT),
  }, handle);
} else {
  server = http.createServer(handle);
}
server.on("clientError", (_err, socket) => { try { socket.destroy(); } catch {} });
server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(`[vision-proxy] listening ${TLS_KEY && TLS_CERT ? "https" : "http"}://${LISTEN_HOST}:${LISTEN_PORT} -> ${UPSTREAM}`);
  console.log(`[vision-proxy] vision config: ${VISION_CONFIG_PATH}（仅图片请求时启用）`);
});
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    try { server.close(() => process.exit(0)); } catch { process.exit(0); }
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
