# Mở buổi demo: khởi động API (kèm cụm PostgreSQL) ở chế độ ẩn, chờ AI cục bộ sẵn sàng,
# mở ứng dụng desktop đã build; khi đóng ứng dụng thì tắt API và cụm PostgreSQL.
#
#   powershell -ExecutionPolicy Bypass -File scripts\demo_launch.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\demo_launch.ps1 -ReadyTimeoutSeconds 600
#
# Chạy từ bất kỳ đâu: script tự về thư mục gốc của repo. Không in mật khẩu.
param(
  [int]$ReadyTimeoutSeconds = 420,
  [switch]$KeepRunning
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location -LiteralPath $Root

$Python = Join-Path $Root ".venv\Scripts\python.exe"
$Exe = Join-Path $Root "apps\desktop\src-tauri\target\debug\agency-cv-shell.exe"
$Stack = Get-Content -LiteralPath (Join-Path $Root "infra\config\development-stack.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$Config = Get-Content -LiteralPath (Join-Path $Root "infra\config\development.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$Origin = $Config.network.api_origin
$Logs = Join-Path $Root ".local\demo\logs"

function Write-Step([string]$Text) { Write-Host "[demo] $Text" }

function Test-Port([int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $pending = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if (-not $pending.AsyncWaitHandle.WaitOne(500)) { return $false }
    $client.EndConnect($pending)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

# Trả về nội dung /ready (kể cả khi API trả 503), hoặc $null khi API chưa trả lời.
function Get-Readiness {
  try {
    $request = [System.Net.WebRequest]::Create("$Origin/ready")
    $request.Timeout = 3000
    $response = $request.GetResponse()
  } catch [System.Net.WebException] {
    $response = $_.Exception.Response
    if ($null -eq $response) { return $null }
  }
  try {
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
    return $reader.ReadToEnd()
  } finally {
    $response.Close()
  }
}

function Stop-Demo([System.Diagnostics.Process]$Api, [bool]$StopCluster) {
  if ($null -ne $Api -and -not $Api.HasExited) {
    Write-Step "Đang tắt API..."
    # /T dừng cả tiến trình con (cv_api và máy chủ AI cục bộ).
    & taskkill.exe /PID $Api.Id /T /F | Out-Null
  }
  if ($StopCluster) {
    Write-Step "Đang tắt cụm PostgreSQL (dừng nhanh, an toàn dữ liệu)..."
    & $Python (Join-Path $Root "scripts\test_postgres.py") stop | Out-Null
  }
}

if (-not (Test-Path -LiteralPath $Exe)) {
  Write-Host "Chưa có ứng dụng desktop đã build ($Exe)."
  Write-Host "Build một lần (mất vài phút) rồi chạy lại script này:"
  Write-Host "  npm run build:desktop -- --config infra/config/development.json --profile development"
  exit 1
}
if (-not (Test-Path -LiteralPath $Python)) {
  Write-Host "Chưa có môi trường Python (.venv). Chạy: uv sync --frozen --all-groups"
  exit 1
}

$ApiWasRunning = Test-Port ([int]([Uri]$Origin).Port)
$ClusterWasRunning = Test-Port ([int]$Stack.postgres_port)
$Api = $null

if ($ApiWasRunning) {
  Write-Step "API đã chạy sẵn ở $Origin; dùng tiếp và sẽ không tắt nó khi thoát."
} else {
  New-Item -ItemType Directory -Force -Path $Logs | Out-Null
  $Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  Write-Step "Đang khởi động API và cơ sở dữ liệu (nhật ký: .local\demo\logs\dev_stack-$Stamp.log)..."
  # python.exe trong cửa sổ ẩn, không phải pythonw.exe: dưới pythonw, tiến trình API con không
  # có stdout/stderr nên thoát ngay (mã 1) khi ghi nhật ký. Các tiến trình con dùng chung
  # console ẩn này nên không hiện cửa sổ nào.
  $Api = Start-Process -FilePath $Python -ArgumentList @("-m", "scripts.dev_stack") `
    -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $Logs "dev_stack-$Stamp.log") `
    -RedirectStandardError (Join-Path $Logs "dev_stack-$Stamp.err.log")
}

# Mọi lối ra từ đây (lỗi, exit, Ctrl+C khi đang chờ) đều đi qua finally: API và cụm
# PostgreSQL do script này bật sẽ được tắt, trừ khi ứng dụng đóng bình thường và có -KeepRunning.
$Keep = $false
try {
  $Deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  $Answered = $false
  $Code = $null
  while ((Get-Date) -lt $Deadline) {
    if ($null -ne $Api -and $Api.HasExited) {
      Write-Host "API dừng ngay khi khởi động (mã $($Api.ExitCode)). Xem nhật ký trong .local\demo\logs."
      exit 1
    }
    $Body = Get-Readiness
    if ($null -ne $Body) {
      $Ready = $null
      try { $Ready = $Body | ConvertFrom-Json -ErrorAction Stop } catch { $Ready = $null }
      # The API as a whole must be ready (database included) before AI readiness counts:
      # local_ai can report LOCAL_AI_READY while the database is still unavailable.
      if ($null -ne $Ready -and $Ready.ready -eq $true) {
        $Answered = $true
        $Code = $Ready.capabilities.local_ai.code
        if ($Code -eq "LOCAL_AI_READY") { break }
      }
    }
    Start-Sleep -Seconds 2
  }

  if (-not $Answered) {
    Write-Host "Hết $ReadyTimeoutSeconds giây mà API vẫn chưa sẵn sàng (ready=false hoặc không trả lời) ở $Origin."
    Write-Host "Kiểm tra nhật ký trong .local\demo\logs, rồi chạy lại."
    exit 1
  }
  if ($Code -eq "LOCAL_AI_READY") {
    Write-Step "AI cục bộ đã sẵn sàng."
  } else {
    Write-Host "Sau $ReadyTimeoutSeconds giây AI cục bộ vẫn chưa sẵn sàng (mã: $Code)."
    Write-Host "Vẫn mở ứng dụng: các đề xuất AI đã chạy trước vẫn xem được và chấm tay vẫn dùng được,"
    Write-Host "nhưng nút 'Chạy đề xuất AI' sẽ bị khóa. Kiểm tra .local\models và .local\runtime."
  }

  Write-Step "Đang mở ứng dụng desktop..."
  $App = Start-Process -FilePath $Exe -WorkingDirectory $Root -PassThru
  $App.WaitForExit()
  Write-Step "Ứng dụng đã đóng."
  $Keep = $KeepRunning -or $ApiWasRunning
  if ($Keep) { Write-Step "Giữ API chạy tiếp theo yêu cầu." }
} finally {
  if (-not $Keep) {
    Stop-Demo $Api (-not $ClusterWasRunning)
    Write-Step "Đã tắt xong."
  }
}
