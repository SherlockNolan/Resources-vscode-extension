param(
    [string]$CodeCli = 'code.cmd',
    [string]$OutputDir = (Join-Path $PSScriptRoot '../.test-output/release')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content -Raw -LiteralPath "$root/package.json" | ConvertFrom-Json
$version = $pkg.version
$id = "$($pkg.publisher).$($pkg.name)"
$packages = "$root/artifacts/vsix/$version"
$vsix = Get-Item -LiteralPath "$packages/$id-$version.vsix"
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
    $repo = $pkg.repository.url -replace '\.git$', ''
    foreach ($package in $manifest, $helper) {
        if ($package.author -ne $pkg.publisher -or $package.repository.url -ne "$repo.git" -or
            $package.homepage -ne "$repo#readme" -or $package.bugs.url -ne "$repo/issues") {
            throw "Missing or inconsistent Marketplace metadata for $($package.name)"
        }
    }
    $details = Get-Content -Raw -LiteralPath "$installed/readme.md"
    if (!$details.Contains("$repo/blob/main/docs/README.md") -or !(Test-Path -LiteralPath "$installed/docs/README.md")) {
        throw 'Missing online or bundled user guide.'
    }
    foreach ($image in 'overview','files-explorer','monitor','ssh-tunnels','git') {
        $path = "docs/images/$image.png"
        if (!$details.Contains("$repo/raw/main/$path") -or !(Test-Path -LiteralPath "$installed/$path")) {
            throw "Missing Marketplace or offline image ($path)"
        }
    }
    $helperVsix = "$packages/$($helper.publisher).$($helper.name)-$version.vsix"
    if ((Get-FileHash -LiteralPath "$installed/dist/resources-remote.vsix").Hash -ne (Get-FileHash -LiteralPath $helperVsix).Hash) {
        throw 'Bundled Remote Helper does not match the standalone build.'
    }
    foreach ($file in 'dist/extension.js','dist/view.js','dist/explorer.js','dist/explorer.css','dist/session-worker.mjs','dist/resources-monitor.exe','dist/resources-monitor-source.tar.gz') {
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
