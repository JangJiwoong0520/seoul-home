"""K-apt 공동주택 단지 정보 수집(세대수·동수·최고층·사용승인일 등).

저장 위치: docs/data/kapt/seoul.json
- 단지 목록은 매번 다시 받는다(구당 1~2회).
- 단지 기본정보는 아직 없는 단지만 받는다(호출 예산 안에서). 다음 실행 때 이어서 채운다.
"""
import json
import sys
import time
from datetime import datetime, timedelta, timezone

from common import KEY, ROOT, QuotaExceeded, call, load_config, mask, write_json

KST = timezone(timedelta(hours=9))
BASE = "https://apis.data.go.kr/1613000"
OUT = ROOT / "docs" / "data" / "kapt" / "seoul.json"
SOURCE = "국토교통부 공동주택 단지 목록·기본 정보(공공데이터포털, K-apt)"
BASIS_BUDGET = 4000  # 기본정보 개발계정 하루 5,000회 중 여유
FIELDS = {  # 저장할 기본정보 필드 → 짧은 이름
    "kaptAddr": "addr", "doroJuso": "road", "kaptdaCnt": "households", "kaptDongCnt": "dongs",
    "kaptTopFloor": "topFloor", "kaptUsedate": "useDate", "codeHeatNm": "heat", "codeHallNm": "hall",
    "kaptBcompany": "builder", "kaptMparea60": "m60", "kaptMparea85": "m85", "kaptMparea135": "m135",
    "kaptMparea136": "m136", "codeSaleNm": "sale",
}


def get_json(path, params):
    body = call(f"{BASE}/{path}", params)
    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        raise RuntimeError("JSON 아님: " + mask(body[:150]).replace("\n", " ")) from None
    if "OpenAPI_ServiceResponse" in data:
        h = data["OpenAPI_ServiceResponse"].get("cmmMsgHeader", {})
        if str(h.get("returnReasonCode")) == "22":
            raise QuotaExceeded("22")
        raise RuntimeError(f"{h.get('returnReasonCode')} {h.get('errMsg')}")
    resp = data.get("response", {})
    code = str(resp.get("header", {}).get("resultCode", ""))
    if code not in ("00", "000"):
        raise RuntimeError(f"resultCode={code} {resp.get('header', {}).get('resultMsg')}")
    return resp.get("body", {})


def main() -> int:
    if not KEY:
        print("DATA_GO_KR_API_KEY 가 비어 있습니다.")
        return 1
    cfg = load_config()
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"items": {}}
    items = old.get("items", {})

    # 1) 단지 목록
    listed = {}
    list_fail = 0
    for gu in cfg["region"]["gu"]:
        page = 1
        try:
            while True:
                body = get_json("AptListService4/getSigunguAptList4",
                                {"sigunguCode": gu, "pageNo": page, "numOfRows": 1000})
                rows = body.get("items") or []
                for r in rows:
                    listed[r["kaptCode"]] = {"name": r.get("kaptName"), "bjd": r.get("bjdCode"),
                                             "gu": gu, "umd": r.get("as3") or r.get("as4") or ""}
                if not rows or page * 1000 >= int(body.get("totalCount") or 0):
                    break
                page += 1
        except Exception as e:
            list_fail += 1
            print(f"[건너뜀] 목록 {gu}: {mask(e)}")
        time.sleep(0.2)
    print(f"단지 목록: {len(listed)}곳, 실패 구 {list_fail}")
    for code, info in listed.items():
        items.setdefault(code, {}).update(info)

    # 2) 기본정보(없는 것만)
    todo = [c for c, v in items.items() if "households" not in v]
    done = failed = streak = 0
    for code in todo[:BASIS_BUDGET]:
        try:
            try:
                body = get_json("AptBasisInfoServiceV5/getAphusBassInfoV5", {"kaptCode": code})
            except RuntimeError as e:
                if not str(e).startswith("04"):
                    raise
                time.sleep(10)  # 서버 일시 오류(04)는 10초 쉬고 한 번만 다시
                body = get_json("AptBasisInfoServiceV5/getAphusBassInfoV5", {"kaptCode": code})
            it = body.get("item") or {}
            for src, dst in FIELDS.items():
                v = it.get(src)
                if isinstance(v, float) and v.is_integer():
                    v = int(v)
                items[code][dst] = v.strip() if isinstance(v, str) else v
            done += 1
            streak = 0
        except QuotaExceeded:
            print("호출 한도 도달, 다음 실행 때 이어서 받음")
            break
        except Exception as e:
            failed += 1
            streak += 1
            print(f"[건너뜀] 기본정보 {code}: {mask(e)}")
            if streak >= 5:
                print("연속 5회 실패로 중단")
                break
        time.sleep(0.5)  # 너무 빠르면 서버 오류(04)가 나서 천천히
    left = sum(1 for v in items.values() if "households" not in v)
    print(f"기본정보: 성공 {done}, 실패 {failed}, 남은 단지 {left}")

    write_json(OUT, {"source": SOURCE, "updated_at": datetime.now(KST).isoformat(timespec="seconds"),
                     "items": items})
    return 0


if __name__ == "__main__":
    sys.exit(main())
