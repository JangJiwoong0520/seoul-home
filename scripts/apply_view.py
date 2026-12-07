"""청약 공고(docs/data/apply/apply.json)를 페이지용으로 정리한다.

- 위치: API 에 좌표가 없어, 공급위치 주소의 구·동으로 '같은 동 기존 단지들의 중심점'(없으면 구 중심)을 대략 위치로 쓴다.
- 주변 시세(참고용): 같은 동·비슷한 전용면적(±3㎡) 단지들의 추정 시세(없으면 1년 내 최근 거래가) 중간값.
  같은 동에 2곳 미만이면 같은 구로 넓힌다. 10년 이내 준공 단지만의 중간값도 따로 둔다.
"""
import re
import statistics
from datetime import date

REG_LABELS = [("SPECLT_RDN_EARTH_AT", "투기과열지구"), ("MDAT_TRGET_AREA_SECD", "조정대상지역"), ("PARCPRC_ULS_AT", "분양가상한제"),
              ("IMPRMN_BSNS_AT", "정비사업"), ("PUBLIC_HOUSE_EARTH_AT", "공공주택지구"), ("LRSCL_BLDLND_AT", "대규모 택지"),
              ("NPLN_PRVOPR_PUBLIC_HOUSE_AT", "수도권 민영 공공주택지구")]


def _num(v, f=float):
    try:
        return f(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def _area(house_ty):
    m = re.match(r"\s*0*(\d+(?:\.\d+)?)", str(house_ty or ""))
    return float(m.group(1)) if m else None


def _gu_umd(addr, name_to_code):
    toks = (addr or "").split()
    for i, t in enumerate(toks):
        if t in name_to_code:
            umd = toks[i + 1] if i + 1 < len(toks) else ""
            umd = umd if re.search(r"(동|가|로\d*가)$", umd) and not re.search(r"\d+-?\d*번?지?$", umd) else ""
            return name_to_code[t], umd
    return None, ""


def build(apply: dict, complexes: list, gu_names: dict, today: date) -> list:
    name_to_code = {v: k for k, v in gu_names.items()}
    by_dong, by_gu = {}, {}
    for it in complexes:                       # [seq,name,gu,umd,by,hh,dongs,top,road,last,areas,lat,lng,...]
        by_dong.setdefault((it[2], it[3]), []).append(it)
        by_gu.setdefault(it[2], []).append(it)
    y1 = int(f"{today.year - 1}{today.month:02d}{today.day:02d}")

    def center(lst):
        pts = [(x[11], x[12]) for x in lst if x[11]]
        return (round(sum(p[0] for p in pts) / len(pts), 6), round(sum(p[1] for p in pts) / len(pts), 6)) if pts else (None, None)

    def near(lst, area):
        vals, new = [], []
        for x in lst:
            for a in x[10]:
                if abs(a[0] - area) > 3:
                    continue
                v = a[4] if a[4] else (a[3] if a[2] and a[2] >= y1 else None)
                if v:
                    vals.append(v)
                    if x[4] and x[4] >= today.year - 10:
                        new.append(v)
        return vals, new

    out = []
    for key, it in apply.get("items", {}).items():
        d = it.get("d", {})
        gu, umd = _gu_umd(d.get("HSSPLY_ADRES"), name_to_code)
        dong_list = by_dong.get((gu, umd), []) if gu and umd else []
        lat, lng = center(dong_list) if dong_list else center(by_gu.get(gu, []))
        models = []
        for m in it.get("models", []):
            area = _area(m.get("HOUSE_TY"))
            nm = {}
            if area:
                vals, new = near(dong_list, int(area))
                scope = "동"
                if len(vals) < 2 and gu:
                    vals, new = near(by_gu.get(gu, []), int(area)); scope = "구"
                if vals:
                    nm = {"med": round(statistics.median(vals)), "n": len(vals), "scope": scope}
                    if len(new) >= 2:
                        nm.update({"newMed": round(statistics.median(new)), "newN": len(new)})
            ty = str(m.get("HOUSE_TY", "")).strip()
            # 1순위 해당지역 경쟁률, 해당지역 당첨가점
            c1 = next((c for c in it.get("cmpet", []) if str(c.get("HOUSE_TY", "")).strip() == ty
                       and str(c.get("SUBSCRPT_RANK_CODE")) == "1" and str(c.get("RESIDE_SECD")) == "01"), None)
            sc = next((s for s in it.get("score", []) if str(s.get("HOUSE_TY", "")).strip() == ty and str(s.get("RESIDE_SECD")) == "01"), None)
            models.append({
                "ty": ty, "area": area, "gen": _num(m.get("SUPLY_HSHLDCO"), int), "sp": _num(m.get("SPSPLY_HSHLDCO"), int),
                "spd": {k: _num(m.get(f), int) for k, f in [("신혼", "NWWDS_HSHLDCO"), ("생애최초", "LFE_FRST_HSHLDCO"), ("청년", "YGMN_HSHLDCO"),
                                                          ("신생아", "NWBB_HSHLDCO"), ("다자녀", "MNYCH_HSHLDCO"), ("노부모", "OLD_PARNTS_SUPORT_HSHLDCO"),
                                                          ("기관추천", "INSTT_RECOMEND_HSHLDCO")] if _num(m.get(f), int)},
                "price": _num(m.get("LTTOT_TOP_AMOUNT"), int), "near": nm,
                "rate1": c1.get("CMPET_RATE") if c1 else None, "req1": _num(c1.get("REQ_CNT"), int) if c1 else None,
                "score": {"min": _num(sc.get("LWET_SCORE")), "avg": _num(sc.get("AVRG_SCORE")), "max": _num(sc.get("TOP_SCORE"))} if sc else None,
            })
        out.append({
            "id": key, "name": d.get("HOUSE_NM"), "region": d.get("SUBSCRPT_AREA_CODE_NM"), "gu": gu, "umd": umd,
            "addr": d.get("HSSPLY_ADRES"), "kind": d.get("HOUSE_DTL_SECD_NM"), "type": d.get("HOUSE_SECD_NM"),
            "total": _num(d.get("TOT_SUPLY_HSHLDCO"), int), "pblanc": d.get("RCRIT_PBLANC_DE"),
            "sp": [d.get("SPSPLY_RCEPT_BGNDE"), d.get("SPSPLY_RCEPT_ENDDE")],
            "r1": [d.get("GNRL_RNK1_CRSPAREA_RCPTDE"), d.get("GNRL_RNK1_CRSPAREA_ENDDE")],
            "r2": [d.get("GNRL_RNK2_CRSPAREA_RCPTDE"), d.get("GNRL_RNK2_CRSPAREA_ENDDE")],
            "rcpt": [d.get("RCEPT_BGNDE"), d.get("RCEPT_ENDDE")], "ann": d.get("PRZWNER_PRESNATN_DE"),
            "ct": [d.get("CNTRCT_CNCLS_BGNDE"), d.get("CNTRCT_CNCLS_ENDDE")],
            "builder": d.get("CNSTRCT_ENTRPS_NM"), "developer": d.get("BSNS_MBY_NM"), "movein": d.get("MVN_PREARNGE_YM"),
            "regs": [lab for f, lab in REG_LABELS if str(d.get(f, "")).upper() == "Y"],
            "url": d.get("PBLANC_URL"), "home": d.get("HMPG_ADRES"), "first_seen": it.get("first_seen"),
            "lat": lat, "lng": lng, "approx": "동" if dong_list else ("구" if lat else None),
            "models": models,
        })
    out.sort(key=lambda x: x.get("pblanc") or "", reverse=True)
    return out
