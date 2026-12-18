import assert from 'node:assert/strict';
import { fork, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { startSandbox } from '../src/sandbox.ts';
import { DockerExecutionEnv } from '../src/docker-env.ts';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { openRunSession } from '../src/recovery-session.ts';
import { createModels } from '@earendil-works/pi-ai/models';
import { createRegistry } from '@earendil-works/pi-durable';

const execute = promisify(execFile);
const message = (child, type) => new Promise((resolve, reject) => {
    const received = value => { if (value.type === type) { cleanup(); resolve(value); } };
    const exited = code => { cleanup(); reject(new Error(`runtime exited before ${type}: ${code}`)); };
    const cleanup = () => { child.off('message', received); child.off('exit', exited); };
    child.on('message', received); child.once('exit', exited);
});

test('rebuilding a recovery sandbox preserves output files and restores read-only inputs', { timeout: 120000 }, async () => {
    const runId = randomUUID();
    const workflow = { name: 'recovery-storage', description: '', systemPrompt: '', tools: [], skills: [], mcpServers: [],
        allowedPaths: ['/workspace/out'], mounts: [], sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 60 } };
    const platform = { recovery: true, taskId: runId, userId: 11,
        files: [{ name: 'source.txt', content: Buffer.from('original input') }] };
    let sandbox;
    try {
        sandbox = await startSandbox(workflow, runId, platform);
        const first = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out', '/inputs'] });
        const write = await first.writeFile('/workspace/out/checkpoint.txt', 'saved before rebuild', BACKGROUND_CONTEXT);
        assert.equal(write.ok, true, write.error?.message);
        await sandbox.destroy(); sandbox = undefined;
        sandbox = await startSandbox(workflow, runId, platform);
        const resumed = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out', '/inputs'] });
        assert.equal(resumed.id, first.id);
        assert.deepEqual(await resumed.readTextFile('/workspace/out/checkpoint.txt', BACKGROUND_CONTEXT), { ok: true, value: 'saved before rebuild' });
        assert.deepEqual(await resumed.readTextFile('/inputs/source.txt', BACKGROUND_CONTEXT), { ok: true, value: 'original input' });
        assert.equal((await resumed.writeFile('/inputs/source.txt', 'forbidden', BACKGROUND_CONTEXT)).ok, false);
    } finally {
        await sandbox?.destroy();
        const volumes = (await execute('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const volume of volumes) await execute('docker', ['volume', 'rm', volume]);
    }
});

for (const interruption of ['crash', 'shutdown', 'report-delivery']) test(`runWorkflow continues the same run after worker ${interruption} without repeating completed tools`, { timeout: 180000 }, async t => {
    const runId = randomUUID();
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-workflow-recovery-'));
    let ready;
    const committed = new Promise(resolve => { ready = resolve; });
    let hold = interruption !== 'report-delivery';
    let receipts = 0;
    const server = createServer(async (request, response) => {
        if (request.url === '/v1/effect') { receipts++; response.end('receipt-001'); return; }
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const receipt = body.messages.find(item => item.role === 'tool');
        if (receipt && hold) { ready(); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const call = receipt
            ? { name: 'report_result', arguments: JSON.stringify({ summary: 'Receipt accepted.', findings: [], artifacts: [] }) }
            : { name: 'receipt', arguments: '{}' };
        const base = { id: 'fixture-response', object: 'chat.completion.chunk', created: 1, model: 'recovery-fixture' };
        response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: receipt ? 'report-call' : 'receipt-call', type: 'function', function: call }] }, finish_reason: null }] })}\n\n`);
        response.end(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
    const children = [];
    const start = (mode = '') => {
        const child = fork(new URL('../test/fixtures/workflow-recovery-process.mjs', import.meta.url), [stateRoot, endpoint, runId, mode], { silent: true });
        children.push(child); child.stderr.on('data', data => process.stderr.write(data));
        child.stdout.on('data', data => process.stdout.write(data)); return child;
    };
    t.after(async () => {
        for (const child of children) if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
        }
        const names = (await execute('docker', ['ps', '-aq', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const name of names) await execute('docker', ['rm', '-f', '-v', name]);
        const volumes = (await execute('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const volume of volumes) await execute('docker', ['volume', 'rm', volume]);
        server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
        await rm(stateRoot, { recursive: true, force: true });
    });
    const first = start(interruption === 'report-delivery' ? 'deliveryfail' : '');
    const firstDone = interruption === 'report-delivery' ? message(first, 'done') : undefined;
    const original = await message(first, 'opened');
    if (interruption !== 'report-delivery') await Promise.race([committed, once(first, 'exit').then(() => { throw new Error('runtime ended before checkpoint'); })]);
    const killed = once(first, 'exit');
    if (interruption === 'report-delivery') assert.equal((await firstDone).result.ok, false);
    else if (interruption === 'crash') first.kill('SIGKILL');
    else {
        const stopped = message(first, 'done'); first.send({ type: 'suspend' });
        assert.equal((await stopped).result.code, 'RECOVERY_SUSPENDED');
    }
    await killed;
    hold = false;
    const second = start(); const done = message(second, 'done'); const resumed = await message(second, 'opened');
    const { result } = await done;
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(resumed.conversationId, original.conversationId);
    assert.equal(receipts, 1);
    assert.equal(result.result.summary, 'Receipt accepted.');
});

test('a shell job survives its caller and reattachment never starts a second script', { timeout: 120000 }, async () => {
    const runId = randomUUID();
    const workflow = { name: 'shell-recovery', description: '', systemPrompt: '', tools: [], skills: [], mcpServers: [],
        allowedPaths: ['/workspace/out'], mounts: [], sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 60 } };
    let sandbox;
    try {
        sandbox = await startSandbox(workflow, runId, { recovery: true, taskId: runId, userId: 11, files: [] });
        let env = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out'] });
        const command = 'printf started >> /workspace/out/starts; sleep 2; printf finished';
        await env.startShellJob('stable-call', command, { timeout: 30 }, BACKGROUND_CONTEXT);
        env = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out'] });
        await env.startShellJob('stable-call', command, { timeout: 30 }, BACKGROUND_CONTEXT);
        const result = await env.waitShellJob('stable-call', BACKGROUND_CONTEXT);
        assert.equal(result.status, 'succeeded');
        assert.equal(typeof result.bootId, 'string');
        assert.ok(result.finishedAt >= result.startedAt);
        assert.equal(result.stdout, 'finished');
        assert.deepEqual(await env.readTextFile('/workspace/out/starts', BACKGROUND_CONTEXT), { ok: true, value: 'started' });
        await assert.rejects(env.startShellJob('stable-call', 'echo different', { timeout: 30 }, BACKGROUND_CONTEXT), { code: 'SHELL_JOB_CONFLICT' });
    } finally {
        await sandbox?.destroy();
        const volumes = (await execute('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const volume of volumes) await execute('docker', ['volume', 'rm', volume]);
    }
});

test('a vanished sandbox script returns unknown after container reconstruction and never restarts', { timeout: 120000 }, async () => {
    const runId = randomUUID();
    const workflow = { name: 'lost-shell', tools: [], mounts: [], sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 60 } };
    const platform = { recovery: true, taskId: runId, userId: 11, files: [] };
    let sandbox;
    try {
        sandbox = await startSandbox(workflow, runId, platform);
        let env = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out'] });
        await env.startShellJob('lost-job', 'printf once >> /workspace/out/starts; sleep 30', { timeout: 60 }, BACKGROUND_CONTEXT);
        await sandbox.destroy(); sandbox = await startSandbox(workflow, runId, platform);
        env = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out'] });
        assert.equal((await env.inspectShellJob('lost-job')).status, 'unknown');
        await env.startShellJob('lost-job', 'printf once >> /workspace/out/starts; sleep 30', { timeout: 60 }, BACKGROUND_CONTEXT);
        assert.equal((await env.inspectShellJob('lost-job')).status, 'unknown');
        assert.deepEqual(await env.readTextFile('/workspace/out/starts', BACKGROUND_CONTEXT), { ok: true, value: 'once' });
    } finally {
        await sandbox?.destroy();
        const volumes = (await execute('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const volume of volumes) await execute('docker', ['volume', 'rm', volume]);
    }
});

test('explicit recovery cleanup checks ownership and refuses active scripts before irreversibly removing data', { timeout: 120000 }, async () => {
    const { manageRecoveryData } = await import('../src/recovery-data.ts');
    const runId = randomUUID(), stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-purge-'));
    const input = { stateRoot, runId, options: { models: createModels(), registry: createRegistry() }, agent: {} };
    const workflow = { name: 'cleanup', tools: [], mounts: [], sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 60 } };
    let session, sandbox;
    try {
        session = await openRunSession(input);
        sandbox = await startSandbox(workflow, runId, { recovery: true, taskId: runId, userId: 11, files: [] });
        await assert.rejects(manageRecoveryData({ stateRoot, runId, userId: 11, action: 'purge' }), { code: 'RECOVERY_BUSY' });
        await session.close(); session = undefined;
        const env = new DockerExecutionEnv({ container: sandbox.container, cwd: '/workspace', allowedPaths: ['/workspace/out'] });
        await env.startShellJob('active-job', 'while [ ! -f /workspace/out/release ]; do sleep 0.1; done; echo saved > /workspace/out/result', { timeout: 30 }, BACKGROUND_CONTEXT);
        await assert.rejects(execute('docker', ['exec', sandbox.container, 'sh', '-c', 'echo forged > /jobs/forged']), 'model user cannot modify recovery receipts');
        await assert.rejects(manageRecoveryData({ stateRoot, runId, userId: 11, action: 'purge' }), { code: 'RECOVERY_DATA_BUSY' });
        await env.writeFile('/workspace/out/release', 'release', BACKGROUND_CONTEXT);
        await env.waitShellJob('active-job', BACKGROUND_CONTEXT);
        await env.startShellJob('closed-pipes', 'exec 1>&- 2>&-; sleep 60', { timeout: 0.3 }, BACKGROUND_CONTEXT);
        assert.equal((await env.waitShellJob('closed-pipes', BACKGROUND_CONTEXT)).status, 'timed_out', 'closing output pipes cannot bypass the independent script timeout');
        const usage = await manageRecoveryData({ stateRoot, runId, userId: 11, action: 'inspect' });
        assert.ok(usage.sessionBytes > 0 && usage.workspaceBytes > 0);
        await manageRecoveryData({ stateRoot, runId, userId: 11, action: 'purge' });
        await assert.rejects(openRunSession(input), { code: 'RECOVERY_PURGED' });
        assert.equal((await manageRecoveryData({ stateRoot, runId, userId: 11, action: 'purge' })).purged, true);
    } finally {
        await session?.close(); await sandbox?.destroy();
        const volumes = (await execute('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const volume of volumes) await execute('docker', ['volume', 'rm', volume]);
        await rm(stateRoot, { recursive: true, force: true });
    }
});

test('runWorkflow resumes an in-flight bash tool after worker death and preserves its file changes', { timeout: 120000 }, async t => {
    const runId = randomUUID();
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-bash-recovery-'));
    const children = [];
    let opened;
    const server = createServer(async (request, response) => {
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const result = body.messages.find(item => item.role === 'tool');
        const call = result ? { name: 'report_result', arguments: JSON.stringify({ summary: result.content, findings: [], artifacts: [] }) }
            : { name: 'bash', arguments: JSON.stringify({ command: 'printf started >> /workspace/out/starts; sleep 4; cat /workspace/out/starts', timeout: 30 }) };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const base = { id: 'shell-response', object: 'chat.completion.chunk', created: 1, model: 'recovery-fixture' };
        response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: result ? 'report-call' : 'shell-call', type: 'function', function: call }] }, finish_reason: null }] })}\n\n`);
        response.end(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const start = () => {
        const child = fork(new URL('../test/fixtures/workflow-recovery-process.mjs', import.meta.url),
            [stateRoot, `http://127.0.0.1:${server.address().port}/v1`, runId, 'shell'], { silent: true });
        children.push(child); child.stderr.on('data', data => process.stderr.write(data)); return child;
    };
    t.after(async () => {
        for (const child of children) if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
        }
        await execute('docker', ['rm', '-f', '-v', `pi-runtime-run-${runId}`]).catch(() => {});
        const volumes = (await execute('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${runId}`])).stdout.trim().split(/\s+/).filter(Boolean);
        for (const volume of volumes) await execute('docker', ['volume', 'rm', volume]);
        server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
        await rm(stateRoot, { recursive: true, force: true });
    });
    const first = start(); opened = await message(first, 'opened');
    let started = false;
    for (let attempt = 0; attempt < 100; attempt++) {
        const content = await execute('docker', ['exec', `pi-runtime-run-${runId}`, 'cat', '/workspace/out/starts']).catch(() => undefined);
        if (content?.stdout === 'started') { started = true; break; }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(started, true, 'script must have started before crashing Worker');
    const killed = once(first, 'exit'); first.kill('SIGKILL'); await killed;
    const second = start();
    const done = await message(second, 'done');
    assert.equal(done.result.ok, true, JSON.stringify(done));
    assert.equal(done.result.result.summary, 'started');
});
