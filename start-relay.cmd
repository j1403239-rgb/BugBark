@echo off
setlocal
set "SELF=%~f0"
cd /d "%~dp0"
powershell -NoProfile -Command "$text = [IO.File]::ReadAllText($env:SELF); & ([scriptblock]::Create($text.Substring($text.LastIndexOf('# ---') + 5)))"
set "CODE=%errorlevel%"
pause
exit /b %CODE%

# ---
# 中継をDockerで動かす。空いているポートを選んで .env に残し、次からも同じポートを使う。
# 新しい版に替えたときも、これをダブルクリックする。
# 上の部分は、日本語を入れるとWindowsが読み違えるため、英数字だけで書く。ここから下はPowerShellが読む。

# 動いたら $true、ポートが使われていたら $false を返す。それ以外の失敗ではここで終わる
function Test-Port([int]$port) {
  $env:BUGBARK_PORT = $port
  $env:BUGBARK_ADMIN_PORT = $port + 1
  $output = cmd /c 'docker compose up -d 2>&1' | Out-String
  if ($LASTEXITCODE -eq 0) { return $true }
  # 言い回しはOSで違うが、使われているポートの番号はどれにも出る
  if ($output -match ":($port|$($port + 1))\b") { return $false }
  Write-Host $output
  Write-Host '中継を始められませんでした。'
  exit 1
}

function Complete-Start([int]$port) {
  Write-Host "中継が動いています。このPCで http://localhost:$($port + 1)/ を開いてください。"
  exit 0
}

cmd /c 'docker info >nul 2>&1'
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Dockerが動いていません。Docker Desktopを起動してから、もう一度実行してください。'
  exit 1
}
docker compose build
if ($LASTEXITCODE -ne 0) { exit 1 }

$settings = @(if (Test-Path .env) { [IO.File]::ReadAllLines("$PWD\.env") })
$saved = $settings -match '^BUGBARK_PORT=\d+' -replace '^BUGBARK_PORT=(\d+).*', '$1' | Select-Object -Last 1
if ($saved) {
  if (Test-Port $saved) { Complete-Start $saved }
  Write-Host "いつものポート（${saved}番か$([int]$saved + 1)番）を、ほかのアプリが使っています。"
  Write-Host 'そのアプリを止めてからもう一度実行すれば、参加した人はそのままつながります。'
  Write-Host '別のポートに替えますか？ 参加した人全員に、招待コードを出し直すことになります。'
  $answer = Read-Host '[y/N]'
  if ($answer -notmatch '^y') { exit 1 }
}

foreach ($port in 47800, 47810, 47820, 47830, 47840, 47850, 47860, 47870, 47880, 47890) {
  if (-not (Test-Port $port)) { continue }
  $others = @($settings -notmatch '^BUGBARK_(ADMIN_)?PORT=')
  [IO.File]::WriteAllLines("$PWD\.env", [string[]]($others + "BUGBARK_PORT=$port" + "BUGBARK_ADMIN_PORT=$($port + 1)"))
  Complete-Start $port
}
Write-Host '空いているポートが見つかりませんでした（47800～47891番）。'
exit 1
