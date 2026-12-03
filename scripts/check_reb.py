"""부동산원 R-ONE 점검용 (임시). 키는 REB_API_KEY, 출력에서 가린다. 재시도 없음."""
import json
import os
import urllib.parse
import urllib.request

KEY = os.environ.get("REB_API_KEY", "").strip()
B = "https://www.reb.or.kr/r-one/openapi"


def mask(t):
    t = str(t)
    for f in {KEY, urllib.parse.quote(KEY, safe="")} if KEY else []:
        t = t.replace(f, "***")
    return t


def get(path, **p):
    q = urllib.parse.urlencode({"KEY": KEY, "Type": "json", **p})
    try:
        with urllib.request.urlopen(f"{B}/{path}?{q}", timeout=60) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception as e:
        return {"_error": mask(e)}


def rows(d, name):
    try:
        head, body = d[name][0]["head"], d[name][1]["row"]
        return head, body
    except Exception:
        return None, mask(json.dumps(d, ensure_ascii=False)[:300])


print("키 길이", len(KEY))
# 1) 주간 표 찾기
allrows = []
for page in range(1, 5):
    h, r = rows(get("SttsApiTbl.do", pIndex=page, pSize=300), "SttsApiTbl")
    if h is None:
        print("표 목록 오류:", r); break
    allrows += r
    if len(r) < 300:
        break
print("표 개수", len(allrows))
for t in allrows:
    if t.get("DTACYCLE_CD") == "WK":
        print("  주간:", t["STATBL_ID"], t["STATBL_NM"], t.get("DATA_START_YY"), t.get("DATA_END_YY"), t.get("RPSTUI_NM"))
# 2) 서울 구 분류 코드
h, items = rows(get("SttsApiTblItm.do", STATBL_ID="T244183132827305", pSize=500), "SttsApiTblItm")
if h is not None:
    seoul = [(i["ITM_ID"], i["ITM_NM"], i.get("ITM_FULLNM")) for i in items if str(i.get("ITM_FULLNM", "")).startswith("서울")]
    print("서울 분류", len(seoul)); print(" ", seoul)
    print("  항목(ITM):", sorted({(i["ITM_TAG"], i["ITM_ID"], i["ITM_NM"]) for i in items if i.get("ITM_TAG") != "분류"}))
else:
    print("분류 오류:", items)
# 3) 기간 지정 받기: 종로구(50043) 2025년 이후
for params in ({"START_WRTTIME": "202501"}, {"START_WRTTIME": "20250101"}, {"WRTTIME_IDTFR_ID": "202548"}):
    h, r = rows(get("SttsApiTblData.do", STATBL_ID="T244183132827305", DTACYCLE_CD="WK", CLS_ID="50043", pSize=10, **params), "SttsApiTblData")
    if h is None:
        print(params, "오류:", r); continue
    print(params, "건수", h[0].get("list_total_count"), [(x["WRTTIME_IDTFR_ID"], x["WRTTIME_DESC"], round(x["DTA_VAL"], 2)) for x in r[:4]])
# 4) 서울 전체·최신 주
h, r = rows(get("SttsApiTblData.do", STATBL_ID="T244183132827305", DTACYCLE_CD="WK", CLS_ID="50008", START_WRTTIME="202640", pSize=50), "SttsApiTblData")
print("서울(50008) 최근", h and h[0].get("list_total_count"), r if h is None else [(x["WRTTIME_IDTFR_ID"], x["WRTTIME_DESC"], x["CLS_NM"], round(x["DTA_VAL"], 2)) for x in r[-4:]])
