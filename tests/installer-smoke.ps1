# Smoke test of an installed copy, run by release.yml after a silent install.
#
#     pwsh tests/installer-smoke.ps1 -ProcessId <shell pid>
#
# Saved with a byte order mark: Windows PowerShell 5.1 reads a file without one in the
# ANSI code page and would mangle the Vietnamese names it looks for.
#
# A release build has DevTools turned off, so the application window is driven the way a
# screen reader sees it, through Windows UI Automation: wait for the first-run screen, fill
# it, create the administrator, and wait for the signed-in overview. The administrator
# password is random and never printed. installer-upgrade.ps1 passes its own in the
# environment, then opens the upgraded copy with -SignIn: the same administrator must still
# be there. -Update also takes the update the application then offers, up to the moment it
# closes for the installer.
param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    [switch]$SignIn,
    [switch]$Update,
    [int]$TimeoutSeconds = 900
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$Tree = [System.Windows.Automation.TreeScope]

function Window-Of([int]$Id) {
    $condition = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $Id)
    foreach ($window in $A::RootElement.FindAll($Tree::Children, $condition)) {
        if ($window.Current.ClassName -eq 'Tauri Window' -and $window.Current.Name) { return $window }
    }
    return $null
}

function Text-Of($Window) {
    ($Window.FindAll($Tree::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name }) -join "`n"
}

function Wait-For([scriptblock]$Ready, [string]$What, [int]$Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        $value = & $Ready
        if ($value) { return $value }
        Start-Sleep -Seconds 2
    }
    throw "TIMEOUT: $What"
}

function Named($Window, [string]$Name, $Type) {
    $byName = New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, $Name)
    $byType = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $Type)
    $both = New-Object System.Windows.Automation.AndCondition($byName, $byType)
    $found = $Window.FindFirst($Tree::Descendants, $both)
    if (-not $found) { throw "NOT_FOUND: $Name" }
    return $found
}

function Set-Field($Window, [string]$Label, [string]$Value) {
    $field = Named $Window $Label ([System.Windows.Automation.ControlType]::Edit)
    $pattern = $field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $pattern.SetValue($Value)
}

function Set-FirstField($Window, [string[]]$Labels, [string]$Value) {
    $editType = [System.Windows.Automation.ControlType]::Edit
    foreach ($label in $Labels) {
        $byName = New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, $label)
        $byType = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $editType)
        $found = $Window.FindFirst($Tree::Descendants, (New-Object System.Windows.Automation.AndCondition($byName, $byType)))
        if ($found) {
            $found.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
            return
        }
    }
    throw "NOT_FOUND: $($Labels -join ' / ')"
}

function Press($Window, [string]$Name) {
    $button = Named $Window $Name ([System.Windows.Automation.ControlType]::Button)
    Wait-For { $button.Current.IsEnabled } "$Name enabled" 20 | Out-Null
    $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

# The role is hidden while the menu is folded; the sign-out button is named either way.
function Wait-Overview($Window, [string]$Left) {
    Wait-For { $t = Text-Of $Window; ($t -match 'Tổng quan') -and ($t -match 'Đăng xuất') -and ($t -notmatch $Left) } 'signed-in overview' 180 | Out-Null
}

$opening = if ($SignIn) { 'Đăng nhập phần mềm' } else { 'Thiết lập lần đầu' }
$window = Wait-For {
    $w = Window-Of $ProcessId
    if (-not $w) { return }
    $text = Text-Of $w
    if ($SignIn -and $text -match 'Thiết lập lần đầu') { throw 'ACCOUNTS_LOST' }
    if ($text -match $opening) { $w }
} "screen: $opening" $TimeoutSeconds
"screen shown: $opening"

$login = 'quantri'
$password = $env:CV_SMOKE_PASSWORD
if ($SignIn) {
    if (-not $password) { throw 'CV_SMOKE_PASSWORD is required with -SignIn' }
    Set-Field $window 'Tên đăng nhập' $login
    Set-Field $window 'Mật khẩu' $password
    Press $window 'Đăng nhập'
    Wait-Overview $window $opening
    'INSTALLER_SMOKE: the existing administrator signed in'
    if ($Update) {
        Wait-For { (Text-Of $window) -match 'Có phiên bản mới' } 'update offered' 60 | Out-Null
        Press $window 'Cập nhật ngay'
        Wait-For { (Text-Of $window) -match 'Đã tải xong phiên bản' } 'update downloaded' 180 | Out-Null
        Press $window 'Cài và mở lại'
        'INSTALLER_SMOKE: update accepted'
    }
    exit 0
}
if (-not $password) {
    $bytes = New-Object byte[] 18
    # Works on Windows PowerShell 5.1 as well as PowerShell 7.
    (New-Object System.Security.Cryptography.RNGCryptoServiceProvider).GetBytes($bytes)
    $password = [Convert]::ToBase64String($bytes).Replace('+', 'a').Replace('/', 'b')
}

Set-FirstField $window @('Tên công ty dịch vụ của bạn', 'Tên cơ quan') 'Cơ quan kiểm thử bộ cài (dữ liệu tổng hợp)'
Set-Field $window 'Tên đăng nhập của quản trị viên' $login
Set-Field $window 'Mật khẩu' $password
Set-Field $window 'Nhập lại mật khẩu' $password
$attest = $window.FindFirst($Tree::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::CheckBox)))
if (-not $attest) { throw 'NOT_FOUND: attestation checkbox' }
$attest.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()

Press $window 'Tạo và đăng nhập'
Wait-Overview $window $opening
'INSTALLER_SMOKE: first run, administrator created, overview signed in'
