"""부동산원 주간 매매·전세 수급동향 표 구조 확인(임시). 키는 REB_API_KEY, 출력에서 가림."""
import json, os, urllib.parse, urllib.request
KEY = os.environ.get("REB_API_KEY", "").strip()
def mask(t):
    t = str(t)
    return t.replace(KEY, "***").replace(urllib.parse.quote(KEY, safe=""), "***") if KEY else t
def get(path, **p):
    q = urllib.parse.urlencode({"KEY": KEY, "Type": "json", **p})
    try:
        with urllib.request.urlopen(f"https://www.reb.or.kr/r-one/openapi/{path}?{q}", timeout=90) as r:
            d = json.loads(r.read().decode("utf-8"))
        n = path.replace(".do", ""); return d[n][0]["head"], d[n][1]["row"]
    except Exception as e:
        return None, mask(e)
for tbl, nm in (("T248163133074619", "매매수급"), ("T245423133086632", "전세수급")):
    h, items = get("SttsApiTblItm.do", STATBL_ID=tbl, pSize=500)
    if h is None: print(nm, "오류", items); continue
    seoul = [(i["ITM_TAG"], i["ITM_ID"], i["ITM_NM"], i.get("ITM_FULLNM")) for i in items if str(i.get("ITM_FULLNM", "")).startswith("서울") or i.get("ITM_TAG") != "분류"]
    print(f"## {nm} {tbl}: 항목 {len(items)}개, 서울·항목:", seoul)
    sid = next((i["ITM_ID"] for i in items if i.get("ITM_FULLNM") == "서울"), None)
    h, rows = get("SttsApiTblData.do", STATBL_ID=tbl, DTACYCLE_CD="WK", CLS_ID=sid, START_WRTTIME="202645", pSize=50)
    print("  서울 최근:", rows if h is None else [(r["WRTTIME_DESC"], r.get("ITM_NM"), r["DTA_VAL"]) for r in rows][-8:])
