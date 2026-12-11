param (
    [string]$ProjectId = "logikchain-com",
    [string]$Region = "asia-south1",
    [string]$Env = "dev",
    [string]$VpcNetwork = "default",
    [string]$VpcSubnet = "default",
    [int]$MaxParallel = 4,
    [switch]$SkipBuild,
    [switch]$IncludeWeb
)

$ErrorActionPreference = "Continue"
$MicroservicesDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$RepoRoot = (Resolve-Path (Join-Path $MicroservicesDir "..")).Path

if ($MaxParallel -lt 1) { $MaxParallel = 1 }

Write-Host "=== Deploying Logikchain Microservices ($ProjectId / $Region / $Env | MaxParallel=$MaxParallel) ===" -ForegroundColor Cyan

if (-not $SkipBuild) {
    gcloud auth configure-docker "$Region-docker.pkg.dev" --quiet
    if ($LASTEXITCODE -ne 0) { throw "Failed to configure Docker auth for $Region-docker.pkg.dev." }
}

# 1. Firebase Bridge (must be deployed first so domain services can resolve FIREBASE_BRIDGE_URL)
$bridgeArgs = @{ ProjectId = $ProjectId; Region = $Region; Env = $Env }
if ($SkipBuild) { $bridgeArgs["SkipBuild"] = $true }
& (Join-Path $MicroservicesDir "services\firebase-bridge\deploy.ps1") @bridgeArgs
if ($LASTEXITCODE -ne 0) { throw "firebase-bridge deploy failed." }

# 2. All 12 Rust Domain Microservices (built & deployed in parallel)
$rustServices = @(
    "identity-service",
    "orders-service",
    "gigs-service",
    "pamphlet-service",
    "payments-service",
    "payouts-service",
    "cash-service",
    "credit-service",
    "finance-service",
    "config-service",
    "governance-service",
    "social-connect-service"
)

Write-Host "`nDeploying $($rustServices.Count) Rust microservices in parallel (max $MaxParallel concurrent)..." -ForegroundColor Cyan

if (-not $SkipBuild) {
    $rustRoot = Join-Path $MicroservicesDir "rust-services"
    $dockerfile = Join-Path $rustRoot "Dockerfile.rust-service"
    Write-Host "Pre-building shared Rust workspace builder layer once (cargo-chef + all 12 binaries)..." -ForegroundColor Cyan
    docker build --target builder --build-arg "BUILD_TARGET=all" -f $dockerfile "$rustRoot"
    if ($LASTEXITCODE -ne 0) { throw "Shared Rust workspace build failed." }
}

$jobs = @()
$failures = @()

function Wait-ForJobSlot {
    param([int]$Limit)
    while (($jobs | Where-Object { $_.State -eq 'Running' }).Count -ge $Limit) {
        $done = $jobs | Where-Object { $_.State -ne 'Running' }
        foreach ($j in $done) {
            Write-Host "`n--- Output from $($j.Name) ---" -ForegroundColor Gray
            Receive-Job -Job $j
            if ($j.State -eq 'Failed') {
                $script:failures += $j.Name
            }
            Remove-Job -Job $j
            $script:jobs = $script:jobs | Where-Object { $_.Id -ne $j.Id }
        }
        if (($jobs | Where-Object { $_.State -eq 'Running' }).Count -ge $Limit) {
            Start-Sleep -Milliseconds 500
        }
    }
}

foreach ($svc in $rustServices) {
    Wait-ForJobSlot -Limit $MaxParallel
    $scriptPath = Join-Path $MicroservicesDir "rust-services\services\$svc\deploy.ps1"
    Write-Host "Starting parallel build & deploy for $svc..." -ForegroundColor Yellow
    $job = Start-Job -Name $svc -ScriptBlock {
        param($Path, $Proj, $Reg, $Environment, $Net, $Sub, $Skip)
        $ErrorActionPreference = "Continue"
        $argsMap = @{
            ProjectId      = $Proj
            Region         = $Reg
            Env            = $Environment
            VpcNetwork     = $Net
            VpcSubnet      = $Sub
            SkipDockerAuth = $true
            SharedBuilder  = $true
        }
        if ($Skip) { $argsMap["SkipBuild"] = $true }
        & $Path @argsMap
        if ($LASTEXITCODE -ne 0) { throw "$Path exited with code $LASTEXITCODE" }
    } -ArgumentList $scriptPath, $ProjectId, $Region, $Env, $VpcNetwork, $VpcSubnet, ([bool]$SkipBuild)
    $jobs += $job
}

while ($jobs.Count -gt 0) {
    $finished = Wait-Job -Job $jobs -Any
    if ($finished) {
        Write-Host "`n--- Output from $($finished.Name) ---" -ForegroundColor Gray
        try {
            Receive-Job -Job $finished -ErrorAction Stop
            if ($finished.State -eq 'Failed') {
                $failures += $finished.Name
            }
        } catch {
            Write-Host "ERROR in $($finished.Name): $_" -ForegroundColor Red
            $failures += $finished.Name
        }
        Remove-Job -Job $finished
        $jobs = $jobs | Where-Object { $_.Id -ne $finished.Id }
    }
}

if ($failures.Count -gt 0) {
    throw "Deployment failed for: $($failures -join ', ')"
}

# 3. API Gateway (wires all 12 Cloud Run service URLs)
$gwArgs = @{
    ProjectId  = $ProjectId
    Region     = $Region
    Env        = $Env
    VpcNetwork = $VpcNetwork
    VpcSubnet  = $VpcSubnet
}
if ($SkipBuild) { $gwArgs["SkipBuild"] = $true }
& (Join-Path $MicroservicesDir "services\gateway\deploy.ps1") @gwArgs
if ($LASTEXITCODE -ne 0) { throw "api-gateway deploy failed." }

# 4. Optional Web App (Firebase Hosting)
if ($IncludeWeb) {
    $webArgs = @{ Env = $Env }
    if ($SkipBuild) { $webArgs["SkipBuild"] = $true }
    & (Join-Path $RepoRoot "app\scripts\deploy.ps1") @webArgs
    if ($LASTEXITCODE -ne 0) { throw "Web app deploy failed." }
}

Write-Host "`nAll microservices deployed successfully!" -ForegroundColor Green
