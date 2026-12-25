<#
.SYNOPSIS
    Windows PC에서 Synology DS225+ (linux/amd64, 2GB RAM)용 Docker 이미지를 빌드해 .tar 파일로 내보냅니다.
.USAGE
    powershell -ExecutionPolicy Bypass -File scripts\build-nas-docker.ps1
#>
param(
    [string]$ImageTag = "ghcr.io/juminwoo-private/mediaarchive:latest",
    [string]$OutputPath = "dist\media-archive-ds225.tar"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path $PSScriptRoot -Parent
Set-Location $ProjectRoot

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker가 설치되어 있지 않습니다. Docker Desktop을 설치하거나 GitHub Actions(.github/workflows/docker-nas.yml)로 이미지를 빌드해 주세요."
}

$fullOutput = if ([System.IO.Path]::IsPathRooted($OutputPath)) { $OutputPath } else { Join-Path $ProjectRoot $OutputPath }
$outDir = Split-Path $fullOutput -Parent
if (-not (Test-Path -LiteralPath $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

Write-Host ">>> [1/2] Synology DS225+용 linux/amd64 이미지 빌드 중: $ImageTag" -ForegroundColor Cyan
docker build --platform linux/amd64 -t $ImageTag .
if ($LASTEXITCODE -ne 0) { throw "Docker 빌드에 실패했습니다." }

Write-Host ">>> [2/2] NAS 가져오기용 .tar 저장 중: $fullOutput" -ForegroundColor Cyan
docker save -o $fullOutput $ImageTag
if ($LASTEXITCODE -ne 0) { throw "docker save에 실패했습니다." }

$sizeMB = [Math]::Round((Get-Item -LiteralPath $fullOutput).Length / 1MB, 1)
Write-Host ""
Write-Host "완료! ($sizeMB MB) -> $fullOutput" -ForegroundColor Green
Write-Host "이 파일을 NAS로 복사한 뒤 DSM [Container Manager -> 이미지 -> 작업 -> 가져오기 -> 파일에서 추가]로 불러오세요." -ForegroundColor Gray
