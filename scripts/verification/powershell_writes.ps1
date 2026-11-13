$ErrorActionPreference = 'Stop'
$items = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
$rows = @()
foreach ($item in $items) {
    $tokens = $null
    $errors = $null
    $tree = [System.Management.Automation.Language.Parser]::ParseInput($item.run, [ref]$tokens, [ref]$errors)
    if ($errors.Count -gt 0) { throw 'WORKFLOW_SHELL_SYNTAX_INVALID' }
    $calls = $tree.FindAll({
        param($node)
        ($node -is [System.Management.Automation.Language.FileRedirectionAst]) -or
        (($node -is [System.Management.Automation.Language.CommandAst]) -and
            ($node.GetCommandName() -in @('Set-Content', 'Add-Content', 'Out-File', 'Copy-Item', 'Move-Item', 'Remove-Item', 'Rename-Item', 'Clear-Content', 'New-Item'))) -or
        (($node -is [System.Management.Automation.Language.InvokeMemberExpressionAst]) -and
            ($node.Member.Value -match '^(Write|Append|Copy|Move|Delete|Create)'))
    }, $true)
    foreach ($call in $calls) {
        $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($call.Extent.Text))).ToLowerInvariant()
        $rows += @{file=$item.file; api='powershell-write'; line=$call.Extent.StartLineNumber; call_sha256=$digest; step=$item.step}
    }
}
ConvertTo-Json -InputObject @($rows) -Depth 8 -Compress
