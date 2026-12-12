$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
function Read-Loki($path) {
    $out = docker compose exec -T grafana wget -T 5 -qO- "http://loki:3100/$path"
    if ($LASTEXITCODE -eq 0) { return ($out -join "`n") }
}
try {
    docker compose up -d grafana alloy
    if ($LASTEXITCODE) { throw 'Compose baslatilamadi' }
    $ready=$false
    for ($i=0;$i -lt 13;$i++) {
        if ((Read-Loki 'ready') -match '^ready\s*$') { $ready=$true; break }
        if ($i -eq 0) { Write-Host 'Loki bekleniyor...' }
        Start-Sleep 5
    }
    if (!$ready) {
        docker compose exec -T grafana sh -c 'if command -v curl; then curl -isS --max-time 5 http://loki:3100/ready; fi'
        throw 'Loki hazir degil'
    }
    Write-Host 'Loki hazir'
    $id=docker compose ps -q alloy
    if (!$id) {throw 'Alloy calismiyor'}
    docker run --rm --network "container:$id" alpine:3.22 wget -T 5 -qO- http://127.0.0.1:12345/-/ready
    if ($LASTEXITCODE) {throw 'Alloy hazir degil'}
    foreach ($source in 'waf','wazuh') {
        $query=[uri]::EscapeDataString(('{job="road-security",source="'+$source+'"}'))
        $response=Read-Loki "loki/api/v1/query_range?query=$query&since=24h&limit=1"
        if (!$response) {throw "Sorgu basarisiz $source"}
        $data=$response | ConvertFrom-Json
        if ($data.status -ne 'success') {throw "Sorgu hatasi $source"}
        if ($data.data.result.Count -gt 0) { Write-Host "$source - son 24 saatte kayit var" }
        else { Write-Host "$source - son 24 saatte kayit yok" }
    }
    Start-Process 'http://127.0.0.1:3001/d/road-security/security?from=now-24h&to=now'
} catch {
    Write-Host $_.Exception.Message
    docker compose ps loki grafana alloy
    docker compose logs --tail 150 loki alloy | Select-String 'level=error|level=warn|level=critical' | Select-Object -Last 12
    exit 1
}
