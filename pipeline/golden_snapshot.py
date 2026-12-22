#!/usr/bin/env python3
"""黃金選股快照管線（原 golden-screener，2026-12-22 併入 tech-analysis-app）。

每日盤後抓證交所／櫃買公開資料產生全市場快照，FinMind 財報與價量法人
以 state 檔分段回補（每輪 GOLDEN_FIN_LIMIT 檔，跑完自動輪替更新）。
輸出 docs/data/snapshot.json；workflow 再發布到 ai-company-releases
（公開）供 App 下載，tech repo 切私有也不受影響。
只用標準函式庫。FINMIND_TOKEN 可選，有 token 額度較高。

額度是真正的瓶頸：FinMind 未登入 300 次/小時、免費 token 600 次/小時，
免費版不能一次抓全市場。舊版每檔打 5 個 dataset，每輪約 60 檔就撞
402，之後幾輪看起來像停住。現在主回補每檔只打 3 個（財報／價量／
法人；ROE 由 EPS 與每股淨值推算、月營收新高延後到主回補完成後），
並以 GOLDEN_FIN_REQUESTS 做每輪請求預算（預設未登入 285、有 token
570，留一點餘裕），平行抓取、中途 checkpoint 存檔，撞額度也先把
已完成的部分發布，不再整輪白跑。
"""
import json, os, re, sys, threading, time, urllib.error, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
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
class QuotaExceeded(Exception):
    """FinMind 額度用完（402/429）或本輪請求預算用完：停抓、先發布。"""

class RequestBudget:
    """每輪 FinMind 請求預算，平行抓取時以 lock 計數，重試也算次數。"""
    def __init__(self, limit):
        self.limit = max(0, int(limit))
        self.used = 0
        self.lock = threading.Lock()
    def acquire(self):
        with self.lock:
            if self.used >= self.limit:
                raise QuotaExceeded(f"request budget {self.limit} used up")
            self.used += 1

BUDGET = None  # main() 設定；None 時不設限（單元測試直接呼叫用）

def finmind(dataset, code, start):
    url = (f"https://api.finmindtrade.com/api/v4/data?dataset={dataset}"
           f"&data_id={code}&start_date={start}")
    token = os.environ.get("FINMIND_TOKEN", "")
    last = None
    for attempt in range(3):
        if BUDGET is not None:
            BUDGET.acquire()
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0",
            **({"Authorization": f"Bearer {token}"} if token else {})})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8")).get("data", [])
        except urllib.error.HTTPError as e:
            if e.code in (402, 429):
                raise QuotaExceeded(f"FinMind HTTP {e.code} {dataset} {code}") from e
            last = e
            if e.code < 500:
                raise
        except Exception as e:  # 網路暫時失敗才重試
            last = e
        time.sleep(1.5 * (attempt + 1))
    raise last

def avg(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 2) if xs else None

def core_metrics(code, px=None, pb=None):
    """財報指標（1 次 FinMind 請求）：毛利/營益成長/純益/EPS/本業/ROE。

    ROE 不再另打資產負債表：每股淨值 = 股價 / 淨值比，
    ROE ≈ 平均 EPS / 每股淨值。條件只比 roe 短年期 vs 長年期，
    同一分母下與 EPS 比較等價，省下 1 次請求。
    """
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
    # ROE（推算，見 docstring）：平均 EPS / 每股淨值
    bvps = px / pb if px and pb and pb > 0 else None
    for n in YEARS:
        e = out.get(f"epsavg{n}")
        out[f"roe{n}"] = round(e / bvps * 100, 2) if e is not None and bvps else None
    # 本業獲利率（最新季營益率）
    if quarters:
        q = quarters[max(quarters)]
        if q.get("Revenue"):
            out["core_q"] = round((q.get("OperatingIncome") or 0) / q["Revenue"] * 100, 2)
    return out

def price_metrics(code):
    """價量指標（1 次請求）：均量（張）與均線糾結度。失敗丟例外。"""
    rows = finmind("TaiwanStockPrice", code, (date.today() - timedelta(days=400)).isoformat())
    pairs = [(num(r.get("close")), num(r.get("Trading_Volume"))) for r in rows]
    pairs = [(c, v) for c, v in pairs if c and v is not None]
    out = {}
    for d in VOL_DAYS:
        seg = [v / 1000 for _, v in pairs[-d:]]
        out[f"vol{d}"] = round(sum(seg) / len(seg)) if seg else None
    out["tangle"] = None
    if len(pairs) >= 60:
        mas = [sum(c for c, _ in pairs[-d:]) / d for d in (5, 10, 20, 60)]
        out["tangle"] = round((max(mas) - min(mas)) / pairs[-1][0] * 100, 2)
    return out

def inst_metrics(code):
    """三大法人買超（張，1 次請求）。失敗丟例外。"""
    rows = finmind("TaiwanStockInstitutionalInvestorsBuySell", code,
                   (date.today() - timedelta(days=120)).isoformat())
    by_day = defaultdict(float)
    for r in rows:
        by_day[r["date"]] += ((num(r.get("buy")) or 0) - (num(r.get("sell")) or 0)) / 1000
    days = [by_day[d] for d in sorted(by_day)]
    return {f"inst{d}": (round(sum(days[-d:])) if days else None) for d in INST_DAYS}

def rev_metrics(code):
    """月營收歷史新高（1 次請求）。主回補完成後才補，不擋篩選主體。"""
    start = (date.today() - timedelta(days=365 * 11)).isoformat()
    rows = finmind("TaiwanStockMonthRevenue", code, start)
    vals = [(r["date"], num(r.get("revenue"))) for r in rows if num(r.get("revenue"))]
    return {"revhigh": 1 if vals and vals[-1][1] >= max(v for _, v in vals) else 0}

# 主回補三段（每檔 3 次請求）；rev 是延後段
MAIN_PARTS = ("core", "price", "inst")
ALL_PARTS = MAIN_PARTS + ("rev",)

def parts_of(entry):
    """已完成的段；舊 state 沒有 parts 欄位，用指標鍵推斷。"""
    if not entry:
        return set()
    if entry.get("parts"):
        return set(entry["parts"])
    v = entry.get("v") or {}
    parts = set()
    if any(k.startswith(("gm", "epsmin")) for k in v):
        parts.add("core")
    if "vol60" in v:
        parts.add("price")
    if "inst20" in v:
        parts.add("inst")
    if "revhigh" in v:
        parts.add("rev")
    return parts

def fetch_parts(code, stock, needed):
    """抓一檔缺的段；回傳 (指標, 完成段, 錯誤訊息)。額度用完時
    已完成的段照樣回傳，讓呼叫端先存檔發布，不整檔白做。"""
    out, done, errors = {}, [], []
    for part in needed:
        try:
            if part == "core":
                out.update(core_metrics(code, stock.get("px"), (stock.get("v") or {}).get("pb")))
            elif part == "price":
                out.update(price_metrics(code))
            elif part == "inst":
                out.update(inst_metrics(code))
            elif part == "rev":
                out.update(rev_metrics(code))
            done.append(part)
        except QuotaExceeded as e:
            errors.append(str(e))
            break
        except Exception as e:
            errors.append(f"{part}: {e}")
    return out, done, errors

def save_state(state):
    """原子存檔：寫 tmp 再 replace，中途被砍也不會留下壞掉的 state。"""
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE)

def write_snapshot(stocks, data_date, excluded, state, extra=None):
    """把 state 合併進快照並原子寫出；ready 只算主回補三段齊全的檔數。"""
    ready = 0
    for code, st in stocks.items():
        entry = state.get(code) or {}
        fin = entry.get("v")
        if fin:
            st["v"].update(fin)
        if set(MAIN_PARTS) <= parts_of(entry):
            ready += 1
    lst = sorted(stocks.values(), key=lambda s: s["s"])
    fin_info = {"ready": ready, "total": len(lst),
                "updated": datetime.now(timezone.utc).isoformat()}
    if extra:
        fin_info.update(extra)
    snap = {"date": data_date,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "universe": {"total": len(lst), "excludedDisposal": excluded,
                     "TWSE": sum(1 for s in lst if s["m"] == "TWSE"),
                     "TPEX": sum(1 for s in lst if s["m"] == "TPEX")},
        "fin": fin_info,
        "depths": {"years": YEARS, "vol": VOL_DAYS, "inst": INST_DAYS},
        "industries": sorted({s["i"] for s in lst if s["i"]}),
        "stocks": lst}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(snap, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, OUT)
    return ready, len(lst)

def fallback_universe():
    """證交所/櫃買暫時抓不到時，用上一份快照當股票池繼續回補，
    不要整輪失敗、進度停住。"""
    try:
        snap = json.load(open(OUT, encoding="utf-8"))
        stocks = {s["s"]: s for s in snap["stocks"]}
        if stocks:
            print("base universe fallback: previous snapshot", file=sys.stderr)
            return stocks, snap.get("date") or date.today().isoformat(), \
                (snap.get("universe") or {}).get("excludedDisposal", 0)
    except Exception:
        pass
    return None

def main():
    global BUDGET
    try:
        stocks, data_date, excluded = base_universe()
    except Exception as e:
        print("base universe failed:", e, file=sys.stderr)
        fb = fallback_universe()
        if fb is None:
            raise
        stocks, data_date, excluded = fb
    state = {}
    if os.path.exists(STATE):
        try:
            state = json.load(open(STATE, encoding="utf-8"))
        except Exception:
            state = {}
    limit = int(os.environ.get("GOLDEN_FIN_LIMIT", "220"))
    workers = max(1, int(os.environ.get("GOLDEN_WORKERS", "4")))
    time_budget = int(os.environ.get("GOLDEN_TIME_BUDGET_SEC", "720"))
    token = os.environ.get("FINMIND_TOKEN", "")
    # 額度：未登入 300/小時、免費 token 600/小時；每輪預算留餘裕，
    # 撞牆前自己停並發布，不要靠 402 才發現。
    budget_limit = int(os.environ.get(
        "GOLDEN_FIN_REQUESTS", "570" if token else "285"))
    BUDGET = RequestBudget(budget_limit)
    print(f"finmind token={'yes' if token else 'no'} budget={budget_limit} "
          f"limit={limit} workers={workers}")

    def needed_parts(code):
        parts = parts_of(state.get(code))
        missing_main = [p for p in MAIN_PARTS if p not in parts]
        if missing_main:
            return missing_main
        if "rev" not in parts:
            return ["rev"]
        return list(ALL_PARTS)  # 全齊：輪替刷新最舊的

    def rank(code):
        parts = parts_of(state.get(code))
        if not set(MAIN_PARTS) <= parts:
            tier = 0       # 先補主回補缺的
        elif "rev" not in parts:
            tier = 1       # 再補月營收新高
        else:
            tier = 2       # 最後輪替刷新
        return (tier, (state.get(code) or {}).get("at", ""))

    # 預選本輪批次：檔數與請求預算都先算好，平行抓取不會超額亂打
    batch, est = [], 0
    for code in sorted(stocks, key=rank):
        if len(batch) >= limit:
            break
        need = needed_parts(code)
        if batch and est + len(need) > budget_limit:
            break
        batch.append((code, need))
        est += len(need)

    deadline = time.monotonic() + time_budget
    done = quota_hit = 0
    wave = workers * 4
    for i in range(0, len(batch), wave):
        if i and time.monotonic() > deadline:
            print("time budget reached, stop and publish", file=sys.stderr)
            break
        chunk = batch[i:i + wave]
        with ThreadPoolExecutor(max_workers=workers) as pool:
            results = list(pool.map(
                lambda item: (item[0],) + fetch_parts(item[0], stocks[item[0]], item[1]),
                chunk))
        for code, metrics, parts_done, errors in results:
            for err in errors:
                print("fin skip", code, err, file=sys.stderr)
                if "402" in err or "429" in err or "budget" in err:
                    quota_hit += 1
            if not parts_done:
                continue
            entry = state.get(code) or {}
            merged = dict(entry.get("v") or {})
            merged.update(metrics)
            state[code] = {
                "at": datetime.now(timezone.utc).isoformat(),
                "parts": sorted(parts_of(entry) | set(parts_done)),
                "v": merged,
            }
            done += 1
        # 每波 checkpoint：被砍/逾時也保住已完成進度
        save_state(state)
        write_snapshot(stocks, data_date, excluded, state,
                       {"requests": BUDGET.used, "budget": budget_limit,
                        "backfilled": done})
        if quota_hit:
            print("quota reached, stop and publish", file=sys.stderr)
            break
    save_state(state)
    ready, total = write_snapshot(
        stocks, data_date, excluded, state,
        {"requests": BUDGET.used, "budget": budget_limit, "backfilled": done})
    print(f"snapshot {data_date} total={total} fin={ready}/{total} "
          f"backfilled={done} requests={BUDGET.used}/{budget_limit}")

if __name__ == "__main__":
    main()
