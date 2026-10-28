param([string]$InstallDir = "D:/MediaArchiveData/tools/lyrics-align")
$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path $PSScriptRoot -Parent
$resolvedInstall = [IO.Path]::GetFullPath($InstallDir)
New-Item -ItemType Directory -Force -Path $resolvedInstall | Out-Null
$python = Join-Path $resolvedInstall '.venv/Scripts/python.exe'
if (!(Test-Path -LiteralPath $python)) {
    py -3.12 -m venv (Join-Path $resolvedInstall '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is required.' }
}
# 2.8 retains the native CTC aligner; 2.9 removed this API.
& $python -m pip install torch==2.8.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE -ne 0) { throw 'Installing the alignment runtime failed.' }
& $python -m pip install numpy==2.2.6 uroman==1.3.1.1 cmudict==1.1.3 demucs==4.0.1 soundfile==0.13.1
if ($LASTEXITCODE -ne 0) { throw 'Installing the lyric normalization tools failed.' }
& $python (Join-Path $ProjectRoot 'scripts/align-lyrics.py') --model-dir (Join-Path $resolvedInstall 'models') --download
if ($LASTEXITCODE -ne 0) { throw 'Preparing the MMS alignment model failed.' }
& $python (Join-Path $ProjectRoot 'scripts/align-lyrics.py') --model-dir (Join-Path $resolvedInstall 'models') --download-vocals
if ($LASTEXITCODE -ne 0) { throw 'Preparing the vocal separation model failed.' }
[IO.File]::WriteAllText((Join-Path $resolvedInstall 'ready.json'), '{"version":2,"model":"mms-fa","torch":"2.8.0","vocals":"htdemucs"}')
Write-Host "Lyrics alignment ready: $resolvedInstall"
Write-Host "Set LYRICS_ALIGN_DIR=$resolvedInstall if this is not beside WHISPER_DIR."
