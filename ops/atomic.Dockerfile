FROM mcr.microsoft.com/powershell:latest
USER root
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 65532 atomic && useradd --uid 65532 --gid atomic --no-create-home atomic
RUN pwsh -NoProfile -Command '$ErrorActionPreference="Stop"; Install-Module -Name Invoke-AtomicRedTeam,powershell-yaml -Repository PSGallery -Scope AllUsers -Force'
WORKDIR /demo
COPY ops/atomics/T0000/T0000.yaml ./atomics/T0000/T0000.yaml
COPY ops/run-atomic-container.ps1 ops/test-atomic-container.ps1 ./
USER 65532:65532
ENV HOME=/tmp POWERSHELL_TELEMETRY_OPTOUT=1
ENTRYPOINT ["pwsh","-NoLogo","-NoProfile","-File","/demo/run-atomic-container.ps1"]
