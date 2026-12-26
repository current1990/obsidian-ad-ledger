import { App } from "obsidian";
import {
  GroupStat,
  MonthlyBucket,
  renderCalendarView,
  renderDonutChart,
  renderMonthlyTrendChart,
} from "./charts";
import {
  Currency,
  CurrencyScope,
  ExpenseRecord,
  IncomeRecord,
  LedgerData,
  formatMoney,
  recordToCny,
  recordToScopeVal,
} from "./csv";
import {
  ConfirmDeleteModal,
  EXPENSE_PRESETS,
  ExpenseModal,
  ExpensePreset,
  IncomeModal,
} from "./modals";

export interface LedgerStoreAdapter {
  app: App;
  getData(): LedgerData;
  reloadFromDisk(): Promise<void>;
  upsertExpense(rec: ExpenseRecord): Promise<void>;
  deleteExpense(id: string): Promise<void>;
  upsertIncome(rec: IncomeRecord): Promise<void>;
  deleteIncome(id: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export interface DashboardInitConfig {
  currency?: CurrencyScope;
  period?: string;
  tab?: "expenses" | "income" | "calendar";
}

type DetailTab = "expenses" | "income" | "calendar";
type SortField = "date" | "amount";

export class LedgerDashboard {
  private container: HTMLElement;
  private store: LedgerStoreAdapter;
  private unsubscribe: (() => void) | null = null;

  private scope: CurrencyScope = "CNY";
  private period = "this_year";
  private activeTab: DetailTab = "expenses";

  // Detail filters
  private searchQuery = "";
  private syncTableWithPeriod = true;
  private filterTag = "";
  private filterVendor = "";
  private filterPay = "";
  private filterRefundOnly = false;
  private filterNetwork = "";
  private filterOffer = "";

  // Sorting & pagination
  private sortField: SortField = "date";
  private sortAsc = false;
  private pageLimit = 50;

  // Calendar state
  private calendarMonth = "";
  private calendarSelectedDate: string | null = null;

  constructor(container: HTMLElement, store: LedgerStoreAdapter, init?: DashboardInitConfig) {
    this.container = container;
    this.store = store;
    if (init?.currency) this.scope = init.currency;
    if (init?.period) this.period = init.period;
    if (init?.tab) this.activeTab = init.tab;
  }

  mount(): void {
    this.unsubscribe = this.store.subscribe(() => this.render());
    this.render();
  }

  destroy(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.container.empty();
  }

  private getNowParts(): {
    curYear: string;
    lastYear: string;
    curMonth: string;
    lastMonth: string;
  } {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const prev = new Date(y, m - 2, 1);
    return {
      curYear: String(y),
      lastYear: String(y - 1),
      curMonth: `${y}-${String(m).padStart(2, "0")}`,
      lastMonth: `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`,
    };
  }

  private matchesPeriod(dateStr: string, periodKey: string): boolean {
    if (!dateStr) return false;
    if (periodKey === "all") return true;
    const { curYear, lastYear, curMonth, lastMonth } = this.getNowParts();
    if (periodKey === "this_year") return dateStr.startsWith(curYear);
    if (periodKey === "last_year") return dateStr.startsWith(lastYear);
    if (periodKey === "this_month") return dateStr.startsWith(curMonth);
    if (periodKey === "last_month") return dateStr.startsWith(lastMonth);
    if (periodKey.startsWith("year:")) return dateStr.startsWith(periodKey.slice(5));
    if (periodKey.startsWith("month:")) return dateStr.startsWith(periodKey.slice(6));
    return true;
  }

  private periodDisplayLabel(periodKey: string): string {
    const { curYear, lastYear, curMonth, lastMonth } = this.getNowParts();
    if (periodKey === "this_year") return `今年 (${curYear})`;
    if (periodKey === "last_year") return `去年 (${lastYear})`;
    if (periodKey === "this_month") return `本月 (${curMonth})`;
    if (periodKey === "last_month") return `上月 (${lastMonth})`;
    if (periodKey === "all") return "全部时间";
    if (periodKey.startsWith("year:")) return `${periodKey.slice(5)} 年`;
    if (periodKey.startsWith("month:")) return `${periodKey.slice(6)} 月`;
    return periodKey;
  }

  private toDisplayVal(rec: ExpenseRecord | IncomeRecord): number {
    return recordToScopeVal(rec, this.scope, this.store.getData().latestFxRate);
  }

  private defaultModalCurrency(): Currency {
    return this.scope === "USD" ? "USD" : "CNY";
  }

  private openExpenseModal(preset?: ExpensePreset | null, existing?: ExpenseRecord | null): void {
    new ExpenseModal(this.store.app, {
      data: this.store.getData(),
      existing: existing ?? null,
      defaultCurrency: this.defaultModalCurrency(),
      preset: preset ?? null,
      onSave: async (rec) => {
        await this.store.upsertExpense(rec);
      },
    }).open();
  }

  private openIncomeModal(existing?: IncomeRecord | null): void {
    new IncomeModal(this.store.app, {
      data: this.store.getData(),
      existing: existing ?? null,
      defaultCurrency: this.defaultModalCurrency(),
      onSave: async (rec) => {
        await this.store.upsertIncome(rec);
      },
    }).open();
  }

  render(): void {
    const data = this.store.getData();
    this.container.empty();
    const root = this.container.createDiv({ cls: "adl-root" });

    const scopedExpenses = data.expenses.filter((e) =>
      this.scope === "ALL" ? true : e.currency === this.scope
    );
    const scopedIncomes = data.incomes.filter((i) =>
      this.scope === "ALL" ? true : i.currency === this.scope
    );

    const allYears = new Set<string>();
    const allMonths = new Set<string>();
    for (const r of [...scopedExpenses, ...scopedIncomes]) {
      if (r.date.length >= 7) {
        allYears.add(r.date.slice(0, 4));
        allMonths.add(r.date.slice(0, 7));
      }
    }
    const sortedMonths = Array.from(allMonths).sort();
    if (!this.calendarMonth) {
      this.calendarMonth = sortedMonths[sortedMonths.length - 1] || this.getNowParts().curMonth;
    }

    // 1. Top Bar: Currency Switcher + Period Switcher
    const topBar = root.createDiv({ cls: "adl-topbar" });
    const curGroup = topBar.createDiv({ cls: "adl-seg-group" });
    const addScopeBtn = (s: CurrencyScope, label: string) => {
      const btn = curGroup.createEl("button", {
        cls: `adl-seg-btn ${this.scope === s ? "is-active" : ""}`,
        text: label,
      });
      btn.addEventListener("click", () => {
        this.scope = s;
        this.render();
      });
    };
    addScopeBtn("CNY", "🇨🇳 CNY 人民币账本");
    addScopeBtn("USD", "🇺🇸 USD 美元账本");
    addScopeBtn("ALL", "🌐 双币折算总览 (RMB)");

    if (this.scope === "ALL") {
      topBar.createDiv({
        cls: "adl-rate-box",
        text: "USD 按每笔记录当日入账折算 RMB 汇总",
      });
    }

    const periodGroup = topBar.createDiv({ cls: "adl-period-group" });
    const { curYear, lastYear } = this.getNowParts();
    const periodButtons: [string, string][] = [
      ["this_year", `今年 (${curYear})`],
      ["this_month", "本月"],
      ["last_month", "上月"],
      ["last_year", `去年 (${lastYear})`],
      ["all", "全部"],
    ];
    for (const y of Array.from(allYears).sort()) {
      if (y !== curYear && y !== lastYear) {
        periodButtons.splice(periodButtons.length - 1, 0, [`year:${y}`, `${y}年`]);
      }
    }
    for (const [pKey, pLabel] of periodButtons) {
      const btn = periodGroup.createEl("button", {
        cls: `adl-pill-btn ${this.period === pKey ? "is-active" : ""}`,
        text: pLabel,
      });
      btn.addEventListener("click", () => {
        this.period = pKey;
        this.render();
      });
    }
    if (this.period.startsWith("month:")) {
      const mChip = periodGroup.createEl("button", {
        cls: "adl-pill-btn is-active",
        text: `${this.period.slice(6)} ✕`,
      });
      mChip.addEventListener("click", () => {
        this.period = "this_year";
        this.render();
      });
    }

    // 2. Quick Action Bar
    const actionBar = root.createDiv({ cls: "adl-actionbar" });
    const leftActions = actionBar.createDiv({ cls: "adl-action-left" });
    const mkQuickBtn = (label: string, cls: string, onClick: () => void) => {
      const b = leftActions.createEl("button", { cls: `adl-btn ${cls}`, text: label });
      b.addEventListener("click", onClick);
    };
    mkQuickBtn("+ Google充值", "adl-btn-primary", () =>
      this.openExpenseModal(EXPENSE_PRESETS[0])
    );
    mkQuickBtn("+ Proxy代理", "", () => this.openExpenseModal(EXPENSE_PRESETS[1]));
    mkQuickBtn("+ 工具 / 其它支出", "", () => this.openExpenseModal(null));
    mkQuickBtn("+ 退款冲抵", "", () =>
      this.openExpenseModal(EXPENSE_PRESETS.find((p) => p.isRefund) || null)
    );
    mkQuickBtn("+ 联盟回款", "adl-btn-income", () => this.openIncomeModal());

    const rightActions = actionBar.createDiv({ cls: "adl-action-right" });
    const reloadBtn = rightActions.createEl("button", { cls: "adl-btn", text: "↻ 重新加载 CSV" });
    reloadBtn.addEventListener("click", async () => {
      await this.store.reloadFromDisk();
    });

    // 3. Period Filtered Datasets & KPI Computation
    const periodExpenses = scopedExpenses.filter((e) => this.matchesPeriod(e.date, this.period));
    const periodIncomes = scopedIncomes.filter((i) => this.matchesPeriod(i.date, this.period));

    let periodExpNet = 0;
    let periodExpGross = 0;
    let periodRefundTotal = 0;
    let periodRefundCount = 0;
    for (const e of periodExpenses) {
      const v = this.toDisplayVal(e);
      periodExpNet += v;
      if (v < 0) {
        periodRefundTotal += v;
        periodRefundCount++;
      } else {
        periodExpGross += v;
      }
    }

    let periodIncTotal = 0;
    for (const i of periodIncomes) {
      periodIncTotal += this.toDisplayVal(i);
    }
    const periodNetCashflow = periodIncTotal - periodExpNet;

    const allTimeExp = scopedExpenses.reduce((s, e) => s + this.toDisplayVal(e), 0);
    const allTimeInc = scopedIncomes.reduce((s, i) => s + this.toDisplayVal(i), 0);
    const allTimeNet = allTimeInc - allTimeExp;

    // Render 4 KPI Cards
    const kpiGrid = root.createDiv({ cls: "adl-kpi-grid" });
    const pLabel = this.periodDisplayLabel(this.period);

    const k1 = kpiGrid.createDiv({ cls: "adl-kpi-card" });
    k1.createDiv({ cls: "adl-kpi-label", text: `${pLabel} · 净支出` });
    k1.createDiv({ cls: "adl-kpi-val is-expense", text: formatMoney(periodExpNet, this.scope) });
    if (this.scope === "USD") {
      const periodExpCny = periodExpenses.reduce(
        (s, e) => s + recordToCny(e, data.latestFxRate),
        0
      );
      k1.createDiv({
        cls: "adl-kpi-sub",
        text: `共 ${periodExpenses.length} 笔 · 折算 ${formatMoney(periodExpCny, "CNY")}`,
      });
    } else {
      k1.createDiv({
        cls: "adl-kpi-sub",
        text:
          periodRefundCount > 0
            ? `正支出 ${formatMoney(periodExpGross, this.scope)} · 退款 ${formatMoney(
                periodRefundTotal,
                this.scope
              )} (${periodRefundCount}笔)`
            : `共 ${periodExpenses.length} 笔支出记录`,
      });
    }

    const k2 = kpiGrid.createDiv({ cls: "adl-kpi-card" });
    k2.createDiv({ cls: "adl-kpi-label", text: `${pLabel} · 总回款` });
    k2.createDiv({ cls: "adl-kpi-val is-income", text: formatMoney(periodIncTotal, this.scope) });
    if (this.scope === "USD") {
      const periodIncCny = periodIncomes.reduce((s, i) => s + recordToCny(i, data.latestFxRate), 0);
      k2.createDiv({
        cls: "adl-kpi-sub",
        text: `共 ${periodIncomes.length} 笔 · 折算 ${formatMoney(periodIncCny, "CNY")}`,
      });
    } else {
      k2.createDiv({
        cls: "adl-kpi-sub",
        text: `共 ${periodIncomes.length} 笔联盟回款`,
      });
    }

    const k3 = kpiGrid.createDiv({ cls: "adl-kpi-card" });
    k3.createDiv({ cls: "adl-kpi-label", text: `${pLabel} · 净现金流 (回款 - 支出)` });
    k3.createDiv({
      cls: `adl-kpi-val ${periodNetCashflow >= 0 ? "is-pos" : "is-neg"}`,
      text: `${periodNetCashflow >= 0 ? "+" : ""}${formatMoney(periodNetCashflow, this.scope)}`,
    });
    const roiText =
      periodExpNet > 0
        ? `回款/支出 ${(periodIncTotal / periodExpNet).toFixed(2)}x (${
            periodNetCashflow >= 0 ? "+" : ""
          }${(((periodIncTotal - periodExpNet) / periodExpNet) * 100).toFixed(1)}%)`
        : "期间无净支出基数";
    k3.createDiv({ cls: "adl-kpi-sub", text: roiText });

    const k4 = kpiGrid.createDiv({ cls: "adl-kpi-card" });
    k4.createDiv({ cls: "adl-kpi-label", text: "历史累计净现金流 (全部时间)" });
    k4.createDiv({
      cls: `adl-kpi-val ${allTimeNet >= 0 ? "is-pos" : "is-neg"}`,
      text: `${allTimeNet >= 0 ? "+" : ""}${formatMoney(allTimeNet, this.scope)}`,
    });
    k4.createDiv({
      cls: "adl-kpi-sub",
      text: `累计回款 ${formatMoney(allTimeInc, this.scope)} / 支出 ${formatMoney(
        allTimeExp,
        this.scope
      )}`,
    });

    // 4. Charts Section
    const donutRow = root.createDiv({ cls: "adl-charts-row" });
    const expDonutBox = donutRow.createDiv({ cls: "adl-chart-col" });
    const incDonutBox = donutRow.createDiv({ cls: "adl-chart-col" });

    const expByTagMap = new Map<string, GroupStat>();
    for (const e of periodExpenses) {
      const key = e.tag || "(未填标签)";
      const cur = expByTagMap.get(key) || { label: key, value: 0, count: 0 };
      cur.value += this.toDisplayVal(e);
      cur.count += 1;
      expByTagMap.set(key, cur);
    }
    renderDonutChart(expDonutBox, {
      title: `开支结构 · ${pLabel}`,
      subtitle: "点击图例或扇区可筛选下方支出表",
      centerLabel: "净支出",
      items: Array.from(expByTagMap.values()),
      scope: this.scope,
      activeFilter: this.filterTag,
      onSelectLabel: (lbl) => {
        this.activeTab = "expenses";
        this.filterTag = this.filterTag === lbl ? "" : lbl;
        this.render();
      },
    });

    const incByNetMap = new Map<string, GroupStat>();
    for (const i of periodIncomes) {
      const key = i.network || "(未填联盟)";
      const cur = incByNetMap.get(key) || { label: key, value: 0, count: 0 };
      cur.value += this.toDisplayVal(i);
      cur.count += 1;
      incByNetMap.set(key, cur);
    }
    renderDonutChart(incDonutBox, {
      title: `回款渠道 · ${pLabel}`,
      subtitle: "按联盟汇总金额与笔数（点击可筛选）",
      centerLabel: "总回款",
      items: Array.from(incByNetMap.values()),
      scope: this.scope,
      activeFilter: this.filterNetwork,
      onSelectLabel: (lbl) => {
        this.activeTab = "income";
        this.filterNetwork = this.filterNetwork === lbl ? "" : lbl;
        this.render();
      },
    });

    const trendSourcePeriod =
      this.period === "this_month" ||
      this.period === "last_month" ||
      this.period.startsWith("month:")
        ? "all"
        : this.period;
    const monthBucketsMap = new Map<string, MonthlyBucket>();
    for (const e of scopedExpenses) {
      if (!this.matchesPeriod(e.date, trendSourcePeriod) || e.date.length < 7) continue;
      const m = e.date.slice(0, 7);
      const b = monthBucketsMap.get(m) || { month: m, expense: 0, income: 0, net: 0 };
      b.expense += this.toDisplayVal(e);
      b.net = b.income - b.expense;
      monthBucketsMap.set(m, b);
    }
    for (const i of scopedIncomes) {
      if (!this.matchesPeriod(i.date, trendSourcePeriod) || i.date.length < 7) continue;
      const m = i.date.slice(0, 7);
      const b = monthBucketsMap.get(m) || { month: m, expense: 0, income: 0, net: 0 };
      b.income += this.toDisplayVal(i);
      b.net = b.income - b.expense;
      monthBucketsMap.set(m, b);
    }
    let sortedBuckets = Array.from(monthBucketsMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    );
    // Fill any empty intermediate months so the timeline axis is continuous
    if (sortedBuckets.length > 1) {
      const startM = sortedBuckets[0].month;
      const endM = sortedBuckets[sortedBuckets.length - 1].month;
      const filled: MonthlyBucket[] = [];
      let [cy, cm] = startM.split("-").map(Number);
      const [ey, em] = endM.split("-").map(Number);
      while (cy < ey || (cy === ey && cm <= em)) {
        const key = `${cy}-${String(cm).padStart(2, "0")}`;
        filled.push(monthBucketsMap.get(key) || { month: key, expense: 0, income: 0, net: 0 });
        cm += 1;
        if (cm > 12) {
          cm = 1;
          cy += 1;
        }
      }
      sortedBuckets = filled;
    }
    const trendContainer = root.createDiv({ cls: "adl-trend-section" });
    const activeMonthKey = this.period.startsWith("month:")
      ? this.period.slice(6)
      : this.period === "this_month"
      ? this.getNowParts().curMonth
      : this.period === "last_month"
      ? this.getNowParts().lastMonth
      : undefined;

    renderMonthlyTrendChart(trendContainer, {
      title: "月度回款 vs 净支出趋势（点击任意月份柱条可锁定该月）",
      buckets: sortedBuckets,
      scope: this.scope,
      activeMonth: activeMonthKey,
      onSelectMonth: (m) => {
        this.period = this.period === `month:${m}` ? "all" : `month:${m}`;
        this.calendarMonth = m;
        this.render();
      },
    });

    // 5. Detail Sub-View Tabs
    const tabHeader = root.createDiv({ cls: "adl-subtabs" });
    const mkTab = (t: DetailTab, label: string) => {
      const btn = tabHeader.createEl("button", {
        cls: `adl-subtab-btn ${this.activeTab === t ? "is-active" : ""}`,
        text: label,
      });
      btn.addEventListener("click", () => {
        this.activeTab = t;
        this.render();
      });
    };
    mkTab("expenses", `💸 支出明细 (${scopedExpenses.length})`);
    mkTab("income", `💰 回款明细 (${scopedIncomes.length})`);
    mkTab("calendar", "📅 收支日历");

    const detailWrap = root.createDiv({ cls: "adl-detail-wrap" });

    if (this.activeTab === "calendar") {
      renderCalendarView(detailWrap, {
        month: this.calendarMonth,
        availableMonths: sortedMonths,
        expenses: scopedExpenses,
        incomes: scopedIncomes,
        scope: this.scope,
        fallbackRate: data.latestFxRate,
        selectedDate: this.calendarSelectedDate,
        onChangeMonth: (m) => {
          this.calendarMonth = m;
          this.calendarSelectedDate = null;
          this.render();
        },
        onSelectDate: (d) => {
          this.calendarSelectedDate = d;
          this.render();
        },
        onEditExpense: (rec) => this.openExpenseModal(null, rec),
        onEditIncome: (rec) => this.openIncomeModal(rec),
      });
    } else if (this.activeTab === "expenses") {
      this.renderExpenseTableSection(detailWrap, scopedExpenses);
    } else {
      this.renderIncomeTableSection(detailWrap, scopedIncomes);
    }
  }

  private renderExpenseTableSection(parent: HTMLElement, scopedExpenses: ExpenseRecord[]): void {
    const fallbackRate = this.store.getData().latestFxRate;
    const showFxCols = this.scope === "USD" || this.scope === "ALL";
    const filterBar = parent.createDiv({ cls: "adl-filter-bar" });

    const searchInput = filterBar.createEl("input", {
      type: "text",
      cls: "adl-input adl-search-input",
      placeholder: "搜索名称 / 渠道 / 备注...",
      value: this.searchQuery,
    });

    const tagSel = filterBar.createEl("select", { cls: "adl-select" });
    tagSel.createEl("option", { value: "", text: "全部标签" });
    const tags = Array.from(new Set(scopedExpenses.map((e) => e.tag).filter(Boolean))).sort();
    for (const t of tags) {
      const o = tagSel.createEl("option", { value: t, text: t });
      if (t === this.filterTag) o.selected = true;
    }

    const vendorSel = filterBar.createEl("select", { cls: "adl-select" });
    vendorSel.createEl("option", { value: "", text: "全部开支类型/渠道" });
    const vendors = Array.from(new Set(scopedExpenses.map((e) => e.vendor).filter(Boolean))).sort();
    for (const v of vendors) {
      const o = vendorSel.createEl("option", { value: v, text: v });
      if (v === this.filterVendor) o.selected = true;
    }

    const paySel = filterBar.createEl("select", { cls: "adl-select" });
    paySel.createEl("option", { value: "", text: "全部支付方式" });
    const pays = Array.from(
      new Set(scopedExpenses.map((e) => e.payment_method).filter(Boolean))
    ).sort();
    for (const p of pays) {
      const o = paySel.createEl("option", { value: p, text: p });
      if (p === this.filterPay) o.selected = true;
    }

    const syncLabel = filterBar.createEl("label", { cls: "adl-chk-label" });
    const syncChk = syncLabel.createEl("input", { type: "checkbox" });
    syncChk.checked = this.syncTableWithPeriod;
    syncLabel.createSpan({ text: `跟随顶部周期 (${this.periodDisplayLabel(this.period)})` });

    const refLabel = filterBar.createEl("label", { cls: "adl-chk-label" });
    const refChk = refLabel.createEl("input", { type: "checkbox" });
    refChk.checked = this.filterRefundOnly;
    refLabel.createSpan({ text: "仅看退款" });

    const resetBtn = filterBar.createEl("button", { cls: "adl-btn", text: "重置筛选" });

    const resultsContainer = parent.createDiv({ cls: "adl-table-results" });

    const refreshTableResults = () => {
      resultsContainer.empty();
      const q = this.searchQuery.trim().toLowerCase();

      const filtered = scopedExpenses.filter((e) => {
        if (this.syncTableWithPeriod && !this.matchesPeriod(e.date, this.period)) return false;
        if (this.filterTag && e.tag !== this.filterTag) return false;
        if (this.filterVendor && e.vendor !== this.filterVendor) return false;
        if (this.filterPay && e.payment_method !== this.filterPay) return false;
        if (this.filterRefundOnly && e.amount >= 0) return false;
        if (q) {
          const hay = `${e.date} ${e.title} ${e.tag} ${e.vendor} ${e.payment_method} ${e.note} ${e.amountStr} ${e.amountCnyStr}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        let cmp = 0;
        if (this.sortField === "date") {
          cmp = a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
        } else {
          cmp = this.toDisplayVal(a) - this.toDisplayVal(b);
        }
        return this.sortAsc ? cmp : -cmp;
      });

      let netSum = 0;
      let grossSum = 0;
      let refundSum = 0;
      let refundCnt = 0;
      let usdCnySum = 0;
      for (const r of filtered) {
        const v = this.toDisplayVal(r);
        netSum += v;
        if (this.scope === "USD") {
          usdCnySum += recordToCny(r, fallbackRate);
        }
        if (v < 0) {
          refundSum += v;
          refundCnt++;
        } else {
          grossSum += v;
        }
      }

      const summaryBar = resultsContainer.createDiv({ cls: "adl-summary-strip" });
      summaryBar.createSpan({
        cls: "adl-sum-item",
        text: `筛选结果：共 ${filtered.length} 笔`,
      });
      summaryBar.createSpan({
        cls: "adl-sum-item is-strong",
        text: `净支出合计：${formatMoney(netSum, this.scope)}`,
      });
      if (this.scope === "USD") {
        summaryBar.createSpan({
          cls: "adl-sum-item",
          text: `折算人民币合计：${formatMoney(usdCnySum, "CNY")}`,
        });
      } else {
        summaryBar.createSpan({
          cls: "adl-sum-item",
          text: `正向支出：${formatMoney(grossSum, this.scope)}`,
        });
      }
      if (refundCnt > 0) {
        summaryBar.createSpan({
          cls: "adl-sum-item is-refund",
          text: `退款冲抵：${formatMoney(refundSum, this.scope)} (${refundCnt}笔)`,
        });
      }

      const limitBox = summaryBar.createDiv({ cls: "adl-limit-box" });
      limitBox.createSpan({ text: "每页显示：" });
      for (const lim of [50, 200, 99999]) {
        const lbl = lim > 10000 ? "全部" : String(lim);
        const b = limitBox.createEl("button", {
          cls: `adl-mini-btn ${this.pageLimit === lim ? "is-active" : ""}`,
          text: lbl,
        });
        b.addEventListener("click", () => {
          this.pageLimit = lim;
          refreshTableResults();
        });
      }

      const tableWrap = resultsContainer.createDiv({ cls: "adl-table-scroll" });
      const table = tableWrap.createEl("table", { cls: "adl-table" });
      const thead = table.createEl("thead");
      const hRow = thead.createEl("tr");

      const addSortTh = (label: string, field: SortField) => {
        const arrow = this.sortField === field ? (this.sortAsc ? " ↑" : " ↓") : "";
        const th = hRow.createEl("th", { cls: "adl-th-sortable", text: label + arrow });
        th.addEventListener("click", () => {
          if (this.sortField === field) {
            this.sortAsc = !this.sortAsc;
          } else {
            this.sortField = field;
            this.sortAsc = false;
          }
          refreshTableResults();
        });
      };

      addSortTh("日期", "date");
      if (this.scope === "ALL") hRow.createEl("th", { text: "币种" });
      hRow.createEl("th", { text: "名称" });
      hRow.createEl("th", { text: "标签" });
      hRow.createEl("th", { text: "开支类型/渠道" });
      hRow.createEl("th", { text: "支付方式" });
      if (this.scope === "ALL") {
        hRow.createEl("th", { text: "原币金额" });
        hRow.createEl("th", { text: "当日汇率" });
        addSortTh("折算 RMB", "amount");
      } else if (this.scope === "USD") {
        addSortTh("金额 ($)", "amount");
        hRow.createEl("th", { text: "当日汇率" });
        hRow.createEl("th", { text: "折算 RMB" });
      } else {
        addSortTh("金额", "amount");
      }
      hRow.createEl("th", { text: "备注" });
      hRow.createEl("th", { text: "操作" });

      const tbody = table.createEl("tbody");
      const visible = filtered.slice(0, this.pageLimit);
      const colSpan = this.scope === "ALL" ? "11" : showFxCols ? "10" : "8";

      if (visible.length === 0) {
        const tr = tbody.createEl("tr");
        tr.createEl("td", {
          cls: "adl-empty-td",
          text: "无匹配支出记录",
          attr: { colspan: colSpan },
        });
      }

      for (const r of visible) {
        const tr = tbody.createEl("tr", { cls: r.amount < 0 ? "is-refund-row" : "" });
        tr.createEl("td", { cls: "adl-td-mono", text: r.date });
        if (this.scope === "ALL") {
          tr.createEl("td").createSpan({
            cls: `adl-cur-badge is-${r.currency.toLowerCase()}`,
            text: r.currency,
          });
        }
        tr.createEl("td", { text: r.title });
        const tdTag = tr.createEl("td");
        if (r.tag) tdTag.createSpan({ cls: "adl-tag-chip", text: r.tag });
        tr.createEl("td", { text: r.vendor || "—" });
        tr.createEl("td", { text: r.payment_method || "—" });

        const amtCls = `adl-td-amt ${r.amount < 0 ? "adl-amt-pos" : ""}`;
        tr.createEl("td", {
          cls: amtCls,
          text: formatMoney(r.amount, r.currency, r.amountStr),
        });
        if (showFxCols) {
          tr.createEl("td", {
            cls: "adl-td-mono",
            text: r.currency === "USD" ? r.fxRateStr || "—" : "—",
          });
          const cnyVal = recordToCny(r, fallbackRate);
          tr.createEl("td", {
            cls: amtCls,
            text: formatMoney(
              cnyVal,
              "CNY",
              r.currency === "USD" ? r.amountCnyStr || undefined : r.amountStr
            ),
          });
        }

        tr.createEl("td", { cls: "adl-td-note", text: r.note });

        const tdOps = tr.createEl("td", { cls: "adl-td-ops" });
        const editBtn = tdOps.createEl("button", { cls: "adl-icon-btn", text: "编辑" });
        editBtn.addEventListener("click", () => this.openExpenseModal(null, r));

        const delBtn = tdOps.createEl("button", { cls: "adl-icon-btn is-danger", text: "删" });
        delBtn.addEventListener("click", () => {
          new ConfirmDeleteModal(
            this.store.app,
            `${r.date} · ${r.title} (${r.vendor || r.tag}) · ${r.currency} ${r.amountStr}`,
            async () => {
              await this.store.deleteExpense(r.id);
            }
          ).open();
        });
      }
    };

    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      refreshTableResults();
    });
    tagSel.addEventListener("change", () => {
      this.filterTag = tagSel.value;
      refreshTableResults();
    });
    vendorSel.addEventListener("change", () => {
      this.filterVendor = vendorSel.value;
      refreshTableResults();
    });
    paySel.addEventListener("change", () => {
      this.filterPay = paySel.value;
      refreshTableResults();
    });
    syncChk.addEventListener("change", () => {
      this.syncTableWithPeriod = syncChk.checked;
      refreshTableResults();
    });
    refChk.addEventListener("change", () => {
      this.filterRefundOnly = refChk.checked;
      refreshTableResults();
    });
    resetBtn.addEventListener("click", () => {
      this.searchQuery = "";
      this.filterTag = "";
      this.filterVendor = "";
      this.filterPay = "";
      this.filterRefundOnly = false;
      this.syncTableWithPeriod = false;
      this.render();
    });

    refreshTableResults();
  }

  private renderIncomeTableSection(parent: HTMLElement, scopedIncomes: IncomeRecord[]): void {
    const fallbackRate = this.store.getData().latestFxRate;
    const showFxCols = this.scope === "USD" || this.scope === "ALL";
    const filterBar = parent.createDiv({ cls: "adl-filter-bar" });

    const searchInput = filterBar.createEl("input", {
      type: "text",
      cls: "adl-input adl-search-input",
      placeholder: "搜索名称 / 联盟 / Offer 品牌 / 备注...",
      value: this.searchQuery,
    });

    const netSel = filterBar.createEl("select", { cls: "adl-select" });
    netSel.createEl("option", { value: "", text: "全部联盟/渠道" });
    const nets = Array.from(new Set(scopedIncomes.map((i) => i.network).filter(Boolean))).sort();
    for (const n of nets) {
      const o = netSel.createEl("option", { value: n, text: n });
      if (n === this.filterNetwork) o.selected = true;
    }

    const offerSel = filterBar.createEl("select", { cls: "adl-select" });
    offerSel.createEl("option", { value: "", text: "全部 Offer" });
    const offers = Array.from(new Set(scopedIncomes.map((i) => i.offer).filter(Boolean))).sort();
    for (const ofr of offers) {
      const o = offerSel.createEl("option", { value: ofr, text: ofr });
      if (ofr === this.filterOffer) o.selected = true;
    }

    const syncLabel = filterBar.createEl("label", { cls: "adl-chk-label" });
    const syncChk = syncLabel.createEl("input", { type: "checkbox" });
    syncChk.checked = this.syncTableWithPeriod;
    syncLabel.createSpan({ text: `跟随顶部周期 (${this.periodDisplayLabel(this.period)})` });

    const resetBtn = filterBar.createEl("button", { cls: "adl-btn", text: "重置筛选" });

    const resultsContainer = parent.createDiv({ cls: "adl-table-results" });

    const refreshTableResults = () => {
      resultsContainer.empty();
      const q = this.searchQuery.trim().toLowerCase();

      const filtered = scopedIncomes.filter((i) => {
        if (this.syncTableWithPeriod && !this.matchesPeriod(i.date, this.period)) return false;
        if (this.filterNetwork && i.network !== this.filterNetwork) return false;
        if (this.filterOffer && i.offer !== this.filterOffer) return false;
        if (q) {
          const hay = `${i.date} ${i.title} ${i.network} ${i.offer} ${i.note} ${i.amountStr} ${i.amountCnyStr}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        let cmp = 0;
        if (this.sortField === "date") {
          cmp = a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
        } else {
          cmp = this.toDisplayVal(a) - this.toDisplayVal(b);
        }
        return this.sortAsc ? cmp : -cmp;
      });

      const totalSum = filtered.reduce((acc, r) => acc + this.toDisplayVal(r), 0);
      const usdCnySum =
        this.scope === "USD"
          ? filtered.reduce((acc, r) => acc + recordToCny(r, fallbackRate), 0)
          : 0;

      const summaryBar = resultsContainer.createDiv({ cls: "adl-summary-strip" });
      summaryBar.createSpan({
        cls: "adl-sum-item",
        text: `筛选结果：共 ${filtered.length} 笔回款`,
      });
      summaryBar.createSpan({
        cls: "adl-sum-item is-strong is-income",
        text: `回款合计：${formatMoney(totalSum, this.scope)}`,
      });
      if (this.scope === "USD") {
        summaryBar.createSpan({
          cls: "adl-sum-item is-income",
          text: `折算人民币合计：${formatMoney(usdCnySum, "CNY")}`,
        });
      }
      if (filtered.length > 0) {
        summaryBar.createSpan({
          cls: "adl-sum-item",
          text: `单笔均值：${formatMoney(totalSum / filtered.length, this.scope)}`,
        });
      }

      const limitBox = summaryBar.createDiv({ cls: "adl-limit-box" });
      limitBox.createSpan({ text: "每页显示：" });
      for (const lim of [50, 200, 99999]) {
        const lbl = lim > 10000 ? "全部" : String(lim);
        const b = limitBox.createEl("button", {
          cls: `adl-mini-btn ${this.pageLimit === lim ? "is-active" : ""}`,
          text: lbl,
        });
        b.addEventListener("click", () => {
          this.pageLimit = lim;
          refreshTableResults();
        });
      }

      const tableWrap = resultsContainer.createDiv({ cls: "adl-table-scroll" });
      const table = tableWrap.createEl("table", { cls: "adl-table" });
      const thead = table.createEl("thead");
      const hRow = thead.createEl("tr");

      const addSortTh = (label: string, field: SortField) => {
        const arrow = this.sortField === field ? (this.sortAsc ? " ↑" : " ↓") : "";
        const th = hRow.createEl("th", { cls: "adl-th-sortable", text: label + arrow });
        th.addEventListener("click", () => {
          if (this.sortField === field) {
            this.sortAsc = !this.sortAsc;
          } else {
            this.sortField = field;
            this.sortAsc = false;
          }
          refreshTableResults();
        });
      };

      addSortTh("日期", "date");
      if (this.scope === "ALL") hRow.createEl("th", { text: "币种" });
      hRow.createEl("th", { text: "名称" });
      hRow.createEl("th", { text: "联盟 / 渠道" });
      hRow.createEl("th", { text: "Offer / 品牌" });
      if (this.scope === "ALL") {
        hRow.createEl("th", { text: "原币金额" });
        hRow.createEl("th", { text: "当日汇率" });
        addSortTh("折算 RMB", "amount");
      } else if (this.scope === "USD") {
        addSortTh("金额 ($)", "amount");
        hRow.createEl("th", { text: "当日汇率" });
        hRow.createEl("th", { text: "折算 RMB" });
      } else {
        addSortTh("金额", "amount");
      }
      hRow.createEl("th", { text: "备注" });
      hRow.createEl("th", { text: "操作" });

      const tbody = table.createEl("tbody");
      const visible = filtered.slice(0, this.pageLimit);
      const colSpan = this.scope === "ALL" ? "10" : showFxCols ? "9" : "7";

      if (visible.length === 0) {
        const tr = tbody.createEl("tr");
        tr.createEl("td", {
          cls: "adl-empty-td",
          text: "无匹配回款记录",
          attr: { colspan: colSpan },
        });
      }

      for (const r of visible) {
        const tr = tbody.createEl("tr");
        tr.createEl("td", { cls: "adl-td-mono", text: r.date });
        if (this.scope === "ALL") {
          tr.createEl("td").createSpan({
            cls: `adl-cur-badge is-${r.currency.toLowerCase()}`,
            text: r.currency,
          });
        }
        tr.createEl("td", { text: r.title });
        const tdNet = tr.createEl("td");
        if (r.network) tdNet.createSpan({ cls: "adl-tag-chip is-income", text: r.network });
        tr.createEl("td", { text: r.offer || "—" });

        tr.createEl("td", {
          cls: "adl-td-amt adl-amt-pos",
          text: `+${formatMoney(r.amount, r.currency, r.amountStr)}`,
        });
        if (showFxCols) {
          tr.createEl("td", {
            cls: "adl-td-mono",
            text: r.currency === "USD" ? r.fxRateStr || "—" : "—",
          });
          const cnyVal = recordToCny(r, fallbackRate);
          tr.createEl("td", {
            cls: "adl-td-amt adl-amt-pos",
            text: `+${formatMoney(
              cnyVal,
              "CNY",
              r.currency === "USD" ? r.amountCnyStr || undefined : r.amountStr
            )}`,
          });
        }

        tr.createEl("td", { cls: "adl-td-note", text: r.note });

        const tdOps = tr.createEl("td", { cls: "adl-td-ops" });
        const editBtn = tdOps.createEl("button", { cls: "adl-icon-btn", text: "编辑" });
        editBtn.addEventListener("click", () => this.openIncomeModal(r));

        const delBtn = tdOps.createEl("button", { cls: "adl-icon-btn is-danger", text: "删" });
        delBtn.addEventListener("click", () => {
          new ConfirmDeleteModal(
            this.store.app,
            `${r.date} · ${r.title} (${r.network}) · ${r.currency} +${r.amountStr}`,
            async () => {
              await this.store.deleteIncome(r.id);
            }
          ).open();
        });
      }
    };

    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      refreshTableResults();
    });
    netSel.addEventListener("change", () => {
      this.filterNetwork = netSel.value;
      refreshTableResults();
    });
    offerSel.addEventListener("change", () => {
      this.filterOffer = offerSel.value;
      refreshTableResults();
    });
    syncChk.addEventListener("change", () => {
      this.syncTableWithPeriod = syncChk.checked;
      refreshTableResults();
    });
    resetBtn.addEventListener("click", () => {
      this.searchQuery = "";
      this.filterNetwork = "";
      this.filterOffer = "";
      this.syncTableWithPeriod = false;
      this.render();
    });

    refreshTableResults();
  }
}
