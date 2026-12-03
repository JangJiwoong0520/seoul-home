"""한국은행 ECOS: 예금은행 주택담보대출 금리(신규취급액 기준, 월) 최신값 수집.

저장: docs/data/rates.json  (예산 계산기 '금리' 기본값으로 쓴다)
- 키는 환경변수 ECOS_API_KEY. 키가 URL 경로에 들어가므로 출력에서 가린다.
- 실패하면 기존 파일을 그대로 두고 정상 종료(다른 수집에 영향 없게).
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

from common import ROOT, write_json

KST = timezone(timedelta(hours=9))
KEY = os.environ.get("ECOS_API_KEY", "").strip()
OUT = ROOT / "docs" / "data" / "rates.json"
STAT, ITEM = "121Y006", "BECBLA0302"   # 예금은행 대출금리(신규취급액) · 주택담보대출 (ECOS StatisticItemList 로 확인)


def mask(t) -> str:
    t = str(t)
    if KEY:
        for f in {KEY, urllib.parse.quote(KEY, safe="")}:
            t = t.replace(f, "***")
    return t


def main() -> int:
    if not KEY:
        print("ECOS_API_KEY 없음: 금리 수집 건너뜀(설정 파일의 기본 금리 사용)")
        return 0
    now = datetime.now(KST)
    start = f"{now.year - 1}{now.month:02d}"
    end = f"{now.year}{now.month:02d}"
    n = 10 if KEY == "sample" else 100   # sample 키(연습용)는 최대 10건
    url = f"https://ecos.bok.or.kr/api/StatisticSearch/{KEY}/json/kr/1/{n}/{STAT}/M/{start}/{end}/{ITEM}"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "seoul-home-collector"}), timeout=40) as r:
            data = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"[건너뜀] ECOS HTTP {e.code}")
        return 0
    except Exception as e:
        print(f"[건너뜀] ECOS {type(e).__name__}: {mask(e)}")
        return 0
    if "StatisticSearch" not in data:
        res = data.get("RESULT", {})
        print(f"[건너뜀] ECOS {res.get('CODE')}: {mask(res.get('MESSAGE', ''))[:80]}")
        return 0
    rows = [r for r in data["StatisticSearch"]["row"] if r.get("DATA_VALUE")]
    if not rows:
        print("[건너뜀] ECOS 데이터 없음")
        return 0
    last = max(rows, key=lambda r: r["TIME"])
    t = last["TIME"]
    write_json(OUT, {
        "source": "한국은행 ECOS 121Y006 예금은행 대출금리(신규취급액 기준) 주택담보대출",
        "updated_at": now.isoformat(timespec="seconds"),
        "ym": f"{t[:4]}-{t[4:6]}",
        "rate": float(last["DATA_VALUE"]),
        "series": [[r["TIME"][:4] + "-" + r["TIME"][4:6], float(r["DATA_VALUE"])] for r in sorted(rows, key=lambda r: r["TIME"])],
    })
    print(f"주담대 금리 {t}: {last['DATA_VALUE']}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
