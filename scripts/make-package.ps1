<#
.SYNOPSIS
    MediaServer portable package builder
.USAGE
    npm run package
    or: powershell -ExecutionPolicy Bypass -File scripts\make-package.ps1
#>
param([switch]$UseCurrentLibrary)

$ErrorActionPreference = "Stop"
$utf8NoBom = New-Object System.Text.UTF8Encoding $false
$ansi     = [System.Text.Encoding]::GetEncoding(949)   # bat files: OEM CP949 (Korean Windows default)

$ProjectRoot = Split-Path $PSScriptRoot -Parent
Set-Location $ProjectRoot

$AppName    = "MediaServer"
if ($UseCurrentLibrary) { $AppName = "MediaServer-Local" }
$DistDir    = "$ProjectRoot\dist"
$PackageDir = "$DistDir\$AppName"
# All cleanup targets below must stay inside this project's package directory.
$resolvedDist = [System.IO.Path]::GetFullPath($DistDir)
$resolvedPackage = [System.IO.Path]::GetFullPath($PackageDir)
if ([System.IO.Path]::GetDirectoryName($resolvedDist) -ne $ProjectRoot -or
    [System.IO.Path]::GetDirectoryName($resolvedPackage) -ne $resolvedDist) {
    throw "Package output must stay inside the project's dist directory."
}
# Build updates separately; the installed library remains the source of truth.
$LivePackageDir = $PackageDir
$UpdatingLocal = $UseCurrentLibrary -and (Test-Path -LiteralPath $LivePackageDir)
if ($UpdatingLocal) {
    foreach ($required in @('prisma\dev.db', 'secret.key', 'server.bat', '.env')) {
        if (!(Test-Path -LiteralPath (Join-Path $LivePackageDir $required))) { throw "Existing local package is missing $required. It was left unchanged." }
    }
    $stageRoot = Join-Path $DistDir ('.package-local-' + [Guid]::NewGuid().ToString('N'))
    $PackageDir = Join-Path $stageRoot $AppName
    Write-Host 'Existing local package found: updating code while preserving its database and login key.' -ForegroundColor Cyan
} elseif ($UseCurrentLibrary -and (Test-Path -LiteralPath "$DistDir\$AppName.zip")) {
    Move-Item -LiteralPath "$DistDir\$AppName.zip" -Destination "$DistDir\$AppName-backup-$([Guid]::NewGuid().ToString('N')).zip"
}

$AppPort = "3000"
if (Test-Path "$ProjectRoot\.env") {
    $envContent = Get-Content "$ProjectRoot\.env"
    foreach ($line in $envContent) {
        if ($line -match "^\s*PORT\s*=\s*(\d+)") {
            $AppPort = $matches[1]
            break
        }
    }
}
Write-Host "Using port: $AppPort" -ForegroundColor Cyan
if ($UpdatingLocal) {
    $portLine = Get-Content -LiteralPath (Join-Path $LivePackageDir 'server.bat') | Where-Object { $_ -match '^set PORT=(\d+)' } | Select-Object -First 1
    if (!$portLine -or $portLine -notmatch '^set PORT=(\d+)') { throw 'Cannot determine the existing package port.' }
    $AppPort = $matches[1]
    Write-Host "Keeping installed port: $AppPort"
}

# ── 0. Pre-build cleanup (prevents NFT from tracing old dist/ into standalone) ─
Write-Host ""
Write-Host ">>> [0/7] Pre-build cleanup..." -ForegroundColor Cyan
if (Test-Path $PackageDir) { Remove-Item $PackageDir -Recurse -Force; Write-Host "  Removed old package dir" }
if (!$UpdatingLocal -and (Test-Path "$DistDir\$AppName.zip")) { Remove-Item "$DistDir\$AppName.zip" -Force }

# ── 1. Build ──────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host ">>> [1/7] Building Next.js..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { Write-Error "Build failed"; exit 1 }

# ── 2. Init package folder ────────────────────────────────────────────────────
Write-Host ">>> [2/7] Creating package folder..." -ForegroundColor Cyan
if (Test-Path $PackageDir) { Remove-Item $PackageDir -Recurse -Force }
New-Item -ItemType Directory -Path $PackageDir -Force | Out-Null

# ── 3. Copy server files ──────────────────────────────────────────────────────
Write-Host ">>> [3/7] Copying server files..." -ForegroundColor Cyan
# Copy only the files required by a Next standalone runtime. NFT can trace the
# whole project when a route performs dynamic filesystem access; copying every
# traced top-level item would leak source, tests, cookies and unrelated projects.
$standaloneRoot = "$ProjectRoot\.next\standalone"
$standaloneItems = @('.next', 'node_modules', 'package.json', 'server.js')
foreach ($name in $standaloneItems) {
    $source = Join-Path $standaloneRoot $name
    if (!(Test-Path -LiteralPath $source)) { throw "Standalone build is missing $name" }
    Copy-Item -LiteralPath $source -Destination $PackageDir -Recurse -Force
}

# Include the local account recovery tool even when it is not traced by Next.js.
$toolsDir = Join-Path $PackageDir "scripts"
New-Item -ItemType Directory -Path $toolsDir -Force | Out-Null
Copy-Item -LiteralPath "$ProjectRoot\scripts\reset-password.cjs" -Destination $toolsDir -Force
foreach ($name in @('align-lyrics.py', 'setup-lyrics-align.ps1')) {
    Copy-Item -LiteralPath (Join-Path "$ProjectRoot\scripts" $name) -Destination $toolsDir -Force
}

# Static assets (CSS/JS bundles)
$staticDst = "$PackageDir\.next\static"
if (Test-Path $staticDst) { Remove-Item $staticDst -Recurse -Force }
Copy-Item "$ProjectRoot\.next\static" $staticDst -Recurse

# Remove any spurious dist/ or fail artifacts that NFT may have traced into standalone
if (Test-Path "$PackageDir\dist") { Remove-Item "$PackageDir\dist" -Recurse -Force; Write-Host "  Removed spurious dist/ from standalone" }
if (Test-Path "$PackageDir\fail.png") { Remove-Item "$PackageDir\fail.png" -Force }

# public/ — exclude user media before copying (local packages use original files)
$publicDst = "$PackageDir\public"
if (Test-Path $publicDst) { Remove-Item $publicDst -Recurse -Force }
New-Item -ItemType Directory -Path $publicDst | Out-Null
Get-ChildItem -LiteralPath "$ProjectRoot\public" -Force |
    Where-Object { $_.Name -ne "media" } |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $publicDst -Recurse -Force }
$mediaDir = "$publicDst\media"
New-Item -ItemType Directory -Path $mediaDir | Out-Null
# Local snapshots keep profile-image URLs relative to public/. Include these
# small images so the existing person profiles remain visible after packaging.
$configuredMedia = node "$ProjectRoot\scripts\copy-local-library.cjs" --media-directory
if ($LASTEXITCODE -ne 0) { throw "Cannot determine the source media directory" }
$personImages = Join-Path $configuredMedia "persons"
if ($UpdatingLocal) { $personImages = Join-Path $LivePackageDir 'public\media\persons' }
if ($UseCurrentLibrary -and (Test-Path -LiteralPath $personImages)) {
    Copy-Item -LiteralPath $personImages -Destination $mediaDir -Recurse -Force
}

# ── 4. Prisma engine ──────────────────────────────────────────────────────────
Write-Host ">>> [4/7] Checking Prisma engine..." -ForegroundColor Cyan
$prismaDst = "$PackageDir\node_modules\.prisma\client"
if (Test-Path $prismaDst) {
    Get-ChildItem $prismaDst -Filter "*.tmp*" | Remove-Item -Force -ErrorAction SilentlyContinue
}
$engineFile = "$prismaDst\query_engine-windows.dll.node"
if (!(Test-Path $engineFile)) {
    $prismaSrc = "$ProjectRoot\node_modules\.prisma\client"
    if (Test-Path $prismaSrc) {
        if (!(Test-Path $prismaDst)) { New-Item -ItemType Directory -Path $prismaDst -Force | Out-Null }
        Get-ChildItem $prismaSrc -Filter "query_engine-*.node" | ForEach-Object {
            Copy-Item $_.FullName $prismaDst -Force
            Write-Host "  Copied engine: $($_.Name)"
        }
    } else {
        Write-Warning "  Prisma engine not found. Run 'npx prisma generate' first."
    }
} else {
    Write-Host "  Prisma engine OK"
}

# Copy dynamic modules and their transitive dependencies.
Write-Host "  Copying runtime tool dependencies..."
$global:copiedDeps = @()
function Copy-NodePackage {
    param([string]$pkgName)
    if ($global:copiedDeps -contains $pkgName) { return }
    $global:copiedDeps += $pkgName
    $src = "$ProjectRoot\node_modules\$pkgName"
    $dst = "$PackageDir\node_modules\$pkgName"
    if (Test-Path $src) {
        if (!(Test-Path $dst)) { New-Item -ItemType Directory -Path $dst -Force | Out-Null }
        Copy-Item "$src\*" $dst -Recurse -Force
        
        $pkgJson = "$src\package.json"
        if (Test-Path $pkgJson) {
            $json = Get-Content $pkgJson -Raw | ConvertFrom-Json
            if ($json.dependencies) {
                foreach ($dep in $json.dependencies.psobject.properties.name) {
                    Copy-NodePackage -pkgName $dep
                }
            }
        }
    }
}
$entryDeps = @("puppeteer", "puppeteer-extra", "puppeteer-extra-plugin-stealth", "ffmpeg-static", "bcryptjs")
foreach ($dep in $entryDeps) {
    Copy-NodePackage -pkgName $dep
}
Write-Host "    Copied $($global:copiedDeps.Count) dependencies (including transitive)."

# ── 5. Fresh empty SQLite DB ──────────────────────────────────────────────────
Write-Host ">>> [5/7] Initializing database..." -ForegroundColor Cyan
$prismaDir = "$PackageDir\prisma"
$dbPath    = "$prismaDir\dev.db"
New-Item -ItemType Directory -Path $prismaDir -Force | Out-Null
Copy-Item -LiteralPath "$ProjectRoot\prisma\schema.prisma" -Destination (Join-Path $prismaDir 'schema.prisma') -Force
if (Test-Path $dbPath) { Remove-Item $dbPath -Force }
@("$dbPath-wal", "$dbPath-shm") | Where-Object { Test-Path $_ } | Remove-Item -Force

if ($UseCurrentLibrary) {
    if ($UpdatingLocal) { node "$ProjectRoot\scripts\copy-local-library.cjs" "$dbPath" "$LivePackageDir" }
    else { node "$ProjectRoot\scripts\copy-local-library.cjs" "$dbPath" }
    if ($LASTEXITCODE -ne 0) { throw "Copying the current library failed" }
    # The snapshot may contain search triggers that reference tables Prisma
    # rebuilds. The application recreates them after the schema update.
    node "$ProjectRoot\scripts\package-search-index.cjs" prepare "$dbPath"
    if ($LASTEXITCODE -ne 0) { throw "Preparing the package search index failed" }
} else {
    # SQLite schema probing on Windows can fail before Prisma creates a missing file.
    New-Item -ItemType File -Path $dbPath -ErrorAction Stop | Out-Null
}
$previousDatabaseUrl = $env:DATABASE_URL
# Use db push (not migrate deploy) — the base tables were created via db push,
# so only the Comment migration exists; migrate deploy would miss the other tables.
try {
    $env:DATABASE_URL = "file:$($dbPath.Replace('\', '/'))"
    npx prisma db push --skip-generate
    if ($LASTEXITCODE -ne 0) { throw "prisma db push failed" }
    if ($UseCurrentLibrary) {
        node "$ProjectRoot\scripts\package-search-index.cjs" invalidate "$dbPath"
        if ($LASTEXITCODE -ne 0) { throw "Refreshing the package search index failed" }
    }
} finally {
    if ($null -eq $previousDatabaseUrl) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
    else { $env:DATABASE_URL = $previousDatabaseUrl }
}
if ($UseCurrentLibrary) { Write-Host "  Current library copied; media files stay in their original location" }
else { Write-Host "  Empty DB created with all tables" }

# .env in package — DATABASE_URL is provided at runtime by server.bat (absolute path).
# Remove it from .env so the Prisma native engine cannot pick up a stale relative path.
$envContent = "# DATABASE_URL is set at runtime by server.bat`r`n"
[System.IO.File]::WriteAllText("$PackageDir\.env", $envContent, $utf8NoBom)
Write-Host "  .env: DATABASE_URL removed (set by server.bat at runtime)"

# ── 6. Bundle yt-dlp.exe ──────────────────────────────────────────────────────
Write-Host ">>> [6/7] Bundling yt-dlp..." -ForegroundColor Cyan

# Prefer a standalone yt-dlp.exe placed in the project root (from GitHub releases).
# The pip-installed yt-dlp.exe is a Python launcher — it requires Python on the target
# machine, so it must NOT be used for portable packaging.
$standaloneLocal = "$ProjectRoot\yt-dlp.exe"
$ytdlpDst = "$PackageDir\yt-dlp.exe"

if (Test-Path $standaloneLocal) {
    Copy-Item $standaloneLocal $ytdlpDst -Force
    Write-Host "  Bundled standalone: $standaloneLocal"
} else {
    Write-Host "  Downloading standalone yt-dlp.exe from GitHub..." -ForegroundColor Yellow
    $ytdlpUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    try {
        Invoke-WebRequest -Uri $ytdlpUrl -OutFile $ytdlpDst -UseBasicParsing
        Write-Host "  Downloaded: $ytdlpDst"
        # Also cache in project root for next run
        Copy-Item $ytdlpDst $standaloneLocal -Force
        Write-Host "  Cached to: $standaloneLocal"
    } catch {
        Write-Warning "  Download failed: $_"
        # Last resort: fall back to pip version (may not work on target without Python)
        $ytdlpCmd = Get-Command yt-dlp -ErrorAction SilentlyContinue
        if ($ytdlpCmd) {
            Copy-Item $ytdlpCmd.Source $ytdlpDst -Force
            Write-Warning "  Fell back to pip version (requires Python on target): $($ytdlpCmd.Source)"
        } else {
            Write-Warning "  yt-dlp not available. Place standalone yt-dlp.exe in: $PackageDir"
            Write-Host "  Download manually: $ytdlpUrl"
        }
    }
}

# ── 7. Generate scripts ───────────────────────────────────────────────────────
Write-Host ">>> [7/7] Generating scripts..." -ForegroundColor Cyan

# Pre-generate secret.key — avoids any bat-file crypto logic on target machine
if ($UpdatingLocal) {
    Copy-Item -LiteralPath (Join-Path $LivePackageDir 'secret.key') -Destination "$PackageDir\secret.key" -Force
    Copy-Item -LiteralPath (Join-Path $LivePackageDir '.env') -Destination "$PackageDir\.env" -Force
    Write-Host '  Existing secret.key and .env preserved'
} else {
    $secret = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
    [System.IO.File]::WriteAllText("$PackageDir\secret.key", $secret, $utf8NoBom)
    Write-Host "  secret.key generated"
}

# ---- server.bat ---- ASCII only, OEM encoding --------------------------------
$serverBat = @"
@echo off
setlocal enabledelayedexpansion
set "D=%~dp0"
set "DF=!D:\=/!"
set /p _JWT=<"%D%secret.key"
set NODE_ENV=production
set PORT=$AppPort
set HOSTNAME=0.0.0.0
set "DATABASE_URL=file:!DF!prisma/dev.db"
set JWT_SECRET=%_JWT%
if exist "%D%yt-dlp.exe" set "PATH=%D%;%PATH%"
set NEXT_TELEMETRY_DISABLED=1
if not defined UV_THREADPOOL_SIZE set UV_THREADPOOL_SIZE=16
cd /d "%D%"
echo.
echo  ==========================================
echo   Media Server  ^|  http://localhost:$AppPort
echo   Close this window to stop the server.
echo  ==========================================
echo.
node "%D%server.js"
pause
"@
[System.IO.File]::WriteAllText("$PackageDir\server.bat", $serverBat, $ansi)

# ---- start.bat ---- ASCII only, OEM encoding ---------------------------------
$startBat = @"
@echo off
set "D=%~dp0"

node --version > nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo.
    echo  [ERROR] Node.js is not installed.
    echo  Install from: https://nodejs.org  ^(LTS version^)
    echo.
    pause
    exit /b 1
)

if exist "%D%yt-dlp.exe" set "PATH=%D%;%PATH%"

echo  Starting server...
start "Media Server" "%D%server.bat"
timeout /t 4 /nobreak > nul
start http://localhost:$AppPort
"@
[System.IO.File]::WriteAllText("$PackageDir\start.bat", $startBat, $ansi)

# ---- reset-password.bat ---- local interactive recovery, no password arguments
$resetPasswordBat = @'
@echo off
setlocal enabledelayedexpansion
set "D=%~dp0"
set "DF=!D:\=/!"
set "DATABASE_URL=file:!DF!prisma/dev.db"
cd /d "%D%"
node "%D%scripts\reset-password.cjs"
pause
'@
[System.IO.File]::WriteAllText("$PackageDir\reset-password.bat", $resetPasswordBat, $ansi)

# ---- stop.bat ---- ASCII only, OEM encoding ----------------------------------
$stopBat = @'
@echo off
echo  Stopping server...
taskkill /FI "WINDOWTITLE eq Media Server" /F /T > nul 2>&1
taskkill /IM node.exe /F > nul 2>&1
echo  Done.
timeout /t 2 /nobreak > nul
'@
[System.IO.File]::WriteAllText("$PackageDir\stop.bat", $stopBat, $ansi)

# ---- README.txt ---- UTF-8 no BOM (opens in Notepad fine) --------------------
$readme = @"
====================================
  Media Server  -  사용 안내
====================================

[사전 준비]
  Node.js LTS 설치 필요 -> https://nodejs.org
  (yt-dlp.exe 는 이미 포함되어 있습니다)

[실행]
  start.bat 더블클릭
  -> 서버 창이 열리고 브라우저가 자동 실행됩니다

[종료]
  stop.bat 실행  또는  서버 창 닫기

[최초 실행 - 계정 만들기]
  http://localhost:$AppPort/register 접속
  -> 첫 번째 계정이 자동으로 관리자(ADMIN) 권한

[비밀번호 재설정]
  서버를 종료하고 prisma\dev.db 백업
  reset-password.bat 실행 -> 계정 아이디, 새 비밀번호 2회 입력
  -> 입력한 비밀번호는 화면에 표시되지 않으며 계정/영상은 유지
  -> 서버 재시작 후 새 비밀번호로 로그인

[같은 와이파이의 다른 기기에서 접속]
  이 PC IP 확인: 시작 -> cmd -> ipconfig
  다른 기기: http://<IP주소>:$AppPort

[동영상 저장 위치]
  기본: 이 폴더 안의 public\media\
  변경: 설정 페이지에서 원하는 경로로 지정 가능

[yt-dlp 업데이트]
  yt-dlp.exe 를 최신 버전으로 교체
  https://github.com/yt-dlp/yt-dlp/releases

====================================
"@
if ($UseCurrentLibrary) {
    $readme += @"


[현재 PC용 라이브러리]
  생성 시점의 계정·영상 목록·재생목록·즐겨찾기·댓글·이어보기 위치를 포함합니다.
  새 계정을 만들지 말고 기존 아이디와 비밀번호로 로그인하세요.
  영상·썸네일·자막은 복사하지 않고 이 PC의 원래 경로에서 읽습니다.
  원래 영상 폴더를 이동하거나 삭제하면 재생할 수 없습니다.
  개발판과 같은 포트를 사용하므로 개발 서버를 종료한 뒤 start.bat을 실행하세요.
  DB는 별도 복사본입니다. 이후 변경 사항은 개발판과 자동 동기화되지 않습니다.
  복사된 대기·진행 중 다운로드는 중복 실행을 막기 위해 취소 상태로 저장됩니다.
  개인 데이터가 포함된 PC 전용 패키지입니다. 다른 사람에게 배포하지 마세요.
  배포판에서 영상을 삭제하면 원래 영상 파일도 삭제됩니다.
"@
}
[System.IO.File]::WriteAllText("$PackageDir\README.txt", $readme, $utf8NoBom)

Write-Host "  start.bat / server.bat / stop.bat / README.txt created"

if ($UpdatingLocal) {
    # Keep the operator's runtime scripts/settings and update only built code.
    foreach ($name in @('start.bat', 'server.bat', 'stop.bat', 'reset-password.bat')) {
        $existing = Join-Path $LivePackageDir $name
        if (Test-Path -LiteralPath $existing) { Copy-Item -LiteralPath $existing -Destination (Join-Path $PackageDir $name) -Force }
    }
    $BackupDir = & "$PSScriptRoot\install-local-package.ps1" -ProjectRoot $ProjectRoot -PackageDir $LivePackageDir -StageDir $PackageDir -Port ([int]$AppPort)
}

# ── ZIP ───────────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host ">>> Compressing to ZIP..." -ForegroundColor Cyan
$zipPath = "$DistDir\$AppName.zip"
$newZip = "$DistDir\$AppName-new-$([Guid]::NewGuid().ToString('N')).zip"
Compress-Archive -Path $PackageDir -DestinationPath $newZip
if (Test-Path -LiteralPath $zipPath) {
    if ($UpdatingLocal) { Move-Item -LiteralPath $zipPath -Destination (Join-Path $BackupDir "$AppName.zip") }
    else { Remove-Item -LiteralPath $zipPath -Force }
}
Move-Item -LiteralPath $newZip -Destination $zipPath

$zipMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
$dirMB = [math]::Round((Get-ChildItem $PackageDir -Recurse | Measure-Object -Property Length -Sum).Sum / 1MB, 1)

Write-Host ""
Write-Host "=======================================" -ForegroundColor Green
Write-Host " Package ready!" -ForegroundColor Green
Write-Host " ZIP : $zipPath  ($zipMB MB)" -ForegroundColor Green
Write-Host " Size: $dirMB MB (uncompressed)" -ForegroundColor Green
Write-Host "=======================================" -ForegroundColor Green
Write-Host ""
Write-Host "Distribution steps:"
if ($UpdatingLocal) {
    Write-Host "  Installed package updated: $LivePackageDir"
    Write-Host "  Previous code and database backup: $BackupDir"
    Write-Host '  Existing accounts, media, favorites and watch progress were preserved.'
    $checkedStageRoot = [IO.Path]::GetFullPath($stageRoot)
    if ([IO.Path]::GetDirectoryName($checkedStageRoot) -ne $resolvedDist -or !(Split-Path $checkedStageRoot -Leaf).StartsWith('.package-local-')) { throw 'Unsafe staging cleanup path.' }
    Remove-Item -LiteralPath $checkedStageRoot -Recurse -Force
}
if ($UseCurrentLibrary) {
    Write-Host "  1. Extract $AppName.zip on this PC; keep the original media folders"
    Write-Host "  2. Close the development server (same port)"
    Write-Host "  3. Double-click start.bat and log in with your existing account"
} else {
    Write-Host "  1. Send $AppName.zip to the target PC"
    Write-Host "  2. Extract the ZIP"
    Write-Host "  3. Install Node.js if needed -> https://nodejs.org"
    Write-Host "  4. Double-click start.bat"
}
Write-Host ""
