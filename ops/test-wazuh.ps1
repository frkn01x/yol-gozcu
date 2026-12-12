$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$origin = 'https://localhost:8443'
Write-Host '[1/3] Wazuh yoneticisi kontrol ediliyor...'
docker compose --profile wazuh exec -T wazuh test -r /security/app.jsonl
if ($LASTEXITCODE -ne 0) { throw 'Wazuh uygulama guvenlik gunlugunu okuyamiyor.' }
$requestId = [guid]::NewGuid().ToString()
$onWindows = $env:OS -eq 'Windows_NT'
$curl = if ($onWindows) { 'curl.exe' } else { 'curl' }
$nullDevice = if ($onWindows) { 'NUL' } else { '/dev/null' }
Write-Host '[2/3] HTTPS uzerinden CSRF testi gonderiliyor...'
$result = & $curl --silent --show-error --connect-timeout 5 --max-time 15 --cacert tls/server.crt --output $nullDevice --write-out '%{http_code}' -H "Origin: $origin" -H "X-Request-Id: $requestId" -X POST "$origin/api/login"
if ($LASTEXITCODE -ne 0 -or $result -ne '403') { throw "CSRF denetimi 403 donmedi ($result)." }
for ($attempt=0; $attempt -lt 30; $attempt++) {
    if ($attempt % 5 -eq 0) { Write-Host "[3/3] Wazuh alarmi bekleniyor ($attempt/30)..." }
    $new = docker compose --profile wazuh exec -T wazuh sh -c 'tail -n 500 /var/ossec/logs/alerts/alerts.json 2>/dev/null || true'
    if ($LASTEXITCODE -ne 0) { throw 'Wazuh alarm dosyasi okunamadi.' }
    foreach ($line in $new) {
        if (-not $line.Contains($requestId)) { continue }
        try { $alert = $line | ConvertFrom-Json -ErrorAction Stop } catch { continue }
        if ($alert.rule.id -eq '110100' -and $alert.data.event -eq 'csrf_denied' -and $alert.data.request_id -eq $requestId) {
            Write-Host "PASS HTTPS istegi, API guvenlik gunlugu ve Wazuh alarmi ($($alert.timestamp), kural $($alert.rule.id))."
            exit 0
        }
    }
    Start-Sleep -Seconds 2
}
throw 'Yeni Wazuh alarmi 60 saniye icinde olusmadi.'
