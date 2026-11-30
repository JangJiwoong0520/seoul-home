"""국토교통부 아파트 매매·전월세 실거래가 수집.

저장 위치: docs/data/{trade|rent}/{구코드}/{YYYYMM}.json  (공개 데이터만)
- 매번: 최근 refresh_months 개월을 다시 받는다(신고 지연·해제 반영).
- 그다음: 파일이 없는 과거 달을 최근 달부터 거꾸로, 호출 예산 안에서 채운다.
- 한 달이 실패하면 기존 파일을 그대로 두고 다음 실행 때 다시 받는다.
"""
import sys
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

from common import KEY, ROOT, QuotaExceeded, call, load_config, mask, write_json

KST = timezone(timedelta(hours=9))
BASE = "https://apis.data.go.kr/1613000"
DATA = ROOT / "docs" / "data"

SOURCES = {
    "trade": {
        "url": f"{BASE}/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev",
        "source": "국토교통부 아파트 매매 실거래가 상세 자료(공공데이터포털)",
        "cols": ["aptSeq", "day", "price", "area", "floor", "cancelDay", "direct", "rgstDate", "dong"],
    },
    "rent": {
        "url": f"{BASE}/RTMSDataSvcAptRent/getRTMSDataSvcAptRent",
        "source": "국토교통부 아파트 전월세 실거래가 자료(공공데이터포털)",
        "cols": ["aptSeq", "day", "deposit", "monthly", "area", "floor", "contractType", "renewRight",
                 "preDeposit", "preMonthly", "term"],
    },
}
# 단지 정보(파일마다 한 번만): aptSeq -> [단지명, 법정동, 지번, 건축년도, 도로명]
APT_COLS = ["name", "umd", "jibun", "buildYear", "road"]

OK_CODES = {"000", "00"}
QUOTA_CODES = {"22"}  # LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS


def num(v, f=int):
    v = (v or "").replace(",", "").strip()
    if not v:
        return None
    try:
        return f(v)
    except ValueError:
        return None


def parse_page(xml: str):
    root = ET.fromstring(xml)
    code = (root.findtext(".//resultCode") or root.findtext(".//returnReasonCode") or "").strip()
    if code in QUOTA_CODES:
        raise QuotaExceeded(code)
    if code not in OK_CODES:
        msg = root.findtext(".//resultMsg") or root.findtext(".//errMsg") or ""
        raise RuntimeError(f"resultCode={code} {msg}")
    total = num(root.findtext(".//totalCount")) or 0
    items = [{c.tag: (c.text or "").strip() for c in it} for it in root.findall(".//item")]
    return total, items


def to_row(kind: str, it: dict):
    seq = it.get("aptSeq") or f"{it.get('sggCd')}-{it.get('aptNm')}"
    if kind == "trade":
        road = it.get("roadNm", "")
        if road and num(it.get("roadNmBonbun")):
            road += f" {num(it.get('roadNmBonbun'))}"
            if num(it.get("roadNmBubun")):
                road += f"-{num(it.get('roadNmBubun'))}"
        cancel = it.get("cdealDay", "") if it.get("cdealType", "").strip() else ""
        if it.get("cdealType", "").strip() and not cancel:
            cancel = "Y"
        row = [seq, num(it.get("dealDay")), num(it.get("dealAmount")), num(it.get("excluUseAr"), float),
               num(it.get("floor")), cancel, 1 if it.get("dealingGbn") == "직거래" else 0,
               it.get("rgstDate", ""), it.get("aptDong", "")]
    else:
        road = it.get("roadnm", "")
        row = [seq, num(it.get("dealDay")), num(it.get("deposit")), num(it.get("monthlyRent")) or 0,
               num(it.get("excluUseAr"), float), num(it.get("floor")), it.get("contractType", ""),
               it.get("useRRRight", ""), num(it.get("preDeposit")), num(it.get("preMonthlyRent")),
               it.get("contractTerm", "")]
    apt = [it.get("aptNm", ""), it.get("umdNm", ""), it.get("jibun", ""), num(it.get("buildYear")), road]
    return seq, row, apt


class Budget:
    def __init__(self, n):
        self.left = n
        self.used = 0

    def take(self):
        if self.left <= 0:
            raise QuotaExceeded("budget")
        self.left -= 1
        self.used += 1


def fetch_month(kind: str, gu: str, ym: str, rows_per_page: int, budget: Budget):
    rows, apts, page, total = [], {}, 1, None
    while True:
        budget.take()
        xml = call(SOURCES[kind]["url"], {"LAWD_CD": gu, "DEAL_YMD": ym, "pageNo": page,
                                         "numOfRows": rows_per_page})
        total, items = parse_page(xml)
        for it in items:
            seq, row, apt = to_row(kind, it)
            rows.append(row)
            apts.setdefault(seq, apt)
        if not items or page * rows_per_page >= total:
            break
        page += 1
        time.sleep(0.2)
    if total is not None and len(rows) < total:
        raise RuntimeError(f"건수 불일치 {len(rows)}/{total}")
    return {
        "source": SOURCES[kind]["source"],
        "region": gu, "ym": ym,
        "fetched_at": datetime.now(KST).isoformat(timespec="seconds"),
        "count": len(rows),
        "cols": SOURCES[kind]["cols"], "rows": rows,
        "aptCols": APT_COLS, "apts": apts,
    }


def months_back(n: int, now: datetime):
    y, m = now.year, now.month
    out = []
    for _ in range(n):
        out.append(f"{y}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return out


def main() -> int:
    if not KEY:
        print("DATA_GO_KR_API_KEY 가 비어 있습니다.")
        return 1
    cfg = load_config()
    gus = list(cfg["region"]["gu"].keys())
    c = cfg["collect"]
    now = datetime.now(KST)
    history = {"trade": c["trade_history_months"], "rent": c["rent_history_months"]}
    summary = {}
    for kind in ("trade", "rent"):
        budget = Budget(c["call_budget_per_api"])
        all_months = months_back(history[kind], now)
        refresh = set(all_months[: c["refresh_months"]])
        jobs = [(gu, ym) for ym in all_months for gu in gus
                if ym in refresh or not (DATA / kind / gu / f"{ym}.json").exists()]
        done = failed = streak = 0
        stopped = ""
        for gu, ym in jobs:
            try:
                data = fetch_month(kind, gu, ym, c["rows_per_page"], budget)
                write_json(DATA / kind / gu / f"{ym}.json", data)
                done += 1
                streak = 0
            except QuotaExceeded as e:
                stopped = f"호출 한도 도달({e})"
                break
            except Exception as e:
                failed += 1
                streak += 1
                print(f"[건너뜀] {kind} {gu} {ym}: " + mask(e).replace("\n", " ")[:200])
                if streak >= 5:
                    stopped = "연속 5회 실패로 중단(서버 장애 또는 키 문제)"
                    break
            time.sleep(0.2)
        remaining = sum(1 for ym in all_months for gu in gus
                        if not (DATA / kind / gu / f"{ym}.json").exists())
        summary[kind] = {"done": done, "failed": failed, "calls": budget.used,
                         "missing_months": remaining, "stopped": stopped}
        print(f"{kind}: 성공 {done}, 실패 {failed}, 호출 {budget.used}, 남은 달 {remaining} {stopped}")

    write_json(DATA / "meta_deals.json", {
        "updated_at": now.isoformat(timespec="seconds"),
        "sources": {k: v["source"] for k, v in SOURCES.items()},
        "last_run": summary,
    })
    # 하나도 못 받았으면 실패로 표시(알림용). 일부 실패는 정상 종료.
    return 0 if any(s["done"] for s in summary.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
