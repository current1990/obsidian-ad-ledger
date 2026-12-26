---
name: ad-ledger
description: 'Record, query, or summarize CNY/USD ad expenses, refunds, and affiliate payouts in the Obsidian Vault CSV ledger (Work/广告账本/expenses.csv and income.csv), or extract ad spend/payout entries from Daily Notes.'
argument-hint: 'Natural language transaction(s), query/summary request, or Daily Note date'
user-invocable: true
---

# Ad Ledger (广告收支记账与查询)

This skill manages the dual-currency (`CNY` / `USD`) ad expense and affiliate payout CSV ledger in an Obsidian Vault. The Obsidian `ad-ledger` plugin watches these CSV files and refreshes its dashboard automatically whenever rows are added or updated.

## Vault Paths

Resolve paths relative to your Obsidian Vault root (configurable via `--vault` or `AD_LEDGER_VAULT`; defaults to the Vault root when installed under `<vault>/.agents/skills/ad-ledger/`):

- Expenses CSV: `Work/广告账本/expenses.csv`
- Income CSV: `Work/广告账本/income.csv`
- Helper CLI: `.agents/skills/ad-ledger/scripts/ledger_cli.py`

## CSV Schemas & Conventions

### 1. `expenses.csv`
Columns: `id,date,currency,amount,fx_rate,amount_cny,title,tag,vendor,payment_method,note`

- **`currency`**: `CNY` or `USD`
- **`amount`**: Exact decimal string (never force-round >2 decimals). **Refunds MUST be negative** (e.g. `-120.50`).
- **`fx_rate` & `amount_cny`**:
  - Empty `""` on `CNY` rows.
  - Populated on every `USD` row (`fx_rate` = 4-decimal daily USD→CNY rate like `7.1200`, `amount_cny` = 2-decimal converted RMB). `ledger_cli.py` automatically fetches that date's USD→CNY rate via Frankfurter API (or back-calculates `fx_rate` if the user provides an exact billed `--amount-cny`).
- **`title`** (名称): Standard values are `Google`, `Proxy`, `Server`, `Tracker & Cloak`, `指纹环境`, `电话号码`, `AI`, `杂项`.
- **`tag`** (大类标签):
  - `GoogleAds充值` (for Google Ads account top-ups / deposits / refunds)
  - `ISP代理`, `住宅代理`, `代理费用`
  - `指纹费用` (e.g. `AdsPower`), `电话号码费用` (e.g. `Pingme`, `Sms-activate`)
  - `Domain` (e.g. `GoDaddy`), `服务器` (e.g. `腾讯云`), `Tracker & Cloak` (e.g. `MaxConv`, `Traffic Armor`)
  - `Semrush`, `大模型API`, `Google账号`, `广告`, `杂费`
- **`vendor`** (开支类型 / 渠道服务商 — **English names MUST start with a Capital letter**):
  - Agencies / Accounts: `个人户`, `易点`, `星谷云`, `Panda`, `Adfly`, `讯梦`, `维卓`, `Enjoy代理`
  - Proxies: `Iproyal`, `ProxySeller`, `922S5`, `Ip2world`, `神龙`, `Ipts`
  - Tools / Infra: `AdsPower`, `MaxConv`, `Traffic Armor`, `GoDaddy`, `腾讯云`, `Semrush`, `Pingme`, `Sms-activate`, `Gmail`, `百度千帆`, `培训`, `快递费`, `打印费`
- **`payment_method`**:
  - CNY common: `支付宝`, `微信`, `银行卡`, `连连`, `对公转账`, `退款`
  - USD common: `银行卡`, `Paypal`, `ZA Bank`, `HSBC`, `退款`
  - When recording a refund, set `payment_method` to `退款` and `amount` to a negative number (keep the original refund channel in `note` if helpful).

### 2. `income.csv`
Columns: `id,date,currency,amount,fx_rate,amount_cny,title,network,offer,note`

- **`currency`**: `CNY` or `USD`
- **`amount`**: Exact positive decimal string (preserve 3+ decimals when present, e.g. `820.125`).
- **`fx_rate` & `amount_cny`**: Empty `""` on `CNY` rows; 4-decimal `fx_rate` and 2-decimal `amount_cny` on `USD` rows (auto-fetched by `ledger_cli.py` if omitted).
- **`network`** (联盟/渠道 — **Capitalized Beginning**):
  - CNY common: `LinkHaitao` (HT), `PartnerBoost` (PB), `PartnerMatic` (PM), `BonusArrive` (BA), `多麦` (DM), `Rebatesme`, `Yeahpromos` (YP), `Linkbest` (LKB)
  - USD common: `Chirpyest`, `Yazing`, `Rebatesme`, `VisionStar` (VS), `CreatorFlare` (CF), `CollabGlow` (CG), `BrandSparkHub` (BSH), `UltraInfluence` (UI), `EngageVantage` (EV), `BonusEarned`
- **`title`**: Normalized as `<Network>回款` (e.g., `PartnerMatic回款`, `LinkHaitao回款`, `Chirpyest回款`). Exception: if a single payout explicitly combines two networks (like `HT+PM回款`), keep `title` as `HT+PM回款` and assign the primary `network` (`LinkHaitao`) so totals are never double-counted.
- **`offer`**: Brand / Offer name with Capitalized Beginning (e.g., `BrandA`, `BrandB`), or empty string `""` for whole-account payouts.

## Common Shorthand Mapping

When parsing natural language or Daily Notes:
- `HT` -> `LinkHaitao`, `PB` -> `PartnerBoost`, `PM` -> `PartnerMatic`, `BA` -> `BonusArrive`, `YP` -> `Yeahpromos`, `LKB` -> `Linkbest`, `VS` -> `VisionStar`, `CF` -> `CreatorFlare`, `CG` -> `CollabGlow`, `BSH` -> `BrandSparkHub`, `UI` -> `UltraInfluence`, `EV` -> `EngageVantage`
- `刀 / $ / USD / 美金` -> `currency=USD`; default otherwise is `CNY` unless payment method (`ZA Bank`, `HSBC`) or network (`Chirpyest`, `Yazing`, `VisionStar`, etc.) is USD-only—if currency is ambiguous, ask the user before writing.

## Procedure

Always use `ledger_cli.py` instead of hand-editing CSV lines so RFC-4180 escaping, exact decimal precision, duplicate checks, and chronological sorting stay guaranteed.

1. **Inspect / Query / Check Duplicates**:
   ```bash
   python3 ".agents/skills/ad-ledger/scripts/ledger_cli.py" summary --period 2026
   python3 ".agents/skills/ad-ledger/scripts/ledger_cli.py" list --type all --limit 10
   ```
2. **Add an Expense or Refund**:
   ```bash
   python3 ".agents/skills/ad-ledger/scripts/ledger_cli.py" add-expense \
     --date YYYY-MM-DD \
     --currency CNY \
     --amount 1000.00 \
     --title Google \
     --tag GoogleAds充值 \
     --vendor 个人户 \
     --payment 支付宝 \
     --note ""
   ```
3. **Add an Income / Payout**:
   ```bash
   python3 ".agents/skills/ad-ledger/scripts/ledger_cli.py" add-income \
     --date YYYY-MM-DD \
     --currency CNY \
     --amount 3500.00 \
     --network PartnerMatic \
     --offer "" \
     --note ""
   ```
4. **Daily Note Extraction Mode**:
   - If asked to extract transactions from a Daily Note, first list candidate expense/payout entries found in the note and check `ledger_cli.py list --date YYYY-MM-DD` to avoid duplicates.
   - If any critical field (amount, currency, or whether a mention is actual payment vs planned budget) is ambiguous, confirm with the user before writing. Never mistake campaign daily budget adjustments (e.g., `预算设为 10/day`, `CPC 0.70`) for actual recharge/payment ledger rows.
5. **Report Back**:
   - Show the exact row(s) written (`date`, `currency`, `amount`, `tag/network`, `vendor/offer`, `payment_method`, `id`) and the updated month/year summary.
