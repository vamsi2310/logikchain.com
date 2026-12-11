param (
    [string]$ProjectId = "logikchain-com",
    [string]$Region = "asia-south1",
    [string]$Env = "dev",
    [string]$VpcNetwork = "default",
    [string]$VpcSubnet = "default",
    [switch]$SkipBuild,
    [switch]$SkipDockerAuth,
    [switch]$SharedBuilder
)

$ErrorActionPreference = "Continue"
$ServiceName = "social-connect-service"
$Port = 4012
$RustRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Registry = "$Region-docker.pkg.dev/$ProjectId/logikchain-microservices"
$Image = "$Registry/${ServiceName}-rust:latest"
$BuildTarget = if ($SharedBuilder) { "all" } else { $ServiceName }

Write-Host "=== Local Docker Build & Deploy $ServiceName ($ProjectId / $Region / $Env) ===" -ForegroundColor Cyan

if (-not $SkipBuild) {
    $dockerfile = Join-Path $RustRoot "Dockerfile.rust-service"
    if (-not $SkipDockerAuth) {
        gcloud auth configure-docker "$Region-docker.pkg.dev" --quiet
        if ($LASTEXITCODE -ne 0) { throw "Failed to configure Docker auth for $Region-docker.pkg.dev." }
    }

    docker build `
        -f $dockerfile `
        --build-arg "BUILD_TARGET=$BuildTarget" `
        --build-arg "SERVICE_NAME=$ServiceName" `
        --build-arg "PORT=$Port" `
        -t $Image `
        "$RustRoot"
    if ($LASTEXITCODE -ne 0) { throw "Local docker build failed for $ServiceName." }

    docker push $Image
    if ($LASTEXITCODE -ne 0) { throw "Docker push failed for $Image." }
}

$projectNumber = gcloud projects describe $ProjectId --format="value(projectNumber)" 2>$null
$invokerSa = "$projectNumber-compute@developer.gserviceaccount.com"
$bridgeUrl = gcloud run services describe "firebase-bridge" --region=$Region --project=$ProjectId --format="value(status.url)" 2>$null
if (-not $bridgeUrl) { throw "firebase-bridge is not deployed in $ProjectId/$Region. Deploy microservices/services/firebase-bridge first." }

gcloud run deploy $ServiceName `
    --image=$Image `
    --region=$Region `
    --project=$ProjectId `
    --platform=managed `
    --port=$Port `
    --ingress=internal `
    --no-allow-unauthenticated `
    --network=$VpcNetwork `
    --subnet=$VpcSubnet `
    --vpc-egress=all-traffic `
    --min-instances=0 `
    --max-instances=10 `
    --memory=512Mi `
    --cpu=1 `
    --set-env-vars="NODE_ENV=$Env,SYNC_INTERVAL_MS=2000,FIREBASE_BRIDGE_URL=$bridgeUrl" `
    --quiet
if ($LASTEXITCODE -ne 0) { throw "Cloud Run deploy failed for $ServiceName." }

gcloud run services add-iam-policy-binding $ServiceName `
    --region=$Region `
    --project=$ProjectId `
    --member="serviceAccount:$invokerSa" `
    --role="roles/run.invoker" `
    --quiet | Out-Null

$url = gcloud run services describe $ServiceName --region=$Region --project=$ProjectId --format="value(status.url)" 2>$null
Write-Host "Deployed ${ServiceName}: $url" -ForegroundColor Green
