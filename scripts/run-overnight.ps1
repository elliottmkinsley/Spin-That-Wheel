# Waits for the Ollama download to land, installs it outside OneDrive so a
# gigabyte of binaries and models never gets synced to the cloud, starts the
# server, pulls the model, then runs the rewrite pass over the whole backlog.
#
#   powershell -ExecutionPolicy Bypass -File scripts/run-overnight.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

# Anything large lives here, well away from the synced project folder.
$home_ = Join-Path $env:LOCALAPPDATA 'SpinThatWheel'
$bin = Join-Path $home_ 'ollama'
$exe = Join-Path $bin 'ollama.exe'
$env:OLLAMA_MODELS = Join-Path $home_ 'models'
# Serve several batches at once; the 3080 Ti has room for an 8B model's slots.
$env:OLLAMA_NUM_PARALLEL = '4'
$env:OLLAMA_KEEP_ALIVE = '24h'
$env:OLLAMA_MAX_LOADED_MODELS = '1'

$zip = Join-Path $root '.cache/ollama/ollama.zip'
$model = if ($args.Count -ge 1) { $args[0] } else { 'llama3.1:8b' }

if (-not (Test-Path $exe)) {
  Write-Output 'waiting for the ollama download to finish...'
  $stableFor = 0
  $lastSize = -1
  while ($stableFor -lt 4) {
    if (-not (Test-Path $zip)) { Start-Sleep 10; continue }
    $size = (Get-Item $zip).Length
    if ($size -eq $lastSize -and $size -gt 100MB) { $stableFor++ } else { $stableFor = 0 }
    $lastSize = $size
    Start-Sleep 15
  }
  Write-Output ("download settled at {0} MB, extracting..." -f [math]::Round($lastSize / 1MB, 0))

  New-Item -ItemType Directory -Force -Path $bin | Out-Null
  Expand-Archive -Path $zip -DestinationPath $bin -Force
  # The zip is only a staging copy, and it sits inside the synced folder.
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path $exe)) { throw "ollama.exe missing after extract, looked in $bin" }
Write-Output "ollama installed at $exe"

New-Item -ItemType Directory -Force -Path $env:OLLAMA_MODELS | Out-Null

$running = $false
try {
  Invoke-WebRequest -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 3 -UseBasicParsing | Out-Null
  $running = $true
} catch { }

if (-not $running) {
  Write-Output 'starting the ollama server...'
  Start-Process -FilePath $exe -ArgumentList 'serve' -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep 3
    try {
      Invoke-WebRequest -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 3 -UseBasicParsing | Out-Null
      $running = $true
      break
    } catch { }
  }
}
if (-not $running) { throw 'ollama server never came up on port 11434' }
Write-Output 'server is up'

Write-Output "pulling $model (this is a few GB the first time)..."
& $exe pull $model
if ($LASTEXITCODE -ne 0) { throw "pull failed for $model" }

Write-Output "`n--- starting the rewrite pass ---`n"
npx tsx scripts/rewrite-questions.ts --source both --model $model --batch 10
