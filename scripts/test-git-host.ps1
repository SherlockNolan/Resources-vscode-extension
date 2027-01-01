param(
    [string]$ExtensionPath,
    [ValidateSet('files','git','git-native','remote')][string]$Suite = 'git',
    [ValidateRange(1, 1800)][int]$TimeoutSeconds = 100,
    [string]$HelperPath
)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if (!$ExtensionPath) { $ExtensionPath = $base }
$target = Join-Path $base '.test-output'
New-Item -ItemType Directory -Force -Path $target | Out-Null
$run = Join-Path $target ('host-' + [Guid]::NewGuid().ToString('N'))
if ($Suite -eq 'remote') {
    if (!$HelperPath) { $HelperPath = Join-Path $base 'remote-helper' }
    $dev = Join-Path $run 'development'
    New-Item -ItemType Directory -Path $dev | Out-Null
    foreach ($name in @('package.json', 'package.nls.json', 'package.nls.zh-cn.json', 'resources', 'dist')) {
        Copy-Item -LiteralPath (Join-Path $ExtensionPath $name) -Destination $dev -Recurse
    }
    Rename-Item -LiteralPath (Join-Path $dev 'dist/extension.js') -NewName 'ui.cjs'
    Copy-Item -LiteralPath (Join-Path $base 'tests/remote-host-wrapper.cjs') -Destination (Join-Path $dev 'dist/extension.js')
    Copy-Item -LiteralPath (Join-Path $HelperPath 'dist') -Destination (Join-Path $dev 'helper') -Recurse
    $ExtensionPath = $dev
}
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
if ($Suite -in 'git', 'git-native') {
    $arguments += @('--locale=en', '--remote-debugging-port=0')
}
if ($Suite -in 'git-native', 'remote') {
    New-Item -ItemType Directory -Force -Path $run | Out-Null
    $workspace = Join-Path $run 'Resources.code-workspace'
    Copy-Item -LiteralPath (Join-Path $base '.vscode/Resources.code-workspace') -Destination $workspace
    $arguments += $workspace
}
$quoted = $arguments | ForEach-Object { '"{0}"' -f $_ }
# Electron drops empty GIT_CONFIG_VALUE_n entries. Keep inherited command overrides out of test repositories.
$testEnv = @{ GIT_CONFIG_COUNT = '0'; RESOURCES_TEST_PROFILE = $run }
$process = Start-Process -FilePath $code -WindowStyle Hidden -ArgumentList $quoted -Environment $testEnv -PassThru
if (!$process.WaitForExit($TimeoutSeconds * 1000)) { throw "VS Code test timeout at $run" }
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
