import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createModels } from '@earendil-works/pi-ai/models';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRegistry, defineExtension, defineTool, GenerationTask, ToolTask, hook } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import { taskGatewayProvider } from '../src/models-config.ts';
import { openRunSession } from '../src/recovery-session.ts';
import { manageRecoveryData } from '../src/recovery-data.ts';

function message(child, type) {
    return new Promise((resolve, reject) => {
        const received = value => { if (value.type === type) { cleanup(); resolve(value); } };
        const exited = code => { cleanup(); reject(new Error(`recovery process exited before ${type}: ${code}`)); };
        const cleanup = () => { child.off('message', received); child.off('exit', exited); };
        child.on('message', received);
        child.once('exit', exited);
    });
}

test('temporary model errors pause and manually resume the same input without repeating tools', { timeout: 20000 }, async t => {
    for (const status of [429, 503, 504, 'network', 'timeout', 'quota', 'tool-budget', 'model-budget', 'duration', 401]) await t.test(String(status), async () => {
        const stateRoot = await mkdtemp(join(tmpdir(), 'pi-model-recovery-'));
        const previousUrl = process.env.PI_RUNTIME_NEWAPI_BASE_URL;
        let healthy = false, effects = 0, requests = 0, session;
        const server = createServer(async (request, response) => {
            const chunks = [];
            for await (const chunk of request) chunks.push(chunk);
            const body = JSON.parse(Buffer.concat(chunks).toString());
            requests++;
            const receipt = body.messages.some(item => item.role === 'tool');
            if (receipt && !healthy && status === 'duration') {
                void session.suspend('RECOVERY_BUDGET_EXHAUSTED', 'time window exhausted');
                return;
            }
            if (receipt && !healthy && !['tool-budget', 'model-budget'].includes(status)) {
                if (status === 'network') { request.socket.destroy(); return; }
                if (status === 'timeout') return;
                response.writeHead(status === 'quota' ? 403 : status, { 'content-type': 'application/json' });
                response.end(JSON.stringify({ error: { message: status === 'quota' ? 'insufficient_user_quota' : `${status} ${status === 401 ? 'Invalid API key' : 'Service temporarily unavailable'}` } }));
                return;
            }
            response.writeHead(200, { 'content-type': 'text/event-stream' });
            const delta = receipt ? { role: 'assistant', content: 'Receipt accepted.' } : {
                role: 'assistant', tool_calls: [{ index: 0, id: 'receipt-call', type: 'function', function: { name: 'receipt', arguments: '{}' } }],
            };
            const base = { id: 'fixture', object: 'chat.completion.chunk', model: 'recovery-fixture', created: 1 };
            response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
            response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: receipt ? 'stop' : 'tool_calls' }] })}\n\n`);
            response.end('data: [DONE]\n\n');
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        try {
            process.env.PI_RUNTIME_NEWAPI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
            const models = createModels();
            models.setProvider(await taskGatewayProvider('recovery-fixture', 'fixture-only'));
            const registry = createRegistry();
            registry.install(defineExtension({ name: 'receipt-fixture', tools: [defineTool({
                name: 'receipt', description: 'Create a receipt.', parameters: Type.Object({}),
                execute: async () => { effects++; return { output: [{ type: 'text', text: 'receipt-001' }] }; },
            })] }));
            const gate = async (kind, api, context) => {
                if (!session.admit(kind, String(api.taskId), healthy ? 2 : 1))
                    await session.suspend('RECOVERY_BUDGET_EXHAUSTED', `${kind} budget exhausted`, context.abortSignal);
            };
            if (status === 'tool-budget') registry.install(defineExtension({ name: 'tool-budget-fixture', hooks: [hook(ToolTask, {
                beforeTool: async (_call, api, context) => { await gate('tool', api, context); },
            })] }));
            if (status === 'model-budget') registry.install(defineExtension({ name: 'model-budget-fixture', hooks: [hook(GenerationTask, {
                beforeRequest: async (_request, api, context) => { await gate('model', api, context); },
            })] }));
            const input = { stateRoot, runId: `model-${status}`, options: { models, registry, settings: { stream: { maxRetries: 0, timeoutMs: 500 } } },
                agent: { model: { provider: 'newapi', modelId: 'recovery-fixture' }, thinkingLevel: 'off' } };
            session = await openRunSession(input);
            if (status === 'tool-budget') session.admit('tool', 'previous-tool', 1);
            const conversationId = session.conversation.id;
            const submission = await session.submit('Create a receipt, then acknowledge it.');
            const outcome = Promise.race([submission.wait(BACKGROUND_CONTEXT), session.interrupted]);
            if (status === 401) {
                assert.equal((await outcome).reason, 'model_error', 'invalid credentials remain a terminal failure');
                return;
            }
            const budget = ['tool-budget', 'model-budget', 'duration'].includes(status);
            await assert.rejects(outcome, { code: budget ? 'RECOVERY_BUDGET_EXHAUSTED' : status === 'quota' ? 'RECOVERY_QUOTA_EXHAUSTED' : 'RECOVERY_MODEL_UNAVAILABLE' });
            await new Promise(resolve => setTimeout(resolve, 1100));
            assert.equal(requests, ['tool-budget', 'model-budget'].includes(status) ? 1 : 2, 'no automatic upstream retry while awaiting manual continuation');
            await session.close(); session = undefined;
            healthy = true;
            session = await openRunSession(input);
            assert.equal(session.conversation.id, conversationId);
            const continued = await session.submit('Create a receipt, then acknowledge it.');
            assert.equal(continued.id, submission.id);
            assert.equal((await Promise.race([continued.wait(BACKGROUND_CONTEXT), session.interrupted])).status, 'done');
            assert.equal(effects, 1, 'committed tools must not run twice');
            const entries = await session.conversation.entries({}, 100, undefined, BACKGROUND_CONTEXT);
            assert.equal(entries.items.filter(entry => entry.kind === 'pi.user').length, 1);
        } finally {
            await session?.close();
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
            if (previousUrl === undefined) delete process.env.PI_RUNTIME_NEWAPI_BASE_URL;
            else process.env.PI_RUNTIME_NEWAPI_BASE_URL = previousUrl;
            await rm(stateRoot, { recursive: true, force: true });
        }
    });
});

test('insufficient recovery storage blocks execution while retaining earlier checkpoints', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-storage-budget-'));
    const input = { stateRoot, runId: 'storage-budget', options: { models: createModels(), registry: createRegistry() }, agent: {} };
    const previous = process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB;
    let unexpected;
    try {
        const session = await openRunSession(input); await session.close();
        process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB = '16777216';
        await assert.rejects(async () => { unexpected = await openRunSession(input); }, { code: 'RECOVERY_STORAGE_FULL' });
        delete process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB;
        const resumed = await openRunSession(input); await resumed.close();
    } finally {
        await unexpected?.close();
        if (previous === undefined) delete process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB;
        else process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB = previous;
        await rm(stateRoot, { recursive: true, force: true });
    }
});

test('a killed runtime resumes the same input and retains a committed external tool receipt', { timeout: 30000 }, async t => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-test-'));
    const effects = [];
    let ready;
    const committed = new Promise(resolve => { ready = resolve; });
    let hold = true;
    const requests = [];
    const server = createServer(async (request, response) => {
        if (request.url === '/v1/effect') {
            effects.push('receipt-001');
            response.end('receipt-001');
            return;
        }
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        requests.push(body);
        const receipt = body.messages.find(item => item.role === 'tool');
        if (receipt && hold) { ready(); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const delta = receipt ? { role: 'assistant', content: 'Receipt accepted.' } : {
            role: 'assistant', tool_calls: [{ index: 0, id: 'receipt-call', type: 'function',
                function: { name: 'receipt', arguments: '{}' } }],
        };
        const base = { id: 'fixture-response', object: 'chat.completion.chunk', created: 1, model: 'recovery-fixture' };
        response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: receipt ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`);
        response.end('data: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
    const children = [];
    const start = () => {
        const child = fork(new URL('./fixtures/recovery-process.mjs', import.meta.url), [stateRoot, endpoint, 'run-recovery-001'], { silent: true });
        children.push(child);
        child.stderr.on('data', data => process.stderr.write(data));
        return child;
    };
    t.after(async () => {
        for (const child of children) {
            if (child.exitCode === null && child.signalCode === null) {
                const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
            }
        }
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await rm(stateRoot, { recursive: true, force: true });
    });
    const first = start();
    const original = await message(first, 'opened');
    await Promise.race([committed, once(first, 'exit').then(() => { throw new Error('worker died before committing receipt'); })]);
    const killed = once(first, 'exit'); first.kill('SIGKILL'); await killed;
    hold = false;
    const second = start();
    const done = message(second, 'done');
    const resumed = await message(second, 'opened');
    const outcome = await done;
    assert.equal(resumed.conversationId, original.conversationId);
    assert.equal(outcome.result.status, 'done');
    assert.equal(outcome.users, 1, 'continuing must not append another user input');
    assert.deepEqual(effects, ['receipt-001'], 'the external effect must not execute twice');
    assert.ok(requests.at(-1).messages.some(item => item.role === 'tool' && item.content.includes('receipt-001')));
});

test('only one runtime can own a run, and closing releases ownership', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-lock-'));
    const input = { stateRoot, runId: 'exclusive-run', options: { models: createModels(), registry: createRegistry() }, agent: {} };
    let owner;
    try {
        owner = await openRunSession(input);
        await assert.rejects(async () => {
            const competitor = await openRunSession(input);
            await competitor.close();
        }, { code: 'RECOVERY_BUSY' });
        await owner.close(); owner = undefined;
        owner = await openRunSession(input);
    } finally {
        await owner?.close();
        await rm(stateRoot, { recursive: true, force: true });
    }
});

test('an external operation with no committed outcome blocks recovery before model scheduling', { timeout: 30000 }, async t => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-unknown-'));
    const runId = randomUUID();
    let entered;
    const inFlight = new Promise(resolve => { entered = resolve; });
    let modelRequests = 0;
    const server = createServer(async (request, response) => {
        if (request.url === '/v1/effect') { entered(); return; }
        for await (const _ of request) { /* Drain the request. */ }
        modelRequests++;
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(`data: ${JSON.stringify({ id: 'unknown-effect', object: 'chat.completion.chunk', created: 1, model: 'recovery-fixture', choices: [{ index: 0,
            delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'unknown-call', type: 'function', function: { name: 'receipt', arguments: '{}' } }] }, finish_reason: null }] })}\n\n`);
        response.end(`data: ${JSON.stringify({ id: 'unknown-effect', object: 'chat.completion.chunk', created: 1, model: 'recovery-fixture', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const child = fork(new URL('./fixtures/recovery-process.mjs', import.meta.url),
        [stateRoot, `http://127.0.0.1:${server.address().port}/v1`, runId], { silent: true });
    child.stderr.on('data', data => process.stderr.write(data));
    t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
        }
        server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
        await rm(stateRoot, { recursive: true, force: true });
    });
    await message(child, 'opened');
    await inFlight;
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    await assert.rejects(manageRecoveryData({ stateRoot, runId, userId: 11, action: 'purge' }),
        { code: 'RECOVERY_DATA_BUSY' }, 'unresolved external intent must prevent cleanup even before the first resume');
    await assert.rejects(async () => {
        const session = await openRunSession({ stateRoot, runId,
            options: { models: createModels(), registry: createRegistry() },
            agent: { model: { provider: 'newapi', modelId: 'recovery-fixture' }, thinkingLevel: 'off' } });
        await session.close();
    }, { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
    assert.equal(modelRequests, 1, 'no model may run past an uncertain external operation');
});

test('reopening a run rejects changes to its original model and execution contract', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-contract-'));
    const input = { stateRoot, runId: 'frozen-run', options: { models: createModels(), registry: createRegistry() },
        agent: { model: { provider: 'newapi', modelId: 'original-model' } }, contract: { skillHash: 'original-skill' } };
    try {
        const original = await openRunSession(input); await original.close();
        await assert.rejects(async () => {
            const changed = await openRunSession({ ...input, agent: { model: { provider: 'newapi', modelId: 'replacement-model' } } });
            await changed.close();
        }, { code: 'RECOVERY_INCOMPATIBLE' });
        await assert.rejects(async () => {
            const changed = await openRunSession({ ...input, contract: { skillHash: 'changed-skill' } });
            await changed.close();
        }, { code: 'RECOVERY_INCOMPATIBLE' });
        const same = await openRunSession(input); await same.close();
    } finally { await rm(stateRoot, { recursive: true, force: true }); }
});

test('tool and model budgets survive reopening and replaying an admitted task consumes no second slot', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-budget-'));
    const input = { stateRoot, runId: 'budget-run', options: { models: createModels(), registry: createRegistry() }, agent: {} };
    let session;
    try {
        session = await openRunSession(input);
        assert.equal(session.admit('tool', 'tool-1', 2), true);
        assert.equal(session.admit('model', 'generation-1', 1), true);
        await session.close(); session = await openRunSession(input);
        assert.equal(session.admit('tool', 'tool-1', 2), true);
        assert.equal(session.admit('tool', 'tool-2', 2), true);
        assert.equal(session.admit('tool', 'tool-3', 2), false);
        assert.equal(session.admit('model', 'generation-1', 1), true);
        assert.equal(session.admit('model', 'generation-2', 1), false);
    } finally { await session?.close(); await rm(stateRoot, { recursive: true, force: true }); }
});

test('a newly uncertain safe tool durably blocks both further model work and reopening', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-block-'));
    const input = { stateRoot, runId: 'blocked-run', options: { models: createModels(), registry: createRegistry() }, agent: {} };
    let session;
    try {
        session = await openRunSession(input);
        session.block('工具结果未确认');
        assert.throws(() => session.assertProgressAllowed(), { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
        await session.close(); session = undefined;
        await assert.rejects(openRunSession(input), { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
    } finally { await session?.close(); await rm(stateRoot, { recursive: true, force: true }); }
});

test('active time accumulates across sessions while idle manual waiting consumes no execution time', async () => {
    const stateRoot = await mkdtemp(join(tmpdir(), 'pi-recovery-time-'));
    const input = { stateRoot, runId: 'time-run', options: { models: createModels(), registry: createRegistry() }, agent: {} };
    let session;
    try {
        session = await openRunSession(input);
        const activity = session.startActivity();
        await new Promise(resolve => setTimeout(resolve, 70));
        activity.stop();
        const elapsed = session.elapsedMs();
        assert.ok(elapsed >= 50);
        await session.close(); session = undefined;
        await new Promise(resolve => setTimeout(resolve, 120));
        session = await openRunSession(input);
        assert.equal(session.elapsedMs(), elapsed);
        session.observeActivity('background-shell', Date.now() - 1000, Date.now() - 500);
        assert.ok(session.elapsedMs() >= elapsed + 400, 'background shell activity is charged during Worker absence');
        const charged = session.elapsedMs();
        session.observeActivity('background-shell', Date.now() - 1000, Date.now() - 500);
        assert.ok(session.elapsedMs() < charged + 40, 'observations must merge, not charge the same job twice');
    } finally { await session?.close(); await rm(stateRoot, { recursive: true, force: true }); }
});
