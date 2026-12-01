"""한국부동산원 공동주택 단지 식별정보 조회 서비스 점검용 (임시).

1) 공공데이터포털이 쓰는 명세(swagger)를 받아 엔드포인트·파라미터·응답 필드를 출력한다.
2) 각 엔드포인트를 3건만 호출해 응답 원문 앞부분을 출력한다(키 가림, 재시도 없음).
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

KEY = os.environ.get("DATA_GO_KR_API_KEY", "").strip()
SPEC = "https://infuser.odcloud.kr/api/stages/41233/api-docs"


def mask(t) -> str:
    t = str(t)
    if KEY:
        for f in {KEY, urllib.parse.quote(KEY, safe=""), urllib.parse.quote_plus(KEY)}:
            t = t.replace(f, "***")
    return t


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "seoul-home-check"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", errors="replace")
    except Exception as e:
        return 0, f"{type(e).__name__}: {e}"


def fields(schema, defs, depth=0):
    out = []
    if not isinstance(schema, dict) or depth > 6:
        return out
    if "$ref" in schema:
        return fields(defs.get(schema["$ref"].split("/")[-1], {}), defs, depth + 1)
    for k, v in (schema.get("properties") or {}).items():
        desc = (v.get("description") or "")[:30] if isinstance(v, dict) else ""
        out.append(f"{k}({desc})")
        out += fields(v, defs, depth + 1)
    if "items" in schema:
        out += fields(schema["items"], defs, depth + 1)
    return out


def main():
    st, body = get(SPEC)
    print("명세 HTTP", st)
    spec = json.loads(body)
    host = spec.get("host", "api.odcloud.kr")
    base = spec.get("basePath", "")
    defs = spec.get("definitions", {})
    print("host", host, "basePath", base)
    paths = []
    for p, v in spec.get("paths", {}).items():
        o = v.get("get")
        if not o:
            continue
        paths.append(p)
        print(f"\n## {p} : {o.get('summary', '')}")
        print("  파라미터:", [(x.get("name"), x.get("required")) for x in o.get("parameters", []) if isinstance(x, dict)])
        sch = (o.get("responses", {}).get("200", {}) or {}).get("schema", {})
        print("  응답 필드:", ", ".join(dict.fromkeys(fields(sch, defs))))
    if not KEY:
        print("키 없음: 호출 생략")
        return 0
    for p in paths:
        q = urllib.parse.urlencode({"page": 1, "perPage": 3, "returnType": "JSON", "serviceKey": KEY})
        st, body = get(f"https://{host}{base}{p}?{q}")
        print(f"\n=== 호출 {p}  HTTP {st}")
        print("  원문 앞부분:", mask(body[:900]).replace("\n", " "))
    return 0


if __name__ == "__main__":
    sys.exit(main())
