$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$workspaceRoot = Split-Path -Parent $repoRoot
$artifactName = "cogi-nginx-phase2-src-{0}.tar.gz" -f (Get-Date -Format "yyyyMMdd-HHmmss")
$artifactPath = Join-Path $workspaceRoot $artifactName

if (Test-Path $artifactPath) {
  Remove-Item $artifactPath -Force
}

$exclude = @(
  "--exclude=.git",
  "--exclude=.git/*",
  "--exclude=deploy/nginx.env",
  "--exclude=*.log",
  "--exclude=*.zip",
  "--exclude=*.tar",
  "--exclude=*.tar.gz"
)

Push-Location $workspaceRoot
try {
  & tar -czf $artifactPath @exclude "cogi-nginx"
}
finally {
  Pop-Location
}

Write-Output "Package created: $artifactPath"
