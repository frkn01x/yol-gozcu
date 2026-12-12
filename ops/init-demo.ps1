$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function New-Secret {
    [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
}
if (-not (Test-Path .env)) {
    $content = Get-Content .env.example | ForEach-Object {
        if ($_ -match '^(ADMIN_PASSWORD|SESSION_SECRET|OTP_SECRET|POSTGRES_PASSWORD|REDIS_PASSWORD|GRAFANA_PASSWORD)=$') {
            "$($Matches[1])=$(New-Secret)"
        } else { $_ }
    }
    $content | Set-Content -Encoding utf8 .env
}
New-Item -ItemType Directory -Path tls -Force | Out-Null
$hasCert = Test-Path tls/server.crt
$hasKey = Test-Path tls/server.key
if ($hasCert -ne $hasKey) {
    throw 'tls/server.crt ve tls/server.key birlikte bulunmalı.'
}
if (-not $hasCert) {
    $key = [System.Security.Cryptography.RSA]::Create(3072)
    try {
        $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
            'CN=localhost', $key, [System.Security.Cryptography.HashAlgorithmName]::SHA256,
            [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
        )
        $names = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
        $names.AddDnsName('localhost')
        $names.AddIpAddress([System.Net.IPAddress]::Loopback)
        $request.CertificateExtensions.Add($names.Build())
        $purposes = [System.Security.Cryptography.OidCollection]::new()
        [void]$purposes.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
        $request.CertificateExtensions.Add(
            [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($purposes, $false)
        )
        $now = [DateTimeOffset]::UtcNow
        $cert = $request.CreateSelfSigned($now.AddMinutes(-5), $now.AddDays(30))
        try {
            $cert.ExportCertificatePem() | Set-Content -Encoding ascii tls/server.crt
            $key.ExportPkcs8PrivateKeyPem() | Set-Content -Encoding ascii tls/server.key
        } finally { $cert.Dispose() }
    } finally {
        $key.Dispose()
    }
}
Write-Host '.env ve TLS dosyaları hazır. Admin e-posta adresini ve gerekiyorsa şifreyi ilk başlatmadan önce .env içinde düzenleyin.'
