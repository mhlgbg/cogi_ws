$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$workspaceRoot = Split-Path -Parent $repoRoot
$artifactName = "cogi-backend-phase1-src-{0}.tar.gz" -f (Get-Date -Format "yyyyMMdd-HHmmss")
$artifactPath = Join-Path $workspaceRoot $artifactName

if (Test-Path $artifactPath) {
  Remove-Item $artifactPath -Force
}

function Get-ArtifactEntries([string]$path) {
  $lines = @(& tar -tzf $path 2>$null)
  if (-not $lines -or $LASTEXITCODE -ne 0) {
    throw "Failed to read artifact entries: $path"
  }

  return $lines | ForEach-Object { "$_".Replace('\', '/').Trim() } | Where-Object { $_ }
}

function Get-WorkspaceApiModules([string]$backendRoot) {
  $apiRoot = Join-Path $backendRoot 'src\api'
  if (-not (Test-Path $apiRoot)) {
    throw "API root not found: $apiRoot"
  }

  return Get-ChildItem $apiRoot -Directory | Select-Object -ExpandProperty Name | Sort-Object -Unique
}

function Get-ArtifactApiModules([string[]]$artifactEntries) {
  $moduleNames = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $artifactEntries) {
    if ($entry -match '^cogi-admin/src/api/([^/]+)/') {
      [void]$moduleNames.Add($Matches[1])
    }
  }

  return @($moduleNames) | Sort-Object
}

function Get-WorkspaceMigrationFiles([string]$backendRoot) {
  $migrationRoot = Join-Path $backendRoot 'database\migrations'
  if (-not (Test-Path $migrationRoot)) {
    return @()
  }

  return Get-ChildItem $migrationRoot -File | Select-Object -ExpandProperty Name | Sort-Object -Unique
}

function Get-ArtifactMigrationFiles([string[]]$artifactEntries) {
  $migrationNames = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $artifactEntries) {
    if ($entry -match '^cogi-admin/database/migrations/([^/]+)$') {
      [void]$migrationNames.Add($Matches[1])
    }
  }

  return @($migrationNames) | Sort-Object
}

$exclude = @(
  "--exclude=cogi-admin/.git",
  "--exclude=cogi-admin/.git/*",
  "--exclude=cogi-admin/node_modules",
  "--exclude=cogi-admin/node_modules/*",
  "--exclude=cogi-admin/dist",
  "--exclude=cogi-admin/dist/*",
  "--exclude=cogi-admin/build",
  "--exclude=cogi-admin/build/*",
  "--exclude=cogi-admin/.tmp",
  "--exclude=cogi-admin/.tmp/*",
  "--exclude=cogi-admin/.cache",
  "--exclude=cogi-admin/.cache/*",
  "--exclude=cogi-admin/.strapi",
  "--exclude=cogi-admin/.strapi/*",
  "--exclude=cogi-admin/.env",
  "--exclude=cogi-admin/.env.*",
  "--exclude=cogi-admin/deploy/backend.env",
  "--exclude=cogi-admin/storage",
  "--exclude=cogi-admin/storage/*",
  "--exclude=cogi-admin/public/uploads",
  "--exclude=cogi-admin/public/uploads/*",
  "--exclude=cogi-admin/logs",
  "--exclude=cogi-admin/logs/*",
  "--exclude=cogi-admin/*.log",
  "--exclude=cogi-admin/*.sqlite",
  "--exclude=cogi-admin/*.sqlite3",
  "--exclude=cogi-admin/*.zip",
  "--exclude=cogi-admin/*.tar",
  "--exclude=cogi-admin/*.tar.gz"
)

Push-Location $workspaceRoot
try {
  & tar -czf $artifactPath @exclude "cogi-admin"

  $artifactEntries = Get-ArtifactEntries $artifactPath
  $workspaceModules = Get-WorkspaceApiModules $repoRoot
  $artifactModules = Get-ArtifactApiModules $artifactEntries
  $missingModules = @($workspaceModules | Where-Object { $_ -notin $artifactModules })

  $workspaceMigrations = Get-WorkspaceMigrationFiles $repoRoot
  $artifactMigrations = Get-ArtifactMigrationFiles $artifactEntries
  $missingMigrations = @($workspaceMigrations | Where-Object { $_ -notin $artifactMigrations })

  $requiredPaths = @(
    'cogi-admin/src/api/storage/routes/storage.ts',
    'cogi-admin/src/api/storage/controllers/storage.ts'
  )
  $missingRequiredPaths = @($requiredPaths | Where-Object { $_ -notin $artifactEntries })

  if ($missingModules.Count -gt 0 -or $missingMigrations.Count -gt 0 -or $missingRequiredPaths.Count -gt 0) {
    if (Test-Path $artifactPath) {
      Remove-Item $artifactPath -Force
    }

    if ($missingModules.Count -gt 0) {
      Write-Error ("Artifact validation failed: missing API modules: {0}" -f ($missingModules -join ', '))
    }

    if ($missingMigrations.Count -gt 0) {
      Write-Error ("Artifact validation failed: missing migration files: {0}" -f ($missingMigrations -join ', '))
    }

    if ($missingRequiredPaths.Count -gt 0) {
      Write-Error ("Artifact validation failed: missing required files: {0}" -f ($missingRequiredPaths -join ', '))
    }

    exit 1
  }

  Write-Output ("Workspace API modules: {0}" -f $workspaceModules.Count)
  Write-Output ("Artifact API modules: {0}" -f $artifactModules.Count)
  Write-Output ("Workspace migration files: {0}" -f $workspaceMigrations.Count)
  Write-Output ("Artifact migration files: {0}" -f $artifactMigrations.Count)
}
finally {
  Pop-Location
}

Write-Output "Package created: $artifactPath"
