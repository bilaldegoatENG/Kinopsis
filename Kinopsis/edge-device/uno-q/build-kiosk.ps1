param(
    [Parameter()]
    [string]$ApiBaseUrl = "https://physio-backend-b59p.onrender.com/api"
)

$ErrorActionPreference = "Stop"
$env:VITE_API_BASE_URL = $ApiBaseUrl.TrimEnd("/")
Write-Host "Building the UNO Q kiosk for API: $env:VITE_API_BASE_URL"
Push-Location (Join-Path $PSScriptRoot "..\..\frontend")
try {
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "The Kinopsis kiosk frontend build failed."
    }
} finally {
    Pop-Location
}
