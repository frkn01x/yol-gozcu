@echo off
setlocal
cd /d "%~dp0"
echo Grafana kontrol v2
docker compose up -d grafana alloy || goto fail
set /a tries=0
:wait
docker compose exec -T grafana wget -T 5 -qO- http://loki:3100/ready && goto ready
set /a tries+=1
if %tries% GEQ 13 goto fail
echo Loki bekleniyor...
timeout /t 5 /nobreak >nul
goto wait
:ready
set "aid="
for /f %%i in ('docker compose ps -q alloy') do set "aid=%%i"
if not defined aid goto fail
docker run --rm --network container:%aid% alpine:3.22 wget -T 5 -qO- http://127.0.0.1:12345/-/ready || goto fail
for %%s in (waf wazuh) do (
 echo %%s - son 24 saat
 docker compose exec -T grafana wget -T 10 -qO- "http://loki:3100/loki/api/v1/query_range?query=%%7Bjob%%3D%%22road-security%%22%%2Csource%%3D%%22%%s%%22%%7D&since=24h&limit=1" | powershell.exe -NoProfile -Command "$r=($input -join '') | ConvertFrom-Json; if ($r.status -ne 'success') {exit 1}; if ($r.data.result.Count) {'Kayit var'} else {'Kayit yok'}"
 if errorlevel 1 goto fail
)
start "" "http://127.0.0.1:3001/d/road-security/security?from=now-24h&to=now"
exit /b 0
:fail
docker compose ps loki grafana alloy
docker compose logs --tail 50 loki alloy | findstr /i "level=error level=warn"
exit /b 1
