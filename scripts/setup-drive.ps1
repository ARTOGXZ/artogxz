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
  # The version and its SHA-256 are fixed here (from nodejs.org's SHASUMS256.txt for that
  # release), so a changed or replaced download is refused.
  $version = 'v24.23.0'
  $pinned = @{ 'x64' = '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772'; 'arm64' = 'aae1d7736df4a9ba8d29aa4e15690b067f3444d19c1988ffddc9edfa7e9fc348' }
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $cache = Join-Path $env:LOCALAPPDATA 'PortableAI-setup'
  New-Item -ItemType Directory -Force -Path $cache | Out-Null
  $file = "node-$version-win-$arch.zip"
  $nodeDir = Join-Path $cache ($file -replace '\.zip$', '')
  if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
    Write-Host "Downloading Node.js for the setup ($file)..."
    $zip = Join-Path $cache $file
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$version/$file" -OutFile $zip
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $pinned[$arch].ToUpper()) { Remove-Item $zip; throw 'The Node.js download does not match its checksum, so it was deleted. Run this again.' }
    # Only names inside the folder: nothing absolute and no "..".
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $z = [System.IO.Compression.ZipFile]::OpenRead($zip)
    try {
      foreach ($e in $z.Entries) {
        $n = $e.FullName
        if ($n -match '^[\\/]' -or $n -match '^[A-Za-z]:' -or (($n -split '[\\/]') -contains '..')) { throw "The Node.js download has an unsafe file name ($n), so it was not unpacked." }
      }
    } finally { $z.Dispose() }
    Expand-Archive -Force $zip $cache
    Remove-Item $zip
  }
  $env:Path = "$nodeDir;$env:Path"
  $node = Join-Path $nodeDir 'node.exe'
}

# 3. The one library the setup needs (reading zip files), exactly as pinned in package-lock.json
#    (npm ci checks each package's integrity hash; install scripts are not run).
if (-not (Test-Path (Join-Path $Here 'node_modules\yauzl'))) {
  & npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
}

# 4. Build the drive
& $node (Join-Path $Here 'scripts\make-drive.js') $drive --yes @args
exit $LASTEXITCODE
