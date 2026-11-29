"""data.go.kr API 점검용 스크립트 (임시).

각 API를 1번씩만 호출해서 응답 형식(결과코드, 전체 건수, 필드 이름, 첫 건 예시)을 출력한다.
- 인증키는 환경변수 DATA_GO_KR_API_KEY 에서만 읽는다.
- 요청 URL은 절대 출력하지 않는다(키가 쿼리에 들어가므로).
- 출력하는 모든 문자열에서 키를 가린다(원문, URL 인코딩 형태 모두).
- 재시도하지 않는다.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

KEY = os.environ.get("DATA_GO_KR_API_KEY", "").strip()
BASE = "https://apis.data.go.kr/1613000"
TEST_GU = "11680"  # 강남구
TEST_YMD = "202610"


def mask(text: str) -> str:
    text = str(text)
    if KEY:
        for form in {KEY, urllib.parse.quote(KEY, safe=""), urllib.parse.quote_plus(KEY)}:
            text = text.replace(form, "***")
    return text


def call(path: str, params: dict) -> tuple[int, str]:
    query = urllib.parse.urlencode({"serviceKey": KEY, **params})
    req = urllib.request.Request(f"{BASE}/{path}?{query}", headers={"User-Agent": "seoul-home-check"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return res.status, res.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="replace")
    except Exception as e:  # 네트워크 오류: 메시지만, 키 가림
        return 0, f"{type(e).__name__}: {mask(e)}"


def show_xml(body: str) -> dict | None:
    root = ET.fromstring(body)
    code = root.findtext(".//resultCode") or root.findtext(".//returnReasonCode")
    msg = root.findtext(".//resultMsg") or root.findtext(".//returnAuthMsg") or root.findtext(".//errMsg")
    print(f"  resultCode={code} resultMsg={msg} totalCount={root.findtext('.//totalCount')}")
    items = root.findall(".//item")
    print(f"  이번 페이지 건수={len(items)}")
    if items:
        first = {c.tag: (c.text or "").strip() for c in items[0]}
        print("  필드:", ", ".join(first))
        print("  첫 건:", json.dumps(first, ensure_ascii=False))
        return first
    return None


def show_json(body: str) -> dict | None:
    data = json.loads(body)
    resp = data.get("response", data)
    header = resp.get("header", {})
    body_ = resp.get("body", {})
    print(f"  resultCode={header.get('resultCode')} resultMsg={header.get('resultMsg')} totalCount={body_.get('totalCount')}")
    items = body_.get("items") or body_.get("item")
    if isinstance(items, dict):
        items = items.get("item", items)
    if isinstance(items, dict):
        items = [items]
    items = items or []
    print(f"  이번 페이지 건수={len(items)}")
    if items:
        print("  필드:", ", ".join(items[0]))
        print("  첫 건:", json.dumps(items[0], ensure_ascii=False))
        return items[0]
    return None


def check(name: str, path: str, params: dict) -> dict | None:
    print(f"\n=== {name}")
    status, body = call(path, params)
    print(f"  HTTP {status}")
    print("  원문 앞부분:", mask(body[:600]).replace("\n", " "))
    if status != 200:
        print("  응답 앞부분:", mask(body[:300]).replace("\n", " "))
        return None
    try:
        if body.lstrip().startswith("<"):
            return show_xml(body)
        return show_json(body)
    except Exception as e:
        print(f"  파싱 실패: {type(e).__name__}; 응답 앞부분:", mask(body[:300]).replace("\n", " "))
        return None


def main() -> int:
    if not KEY:
        print("DATA_GO_KR_API_KEY 가 비어 있습니다. 저장소 Secret 등록을 확인하세요.")
        return 1
    ok = 0
    if check("아파트 매매 실거래가 상세", "RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev",
             {"LAWD_CD": TEST_GU, "DEAL_YMD": TEST_YMD, "pageNo": 1, "numOfRows": 3}):
        ok += 1
    if check("아파트 전월세 실거래가", "RTMSDataSvcAptRent/getRTMSDataSvcAptRent",
             {"LAWD_CD": TEST_GU, "DEAL_YMD": TEST_YMD, "pageNo": 1, "numOfRows": 3}):
        ok += 1
    apt = check("공동주택 단지 목록(시군구)", "AptListService4/getSigunguAptList4",
                {"sigunguCode": TEST_GU, "pageNo": 1, "numOfRows": 3})
    if apt:
        ok += 1
    kapt_code = (apt or {}).get("kaptCode", "A10027875")
    if check("공동주택 기본정보", "AptBasisInfoServiceV5/getAphusBassInfoV5", {"kaptCode": kapt_code}):
        ok += 1
    print(f"\n성공 {ok}/4")
    return 0 if ok == 4 else 1


if __name__ == "__main__":
    sys.exit(main())
