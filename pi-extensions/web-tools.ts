// 尘 code 自带插件：联网搜索 + 网页正文抓取
// 工具：
//   web_search  用必应 RSS 搜索互联网，返回标题、链接、摘要（无需 API Key）
//   web_fetch   抓取指定 URL 的网页正文（HTML 去标签）或文本/JSON 内容
// 给 chen 和 chen code 共用（自动复制到各自 agent 目录的 extensions/）
import { Type } from "typebox";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return _m; }
    })
    .replace(/&#(\d+);/g, (_m, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch { return _m; }
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'");
}

function stripHtml(s: string): string {
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

function cleanText(s: string): string {
  return decodeEntities(stripHtml(String(s || "")))
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeBody(buf: Buffer, contentType: string): string {
  const m = /charset=["']?([^\s;"']+)/i.exec(contentType || "");
  let charset = m ? m[1] : "";
  if (!charset) {
    const head = buf.subarray(0, 2048).toString("latin1");
    const mm = /charset=["']?([^\s;"'>]+)/i.exec(head);
    if (mm) charset = mm[1];
  }
  const tryDecode = (cs: string) => {
    try { return new TextDecoder(cs).decode(buf); } catch { return null; }
  };
  for (const cs of [charset, "utf-8", "gb18030", "gbk"].filter(Boolean)) {
    const out = tryDecode(cs);
    if (out !== null) return out;
  }
  return buf.toString("utf8");
}

async function fetchRaw(url: string, timeoutMs: number, maxBytes = 2_500_000): Promise<{ text: string; contentType: string; finalUrl: string; status: number }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    });
    const contentType = res.headers.get("content-type") || "";
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const reader = res.body && typeof (res.body as any).getReader === "function" ? (res.body as any).getReader() : null;
    let buf: Buffer;
    if (reader) {
      const chunks: Buffer[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const b = Buffer.from(value);
          chunks.push(b);
          total += b.length;
          if (total >= maxBytes) {
            try { await reader.cancel(); } catch {}
            break;
          }
        }
      }
      buf = Buffer.concat(chunks);
    } else {
      buf = Buffer.from(await res.arrayBuffer());
    }
    return { text: decodeBody(buf, contentType), contentType, finalUrl: res.url || url, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

function parseRssItems(xml: string, limit: number): Array<{ title: string; link: string; desc: string }> {
  const items: Array<{ title: string; link: string; desc: string }> = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && items.length < limit) {
    const block = m[1];
    const pick = (tag: string): string => {
      const mm = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i").exec(block);
      if (!mm) return "";
      return cleanText(mm[1].replace(/^<!\[CDATA\[/, "").replace(/\]\]>$/, ""));
    };
    const title = pick("title");
    const link = pick("link");
    const desc = pick("description");
    if (title || link) items.push({ title, link, desc });
  }
  return items;
}

async function webSearch(query: string, maxResults: number): Promise<string> {
  const q = query.trim();
  if (!q) return "错误：query 不能为空";
  const limit = Math.max(1, Math.min(10, Math.trunc(maxResults || 5)));
  const urls = [
    `https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}&setlang=zh-CN&count=10`,
    `https://cn.bing.com/search?format=rss&q=${encodeURIComponent(q)}&count=10`,
  ];
  let lastErr = "";
  for (const url of urls) {
    try {
      const { text, contentType } = await fetchRaw(url, 15000);
      if (!/xml|rss|text/i.test(contentType) && !text.includes("<rss")) {
        lastErr = "非 RSS 响应";
        continue;
      }
      const items = parseRssItems(text, limit);
      if (!items.length) { lastErr = "没有解析到结果"; continue; }
      const lines: string[] = [`搜索：${q}`, `结果（${items.length} 条）：`, ""];
      items.forEach((it, i) => {
        lines.push(`[${i + 1}] ${it.title || "（无标题）"}`);
        if (it.link) lines.push(`    链接：${it.link}`);
        if (it.desc) lines.push(`    摘要：${it.desc.slice(0, 320)}`);
        lines.push("");
      });
      lines.push("提示：需要阅读某个网页的正文时，调用 web_fetch 传入上面的链接。");
      return lines.join("\n");
    } catch (e: any) {
      lastErr = e?.message || String(e);
    }
  }
  return `联网搜索失败：${lastErr || "未知错误"}。可以换一个关键词重试，或检查网络。`;
}

function extractHtmlText(html: string): { title: string; body: string } {
  const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = tm ? cleanText(tm[1]) : "";
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|blockquote|pre)[^>]*>/gi, "\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = stripHtml(s);
  s = decodeEntities(s)
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, body: s };
}

async function webFetch(url: string, maxChars: number): Promise<string> {
  const u = url.trim();
  if (!/^https?:\/\//i.test(u)) return "错误：url 必须以 http:// 或 https:// 开头";
  const limit = Math.max(500, Math.min(20000, Math.trunc(maxChars || 8000)));
  try {
    const { text, contentType, finalUrl } = await fetchRaw(u, 20000);
    let title = "";
    let body = text;
    if (/html|xml/i.test(contentType) || /<html|<body|<title/i.test(text.slice(0, 2000))) {
      const ex = extractHtmlText(text);
      title = ex.title;
      body = ex.body;
    } else {
      body = text.replace(/\r\n/g, "\n").trim();
    }
    if (!body) body = "（页面没有可提取的正文）";
    const truncated = body.length > limit;
    const out = body.slice(0, limit);
    return [
      `URL：${finalUrl}`,
      title ? `标题：${title}` : "",
      `内容${truncated ? `（前 ${limit} 字符，原文约 ${body.length} 字符）` : ""}：`,
      "",
      out,
      truncated ? "\n…（已截断）" : "",
    ].filter(Boolean).join("\n");
  } catch (e: any) {
    return `抓取网页失败：${e?.message || String(e)}`;
  }
}

export default function (pi: any) {
  pi.registerTool({
    name: "web_search",
    label: "联网搜索",
    description: "联网搜索：用必应搜索互联网，返回若干条结果的标题、链接与摘要。适用于查询最新信息、新闻、资料、文档入口等；需要阅读某网页正文时再用 web_fetch。",
    parameters: Type.Object({
      query: Type.String({ description: "搜索关键词或问题" }),
      max_results: Type.Optional(Type.Number({ description: "返回结果条数，1-10，默认 5" })),
    }),
    async execute(_toolCallId: string, params: any) {
      const text = await webSearch(String(params?.query ?? ""), Number(params?.max_results ?? 5));
      return { content: [{ type: "text", text }], details: {} };
    },
  });

  pi.registerTool({
    name: "web_fetch",
    label: "网页抓取",
    description: "抓取指定 URL 的网页正文（自动去除 HTML 标签）或文本/JSON 内容，返回标题与正文摘要。用于阅读 web_search 返回的链接或用户给出的网页。",
    parameters: Type.Object({
      url: Type.String({ description: "要抓取的网页 URL（http:// 或 https://）" }),
      max_chars: Type.Optional(Type.Number({ description: "返回正文最大字符数，500-20000，默认 8000" })),
    }),
    async execute(_toolCallId: string, params: any) {
      const text = await webFetch(String(params?.url ?? ""), Number(params?.max_chars ?? 8000));
      return { content: [{ type: "text", text }], details: {} };
    },
  });

  // 手动命令入口：菜单里显示“联网搜索/网页抓取”，结果加入对话上下文。
  // 用法：/search 关键词  或  /search 3 关键词（指定返回条数 1-10）
  pi.registerCommand("search", {
    description: "联网搜索：/search 关键词（结果加入对话上下文，可继续追问；/search 3 关键词 可指定条数）",
    handler: async (args: string, ctx: any) => {
      const raw = String(args || "").trim();
      if (!raw) {
        ctx.ui.notify("用法：/search 关键词（可选：/search 3 关键词，条数 1-10）", "info");
        return;
      }
      let maxResults = 5;
      let query = raw;
      const m = /^(\d{1,2})\s+(.+)$/.exec(raw);
      if (m) {
        maxResults = Math.max(1, Math.min(10, parseInt(m[1], 10) || 5));
        query = m[2].trim();
      }
      ctx.ui.notify(`正在联网搜索：${query} ...`, "info");
      const result = await webSearch(query, maxResults);
      pi.sendMessage({
        customType: "web-search",
        content: result,
        display: true,
        details: { query, maxResults },
      });
      ctx.ui.notify("联网搜索结果已显示在对话中；继续追问时模型可直接使用这些结果。", "info");
    },
  });

  // 用法：/fetch https://example.com 或 /fetch https://example.com 12000
  pi.registerCommand("fetch", {
    description: "网页抓取：/fetch URL [最大字符数]（抓取正文并加入对话上下文）",
    handler: async (args: string, ctx: any) => {
      const raw = String(args || "").trim();
      if (!raw) {
        ctx.ui.notify("用法：/fetch https://example.com [最大字符数，500-20000]", "info");
        return;
      }
      const parts = raw.split(/\s+/);
      const url = parts[0];
      let maxChars = 8000;
      if (parts[1] && /^\d+$/.test(parts[1])) {
        maxChars = Math.max(500, Math.min(20000, parseInt(parts[1], 10)));
      }
      ctx.ui.notify(`正在抓取：${url} ...`, "info");
      const result = await webFetch(url, maxChars);
      pi.sendMessage({
        customType: "web-fetch",
        content: result,
        display: true,
        details: { url, maxChars },
      });
      ctx.ui.notify("网页正文已显示在对话中；继续追问时模型可直接使用这些内容。", "info");
    },
  });
}
