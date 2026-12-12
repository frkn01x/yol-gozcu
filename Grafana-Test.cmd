@echo off
setlocal
cd /d "%~dp0"
if not exist tls\server.crt exit /b 1
for /f %%i in ('powershell.exe -NoProfile -Command "[guid]::NewGuid().ToString()"') do set "rid=%%i"
if not defined rid exit /b 1
echo Test ID %rid%
docker compose --profile wazuh up -d wazuh alloy grafana waf || exit /b 1
for /l %%i in (1,1,24) do (
 docker compose --profile wazuh exec -T wazuh sh -c "test -s /var/ossec/var/run/wazuh-analysisd-*.pid && test -s /var/ossec/var/run/wazuh-logcollector-*.pid" 2>nul && goto send
 timeout /t 2 /nobreak >nul
)
echo Wazuh baslangici dogrulanamadi
:send
timeout /t 6 /nobreak >nul
for /f %%i in ('powershell.exe -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "ts=%%i"
if not defined ts exit /b 1
set "opts=--noproxy * --silent --show-error --max-time 10 --cacert tls/server.crt -o NUL"
curl.exe %opts% -X PATCH "https://localhost:8443/grafana-test-%rid%" -w "WAF HTTP %%{http_code}\n"
curl.exe %opts% -H "Origin: https://localhost:8443" -H "X-Request-Id: %rid%" -X POST https://localhost:8443/api/login -w "CSRF HTTP %%{http_code}\n"
echo Loki kontrol ediliyor...
for /l %%i in (1,1,12) do (
 timeout /t 5 /nobreak >nul
 if not defined waf call :check waf blocked
 if not defined wazuh call :check wazuh %rid%
 if defined waf if defined wazuh goto done
)
:done
if not defined waf echo WAF - yeni engelleme bulunamadi
if not defined wazuh echo Wazuh - test kimligi bulunamadi
start "" "http://127.0.0.1:3001/d/road-security/security?from=now-15m&to=now"
exit /b 0
:check
docker compose exec -T grafana wget -T 5 -qO- "http://loki:3100/loki/api/v1/query_range?query=%%7Bjob%%3D%%22road-security%%22%%2Csource%%3D%%22%1%%22%%7D&start=%ts%000000000&limit=100" | powershell.exe -NoProfile -Command "if (($input -join '').Contains('%2')) {exit 0} else {exit 1}"
if not errorlevel 1 (
 set "%1=ok"
 echo %1 - Loki kaydi bulundu
)
exit /b 0

