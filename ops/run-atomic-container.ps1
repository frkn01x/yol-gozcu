$ErrorActionPreference = 'Stop'
Import-Module Invoke-AtomicRedTeam
Invoke-AtomicTest T0000 -PathToAtomicsFolder '/demo/atomics' `
    -TestGuids '62e8cf29-c087-4e20-8027-d4097a07cb93' `
    -NoExecutionLog -TimeoutSeconds 105
if (-not (Test-Path -LiteralPath '/tmp/road-atomic-pass')) {
    throw 'The custom Atomic test did not produce a successful telemetry result.'
}
