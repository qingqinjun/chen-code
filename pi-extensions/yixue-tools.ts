// 尘自带插件：真随机 + 玄学起卦/起局（创作取象）
// 工具：
//   random_number  密码学安全的真随机整数（默认 1-100）
//   yixue_cast     第一层脚本真随机抽法；第二层六爻/梅花/六壬脚本起卦，
//                  奇门遁甲/四柱八字/紫微斗数等时间类方法脚本给准确时间、模型起局
// 命令：/divine [问题]、/random [范围]
import { Type } from "typebox";
import { randomInt } from "node:crypto";

const METHODS = ["六爻", "梅花易数", "六壬", "奇门遁甲", "四柱八字", "紫微斗数"];
const TIME_METHODS = new Set(["奇门遁甲", "四柱八字", "紫微斗数"]);
const METHOD_ALIASES: Record<string, string> = {
  "六爻": "六爻",
  "梅花": "梅花易数",
  "梅花易数": "梅花易数",
  "六壬": "六壬",
  "奇门": "奇门遁甲",
  "奇门遁甲": "奇门遁甲",
  "八字": "四柱八字",
  "四柱": "四柱八字",
  "四柱八字": "四柱八字",
  "紫微": "紫微斗数",
  "紫微斗数": "紫微斗数",
};
const TRIGRAMS = [
  { name: "乾", bits: [1, 1, 1] },
  { name: "兑", bits: [1, 1, 0] },
  { name: "离", bits: [1, 0, 1] },
  { name: "震", bits: [1, 0, 0] },
  { name: "巽", bits: [0, 1, 1] },
  { name: "坎", bits: [0, 1, 0] },
  { name: "艮", bits: [0, 0, 1] },
  { name: "坤", bits: [0, 0, 0] },
];
const HEX_NAMES: Record<string, Record<string, string>> = {
  乾: { 乾: "乾为天", 兑: "天泽履", 离: "天火同人", 震: "天雷无妄", 巽: "天风姤", 坎: "天水讼", 艮: "天山遁", 坤: "天地否" },
  兑: { 乾: "泽天夬", 兑: "兑为泽", 离: "泽火革", 震: "泽雷随", 巽: "泽风大过", 坎: "泽水困", 艮: "泽山咸", 坤: "泽地萃" },
  离: { 乾: "火天大有", 兑: "火泽睽", 离: "离为火", 震: "火雷噬嗑", 巽: "火风鼎", 坎: "火水未济", 艮: "火山旅", 坤: "火地晋" },
  震: { 乾: "雷天大壮", 兑: "雷泽归妹", 离: "雷火丰", 震: "震为雷", 巽: "雷风恒", 坎: "雷水解", 艮: "雷山小过", 坤: "雷地豫" },
  巽: { 乾: "风天小畜", 兑: "风泽中孚", 离: "风火家人", 震: "风雷益", 巽: "巽为风", 坎: "风水涣", 艮: "风山渐", 坤: "风地观" },
  坎: { 乾: "水天需", 兑: "水泽节", 离: "水火既济", 震: "水雷屯", 巽: "水风井", 坎: "坎为水", 艮: "水山蹇", 坤: "水地比" },
  艮: { 乾: "山天大畜", 兑: "山泽损", 离: "山火贲", 震: "山雷颐", 巽: "山风蛊", 坎: "山水蒙", 艮: "艮为山", 坤: "山地剥" },
  坤: { 乾: "地天泰", 兑: "地泽临", 离: "地火明夷", 震: "地雷复", 巽: "地风升", 坎: "地水师", 艮: "地山谦", 坤: "坤为地" },
};
const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const STEMS = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];

function shanghaiNow(): { text: string; iso: string } {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = d.getUTCFullYear();
  const mo = pad(d.getUTCMonth() + 1);
  const da = pad(d.getUTCDate());
  const h = pad(d.getUTCHours());
  const mi = pad(d.getUTCMinutes());
  const s = pad(d.getUTCSeconds());
  return {
    text: `${y}-${mo}-${da} ${h}:${mi}:${s} +08:00`,
    iso: `${y}-${mo}-${da}T${h}:${mi}:${s}+08:00`,
  };
}

function trigramName(bits: number[]): string {
  const key = bits.join("");
  for (const t of TRIGRAMS) if (t.bits.join("") === key) return t.name;
  return "坤";
}

function hexInfo(lines: number[]): { name: string; upper: string; lower: string } {
  const lower = trigramName(lines.slice(0, 3));
  const upper = trigramName(lines.slice(3, 6));
  return { name: HEX_NAMES[upper][lower], upper, lower };
}

function changedLines(lines: number[], movingIdx: number[]): number[] {
  const out = lines.slice();
  for (const idx of movingIdx) out[idx] = out[idx] ? 0 : 1;
  return out;
}

function pickUnique(arr: string[], n: number): string[] {
  const copy = arr.slice();
  for (let i = 0; i < n; i++) {
    const j = randomInt(i, copy.length);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

function parseMethod(raw: string): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  return METHOD_ALIASES[s] || null;
}

function lineKind(value: number): string {
  if (value === 6) return "老阴（动，变阳）";
  if (value === 7) return "少阳";
  if (value === 8) return "少阴";
  return "老阳（动，变阴）";
}

function castLiuyiao(): string[] {
  const out: string[] = ["第二层·起卦：脚本模拟三枚硬币六次（自下而上）"];
  const values: number[] = [];
  for (let i = 0; i < 6; i++) {
    const coins = [0, 0, 0].map(() => (randomInt(0, 2) ? 3 : 2));
    const value = coins.reduce((a, b) => a + b, 0);
    values.push(value);
    out.push(`  ${["初爻", "二爻", "三爻", "四爻", "五爻", "上爻"][i]}：${coins.join("+")}=${value} ${lineKind(value)}`);
  }
  const benBits = values.map((v) => (v % 2 === 1 ? 1 : 0));
  const moving = values.map((v, i) => (v === 6 || v === 9 ? i : -1)).filter((i) => i >= 0);
  const ben = hexInfo(benBits);
  out.push(`本卦：${ben.name}（上${ben.upper} 下${ben.lower}）`);
  if (moving.length) {
    const bian = hexInfo(changedLines(benBits, moving));
    out.push(`变卦：${bian.name}（上${bian.upper} 下${bian.lower}）`);
    out.push(`动爻：${moving.map((i) => ["初爻", "二爻", "三爻", "四爻", "五爻", "上爻"][i]).join("、")}`);
  } else {
    out.push("变卦：无动爻（静卦）");
  }
  return out;
}

const MEIHUA_NUM: Array<{ bits: number[]; name: string }> = [
  { bits: [1, 1, 1], name: "乾" },
  { bits: [1, 1, 0], name: "兑" },
  { bits: [1, 0, 1], name: "离" },
  { bits: [1, 0, 0], name: "震" },
  { bits: [0, 1, 1], name: "巽" },
  { bits: [0, 1, 0], name: "坎" },
  { bits: [0, 0, 1], name: "艮" },
  { bits: [0, 0, 0], name: "坤" },
];

function castMeihua(): string[] {
  const upperNum = randomInt(1, 9);
  const lowerNum = randomInt(1, 9);
  const moving = randomInt(1, 7);
  const upper = MEIHUA_NUM[upperNum - 1];
  const lower = MEIHUA_NUM[lowerNum - 1];
  const bits = [...lower.bits, ...upper.bits];
  const ben = hexInfo(bits);
  const bian = hexInfo(changedLines(bits, [moving - 1]));
  return [
    "第二层·起卦：脚本随机取数（梅花易数·先天八卦数）",
    `取数：上卦数 ${upperNum}（${upper.name}），下卦数 ${lowerNum}（${lower.name}），动爻 ${moving}（自下而上）`,
    `本卦：${ben.name}（上${ben.upper} 下${ben.lower}）`,
    `变卦：${bian.name}（上${bian.upper} 下${bian.lower}）`,
    `动爻：第 ${moving} 爻`,
  ];
}

function castLiuren(): string[] {
  const monthGeneral = BRANCHES[randomInt(0, BRANCHES.length)];
  const divTime = BRANCHES[randomInt(0, BRANCHES.length)];
  const dayStem = STEMS[randomInt(0, STEMS.length)];
  const dayBranch = BRANCHES[randomInt(0, BRANCHES.length)];
  const fourLessons = pickUnique(BRANCHES, 4);
  const threePass = pickUnique(BRANCHES, 3);
  const generals = pickUnique(
    ["贵人", "螣蛇", "朱雀", "六合", "勾陈", "青龙", "天空", "白虎", "太常", "玄武", "太阴", "天后"],
    3,
  );
  return [
    "第二层·起卦：脚本随机取象（六壬课体；用于创作意象扰动，非严格历法排盘）",
    `月将：${monthGeneral}；占时：${divTime}；日干：${dayStem}；日支：${dayBranch}`,
    `四课：${fourLessons.join("、")}`,
    `三传（初传→中传→末传）：${threePass.join(" → ")}`,
    `天将取象：${generals.join("、")}`,
  ];
}

function buildCast(question: string, requestedMethod: string, context: string) {
  const parsed = parseMethod(requestedMethod);
  const invalidRequested = String(requestedMethod || "").trim() !== "" && parsed === null;
  const method = invalidRequested ? "" : parsed || METHODS[randomInt(0, METHODS.length)];
  if (invalidRequested) {
    const text = [
      `错误：不支持的方法「${String(requestedMethod).trim()}」。`,
      `可用方法：${METHODS.join("、")}。`,
      "如果不指定方法，调用时不要传 method，脚本会用真随机抽取。",
    ].join("\n");
    return { text, method: "", mode: "error", timestamp: shanghaiNow().iso };
  }
  const layer1 = parsed ? "用户指定" : "脚本真随机抽取";
  const ts = shanghaiNow();
  const out: string[] = [];
  out.push(`第一层·抽法：${method}（${layer1}）`);
  out.push(`起局时间（Asia/Shanghai）：${ts.text}`);
  if (question) out.push(`所问：${question}`);
  if (context) out.push(`语境/取象线索：${context}`);
  out.push("");

  let mode = "script_cast";
  if (method === "六爻") out.push(...castLiuyiao());
  else if (method === "梅花易数") out.push(...castMeihua());
  else if (method === "六壬") out.push(...castLiuren());
  else if (TIME_METHODS.has(method)) {
    mode = "time_based_model";
    out.push("第二层·起局：时间起局（由模型处理）");
    out.push(`准确时间戳：${ts.iso}`);
    out.push(
      `说明：脚本已完成第一层抽法并给出准确时间；${method} 属时间起局，请根据上面的时间自行排盘/起局，不要编造或改动时间。`,
    );
  }
  out.push("");
  out.push("提示：把这次起卦/起局当作创作取象与随机扰动，不是确定预言；请结合问题、语境与既有设定，给出具体、可执行、不按套路走的 2—3 个走向或人物选择，不要声称命中注定。");
  return {
    text: out.join("\n"),
    method,
    mode,
    timestamp: ts.iso,
    layer1: parsed ? "user_specified" : "script_true_random",
  };
}

function randomResultText(minRaw: any, maxRaw: any) {
  let lo = 1;
  let hi = 100;
  if (minRaw !== undefined && minRaw !== null && String(minRaw).trim() !== "") lo = Number(minRaw);
  if (maxRaw !== undefined && maxRaw !== null && String(maxRaw).trim() !== "") hi = Number(maxRaw);
  lo = Math.trunc(lo);
  hi = Math.trunc(hi);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    return { ok: false, text: "错误：范围必须是整数。用法：/random 1 100" };
  }
  if (lo > hi) {
    return { ok: false, text: "错误：最小值不能大于最大值。用法：/random 1 100" };
  }
  if (hi - lo > 2 ** 48 - 2) {
    return { ok: false, text: "错误：范围过大。当前支持安全整数范围内的随机整数。" };
  }
  const n = randomInt(lo, hi + 1);
  return {
    ok: true,
    value: n,
    min: lo,
    max: hi,
    text: [
      `真随机结果：${n}`,
      `范围：${lo}..${hi}`,
      "随机源：Node.js node:crypto randomInt（密码学安全随机）",
      "说明：这是脚本真随机抽取，不是模型猜的；可用于用户随机报数、抽签或小说人物/选项的随机决定。",
    ].join("\n"),
  };
}

export default function (pi: any) {
  pi.registerTool({
    name: "random_number",
    label: "真随机数",
    description:
      "密码学安全的真随机整数。用户要求随机报一个数、抽签、在几个选项/角色/行动中随机选择，或写作需要随机决定时调用；不要让模型自己编随机数或按套路选数。默认范围 1-100。",
    parameters: Type.Object({
      min: Type.Optional(Type.Number({ description: "最小值（整数），默认 1" })),
      max: Type.Optional(Type.Number({ description: "最大值（整数），默认 100" })),
    }),
    async execute(_toolCallId: string, params: any) {
      const r = randomResultText(params?.min, params?.max);
      return { content: [{ type: "text", text: r.text }], details: r };
    },
  });

  pi.registerTool({
    name: "yixue_cast",
    label: "玄学随机起卦",
    description:
      "玄学随机取象工具，用于写作卡住、让主角/反派跳出套路、制造意象扰动：第一层由脚本用真随机抽取方法（六爻、梅花易数、六壬、奇门遁甲、四柱八字、紫微斗数）；第二层六爻/梅花/六壬由脚本起卦，奇门遁甲/四柱八字/紫微斗数属时间起局，脚本给准确时间、由模型自行排盘起局。只有用户明确指定方法时才传 method，否则不要自己选方法。解读只作创作取象，不是确定预言。",
    parameters: Type.Object({
      question: Type.Optional(Type.String({ description: "所问/写作卡住的地方，例如：主角下一步怎么走？" })),
      method: Type.Optional(Type.String({ description: "仅在用户明确指定时填写：六爻、梅花易数、六壬、奇门遁甲、四柱八字、紫微斗数；留空则由脚本真随机抽取" })),
      context: Type.Optional(Type.String({ description: "可选的语境/取象线索，例如：悬疑小说、雨夜、反派是旧警察" })),
    }),
    async execute(_toolCallId: string, params: any) {
      const r = buildCast(String(params?.question ?? ""), String(params?.method ?? ""), String(params?.context ?? ""));
      return {
        content: [{ type: "text", text: r.text }],
        details: { method: r.method, mode: r.mode, timestamp: r.timestamp, layer1: r.layer1 },
      };
    },
  });

  pi.registerCommand("divine", {
    description: "玄学随机起卦：/divine [问题]（脚本真随机抽法并起卦；时间类交给模型起局，结果加入对话上下文）",
    handler: async (args: string, ctx: any) => {
      const question = String(args || "").trim();
      ctx.ui.notify("正在用脚本真随机抽取方法并起卦 ...", "info");
      const r = buildCast(question, "", "");
      pi.sendMessage({
        customType: "yixue-cast",
        content: r.text,
        display: true,
        details: { method: r.method, mode: r.mode, timestamp: r.timestamp },
      });
      ctx.ui.notify(`本次抽到：${r.method}；结果已显示在对话中，可继续追问或让模型解读。`, "info");
    },
  });

  pi.registerCommand("random", {
    description: "真随机报数：/random [min] [max]（默认 1 100；也可 /random 100 表示 1-100）",
    handler: async (args: string, ctx: any) => {
      const raw = String(args || "").trim();
      const parts = raw ? raw.split(/\s+/) : [];
      let minArg: any = undefined;
      let maxArg: any = undefined;
      if (parts.length === 1) {
        minArg = 1;
        maxArg = parts[0];
      } else if (parts.length >= 2) {
        minArg = parts[0];
        maxArg = parts[1];
      }
      const r: any = randomResultText(minArg, maxArg);
      if (!r.ok) {
        ctx.ui.notify(r.text, "error");
        return;
      }
      pi.sendMessage({
        customType: "random-number",
        content: r.text,
        display: true,
        details: { value: r.value, min: r.min, max: r.max },
      });
      ctx.ui.notify(`真随机结果：${r.value}（已加入对话上下文）`, "info");
    },
  });
}
