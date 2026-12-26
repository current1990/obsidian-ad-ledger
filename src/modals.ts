import { App, Modal, Notice } from "obsidian";
import {
  Currency,
  ExpenseRecord,
  IncomeRecord,
  LedgerData,
  fetchDailyUsdCnyRate,
  generateRecordId,
  todayIso,
} from "./csv";

export interface ExpensePreset {
  label: string;
  title: string;
  tag: string;
  vendor?: string;
  payment_method?: string;
  isRefund?: boolean;
}

export const EXPENSE_PRESETS: ExpensePreset[] = [
  { label: "Google充值", title: "Google", tag: "GoogleAds充值" },
  { label: "ISP代理", title: "Proxy", tag: "ISP代理" },
  { label: "住宅代理", title: "Proxy", tag: "住宅代理" },
  { label: "指纹环境", title: "指纹环境", tag: "指纹费用", vendor: "AdsPower" },
  { label: "域名/服务器", title: "Server", tag: "Domain", vendor: "GoDaddy" },
  { label: "Tracker/工具", title: "Tracker & Cloak", tag: "Tracker & Cloak", vendor: "MaxConv" },
  { label: "AI/大模型", title: "AI", tag: "大模型API" },
  {
    label: "退款冲抵",
    title: "Google",
    tag: "GoogleAds充值",
    vendor: "个人户",
    payment_method: "退款",
    isRefund: true,
  },
];

function createComboInput(
  parent: HTMLElement,
  _listId: string,
  options: string[],
  initialValue: string,
  placeholder: string
): HTMLInputElement {
  const wrap = parent.createDiv({ cls: "adl-combo-wrap" });
  const input = wrap.createEl("input", {
    type: "text",
    cls: "adl-input adl-combo-input",
    value: initialValue,
    placeholder,
  });
  input.setAttribute("spellcheck", "false");
  input.setAttribute("autocomplete", "off");

  const arrowBtn = wrap.createEl("button", {
    type: "button",
    cls: "adl-combo-arrow",
    text: "▾",
  });
  arrowBtn.setAttribute("tabindex", "-1");

  const menu = wrap.createDiv({ cls: "adl-combo-menu" });
  let isOpen = false;
  let filterByTyped = false;
  let suppressInputMenu = false;
  let activeIdx = -1;
  let visibleOpts: string[] = [];

  const closeMenu = () => {
    isOpen = false;
    activeIdx = -1;
    menu.removeClass("is-open");
  };

  const selectValue = (val: string) => {
    suppressInputMenu = true;
    input.value = val;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    suppressInputMenu = false;
    closeMenu();
  };

  const renderMenu = () => {
    menu.empty();
    const q = filterByTyped ? input.value.trim().toLowerCase() : "";
    visibleOpts = q ? options.filter((o) => o.toLowerCase().includes(q)) : [...options];

    if (visibleOpts.length === 0) {
      closeMenu();
      return;
    }

    visibleOpts.forEach((opt, idx) => {
      const isCurrent = opt === input.value.trim();
      const item = menu.createDiv({
        cls: `adl-combo-item ${isCurrent ? "is-selected" : ""} ${
          idx === activeIdx ? "is-highlighted" : ""
        }`,
        text: opt,
      });
      item.addEventListener("mousedown", (e: MouseEvent) => {
        e.preventDefault();
        selectValue(opt);
      });
    });

    isOpen = true;
    menu.addClass("is-open");
  };

  const openFullMenu = () => {
    filterByTyped = false;
    activeIdx = options.indexOf(input.value.trim());
    renderMenu();
  };

  arrowBtn.addEventListener("mousedown", (e: MouseEvent) => {
    e.preventDefault();
    if (isOpen && !filterByTyped) {
      closeMenu();
    } else {
      input.focus();
      openFullMenu();
    }
  });

  input.addEventListener("focus", () => {
    openFullMenu();
  });

  input.addEventListener("click", () => {
    if (!isOpen) {
      openFullMenu();
    }
  });

  input.addEventListener("input", () => {
    if (suppressInputMenu) return;
    filterByTyped = true;
    activeIdx = 0;
    renderMenu();
  });

  input.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        openFullMenu();
        return;
      }
      activeIdx = Math.min(activeIdx + 1, visibleOpts.length - 1);
      renderMenu();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (isOpen) {
        activeIdx = Math.max(activeIdx - 1, 0);
        renderMenu();
      }
    } else if (
      e.key === "Enter" &&
      isOpen &&
      activeIdx >= 0 &&
      activeIdx < visibleOpts.length &&
      filterByTyped
    ) {
      e.preventDefault();
      e.stopPropagation();
      selectValue(visibleOpts[activeIdx]);
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    }
  });

  input.addEventListener("blur", () => {
    setTimeout(() => closeMenu(), 120);
  });

  return input;
}

interface FxSectionController {
  getValues(
    currency: Currency,
    finalUsdAmount: number
  ): { fxRateStr: string; fxRate: number | null; amountCnyStr: string; amountCny: number | null };
  recalcCnyFromRate(forceSignNegative?: boolean): void;
  syncVisibility(currency: Currency): void;
}

function attachUsdFxFields(opts: {
  form: HTMLElement;
  curSelect: HTMLSelectElement;
  dateInput: HTMLInputElement;
  amtInput: HTMLInputElement;
  fallbackRate: number;
  existingFxStr?: string;
  existingCnyStr?: string;
  hasExisting: boolean;
  isNegativeGetter?: () => boolean;
}): FxSectionController {
  const fxWrap = opts.form.createDiv({ cls: "adl-fx-box adl-field-full" });

  const fRate = fxWrap.createDiv({ cls: "adl-field" });
  const rateLabelRow = fRate.createDiv({ cls: "adl-label-row" });
  rateLabelRow.createEl("label", { text: "当日汇率 (1 USD → CNY)" });
  const fetchBtn = rateLabelRow.createEl("button", {
    type: "button",
    cls: "adl-link-btn",
    text: "↻ 查当日汇率",
  });

  const fxInput = fRate.createEl("input", {
    type: "text",
    cls: "adl-input",
    value: opts.existingFxStr || opts.fallbackRate.toFixed(4),
    placeholder: "例如 6.7118",
  });

  const fCny = fxWrap.createDiv({ cls: "adl-field" });
  fCny.createEl("label", { text: "折算人民币 (¥，可手填银行实扣反推汇率)" });
  const cnyInput = fCny.createEl("input", {
    type: "text",
    cls: "adl-input",
    value: opts.existingCnyStr || "",
    placeholder: "自动按 金额 × 汇率 计算",
  });

  let userCustomizedFx = opts.hasExisting && Boolean(opts.existingFxStr);
  let userCustomizedCny = opts.hasExisting && Boolean(opts.existingCnyStr);

  const recalcCnyFromRate = (forceSignNegative?: boolean) => {
    const rawAmt = opts.amtInput.value.trim().replace(/,/g, "");
    const rawRate = fxInput.value.trim();
    const amt = Number(rawAmt);
    const rate = Number(rawRate);
    if (!rawAmt || Number.isNaN(amt) || Number.isNaN(rate) || rate <= 0) return;
    let val = amt * rate;
    if ((forceSignNegative || opts.isNegativeGetter?.()) && val > 0) {
      val = -val;
    }
    cnyInput.value = val.toFixed(2);
  };

  const recalcRateFromCny = () => {
    const rawAmt = opts.amtInput.value.trim().replace(/,/g, "");
    const rawCny = cnyInput.value.trim().replace(/,/g, "");
    const amt = Number(rawAmt);
    const cny = Number(rawCny);
    if (!rawAmt || !rawCny || Number.isNaN(amt) || amt === 0 || Number.isNaN(cny)) return;
    const derived = Math.abs(cny / amt);
    if (derived > 0) {
      fxInput.value = derived.toFixed(4);
    }
  };

  const autoFetchRate = async (force: boolean) => {
    if (opts.curSelect.value !== "USD") return;
    if (!force && userCustomizedFx) return;
    fetchBtn.textContent = "查询中...";
    const r = await fetchDailyUsdCnyRate(opts.dateInput.value.trim(), opts.fallbackRate);
    fxInput.value = r.toFixed(4);
    fetchBtn.textContent = "↻ 查当日汇率";
    if (force || !userCustomizedCny) {
      recalcCnyFromRate();
    }
  };

  fetchBtn.addEventListener("click", (e) => {
    e.preventDefault();
    userCustomizedFx = false;
    userCustomizedCny = false;
    autoFetchRate(true);
  });

  fxInput.addEventListener("input", () => {
    userCustomizedFx = true;
    userCustomizedCny = false;
    recalcCnyFromRate();
  });

  cnyInput.addEventListener("input", () => {
    userCustomizedCny = true;
    userCustomizedFx = true;
    recalcRateFromCny();
  });

  opts.amtInput.addEventListener("input", () => {
    if (opts.curSelect.value === "USD") {
      recalcCnyFromRate();
    }
  });

  opts.dateInput.addEventListener("change", () => {
    if (opts.curSelect.value === "USD" && !userCustomizedFx) {
      autoFetchRate(false);
    }
  });

  const syncVisibility = (currency: Currency) => {
    if (currency === "USD") {
      fxWrap.style.display = "grid";
      if (!opts.hasExisting && !userCustomizedFx) {
        autoFetchRate(false);
      } else if (!cnyInput.value.trim()) {
        recalcCnyFromRate();
      }
    } else {
      fxWrap.style.display = "none";
    }
  };

  syncVisibility(opts.curSelect.value === "USD" ? "USD" : "CNY");

  return {
    recalcCnyFromRate,
    syncVisibility,
    getValues(currency: Currency, finalUsdAmount: number) {
      if (currency !== "USD") {
        return { fxRateStr: "", fxRate: null, amountCnyStr: "", amountCny: null };
      }
      let fxNum = Number(fxInput.value.trim());
      if (Number.isNaN(fxNum) || fxNum <= 0) {
        fxNum = opts.fallbackRate;
      }
      const fxRateStr = fxNum.toFixed(4);

      let cnyRaw = cnyInput.value.trim().replace(/,/g, "");
      let cnyNum = cnyRaw ? Number(cnyRaw) : Number.NaN;
      if (Number.isNaN(cnyNum) || cnyNum === 0) {
        cnyNum = Math.round(finalUsdAmount * fxNum * 100) / 100;
      } else if (finalUsdAmount < 0 && cnyNum > 0) {
        cnyNum = -cnyNum;
      }
      const amountCnyStr = cnyNum.toFixed(2);
      return {
        fxRateStr,
        fxRate: Number(fxRateStr),
        amountCnyStr,
        amountCny: Number(amountCnyStr),
      };
    },
  };
}

export class ExpenseModal extends Modal {
  private data: LedgerData;
  private existing: ExpenseRecord | null;
  private initialCurrency: Currency;
  private initialPreset: ExpensePreset | null;
  private onSave: (rec: ExpenseRecord) => Promise<void>;

  constructor(
    app: App,
    opts: {
      data: LedgerData;
      existing?: ExpenseRecord | null;
      defaultCurrency?: Currency;
      preset?: ExpensePreset | null;
      onSave: (rec: ExpenseRecord) => Promise<void>;
    }
  ) {
    super(app);
    this.data = opts.data;
    this.existing = opts.existing ?? null;
    this.initialCurrency = opts.existing?.currency ?? opts.defaultCurrency ?? "CNY";
    this.initialPreset = opts.preset ?? null;
    this.onSave = opts.onSave;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("adl-modal");

    contentEl.createEl("h3", {
      text: this.existing ? "编辑广告支出记录" : "记一笔广告支出 / 退款",
    });

    let isRefundMode =
      this.initialPreset?.isRefund ||
      (this.existing
        ? this.existing.amount < 0 || this.existing.payment_method === "退款"
        : false);

    const presetBar = contentEl.createDiv({ cls: "adl-preset-bar" });
    presetBar.createSpan({ cls: "adl-preset-hint", text: "快捷模板：" });

    const form = contentEl.createDiv({ cls: "adl-form-grid" });

    // 1. Currency & Date
    const fCur = form.createDiv({ cls: "adl-field" });
    fCur.createEl("label", { text: "币种" });
    const curSelect = fCur.createEl("select", { cls: "adl-select" });
    curSelect.createEl("option", { value: "CNY", text: "CNY (¥ 人民币)" });
    curSelect.createEl("option", { value: "USD", text: "USD ($ 美元)" });
    curSelect.value = this.initialCurrency;

    const fDate = form.createDiv({ cls: "adl-field" });
    fDate.createEl("label", { text: "日期" });
    const dateInput = fDate.createEl("input", {
      type: "date",
      cls: "adl-input",
      value: this.existing?.date ?? todayIso(),
    });

    // 2. Amount & Payment Method
    const fAmt = form.createDiv({ cls: "adl-field" });
    const amtLabel = fAmt.createEl("label", {
      text: isRefundMode ? "金额（退款自动记为负数）" : "金额",
    });
    const amtInput = fAmt.createEl("input", {
      type: "text",
      cls: "adl-input",
      placeholder: "例如 1000.00（退款可填负数或选退款模板）",
      value: this.existing?.amountStr ?? "",
    });

    const fPay = form.createDiv({ cls: "adl-field" });
    fPay.createEl("label", { text: "支付方式" });
    const payInput = createComboInput(
      fPay,
      "adl-pay-list",
      this.data.options.paymentMethods,
      this.existing?.payment_method ??
        this.initialPreset?.payment_method ??
        (this.initialCurrency === "USD" ? "银行卡" : "支付宝"),
      "支付宝 / 微信 / 银行卡 / Paypal / ZA Bank..."
    );

    // 2.5 USD-only FX Rate & Converted RMB row
    const fxCtrl = attachUsdFxFields({
      form,
      curSelect,
      dateInput,
      amtInput,
      fallbackRate: this.data.latestFxRate,
      existingFxStr: this.existing?.fxRateStr,
      existingCnyStr: this.existing?.amountCnyStr,
      hasExisting: Boolean(this.existing),
      isNegativeGetter: () => isRefundMode || payInput.value.trim() === "退款",
    });

    // 3. Title & Tag
    const fTitle = form.createDiv({ cls: "adl-field" });
    fTitle.createEl("label", { text: "名称" });
    const titleInput = createComboInput(
      fTitle,
      "adl-title-list",
      this.data.options.expenseTitles,
      this.existing?.title ?? this.initialPreset?.title ?? "Google",
      "Google / Proxy / Server / 杂项..."
    );

    const fTag = form.createDiv({ cls: "adl-field" });
    fTag.createEl("label", { text: "标签 (大类)" });
    const tagInput = createComboInput(
      fTag,
      "adl-tag-list",
      this.data.options.expenseTags,
      this.existing?.tag ?? this.initialPreset?.tag ?? "GoogleAds充值",
      "GoogleAds充值 / ISP代理 / 住宅代理..."
    );

    // 4. Vendor
    const fVendor = form.createDiv({ cls: "adl-field adl-field-full" });
    fVendor.createEl("label", { text: "开支类型 / 渠道服务商" });
    const vendorInput = createComboInput(
      fVendor,
      "adl-vendor-list",
      this.data.options.vendors,
      this.existing?.vendor ?? this.initialPreset?.vendor ?? "",
      "个人户 / 星谷云 / 易点 / Panda / Iproyal / GoDaddy..."
    );

    // 5. Note
    const fNote = form.createDiv({ cls: "adl-field adl-field-full" });
    fNote.createEl("label", { text: "备注" });
    const noteInput = fNote.createEl("input", {
      type: "text",
      cls: "adl-input",
      value: this.existing?.note ?? "",
      placeholder: "可选：账号批次、结算周期或备注说明",
    });

    for (const p of EXPENSE_PRESETS) {
      const btn = presetBar.createEl("button", {
        cls: `adl-chip-btn ${this.initialPreset?.label === p.label ? "is-active" : ""}`,
        text: p.label,
      });
      btn.addEventListener("click", (e: MouseEvent) => {
        e.preventDefault();
        presetBar
          .querySelectorAll(".adl-chip-btn")
          .forEach((el) => el.removeClass("is-active"));
        btn.addClass("is-active");
        titleInput.value = p.title;
        tagInput.value = p.tag;
        if (p.vendor !== undefined) vendorInput.value = p.vendor;
        if (p.payment_method !== undefined) payInput.value = p.payment_method;
        isRefundMode = Boolean(p.isRefund);
        amtLabel.textContent = isRefundMode ? "金额（退款自动记为负数）" : "金额";
        if (curSelect.value === "USD") {
          fxCtrl.recalcCnyFromRate(isRefundMode);
        }
        amtInput.focus();
      });
    }

    curSelect.addEventListener("change", () => {
      const cur: Currency = curSelect.value === "USD" ? "USD" : "CNY";
      fxCtrl.syncVisibility(cur);
      if (!this.existing && !isRefundMode) {
        if (cur === "USD" && (payInput.value === "支付宝" || payInput.value === "微信")) {
          payInput.value = "银行卡";
        } else if (cur === "CNY" && payInput.value === "ZA Bank") {
          payInput.value = "支付宝";
        }
      }
    });

    const footer = contentEl.createDiv({ cls: "adl-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "adl-btn", text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = footer.createEl("button", { cls: "adl-btn adl-btn-primary", text: "保存入账" });
    const submit = async () => {
      const date = dateInput.value.trim();
      let rawAmt = amtInput.value.trim().replace(/,/g, "");
      if (!date) {
        new Notice("请选择日期");
        return;
      }
      if (!rawAmt || Number.isNaN(Number(rawAmt)) || Number(rawAmt) === 0) {
        new Notice("请输入有效的非零金额");
        amtInput.focus();
        return;
      }
      const pay = payInput.value.trim();
      if ((isRefundMode || pay === "退款") && !rawAmt.startsWith("-")) {
        rawAmt = "-" + rawAmt.replace(/^\+/, "");
      }
      const numAmt = Number(rawAmt);
      let vendor = vendorInput.value.trim();
      if (vendor && /^[a-z]/.test(vendor)) {
        vendor = vendor[0].toUpperCase() + vendor.slice(1);
      }
      const currency: Currency = curSelect.value === "USD" ? "USD" : "CNY";
      const fxVals = fxCtrl.getValues(currency, numAmt);

      const rec: ExpenseRecord = {
        id: this.existing?.id ?? generateRecordId("exp", date),
        date,
        currency,
        amountStr: rawAmt,
        amount: numAmt,
        ...fxVals,
        title: titleInput.value.trim() || "Google",
        tag: tagInput.value.trim() || "杂费",
        vendor,
        payment_method: pay,
        note: noteInput.value.trim(),
      };
      await this.onSave(rec);
      new Notice(
        `已保存支出：${rec.date} ${rec.currency} ${rec.amountStr}${
          rec.currency === "USD" ? ` (折 ¥${rec.amountCnyStr})` : ""
        }`
      );
      this.close();
    };

    saveBtn.addEventListener("click", submit);
    contentEl.addEventListener("keydown", (e: KeyboardEvent) => {
      if (
        e.key === "Enter" &&
        (e.ctrlKey ||
          e.metaKey ||
          document.activeElement === amtInput ||
          document.activeElement === noteInput)
      ) {
        e.preventDefault();
        submit();
      }
    });

    setTimeout(() => amtInput.focus(), 30);
  }
}

export class IncomeModal extends Modal {
  private data: LedgerData;
  private existing: IncomeRecord | null;
  private initialCurrency: Currency;
  private onSave: (rec: IncomeRecord) => Promise<void>;

  constructor(
    app: App,
    opts: {
      data: LedgerData;
      existing?: IncomeRecord | null;
      defaultCurrency?: Currency;
      onSave: (rec: IncomeRecord) => Promise<void>;
    }
  ) {
    super(app);
    this.data = opts.data;
    this.existing = opts.existing ?? null;
    this.initialCurrency = opts.existing?.currency ?? opts.defaultCurrency ?? "CNY";
    this.onSave = opts.onSave;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("adl-modal");

    contentEl.createEl("h3", {
      text: this.existing ? "编辑联盟回款记录" : "记一笔联盟 / 渠道回款",
    });

    const form = contentEl.createDiv({ cls: "adl-form-grid" });

    const fCur = form.createDiv({ cls: "adl-field" });
    fCur.createEl("label", { text: "币种" });
    const curSelect = fCur.createEl("select", { cls: "adl-select" });
    curSelect.createEl("option", { value: "CNY", text: "CNY (¥ 人民币)" });
    curSelect.createEl("option", { value: "USD", text: "USD ($ 美元)" });
    curSelect.value = this.initialCurrency;

    const fDate = form.createDiv({ cls: "adl-field" });
    fDate.createEl("label", { text: "到账日期" });
    const dateInput = fDate.createEl("input", {
      type: "date",
      cls: "adl-input",
      value: this.existing?.date ?? todayIso(),
    });

    const fNet = form.createDiv({ cls: "adl-field" });
    fNet.createEl("label", { text: "联盟 / 渠道 (Network)" });
    const defaultNet =
      this.existing?.network ?? (this.initialCurrency === "USD" ? "Chirpyest" : "LinkHaitao");
    const netInput = createComboInput(
      fNet,
      "adl-net-list",
      this.data.options.networks,
      defaultNet,
      "LinkHaitao / PartnerBoost / PartnerMatic / Chirpyest..."
    );

    const fAmt = form.createDiv({ cls: "adl-field" });
    fAmt.createEl("label", { text: "回款金额（保留原始小数精度）" });
    const amtInput = fAmt.createEl("input", {
      type: "text",
      cls: "adl-input",
      placeholder: "例如 3500.00 或 820.125",
      value: this.existing?.amountStr ?? "",
    });

    // USD-only FX Rate & Converted RMB row
    const fxCtrl = attachUsdFxFields({
      form,
      curSelect,
      dateInput,
      amtInput,
      fallbackRate: this.data.latestFxRate,
      existingFxStr: this.existing?.fxRateStr,
      existingCnyStr: this.existing?.amountCnyStr,
      hasExisting: Boolean(this.existing),
    });

    const fTitle = form.createDiv({ cls: "adl-field" });
    fTitle.createEl("label", { text: "名称（默认 <联盟>回款）" });
    const titleInput = fTitle.createEl("input", {
      type: "text",
      cls: "adl-input",
      value: this.existing?.title ?? `${defaultNet}回款`,
    });

    let userTouchedTitle = Boolean(this.existing);
    let userTouchedNet = Boolean(this.existing);
    titleInput.addEventListener("input", () => {
      userTouchedTitle = true;
    });
    netInput.addEventListener("input", () => {
      userTouchedNet = true;
      if (!userTouchedTitle && netInput.value.trim()) {
        titleInput.value = `${netInput.value.trim()}回款`;
      }
    });

    curSelect.addEventListener("change", () => {
      const cur: Currency = curSelect.value === "USD" ? "USD" : "CNY";
      fxCtrl.syncVisibility(cur);
      if (!userTouchedNet) {
        const nextNet = cur === "USD" ? "Chirpyest" : "LinkHaitao";
        netInput.value = nextNet;
        if (!userTouchedTitle) {
          titleInput.value = `${nextNet}回款`;
        }
      }
    });

    const fOffer = form.createDiv({ cls: "adl-field" });
    fOffer.createEl("label", { text: "Offer / 品牌（可选）" });
    const offerInput = createComboInput(
      fOffer,
      "adl-offer-list",
      this.data.options.offers,
      this.existing?.offer ?? "",
      "例如 BrandA / BrandB（整笔渠道回款可留空）"
    );

    const fNote = form.createDiv({ cls: "adl-field adl-field-full" });
    fNote.createEl("label", { text: "备注" });
    const noteInput = fNote.createEl("input", {
      type: "text",
      cls: "adl-input",
      value: this.existing?.note ?? "",
      placeholder: "可选：结算周期备注等",
    });

    const footer = contentEl.createDiv({ cls: "adl-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "adl-btn", text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = footer.createEl("button", { cls: "adl-btn adl-btn-primary", text: "保存回款" });
    const submit = async () => {
      const date = dateInput.value.trim();
      const rawAmt = amtInput.value.trim().replace(/,/g, "");
      if (!date) {
        new Notice("请选择日期");
        return;
      }
      if (!rawAmt || Number.isNaN(Number(rawAmt)) || Number(rawAmt) <= 0) {
        new Notice("请输入有效的正数回款金额");
        amtInput.focus();
        return;
      }
      const numAmt = Number(rawAmt);
      let network = netInput.value.trim();
      if (network && /^[a-z]/.test(network)) {
        network = network[0].toUpperCase() + network.slice(1);
      }
      let offer = offerInput.value.trim();
      if (offer && /^[a-z]/.test(offer)) {
        offer = offer[0].toUpperCase() + offer.slice(1);
      }
      const title = titleInput.value.trim() || (network ? `${network}回款` : "联盟回款");
      const currency: Currency = curSelect.value === "USD" ? "USD" : "CNY";
      const fxVals = fxCtrl.getValues(currency, numAmt);

      const rec: IncomeRecord = {
        id: this.existing?.id ?? generateRecordId("inc", date),
        date,
        currency,
        amountStr: rawAmt,
        amount: numAmt,
        ...fxVals,
        title,
        network,
        offer,
        note: noteInput.value.trim(),
      };
      await this.onSave(rec);
      new Notice(
        `已保存回款：${rec.date} ${rec.currency} +${rec.amountStr}${
          rec.currency === "USD" ? ` (折 ¥${rec.amountCnyStr})` : ""
        }`
      );
      this.close();
    };

    saveBtn.addEventListener("click", submit);
    contentEl.addEventListener("keydown", (e: KeyboardEvent) => {
      if (
        e.key === "Enter" &&
        (e.ctrlKey ||
          e.metaKey ||
          document.activeElement === amtInput ||
          document.activeElement === noteInput)
      ) {
        e.preventDefault();
        submit();
      }
    });

    setTimeout(() => amtInput.focus(), 30);
  }
}

export class ConfirmDeleteModal extends Modal {
  private summary: string;
  private onConfirm: () => Promise<void>;

  constructor(app: App, summary: string, onConfirm: () => Promise<void>) {
    super(app);
    this.summary = summary;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("adl-modal");
    contentEl.createEl("h3", { text: "确认删除该条账目？" });
    contentEl.createEl("p", { text: this.summary });
    const footer = contentEl.createDiv({ cls: "adl-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "adl-btn", text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());
    const delBtn = footer.createEl("button", { cls: "adl-btn adl-btn-danger", text: "确认删除" });
    delBtn.addEventListener("click", async () => {
      await this.onConfirm();
      new Notice("记录已从 CSV 删除");
      this.close();
    });
  }
}
