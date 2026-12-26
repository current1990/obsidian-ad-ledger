export type Currency = "CNY" | "USD";
export type CurrencyScope = "CNY" | "USD" | "ALL";

export interface ExpenseRecord {
  id: string;
  date: string; // YYYY-MM-DD
  currency: Currency;
  amountStr: string;
  amount: number;
  fxRateStr: string;
  fxRate: number | null;
  amountCnyStr: string;
  amountCny: number | null;
  title: string;
  tag: string;
  vendor: string;
  payment_method: string;
  note: string;
}

export interface IncomeRecord {
  id: string;
  date: string; // YYYY-MM-DD
  currency: Currency;
  amountStr: string;
  amount: number;
  fxRateStr: string;
  fxRate: number | null;
  amountCnyStr: string;
  amountCny: number | null;
  title: string;
  network: string;
  offer: string;
  note: string;
}

export interface LedgerData {
  expenses: ExpenseRecord[];
  incomes: IncomeRecord[];
  latestFxRate: number;
  options: {
    expenseTitles: string[];
    expenseTags: string[];
    vendors: string[];
    paymentMethods: string[];
    networks: string[];
    offers: string[];
  };
}

export const DEFAULT_EXPENSE_TITLES = [
  "Google",
  "Proxy",
  "Server",
  "Tracker & Cloak",
  "指纹环境",
  "电话号码",
  "AI",
  "杂项",
];

export const DEFAULT_EXPENSE_TAGS = [
  "GoogleAds充值",
  "ISP代理",
  "住宅代理",
  "代理费用",
  "指纹费用",
  "电话号码费用",
  "Domain",
  "服务器",
  "Tracker & Cloak",
  "Semrush",
  "大模型API",
  "Google账号",
  "广告",
  "杂费",
];

export const DEFAULT_VENDORS = [
  "个人户",
  "易点",
  "星谷云",
  "Panda",
  "Adfly",
  "讯梦",
  "维卓",
  "Enjoy代理",
  "Iproyal",
  "ProxySeller",
  "922S5",
  "Ip2world",
  "神龙",
  "Ipts",
  "AdsPower",
  "MaxConv",
  "Traffic Armor",
  "GoDaddy",
  "腾讯云",
  "Semrush",
  "Pingme",
  "Sms-activate",
  "Gmail",
  "百度千帆",
  "培训",
  "快递费",
  "打印费",
];

export const DEFAULT_PAYMENT_METHODS = [
  "支付宝",
  "微信",
  "银行卡",
  "Paypal",
  "ZA Bank",
  "HSBC",
  "连连",
  "对公转账",
  "退款",
];

export const DEFAULT_NETWORKS = [
  "LinkHaitao",
  "PartnerBoost",
  "PartnerMatic",
  "BonusArrive",
  "多麦",
  "Rebatesme",
  "Yeahpromos",
  "Linkbest",
  "Chirpyest",
  "Yazing",
  "VisionStar",
  "EngageVantage",
  "UltraInfluence",
  "CreatorFlare",
  "BrandSparkHub",
  "CollabGlow",
  "BonusEarned",
];

export function parseCsvRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (i + 1 < text.length && text[i + 1] === "\n") {
          i++;
        }
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }
  if (inQuotes || field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
}

export function escapeCsvField(val: string): string {
  const s = val ?? "";
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeCsv(headers: string[], records: Record<string, string>[]): string {
  const lines: string[] = [headers.map(escapeCsvField).join(",")];
  for (const rec of records) {
    lines.push(headers.map((h) => escapeCsvField(rec[h] ?? "")).join(","));
  }
  return lines.join("\n") + "\n";
}

function parseOptionalNumber(s: string): number | null {
  if (!s) return null;
  const n = Number(s);
  return Number.isNaN(n) ? null : n;
}

export function parseExpensesCsv(csvText: string): ExpenseRecord[] {
  const matrix = parseCsvRows(csvText);
  if (matrix.length <= 1) return [];
  const headers = matrix[0].map((h) => h.trim());
  const idx = (name: string) => headers.indexOf(name);

  const iId = idx("id");
  const iDate = idx("date");
  const iCur = idx("currency");
  const iAmt = idx("amount");
  const iFx = idx("fx_rate");
  const iCny = idx("amount_cny");
  const iTitle = idx("title");
  const iTag = idx("tag");
  const iVendor = idx("vendor");
  const iPay = idx("payment_method");
  const iNote = idx("note");

  const out: ExpenseRecord[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r];
    const get = (i: number) => (i >= 0 && i < cols.length ? cols[i].trim() : "");
    const amountStr = get(iAmt);
    if (!amountStr) continue;
    const amount = Number(amountStr);
    if (Number.isNaN(amount)) continue;
    const curRaw = get(iCur).toUpperCase();
    const currency: Currency = curRaw === "USD" ? "USD" : "CNY";
    const fxRateStr = currency === "USD" ? get(iFx) : "";
    const amountCnyStr = currency === "USD" ? get(iCny) : "";
    out.push({
      id: get(iId) || generateRecordId("exp", get(iDate)),
      date: get(iDate),
      currency,
      amountStr,
      amount,
      fxRateStr,
      fxRate: parseOptionalNumber(fxRateStr),
      amountCnyStr,
      amountCny: parseOptionalNumber(amountCnyStr),
      title: get(iTitle),
      tag: get(iTag),
      vendor: get(iVendor),
      payment_method: get(iPay),
      note: get(iNote),
    });
  }
  return out;
}

export function parseIncomeCsv(csvText: string): IncomeRecord[] {
  const matrix = parseCsvRows(csvText);
  if (matrix.length <= 1) return [];
  const headers = matrix[0].map((h) => h.trim());
  const idx = (name: string) => headers.indexOf(name);

  const iId = idx("id");
  const iDate = idx("date");
  const iCur = idx("currency");
  const iAmt = idx("amount");
  const iFx = idx("fx_rate");
  const iCny = idx("amount_cny");
  const iTitle = idx("title");
  const iNet = idx("network");
  const iOffer = idx("offer");
  const iNote = idx("note");

  const out: IncomeRecord[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r];
    const get = (i: number) => (i >= 0 && i < cols.length ? cols[i].trim() : "");
    const amountStr = get(iAmt);
    if (!amountStr) continue;
    const amount = Number(amountStr);
    if (Number.isNaN(amount)) continue;
    const curRaw = get(iCur).toUpperCase();
    const currency: Currency = curRaw === "USD" ? "USD" : "CNY";
    const fxRateStr = currency === "USD" ? get(iFx) : "";
    const amountCnyStr = currency === "USD" ? get(iCny) : "";
    out.push({
      id: get(iId) || generateRecordId("inc", get(iDate)),
      date: get(iDate),
      currency,
      amountStr,
      amount,
      fxRateStr,
      fxRate: parseOptionalNumber(fxRateStr),
      amountCnyStr,
      amountCny: parseOptionalNumber(amountCnyStr),
      title: get(iTitle),
      network: get(iNet),
      offer: get(iOffer),
      note: get(iNote),
    });
  }
  return out;
}

export function serializeExpensesCsv(records: ExpenseRecord[]): string {
  const sorted = [...records].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency) || a.id.localeCompare(b.id)
  );
  return serializeCsv(
    [
      "id",
      "date",
      "currency",
      "amount",
      "fx_rate",
      "amount_cny",
      "title",
      "tag",
      "vendor",
      "payment_method",
      "note",
    ],
    sorted.map((r) => ({
      id: r.id,
      date: r.date,
      currency: r.currency,
      amount: r.amountStr,
      fx_rate: r.currency === "USD" ? r.fxRateStr : "",
      amount_cny: r.currency === "USD" ? r.amountCnyStr : "",
      title: r.title,
      tag: r.tag,
      vendor: r.vendor,
      payment_method: r.payment_method,
      note: r.note,
    }))
  );
}

export function serializeIncomeCsv(records: IncomeRecord[]): string {
  const sorted = [...records].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency) || a.id.localeCompare(b.id)
  );
  return serializeCsv(
    [
      "id",
      "date",
      "currency",
      "amount",
      "fx_rate",
      "amount_cny",
      "title",
      "network",
      "offer",
      "note",
    ],
    sorted.map((r) => ({
      id: r.id,
      date: r.date,
      currency: r.currency,
      amount: r.amountStr,
      fx_rate: r.currency === "USD" ? r.fxRateStr : "",
      amount_cny: r.currency === "USD" ? r.amountCnyStr : "",
      title: r.title,
      network: r.network,
      offer: r.offer,
      note: r.note,
    }))
  );
}

export function recordToCny(
  rec: { currency: Currency; amount: number; fxRate: number | null; amountCny: number | null },
  fallbackRate = 6.71
): number {
  if (rec.currency === "CNY") return rec.amount;
  if (rec.amountCny !== null) return rec.amountCny;
  const r = rec.fxRate ?? fallbackRate;
  return Math.round(rec.amount * r * 100) / 100;
}

export function recordToScopeVal(
  rec: { currency: Currency; amount: number; fxRate: number | null; amountCny: number | null },
  scope: CurrencyScope,
  fallbackRate = 6.71
): number {
  if (scope === "ALL") return recordToCny(rec, fallbackRate);
  return rec.amount;
}

function mergeUniqueOptions(defaults: string[], observed: string[]): string[] {
  const set = new Set<string>();
  for (const d of defaults) {
    if (d) set.add(d);
  }
  for (const o of observed) {
    if (o) set.add(o);
  }
  return Array.from(set);
}

export function buildLedgerData(expenses: ExpenseRecord[], incomes: IncomeRecord[]): LedgerData {
  let latestDate = "";
  let latestFxRate = 6.7118;
  for (const r of [...expenses, ...incomes]) {
    if (r.currency === "USD" && r.fxRate && r.fxRate > 0 && r.date >= latestDate) {
      latestDate = r.date;
      latestFxRate = r.fxRate;
    }
  }

  return {
    expenses,
    incomes,
    latestFxRate,
    options: {
      expenseTitles: mergeUniqueOptions(DEFAULT_EXPENSE_TITLES, expenses.map((e) => e.title)),
      expenseTags: mergeUniqueOptions(DEFAULT_EXPENSE_TAGS, expenses.map((e) => e.tag)),
      vendors: mergeUniqueOptions(DEFAULT_VENDORS, expenses.map((e) => e.vendor)),
      paymentMethods: mergeUniqueOptions(
        DEFAULT_PAYMENT_METHODS,
        expenses.map((e) => e.payment_method)
      ),
      networks: mergeUniqueOptions(
        DEFAULT_NETWORKS,
        incomes.flatMap((i) => i.network.split("|").map((s) => s.trim()))
      ),
      offers: mergeUniqueOptions([], incomes.map((i) => i.offer)).sort((a, b) =>
        a.localeCompare(b)
      ),
    },
  };
}

export async function fetchDailyUsdCnyRate(dateIso: string, fallback: number): Promise<number> {
  try {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? dateIso : "latest";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const resp = await fetch(`https://api.frankfurter.dev/v1/${cleanDate}?base=USD&symbols=CNY`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return fallback;
    const json = await resp.json();
    const cny = json?.rates?.CNY;
    if (typeof cny === "number" && cny > 0) {
      return cny;
    }
  } catch {
    // Offline or timeout — gracefully fall back to latest observed rate
  }
  return fallback;
}

export function generateRecordId(prefix: "exp" | "inc", dateStr: string): string {
  const cleanDate = (dateStr || todayIso()).replace(/-/g, "");
  const rand = Math.random().toString(16).slice(2, 8);
  return `${prefix}-${cleanDate}-${rand}`;
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatMoney(val: number, scope: CurrencyScope, exactStr?: string): string {
  const sym = scope === "USD" ? "$" : "¥";
  const sign = val < 0 ? "-" : "";
  if (exactStr !== undefined) {
    const clean = exactStr.startsWith("-") ? exactStr.slice(1) : exactStr;
    const parts = clean.split(".");
    const intPart = Number(parts[0] || "0").toLocaleString("en-US");
    const decPart = parts.length > 1 ? `.${parts[1]}` : "";
    return `${sign}${sym}${intPart}${decPart}`;
  }
  const abs = Math.abs(val);
  const rounded3 = Math.round(abs * 1000) / 1000;
  const has3rd = Math.abs(rounded3 * 100 - Math.round(rounded3 * 100)) > 1e-6;
  return (
    sign +
    sym +
    abs.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: has3rd ? 3 : 2,
    })
  );
}
