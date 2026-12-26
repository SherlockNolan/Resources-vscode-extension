param(
    [string]$CodeCli = 'code.cmd',
    [string]$OutputDir = (Join-Path $PSScriptRoot '../.test-output/release')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content -Raw -LiteralPath "$root/package.json" | ConvertFrom-Json
$version = $pkg.version
$id = "$($pkg.publisher).$($pkg.name)"
$vsix = Get-Item -LiteralPath "$root/$id-$version.vsix"
$profile = Join-Path ([IO.Path]::GetTempPath()) ("resources-check-" + [Guid]::NewGuid().ToString('N'))
try {
    & $CodeCli --user-data-dir "$profile/data" --extensions-dir "$profile/ext" --install-extension $vsix.FullName --force
    if ($LASTEXITCODE) { throw "VS Code rejected $($vsix.Name)" }
    $installed = "$profile/ext/$id-$version"
    $manifest = Get-Content -Raw -LiteralPath "$installed/package.json" | ConvertFrom-Json
    if ("$($manifest.publisher).$($manifest.name)" -ne $id -or $manifest.version -ne $version) {
        throw 'Installed extension does not match the release manifest.'
    }
    $helper = Get-Content -Raw -LiteralPath "$root/remote-helper/package.json" | ConvertFrom-Json
    $helperVsix = "$root/$($helper.publisher).$($helper.name)-$version.vsix"
    if ((Get-FileHash -LiteralPath "$installed/dist/resources-remote.vsix").Hash -ne (Get-FileHash -LiteralPath $helperVsix).Hash) {
        throw 'Bundled Remote Helper does not match the standalone build.'
    }
    foreach ($file in 'dist/extension.js','dist/view.js','dist/resources-monitor.exe','dist/resources-monitor-source.tar.gz') {
        if ((Get-FileHash -LiteralPath "$installed/$file").Hash -ne (Get-FileHash -LiteralPath "$root/$file").Hash) {
            throw "Installed file does not match the build ($file)"
        }
    }
} finally {
    if ((Test-Path -LiteralPath $profile) -and
        (Resolve-Path -LiteralPath $profile).Path -eq $profile -and
        (Split-Path -Leaf $profile) -match '^resources-check-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
    }
}
$null = New-Item -ItemType Directory -Path $OutputDir -Force
Copy-Item -LiteralPath $vsix.FullName -Destination $OutputDir
$sha = (Get-FileHash -LiteralPath $vsix.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
"$sha  $($vsix.Name)`n" | Set-Content -LiteralPath "$OutputDir/SHA256SUMS" -NoNewline -Encoding ascii
Write-Host "Verified $($vsix.Name) in $OutputDir"
