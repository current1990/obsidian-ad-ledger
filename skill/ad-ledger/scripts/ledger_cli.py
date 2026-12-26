#!/usr/bin/env python3
"""
Deterministic CLI helper for the Obsidian Vault Ad Ledger (expenses.csv & income.csv).
Guarantees RFC-4180 escaping, exact Decimal string preservation, per-row daily USD->CNY FX conversion,
Capitalized Beginning normalization, duplicate detection, and chronological sorting compatible with ad-ledger.
"""
import argparse
import csv
import json
import os
import secrets
import sys
import urllib.request
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_VAULT_ROOT = os.environ.get(
    "AD_LEDGER_VAULT", os.path.abspath(os.path.join(SCRIPT_DIR, "../../../.."))
)
DEFAULT_EXP_REL = "Work/广告账本/expenses.csv"
DEFAULT_INC_REL = "Work/广告账本/income.csv"

EXP_FIELDS = [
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
]
INC_FIELDS = [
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
]

NETWORK_ALIASES = {
    "ht": "LinkHaitao",
    "linkhaitao": "LinkHaitao",
    "pb": "PartnerBoost",
    "partnerboost": "PartnerBoost",
    "pm": "PartnerMatic",
    "partnermatic": "PartnerMatic",
    "ba": "BonusArrive",
    "bonusarrive": "BonusArrive",
    "yp": "Yeahpromos",
    "yeahpromos": "Yeahpromos",
    "lkb": "Linkbest",
    "linkbest": "Linkbest",
    "dm": "多麦",
    "duomai": "多麦",
    "vs": "VisionStar",
    "visionstar": "VisionStar",
    "cf": "CreatorFlare",
    "creatorflare": "CreatorFlare",
    "cg": "CollabGlow",
    "collabglow": "CollabGlow",
    "bsh": "BrandSparkHub",
    "brandsparkhub": "BrandSparkHub",
    "ui": "UltraInfluence",
    "ultrainfluence": "UltraInfluence",
    "ev": "EngageVantage",
    "engagevantage": "EngageVantage",
}

VENDOR_ALIASES = {
    "panda": "Panda",
    "enjoy": "Enjoy代理",
    "enjoy代理": "Enjoy代理",
    "adfly": "Adfly",
    "创翼": "Adfly",
    "cyber": "易点",
    "cyberklick": "易点",
    "adspower": "AdsPower",
    "proxyseller": "ProxySeller",
    "iproyal": "Iproyal",
    "ip2world": "Ip2world",
    "ipts": "Ipts",
    "godaddy": "GoDaddy",
    "maxconv": "MaxConv",
    "semrush": "Semrush",
    "pingme": "Pingme",
    "sms-activate": "Sms-activate",
    "gmail": "Gmail",
}


def cap_begin(val: str) -> str:
    val = (val or "").strip()
    if not val:
        return ""
    if val[0].isascii() and val[0].isalpha() and val[0].islower():
        return val[0].upper() + val[1:]
    return val


def norm_vendor(val: str) -> str:
    v = (val or "").strip()
    if not v:
        return ""
    low = v.lower()
    if low in VENDOR_ALIASES:
        return VENDOR_ALIASES[low]
    return cap_begin(v)


def norm_network(val: str) -> str:
    v = (val or "").strip()
    if not v:
        return ""
    low = v.lower()
    if low in NETWORK_ALIASES:
        return NETWORK_ALIASES[low]
    return cap_begin(v)


def parse_exact_amount(raw: str, force_negative: bool = False) -> str:
    s = (raw or "").strip().replace(",", "")
    if s.startswith("+"):
        s = s[1:]
    try:
        d = Decimal(s)
    except InvalidOperation:
        sys.exit(f"ERROR: Invalid decimal amount: {raw!r}")
    if d == 0:
        sys.exit("ERROR: Amount cannot be zero.")
    if force_negative and d > 0:
        s = "-" + s
    return s


def read_csv(path: str) -> list[dict[str, str]]:
    if not os.path.exists(path):
        return []
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write_csv(path: str, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    rows_sorted = sorted(rows, key=lambda r: (r["date"], r["currency"], r["id"]))
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows_sorted)


def latest_observed_fx(rows: list[dict[str, str]]) -> Decimal:
    best_dt = ""
    best_fx = Decimal("6.7118")
    for r in rows:
        if r.get("currency") == "USD" and r.get("fx_rate"):
            if r["date"] >= best_dt:
                try:
                    val = Decimal(r["fx_rate"])
                    if val > 0:
                        best_dt = r["date"]
                        best_fx = val
                except InvalidOperation:
                    pass
    return best_fx


def fetch_daily_usd_cny(dt_iso: str, fallback: Decimal) -> Decimal:
    url = f"https://api.frankfurter.dev/v1/{dt_iso}?base=USD&symbols=CNY"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode())
            cny = payload.get("rates", {}).get("CNY")
            if cny:
                return Decimal(str(cny))
    except Exception:
        pass
    return fallback


def resolve_usd_fx(
    currency: str,
    amt_str: str,
    dt_iso: str,
    raw_fx: str | None,
    raw_cny: str | None,
    existing_rows: list[dict[str, str]],
) -> tuple[str, str]:
    if currency != "USD":
        return "", ""
    amt = Decimal(amt_str)
    if raw_cny:
        cny_dec = Decimal(raw_cny.strip().replace(",", ""))
        if amt < 0 and cny_dec > 0:
            cny_dec = -cny_dec
        cny_str = f"{cny_dec.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"
        if raw_fx:
            fx_dec = Decimal(raw_fx.strip())
        else:
            fx_dec = abs(cny_dec / amt)
        fx_str = f"{fx_dec.quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP):.4f}"
        return fx_str, cny_str

    if raw_fx:
        fx_dec = Decimal(raw_fx.strip())
    else:
        fx_dec = fetch_daily_usd_cny(dt_iso, latest_observed_fx(existing_rows))

    fx_str = f"{fx_dec.quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP):.4f}"
    cny_dec = (amt * Decimal(fx_str)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return fx_str, f"{cny_dec:.2f}"


def row_to_cny(r: dict[str, str]) -> Decimal:
    if r["currency"] == "CNY":
        return Decimal(r["amount"])
    if r.get("amount_cny"):
        return Decimal(r["amount_cny"])
    if r.get("fx_rate"):
        return (Decimal(r["amount"]) * Decimal(r["fx_rate"])).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
    return Decimal(r["amount"]) * Decimal("6.7118")


def gen_id(prefix: str, dt: str) -> str:
    clean = dt.replace("-", "")
    return f"{prefix}-{clean}-{secrets.token_hex(3)}"


def cmd_add_expense(args: argparse.Namespace) -> None:
    dt = args.date or date.today().isoformat()
    cur = args.currency.upper()
    if cur not in ("CNY", "USD"):
        sys.exit("ERROR: --currency must be CNY or USD")
    pay = (args.payment or "").strip()
    is_refund = args.refund or pay == "退款"
    if args.refund and not pay:
        pay = "退款"
    amt_str = parse_exact_amount(args.amount, force_negative=is_refund)
    vendor = norm_vendor(args.vendor)
    title = (args.title or "Google").strip()
    tag = (args.tag or "GoogleAds充值").strip()
    note = (args.note or "").strip()

    rows = read_csv(args.expenses_csv)
    if not args.allow_duplicate:
        for r in rows:
            if (
                r["date"] == dt
                and r["currency"] == cur
                and Decimal(r["amount"]) == Decimal(amt_str)
                and r["vendor"] == vendor
                and r["tag"] == tag
            ):
                sys.exit(
                    f"DUPLICATE WARNING: Matching expense already exists on {dt}: {r}\n"
                    "Pass --allow-duplicate if this is genuinely a second identical transaction."
                )

    fx_str, cny_str = resolve_usd_fx(cur, amt_str, dt, args.fx_rate, args.amount_cny, rows)
    new_row = {
        "id": gen_id("exp", dt),
        "date": dt,
        "currency": cur,
        "amount": amt_str,
        "fx_rate": fx_str,
        "amount_cny": cny_str,
        "title": title,
        "tag": tag,
        "vendor": vendor,
        "payment_method": pay,
        "note": note,
    }
    rows.append(new_row)
    write_csv(args.expenses_csv, EXP_FIELDS, rows)
    print(f"ADDED EXPENSE: {new_row}")


def cmd_add_income(args: argparse.Namespace) -> None:
    dt = args.date or date.today().isoformat()
    cur = args.currency.upper()
    if cur not in ("CNY", "USD"):
        sys.exit("ERROR: --currency must be CNY or USD")
    amt_str = parse_exact_amount(args.amount, force_negative=False)
    if Decimal(amt_str) < 0:
        sys.exit("ERROR: Income amount must be positive.")
    network = norm_network(args.network)
    if not network:
        sys.exit("ERROR: --network is required for income records.")
    title = (args.title or f"{network}回款").strip()
    offer = cap_begin(args.offer or "")
    note = (args.note or "").strip()

    rows = read_csv(args.income_csv)
    if not args.allow_duplicate:
        for r in rows:
            if (
                r["date"] == dt
                and r["currency"] == cur
                and Decimal(r["amount"]) == Decimal(amt_str)
                and r["network"] == network
                and r["offer"] == offer
            ):
                sys.exit(
                    f"DUPLICATE WARNING: Matching income already exists on {dt}: {r}\n"
                    "Pass --allow-duplicate if this is genuinely a second identical payout."
                )

    fx_str, cny_str = resolve_usd_fx(cur, amt_str, dt, args.fx_rate, args.amount_cny, rows)
    new_row = {
        "id": gen_id("inc", dt),
        "date": dt,
        "currency": cur,
        "amount": amt_str,
        "fx_rate": fx_str,
        "amount_cny": cny_str,
        "title": title,
        "network": network,
        "offer": offer,
        "note": note,
    }
    rows.append(new_row)
    write_csv(args.income_csv, INC_FIELDS, rows)
    print(f"ADDED INCOME: {new_row}")


def cmd_summary(args: argparse.Namespace) -> None:
    prefix = args.period or ""
    exps = [r for r in read_csv(args.expenses_csv) if r["date"].startswith(prefix)]
    incs = [r for r in read_csv(args.income_csv) if r["date"].startswith(prefix)]

    for cur in ("CNY", "USD"):
        sym = "¥" if cur == "CNY" else "$"
        c_exps = [r for r in exps if r["currency"] == cur]
        c_incs = [r for r in incs if r["currency"] == cur]
        exp_net = sum((Decimal(r["amount"]) for r in c_exps), Decimal("0"))
        exp_ref = sum(
            (Decimal(r["amount"]) for r in c_exps if Decimal(r["amount"]) < 0), Decimal("0")
        )
        inc_sum = sum((Decimal(r["amount"]) for r in c_incs), Decimal("0"))
        net_cf = inc_sum - exp_net

        print(f"=== {cur} ({'ALL' if not prefix else prefix}) ===")
        extra_exp = (
            f" [折 ¥{sum((row_to_cny(r) for r in c_exps), Decimal('0')):,}]"
            if cur == "USD"
            else ""
        )
        extra_inc = (
            f" [折 ¥{sum((row_to_cny(r) for r in c_incs), Decimal('0')):,}]"
            if cur == "USD"
            else ""
        )
        print(f"  净支出:   {sym}{exp_net:,}{extra_exp} ({len(c_exps)} 笔, 含退款 {sym}{exp_ref:,})")
        print(f"  总回款:   {sym}{inc_sum:,}{extra_inc} ({len(c_incs)} 笔)")
        print(f"  净现金流: {'+' if net_cf >= 0 else ''}{sym}{net_cf:,}")

    all_exp_cny = sum((row_to_cny(r) for r in exps), Decimal("0"))
    all_inc_cny = sum((row_to_cny(r) for r in incs), Decimal("0"))
    all_net_cny = all_inc_cny - all_exp_cny
    print(f"=== 双币折算总览 RMB ({'ALL' if not prefix else prefix}) ===")
    print(f"  总净支出: ¥{all_exp_cny:,} ({len(exps)} 笔)")
    print(f"  总回款:   ¥{all_inc_cny:,} ({len(incs)} 笔)")
    print(f"  净现金流: {'+' if all_net_cny >= 0 else ''}¥{all_net_cny:,}")


def cmd_list(args: argparse.Namespace) -> None:
    prefix = args.date or ""
    cur_filter = (args.currency or "").upper()
    if args.type in ("all", "expense"):
        exps = [
            r
            for r in read_csv(args.expenses_csv)
            if r["date"].startswith(prefix) and (not cur_filter or r["currency"] == cur_filter)
        ]
        print(f"--- Expenses (showing latest {args.limit} of {len(exps)}) ---")
        for r in exps[-args.limit :]:
            fx_info = f" (fx={r['fx_rate']} -> ¥{r['amount_cny']})" if r["currency"] == "USD" else ""
            print(
                f"  {r['date']} | {r['currency']} {r['amount']:>9}{fx_info} | {r['title']} | {r['tag']} | {r['vendor']} | {r['payment_method']} | {r['note']} ({r['id']})"
            )
    if args.type in ("all", "income"):
        incs = [
            r
            for r in read_csv(args.income_csv)
            if r["date"].startswith(prefix) and (not cur_filter or r["currency"] == cur_filter)
        ]
        print(f"--- Incomes (showing latest {args.limit} of {len(incs)}) ---")
        for r in incs[-args.limit :]:
            fx_info = f" (fx={r['fx_rate']} -> ¥{r['amount_cny']})" if r["currency"] == "USD" else ""
            print(
                f"  {r['date']} | {r['currency']} +{r['amount']:>8}{fx_info} | {r['title']} | {r['network']} | {r['offer']} | {r['note']} ({r['id']})"
            )


def main() -> None:
    parser = argparse.ArgumentParser(description="Obsidian Vault Ad Ledger CLI")
    parser.add_argument(
        "--vault",
        default=DEFAULT_VAULT_ROOT,
        help="Path to your Obsidian Vault root (or set AD_LEDGER_VAULT)",
    )
    parser.add_argument("--expenses-csv", default=None)
    parser.add_argument("--income-csv", default=None)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_exp = sub.add_parser("add-expense")
    p_exp.add_argument("--date", help="YYYY-MM-DD (defaults to today)")
    p_exp.add_argument("--currency", default="CNY", help="CNY or USD")
    p_exp.add_argument("--amount", required=True)
    p_exp.add_argument("--fx-rate", help="USD->CNY daily FX rate (auto-fetched if omitted on USD)")
    p_exp.add_argument("--amount-cny", help="Exact converted RMB (back-calculates FX if provided)")
    p_exp.add_argument("--title", default="Google")
    p_exp.add_argument("--tag", default="GoogleAds充值")
    p_exp.add_argument("--vendor", default="")
    p_exp.add_argument("--payment", default="")
    p_exp.add_argument("--note", default="")
    p_exp.add_argument("--refund", action="store_true")
    p_exp.add_argument("--allow-duplicate", action="store_true")
    p_exp.set_defaults(func=cmd_add_expense)

    p_inc = sub.add_parser("add-income")
    p_inc.add_argument("--date", help="YYYY-MM-DD (defaults to today)")
    p_inc.add_argument("--currency", default="CNY", help="CNY or USD")
    p_inc.add_argument("--amount", required=True)
    p_inc.add_argument("--fx-rate", help="USD->CNY daily FX rate (auto-fetched if omitted on USD)")
    p_inc.add_argument("--amount-cny", help="Exact converted RMB (back-calculates FX if provided)")
    p_inc.add_argument("--network", required=True)
    p_inc.add_argument("--title", default="")
    p_inc.add_argument("--offer", default="")
    p_inc.add_argument("--note", default="")
    p_inc.add_argument("--allow-duplicate", action="store_true")
    p_inc.set_defaults(func=cmd_add_income)

    p_sum = sub.add_parser("summary")
    p_sum.add_argument("--period", default="", help="Prefix filter like 2026 or 2026-12")
    p_sum.set_defaults(func=cmd_summary)

    p_lst = sub.add_parser("list")
    p_lst.add_argument("--type", choices=["all", "expense", "income"], default="all")
    p_lst.add_argument("--date", default="", help="Date or YYYY-MM prefix")
    p_lst.add_argument("--currency", default="")
    p_lst.add_argument("--limit", type=int, default=10)
    p_lst.set_defaults(func=cmd_list)

    args = parser.parse_args()
    vault_root = os.path.abspath(args.vault)
    if not args.expenses_csv:
        args.expenses_csv = os.path.join(vault_root, DEFAULT_EXP_REL)
    if not args.income_csv:
        args.income_csv = os.path.join(vault_root, DEFAULT_INC_REL)
    args.func(args)


if __name__ == "__main__":
    main()
