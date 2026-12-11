param (
    [string]$ProjectId = "logikchain-com",
    [string]$Region = "asia-south1",
    [string]$Env = "dev",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ServiceName = "firebase-bridge"
$Port = 4050
$MicroservicesDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Registry = "$Region-docker.pkg.dev/$ProjectId/logikchain-microservices"
$Image = "$Registry/${ServiceName}:latest"

Write-Host "=== Local Docker Build & Deploy $ServiceName ($ProjectId / $Region / $Env) ===" -ForegroundColor Cyan

if (-not $SkipBuild) {
    $dockerfile = Join-Path $PSScriptRoot "Dockerfile"
    gcloud auth configure-docker "$Region-docker.pkg.dev" --quiet
    if ($LASTEXITCODE -ne 0) { throw "Failed to configure Docker auth for $Region-docker.pkg.dev." }

    docker build -f $dockerfile -t $Image "$MicroservicesDir"
    if ($LASTEXITCODE -ne 0) { throw "Local docker build failed for $ServiceName." }

    docker push $Image
    if ($LASTEXITCODE -ne 0) { throw "Docker push failed for $Image." }
}

$projectNumber = gcloud projects describe $ProjectId --format="value(projectNumber)" 2>$null
$invokerSa = "$projectNumber-compute@developer.gserviceaccount.com"

gcloud run deploy $ServiceName `
    --image=$Image `
    --region=$Region `
    --project=$ProjectId `
    --platform=managed `
    --port=$Port `
    --ingress=internal `
    --no-allow-unauthenticated `
    --min-instances=0 `
    --max-instances=10 `
    --memory=512Mi `
    --cpu=1 `
    --set-env-vars="NODE_ENV=$Env,FIREBASE_PROJECT_ID=$ProjectId" `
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
