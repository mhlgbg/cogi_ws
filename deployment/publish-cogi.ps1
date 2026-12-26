param(
  [string]$ReleaseId,
  [string]$ConfigPath,
  [switch]$SkipBuild,
  [switch]$NoUpload,
  [switch]$UploadOnly
)

$ErrorActionPreference = 'Stop'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}
$deploymentRoot = $PSScriptRoot
$repoRoot = Split-Path -Parent $deploymentRoot
$scope = Get-Content (Join-Path $deploymentRoot 'release-scope.json') -Raw | ConvertFrom-Json

if (-not $ConfigPath) {
  $ConfigPath = Join-Path $deploymentRoot 'publish.config.psd1'
}

function Get-ReleaseType([string[]]$paths) {
  $hasMigrations = @($paths | Where-Object { $_ -like 'cogi-admin/database/migrations/*' }).Count -gt 0
  $hasBackendApp = @($paths | Where-Object {
      $_ -like 'cogi-admin/src/*' -or $_ -like 'cogi-admin/package.json' -or $_ -like 'cogi-admin/package-lock.json'
    }).Count -gt 0
  $hasFrontendApp = @($paths | Where-Object {
      $_ -like 'cogi-framework/src/*' -or $_ -like 'cogi-framework/package.json' -or $_ -like 'cogi-framework/package-lock.json'
    }).Count -gt 0
  if ($hasMigrations) { return 'FULL_RELEASE' }
  if ($hasFrontendApp -and -not $hasBackendApp) { return 'FRONTEND_ONLY' }
  return 'APP_UPDATE'
}
if (Test-Path $ConfigPath) {
  $config = Import-PowerShellDataFile $ConfigPath
} else {
  $config = Import-PowerShellDataFile (Join-Path $deploymentRoot 'publish.config.psd1.example')
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Content, $utf8)
}

function Assert-ArtifactChecksum([string]$ArchivePath, [string]$ChecksumPath) {
  if (-not (Test-Path $ArchivePath)) { throw "Release archive not found: $ArchivePath" }
  if (-not (Test-Path $ChecksumPath)) { throw "Release checksum not found: $ChecksumPath" }
  $line = (Get-Content $ChecksumPath -Raw).Trim()
  $expected = ($line -split '\s+', 2)[0].Trim().ToLowerInvariant()
  $actual = (Get-FileHash $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($expected -ne $actual) { throw "Release archive checksum mismatch" }
}

function Invoke-Upload([string]$ArchivePath, [string]$ChecksumPath) {
  Assert-ArtifactChecksum $ArchivePath $ChecksumPath
  $remoteDir = $config.RemoteIncomingPath
  Invoke-Checked { ssh $config.SshHost "test -d '$remoteDir' && test -w '$remoteDir'" } "Remote incoming directory must already exist and be writable by the deployment user"
  Invoke-Checked { scp $ArchivePath "$($config.SshHost):$remoteDir/" } "Release upload failed"
  Invoke-Checked { scp $ChecksumPath "$($config.SshHost):$remoteDir/" } "Checksum upload failed"
  $archiveName = Split-Path $ArchivePath -Leaf
  $remoteHash = (& ssh $config.SshHost "sha256sum '$remoteDir/$archiveName' | awk '{print `$1}'").Trim()
  if (-not $remoteHash) { throw "Remote release checksum verification returned no value" }
  $localHash = (Get-FileHash $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($remoteHash -ne $localHash) { throw "Remote release checksum mismatch" }
}

$releaseIdWasProvided = -not [string]::IsNullOrWhiteSpace($ReleaseId)
if ($UploadOnly -and -not $releaseIdWasProvided) {
  throw "ReleaseId is required with -UploadOnly"
}

if (-not $ReleaseId) {
  $date = Get-Date -Format 'yyyyMMdd'
  $counter = 1
  $releaseRoot = Join-Path $config.OutputRoot 'releases'
  if (Test-Path $releaseRoot) {
    $existing = @(Get-ChildItem $releaseRoot -Directory -Filter "$date-*" | ForEach-Object { $_.Name })
    if ($existing.Count -gt 0) {
      $counter = (@($existing | ForEach-Object { [int](($_ -split '-')[-1]) }) | Measure-Object -Maximum).Maximum + 1
    }
  }
  $ReleaseId = '{0}-{1:D3}' -f $date, $counter
}
if ($ReleaseId -notmatch '^\d{8}-\d{3}$') {
  throw "ReleaseId must use yyyyMMdd-nnn format"
}

function Assert-Command([string]$name) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    throw "Required command not found: $name"
  }
}

function Invoke-Checked([scriptblock]$action, [string]$message) {
  & $action
  if ($LASTEXITCODE -ne 0) {
    throw $message
  }
}

function Get-ChangedPaths() {
  $tracked = @(& git --no-pager diff --name-only 2>$null)
  $staged = @(& git --no-pager diff --cached --name-only 2>$null)
  $untracked = @(& git ls-files --others --exclude-standard 2>$null)
  return @($tracked + $staged + $untracked | Where-Object { $_ } | Sort-Object -Unique)
}

function Get-ReleaseScopePaths() {
  $paths = @(Get-ChangedPaths)
  $baseline = $null
  if ($config.ProductionManifestPath -and (Test-Path $config.ProductionManifestPath)) {
    $baseline = (Get-Content $config.ProductionManifestPath -Raw | ConvertFrom-Json).gitHead
  } elseif ($config.InitialReleaseApproved -ne $true) {
    throw "ProductionManifestPath is required to compare source against the running Production release"
  }
  if ($baseline) {
    $known = @(& git cat-file -t $baseline 2>$null)
    if ($LASTEXITCODE -ne 0 -or $known -ne 'commit') {
      throw "Production Git baseline is not available locally: $baseline"
    }
    $paths += @(& git --no-pager diff --name-only "$baseline" HEAD 2>$null)
  }
  return @($paths | Where-Object { $_ } | Sort-Object -Unique)
}

function Test-AllowedPath([string]$path) {
  foreach ($allowed in $scope.allowedPaths) {
    if ($path -eq $allowed.TrimEnd('/')) { return $true }
    if ($allowed.EndsWith('/') -and $path.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

function Assert-DockerContextSecretsExcluded([string]$contextRoot) {
  $dockerIgnore = Join-Path $contextRoot '.dockerignore'
  if (-not (Test-Path $dockerIgnore)) { throw "Missing .dockerignore in $contextRoot" }
  $content = Get-Content $dockerIgnore -Raw
  foreach ($pattern in @('.env', '.env.*', '*.pem', '*.key', '*.crt')) {
    if ($pattern -eq '.env' -and $content -notmatch '(?m)^/?\.env\s*$') { throw "$dockerIgnore must exclude .env" }
    if ($pattern -eq '.env.*' -and $content -notmatch '(?m)^/?\.env\.\*\s*$') { throw "$dockerIgnore must exclude .env.*" }
    if ($pattern -notin @('.env', '.env.*') -and $content -notmatch [regex]::Escape($pattern)) { throw "$dockerIgnore must exclude $pattern" }
  }
}

if ($UploadOnly) {
  if (-not $ReleaseId) { throw "ReleaseId is required with -UploadOnly" }
  Assert-Command scp
  Assert-Command ssh
  $archivePath = Join-Path $config.OutputRoot "cogi-$ReleaseId.tar.gz"
  $checksumPath = Join-Path $config.OutputRoot "cogi-$ReleaseId.tar.gz.sha256"
  Invoke-Upload $archivePath $checksumPath
  Write-Output "Uploaded existing release without rebuild: $ReleaseId"
  exit 0
}

Assert-Command git
Assert-Command tar
Assert-Command scp
Assert-Command ssh

Push-Location $repoRoot
$releaseDir = $null
$releaseComplete = $false
try {
  $gitHead = (& git rev-parse HEAD).Trim()
  $changedPaths = @(Get-ReleaseScopePaths)
  $releaseType = Get-ReleaseType $changedPaths
  $outsideScope = @($changedPaths | Where-Object { -not (Test-AllowedPath $_) })
  if ($outsideScope.Count -gt 0) {
    throw "Release scope check failed. Unapproved changed paths:`n - $($outsideScope -join "`n - ")"
  }

  $backendPackage = Get-Content (Join-Path $repoRoot 'cogi-admin\package.json') -Raw | ConvertFrom-Json
  $frontendPackage = Get-Content (Join-Path $repoRoot 'cogi-framework\package.json') -Raw | ConvertFrom-Json
  Assert-DockerContextSecretsExcluded (Join-Path $repoRoot 'cogi-admin')
  Assert-DockerContextSecretsExcluded (Join-Path $repoRoot 'cogi-framework')
  $buildTime = (Get-Date).ToUniversalTime().ToString('o')
  $outputRoot = $config.OutputRoot
  $releaseDir = Join-Path $outputRoot "releases\$ReleaseId"
  $bundleDir = Join-Path $releaseDir $ReleaseId
  $archivePath = Join-Path $outputRoot "cogi-$ReleaseId.tar.gz"
  if (Test-Path $releaseDir) { throw "Release already exists: $releaseDir" }
  New-Item -ItemType Directory -Force -Path $bundleDir | Out-Null

  $backendImage = "cogi-backend:$ReleaseId"
  $frontendImage = "cogi-frontend:$ReleaseId"
  $backendSourceArchive = Join-Path $bundleDir 'backend-source.tar.gz'
  $frontendSourceArchive = Join-Path $bundleDir 'frontend-source.tar.gz'
  $backendExcludes = @(
    '--exclude=*/node_modules',
    '--exclude=*/node_modules/*',
    '--exclude=*/.cogi-devtool-backups',
    '--exclude=*/.cogi-devtool-backups/*',
    '--exclude=*/dist',
    '--exclude=*/dist/*',
    '--exclude=cogi-admin/build',
    '--exclude=cogi-admin/.tmp',
    '--exclude=cogi-admin/.cache',
    '--exclude=cogi-admin/.strapi',
    '--exclude=*/.env',
    '--exclude=*/.env.*',
    '--exclude=*/database-password',
    '--exclude=*.pem',
    '--exclude=*.key',
    '--exclude=*.crt',
    '--exclude=*.sqlite',
    '--exclude=*.sqlite3',
    '--exclude=cogi-admin/storage',
    '--exclude=cogi-admin/public/uploads',
    '--exclude=cogi-admin/logs'
  )
  $frontendExcludes = @(
    '--exclude=*/node_modules',
    '--exclude=*/node_modules/*',
    '--exclude=*/.cogi-devtool-backups',
    '--exclude=*/.cogi-devtool-backups/*',
    '--exclude=*/dist',
    '--exclude=*/dist/*',
    '--exclude=cogi-framework/dist-ssr',
    '--exclude=*/.env',
    '--exclude=*/.env.*',
    '--exclude=*.pem',
    '--exclude=*.key',
    '--exclude=*.crt',
    '--exclude=cogi-framework/logs'
  )
  Push-Location $repoRoot
  try {
    Invoke-Checked { tar -czf $backendSourceArchive @backendExcludes 'cogi-admin' } "Backend source packaging failed"
    Invoke-Checked { tar -czf $frontendSourceArchive @frontendExcludes 'cogi-framework' } "Frontend source packaging failed"
  } finally {
    Pop-Location
  }
  foreach ($artifact in @($backendSourceArchive, $frontendSourceArchive)) {
    if (-not (Test-Path $artifact) -or (Get-Item $artifact).Length -eq 0) {
      throw "Source artifact is missing or empty: $artifact"
    }
  }

  Copy-Item (Join-Path $repoRoot 'cogi-admin\docker-compose.backend.yml') (Join-Path $bundleDir 'docker-compose.backend.yml') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-nginx\docker-compose.phase2.yml') (Join-Path $bundleDir 'docker-compose.phase2.yml') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-nginx\nginx.gateway.conf') (Join-Path $bundleDir 'nginx.gateway.conf') -Force
  Copy-Item (Join-Path $deploymentRoot 'production.env.example') (Join-Path $bundleDir 'production.env.example') -Force
  Copy-Item (Join-Path $deploymentRoot 'production-topology.json') (Join-Path $bundleDir 'production-topology.json') -Force
  $releaseAutomationDir = Join-Path $bundleDir 'deployment'
  New-Item -ItemType Directory -Force -Path $releaseAutomationDir | Out-Null
  foreach ($fileName in @('deploy-cogi.sh', 'rollback-cogi.sh', 'install-ubuntu.sh', 'compose.backend.release.override.yml', 'compose.frontend.release.override.yml', 'production.env.example', 'production-topology.json', 'release-scope.json', 'README.md')) {
    Copy-Item (Join-Path $deploymentRoot $fileName) (Join-Path $releaseAutomationDir $fileName) -Force
  }
  $handoffRoot = Join-Path $bundleDir 'source-handoff'
  New-Item -ItemType Directory -Force -Path (Join-Path $handoffRoot 'cogi-admin\src\api\platform\controllers') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $handoffRoot 'cogi-admin\src\api\platform\routes') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $handoffRoot 'cogi-framework\src\platform\pages') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $handoffRoot 'cogi-framework\src\platform\routes') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $handoffRoot 'cogi-framework\src\platform\services') | Out-Null
  Copy-Item (Join-Path $repoRoot 'cogi-admin\Dockerfile') (Join-Path $handoffRoot 'cogi-admin\Dockerfile') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-admin\src\api\platform\controllers\platform.ts') (Join-Path $handoffRoot 'cogi-admin\src\api\platform\controllers\platform.ts') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-admin\src\api\platform\routes\platform.ts') (Join-Path $handoffRoot 'cogi-admin\src\api\platform\routes\platform.ts') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-framework\Dockerfile') (Join-Path $handoffRoot 'cogi-framework\Dockerfile') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-framework\src\platform\pages\PlatformSystemInfoPage.jsx') (Join-Path $handoffRoot 'cogi-framework\src\platform\pages\PlatformSystemInfoPage.jsx') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-framework\src\platform\routes\platformRoutes.js') (Join-Path $handoffRoot 'cogi-framework\src\platform\routes\platformRoutes.js') -Force
  Copy-Item (Join-Path $repoRoot 'cogi-framework\src\platform\services\platformApi.js') (Join-Path $handoffRoot 'cogi-framework\src\platform\services\platformApi.js') -Force

  $migrationRoot = Join-Path $repoRoot 'cogi-admin\database\migrations'
  $migrations = @(Get-ChildItem $migrationRoot -File -Filter '*.js' | Select-Object -ExpandProperty Name | Sort-Object)
  $scopeMigrations = @($changedPaths | Where-Object { $_ -like 'cogi-admin/database/migrations/*' })
  $manifest = [ordered]@{
    manifestVersion = 1
    releaseId = $ReleaseId
    packagedAtUtc = $buildTime
    gitHead = $gitHead
    sourceDirty = $changedPaths.Count -gt 0
    changedPaths = $changedPaths
    approvedComponents = $scope.releaseComponents
    backend = @{ version = $backendPackage.version; image = $backendImage; sourceArtifact = 'backend-source.tar.gz'; buildContext = 'cogi-admin' }
    frontend = @{ version = $frontendPackage.version; image = $frontendImage; sourceArtifact = 'frontend-source.tar.gz'; buildContext = 'cogi-framework' }
    buildOn = 'ubuntu-production-host'
    releaseType = $releaseType
    migrations = $migrations
    releaseMigrations = $scopeMigrations
    featureSeedCommands = $scope.featureSeedCommands
  }
  $manifestPath = Join-Path $bundleDir 'manifest.json'
  Write-Utf8NoBom $manifestPath ($manifest | ConvertTo-Json -Depth 8)

  $checksums = Join-Path $bundleDir 'SHA256SUMS.txt'
  $bundleDirRoot = [System.IO.Path]::GetFullPath($bundleDir).TrimEnd('\', '/')
  $checksumLines = @(Get-ChildItem $bundleDir -Recurse -File | Where-Object Name -ne 'SHA256SUMS.txt' | Sort-Object FullName | ForEach-Object {
    $fullPath = [System.IO.Path]::GetFullPath($_.FullName)
    if (-not $fullPath.StartsWith($bundleDirRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "Cannot compute checksum relative path for $fullPath"
    }
    $relative = $fullPath.Substring($bundleDirRoot.Length + 1).Replace('\', '/')
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $relative"
  })
  Write-Utf8NoBom $checksums (($checksumLines -join "`n") + "`n")

  $tarWorking = Join-Path $outputRoot 'releases'
  Push-Location $tarWorking
  try {
    Invoke-Checked { tar -czf $archivePath (Join-Path $ReleaseId $ReleaseId) } "Release archive creation failed"
  } finally { Pop-Location }
  $archiveHash = (Get-FileHash $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $archiveChecksumPath = Join-Path $outputRoot "cogi-$ReleaseId.tar.gz.sha256"
  Write-Utf8NoBom $archiveChecksumPath "$archiveHash  cogi-$ReleaseId.tar.gz`n"

  if (-not $NoUpload) {
    Invoke-Upload $archivePath $archiveChecksumPath
  }

  Write-Output "Release ID: $ReleaseId"
  Write-Output "Archive: $archivePath"
  Write-Output "SHA-256: $archiveHash"
  Write-Output "Git HEAD: $gitHead"
  Write-Output "Dirty source: $($changedPaths.Count -gt 0)"
  $releaseComplete = $true
} finally {
  Pop-Location
  if (-not $releaseComplete -and $releaseDir -and (Test-Path $releaseDir)) {
    Remove-Item -Recurse -Force $releaseDir
  }
}
