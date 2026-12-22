#!/usr/bin/env python3
"""黃金選股快照管線（原 golden-screener，2026-12-22 併入 tech-analysis-app）。

每日盤後抓證交所／櫃買公開資料產生全市場快照，FinMind 財報與價量法人
以 state 檔分段回補（每輪 GOLDEN_FIN_LIMIT 檔，跑完自動輪替更新）。
輸出 docs/data/snapshot.json；workflow 再發布到 ai-company-releases
（公開）供 App 下載，tech repo 切私有也不受影響。
只用標準函式庫。FINMIND_TOKEN 可選，有 token 額度較高。
"""
import json, os, re, sys, time, urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "data", "snapshot.json")
STATE = os.path.join(ROOT, "pipeline", "state", "fin.json")
YEARS = [1, 2, 3, 5, 10]
VOL_DAYS = [5, 10, 20, 60, 120, 240]
INST_DAYS = [5, 10, 20, 60]
INDUSTRY = {"01":"水泥","02":"食品","03":"塑膠","04":"紡織","05":"電機機械","06":"電器電纜",
 "07":"化學生技醫療","08":"玻璃陶瓷","09":"造紙","10":"鋼鐵","11":"橡膠","12":"汽車",
 "13":"電子","14":"建材營造","15":"航運","16":"觀光餐旅","17":"金融保險","18":"貿易百貨",
 "19":"綜合","20":"其他","21":"化學","22":"生技醫療","23":"油電燃氣","24":"半導體",
 "25":"電腦及週邊","26":"光電","27":"通信網路","28":"電子零組件","29":"電子通路",
 "30":"資訊服務","31":"其他電子","32":"文化創意","33":"農業科技","34":"電子商務",
 "35":"綠能環保","36":"數位雲端","37":"運動休閒","38":"居家生活"}

def get_json(url, timeout=60):
    last = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 golden-pipeline"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            last = e
            time.sleep(2 * (attempt + 1))
    raise last

def num(x):
    try:
        v = float(str(x).replace(",", "").strip())
        return v
    except Exception:
        return None

def roc_date(s):
    s = re.sub(r"\D", "", str(s or ""))
    if len(s) == 7:
        return f"{int(s[:3]) + 1911:04d}-{s[3:5]}-{s[5:7]}"
    return date.today().isoformat()

def is_common(code):
    return bool(re.fullmatch(r"[1-9]\d{3}", code or ""))

def base_universe():
    stocks, dates = {}, []
    # 上市：行情 + 本益比/淨值比 + 公司產業/資本額
    quotes = get_json("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL")
    bw = {r["Code"]: r for r in get_json("https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL")}
    info = {r["公司代號"]: r for r in get_json("https://openapi.twse.com.tw/v1/opendata/t187ap03_L")}
    for r in quotes:
        code = r.get("Code", "")
        if not is_common(code):
            continue
        px, chg = num(r.get("ClosingPrice")), num(r.get("Change"))
        if not px:
            continue
        dates.append(roc_date(r.get("Date")))
        cap = None
        paid = num((info.get(code) or {}).get("實收資本額"))
        if paid:
            cap = round(px * paid / 10 / 1e8, 1)  # 億
        b = bw.get(code) or {}
        stocks[code] = {"m": "TWSE", "s": code, "n": r.get("Name", ""),
            "i": INDUSTRY.get((info.get(code) or {}).get("產業別", ""), ""),
            "px": px, "chg": round(chg / (px - chg) * 100, 2) if chg is not None and px != chg else 0,
            "v": {"pe": num(b.get("PEratio")), "pb": num(b.get("PBratio")), "cap": cap}}
    # 上櫃
    quotes = get_json("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes")
    per = {r["SecuritiesCompanyCode"]: r for r in get_json("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis")}
    info = {r["SecuritiesCompanyCode"]: r for r in get_json("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O")}
    for r in quotes:
        code = r.get("SecuritiesCompanyCode", "")
        if not is_common(code) or code in stocks:
            continue
        px, chg = num(r.get("Close")), num(r.get("Change"))
        if not px:
            continue
        dates.append(roc_date(r.get("Date")))
        capitals = num(r.get("Capitals"))
        cap = round(px * capitals / 10 / 1e8, 1) if capitals else None
        b = per.get(code) or {}
        stocks[code] = {"m": "TPEX", "s": code, "n": r.get("CompanyName", ""),
            "i": INDUSTRY.get((info.get(code) or {}).get("SecuritiesIndustryCode", ""), ""),
            "px": px, "chg": round(chg / (px - chg) * 100, 2) if chg is not None and px != chg else 0,
            "v": {"pe": num(b.get("PriceEarningRatio")), "pb": num(b.get("PriceBookRatio")), "cap": cap}}
    # 排除處置股
    excluded = 0
    try:
        punish = get_json("https://openapi.twse.com.tw/v1/announcement/punish")
        for r in punish:
            if r.get("Code") in stocks:
                del stocks[r["Code"]]; excluded += 1
    except Exception as e:
        print("punish skip:", e, file=sys.stderr)
    return stocks, max(dates) if dates else date.today().isoformat(), excluded

# ---------- FinMind 分段回補 ----------
def finmind(dataset, code, start):
    url = (f"https://api.finmindtrade.com/api/v4/data?dataset={dataset}"
           f"&data_id={code}&start_date={start}")
    token = os.environ.get("FINMIND_TOKEN", "")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0",
        **({"Authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8")).get("data", [])

def avg(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 2) if xs else None

def fin_metrics(code):
    """回傳一檔的財報/價量/法人指標 dict；失敗丟例外由呼叫端跳過。"""
    start = (date.today() - timedelta(days=365 * 11)).isoformat()
    rows = finmind("TaiwanStockFinancialStatements", code, start)
    by_year = defaultdict(lambda: defaultdict(float))
    quarters = defaultdict(dict)  # (y,q) -> type -> value
    for r in rows:
        y, m, t, v = int(r["date"][:4]), int(r["date"][5:7]), r["type"], num(r.get("value"))
        if v is None:
            continue
        by_year[y][t] += v
        quarters[(y, (m - 1) // 3)][t] = v
    # 只用完整年度（4 季齊），當年度未滿不進年指標
    years = sorted(y for y in by_year if by_year[y].get("Revenue")
                   and sum(1 for (yy, _) in quarters if yy == y) >= 4)
    out = {}
    def yearly(fn):
        return {y: fn(by_year[y]) for y in years}
    gm = yearly(lambda d: d["GrossProfit"] / d["Revenue"] * 100 if d.get("GrossProfit") is not None else None)
    nm = yearly(lambda d: d["IncomeAfterTaxes"] / d["Revenue"] * 100 if d.get("IncomeAfterTaxes") is not None else None)
    eps = yearly(lambda d: d.get("EPS"))
    op = yearly(lambda d: d.get("OperatingIncome"))
    for n in YEARS:
        ys = years[-n:]
        out[f"gm{n}"] = avg([gm.get(y) for y in ys])
        out[f"nm{n}"] = avg([nm.get(y) for y in ys])
        out[f"epsavg{n}"] = avg([eps.get(y) for y in ys])
        ev = [eps[y] for y in ys if eps.get(y) is not None]
        out[f"epsmin{n}"] = round(min(ev), 2) if ev else None
        growth = []
        for y in ys:
            if op.get(y) is not None and op.get(y - 1):
                growth.append((op[y] / abs(op[y - 1]) - (1 if op[y - 1] > 0 else -1)) * 100
                              if op[y - 1] > 0 else None)
        out[f"opg{n}"] = avg(growth)
    # ROE：稅後淨利 / 股東權益（資產負債表最新季）
    try:
        bs = finmind("TaiwanStockBalanceSheet", code, start)
        eq = {}
        for r in bs:
            if r["type"] in ("Equity", "TotalEquity") and num(r.get("value")):
                eq[int(r["date"][:4])] = num(r["value"])
        roe = {y: by_year[y]["IncomeAfterTaxes"] / eq[y] * 100
               for y in years if eq.get(y) and by_year[y].get("IncomeAfterTaxes") is not None}
        for n in YEARS:
            out[f"roe{n}"] = avg([roe.get(y) for y in years[-n:]])
    except Exception:
        pass
    # 本業獲利率（最新季營益率）
    if quarters:
        q = quarters[max(quarters)]
        if q.get("Revenue"):
            out["core_q"] = round((q.get("OperatingIncome") or 0) / q["Revenue"] * 100, 2)
    # 月營收歷史新高
    try:
        rev = finmind("TaiwanStockMonthRevenue", code, start)
        vals = [(r["date"], num(r.get("revenue"))) for r in rev if num(r.get("revenue"))]
        out["revhigh"] = 1 if vals and vals[-1][1] >= max(v for _, v in vals) else 0
    except Exception:
        pass
    # 價量：均量（張）與均線糾結度
    try:
        px = finmind("TaiwanStockPrice", code, (date.today() - timedelta(days=400)).isoformat())
        closes = [num(r.get("close")) for r in px]
        vols = [num(r.get("Trading_Volume")) for r in px]
        pairs = [(c, v) for c, v in zip(closes, vols) if c and v is not None]
        for d in VOL_DAYS:
            seg = [v / 1000 for _, v in pairs[-d:]]
            out[f"vol{d}"] = round(sum(seg) / len(seg)) if seg else None
        if len(pairs) >= 60:
            mas = [sum(c for c, _ in pairs[-d:]) / d for d in (5, 10, 20, 60)]
            out["tangle"] = round((max(mas) - min(mas)) / pairs[-1][0] * 100, 2)
    except Exception:
        pass
    # 三大法人買超（張）
    try:
        inst = finmind("TaiwanStockInstitutionalInvestorsBuySell", code,
                       (date.today() - timedelta(days=120)).isoformat())
        by_day = defaultdict(float)
        for r in inst:
            by_day[r["date"]] += ((num(r.get("buy")) or 0) - (num(r.get("sell")) or 0)) / 1000
        days = [by_day[d] for d in sorted(by_day)]
        for d in INST_DAYS:
            out[f"inst{d}"] = round(sum(days[-d:])) if days else None
    except Exception:
        pass
    return out

def main():
    stocks, data_date, excluded = base_universe()
    state = {}
    if os.path.exists(STATE):
        try:
            state = json.load(open(STATE, encoding="utf-8"))
        except Exception:
            state = {}
    limit = int(os.environ.get("GOLDEN_FIN_LIMIT", "150"))
    # 先補沒資料的，再輪替最舊的
    order = sorted(stocks, key=lambda c: state.get(c, {}).get("at", ""))
    done = 0
    for code in order:
        if done >= limit:
            break
        try:
            metrics = fin_metrics(code)
            state[code] = {"at": datetime.now(timezone.utc).isoformat(), "v": metrics}
            done += 1
            time.sleep(0.2)
        except Exception as e:
            print("fin skip", code, e, file=sys.stderr)
            if "402" in str(e) or "429" in str(e):
                break
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    json.dump(state, open(STATE, "w", encoding="utf-8"), ensure_ascii=False)
    ready = 0
    for code, st in stocks.items():
        fin = state.get(code, {}).get("v")
        if fin:
            st["v"].update(fin)
            ready += 1
    lst = sorted(stocks.values(), key=lambda s: s["s"])
    snap = {"date": data_date,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "universe": {"total": len(lst), "excludedDisposal": excluded,
                     "TWSE": sum(1 for s in lst if s["m"] == "TWSE"),
                     "TPEX": sum(1 for s in lst if s["m"] == "TPEX")},
        "fin": {"ready": ready, "total": len(lst),
                "updated": datetime.now(timezone.utc).isoformat()},
        "depths": {"years": YEARS, "vol": VOL_DAYS, "inst": INST_DAYS},
        "industries": sorted({s["i"] for s in lst if s["i"]}),
        "stocks": lst}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(snap, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"snapshot {data_date} total={len(lst)} fin={ready}/{len(lst)} backfilled={done}")

if __name__ == "__main__":
    main()
