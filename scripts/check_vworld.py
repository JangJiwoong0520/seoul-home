"""VWorld API 점검용 스크립트 (임시).

지오코더(주소→좌표)와 검색 API 를 몇 번만 호출해 응답 원문 앞부분을 출력한다.
- 키는 환경변수 VWORLD_API_KEY 에서만 읽고, 출력에서 원문·URL 인코딩 형태 모두 가린다.
- 요청 URL 은 출력하지 않는다. 재시도하지 않는다.
"""
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

KEY = os.environ.get("VWORLD_API_KEY", "").strip()
DOMAIN = "https://jangjiwoong0520.github.io"


def mask(t) -> str:
    t = str(t)
    if KEY:
        for f in {KEY, urllib.parse.quote(KEY, safe=""), urllib.parse.quote_plus(KEY)}:
            t = t.replace(f, "***")
    return t


def call(name, url, params):
    print(f"\n=== {name}")
    q = urllib.parse.urlencode({**params, "key": KEY})
    req = urllib.request.Request(f"{url}?{q}", headers={"User-Agent": "seoul-home-check", "Referer": DOMAIN + "/"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            status, body = r.status, r.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        status, body = e.code, e.read().decode("utf-8", errors="replace")
    except Exception as e:
        status, body = 0, f"{type(e).__name__}: {e}"
    print(f"  HTTP {status}")
    print("  원문 앞부분:", mask(body[:900]).replace("\n", " "))


def main():
    if not KEY:
        print("VWORLD_API_KEY 가 비어 있습니다.")
        return 1
    geo = "https://api.vworld.kr/req/address"
    base = {"service": "address", "request": "getcoord", "version": "2.0", "crs": "epsg:4326",
            "refine": "true", "simple": "false", "format": "json"}
    call("지오코더 · 도로명(은마 삼성로 212)", geo, {**base, "type": "road", "address": "서울특별시 강남구 삼성로 212"})
    call("지오코더 · 지번(대치동 316)", geo, {**base, "type": "parcel", "address": "서울특별시 강남구 대치동 316"})
    call("지오코더 · 지번 + domain 파라미터", geo, {**base, "type": "parcel", "address": "서울특별시 강남구 대치동 316",
                                               "domain": DOMAIN})
    call("검색 · 장소(은마아파트)", "https://api.vworld.kr/req/search",
         {"service": "search", "request": "search", "version": "2.0", "crs": "EPSG:4326", "size": "3", "page": "1",
          "query": "강남구 은마아파트", "type": "place", "format": "json"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
