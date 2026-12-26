import {
  CurrencyScope,
  ExpenseRecord,
  IncomeRecord,
  formatMoney,
  recordToScopeVal,
} from "./csv";

const PALETTE = [
  "#4f8cff",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#6366f1",
  "#14b8a6",
  "#eab308",
  "#ef4444",
  "#84cc16",
];

export interface GroupStat {
  label: string;
  value: number;
  count: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function renderDonutChart(
  container: HTMLElement,
  opts: {
    title: string;
    subtitle?: string;
    centerLabel: string;
    items: GroupStat[];
    scope: CurrencyScope;
    activeFilter?: string;
    onSelectLabel?: (label: string) => void;
  }
): void {
  container.empty();
  const card = container.createDiv({ cls: "adl-chart-card" });

  const header = card.createDiv({ cls: "adl-chart-header" });
  header.createEl("div", { cls: "adl-chart-title", text: opts.title });
  if (opts.subtitle) {
    header.createEl("div", { cls: "adl-chart-subtitle", text: opts.subtitle });
  }

  if (opts.items.length === 0) {
    card.createDiv({ cls: "adl-empty-hint", text: "该周期暂无记录" });
    return;
  }

  const sorted = [...opts.items].sort((a, b) => b.value - a.value);
  const netTotal = sorted.reduce((acc, i) => acc + i.value, 0);
  const posItems = sorted.filter((i) => i.value > 0);
  const posTotal = posItems.reduce((acc, i) => acc + i.value, 0);

  const body = card.createDiv({ cls: "adl-donut-body" });
  const svgWrap = body.createDiv({ cls: "adl-donut-svg-wrap" });

  const size = 168;
  const cx = size / 2;
  const cy = size / 2;
  const r = 60;
  const circumference = 2 * Math.PI * r;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${size} ${size}`,
    width: size,
    height: size,
    class: "adl-donut-svg",
  });

  // Background track
  svg.appendChild(
    svgEl("circle", {
      cx,
      cy,
      r,
      fill: "none",
      stroke: "var(--background-modifier-border)",
      "stroke-width": 22,
    })
  );

  let offset = 0;
  posItems.forEach((item, idx) => {
    const ratio = posTotal > 0 ? item.value / posTotal : 0;
    const segLen = ratio * circumference;
    const color = PALETTE[idx % PALETTE.length];
    const isDimmed = opts.activeFilter && opts.activeFilter !== item.label;

    const circle = svgEl("circle", {
      cx,
      cy,
      r,
      fill: "none",
      stroke: color,
      "stroke-width": opts.activeFilter === item.label ? 25 : 22,
      "stroke-dasharray": `${Math.max(segLen - (posItems.length > 1 ? 1.2 : 0), 0.5)} ${circumference}`,
      "stroke-dashoffset": -offset,
      transform: `rotate(-90 ${cx} ${cy})`,
      class: "adl-donut-seg",
      style: `opacity: ${isDimmed ? "0.35" : "1"}; cursor: ${opts.onSelectLabel ? "pointer" : "default"}`,
    });

    const titleTag = svgEl("title");
    const pct = posTotal > 0 ? ((item.value / posTotal) * 100).toFixed(1) : "0.0";
    titleTag.textContent = `${item.label}: ${formatMoney(item.value, opts.scope)} (${pct}%, ${item.count}笔)`;
    circle.appendChild(titleTag);

    if (opts.onSelectLabel) {
      circle.addEventListener("click", () => opts.onSelectLabel!(item.label));
    }
    svg.appendChild(circle);
    offset += segLen;
  });

  svgWrap.appendChild(svg);
  const centerOverlay = svgWrap.createDiv({ cls: "adl-donut-center" });
  centerOverlay.createDiv({ cls: "adl-donut-center-label", text: opts.centerLabel });
  centerOverlay.createDiv({
    cls: "adl-donut-center-val",
    text: formatMoney(netTotal, opts.scope),
  });

  // Legend list
  const legend = body.createDiv({ cls: "adl-donut-legend" });
  sorted.forEach((item, idx) => {
    const posIdx = posItems.findIndex((p) => p.label === item.label);
    const color = posIdx >= 0 ? PALETTE[posIdx % PALETTE.length] : "#94a3b8";
    const pct = posTotal > 0 && item.value > 0 ? `${((item.value / posTotal) * 100).toFixed(1)}%` : "—";
    const row = legend.createDiv({
      cls: `adl-legend-row ${opts.activeFilter === item.label ? "is-active" : ""}`,
    });
    if (opts.onSelectLabel) {
      row.addEventListener("click", () => opts.onSelectLabel!(item.label));
      row.setAttribute("title", "点击按此项筛选下方明细表（再次点击取消）");
    }

    const left = row.createDiv({ cls: "adl-legend-left" });
    const dot = left.createSpan({ cls: "adl-legend-dot" });
    dot.style.backgroundColor = color;
    left.createSpan({ cls: "adl-legend-name", text: item.label || "(未分类)" });
    left.createSpan({ cls: "adl-legend-count", text: `${item.count}笔` });

    const right = row.createDiv({ cls: "adl-legend-right" });
    right.createSpan({ cls: "adl-legend-amt", text: formatMoney(item.value, opts.scope) });
    right.createSpan({ cls: "adl-legend-pct", text: pct });
  });
}

export interface MonthlyBucket {
  month: string; // YYYY-MM
  expense: number;
  income: number;
  net: number;
}

export function renderMonthlyTrendChart(
  container: HTMLElement,
  opts: {
    title: string;
    buckets: MonthlyBucket[];
    scope: CurrencyScope;
    activeMonth?: string;
    onSelectMonth?: (month: string) => void;
  }
): void {
  container.empty();
  const card = container.createDiv({ cls: "adl-chart-card adl-chart-wide" });

  const header = card.createDiv({ cls: "adl-chart-header adl-chart-header-row" });
  header.createDiv({ cls: "adl-chart-title", text: opts.title });

  const legendBar = header.createDiv({ cls: "adl-inline-legend" });
  const addKey = (color: string, label: string) => {
    const item = legendBar.createSpan({ cls: "adl-inline-legend-item" });
    const dot = item.createSpan({ cls: "adl-legend-dot" });
    dot.style.backgroundColor = color;
    item.createSpan({ text: label });
  };
  addKey("#10b981", "回款收入");
  addKey("#f97316", "净支出");
  addKey("#4f8cff", "净现金流折线");

  if (opts.buckets.length === 0) {
    card.createDiv({ cls: "adl-empty-hint", text: "暂无月度趋势数据" });
    return;
  }

  const buckets = opts.buckets;
  const padL = 58;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const width = Math.max(760, padL + padR + buckets.length * 28);
  const height = 220;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  let maxVal = 0;
  let minVal = 0;
  for (const b of buckets) {
    maxVal = Math.max(maxVal, b.income, b.expense, b.net);
    minVal = Math.min(minVal, b.net, b.expense, 0);
  }
  if (maxVal === 0 && minVal === 0) maxVal = 100;
  const topBound = maxVal * 1.12;
  const botBound = minVal < 0 ? minVal * 1.15 : 0;
  const range = topBound - botBound || 1;

  const yOf = (v: number) => padT + ((topBound - v) / range) * plotH;
  const yZero = yOf(0);

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "adl-trend-svg",
  });

  // Horizontal gridlines (4 ticks)
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const val = botBound + (range * i) / ticks;
    const y = yOf(val);
    svg.appendChild(
      svgEl("line", {
        x1: padL,
        y1: y,
        x2: width - padR,
        y2: y,
        stroke: "var(--background-modifier-border)",
        "stroke-dasharray": Math.abs(val) < 1e-6 ? "" : "3 3",
        "stroke-width": 1,
      })
    );
    const label = svgEl("text", {
      x: padL - 6,
      y: y + 4,
      "text-anchor": "end",
      fill: "var(--text-muted)",
      "font-size": 10,
    });
    const absV = Math.abs(val);
    const shortTxt =
      absV >= 10000
        ? `${(val / 1000).toFixed(0)}k`
        : absV >= 1000
        ? `${(val / 1000).toFixed(1)}k`
        : val.toFixed(0);
    label.textContent = (opts.scope === "USD" ? "$" : "¥") + shortTxt;
    svg.appendChild(label);
  }

  // Zero line highlight if negative exists
  if (botBound < 0) {
    svg.appendChild(
      svgEl("line", {
        x1: padL,
        y1: yZero,
        x2: width - padR,
        y2: yZero,
        stroke: "var(--text-muted)",
        "stroke-width": 1,
        opacity: 0.6,
      })
    );
  }

  const slotW = plotW / buckets.length;
  const barW = Math.min(16, Math.max(5, slotW * 0.28));
  const netPoints: string[] = [];

  buckets.forEach((b, idx) => {
    const centerX = padL + slotW * (idx + 0.5);
    const isSelected = opts.activeMonth === b.month;

    if (isSelected) {
      svg.appendChild(
        svgEl("rect", {
          x: padL + slotW * idx + 2,
          y: padT,
          width: Math.max(slotW - 4, 4),
          height: plotH,
          rx: 4,
          fill: "var(--interactive-accent)",
          opacity: 0.12,
        })
      );
    }

    const tipText = `${b.month}\n回款: ${formatMoney(b.income, opts.scope)}\n净支出: ${formatMoney(
      b.expense,
      opts.scope
    )}\n净现金流: ${b.net >= 0 ? "+" : ""}${formatMoney(b.net, opts.scope)}`;

    // Income bar (left of center)
    const incY = b.income >= 0 ? yOf(b.income) : yZero;
    const incH = Math.max(Math.abs(yZero - yOf(b.income)), b.income !== 0 ? 2 : 0);
    const incRect = svgEl("rect", {
      x: centerX - barW - 1,
      y: incY,
      width: barW,
      height: incH,
      rx: 2,
      fill: "#10b981",
      style: opts.onSelectMonth ? "cursor:pointer" : "",
    });
    const t1 = svgEl("title");
    t1.textContent = tipText;
    incRect.appendChild(t1);
    if (opts.onSelectMonth) incRect.addEventListener("click", () => opts.onSelectMonth!(b.month));
    svg.appendChild(incRect);

    // Expense bar (right of center)
    const expVal = Math.max(b.expense, 0);
    const expY = yOf(expVal);
    const expH = Math.max(Math.abs(yZero - expY), b.expense !== 0 ? 2 : 0);
    const expRect = svgEl("rect", {
      x: centerX + 1,
      y: expY,
      width: barW,
      height: expH,
      rx: 2,
      fill: "#f97316",
      style: opts.onSelectMonth ? "cursor:pointer" : "",
    });
    const t2 = svgEl("title");
    t2.textContent = tipText;
    expRect.appendChild(t2);
    if (opts.onSelectMonth) expRect.addEventListener("click", () => opts.onSelectMonth!(b.month));
    svg.appendChild(expRect);

    // Net line point
    const netY = yOf(b.net);
    netPoints.push(`${centerX.toFixed(1)},${netY.toFixed(1)}`);

    // Month X label — evenly spaced anchored to the latest month
    const labelStep = buckets.length <= 14 ? 1 : buckets.length <= 28 ? 2 : 3;
    const distFromEnd = buckets.length - 1 - idx;
    const showLabel =
      distFromEnd % labelStep === 0 || (idx === 0 && distFromEnd % labelStep >= 2);
    if (showLabel) {
      const mTxt = svgEl("text", {
        x: centerX,
        y: height - 10,
        "text-anchor": "middle",
        fill: isSelected ? "var(--interactive-accent)" : "var(--text-muted)",
        "font-size": 10,
        "font-weight": isSelected ? "700" : "400",
        style: opts.onSelectMonth ? "cursor:pointer" : "",
      });
      mTxt.textContent = b.month.slice(2); // YY-MM
      if (opts.onSelectMonth) mTxt.addEventListener("click", () => opts.onSelectMonth!(b.month));
      svg.appendChild(mTxt);
    }
  });

  if (netPoints.length > 1) {
    svg.appendChild(
      svgEl("polyline", {
        points: netPoints.join(" "),
        fill: "none",
        stroke: "#4f8cff",
        "stroke-width": 2,
      })
    );
  }

  buckets.forEach((b, idx) => {
    const centerX = padL + slotW * (idx + 0.5);
    const netY = yOf(b.net);
    const dot = svgEl("circle", {
      cx: centerX,
      cy: netY,
      r: 3.5,
      fill: b.net >= 0 ? "#4f8cff" : "#ef4444",
      stroke: "var(--background-primary)",
      "stroke-width": 1.5,
      style: opts.onSelectMonth ? "cursor:pointer" : "",
    });
    const t = svgEl("title");
    t.textContent = `${b.month} 净现金流: ${b.net >= 0 ? "+" : ""}${formatMoney(b.net, opts.scope)}`;
    dot.appendChild(t);
    if (opts.onSelectMonth) dot.addEventListener("click", () => opts.onSelectMonth!(b.month));
    svg.appendChild(dot);
  });

  const wrap = card.createDiv({ cls: "adl-trend-wrap" });
  wrap.appendChild(svg);
}

export function renderCalendarView(
  container: HTMLElement,
  opts: {
    month: string; // YYYY-MM
    availableMonths: string[];
    expenses: ExpenseRecord[];
    incomes: IncomeRecord[];
    scope: CurrencyScope;
    fallbackRate: number;
    selectedDate: string | null;
    onChangeMonth: (month: string) => void;
    onSelectDate: (date: string | null) => void;
    onEditExpense: (rec: ExpenseRecord) => void;
    onEditIncome: (rec: IncomeRecord) => void;
  }
): void {
  container.empty();
  const wrap = container.createDiv({ cls: "adl-calendar-section" });

  const nav = wrap.createDiv({ cls: "adl-cal-nav" });
  const prevBtn = nav.createEl("button", { cls: "adl-btn", text: "◀ 上月" });
  const monthSelect = nav.createEl("select", { cls: "adl-select" });
  const allMonths = Array.from(new Set([...opts.availableMonths, opts.month])).sort();
  for (const m of allMonths) {
    const opt = monthSelect.createEl("option", { value: m, text: m });
    if (m === opts.month) opt.selected = true;
  }
  const nextBtn = nav.createEl("button", { cls: "adl-btn", text: "下月 ▶" });

  const shiftMonth = (delta: number) => {
    const [yStr, mStr] = opts.month.split("-");
    const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
    const ny = d.getFullYear();
    const nm = String(d.getMonth() + 1).padStart(2, "0");
    opts.onChangeMonth(`${ny}-${nm}`);
  };
  prevBtn.addEventListener("click", () => shiftMonth(-1));
  nextBtn.addEventListener("click", () => shiftMonth(1));
  monthSelect.addEventListener("change", () => opts.onChangeMonth(monthSelect.value));

  const valOf = (rec: ExpenseRecord | IncomeRecord) =>
    recordToScopeVal(rec, opts.scope, opts.fallbackRate);

  const dayExp = new Map<string, { sum: number; count: number; items: ExpenseRecord[] }>();
  const dayInc = new Map<string, { sum: number; count: number; items: IncomeRecord[] }>();

  for (const e of opts.expenses) {
    if (!e.date.startsWith(opts.month)) continue;
    const cur = dayExp.get(e.date) || { sum: 0, count: 0, items: [] };
    cur.sum += valOf(e);
    cur.count += 1;
    cur.items.push(e);
    dayExp.set(e.date, cur);
  }
  for (const i of opts.incomes) {
    if (!i.date.startsWith(opts.month)) continue;
    const cur = dayInc.get(i.date) || { sum: 0, count: 0, items: [] };
    cur.sum += valOf(i);
    cur.count += 1;
    cur.items.push(i);
    dayInc.set(i.date, cur);
  }

  const grid = wrap.createDiv({ cls: "adl-cal-grid" });
  for (const wd of ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]) {
    grid.createDiv({ cls: "adl-cal-weekday", text: wd });
  }

  const [yearNum, monthNum] = opts.month.split("-").map(Number);
  const firstDay = new Date(yearNum, monthNum - 1, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();

  for (let i = 0; i < startOffset; i++) {
    grid.createDiv({ cls: "adl-cal-cell is-empty" });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${opts.month}-${String(d).padStart(2, "0")}`;
    const eStat = dayExp.get(iso);
    const iStat = dayInc.get(iso);
    const hasData = Boolean(eStat || iStat);
    const isSelected = opts.selectedDate === iso;

    const cell = grid.createDiv({
      cls: `adl-cal-cell ${hasData ? "has-data" : ""} ${isSelected ? "is-selected" : ""}`,
    });
    cell.addEventListener("click", () => {
      opts.onSelectDate(isSelected ? null : iso);
    });

    const top = cell.createDiv({ cls: "adl-cal-day-top" });
    top.createSpan({ cls: "adl-cal-day-num", text: String(d) });
    if (hasData) {
      const cnt = (eStat?.count || 0) + (iStat?.count || 0);
      top.createSpan({ cls: "adl-cal-day-cnt", text: `${cnt}笔` });
    }

    if (iStat) {
      const netMap = new Map<string, number>();
      for (const item of iStat.items) {
        const k = item.network || item.title || "回款";
        netMap.set(k, (netMap.get(k) || 0) + valOf(item));
      }
      const rankedNets = Array.from(netMap.entries()).sort(
        (a, b) => Math.abs(b[1]) - Math.abs(a[1])
      );
      const topNetName = rankedNets.length > 0 ? rankedNets[0][0] : "回款";
      const catLabel = rankedNets.length > 1 ? `${topNetName} 等` : topNetName;

      const pill = cell.createDiv({ cls: "adl-cal-pill is-income" });
      pill.createSpan({ cls: "adl-cal-pill-cat", text: catLabel });
      pill.createSpan({
        cls: "adl-cal-pill-amt",
        text: `+${formatMoney(iStat.sum, opts.scope)}`,
      });
      pill.setAttribute(
        "title",
        rankedNets
          .map(([k, v]) => `${k}: +${formatMoney(v, opts.scope)}`)
          .join("\n")
      );
    }
    if (eStat) {
      const isRefundNet = eStat.sum < 0;
      const tagMap = new Map<string, number>();
      for (const item of eStat.items) {
        const k = item.tag || item.title || "支出";
        tagMap.set(k, (tagMap.get(k) || 0) + valOf(item));
      }
      const rankedTags = Array.from(tagMap.entries()).sort(
        (a, b) => Math.abs(b[1]) - Math.abs(a[1])
      );
      const topTagName = rankedTags.length > 0 ? rankedTags[0][0] : "支出";
      const catLabel = rankedTags.length > 1 ? `${topTagName} 等` : topTagName;

      const pill = cell.createDiv({
        cls: `adl-cal-pill ${isRefundNet ? "is-refund" : "is-expense"}`,
      });
      pill.createSpan({ cls: "adl-cal-pill-cat", text: catLabel });
      pill.createSpan({
        cls: "adl-cal-pill-amt",
        text: `${isRefundNet ? "退 " : "-"}${formatMoney(Math.abs(eStat.sum), opts.scope)}`,
      });
      pill.setAttribute(
        "title",
        rankedTags
          .map(([k, v]) => `${k}: ${v < 0 ? "退 " : "-"}${formatMoney(Math.abs(v), opts.scope)}`)
          .join("\n")
      );
    }
  }

  // Day detail drawer below calendar
  if (opts.selectedDate && opts.selectedDate.startsWith(opts.month)) {
    const eList = dayExp.get(opts.selectedDate)?.items || [];
    const iList = dayInc.get(opts.selectedDate)?.items || [];
    const detail = wrap.createDiv({ cls: "adl-cal-detail" });
    detail.createEl("h4", {
      text: `${opts.selectedDate} 当日明细（支出 ${eList.length} 笔 / 回款 ${iList.length} 笔）`,
    });
    if (eList.length === 0 && iList.length === 0) {
      detail.createDiv({ cls: "adl-empty-hint", text: "当日无收支记录" });
    } else {
      for (const inc of iList) {
        const row = detail.createDiv({ cls: "adl-cal-detail-row" });
        row.createSpan({ cls: "adl-badge is-income", text: `回款 · ${inc.currency}` });
        row.createSpan({
          cls: "adl-cal-detail-desc",
          text: `${inc.title} (${inc.network}${inc.offer ? " · " + inc.offer : ""})${
            inc.note ? " — " + inc.note : ""
          }`,
        });
        row.createSpan({
          cls: "adl-cal-detail-amt adl-amt-pos",
          text: `+${formatMoney(inc.amount, inc.currency, inc.amountStr)}`,
        });
        const editBtn = row.createEl("button", { cls: "adl-icon-btn adl-cal-edit-btn", text: "编辑" });
        editBtn.addEventListener("click", () => opts.onEditIncome(inc));
      }
      for (const exp of eList) {
        const row = detail.createDiv({ cls: "adl-cal-detail-row" });
        row.createSpan({
          cls: `adl-badge ${exp.amount < 0 ? "is-refund" : "is-expense"}`,
          text: `${exp.amount < 0 ? "退款" : "支出"} · ${exp.currency}`,
        });
        row.createSpan({
          cls: "adl-cal-detail-desc",
          text: `${exp.title} · ${exp.tag}${exp.vendor ? " · " + exp.vendor : ""}${
            exp.payment_method ? " (" + exp.payment_method + ")" : ""
          }${exp.note ? " — " + exp.note : ""}`,
        });
        row.createSpan({
          cls: `adl-cal-detail-amt ${exp.amount < 0 ? "adl-amt-pos" : "adl-amt-neg"}`,
          text: formatMoney(exp.amount, exp.currency, exp.amountStr),
        });
        const editBtn = row.createEl("button", { cls: "adl-icon-btn adl-cal-edit-btn", text: "编辑" });
        editBtn.addEventListener("click", () => opts.onEditExpense(exp));
      }
    }
  }
}
