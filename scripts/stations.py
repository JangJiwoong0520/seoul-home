"""도시·광역철도 역 위치(국가철도공단 표준데이터)를 읽어 단지별 가까운 역과 도보 시간(추정)을 계산한다.

원본: docs/data/stations/ 에 사용자가 올린 .xlsx 또는 .csv (가장 최근 파일 하나만 사용)
- 외부 라이브러리 없이 xlsx(zip 안의 XML)를 읽는다. 파일은 데이터로만 다룬다.
- 같은 역 이름이면서 600m 안에 있는 행(노선별로 따로 적힌 환승역)은 한 역으로 묶는다.
- 도보 시간 = 직선거리 × 1.3(실제 길 우회) ÷ 분당 75m. 단지 중심~역 중심 기준 추정치.
"""
import csv
import io
import math
import re
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

SOURCE = "국가철도공단 도시광역철도 역사정보(표준데이터, 레일포털·공공데이터포털)"
DETOUR, SPEED = 1.3, 75.0          # 우회 계수, 보행 속도(m/분)
MAX_DIST = 2000                    # 이보다 먼 역은 표시하지 않음(직선 m)
LINE_NAME = {                      # 원본 노선명 → 흔히 부르는 이름
    "경원선": "1호선", "경부선": "1호선", "경인선": "1호선", "일산선": "3호선",
    "안산과천선": "4호선", "진접선": "4호선", "분당선": "수인분당선", "인천국제공항선": "공항철도",
    "서울 도시철도 9호선": "9호선", "수도권 도시철도 9호선": "9호선", "도시철도 7호선": "7호선",
    "수도권 광역철도 8호선": "8호선", "수도권 경량도시철도 신림선": "신림선", "김포도시철도": "김포골드라인",
}
LINE_ORDER = ["1호선", "2호선", "3호선", "4호선", "5호선", "6호선", "7호선", "8호선", "9호선"]


def _rows_xlsx(path: Path):
    A = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    with zipfile.ZipFile(path) as z:
        ss = []
        if "xl/sharedStrings.xml" in z.namelist():
            ss = ["".join(t.text or "" for t in si.iter(A + "t")) for si in ET.fromstring(z.read("xl/sharedStrings.xml")).iter(A + "si")]
        sheet = sorted(n for n in z.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))[0]
        for row in ET.fromstring(z.read(sheet)).iter(A + "row"):
            d = {}
            for c in row.iter(A + "c"):
                col = re.match(r"[A-Z]+", c.get("r", "A")).group(0)
                v = c.find(A + "v")
                if c.get("t") == "s" and v is not None:
                    d[col] = ss[int(v.text)]
                elif c.get("t") == "inlineStr":
                    d[col] = "".join(x.text or "" for x in c.iter(A + "t"))
                else:
                    d[col] = v.text if v is not None else ""
            yield d


def _records(path: Path):
    if path.suffix.lower() == ".xlsx":
        rows = list(_rows_xlsx(path))
        hdr = rows[0]
        return [{hdr.get(k, k): v for k, v in r.items()} for r in rows[1:]]
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp949"):
        try:
            return list(csv.DictReader(io.StringIO(raw.decode(enc))))
        except UnicodeDecodeError:
            continue
    return []


def _norm(name: str) -> str:
    name = re.sub(r"\(.*?\)", "", name or "").strip()
    return name[:-1] if name.endswith("역") and len(name) > 2 else name


def _line(name: str) -> str:
    name = re.sub(r"\s+", " ", (name or "").strip())
    return LINE_NAME.get(name, name)


def _dist(lat1, lng1, lat2, lng2) -> float:
    k = math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot((lat1 - lat2) * 111320, (lng1 - lng2) * 111320 * k)


def load(stations_dir: Path):
    """역 목록 [{name, lines, lat, lng}] 과 원본 파일명. 파일이 없으면 ([], None)."""
    files = sorted([p for p in stations_dir.glob("*") if p.suffix.lower() in (".xlsx", ".csv")], key=lambda p: p.name)
    if not files:
        return [], None
    path = files[-1]
    clusters = []
    for r in _records(path):
        try:
            lat, lng = float(r.get("역위도") or ""), float(r.get("역경도") or "")
        except ValueError:
            continue
        if not (37.36 <= lat <= 37.76 and 126.70 <= lng <= 127.26):   # 서울과 바로 붙은 지역만
            continue
        name, line = _norm(r.get("역사명", "")), _line(r.get("노선명", ""))
        for c in clusters:
            if c["name"] == name and _dist(lat, lng, c["lat"], c["lng"]) < 600:
                c["pts"].append((lat, lng)); c["lines"].add(line)
                c["lat"] = sum(p[0] for p in c["pts"]) / len(c["pts"]); c["lng"] = sum(p[1] for p in c["pts"]) / len(c["pts"])
                break
        else:
            clusters.append({"name": name, "lines": {line}, "lat": lat, "lng": lng, "pts": [(lat, lng)]})
    out = []
    for c in clusters:
        lines = sorted(c["lines"], key=lambda x: (LINE_ORDER.index(x) if x in LINE_ORDER else 99, x))
        out.append({"name": c["name"], "lines": "·".join(lines), "lat": c["lat"], "lng": c["lng"]})
    return out, path.name


def nearest(stations, lat, lng, k=2):
    """가까운 역 k곳: [[역이름, 노선, 도보 분(추정), 직선 m], ...]"""
    if lat is None or not stations:
        return []
    ds = []
    for s in stations:
        if abs(s["lat"] - lat) > 0.03 or abs(s["lng"] - lng) > 0.04:   # 대략 3km 밖은 계산 생략
            continue
        d = _dist(lat, lng, s["lat"], s["lng"])
        if d <= MAX_DIST:
            ds.append((d, s))
    ds.sort(key=lambda x: x[0])
    return [[s["name"], s["lines"], max(1, round(d * DETOUR / SPEED)), round(d)] for d, s in ds[:k]]
