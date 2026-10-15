# Install an already built local package without replacing any live user data.
param(
    [Parameter(Mandatory)][string]$ProjectRoot,
    [Parameter(Mandatory)][string]$PackageDir,
    [Parameter(Mandatory)][string]$StageDir,
    [Parameter(Mandatory)][int]$Port
)
$ErrorActionPreference = 'Stop'
$ProjectRoot = [IO.Path]::GetFullPath($ProjectRoot)
$PackageDir = [IO.Path]::GetFullPath($PackageDir)
$StageDir = [IO.Path]::GetFullPath($StageDir)
$distRoot = Join-Path $ProjectRoot 'dist'
$stageParent = Split-Path $StageDir -Parent
if ($PackageDir -ne (Join-Path $distRoot 'MediaServer-Local') -or
    (Split-Path $stageParent -Parent) -ne $distRoot -or
    !(Split-Path $stageParent -Leaf).StartsWith('.package-local-') -or
    (Split-Path $StageDir -Leaf) -ne 'MediaServer-Local') { throw 'Unsafe local package update paths.' }
foreach ($required in @('.next\BUILD_ID', 'node_modules', 'server.js', 'package.json', 'prisma\schema.prisma', 'prisma\dev.db')) {
    if (!(Test-Path -LiteralPath (Join-Path $StageDir $required))) { throw "Incomplete staged package: $required" }
}

$expectedServerPath = Join-Path $PackageDir 'server.js'
function Find-PackageServerProcessId {
    param([int]$StartingProcessId)
    $currentProcessId = $StartingProcessId
    $visited = @{}
    for ($depth = 0; $depth -lt 12 -and $currentProcessId -gt 0; $depth++) {
        if ($visited.ContainsKey($currentProcessId)) { break }
        $visited[$currentProcessId] = $true
        $process = Get-CimInstance Win32_Process -Filter "ProcessId = $currentProcessId" -ErrorAction SilentlyContinue
        if (!$process) { break }
        if ($process.Name -eq 'node.exe' -and
            $process.CommandLine -match ([regex]::Escape($expectedServerPath) + '("|\s|$)')) {
            return [int]$process.ProcessId
        }
        $currentProcessId = [int]$process.ParentProcessId
    }
    return $null
}

# Stop only the Node server launched by this package; never stop other projects.
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$serverProcessId = $null
if ($listener) {
    $serverProcessId = Find-PackageServerProcessId -StartingProcessId $listener.OwningProcess
    if ($null -eq $serverProcessId) {
        throw "Port $Port is used by another server. It was left unchanged."
    }
}
$backupDir = Join-Path $distRoot ('MediaServer-Local-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 6))
New-Item -ItemType Directory -Path $backupDir | Out-Null
node "$ProjectRoot\scripts\copy-local-library.cjs" (Join-Path $backupDir 'library-before.db') $PackageDir --snapshot-only --require-idle | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Library backup failed; the installed server was left unchanged.' }
foreach ($name in @('.env', 'secret.key', 'server.bat', 'start.bat')) {
    Copy-Item -LiteralPath (Join-Path $PackageDir $name) -Destination (Join-Path $backupDir $name)
}

# public/media, the live DB, environment, key and launch scripts are excluded.
$relativeItems = @('.next', 'node_modules', 'server.js', 'package.json', 'prisma\schema.prisma', 'scripts\reset-password.cjs')
$relativeItems += @(Get-ChildItem -LiteralPath (Join-Path $StageDir 'public') -Force |
    Where-Object { $_.Name -ne 'media' } | ForEach-Object { 'public\' + $_.Name })
$obsoleteRelativeItems = @(
    'app', 'components', 'docs', 'lib', 'tests', 'yt_dlp_plugins',
    'AGENTS.md', 'CLAUDE.md', 'RULES.md', 'README.md', 'check-job.js',
    'dev.db', 'err.html', 'eslint.config.mjs', 'instrumentation.ts',
    'list-users.ts', 'next.config.ts', 'package-lock.json', 'proxy.ts',
    'tsconfig.json', 'tsconfig.tsbuildinfo'
)
$obsoleteRelativeItems += @(Get-ChildItem -LiteralPath $PackageDir -File -Force |
    Where-Object { $_.Name -match '^(test.*\.(js|ts)|missav_cookies_.*\.txt|curl_output.*\.html)$' } |
    ForEach-Object { $_.Name })
$obsoleteRelativeItems = @($obsoleteRelativeItems | Select-Object -Unique)
$installed = @()
$moved = @()
$serverStopped = $false
function Start-InstalledServer {
    param([string]$LogPrefix)
    # Detached Node spawning closes inherited terminal pipes, so packaging can
    # finish while the restarted server continues to run in the background.
    node "$ProjectRoot\scripts\start-local-server.cjs" $PackageDir (Join-Path $backupDir $LogPrefix)
    if ($LASTEXITCODE -ne 0) { throw 'Starting the package server failed.' }
    $deadline = (Get-Date).AddSeconds(60)
    $lastProbeError = 'No HTTP response'
    do {
        $activeListener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($activeListener) {
            $activePackageProcessId = Find-PackageServerProcessId -StartingProcessId $activeListener.OwningProcess
            if ($null -eq $activePackageProcessId) {
                throw "Port $Port was taken by another server while restarting the package."
            }
        }
        try {
            # A cold production page can take several seconds to load modules.
            if ($activeListener) {
                $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 10
                if ($response.StatusCode -eq 200) { return }
            }
        } catch { $lastProbeError = $_.Exception.Message; Start-Sleep -Milliseconds 250 }
    } while ((Get-Date) -lt $deadline)
    throw "Server did not become ready: $lastProbeError. See $backupDir\$LogPrefix-stderr.log."
}
try {
    if ($null -ne $serverProcessId) {
        # The listener can be a child of server.js. Stop it before its
        # package-owned ancestor so it cannot survive the code swap.
        @($listener.OwningProcess, $serverProcessId) | Select-Object -Unique | ForEach-Object {
            Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue
        }
        $serverStopped = $true
        @($listener.OwningProcess, $serverProcessId) | Select-Object -Unique | ForEach-Object {
            Wait-Process -Id $_ -Timeout 15 -ErrorAction SilentlyContinue
        }
    }
    # Refresh the ZIP's snapshot at the moment of installation. The live DB stays.
    $stageDb = Join-Path $StageDir 'prisma\dev.db'
    foreach ($dbFile in @($stageDb, "$stageDb-wal", "$stageDb-shm")) {
        if (Test-Path -LiteralPath $dbFile) { Remove-Item -LiteralPath $dbFile -Force }
    }
    node "$ProjectRoot\scripts\copy-local-library.cjs" $stageDb $PackageDir | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Refreshing the archive library snapshot failed.' }
    $livePhotos = Join-Path $PackageDir 'public\media\persons'
    if (Test-Path -LiteralPath $livePhotos) {
        Copy-Item -LiteralPath $livePhotos -Destination (Join-Path $StageDir 'public\media') -Recurse -Force
    }
    foreach ($relative in $obsoleteRelativeItems) {
        $target = [IO.Path]::GetFullPath((Join-Path $PackageDir $relative))
        $backup = [IO.Path]::GetFullPath((Join-Path $backupDir $relative))
        if (!$target.StartsWith($PackageDir + '\', [StringComparison]::OrdinalIgnoreCase) -or
            !$backup.StartsWith($backupDir + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe cleanup path.' }
        if (Test-Path -LiteralPath $target) {
            New-Item -ItemType Directory -Path (Split-Path $backup -Parent) -Force | Out-Null
            Move-Item -LiteralPath $target -Destination $backup
            $moved += $relative
        }
    }
    foreach ($relative in $relativeItems) {
        $source = Join-Path $StageDir $relative
        $target = [IO.Path]::GetFullPath((Join-Path $PackageDir $relative))
        $backup = [IO.Path]::GetFullPath((Join-Path $backupDir $relative))
        if (!$target.StartsWith($PackageDir + '\', [StringComparison]::OrdinalIgnoreCase) -or
            !$backup.StartsWith($backupDir + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe code replacement path.' }
        if (Test-Path -LiteralPath $target) {
            New-Item -ItemType Directory -Path (Split-Path $backup -Parent) -Force | Out-Null
            Move-Item -LiteralPath $target -Destination $backup
            $moved += $relative
        }
        New-Item -ItemType Directory -Path (Split-Path $target -Parent) -Force | Out-Null
        # Record before copying so a partial copy is also removed on rollback.
        $installed += $relative
        Copy-Item -LiteralPath $source -Destination $target -Recurse
    }
    if ($serverStopped) { Start-InstalledServer 'updated-server' }
    Write-Host "Local package code updated. Backup: $backupDir" -ForegroundColor Green
} catch {
    $updateError = $_
    # A failed launch can still have a Node process holding the new code open.
    if ($serverStopped) {
        Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
            Where-Object { $_.CommandLine -match ([regex]::Escape((Join-Path $PackageDir 'server.js')) + '("|\s|$)') } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    }
    foreach ($relative in $installed) {
        $target = [IO.Path]::GetFullPath((Join-Path $PackageDir $relative))
        if (!$target.StartsWith($PackageDir + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe rollback cleanup path.' }
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
    }
    foreach ($relative in $moved) {
        Move-Item -LiteralPath (Join-Path $backupDir $relative) -Destination (Join-Path $PackageDir $relative)
    }
    if ($serverStopped) { Start-InstalledServer 'restored-server' }
    throw $updateError
}
Write-Output $backupDir
