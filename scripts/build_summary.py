"""수집한 원본(docs/data/trade, rent, kapt)으로 페이지용 요약 파일을 만든다.

만드는 파일
- docs/data/complexes.json : 단지 목록 + 면적별 요약(최근 거래, 추정 시세, 전고점, 전세, 전세가율)
- docs/data/detail/{구}.json : 단지별 거래 내역(차트·목록용, 구를 열 때만 받음)
- docs/data/gu_stats.json  : 구별 월간 거래량·평당가 중간값

규칙
- 해제된 거래는 통계에서 뺀다(상세 목록에는 표시용으로 남김).
- 추정 시세 = 같은 단지·면적의 최근 6개월 거래(해제·직거래 제외) 중간값. 2건 미만이면 비움.
- 면적은 전용면적 소수점 버림(예: 84.97 → 84)으로 묶는다.
"""
import glob
import json
import re
import statistics
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from common import ROOT, load_config, write_json
import stations as st_mod
import market as market_mod
import apply_view as apply_mod

KST = timezone(timedelta(hours=9))
DATA = ROOT / "docs" / "data"
PYEONG = 3.305785
EST_MONTHS = 6


def ym_add(ym: int, delta: int) -> int:
    y, m = divmod(ym, 100)
    t = y * 12 + (m - 1) + delta
    return (t // 12) * 100 + t % 12 + 1


def norm_jibun(j: str) -> str:
    j = (j or "").strip().replace(" ", "")
    m = re.match(r"^(산)?0*(\d+)(?:-0*(\d+))?$", j)
    if not m:
        return j
    s = (m.group(1) or "") + m.group(2)
    if m.group(3) and m.group(3) != "0":
        s += "-" + m.group(3)
    return s


def norm_name(n: str) -> str:
    return re.sub(r"[\s()\-·.,]|아파트|apt", "", (n or "").lower())


def load_months(kind: str):
    for f in sorted(glob.glob(str(DATA / kind / "*" / "*.json"))):
        yield json.loads(Path(f).read_text(encoding="utf-8"))


def norm_road(r: str) -> str:
    """'서울특별시 성동구 왕십리로 410' / '왕십리로 410' → '왕십리로410'"""
    m = re.search(r"([가-힣0-9]+(?:로|길))\s*(\d+(?:-\d+)?)", r or "")
    return f"{m.group(1)}{m.group(2)}" if m else ""


def kapt_index():
    path = DATA / "kapt" / "seoul.json"
    if not path.exists():
        return {}, {}, {}, {}
    items = json.loads(path.read_text(encoding="utf-8"))["items"]
    by_jibun, by_name, by_road, by_umd = {}, {}, {}, defaultdict(list)
    for code, v in items.items():
        addr = (v.get("addr") or "").split()
        umd = v.get("umd") or ""
        jibun = ""
        if umd in addr:
            i = addr.index(umd)
            if i + 1 < len(addr):
                jibun = norm_jibun(addr[i + 1])
        if jibun:
            by_jibun.setdefault((v.get("gu"), umd, jibun), (code, v))
        by_name.setdefault((v.get("gu"), umd, norm_name(v.get("name"))), (code, v))
        if norm_road(v.get("road")):
            by_road.setdefault((v.get("gu"), norm_road(v.get("road"))), (code, v))
        by_umd[(v.get("gu"), umd)].append((norm_name(v.get("name")), code, v))
    return by_jibun, by_name, by_road, by_umd


def match_kapt(idx, gu, umd, jibun, name, road):
    """지번 → 도로명 → 이름 일치 → 이름 포함(같은 동 안에서 한 곳만 맞을 때) 순서로 찾는다."""
    by_jibun, by_name, by_road, by_umd = idx
    k = (by_jibun.get((gu, umd, norm_jibun(jibun))) or by_road.get((gu, norm_road(road)))
         or by_name.get((gu, umd, norm_name(name))))
    if k:
        return k
    n = norm_name(name)
    if len(n) >= 3:
        cands = [(c, v) for kn, c, v in by_umd.get((gu, umd), []) if kn and (n in kn or kn in n)]
        if len(cands) == 1:
            return cands[0]
    return None


def main():
    cfg = load_config()
    gu_names = cfg["region"]["gu"]
    now = datetime.now(KST)
    cur_ym = now.year * 100 + now.month
    est_from = ym_add(cur_ym, -(EST_MONTHS - 1))
    y1_from = ym_add(cur_ym, -11)

    apts = {}                      # aptSeq -> [name, umd, jibun, buildYear, road]
    apt_ym = {}                    # aptSeq -> 마지막으로 본 달(최신 정보 우선)
    trades = defaultdict(list)     # aptSeq -> [ymd, area, price, floor, cancelled, direct]
    rents = defaultdict(list)      # aptSeq -> [ymd, area, deposit, monthly]
    gu_month = defaultdict(lambda: defaultdict(list))  # gu -> ym -> [평당가]
    sources = {}

    for d in load_months("trade"):
        sources["trade"] = d["source"]
        ym = int(d["ym"])
        for seq, a in d["apts"].items():
            if ym >= apt_ym.get(seq, 0):
                apts[seq], apt_ym[seq] = a, ym
        for r in d["rows"]:
            seq, day, price, area, floor, cancel, direct = r[:7]
            if not price or not area:
                continue
            ymd = ym * 100 + (day or 1)
            cancelled = 1 if cancel else 0
            registered = 1 if (len(r) > 7 and r[7]) else 0
            trades[seq].append([ymd, area, price, floor, cancelled, direct, registered])
            if not cancelled:
                gu_month[d["region"]][ym].append(price / area * PYEONG)

    for d in load_months("rent"):
        sources["rent"] = d["source"]
        ym = int(d["ym"])
        for seq, a in d["apts"].items():
            if seq not in apts:
                apts[seq], apt_ym[seq] = a, ym
        for r in d["rows"]:
            seq, day, deposit, monthly, area = r[:5]
            if deposit is None or not area:
                continue
            rents[seq].append([ym * 100 + (day or 1), area, deposit, monthly or 0])

    idx = kapt_index()
    geo_path = DATA / "geo.json"   # 한국 PC에서 VWorld 로 한 번 변환해 올린 좌표(aptSeq -> [위도, 경도, 방법])
    geo = json.loads(geo_path.read_text(encoding="utf-8-sig"))["items"] if geo_path.exists() else {}
    stations, st_file = st_mod.load(DATA / "stations")
    todo = []
    matched = 0
    items = []
    detail = defaultdict(dict)
    for seq, (name, umd, jibun, build_year, road) in apts.items():
        gu = seq.split("-")[0]
        k = match_kapt(idx, gu, umd, jibun, name, road)
        kinfo = k[1] if k else {}
        if k:
            matched += 1

        ts = sorted(trades.get(seq, []))
        rs = sorted(rents.get(seq, []))
        buckets = defaultdict(lambda: {"t": [], "r": []})
        for t in ts:
            buckets[int(t[1])]["t"].append(t)
        for r in rs:
            buckets[int(r[1])]["r"].append(r)

        areas = []
        for area, b in sorted(buckets.items()):
            valid = [t for t in b["t"] if not t[4]]
            last = valid[-1] if valid else None
            recent = [t[2] for t in valid if t[0] // 100 >= est_from and not t[5]]
            est = round(statistics.median(recent)) if len(recent) >= 2 else None
            high = max(valid, key=lambda t: t[2]) if valid else None
            jeonse = [r[2] for r in b["r"] if r[3] == 0 and r[0] // 100 >= est_from]
            jeonse_med = round(statistics.median(jeonse)) if jeonse else None
            base = est or (last[2] if last else None)
            ratio = round(jeonse_med / base * 100) if (jeonse_med and base) else None
            areas.append([
                area, len(valid),
                last[0] if last else None, last[2] if last else None,
                est,
                high[2] if high else None, high[0] if high else None,
                jeonse_med, len(jeonse), ratio,
                sum(1 for t in valid if t[0] // 100 >= y1_from),
            ])
        last_ymd = max((t[0] for t in ts if not t[4]), default=None)
        items.append([
            seq, name, gu, umd, build_year,
            kinfo.get("households") or None, kinfo.get("dongs") or None, kinfo.get("topFloor") or None,
            road, last_ymd, areas,
            geo[seq][0] if seq in geo else None, geo[seq][1] if seq in geo else None,
            st_mod.nearest(stations, geo[seq][0], geo[seq][1]) if seq in geo else [],
            # 1년 거래 회전율(%) = 최근 1년 거래 건수 ÷ 세대수 (세대수 모르면 비움)
            round(sum(a[10] for a in areas) / kinfo["households"] * 100, 1) if kinfo.get("households") else None,
        ])
        if seq not in geo:
            gname = gu_names.get(gu, "")
            todo.append([seq,
                         f"서울특별시 {gname} {umd} {jibun}" if (umd and jibun) else "",
                         f"서울특별시 {gname} {road}" if road else ""])
        detail[gu][seq] = {
            "t": [[t[0], t[1], t[2], t[3], t[4], t[5], t[6]] for t in ts],
            "r": [[r[0], r[1], r[2], r[3]] for r in rs],
        }

    updated = now.isoformat(timespec="seconds")
    write_json(DATA / "complexes.json", {
        "updated_at": updated,
        "sources": list(sources.values()) + (["국토교통부 공동주택 단지 정보(K-apt)"] if idx[0] else [])
                   + ([f"{st_mod.SOURCE} ({st_file})"] if st_file else []),
        "note": "가격 단위 만원. 해제 거래 제외. 추정시세=최근 6개월 거래(직거래 제외) 중간값.",
        "cols": ["aptSeq", "name", "gu", "umd", "buildYear", "households", "dongs", "topFloor",
                 "road", "lastDeal", "areas", "lat", "lng", "stations", "turnover"],
        "stationCols": ["name", "lines", "walkMin", "meters"],
        "areaCols": ["area", "deals", "lastDate", "lastPrice", "est", "high", "highDate",
                     "jeonse", "jeonseN", "jeonseRatio", "n12"],
        "items": items,
    })
    for gu, d in detail.items():
        write_json(DATA / "detail" / f"{gu}.json", {
            "updated_at": updated,
            "tCols": ["ymd", "area", "price", "floor", "cancelled", "direct", "registered"],
            "rCols": ["ymd", "area", "deposit", "monthly"],
            "apts": d,
        })
    stats = {}
    for gu, months in gu_month.items():
        stats[gu] = {"name": gu_names.get(gu, gu),
                     "months": [[ym, len(v), round(statistics.median(v))] for ym, v in sorted(months.items())]}
    write_json(DATA / "gu_stats.json", {
        "updated_at": updated,
        "note": "월별 [계약년월, 거래건수, 평당가 중간값(만원/3.3㎡)], 해제 제외",
        "gu": stats,
    })
    # 예산 계산기 기본값(공개 대출 규제값. 금리는 사용자가 직접 입력)
    ld = cfg.get("loan_defaults", {})
    write_json(DATA / "policy.json", {
        "as_of": ld.get("as_of"),
        "ltv_first": ld.get("ltv_first"), "ltv_general": ld.get("ltv_general"),
        "cap_tiers": [[150000, ld.get("cap_15", 0) * 10000], [250000, ld.get("cap_25", 0) * 10000], [None, ld.get("cap_over", 0) * 10000]],
        "dsr": ld.get("dsr"), "stress": ld.get("stress"), "years": ld.get("years"),
        "sources": {"ltv": ld.get("src_ltv"), "cap": ld.get("src_cap"), "dsr": ld.get("src_dsr")},
        "apply_rules": cfg.get("apply_rules", {}),
    })

    # 시장 온도 탭: 월별 지표(서울·구), 예산 구간 계산용 분포
    mk = market_mod.build(trades, rents, cur_ym)
    mk.update({"updated_at": updated, "gu_names": gu_names,
               "note": "해제 거래 제외. 신고가=같은 단지·면적의 이전 최고가 초과(직거래 제외, 2021.12 이후 기록). 최근 1~2개월은 신고 진행 중."})
    write_json(DATA / "market.json", mk)

    # 청약(분양) 공고: 대략 위치·주변 시세 비교를 붙여 페이지용으로
    ap_path = DATA / "apply" / "apply.json"
    if ap_path.exists():
        ap = json.loads(ap_path.read_text(encoding="utf-8"))
        write_json(DATA / "apply_view.json", {"updated_at": ap.get("updated_at"), "source": ap.get("source"),
                                              "regions": ap.get("regions"), "since": ap.get("since"),
                                              "items": apply_mod.build(ap, items, gu_names, now.date())})

    # 좌표가 아직 없는 단지 목록(노트북에서 VWorld 변환 스크립트가 읽음). 공개 정보(주소)만 담는다.
    write_json(DATA / "geo_todo.json", {
        "updated_at": updated,
        "note": "[aptSeq, 지번주소, 도로명주소] - 좌표 변환이 필요한 단지",
        "items": todo,
    })
    print(f"단지 {len(items)}곳, K-apt 연결 {matched}곳, 좌표 {len(items) - len(todo)}곳, 역 {len(stations)}곳"
          f"(역 2km 안 단지 {sum(1 for it in items if it[13])}곳), 구별 상세 {len(detail)}개")


if __name__ == "__main__":
    main()
