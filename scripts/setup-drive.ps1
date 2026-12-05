# Builds an Aeva drive on Windows. Started by SETUP-DRIVE-WINDOWS.bat.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Here = Split-Path $PSScriptRoot -Parent
Set-Location $Here
Write-Host "Aeva drive setup`n"

# 1. Pick the USB drive (any lettered drive except the Windows drive)
$system = $env:SystemDrive.TrimEnd(':')
$drives = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveLetter -ne $system -and $_.DriveType -in 'Removable', 'Fixed' -and $_.Size -gt 0 } | Sort-Object DriveLetter)
if ($drives.Count -eq 0) {
  Write-Host 'No USB drive found. Plug it in and run this again.'
  exit 1
}
for ($i = 0; $i -lt $drives.Count; $i++) {
  $d = $drives[$i]
  Write-Host ("  [{0}] {1}:  {2}  ({3}, {4:N1} GB free of {5:N1} GB)" -f ($i + 1), $d.DriveLetter, $d.FileSystemLabel, $d.FileSystem, ($d.SizeRemaining / 1GB), ($d.Size / 1GB))
}
$pick = Read-Host "`nWhich drive should Aeva go on? Enter the number"
$index = 0
if (-not [int]::TryParse($pick, [ref]$index) -or $index -lt 1 -or $index -gt $drives.Count) {
  Write-Host 'No drive chosen.'
  exit 1
}
$drive = "$($drives[$index - 1].DriveLetter):\"

# 2. Node.js 20+ (downloaded into a cache folder if this PC doesn't have it)
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
$ok = $false
if ($node) { & $node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)"; $ok = ($LASTEXITCODE -eq 0) }
if (-not $ok) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $cache = Join-Path $env:LOCALAPPDATA 'PortableAI-setup'
  New-Item -ItemType Directory -Force -Path $cache | Out-Null
  $base = 'https://nodejs.org/dist/latest-v24.x'
  $sums = (Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content -split "`n"
  $line = $sums | Where-Object { $_ -match "win-$arch\.zip$" } | Select-Object -First 1
  $hash, $file = ($line -split '\s+')[0, 1]
  $nodeDir = Join-Path $cache ($file -replace '\.zip$', '')
  if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
    Write-Host "Downloading Node.js for the setup ($file)..."
    $zip = Join-Path $cache $file
    Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $zip
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $hash.ToUpper()) { throw 'Node.js download is corrupted. Run again.' }
    Expand-Archive -Force $zip $cache
    Remove-Item $zip
  }
  $env:Path = "$nodeDir;$env:Path"
  $node = Join-Path $nodeDir 'node.exe'
}

# 3. The one library the setup needs (unpacking zip files)
if (-not (Test-Path (Join-Path $Here 'node_modules\extract-zip'))) {
  & npm install --omit=dev --no-audit --no-fund --no-update-notifier
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
}

# 4. Build the drive
& $node (Join-Path $Here 'scripts\make-drive.js') $drive --yes @args
exit $LASTEXITCODE
