"""공통 도구: 설정 읽기, 키 가리기, data.go.kr 호출."""
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEY = os.environ.get("DATA_GO_KR_API_KEY", "").strip()


def mask(text) -> str:
    """키를 원문·URL 인코딩 형태 모두 가린다."""
    text = str(text)
    if KEY:
        for form in {KEY, urllib.parse.quote(KEY, safe=""), urllib.parse.quote_plus(KEY)}:
            text = text.replace(form, "***")
    return text


def _scalar(v: str):
    v = v.strip()
    if v.startswith("[") and v.endswith("]"):
        return [_scalar(x) for x in v[1:-1].split(",") if x.strip()]
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        return v[1:-1]
    if re.fullmatch(r"-?\d+", v):
        return int(v)
    if re.fullmatch(r"-?\d+\.\d+", v):
        return float(v)
    return v


def load_config() -> dict:
    """config.yaml 의 단순한 형식(들여쓰기 맵, 한 줄 리스트)만 읽는 작은 파서.
    외부 라이브러리 없이 쓰기 위해 직접 구현했다."""
    root: dict = {}
    stack = [(-1, root)]
    for raw in (ROOT / "config.yaml").read_text(encoding="utf-8").splitlines():
        line = re.sub(r"\s+#.*$", "", raw)
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        key, _, val = line.strip().partition(":")
        key = _scalar(key)
        key = str(key)
        while stack[-1][0] >= indent:
            stack.pop()
        parent = stack[-1][1]
        if val.strip():
            parent[key] = _scalar(val)
        else:
            parent[key] = {}
            stack.append((indent, parent[key]))
    return root


class QuotaExceeded(Exception):
    pass


def call(url_base: str, params: dict, retries: int = 2) -> str:
    """API 호출. 4xx 는 재시도하지 않는다. 5xx·네트워크 오류만 짧게 재시도.
    예외 메시지에는 URL 을 넣지 않고 키를 가린다."""
    query = urllib.parse.urlencode({"serviceKey": KEY, **params})
    req = urllib.request.Request(f"{url_base}?{query}", headers={"User-Agent": "seoul-home-collector"})
    last = ""
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=40) as res:
                return res.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")[:200]
            if 400 <= e.code < 500:
                raise RuntimeError(f"HTTP {e.code}: {mask(body)}") from None
            last = f"HTTP {e.code}"
        except Exception as e:  # 네트워크 오류
            last = f"{type(e).__name__}: {mask(e)}"
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(last)


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)
