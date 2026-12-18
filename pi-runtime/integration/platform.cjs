const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');

const nestRoot = resolve(__dirname, '../../nest-admin');
const nestRequire = createRequire(resolve(nestRoot, 'package.json'));
process.env.TS_NODE_PROJECT = resolve(nestRoot, 'tsconfig.json');
process.env.TS_NODE_TRANSPILE_ONLY = 'true';
process.env.PI_RUNTIME_TASK_SECRET = randomUUID();
nestRequire('reflect-metadata');
nestRequire('ts-node/register');
nestRequire('tsconfig-paths').register({ baseUrl: nestRoot, paths: { '~/*': ['src/*'] } });
const { DataSource } = nestRequire('typeorm');
const { Client } = nestRequire('pg');
const Bull = nestRequire('bull');
const { PiWorkflowService, PI_RUN_QUEUE } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-workflow.service.ts'));
const { PiWorkflowEntity } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-workflow.entity.ts'));
const { PiRunEntity, PiRunStatus } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-run.entity.ts'));
const { PiRunEventEntity } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-run-event.entity.ts'));
const { PiResourceEntity } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-resource.entity.ts'));
const { PiScopeService } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-scope.service.ts'));
const piSchemaSql = resolve(nestRoot, 'deploy/sql/pi-workflow-schema.sql');

async function main() {
    if (!process.env.PI_TEST_DATABASE_URL || !process.env.PI_TEST_REDIS_URL) throw new Error('Set PI_TEST_DATABASE_URL (admin connection) and PI_TEST_REDIS_URL; a temporary database and isolated queue will be created');
    const name = `pi_verify_${Date.now()}`;
    const admin = new Client({ connectionString: process.env.PI_TEST_DATABASE_URL });
    await admin.connect();
    let database;
    let queue;
    try {
        await admin.query(`CREATE DATABASE "${name}"`);
        const url = new URL(process.env.PI_TEST_DATABASE_URL);
        url.pathname = `/${name}`;
        const catalog = [
            ['pi-skill', 'PiSkillEntity'], ['pi-mcp', 'PiMcpServerEntity'], ['pi-ext-system', 'PiExtSystemEntity'],
        ].map(([file, symbol]) => require(resolve(nestRoot, `src/modules/pi-catalog/${file}.entity.ts`))[symbol]);
        database = new DataSource({ type: 'postgres', url: url.toString(), entities: [PiWorkflowEntity, PiRunEntity, PiRunEventEntity, PiResourceEntity, ...catalog] });
        await database.initialize();
        await database.query(await readFile(piSchemaSql, 'utf8'));
        await database.getRepository(catalog[0]).save({ tenantId: 'user:11', code: 'code-review', name: 'Review fixture',
            description: 'Isolated migration fixture', content: '# Review fixture', contentHash: '1'.repeat(64), files: [], status: 'active' });
        queue = new Bull(PI_RUN_QUEUE, process.env.PI_TEST_REDIS_URL, { prefix: name });
        await queue.isReady();
        const runs = database.getRepository(PiRunEntity);
        const events = database.getRepository(PiRunEventEntity);
        const { PiModelPolicyService } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-model-policy.service.ts'));
        let granted = true;
        let available = true;
        const policy = new PiModelPolicyService(
            { effective: async userId => ({ items: [{ effective: granted && userId === 11, displayName: 'verification-model' }] }) },
            { getUserQuota: async () => ({ status: 1, quota: available ? 100 : 0, allocatedQuota: 100 }) },
        );
        assert.equal((await policy.authorize('newapi/verification-model', 11)).provider, 'newapi');
        await assert.rejects(policy.authorize('newapi/verification-model', 12));
        granted = false;
        await assert.rejects(policy.authorize('newapi/verification-model', 11));
        granted = true;
        available = false;
        await assert.rejects(policy.authorize('newapi/verification-model', 11));
        await assert.rejects(policy.authorize('untrusted/model', 11));
        const scopes = new PiScopeService({ findUserById: async userId => [11, 12, 13, 14].includes(userId) ? { id: userId } : undefined });
        const { PiSkillService } = require(resolve(nestRoot, 'src/modules/pi-catalog/pi-skill.service.ts'));
        const { PiMcpService } = require(resolve(nestRoot, 'src/modules/pi-catalog/pi-mcp.service.ts'));
        const { PiExtSystemService } = require(resolve(nestRoot, 'src/modules/pi-catalog/pi-ext-system.service.ts'));
        const skills = new PiSkillService(database.getRepository(catalog[0]), undefined, database);
        const mcp = new PiMcpService(database.getRepository(catalog[1]));
        const ext = new PiExtSystemService(database.getRepository(catalog[2]));
        const service = new PiWorkflowService(database, database.getRepository(PiWorkflowEntity), runs, events, queue, { authorize: async () => [] }, { authorize: async () => ({ provider: 'ollama' }) }, scopes, { workflowKeyFor: async () => ({ id: 0, key: 'sk-workflow-fixture' }) }, skills, mcp, ext, { getLimitedRoleIds: async () => null });
        const { PiToolProxyService } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-tool-proxy.service.ts'));
        const tools = new PiToolProxyService(runs, database.getRepository(PiWorkflowEntity), events, skills, mcp, ext);
        const definition = {
            name: 'verify', description: 'verification', systemPrompt: 'Call report_result to finish',
            skills: [], mcpServers: [], tools: ['read'], allowedPaths: ['/workspace'], mounts: [],
            allowOutputExport: true,
            sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 30 },
        };
        const scenario = { http: './http.cjs', capacity: './capacity.cjs', resources: './resources.cjs', artifacts: './artifacts.cjs', rollout: './rollout.cjs' }[process.env.PI_TEST_SCENARIO];
        if (scenario) return await require(scenario)({ nestRoot, nestRequire, database, queue, service, tools, runs, events, scopes, definition, name });
        await service.publishWorkflow({ name: 'verify', description: 'verification', definition }, 11);
        await assert.rejects(service.publishWorkflow({ name: 'bad', description: 'bad', definition: { ...definition, mounts: [{ hostPath: '/etc', containerPath: '/workspace' }] } }, 11));
        await assert.rejects(service.publishWorkflow({ name: 'bad', description: 'bad', definition: { ...definition, resources: [{ path: '/etc' }] } }, 11));
        const dto = { workflow: 'verify', task: 'verification task', idempotency_key: randomUUID() };
        const run = await service.submit(dto, 11);
        assert.equal(run.status, 'queued');
        const job = await queue.getJob(run.id);
        assert.ok(job.data.task.startsWith('pi-sealed:v1:'));
        const { decryptTaskInput } = await import(require('node:url').pathToFileURL(resolve(__dirname, '../src/platform-client.ts')));
        assert.equal(decryptTaskInput(job.data.task, process.env.PI_RUNTIME_TASK_SECRET), dto.task);
        assert.throws(() => decryptTaskInput(job.data.task, 'wrong-secret'));
        const { redactPiAudit } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-audit-security.ts'));
        process.env.PI_RUNTIME_AUDIT_SENSITIVE_VALUES = JSON.stringify(['configured-fragmented-secret']);
        assert.ok(!redactPiAudit({ text: 'configured-fragmented-secret' }).text.includes('configured-fragmented-secret'));
        assert.ok(!redactPiAudit({ text: 'prefix configured-fragment' }).text.includes('configured-fragment'));
        assert.equal(redactPiAudit({ apiKey: 'private', nested: { password: 'private' } }).nested.password, '[REDACTED]');
        delete process.env.PI_RUNTIME_AUDIT_SENSITIVE_VALUES;
        assert.equal(service.verifyJob(job.data), true);
        await service.publishWorkflow({ name: 'verify', description: 'v2', definition }, 11);
        assert.equal((await service.submit(dto, 11)).id, run.id);
        assert.equal((await queue.getJob(run.id)).data.workflowVersion, 1);
        await assert.rejects(service.submit({ ...dto, task: 'changed' }, 11));
        await assert.rejects(service.getRun(run.id, 12));
        await assert.rejects(service.events(run.id, 12));
        await assert.rejects(service.events(run.id, 11, '-1'));
        await assert.rejects(service.cancel(run.id, 12));
        const firstExecution = randomUUID();
        const secondExecution = randomUUID();
        const claims = await Promise.all([service.claimRun(run.id, firstExecution, job.data), service.claimRun(run.id, secondExecution, job.data)]);
        assert.equal(claims.filter(claim => claim.acquired).length, 1);
        const executionId = claims[0].acquired ? firstExecution : secondExecution;
        await service.heartbeat(run.id, executionId);
        await assert.rejects(service.heartbeat(run.id, randomUUID()));
        const event = { execution_id: executionId, event_key: randomUUID(), type: 'assistant_progress', payload: { text: 'safe token=not-for-storage' } };
        await assert.rejects(service.recordRuntimeEvent(run.id, event, { userId: 12, tenantId: null }));
        await service.recordRuntimeEvent(run.id, event, { userId: 11, tenantId: run.tenantId });
        assert.equal((await service.recordRuntimeEvent(run.id, event, { userId: 11, tenantId: run.tenantId })).duplicate, true);
        await service.cancel(run.id, 11);
        assert.equal((await service.heartbeat(run.id, executionId)).cancelRequested, true);
        const terminal = { execution_id: executionId, event_key: randomUUID(), type: 'completed', payload: { result: { summary: 'done' } } };
        await service.recordRuntimeEvent(run.id, terminal, { userId: 11, tenantId: run.tenantId });
        assert.equal((await service.getRun(run.id, 11)).status, PiRunStatus.CANCELLED);
        assert.equal((await service.recordRuntimeEvent(run.id, terminal, { userId: 11, tenantId: run.tenantId })).duplicate, true);
        await assert.rejects(service.recordRuntimeEvent(run.id, { ...terminal, event_key: randomUUID(), type: 'failed' }, { userId: 11, tenantId: run.tenantId }));
        const history = await service.events(run.id, 11);
        assert.equal(history.filter(item => ['succeeded', 'failed', 'cancelled'].includes(item.type)).length, 1);
        assert.equal(history.find(item => item.eventKey === event.event_key).payload.text.includes('not-for-storage'), false);
        assert.equal((await service.events(run.id, 11, String(history.at(-1).id))).length, 0);
        const queued = await service.submit({ ...dto, idempotency_key: randomUUID() }, 11);
        await service.cancel(queued.id, 11);
        assert.equal((await service.claimRun(queued.id, randomUUID(), (await queue.getJob(queued.id)).data)).terminal, true);
        const simultaneous = { ...dto, idempotency_key: randomUUID() };
        const submissions = await Promise.all(Array.from({ length: 12 }, () => service.submit(simultaneous, 11)));
        assert.equal(new Set(submissions.map(item => item.id)).size, 1);
        const expired = submissions[0];
        const expiredJob = (await queue.getJob(expired.id)).data;
        expiredJob.authorization.expiresAt = new Date(Date.now() - 1000).toISOString();
        const { signature, ...expiredPayload } = expiredJob;
        expiredJob.signature = createHmac('sha256', process.env.PI_RUNTIME_TASK_SECRET).update(JSON.stringify(expiredPayload)).digest('hex');
        assert.equal((await service.claimRun(expired.id, randomUUID(), expiredJob)).terminal, true);
        assert.equal((await service.getRun(expired.id, 11)).status, PiRunStatus.FAILED);
        const lost = await service.submit({ ...dto, idempotency_key: randomUUID() }, 11);
        const lostExecution = randomUUID();
        await service.claimRun(lost.id, lostExecution, (await queue.getJob(lost.id)).data);
        await runs.update({ id: lost.id }, { leaseExpiresAt: new Date(Date.now() - 1000) });
        await service.recoverUndispatchedRuns();
        assert.equal((await service.getRun(lost.id, 11)).status, PiRunStatus.FAILED);
        await assert.rejects(service.recordRuntimeEvent(lost.id, { ...terminal, execution_id: lostExecution }, { userId: 11, tenantId: lost.tenantId }));
        await runs.update({ id: expired.id }, { updatedAt: new Date(Date.now() - 31 * 86400000) });
        await service.cleanupExpiredRuns();
        assert.equal(await runs.countBy({ id: expired.id }), 0);
        assert.equal(await events.countBy({ runId: expired.id }), 0);
        assert.equal(await queue.getJob(expired.id), null);
        console.log(JSON.stringify({ passed: true, database: name, checks: ['deploy-schema', 'model-grant-denial', 'model-quota-preflight', 'workflow-policy', 'version-pinning', 'idempotency', 'concurrent-idempotency', 'ownership', 'cursor', 'claim-race', 'heartbeat', 'cancel', 'event-deduplication', 'terminal-uniqueness', 'redaction', 'replay', 'expired-declaration', 'lease-recovery', 'retention-cascade'] }, null, 2));
    } finally {
        if (queue) {
            await queue.obliterate({ force: true });
            await queue.close();
        }
        if (database?.isInitialized) await database.destroy();
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        await admin.end();
    }
}

main().catch(error => { console.error(error.stack ?? String(error)); process.exitCode = 1; });
