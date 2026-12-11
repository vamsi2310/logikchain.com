param (
    [string]$ProjectId = "logikchain-com",
    [string]$Region = "asia-south1",
    [string]$Env = "dev",
    [string]$VpcNetwork = "default",
    [string]$VpcSubnet = "default",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ServiceName = "api-gateway"
$Port = 8080
$MicroservicesDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Registry = "$Region-docker.pkg.dev/$ProjectId/logikchain-microservices"
$Image = "$Registry/gateway:latest"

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

$serviceEnvMap = @(
    @{ EnvKey = "IDENTITY_SERVICE_URL";       Svc = "identity-service" },
    @{ EnvKey = "ORDERS_SERVICE_URL";         Svc = "orders-service" },
    @{ EnvKey = "GIGS_SERVICE_URL";           Svc = "gigs-service" },
    @{ EnvKey = "PAMPHLET_SERVICE_URL";       Svc = "pamphlet-service" },
    @{ EnvKey = "PAYMENTS_SERVICE_URL";       Svc = "payments-service" },
    @{ EnvKey = "PAYOUTS_SERVICE_URL";        Svc = "payouts-service" },
    @{ EnvKey = "CASH_SERVICE_URL";           Svc = "cash-service" },
    @{ EnvKey = "CREDIT_SERVICE_URL";         Svc = "credit-service" },
    @{ EnvKey = "FINANCE_SERVICE_URL";        Svc = "finance-service" },
    @{ EnvKey = "CONFIG_SERVICE_URL";         Svc = "config-service" },
    @{ EnvKey = "GOVERNANCE_SERVICE_URL";     Svc = "governance-service" },
    @{ EnvKey = "SOCIAL_CONNECT_SERVICE_URL"; Svc = "social-connect-service" }
)

$envList = @(
    "NODE_ENV=$Env",
    "ENFORCE_APP_CHECK=$(if ($Env -eq 'prod') { 'true' } else { 'false' })"
)

foreach ($item in $serviceEnvMap) {
    $svcUrl = gcloud run services describe $item.Svc --region=$Region --project=$ProjectId --format="value(status.url)" 2>$null
    if ($svcUrl) {
        $envList += "$($item.EnvKey)=$svcUrl"
    }
}

gcloud run deploy $ServiceName `
    --image=$Image `
    --region=$Region `
    --project=$ProjectId `
    --platform=managed `
    --port=$Port `
    --ingress=all `
    --allow-unauthenticated `
    --network=$VpcNetwork `
    --subnet=$VpcSubnet `
    --vpc-egress=all-traffic `
    --min-instances=0 `
    --max-instances=20 `
    --memory=512Mi `
    --cpu=1 `
    --set-env-vars="$($envList -join ',')" `
    --quiet
if ($LASTEXITCODE -ne 0) { throw "Cloud Run deploy failed for $ServiceName." }

$url = gcloud run services describe $ServiceName --region=$Region --project=$ProjectId --format="value(status.url)" 2>$null
Write-Host "Deployed ${ServiceName}: $url" -ForegroundColor Green
