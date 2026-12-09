"""한국부동산원 R-ONE: 주간 아파트 매매·전세 가격지수(서울 + 25개 구) 수집.

저장: docs/data/reb_weekly.json
- 표: (주) 매매가격지수 T244183132827305, (주) 전세가격지수 T247713133046872 (R-ONE API 로 확인)
- 분류 코드는 표의 항목 목록에서 '서울' 과 config 의 구 이름으로 찾는다.
- 키는 REB_API_KEY(URL 쿼리에 들어가므로 출력에서 가림). 4xx 는 재시도하지 않고, 네트워크 오류만 1회 재시도.
- 실패한 지역은 이전 값을 유지한다.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

from common import ROOT, load_config, write_json

KST = timezone(timedelta(hours=9))
KEY = os.environ.get("REB_API_KEY", "").strip()
BASE = "https://www.reb.or.kr/r-one/openapi"
OUT = ROOT / "docs" / "data" / "reb_weekly.json"
TABLES = {"sale": "T244183132827305", "jeonse": "T247713133046872",          # 가격지수(구 단위)
          "sale_sd": "T248163133074619", "jeonse_sd": "T245423133086632"}    # 매매·전세 수급동향(서울·권역 단위)
SD_KINDS = {"sale_sd", "jeonse_sd"}
YEARS = 5


def mask(t) -> str:
    t = str(t)
    if KEY:
        for f in {KEY, urllib.parse.quote(KEY, safe="")}:
            t = t.replace(f, "***")
    return t


def get(path, **params):
    q = urllib.parse.urlencode({"KEY": KEY, "Type": "json", **params})
    last = ""
    for attempt in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{BASE}/{path}?{q}", headers={"User-Agent": "seoul-home-collector"}), timeout=60) as r:
                d = json.loads(r.read().decode("utf-8"))
            name = path.replace(".do", "")
            if name not in d:
                res = d.get("RESULT", {})
                raise RuntimeError(f"{res.get('CODE')} {mask(res.get('MESSAGE', ''))[:80]}")
            head, body = d[name][0]["head"], d[name][1]["row"]
            return head, body
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"HTTP {e.code}") from None
        except RuntimeError:
            raise
        except Exception as e:
            last = f"{type(e).__name__}: {mask(e)}"
            time.sleep(5)
    raise RuntimeError(last)


def main() -> int:
    if not KEY:
        print("REB_API_KEY 없음: 부동산원 지수 수집 건너뜀")
        return 0
    gu_names = load_config()["region"]["gu"]          # 코드 → 이름
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    # 주간 지수는 매주 목요일 발표(그 주 월요일 기준). 이미 받은 최신 주가 기대값 이상이면 건너뜀
    now = datetime.now(KST)
    monday = (now - timedelta(days=now.weekday())).date()
    expected = monday if now.weekday() >= 3 else monday - timedelta(days=7)
    up_to_date = bool(old.get("last_week")) and old["last_week"] >= expected.isoformat()
    kinds = [k for k in TABLES if not up_to_date or k not in old.get("series", {})]
    if not kinds:
        print(f"부동산원 지수 이미 최신({old['last_week']}), 다음 발표(목요일) 후 다시 받음")
        return 0
    start = f"{datetime.now(KST).year - YEARS}01"
    out = {"source": "한국부동산원 R-ONE 주간 아파트 가격동향조사((주) 매매·전세가격지수, (주) 매매·전세수급동향)",
           "updated_at": datetime.now(KST).isoformat(timespec="seconds"),
           "series": dict(old.get("series", {})), "gu_region": old.get("gu_region", {})}
    ok = fail = 0
    if not out["gu_region"]:                       # 구 → 권역 대응표(가격지수 표의 분류 경로로 만든다)
        try:
            _, items = get("SttsApiTblItm.do", STATBL_ID=TABLES["sale"], pSize=500)
            for i in items:
                full = str(i.get("ITM_FULLNM", ""))
                for code, nm in gu_names.items():
                    if i.get("ITM_NM") == nm and full.startswith("서울") and full.count(">") >= 2:
                        out["gu_region"][code] = full.split(">")[-2]
        except Exception as e:
            print(f"[건너뜀] 구→권역 대응표: {mask(e)}")
    for kind in kinds:
        tbl = TABLES[kind]
        try:
            _, items = get("SttsApiTblItm.do", STATBL_ID=tbl, pSize=500)
        except Exception as e:
            print(f"[건너뜀] {kind} 분류 목록: {mask(e)}")
            out["series"][kind] = old.get("series", {}).get(kind, {})
            fail += 1
            continue
        cls = {}
        for i in items:
            full = str(i.get("ITM_FULLNM", ""))
            if i.get("ITM_TAG") != "분류" or not full.startswith("서울"):
                continue
            if full == "서울":
                cls["seoul"] = i["ITM_ID"]
            elif kind in SD_KINDS:
                cls[i["ITM_NM"]] = i["ITM_ID"]                    # 강북지역·도심권 등 권역
            for code, nm in gu_names.items():
                if i.get("ITM_NM") == nm and kind not in SD_KINDS:
                    cls[code] = i["ITM_ID"]
                    out["gu_region"][code] = full.split(">")[-2] if full.count(">") >= 2 else ""   # 구 → 권역
        series = {}
        for code, cid in cls.items():
            try:
                _, rows = get("SttsApiTblData.do", STATBL_ID=tbl, DTACYCLE_CD="WK", CLS_ID=cid, START_WRTTIME=start, pSize=1000)
                series[code] = [[r["WRTTIME_DESC"], round(float(r["DTA_VAL"]), 3)] for r in sorted(rows, key=lambda r: r["WRTTIME_IDTFR_ID"]) if r.get("DTA_VAL") is not None]
                ok += 1
            except Exception as e:
                fail += 1
                print(f"[건너뜀] {kind} {code}: {mask(e)}")
                if code in old.get("series", {}).get(kind, {}):
                    series[code] = old["series"][kind][code]
            time.sleep(0.3)
        out["series"][kind] = series
        missing = [] if kind in SD_KINDS else [c for c in list(gu_names) + ["seoul"] if c not in cls]
        if missing:
            print(f"{kind}: 분류 코드를 못 찾은 지역 {missing}")
    if not ok:
        print("하나도 받지 못해 기존 파일 유지")
        return 0
    last = max((s[-1][0] for k in ("sale", "jeonse") for s in out["series"].get(k, {}).values() if s), default=None)
    out["last_week"] = last
    write_json(OUT, out)
    print(f"부동산원 주간 지수: 성공 {ok}, 실패 {fail}, 최신 주 {last}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
