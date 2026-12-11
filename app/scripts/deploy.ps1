<#
.SYNOPSIS
  Build and deploy the Logikchain web app (app/dist) to Firebase Hosting.

.PARAMETER Env
  Target environment: dev | test | prod. Defaults to dev.

.PARAMETER Project
  Optional Firebase project ID or alias override (defaults to -Env, e.g. dev -> logikchain-com in .firebaserc).

.PARAMETER Channel
  Optional Firebase Hosting preview channel ID. When set, deploys to a preview channel instead of live.

.PARAMETER Clean
  Remove app/dist before building.

.PARAMETER SkipBuild
  Skip the Vite build step and deploy existing app/dist directly.

.PARAMETER Force
  Skip confirmation prompt when deploying to prod.

.PARAMETER Interactive
  Do not pass --non-interactive to the Firebase CLI.

.EXAMPLE
  .\app\scripts\deploy.ps1
  .\app\scripts\deploy.ps1 -Env dev -Clean
  .\app\scripts\deploy.ps1 -Channel pr-preview
  .\app\scripts\deploy.ps1 -Env prod -Force
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet("dev", "test", "prod")]
  [string]$Env = "dev",

  [string]$Project,

  [string]$Channel,

  [switch]$Clean,

  [switch]$SkipBuild,

  [switch]$Force,

  [switch]$Interactive
)

$ErrorActionPreference = "Stop"

$AppDir = (Get-Item $PSScriptRoot).Parent.FullName
$RepoRoot = (Get-Item $AppDir).Parent.FullName
$TargetProject = if ($Project) { $Project } else { $Env }

$buildScripts = @{
  "dev"  = "build:dev"
  "test" = "build:test"
  "prod" = "build:prod"
}
$buildScript = $buildScripts[$Env]

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Logikchain Web App -> Firebase Hosting" -ForegroundColor Cyan
Write-Host " Env: $Env | Project: $TargetProject$(if ($Channel) { " | Channel: $Channel" })" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if ($Env -eq "prod" -and -not $Channel -and -not $Force) {
  Write-Host "WARNING: You are about to deploy to PRODUCTION live hosting!" -ForegroundColor Red
  $confirm = Read-Host "Type 'yes' to continue"
  if ($confirm -ne "yes") {
    Write-Host "Deployment aborted." -ForegroundColor Yellow
    exit 0
  }
}

# 1. Build app/dist
if (-not $SkipBuild) {
  Push-Location $AppDir
  try {
    if (-not (Test-Path "node_modules")) {
      Write-Host "Installing dependencies in app/..." -ForegroundColor Gray
      npm install
      if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
    }

    if ($Clean -and (Test-Path "dist")) {
      Write-Host "Cleaning app/dist..." -ForegroundColor Yellow
      Remove-Item -Path "dist" -Recurse -Force
    }

    Write-Host "Running npm run $buildScript..." -ForegroundColor Cyan
    npm run $buildScript
    if ($LASTEXITCODE -ne 0) { throw "Build failed (npm run $buildScript)." }
  }
  finally {
    Pop-Location
  }
} else {
  Write-Host "Skipping build (-SkipBuild)." -ForegroundColor Yellow
}

$indexPath = Join-Path $AppDir "dist\index.html"
if (-not (Test-Path $indexPath)) {
  throw "Build output not found at $indexPath. Run without -SkipBuild first."
}

# 2. Deploy from repo root where firebase.json and .firebaserc live
$firebaseCmd = Get-Command firebase -ErrorAction SilentlyContinue
if (-not $firebaseCmd) {
  throw "Firebase CLI ('firebase') not found in PATH. Install with: npm install -g firebase-tools"
}

if ($Channel) {
  $firebaseArgs = @("hosting:channel:deploy", $Channel, "--project", $TargetProject)
} else {
  $firebaseArgs = @("deploy", "--project", $TargetProject, "--only", "hosting")
}

if (-not $Interactive) {
  $firebaseArgs += "--non-interactive"
}

Push-Location $RepoRoot
try {
  Write-Host "Running: firebase $($firebaseArgs -join ' ')" -ForegroundColor Green
  firebase @firebaseArgs
  $exitCode = $LASTEXITCODE
}
finally {
  Pop-Location
}

if ($exitCode -eq 0) {
  Write-Host "Firebase Hosting deploy succeeded ($TargetProject)." -ForegroundColor Green
} else {
  Write-Host "Firebase Hosting deploy failed with exit code $exitCode." -ForegroundColor Red
}

exit $exitCode
