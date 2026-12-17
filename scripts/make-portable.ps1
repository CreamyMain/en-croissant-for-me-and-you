# Builds En Croissant and packs it as a portable zip for Windows:
#   pnpm portable
# The result is src-tauri/target/portable/En-Croissant-<version>-portable.zip,
# or En-Croissant-<version>-unstable-portable.zip on the unstable branch.
# Unzip it anywhere the user can write to (Desktop, Documents, a USB stick) and
# run en-croissant.exe.
#
# -SkipBuild reuses the last release build (src-tauri/target/release).

param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\.."
$target = Join-Path $root 'src-tauri\target'
$release = Join-Path $target 'release'
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

# Stable (master) or the unstable sister build: src/utils/channel.ts says which.
# Master has no such file, so it is always stable.
$channelFile = Join-Path $root 'src\utils\channel.ts'
$unstable = (Test-Path $channelFile) -and
    ((Get-Content $channelFile -Raw) -match 'RELEASE_CHANNEL[^=]*=\s*"unstable"')
$suffix = if ($unstable) { '-unstable' } else { '' }
$appName = if ($unstable) { 'En Croissant (Unstable)' } else { 'En Croissant' }
$unstableNote = if ($unstable) {
    "`r`nThis is the unstable build, with experimental features. It shares settings,`r`n" +
    "databases and engines with the stable En Croissant, so only one of the two can`r`n" +
    "be open at a time. Your own pieces and icons are kept separately for each."
} else { '' }

# Microsoft's C++ runtime DLLs, so the app starts on PCs without the
# Visual C++ Redistributable. Copied from Visual Studio into target/windows-runtime.
& (Join-Path $PSScriptRoot 'prepare-windows-runtime.ps1')
$runtimeDir = Join-Path $target 'windows-runtime'

if (-not $SkipBuild) {
    Push-Location $root
    try {
        pnpm build
        if ($LASTEXITCODE -ne 0) { throw "pnpm build failed (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

# Everything the app needs next to its exe.
$required = 'en-croissant.exe', 'aixchess.duckdb_extension', 'sound', 'vision'
foreach ($item in $required) {
    if (-not (Test-Path (Join-Path $release $item))) {
        throw "Missing $item in $release. Run without -SkipBuild."
    }
}

$portableRoot = Join-Path $target 'portable'
$appDir = Join-Path $portableRoot $appName
if (Test-Path $appDir) { Remove-Item -Recurse -Force $appDir }
New-Item -ItemType Directory -Force -Path $appDir | Out-Null

foreach ($item in $required) {
    Copy-Item -Recurse -Path (Join-Path $release $item) -Destination $appDir
}
Copy-Item -Path (Join-Path $runtimeDir '*.dll') -Destination $appDir

# An empty custom folder, so users can find where their own pieces and icons go.
# Never copy the developer's own custom folder: it may hold images that must not be shared.
$custom = Join-Path $appDir 'custom'
New-Item -ItemType Directory -Force -Path (Join-Path $custom 'pieces'), (Join-Path $custom 'move-icons') | Out-Null
@"
Your own piece sets and move icons
==================================

The easiest way is Settings > Appearance in the app: "Import set" for pieces,
and "Import folder" or a click on an icon for move icons.

You can also copy files here by hand:

pieces\<Set name>\    12 images named wP, wN, wB, wR, wQ, wK, bP, bN, bB, bR, bQ, bK
move-icons\           one image per move label: brilliant, great, best, excellent,
                      good, book, inaccuracy, mistake, miss, blunder
                      (great_find and missed_win also work)

Images can be .svg, .png, .webp, .jpg or .gif. Switch back to the app and the
new files are picked up.
"@ | Set-Content -Encoding utf8 (Join-Path $custom 'README.txt')

@"
$appName $version (portable)
================================

1. Unzip this folder somewhere you can write to, such as Desktop or Documents
   (not Program Files, and not straight from inside the zip).
2. Run en-croissant.exe.

If Windows shows "Windows protected your PC", click "More info", then "Run anyway".

Your own piece sets and move icons go in the "custom" folder (see the README there).
Settings, databases and engines are saved in %APPDATA%\org.encroissant.app.
$unstableNote
"@ | Set-Content -Encoding utf8 (Join-Path $appDir 'README.txt')

$zip = Join-Path $portableRoot "En-Croissant-$version$suffix-portable.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $appDir -DestinationPath $zip -CompressionLevel Optimal

$sizeMb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host ""
Write-Host "Portable zip ready ($sizeMb MB):" -ForegroundColor Green
Write-Host "  $zip"
