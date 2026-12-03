"""'시장 온도' 탭용 지표 계산 (이미 받은 실거래·전월세·단지 데이터만 사용).

만드는 값 (월 단위, 서울 전체 + 구별)
- vol      : 거래량(해제 제외)
- nh, nhb  : 신고가 건수 / 비교 가능한 거래 수 → 신고가 비율 = nh/nhb
             (같은 단지·면적의 이전 최고가를 넘은 거래. 직거래 제외. 데이터 시작 2021.12 이후 기록 기준)
- py       : 평당가 중간값(만원/3.3㎡)
- jr       : 전세가율(전세 평당가 중간값 ÷ 매매 평당가 중간값, %) — 전월세 데이터 기간만
예산 구간 계산용 (서울 전체, 면적 구분 × 0.5억 구간)
- band     : 그달 거래 건수
- afford   : 그달 기준 '추정 시세'(최근 6개월 거래 중간값, 2건 이상) 단지·면적 수
"""
import statistics
from collections import defaultdict

PY = 3.305785
CATS = ["s", "59", "7x", "84", "l"]          # app.js 의 면적 구분과 같아야 함
BUCKET = 5000                                # 0.5억(만원)
MAXB = 100                                   # 50억 이상은 한 구간


def area_cat(a: float) -> int:
    a = int(a)
    if a <= 55: return 0
    if a <= 65: return 1
    if a <= 79: return 2
    if a <= 89: return 3
    return 4


def ym_add(ym: int, n: int) -> int:
    y, m = divmod(ym, 100)
    t = y * 12 + (m - 1) + n
    return (t // 12) * 100 + t % 12 + 1


def build(trades: dict, rents: dict, cur_ym: int) -> dict:
    """trades: aptSeq -> [[ymd, area, price, floor, cancelled, direct, registered], ...]
       rents : aptSeq -> [[ymd, area, deposit, monthly], ...]"""
    first = min((t[0] // 100 for ts in trades.values() for t in ts), default=cur_ym)
    months = []
    m = first
    while m <= cur_ym:
        months.append(m); m = ym_add(m, 1)
    idx = {m: i for i, m in enumerate(months)}
    n = len(months)

    def blank():
        return {"vol": [0] * n, "nh": [0] * n, "nhb": [0] * n, "py": [None] * n, "jr": [None] * n}
    seoul, gu = blank(), defaultdict(blank)
    py_s, py_g = defaultdict(list), defaultdict(lambda: defaultdict(list))
    band = defaultdict(int)

    for seq, ts in trades.items():
        g = seq.split("-")[0]
        best = {}                                   # 면적 → 지금까지 최고가
        for t in sorted(ts):
            ymd, area, price, floor, cancelled, direct = t[:6]
            if cancelled:
                continue
            ym = ymd // 100
            i = idx.get(ym)
            if i is None:
                continue
            a = int(area)
            for d in (seoul, gu[g]):
                d["vol"][i] += 1
            p = price / (area) * PY
            py_s[i].append(p); py_g[g][i].append(p)
            band[(i, area_cat(area), min(price // BUCKET, MAXB))] += 1
            if not direct:
                if a in best:
                    for d in (seoul, gu[g]):
                        d["nhb"][i] += 1
                        if price > best[a]:
                            d["nh"][i] += 1
                best[a] = max(best.get(a, 0), price)

    jy_s, jy_g = defaultdict(list), defaultdict(lambda: defaultdict(list))
    for seq, rs in rents.items():
        g = seq.split("-")[0]
        for ymd, area, dep, monthly in rs:
            if monthly or not dep or not area:
                continue
            i = idx.get(ymd // 100)
            if i is None:
                continue
            v = dep / area * PY
            jy_s[i].append(v); jy_g[g][i].append(v)

    def fill(d, pys, jys):
        for i in range(n):
            if len(pys.get(i, [])) >= 5:
                d["py"][i] = round(statistics.median(pys[i]))
                if len(jys.get(i, [])) >= 5:
                    d["jr"][i] = round(statistics.median(jys[i]) / d["py"][i] * 100, 1)
    fill(seoul, py_s, jy_s)
    for g, d in gu.items():
        fill(d, py_g[g], jy_g[g])

    # 그달 기준 '추정 시세' 분포: 같은 단지·면적의 최근 6개월(그달 포함) 거래(직거래 제외) 2건 이상 중간값
    afford = defaultdict(int)
    for seq, ts in trades.items():
        by_area = defaultdict(list)
        for t in ts:
            if not t[4] and not t[5]:
                by_area[int(t[1])].append((t[0] // 100, t[2]))
        for a, lst in by_area.items():
            lst.sort()
            for i, m in enumerate(months):
                lo = ym_add(m, -5)
                win = [p for ym, p in lst if lo <= ym <= m]
                if len(win) >= 2:
                    afford[(i, area_cat(a), min(int(statistics.median(win)) // BUCKET, MAXB))] += 1

    return {
        "months": [f"{m // 100}-{m % 100:02d}" for m in months],
        "seoul": seoul,
        "gu": dict(gu),
        "cats": CATS, "bucket": BUCKET,
        "band": [[i, c, b, v] for (i, c, b), v in sorted(band.items())],
        "afford": [[i, c, b, v] for (i, c, b), v in sorted(afford.items())],
    }
