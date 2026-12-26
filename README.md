# Obsidian Ad Ledger | 广告收支账本

纯 CSV 驱动的双币种（`CNY` / `USD`）广告开支与联盟回款看板插件，适用于 Media Buy / Affiliate Marketing / 返利投放等场景。无外部数据库依赖，桌面端与移动端通用，并附带零依赖 Python CLI 与 Agent Skill（支持用自然语言直接让 AI 帮你记账和查账）。

## 核心特性

- **纯 CSV 存储**：全部收支明文保存在 Vault 内的 `expenses.csv` 与 `income.csv`，随时可用 Excel / Git / 云同步或脚本处理，零锁死。
- **双币种 + 当日汇率折算**：支持 `CNY`、`USD` 独立视图与 `ALL` 双币折算总览；录入 USD 账目时自动通过 Frankfurter API 获取当日 `USD → CNY` 汇率，也支持手填银行实扣人民币反推汇率。
- **可视化看板**：
  - 支出结构环形图 / 联盟回款环形图（点击图例或扇区联动筛选明细表）
  - 月度收支与净现金流柱状趋势图（点击月份快速下钻）
  - 日历视图（按日查看支出、回款与净额）
- **快捷记账与冲抵**：内置常用投放开支模板（Google 充值、ISP/住宅代理、指纹环境、域名/服务器、Tracker/Cloak、AI/大模型、退款负数冲抵），下拉选项会结合默认行业清单与历史 CSV 自动补全。
- **实时联动外部同步与 AI 记账**：监听 Vault 内 CSV 文件变更，外部脚本或 AI Agent 写入后看板自动刷新。
- **两种打开方式**：支持独立全屏标签页视图（左侧栏钱包图标 / 命令面板），也支持在任意 Markdown 笔记中用 ```` ```ad-ledger ```` 代码块嵌入。

## 安装方式

### 方式一：使用 BRAT 插件安装（推荐）

1. 在 Obsidian 社区插件市场安装并启用 **BRAT**。
2. 打开 BRAT 设置 → **Add Beta plugin**。
3. 输入仓库地址：`current1990/obsidian-ad-ledger`。
4. 在 Obsidian 第三方插件列表中启用 **Ad Ledger | 广告收支账本**。

### 方式二：手动下载 Release 安装

1. 前往 [Releases](https://github.com/current1990/obsidian-ad-ledger/releases) 下载最新版本的 `main.js`、`manifest.json`、`styles.css`。
2. 在你的 Vault 目录下创建 `.obsidian/plugins/ad-ledger/`，将三个文件放入其中。
3. 在 Obsidian 设置 → 第三方插件中刷新并启用 **Ad Ledger | 广告收支账本**。

### 方式三：从源码构建

```bash
npm install
npm run build
```

构建后会在仓库根目录生成 `main.js`，将其与 `manifest.json`、`styles.css` 一并复制到 `<Vault>/.obsidian/plugins/ad-ledger/` 即可。

## 使用方法

### 1. 配置 CSV 路径

在插件设置中可自定义两个 CSV 文件在 Vault 内的相对路径（默认路径）：

- 支出表：`Work/广告账本/expenses.csv`
- 回款表：`Work/广告账本/income.csv`

首次记账时若文件不存在会自动创建；你也可以直接复制本仓库 [`examples/`](examples/) 下的示例文件快速体验。

### 2. 在笔记中嵌入看板

在任意 Markdown 笔记中插入 `ad-ledger` 代码块：

````markdown
```ad-ledger
currency: ALL
period: this_year
tab: expenses
```
````

支持的配置项：
- `currency`：`CNY` | `USD` | `ALL`
- `period`：`this_year` | `last_year` | `this_month` | `last_month` | `all` | `year:2026` | `month:2026-01`
- `tab`：`expenses` | `income` | `calendar`

## CSV 字段规范

### `expenses.csv`

```csv
id,date,currency,amount,fx_rate,amount_cny,title,tag,vendor,payment_method,note
```

- `amount`：精确小数字符串；**退款记为负数**（如 `-150.00`）
- `fx_rate` / `amount_cny`：`CNY` 行留空；`USD` 行记录 4 位小数汇率与 2 位小数折算人民币

### `income.csv`

```csv
id,date,currency,amount,fx_rate,amount_cny,title,network,offer,note
```

- `amount`：精确正数字符串（保留 3 位及以上小数精度）
- `network`：联盟或返利渠道名称
- `offer`：品牌/Offer 名称（整笔渠道打款可留空）

## 配套 Agent Skill & CLI（可选）

仓库 [`skill/ad-ledger/`](skill/ad-ledger/) 目录包含配套的零依赖 Python 3 CLI 和 Agent Skill 说明文档，可复制到你的 Vault 的 `.agents/skills/ad-ledger/` 中，供 Claude Code / Codex / Antigravity 等支持 Skill 的 AI 工具直接自然语言记账与查账：

```bash
# 查看年度汇总
python3 skill/ad-ledger/scripts/ledger_cli.py --vault /path/to/vault summary --period 2026

# 记一笔支出（USD 自动拉取当日汇率，或传 --amount-cny 按实扣反推汇率）
python3 skill/ad-ledger/scripts/ledger_cli.py --vault /path/to/vault add-expense \
  --date 2026-01-10 --currency USD --amount 300 --vendor 易点 --payment Paypal

# 记一笔联盟回款
python3 skill/ad-ledger/scripts/ledger_cli.py --vault /path/to/vault add-income \
  --date 2026-01-20 --currency CNY --amount 3850.50 --network PartnerMatic
```

## License

[MIT](LICENSE)
