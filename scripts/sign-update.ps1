# Signs an installer for the in-app update and writes the manifest the application reads.
#
#     pwsh scripts/sign-update.ps1 -Installer <setup.exe> -Version 0.1.1 -PublicKey <text> -BaseUrl <url>
#
# The private key and its password come from TAURI_SIGNING_PRIVATE_KEY and
# TAURI_SIGNING_PRIVATE_KEY_PASSWORD. Writes <setup.exe>.sig and latest.json beside the
# installer. The version is signed with the file: an installed copy refuses a manifest that
# names another one.
param(
    [Parameter(Mandatory = $true)][string]$Installer,
    [Parameter(Mandatory = $true)][string]$Version,
    [Parameter(Mandatory = $true)][string]$PublicKey,
    [Parameter(Mandatory = $true)][string]$BaseUrl
)
$ErrorActionPreference = 'Stop'

# minisign, base64 inside base64: algorithm (2 bytes), key number (8), then the key or signature.
function Key-Number([string]$Text) {
    $lines = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Text)) -split "`n"
    [BitConverter]::ToString([Convert]::FromBase64String($lines[1].Trim()), 2, 8)
}

node "$PSScriptRoot/../node_modules/@tauri-apps/cli/tauri.js" signer sign --app-version $Version $Installer | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'UPDATE_NOT_SIGNED' }
$signature = (Get-Content -Raw "$Installer.sig").Trim()
if ((Key-Number $signature) -ne (Key-Number $PublicKey)) { throw 'UPDATE_KEY_IS_NOT_THE_PUBLISHED_ONE' }

$file = Get-Item $Installer
$manifest = [ordered]@{
    version   = $Version
    platforms = [ordered]@{
        'windows-x86_64' = [ordered]@{ signature = $signature; url = "$BaseUrl/$($file.Name)" }
    }
}
[IO.File]::WriteAllText((Join-Path $file.DirectoryName 'latest.json'), ($manifest | ConvertTo-Json -Depth 4) + "`n")
