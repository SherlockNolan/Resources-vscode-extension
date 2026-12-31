param(
    [string]$CodeCli = 'code.cmd'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$pnpm = Get-Command pnpm.cmd -ErrorAction Stop
$code = Get-Command -Name $CodeCli -ErrorAction Stop

Push-Location -LiteralPath $repoRoot
try {
    $manifest = Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json
    $extensionId = "$($manifest.publisher).$($manifest.name)"
    $version = $manifest.version

    & $pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw "pnpm install failed (exit $LASTEXITCODE)." }

    & $pnpm run package
    if ($LASTEXITCODE -ne 0) { throw "VSIX packaging failed (exit $LASTEXITCODE)." }

    $vsix = Get-Item -LiteralPath "artifacts/vsix/$version/$extensionId-$version.vsix"
    & $code --install-extension $vsix.FullName --force
    if ($LASTEXITCODE -ne 0) { throw "VS Code installation failed (exit $LASTEXITCODE)." }
}
finally {
    Pop-Location
}
