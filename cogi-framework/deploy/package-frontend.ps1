$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$workspaceRoot = Split-Path -Parent $repoRoot
$artifactName = "cogi-frontend-phase2-src-{0}.tar.gz" -f (Get-Date -Format "yyyyMMdd-HHmmss")
$artifactPath = Join-Path $workspaceRoot $artifactName

if (Test-Path $artifactPath) {
  Remove-Item $artifactPath -Force
}

$exclude = @(
  "--exclude=.git",
  "--exclude=.git/*",
  "--exclude=node_modules",
  "--exclude=node_modules/*",
  "--exclude=dist",
  "--exclude=dist/*",
  "--exclude=dist-ssr",
  "--exclude=dist-ssr/*",
  "--exclude=.env",
  "--exclude=.env.*",
  "--exclude=deploy/frontend.env",
  "--exclude=logs",
  "--exclude=logs/*",
  "--exclude=*.log",
  "--exclude=*.zip",
  "--exclude=*.tar",
  "--exclude=*.tar.gz"
)

Push-Location $workspaceRoot
try {
  & tar -czf $artifactPath @exclude "cogi-framework"
}
finally {
  Pop-Location
}

Write-Output "Package created: $artifactPath"
