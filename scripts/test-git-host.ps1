param(
    [string]$ExtensionPath,
    [ValidateSet('files','git')][string]$Suite = 'git'
)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if (!$ExtensionPath) { $ExtensionPath = $base }
$target = Join-Path $base '.test-output'
New-Item -ItemType Directory -Force -Path $target | Out-Null
$run = Join-Path $target ('host-' + [Guid]::NewGuid().ToString('N'))
$code = Join-Path (Split-Path (Split-Path (Get-Command code.cmd).Source)) 'Code.exe'
$arguments = @(
    "--user-data-dir=$run"
    "--extensions-dir=$run/ext"
    '--disable-extensions'
    '--disable-workspace-trust'
    '--skip-welcome'
    '--skip-release-notes'
    '--disable-updates'
    "--extensionDevelopmentPath=$ExtensionPath"
    "--extensionTestsPath=$base/tests/$Suite-vscode.cjs"
)
$quoted = $arguments | ForEach-Object { '"{0}"' -f $_ }
# Electron drops empty GIT_CONFIG_VALUE_n entries. Keep inherited command overrides out of test repositories.
$process = Start-Process -FilePath $code -WindowStyle Hidden -ArgumentList $quoted -Environment @{ GIT_CONFIG_COUNT = '0' } -PassThru
if (!$process.WaitForExit(100000)) { throw "VS Code test timeout at $run" }
Get-Content -LiteralPath (Join-Path $target "$Suite-host-results.json")
if ($process.ExitCode -ne 0) { throw "VS Code test failure, logs in $run" }
$resolved = (Resolve-Path -LiteralPath $run).Path
if ((Split-Path -Parent $resolved) -eq $target -and (Split-Path -Leaf $resolved) -match '^host-[a-f0-9]{32}$') {
    # Electron helpers can briefly retain the test profile after the main window exits.
    for ($attempt = 0; $attempt -lt 8; $attempt++) {
        try {
            Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
            break
        } catch [System.IO.IOException] {
            if ($attempt -eq 7) { throw }
            Start-Sleep -Milliseconds 450
        }
    }
}
