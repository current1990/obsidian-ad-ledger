import {
  App,
  ItemView,
  MarkdownPostProcessorContext,
  MarkdownRenderChild,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  normalizePath,
} from "obsidian";
import {
  CurrencyScope,
  ExpenseRecord,
  IncomeRecord,
  LedgerData,
  buildLedgerData,
  parseExpensesCsv,
  parseIncomeCsv,
  serializeExpensesCsv,
  serializeIncomeCsv,
} from "./csv";
import { DashboardInitConfig, LedgerDashboard, LedgerStoreAdapter } from "./dashboard";
import { EXPENSE_PRESETS, ExpenseModal, IncomeModal } from "./modals";

export const VIEW_TYPE_AD_LEDGER = "ad-ledger-view";

export interface AdLedgerSettings {
  expensesCsvPath: string;
  incomeCsvPath: string;
  defaultScope: CurrencyScope;
}

const DEFAULT_SETTINGS: AdLedgerSettings = {
  expensesCsvPath: "Work/广告账本/expenses.csv",
  incomeCsvPath: "Work/广告账本/income.csv",
  defaultScope: "CNY",
};

function parseCodeBlockConfig(src: string, fallbackScope: CurrencyScope): DashboardInitConfig {
  const cfg: DashboardInitConfig = { currency: fallbackScope };
  for (const rawLine of src.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const k = line.slice(0, colon).trim().toLowerCase();
    const v = line.slice(colon + 1).trim();
    if (k === "currency" || k === "scope") {
      const up = v.toUpperCase();
      if (up === "CNY" || up === "USD" || up === "ALL") cfg.currency = up;
    } else if (k === "period") {
      cfg.period = v;
    } else if (k === "tab") {
      const low = v.toLowerCase();
      if (low === "expenses" || low === "income" || low === "calendar") cfg.tab = low;
    }
  }
  return cfg;
}

class AdLedgerFullView extends ItemView {
  private plugin: AdLedgerPlugin;
  private dashboard: LedgerDashboard | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: AdLedgerPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_AD_LEDGER;
  }

  getDisplayText(): string {
    return "广告收支账本";
  }

  getIcon(): string {
    return "wallet";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("adl-view-page");
    await this.plugin.ensureLoaded();
    this.dashboard = new LedgerDashboard(this.contentEl, this.plugin.storeAdapter, {
      currency: this.plugin.settings.defaultScope,
    });
    this.dashboard.mount();
  }

  async onClose(): Promise<void> {
    if (this.dashboard) {
      this.dashboard.destroy();
      this.dashboard = null;
    }
  }
}

export default class AdLedgerPlugin extends Plugin {
  settings: AdLedgerSettings = { ...DEFAULT_SETTINGS };
  private ledgerData: LedgerData = buildLedgerData([], []);
  private loaded = false;
  private suppressWatchUntil = 0;
  private listeners = new Set<() => void>();

  readonly storeAdapter: LedgerStoreAdapter = {
    app: this.app,
    getData: () => this.ledgerData,
    reloadFromDisk: async () => {
      await this.reloadCsvData(true);
    },
    upsertExpense: async (rec: ExpenseRecord) => {
      await this.ensureLoaded();
      const list = [...this.ledgerData.expenses];
      const idx = list.findIndex((x) => x.id === rec.id);
      if (idx >= 0) list[idx] = rec;
      else list.push(rec);
      await this.writeExpenses(list);
    },
    deleteExpense: async (id: string) => {
      await this.ensureLoaded();
      const list = this.ledgerData.expenses.filter((x) => x.id !== id);
      await this.writeExpenses(list);
    },
    upsertIncome: async (rec: IncomeRecord) => {
      await this.ensureLoaded();
      const list = [...this.ledgerData.incomes];
      const idx = list.findIndex((x) => x.id === rec.id);
      if (idx >= 0) list[idx] = rec;
      else list.push(rec);
      await this.writeIncomes(list);
    },
    deleteIncome: async (id: string) => {
      await this.ensureLoaded();
      const list = this.ledgerData.incomes.filter((x) => x.id !== id);
      await this.writeIncomes(list);
    },
    subscribe: (listener: () => void) => {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    },
  };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.storeAdapter.app = this.app;

    this.registerView(VIEW_TYPE_AD_LEDGER, (leaf) => new AdLedgerFullView(leaf, this));

    this.addRibbonIcon("wallet", "打开广告收支账本", () => {
      this.activateFullView();
    });

    this.addCommand({
      id: "open-ad-ledger-dashboard",
      name: "打开广告收支账本看板",
      callback: () => this.activateFullView(),
    });

    this.addCommand({
      id: "quick-add-ad-expense",
      name: "快速记一笔广告支出 / 充值",
      callback: async () => {
        await this.ensureLoaded();
        new ExpenseModal(this.app, {
          data: this.ledgerData,
          defaultCurrency: this.settings.defaultScope === "USD" ? "USD" : "CNY",
          preset: EXPENSE_PRESETS[0],
          onSave: (rec) => this.storeAdapter.upsertExpense(rec),
        }).open();
      },
    });

    this.addCommand({
      id: "quick-add-ad-income",
      name: "快速记一笔联盟回款",
      callback: async () => {
        await this.ensureLoaded();
        new IncomeModal(this.app, {
          data: this.ledgerData,
          defaultCurrency: this.settings.defaultScope === "USD" ? "USD" : "CNY",
          onSave: (rec) => this.storeAdapter.upsertIncome(rec),
        }).open();
      },
    });

    this.registerMarkdownCodeBlockProcessor(
      "ad-ledger",
      async (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
        await this.ensureLoaded();
        const cfg = parseCodeBlockConfig(source, this.settings.defaultScope);
        const child = new MarkdownRenderChild(el);
        const dashboard = new LedgerDashboard(el, this.storeAdapter, cfg);
        dashboard.mount();
        child.register(() => dashboard.destroy());
        ctx.addChild(child);
      }
    );

    // Watch external CSV changes (from cloud sync or Agent Skill appends)
    this.registerEvent(
      this.app.vault.on("modify", async (file) => {
        if (Date.now() < this.suppressWatchUntil) return;
        const expPath = normalizePath(this.settings.expensesCsvPath);
        const incPath = normalizePath(this.settings.incomeCsvPath);
        if (file.path === expPath || file.path === incPath) {
          await this.reloadCsvData(false);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("create", async (file) => {
        const expPath = normalizePath(this.settings.expensesCsvPath);
        const incPath = normalizePath(this.settings.incomeCsvPath);
        if (file.path === expPath || file.path === incPath) {
          await this.reloadCsvData(false);
        }
      })
    );

    this.addSettingTab(new AdLedgerSettingTab(this.app, this));
  }

  async ensureLoaded(): Promise<void> {
    if (!this.loaded) {
      await this.reloadCsvData(false);
    }
  }

  async reloadCsvData(notify: boolean): Promise<void> {
    const expPath = normalizePath(this.settings.expensesCsvPath);
    const incPath = normalizePath(this.settings.incomeCsvPath);

    let expenses: ExpenseRecord[] = [];
    let incomes: IncomeRecord[] = [];

    const expFile = this.app.vault.getAbstractFileByPath(expPath);
    if (expFile && expFile instanceof TFile) {
      const txt = await this.app.vault.read(expFile);
      expenses = parseExpensesCsv(txt);
    }

    const incFile = this.app.vault.getAbstractFileByPath(incPath);
    if (incFile && incFile instanceof TFile) {
      const txt = await this.app.vault.read(incFile);
      incomes = parseIncomeCsv(txt);
    }

    this.ledgerData = buildLedgerData(expenses, incomes);
    this.loaded = true;
    this.notifyListeners();
    if (notify) {
      new Notice(`已重新加载账本：支出 ${expenses.length} 笔，回款 ${incomes.length} 笔`);
    }
  }

  private async ensureParentFolder(filePath: string): Promise<void> {
    const norm = normalizePath(filePath);
    const slash = norm.lastIndexOf("/");
    if (slash <= 0) return;
    const dir = norm.slice(0, slash);
    if (!this.app.vault.getAbstractFileByPath(dir)) {
      await this.app.vault.createFolder(dir);
    }
  }

  private async writeExpenses(records: ExpenseRecord[]): Promise<void> {
    const path = normalizePath(this.settings.expensesCsvPath);
    const content = serializeExpensesCsv(records);
    this.suppressWatchUntil = Date.now() + 600;
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing && existing instanceof TFile) {
      await this.app.vault.modify(existing, content);
    } else {
      await this.ensureParentFolder(path);
      await this.app.vault.create(path, content);
    }
    this.ledgerData = buildLedgerData(parseExpensesCsv(content), this.ledgerData.incomes);
    this.notifyListeners();
  }

  private async writeIncomes(records: IncomeRecord[]): Promise<void> {
    const path = normalizePath(this.settings.incomeCsvPath);
    const content = serializeIncomeCsv(records);
    this.suppressWatchUntil = Date.now() + 600;
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing && existing instanceof TFile) {
      await this.app.vault.modify(existing, content);
    } else {
      await this.ensureParentFolder(path);
      await this.app.vault.create(path, content);
    }
    this.ledgerData = buildLedgerData(this.ledgerData.expenses, parseIncomeCsv(content));
    this.notifyListeners();
  }

  private notifyListeners(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  async activateFullView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    const leaves = workspace.getLeavesOfType(VIEW_TYPE_AD_LEDGER);
    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_AD_LEDGER, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

class AdLedgerSettingTab extends PluginSettingTab {
  plugin: AdLedgerPlugin;

  constructor(app: App, plugin: AdLedgerPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Ad Ledger | 广告收支账本设置" });

    new Setting(containerEl)
      .setName("支出 CSV 路径")
      .setDesc("相对于 Obsidian Vault 根目录的 CSV 路径")
      .addText((text) =>
        text
          .setPlaceholder("Work/广告账本/expenses.csv")
          .setValue(this.plugin.settings.expensesCsvPath)
          .onChange(async (val) => {
            this.plugin.settings.expensesCsvPath = val.trim() || DEFAULT_SETTINGS.expensesCsvPath;
            await this.plugin.saveSettings();
            await this.plugin.reloadCsvData(false);
          })
      );

    new Setting(containerEl)
      .setName("回款收入 CSV 路径")
      .setDesc("相对于 Obsidian Vault 根目录的 CSV 路径")
      .addText((text) =>
        text
          .setPlaceholder("Work/广告账本/income.csv")
          .setValue(this.plugin.settings.incomeCsvPath)
          .onChange(async (val) => {
            this.plugin.settings.incomeCsvPath = val.trim() || DEFAULT_SETTINGS.incomeCsvPath;
            await this.plugin.saveSettings();
            await this.plugin.reloadCsvData(false);
          })
      );

    new Setting(containerEl)
      .setName("默认币种视图")
      .setDesc("打开账本时默认选中的币种页签")
      .addDropdown((dd) =>
        dd
          .addOption("CNY", "CNY (人民币)")
          .addOption("USD", "USD (美元)")
          .addOption("ALL", "ALL (双币折算总览)")
          .setValue(this.plugin.settings.defaultScope)
          .onChange(async (val) => {
            this.plugin.settings.defaultScope = val as CurrencyScope;
            await this.plugin.saveSettings();
          })
      );
  }
}
