$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

docker compose build api web
if ($LASTEXITCODE -ne 0) { throw 'API or web image build failed.' }

docker compose up -d --no-build --force-recreate api worker web
if ($LASTEXITCODE -ne 0) { throw 'API, worker or web update failed.' }

docker compose restart waf
if ($LASTEXITCODE -ne 0) { throw 'WAF restart failed.' }

docker compose --profile test run --rm --no-deps -e TEST_ADMIN_ONLY=1 integration
if ($LASTEXITCODE -ne 0) { throw 'Password-only admin login was not verified.' }
