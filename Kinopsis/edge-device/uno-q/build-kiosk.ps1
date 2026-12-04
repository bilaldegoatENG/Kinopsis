param(
    [Parameter(Mandatory = $true)]
    [string]$ApiBaseUrl
)

$ErrorActionPreference = "Stop"
$env:VITE_API_BASE_URL = $ApiBaseUrl.TrimEnd("/")
Push-Location (Join-Path $PSScriptRoot "..\..\frontend")
try {
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "The Kinopsis kiosk frontend build failed."
    }
} finally {
    Pop-Location
}
