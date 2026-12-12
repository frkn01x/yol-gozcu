$ErrorActionPreference = 'Stop'
$progress = '/tmp/road-atomic-pass'
$alerts = '/wazuh-logs/alerts/alerts.json'
$requestId = [guid]::NewGuid().ToString()

$status = & curl --silent --show-error --connect-timeout 5 --max-time 15 `
    --noproxy '*' --connect-to 'localhost:8443:waf:8443' `
    --cacert /tls/server.crt --output /tmp/road-atomic-response.json `
    --write-out '%{http_code}' -H "Origin: https://localhost:8443" `
    -H "X-Request-Id: $requestId" -X POST 'https://localhost:8443/api/login'
if ($LASTEXITCODE -ne 0 -or $status -ne '403') { throw "Expected HTTP 403, got $status." }
$response = Get-Content -LiteralPath /tmp/road-atomic-response.json -Raw | ConvertFrom-Json
if ($response.code -ne 'CSRF_DENIED') { throw 'The application did not report a CSRF denial.' }
Write-Host "HTTP 403 CSRF_DENIED, request $requestId"

for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if (Test-Path -LiteralPath $alerts) {
        $lines = Get-Content -LiteralPath $alerts -Tail 500
        foreach ($line in $lines) {
            if (-not $line.Contains($requestId)) { continue }
            try { $alert = $line | ConvertFrom-Json -ErrorAction Stop } catch { continue }
            if ($alert.rule.id -eq '110100' -and $alert.data.event -eq 'csrf_denied' -and $alert.data.request_id -eq $requestId) {
                Set-Content -LiteralPath $progress -Value $requestId
                Write-Host "PASS Atomic telemetry, Wazuh rule 110100, request $requestId"
                exit 0
            }
        }
    }
    Start-Sleep -Seconds 2
}
throw 'No correlated Wazuh alert. Confirm that the manager is running and its alerts are readable.'
