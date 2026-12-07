"""한국부동산원 청약홈: 아파트 분양 공고·주택형·경쟁률·당첨가점 수집.

API(공공데이터포털, api.odcloud.kr) — 명세(swagger)로 확인
- 분양정보 조회 서비스(15098547): /ApplyhomeInfoDetailSvc/v1/getAPTLttotPblancDetail, getAPTLttotPblancMdl
- 경쟁률·특별공급 신청현황(15098905): /ApplyhomeInfoCmpetRtSvc/v1/getAPTLttotPblancCmpet, getAptLttotPblancScore
저장: docs/data/apply/apply.json  (공개 데이터만)
- 공고 목록은 매번 다시 받는다(지역·기간 조건).
- 주택형은 공고마다 한 번만, 경쟁률·가점은 접수 시작 후 ~ 당첨자 발표 45일 뒤까지 매일 다시 받는다.
- 키는 DATA_GO_KR_API_KEY. 출력에서 가리고, 4xx 는 재시도하지 않는다. 실패한 공고는 이전 값을 유지.
"""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

from common import KEY, ROOT, load_config, mask, write_json

KST = timezone(timedelta(hours=9))
BASE = "https://api.odcloud.kr/api"
DETAIL = "ApplyhomeInfoDetailSvc/v1"
CMPET = "ApplyhomeInfoCmpetRtSvc/v1"
OUT = ROOT / "docs" / "data" / "apply" / "apply.json"
SOURCE = "한국부동산원 청약홈 분양정보·청약접수 경쟁률 조회 서비스(공공데이터포털)"
CALL_BUDGET = 3000
KEEP_DETAIL = [
    "HOUSE_MANAGE_NO", "PBLANC_NO", "HOUSE_NM", "HOUSE_SECD_NM", "HOUSE_DTL_SECD_NM", "RENT_SECD_NM",
    "SUBSCRPT_AREA_CODE_NM", "HSSPLY_ADRES", "TOT_SUPLY_HSHLDCO", "RCRIT_PBLANC_DE",
    "RCEPT_BGNDE", "RCEPT_ENDDE", "SPSPLY_RCEPT_BGNDE", "SPSPLY_RCEPT_ENDDE",
    "GNRL_RNK1_CRSPAREA_RCPTDE", "GNRL_RNK1_CRSPAREA_ENDDE", "GNRL_RNK2_CRSPAREA_RCPTDE", "GNRL_RNK2_CRSPAREA_ENDDE",
    "PRZWNER_PRESNATN_DE", "CNTRCT_CNCLS_BGNDE", "CNTRCT_CNCLS_ENDDE", "CNSTRCT_ENTRPS_NM", "BSNS_MBY_NM",
    "MVN_PREARNGE_YM", "SPECLT_RDN_EARTH_AT", "MDAT_TRGET_AREA_SECD", "PARCPRC_ULS_AT", "IMPRMN_BSNS_AT",
    "PUBLIC_HOUSE_EARTH_AT", "LRSCL_BLDLND_AT", "NPLN_PRVOPR_PUBLIC_HOUSE_AT", "PBLANC_URL", "HMPG_ADRES",
]
KEEP_MODEL = ["MODEL_NO", "HOUSE_TY", "SUPLY_AR", "SUPLY_HSHLDCO", "SPSPLY_HSHLDCO", "MNYCH_HSHLDCO", "NWWDS_HSHLDCO",
              "LFE_FRST_HSHLDCO", "OLD_PARNTS_SUPORT_HSHLDCO", "INSTT_RECOMEND_HSHLDCO", "YGMN_HSHLDCO", "NWBB_HSHLDCO",
              "LTTOT_TOP_AMOUNT"]
KEEP_CMPET = ["MODEL_NO", "HOUSE_TY", "SUPLY_HSHLDCO", "SUBSCRPT_RANK_CODE", "RESIDE_SECD", "RESIDE_SENM", "REQ_CNT", "CMPET_RATE"]
KEEP_SCORE = ["MODEL_NO", "HOUSE_TY", "RESIDE_SECD", "RESIDE_SENM", "LWET_SCORE", "TOP_SCORE", "AVRG_SCORE"]


class Stop(Exception):
    pass


class Budget:
    def __init__(self, n):
        self.left = n

    def take(self):
        if self.left <= 0:
            raise Stop("호출 예산 소진")
        self.left -= 1


def call(path: str, cond: dict, budget: Budget, per_page=500):
    """odcloud API 페이지를 끝까지 받는다. 4xx(키·신청 문제)는 Stop 으로 바로 중단."""
    rows, page = [], 1
    while True:
        budget.take()
        q = {"serviceKey": KEY, "page": page, "perPage": per_page, "returnType": "JSON", **cond}
        url = f"{BASE}/{path}?{urllib.parse.urlencode(q)}"
        last = ""
        for attempt in range(2):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "seoul-home-collector"}), timeout=40) as r:
                    d = json.loads(r.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", errors="replace")[:200]
                if 400 <= e.code < 500:
                    raise Stop(f"HTTP {e.code}: {mask(body)}") from None
                last = f"HTTP {e.code}"
            except Exception as e:
                last = f"{type(e).__name__}: {mask(e)}"
            time.sleep(3)
        else:
            raise RuntimeError(last)
        if "data" not in d:
            raise Stop(mask(json.dumps(d, ensure_ascii=False)[:200]))
        rows += d["data"] or []
        total = int(d.get("matchCount") or d.get("totalCount") or 0)
        if not d["data"] or page * per_page >= total:
            return rows
        page += 1
        time.sleep(0.2)


def pick(row: dict, keys):
    return {k: row.get(k) for k in keys if row.get(k) not in (None, "")}


def main() -> int:
    if not KEY:
        print("DATA_GO_KR_API_KEY 없음: 청약 정보 수집 건너뜀")
        return 0
    cfg = load_config().get("apply", {})
    regions = cfg.get("regions", ["서울"])
    if isinstance(regions, str):
        regions = [regions]
    since = (datetime.now(KST).date() - timedelta(days=int(cfg.get("months_back", 24)) * 31)).isoformat()
    today = datetime.now(KST).date()
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"items": {}}
    items = old.get("items", {})
    budget = Budget(CALL_BUDGET)
    seen, fails, stopped = set(), 0, ""
    try:
        # 1) 공고 목록(지역별, 최근 N개월)
        for reg in regions:
            try:
                rows = call(f"{DETAIL}/getAPTLttotPblancDetail",
                            {"cond[SUBSCRPT_AREA_CODE_NM::EQ]": reg, "cond[RCRIT_PBLANC_DE::GTE]": since}, budget)
            except Stop:
                raise
            except Exception as e:
                fails += 1
                print(f"[건너뜀] {reg} 공고 목록: {mask(e)}")
                continue
            print(f"{reg}: 공고 {len(rows)}건")
            for r in rows:
                key = f"{r.get('HOUSE_MANAGE_NO')}-{r.get('PBLANC_NO')}"
                seen.add(key)
                cur = items.setdefault(key, {})
                if "first_seen" not in cur:
                    cur["first_seen"] = today.isoformat()
                cur["d"] = pick(r, KEEP_DETAIL)
        # 2) 주택형(한 번만) · 경쟁률·가점(접수 시작 후 ~ 발표 45일 뒤까지)
        for key in sorted(seen):
            cur = items[key]
            d = cur["d"]
            cond = {"cond[HOUSE_MANAGE_NO::EQ]": d.get("HOUSE_MANAGE_NO"), "cond[PBLANC_NO::EQ]": d.get("PBLANC_NO")}
            try:
                if "models" not in cur:
                    cur["models"] = [pick(m, KEEP_MODEL) for m in call(f"{DETAIL}/getAPTLttotPblancMdl", cond, budget)]
                rcpt = d.get("RCEPT_BGNDE") or d.get("SPSPLY_RCEPT_BGNDE") or ""
                ann = d.get("PRZWNER_PRESNATN_DE") or ""
                started = rcpt and rcpt <= today.isoformat()
                frozen = ann and (date.fromisoformat(ann[:10]) + timedelta(days=45)) < today and "cmpet" in cur
                if started and not frozen:
                    cur["cmpet"] = [pick(c, KEEP_CMPET) for c in call(f"{CMPET}/getAPTLttotPblancCmpet", cond, budget)]
                    cur["score"] = [pick(s, KEEP_SCORE) for s in call(f"{CMPET}/getAptLttotPblancScore", cond, budget)]
            except Stop:
                raise
            except Exception as e:
                fails += 1
                print(f"[건너뜀] {d.get('HOUSE_NM')}: {mask(e)}")
    except Stop as e:
        stopped = str(e)
        print(f"중단: {stopped}")
    if not seen and not items:
        print("받은 공고가 없어 파일을 만들지 않음")
        return 0
    # 기간이 지난 공고 정리
    items = {k: v for k, v in items.items() if (v.get("d", {}).get("RCRIT_PBLANC_DE") or "9999") >= since}
    write_json(OUT, {"source": SOURCE, "updated_at": datetime.now(KST).isoformat(timespec="seconds"),
                     "regions": regions, "since": since, "items": items,
                     "last_run": {"seen": len(seen), "fails": fails, "stopped": stopped}})
    print(f"청약 공고 {len(items)}건 저장(이번에 받은 공고 {len(seen)}, 실패 {fails}{', ' + stopped if stopped else ''})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
