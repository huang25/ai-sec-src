param(
    [string]$DockerContext = 'default',
    [string]$RuntimeImage = 'ai-sec/pi-runtime:latest',
    [string[]]$TestFiles = @('test/logger.test.mjs', 'test/protocol.test.mjs', 'test/output-artifacts.test.mjs',
        'test/migration.test.mjs', 'test/recovery-session.test.mjs', 'integration/runtime.test.mjs', 'integration/recovery.test.mjs')
)

$ErrorActionPreference = 'Stop'
$runtimeRoot = Split-Path -Parent $PSScriptRoot
$testContainer = 'aisec-pi-recovery-test-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$testExit = $null

function Invoke-TestDocker {
    & docker --context $DockerContext @args
    if ($LASTEXITCODE -ne 0) { throw "Docker test command failed ($LASTEXITCODE)" }
}

try {
    # This container uses only its own disposable filesystem. The Docker socket
    # lets acceptance tests create sandboxes bearing their own random run IDs.
    Invoke-TestDocker create --name $testContainer --label aisec.test=pi-recovery `
        --network none --memory 768m --cpus 1 `
        --mount 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock' `
        --entrypoint node $RuntimeImage --test @TestFiles
    Invoke-TestDocker cp (Join-Path $runtimeRoot 'src/.') "${testContainer}:/app/src"
    Invoke-TestDocker cp (Join-Path $runtimeRoot 'test') "${testContainer}:/app/test"
    Invoke-TestDocker cp (Join-Path $runtimeRoot 'integration') "${testContainer}:/app/integration"
    Invoke-TestDocker cp (Join-Path $runtimeRoot 'migrate.mjs') "${testContainer}:/app/migrate.mjs"
    Invoke-TestDocker cp (Join-Path $runtimeRoot 'platform-workflows') "${testContainer}:/app/platform-workflows"
    Invoke-TestDocker start --attach $testContainer
    $testExit = & docker --context $DockerContext inspect --format '{{.State.ExitCode}}' $testContainer
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect test result' }
} finally {
    & docker --context $DockerContext rm --force $testContainer
}
if ($testExit -ne '0') { throw "Recovery tests failed (exit $testExit)" }
