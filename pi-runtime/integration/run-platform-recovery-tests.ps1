param([string]$Server = 'xir@127.0.0.1', [string]$DockerContext = 'default', [switch]$SkipLease, [switch]$SkipWorker, [switch]$Legacy, [string]$Scenario)
$ErrorActionPreference = 'Stop'
$runtimeRoot = Split-Path -Parent $PSScriptRoot
$fixtureId = 'aisec-pi-api-test-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$password = [guid]::NewGuid().ToString('N')
$tunnel = $null
function Invoke-TestDocker {
    $result = & docker --context $DockerContext @args
    if ($LASTEXITCODE -ne 0) { throw "Docker fixture command failed ($LASTEXITCODE)" }
    return $result
}
function Get-FreePort {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    return $port
}
try {
    $databaseMemory = if ($Legacy) { '1g' } else { '256m' }
    Invoke-TestDocker run -d --name "$fixtureId-pg" --label aisec.test=pi-recovery --memory $databaseMemory --cpus 0.5 `
        -e "POSTGRES_PASSWORD=$password" -p '127.0.0.1::5432' postgres:16-alpine | Out-Null
    Invoke-TestDocker run -d --name "$fixtureId-redis" --label aisec.test=pi-recovery --memory 64m --cpus 0.25 `
        -p '127.0.0.1::6379' redis:7-alpine redis-server --requirepass $password | Out-Null
    $pgMapping = Invoke-TestDocker port "$fixtureId-pg" 5432
    $redisMapping = Invoke-TestDocker port "$fixtureId-redis" 6379
    $pgRemotePort = ($pgMapping -split ':')[-1]
    $redisRemotePort = ($redisMapping -split ':')[-1]
    $pgLocalPort = Get-FreePort
    $redisLocalPort = Get-FreePort
    $tunnel = Start-Process ssh -WindowStyle Hidden -PassThru -ArgumentList @('-N', '-o', 'BatchMode=yes',
        '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15',
        '-L', "${pgLocalPort}:127.0.0.1:${pgRemotePort}", '-L', "${redisLocalPort}:127.0.0.1:${redisRemotePort}", $Server)
    $env:PI_TEST_DATABASE_URL = "postgres://postgres:${password}@127.0.0.1:${pgLocalPort}/postgres"
    $env:PI_TEST_REDIS_URL = "redis://:${password}@127.0.0.1:${redisLocalPort}/0"
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        & docker --context $DockerContext exec "$fixtureId-pg" pg_isready -U postgres 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }
    $fixtureArgs = @()
    if ($SkipLease) { $fixtureArgs += '--skip-lease' }
    if ($SkipWorker) { $fixtureArgs += '--skip-worker' }
    if ($Legacy) {
        $failed = @()
        $scenarios = if ($Scenario) { @($Scenario) } else { @('base', 'http', 'resources', 'artifacts', 'rollout', 'capacity') }
        foreach ($testScenario in $scenarios) {
            $env:PI_TEST_SCENARIO = $testScenario
            $env:PI_TEST_CAPACITY = '100'
            Write-Output "Running legacy integration scenario: $testScenario"
            & node (Join-Path $PSScriptRoot 'platform.cjs')
            if ($LASTEXITCODE -ne 0) { $failed += $testScenario }
        }
        if ($failed.Count -gt 0) { throw "Legacy integration failures: $($failed -join ', ')" }
    } else {
        & node (Join-Path $PSScriptRoot 'recovery-api.cjs') @fixtureArgs
        if ($LASTEXITCODE -ne 0) { throw 'Recovery API tests failed' }
    }
} finally {
    if ($tunnel -and !$tunnel.HasExited) { Stop-Process -Id $tunnel.Id }
    & docker --context $DockerContext rm -f -v "$fixtureId-pg" "$fixtureId-redis"
    Remove-Item Env:PI_TEST_DATABASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:PI_TEST_REDIS_URL -ErrorAction SilentlyContinue
    Remove-Item Env:PI_TEST_SCENARIO -ErrorAction SilentlyContinue
    Remove-Item Env:PI_TEST_CAPACITY -ErrorAction SilentlyContinue
}
