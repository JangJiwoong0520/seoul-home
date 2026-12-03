"""직접 해야 하는 일(새 단지 좌표 변환, 역 정보 파일 갱신)이 쌓이면 GitHub 이슈로 알린다.

- 기준을 넘으면 알림 이슈를 하나 연다(이미 열려 있으면 그대로 둠 → 알림이 반복되지 않음).
- 파일을 올려 기준 아래로 내려가면 그 이슈를 자동으로 닫는다.
- 이슈 본문에 소유자를 @멘션해서 GitHub 앱·메일 알림이 가게 한다.
- 환경변수: GITHUB_TOKEN, GITHUB_REPOSITORY. DRY_RUN=1 이면 조회만 하고 만들거나 닫지 않는다.
"""
import json
import os
import re
import sys
import urllib.request
from datetime import date

from common import ROOT, load_config

DATA = ROOT / "docs" / "data"
API = "https://api.github.com"
TOKEN = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "")
DRY = os.environ.get("DRY_RUN") == "1"
OWNER = REPO.split("/")[0] if REPO else ""
PAGE = "https://jangjiwoong0520.github.io/seoul-home/"


def gh(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": f"Bearer {TOKEN}", "Accept": "application/vnd.github+json",
                                          "User-Agent": "seoul-home-reminder"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b"null")


def geo_todo_count():
    p = DATA / "geo_todo.json"
    return len(json.loads(p.read_text(encoding="utf-8"))["items"]) if p.exists() else 0


def stations_age_days():
    files = sorted(p.name for p in (DATA / "stations").glob("*") if p.suffix.lower() in (".xlsx", ".csv"))
    if not files:
        return None, None
    m = re.search(r"(20\d{2})(\d{2})(\d{2})", files[-1])
    if not m:
        return None, files[-1]
    d = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    return (date.today() - d).days, files[-1]


def geo_body(n):
    return f"""<!-- seoul-home:geo-todo -->
@{OWNER} 지도에 위치가 없는 단지가 **{n}곳** 쌓였어요. 노트북에서 한 번 변환해 주세요. (10~20분)

1. VWorld 인증키 준비 (지난번 키를 폐기했다면 vworld.kr → 인증키 발급에서 새로 받기, 지오코더 API 체크)
2. Windows PowerShell 에서 실행:
   ```
   irm https://raw.githubusercontent.com/{REPO}/main/scripts/geocode_vworld.ps1 | iex
   ```
   - 다운로드 폴더에 지난번 `geo.json` 이 있으면 새 단지만 변환합니다.
3. 끝나면 `다운로드\\geo.json` 을 여기에 올리기 → Commit changes
   https://github.com/{REPO}/upload/main/docs/data

올리면 몇 분 뒤 이 알림은 자동으로 닫힙니다. 안 해도 목록·상세는 정상이고, 지도 점과 가까운 역만 빠집니다.
페이지: {PAGE}
"""


def st_body(days, fname):
    return f"""<!-- seoul-home:stations -->
@{OWNER} 역 정보 파일(`{fname}`)이 {days}일 지났어요. 새 노선·역이 생겼을 수 있으니 새 파일로 바꿔 주세요. (5분)

1. 레일포털 「도시광역철도 역사정보」에서 최신 파일 내려받기
   https://data.kric.go.kr/rips/M_01_01/detail.do?id=32
   (안 열리면 https://www.data.go.kr/data/15013205/standard.do 의 '다운로드(바로가기)')
2. 파일 이름 그대로 여기에 올리기 → Commit changes
   https://github.com/{REPO}/upload/main/docs/data/stations

가장 최근 날짜 파일만 쓰므로 예전 파일은 지우지 않아도 됩니다. 올리면 몇 분 뒤 이 알림은 자동으로 닫힙니다.
"""


def sync(open_issues, marker, need, title, body):
    found = [i for i in open_issues if marker in (i.get("body") or "")]
    if need and not found:
        print(f"알림 만들기: {title}")
        if not DRY:
            gh("POST", f"/repos/{REPO}/issues", {"title": title, "body": body})
    elif not need and found:
        for i in found:
            print(f"알림 닫기: #{i['number']}")
            if not DRY:
                gh("POST", f"/repos/{REPO}/issues/{i['number']}/comments", {"body": "처리가 확인되어 자동으로 닫습니다. 고마워요!"})
                gh("PATCH", f"/repos/{REPO}/issues/{i['number']}", {"state": "closed"})
    else:
        print(f"변화 없음: {title.split('(')[0].strip()} (필요 {need}, 열린 알림 {len(found)})")


def main():
    if not TOKEN or not REPO:
        print("GITHUB_TOKEN/GITHUB_REPOSITORY 없음: 알림 확인 건너뜀")
        return 0
    cfg = load_config().get("alerts", {})
    geo_min, st_max = cfg.get("geo_todo_min", 30), cfg.get("stations_max_age_days", 400)
    open_issues = [i for i in gh("GET", f"/repos/{REPO}/issues?state=open&per_page=100") if "pull_request" not in i]
    n = geo_todo_count()
    print(f"좌표 없는 단지 {n}곳 (기준 {geo_min}곳)")
    sync(open_issues, "<!-- seoul-home:geo-todo -->", n >= geo_min,
         f"📍 새 단지 좌표 변환할 때예요 (위치 없는 단지 {n}곳)", geo_body(n))
    days, fname = stations_age_days()
    print(f"역 파일 {fname}: {days}일 (기준 {st_max}일)")
    sync(open_issues, "<!-- seoul-home:stations -->", days is not None and days >= st_max,
         "🚇 역 정보 파일을 새로 받을 때예요", st_body(days, fname))
    return 0


if __name__ == "__main__":
    sys.exit(main())
