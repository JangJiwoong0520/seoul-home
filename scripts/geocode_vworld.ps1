# seoul-home: 단지 주소 → 좌표 변환 (VWorld 지오코더)
# VWorld 는 해외(GitHub 서버)에서 접속이 막혀 있어서, 한국 PC 에서 한 번만 실행한다.
# - 인증키는 화면에서 입력만 받고 파일·로그 어디에도 저장하지 않는다.
# - 결과는 '다운로드' 폴더의 geo.json 에 저장된다. 중간에 멈춰도 다시 실행하면 이어서 한다.
# - 결과 파일에는 저장소의 기존 좌표 + 새로 변환한 좌표가 모두 들어간다(그대로 올리면 됨).
# - 공개 정보(단지 주소)만 보내고, 개인 정보는 다루지 않는다.

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$out = Join-Path ([Environment]::GetFolderPath("UserProfile")) "Downloads\geo.json"
$todoUrl = "https://jangjiwoong0520.github.io/seoul-home/data/geo_todo.json"
$utf8 = New-Object System.Text.UTF8Encoding $false

Write-Host "좌표가 필요한 단지 목록을 받는 중..." -ForegroundColor Cyan
$todo = Invoke-RestMethod -Uri $todoUrl -TimeoutSec 60
$items = @($todo.items)

$done = @{}
# 저장소에 이미 있는 좌표부터 담는다. 다운로드 폴더에 예전 파일이 없어도 결과 파일에서 기존 좌표가 빠지지 않게 하려는 것.
Write-Host "저장소의 기존 좌표를 받는 중..." -ForegroundColor Cyan
$baseUrl = "https://raw.githubusercontent.com/JangJiwoong0520/seoul-home/main/docs/data/geo.json"
$resp = Invoke-WebRequest -Uri $baseUrl -UseBasicParsing -TimeoutSec 60
$base = $utf8.GetString($resp.RawContentStream.ToArray()).TrimStart([char]0xFEFF) | ConvertFrom-Json
foreach ($p in $base.items.PSObject.Properties) { $done[$p.Name] = @($p.Value) }
Write-Host ("저장소 좌표 " + $done.Count + "곳")
if ($done.Count -lt 1000) { throw "저장소 좌표를 제대로 받지 못했어요. 잠시 후 다시 실행해 주세요." }
if (Test-Path $out) {
  $old = [IO.File]::ReadAllText($out, $utf8) | ConvertFrom-Json
  foreach ($p in $old.items.PSObject.Properties) { $done[$p.Name] = @($p.Value) }
  Write-Host ("다운로드 폴더의 이전 결과까지 합쳐 " + $done.Count + "곳에서 이어서 씁니다.")
}
$left = @($items | Where-Object { -not $done.ContainsKey($_[0]) })
Write-Host ("변환할 단지: " + $left.Count + "곳 (전체 " + $items.Count + "곳)")
if ($left.Count -eq 0) { Write-Host "할 일이 없습니다."; return }

$sec = Read-Host "VWorld 인증키를 붙여넣고 Enter (화면에는 * 로 보임)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
$key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
$key = $key.Trim()
$keyEnc = [uri]::EscapeDataString($key)
Write-Host ("입력한 키 길이: " + $key.Length + "자 (VWorld 키는 보통 36자)")
# VWorld 키는 신청 때 적은 서비스 URL 에 묶여 있어, 웹페이지가 아닌 곳에서 부를 때는 domain 값을 함께 보낸다.
$state = @{ dom = $false }
$domEnc = [uri]::EscapeDataString("https://jangjiwoong0520.github.io")

function Mask([string]$t) { if ($key) { $t = $t.Replace($key, "***").Replace($keyEnc, "***") }; return $t }

function Save {
  $obj = [ordered]@{
    source = "국토교통부 지오코더 API(VWorld)"
    updated_at = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss+09:00")
    note = "aptSeq -> [위도, 경도, p=지번주소/r=도로명주소]"
    items = $done
  }
  [IO.File]::WriteAllText($out, ($obj | ConvertTo-Json -Depth 4 -Compress), $utf8)
}

function Geo([string]$type, [string]$addr) {
  $u = "https://api.vworld.kr/req/address?service=address&request=getcoord&version=2.0&crs=epsg:4326&refine=true&simple=false&format=json&type=$type&address=" + [uri]::EscapeDataString($addr) + "&key=" + $keyEnc
  if ($state.dom) { $u += "&domain=" + $domEnc }
  $r = Invoke-RestMethod -Uri $u -TimeoutSec 20
  if ($r -is [string]) { $r = $r | ConvertFrom-Json }
  $st = $r.response.status
  if ($st -eq "OK") {
    $x = [double]$r.response.result.point.x; $y = [double]$r.response.result.point.y
    if ($y -lt 37.3 -or $y -gt 37.8 -or $x -lt 126.7 -or $x -gt 127.3) { return $null }   # 서울 밖이면 버림
    return @([math]::Round($y, 6), [math]::Round($x, 6))
  }
  if ($st -eq "NOT_FOUND") { return $null }
  if ($st -eq "ERROR" -and $r.response.error.code -eq "INVALID_KEY" -and -not $state.dom) {
    Write-Host "키 확인 실패 → 서비스 URL(domain) 정보를 붙여 다시 시도합니다..." -ForegroundColor Cyan
    $state.dom = $true
    return Geo $type $addr
  }
  $raw = ($r | ConvertTo-Json -Depth 6 -Compress)
  throw ("예상과 다른 응답: " + $raw.Substring(0, [math]::Min(400, $raw.Length)))
}

$n = 0; $ok = 0; $miss = 0; $t0 = Get-Date; $stopped = $false
foreach ($it in $left) {
  $seq = $it[0]; $p = $null; $how = ""
  try {
    if ($it[1]) { $p = Geo "parcel" $it[1]; $how = "p" }
    if (-not $p -and $it[2]) { $p = Geo "road" $it[2]; $how = "r" }
  } catch {
    Write-Host (Mask $_.Exception.Message) -ForegroundColor Red
    Write-Host "중단합니다. 지금까지 결과는 저장했습니다. 위 빨간 글자를 Claude 에게 알려주세요." -ForegroundColor Yellow
    $stopped = $true
    break
  }
  if ($p) { $done[$seq] = @($p[0], $p[1], $how); $ok++ } else { $miss++ }
  $n++
  if ($n % 200 -eq 0) {
    Save
    $sp = ((Get-Date) - $t0).TotalSeconds / $n
    Write-Host ("{0} / {1} 완료 (성공 {2}, 못 찾음 {3}) · 남은 시간 약 {4}분" -f $n, $left.Count, $ok, $miss, [math]::Ceiling(($left.Count - $n) * $sp / 60))
  }
  Start-Sleep -Milliseconds 60
}
Save
$key = $null; $keyEnc = $null
Write-Host ""
if (-not $stopped) { Write-Host ("끝! 성공 {0}곳, 못 찾음 {1}곳" -f $ok, $miss) -ForegroundColor Green }
else { Write-Host ("이번 실행: 성공 {0}곳, 못 찾음 {1}곳 (다시 실행하면 이어서 합니다)" -f $ok, $miss) -ForegroundColor Yellow }
Write-Host ("결과 파일: " + $out) -ForegroundColor Green
