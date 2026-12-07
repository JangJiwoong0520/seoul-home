"""청약홈 API 명세(swagger) 확인용 (임시). 키 불필요. 엔드포인트·파라미터·응답 필드를 출력한다."""
import json
import urllib.request

SPECS = {"분양정보": "https://infuser.odcloud.kr/api/stages/37000/api-docs",
         "경쟁률": "https://infuser.odcloud.kr/api/stages/36148/api-docs"}


def fields(schema, defs, depth=0):
    out = []
    if not isinstance(schema, dict) or depth > 6:
        return out
    if "$ref" in schema:
        return fields(defs.get(schema["$ref"].split("/")[-1], {}), defs, depth + 1)
    for k, v in (schema.get("properties") or {}).items():
        d = (v.get("description") or "")[:40] if isinstance(v, dict) else ""
        if k not in ("page", "perPage", "totalCount", "currentCount", "matchCount", "data"):
            out.append(f"{k}({d})")
        out += fields(v, defs, depth + 1)
    if "items" in schema:
        out += fields(schema["items"], defs, depth + 1)
    return out


for name, url in SPECS.items():
    with urllib.request.urlopen(url, timeout=60) as r:
        spec = json.loads(r.read().decode("utf-8"))
    print(f"\n######## {name}  host={spec.get('host')} basePath={spec.get('basePath')}")
    defs = spec.get("definitions", {})
    for p, v in spec.get("paths", {}).items():
        o = v.get("get")
        if not o:
            continue
        print(f"\n## {p} : {o.get('summary', '')}")
        print("  파라미터:", [(x.get("name"), x.get("required"), (x.get("description") or "")[:30]) for x in o.get("parameters", []) if isinstance(x, dict)])
        sch = (o.get("responses", {}).get("200", {}) or {}).get("schema", {})
        print("  응답 필드:", ", ".join(dict.fromkeys(fields(sch, defs))))
