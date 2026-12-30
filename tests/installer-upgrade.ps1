# Upgrade between two real installers, run by release.yml on a throwaway runner.
#
#     pwsh tests/installer-upgrade.ps1 -From 0.1.2 -Installer <new setup.exe> -Payload <its built payload> `
#         -OlderShell <agency-cv-shell.exe> -PublicKey <the key OlderShell trusts>
#
# Installs the published version named by -From, creates its administrator, enters synthetic data with CV files
# (scripts/upgrade_data.py), runs the new installer over it, and shows that the program was
# replaced whole while all of that stayed. Then OlderShell takes the place of the installed
# program, offers the same installer as an update from this runner, and must end up replaced
# by it, with the data still there.
# It deletes the data folder first: never run it on a computer in use.
# Not covered: real AI models (a marker file stands in for them) and the pages of the
# installer window, which a silent install skips.
param(
    [Parameter(Mandatory = $true)][ValidateSet('0.1.0', '0.1.1', '0.1.2', '1.1.4', '1.1.5')][string]$From,
    [Parameter(Mandatory = $true)][string]$Installer,
    [Parameter(Mandatory = $true)][string]$Payload,
    [Parameter(Mandatory = $true)][string]$OlderShell,
    [Parameter(Mandatory = $true)][string]$PublicKey
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'RUNNER_ONLY: this script deletes the data folder of the application' }

$publishedSha256 = @{
    '0.1.0' = '06eef568e135cb96b2922190778bb0fdc8811f61f3326df123c40437fdecd2b9'
    '0.1.1' = 'f412a8add29e852d7aacb94a94ff06a51e8985ddd97baa287eb104be38915613'
    '0.1.2' = '3cce6d23bbc8bdf632cc8cf2374c860cdd028fda80ad4e9425305691e8bcd22e'
    '1.1.4' = '193cb9212956ff1a14de9c9ee69cf957b9f19b413deaa3a97014d27e2fc317e4'
    '1.1.5' = '33b726c224e769fce9ce88d49e8794a83ecf72b1787e0dbc7e5bb484464332c7'
}
$oldUrl = "https://github.com/Asdb24/CV-Manager/releases/download/v$From/CV-Manager_${From}_x64-setup.exe"
$closeMilliseconds = 180000
$work = Join-Path $env:RUNNER_TEMP "cv-upgrade-$From"
$target = Join-Path $env:LOCALAPPDATA 'Ứng dụng nâng cấp\CV Manager'
$data = Join-Path $env:LOCALAPPDATA 'org.coursework.agencycv'

# The build steps' overrides must not reach the installed copies.
foreach ($name in 'CV_STANDALONE_PAYLOAD', 'CV_STANDALONE_PYTHON', 'CV_STANDALONE_POSTGRES_BIN', 'CV_STANDALONE_DATA') {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
}

function Assert([bool]$Holds, [string]$Code) { if (-not $Holds) { throw $Code } }

function Sha256([string]$Path) { (Get-FileHash -Algorithm SHA256 $Path).Hash.ToLowerInvariant() }

function Installed-Version { (Get-Content -Raw "$target\payload\release.json" | ConvertFrom-Json).manifest_version }

# What the open application holds, through its API: `create` enters and records it, `check`
# compares it with the record.
function Confirm-Data([string]$Action) {
    uv run --frozen python -m scripts.upgrade_data $Action --data $data --record "$work\record.json"
    Assert ($LASTEXITCODE -eq 0) "DATA_NOT_CONFIRMED: $Action"
}

function Open-And-Close([string[]]$Arguments, [string]$Action) {
    $app = Start-Process -PassThru -FilePath "$target\agency-cv-shell.exe"
    pwsh -NoProfile -File "$PSScriptRoot\installer-smoke.ps1" -ProcessId $app.Id @Arguments
    Assert ($LASTEXITCODE -eq 0) 'INSTALLER_SMOKE_FAILED'
    Confirm-Data $Action
    taskkill /PID $app.Id | Out-Null
    Assert ($app.WaitForExit($closeMilliseconds)) 'SHELL_DID_NOT_EXIT'
    Assert (-not (Test-Path "$data\pg\postmaster.pid")) 'DATABASE_LEFT_RUNNING'
}

# The installed payload's own backup command: it reads the database and refuses one whose
# schema is not the payload's newest.
function Read-Installation([string]$Name) {
    $folder = Join-Path $work $Name
    New-Item -ItemType Directory $folder | Out-Null
    & "$target\payload\python\python.exe" -I -m cv_api.standalone backup --payload "$target\payload" --data $data --to $folder | Out-Null
    Assert ($LASTEXITCODE -eq 0) "BACKUP_FAILED: $Name"
    $manifest = @(Get-ChildItem $folder -Recurse -Filter manifest.json)
    Assert ($manifest.Count -eq 1) "BACKUP_MANIFEST: $Name"
    Get-Content -Raw $manifest[0].FullName | ConvertFrom-Json
}

if (Test-Path $data) { Remove-Item -Recurse -Force $data }
New-Item -ItemType Directory $work | Out-Null
$bytes = [byte[]]::new(18)
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$env:CV_SMOKE_PASSWORD = [Convert]::ToBase64String($bytes).Replace('+', 'a').Replace('/', 'b')

$old = Join-Path $work 'old-setup.exe'
Invoke-WebRequest -UseBasicParsing -Uri $oldUrl -OutFile $old
Assert ((Sha256 $old) -eq $publishedSha256[$From]) 'OLD_INSTALLER_CHANGED'
Start-Process -Wait -FilePath $old -ArgumentList '/S', "/D=$target"
Assert ((Installed-Version) -eq $From) 'OLD_VERSION_NOT_INSTALLED'
Open-And-Close @() 'create'
$before = Read-Installation 'before'
New-Item -ItemType File "$target\payload\left-by-old.txt" | Out-Null
New-Item -ItemType Directory -Force "$data\models" | Out-Null
New-Item -ItemType File "$data\models\kept.txt" | Out-Null

# No /D: the installer must find the earlier folder itself.
Start-Process -Wait -FilePath $Installer -ArgumentList '/S'
$version = (Get-Content -Raw "$Payload\release.json" | ConvertFrom-Json).manifest_version
Assert ((Installed-Version) -eq $version) 'NEW_VERSION_NOT_INSTALLED'
$listed = @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' |
    Where-Object { "$($_.InstallLocation)".Trim('"') -eq $target })
Assert ($listed.Count -eq 1 -and $listed[0].DisplayVersion -eq $version) 'INSTALLED_APPS_ENTRY'
Assert ((Sha256 "$target\payload\payload-manifest.json") -eq (Sha256 "$Payload\payload-manifest.json")) 'PAYLOAD_NOT_THE_BUILT_ONE'
Assert (-not (Test-Path "$target\payload\left-by-old.txt")) 'OLD_PAYLOAD_LEFT'
Assert (Test-Path "$data\models\kept.txt") 'MODELS_REMOVED'

Open-And-Close @('-SignIn') 'check'
$after = Read-Installation 'after'
Assert ($after.installation.instance_id -eq $before.installation.instance_id) 'DATABASE_REPLACED'
Assert ($after.installation.storage_binding -eq $before.installation.storage_binding) 'DOCUMENT_STORE_REPLACED'

# The copy taken before a migration, and only then.
$record = "$data\backups\before-upgrade.json"
if ($after.schema_revision -eq $before.schema_revision) {
    Assert (-not (Test-Path $record)) 'UNEXPECTED_UPGRADE_COPY'
} else {
    $copy = Get-Content -Raw $record | ConvertFrom-Json
    Assert ($copy.from -eq $before.schema_revision -and $copy.to -eq $after.schema_revision) 'UPGRADE_COPY_REVISIONS'
    Assert ((Sha256 "$data\backups\before-upgrade.dump") -eq $copy.sha256) 'UPGRADE_COPY_DAMAGED'
}

# The update from inside the application.
$shell = "$target\agency-cv-shell.exe"
$released = Sha256 $shell
Copy-Item -Force $OlderShell $shell
Assert ((Sha256 $shell) -ne $released) 'OLDER_SHELL_IS_THE_RELEASED_ONE'
$site = Join-Path $work 'site'
New-Item -ItemType Directory $site | Out-Null
$served = Copy-Item $Installer $site -PassThru
& "$PSScriptRoot\..\scripts\sign-update.ps1" -Installer $served.FullName -Version $version -PublicKey $PublicKey -BaseUrl 'http://127.0.0.1:8765'
$server = Start-Process -PassThru -WindowStyle Hidden -FilePath "$Payload\python\python.exe" -ArgumentList '-I', '-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', "`"$site`""
try {
    $app = Start-Process -PassThru -FilePath $shell
    pwsh -NoProfile -File "$PSScriptRoot\installer-smoke.ps1" -ProcessId $app.Id -SignIn -Update
    Assert ($LASTEXITCODE -eq 0) 'UPDATE_NOT_ACCEPTED'
    Assert ($app.WaitForExit($closeMilliseconds)) 'SHELL_DID_NOT_EXIT'
    # The installer runs on by itself and opens the new version.
    $deadline = (Get-Date).AddMinutes(10)
    do {
        Assert ((Get-Date) -lt $deadline) 'UPDATE_DID_NOT_REOPEN'
        Start-Sleep -Seconds 2
        $app = Get-Process agency-cv-shell -ErrorAction SilentlyContinue | Select-Object -First 1
    } until ($app)
    Assert ((Sha256 $shell) -eq $released) 'UPDATE_NOT_INSTALLED'
    pwsh -NoProfile -File "$PSScriptRoot\installer-smoke.ps1" -ProcessId $app.Id -SignIn
    Assert ($LASTEXITCODE -eq 0) 'UPDATED_COPY_DID_NOT_SIGN_IN'
    Confirm-Data 'check'
    taskkill /PID $app.Id | Out-Null
    Assert ($app.WaitForExit($closeMilliseconds)) 'SHELL_DID_NOT_EXIT'
} finally {
    Stop-Process -Id $server.Id -ErrorAction SilentlyContinue
}
$updated = Read-Installation 'updated'
Assert ($updated.installation.instance_id -eq $before.installation.instance_id) 'DATABASE_REPLACED_BY_UPDATE'

Start-Process -Wait -FilePath "$target\uninstall.exe" -ArgumentList '/S'
Start-Sleep -Seconds 5
Assert (-not (Test-Path "$target\agency-cv-shell.exe")) 'UNINSTALL_INCOMPLETE'
Assert (Test-Path "$data\pg\PG_VERSION") 'DATA_REMOVED_BY_UNINSTALL'
"UPGRADE_CHECKED: $From -> $version by hand and from inside the application, schema $($before.schema_revision) -> $($after.schema_revision)"
