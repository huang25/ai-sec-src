const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const { fork, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { createServer } = require('node:http');
const nestRoot = resolve(__dirname, '../../nest-admin');
const nestRequire = createRequire(resolve(nestRoot, 'package.json'));
process.env.TS_NODE_PROJECT = resolve(nestRoot, 'tsconfig.json');
process.env.TS_NODE_TRANSPILE_ONLY = 'true';
process.env.PI_RUNTIME_TASK_SECRET = randomUUID();
process.env.PI_RUNTIME_SUBMISSIONS_ENABLED = 'true';
process.env.PI_RUNTIME_ALLOW_LOCAL_MODEL = 'true';
process.env.PI_RUNTIME_RECOVERY_ENABLED = 'true';
nestRequire('reflect-metadata');
nestRequire('ts-node/register');
nestRequire('tsconfig-paths').register({ baseUrl: nestRoot, paths: { '~/*': ['src/*'] } });
const local = path => require(resolve(nestRoot, 'src', path));

async function main() {
    if (!process.env.PI_TEST_DATABASE_URL || !process.env.PI_TEST_REDIS_URL) throw new Error('Use isolated database and Redis test URLs');
    const { DataSource } = nestRequire('typeorm');
    const Bull = nestRequire('bull');
    const entities = [
        ['pi-workflows/pi-run.entity', 'PiRunEntity'], ['pi-workflows/pi-workflow.entity', 'PiWorkflowEntity'],
        ['pi-workflows/pi-run-event.entity', 'PiRunEventEntity'], ['pi-workflows/pi-resource.entity', 'PiResourceEntity'],
        ['pi-catalog/pi-skill.entity', 'PiSkillEntity'], ['pi-catalog/pi-mcp.entity', 'PiMcpServerEntity'],
        ['pi-catalog/pi-ext-system.entity', 'PiExtSystemEntity'],
        ['teaching-agent/teaching-task.entity', 'TeachingTaskEntity'], ['teaching-agent/teaching-rule.entity', 'TeachingRuleEntity'],
        ['teaching-agent/teaching-operation-log.entity', 'TeachingOperationLogEntity'], ['pharmacy-agent/prescription.entity', 'PrescriptionEntity'],
    ].map(([path, name]) => local(`modules/${path}.ts`)[name]);
    const byName = Object.fromEntries(entities.map(entity => [entity.name, entity]));
    const database = new DataSource({ type: 'postgres', url: process.env.PI_TEST_DATABASE_URL, entities });
    await database.initialize();
    const queuePrefix = `recovery-${randomUUID()}`;
    const queue = new Bull('pi:workflow-runs', process.env.PI_TEST_REDIS_URL, { prefix: queuePrefix });
    let app;
    const workers = [];
    let modelServer, stateRoot, toolServer;
    let workerRunId;
    try {
        await database.query(await readFile(resolve(nestRoot, 'deploy/sql/pi-workflow-schema.sql'), 'utf8'));
        await database.query('DROP TABLE platform.pi_tool_executions; ALTER TABLE platform.pi_runs DROP COLUMN runtime_state_ref, DROP COLUMN resume_count, DROP COLUMN interrupted_at, DROP COLUMN interruption_code, DROP COLUMN execution_budget, DROP COLUMN recovery_storage;');
        const upgrade = await readFile(resolve(nestRoot, 'deploy/sql/pi-workflow-recovery-upgrade.sql'), 'utf8');
        await database.query(upgrade); await database.query(upgrade);
        await database.query('ALTER TABLE platform.pi_artifacts DROP CONSTRAINT pi_artifacts_size_check; ALTER TABLE platform.pi_artifacts ADD CONSTRAINT pi_artifacts_size_check CHECK(size >= 0 AND size <= 2097152);');
        const outputUpgrade = await readFile(resolve(nestRoot, 'deploy/sql/pi-workflow-output-limits-upgrade.sql'), 'utf8');
        await database.query(outputUpgrade); await database.query(outputUpgrade);
        console.log('PASS: existing schema upgrades additively and the same upgrade can be executed twice');
        const systemSchema = await readFile(resolve(nestRoot, 'deploy/sql/postgres.sql'), 'utf8');
        for (const name of ['sys_menu', 'sys_role', 'sys_role_menus']) {
            const ddl = systemSchema.match(new RegExp(`CREATE TABLE public\\.${name} \\([\\s\\S]*?\\n\\);`));
            assert.ok(ddl, `real system DDL must contain ${name}`);
            await database.query(ddl[0]);
        }
        await database.query("INSERT INTO sys_role(name,value,status) VALUES ('Fixture ordinary user','user',1)");
        const menuSeed = await readFile(resolve(nestRoot, 'deploy/sql/menu-permission-seed.sql'), 'utf8');
        const recoveryPermissions = ['pi-workflow:resume', 'pi-workflow:recovery:purge', 'agent-app:teaching:resume', 'agent-app:pharmacy:resume'];
        await database.query(menuSeed);
        const registered = await database.query('SELECT m.id,m.permission,p.path AS parent FROM sys_menu m JOIN sys_menu p ON p.id=m.parent_id WHERE m.permission=ANY($1) ORDER BY m.permission', [recoveryPermissions]);
        assert.equal(registered.length, 4);
        assert.deepEqual(Object.fromEntries(registered.map(row => [row.permission, row.parent])), {
            'pi-workflow:resume': '/workflow/manage', 'pi-workflow:recovery:purge': '/workflow/manage',
            'agent-app:teaching:resume': '/agent-app/teaching', 'agent-app:pharmacy:resume': '/agent-app/pharmacy',
        });
        await database.query(menuSeed);
        assert.deepEqual(await database.query('SELECT m.id,m.permission,p.path AS parent FROM sys_menu m JOIN sys_menu p ON p.id=m.parent_id WHERE m.permission=ANY($1) ORDER BY m.permission', [recoveryPermissions]), registered);
        assert.equal((await database.query('SELECT 1 FROM sys_role_menus rm JOIN sys_menu m ON m.id=rm.menu_id WHERE m.permission=ANY($1)', [recoveryPermissions])).length, 0,
            'new recovery and purge permissions must not be automatically granted to ordinary roles');
        console.log('PASS: menu seed registers four recovery actions under correct pages, is idempotent, and grants no recovery privileges');
        const teachingSql = await readFile(resolve(nestRoot, 'deploy/sql/teaching-agent.sql'), 'utf8');
        await database.query(teachingSql.slice(0, teachingSql.indexOf('COMMIT;') + 7));
        const pharmacySql = await readFile(resolve(nestRoot, 'deploy/sql/pharmacy-prescription.sql'), 'utf8');
        await database.query(pharmacySql.slice(0, pharmacySql.indexOf('INSERT INTO platform.pi_mcp_servers')) + '\nCOMMIT;');
        const repository = name => database.getRepository(byName[name]);
        const { PiScopeService } = local('modules/pi-workflows/pi-scope.service.ts');
        // External identity boundary: users 11/12 own tasks; 13 has view only.
        const users = { findUserById: async id => [11, 12, 13, 14].includes(id) ? { id, username: `fixture-${id}` } : undefined };
        const scopes = new PiScopeService(users);
        const { PiSkillService } = local('modules/pi-catalog/pi-skill.service.ts');
        const { PiMcpService } = local('modules/pi-catalog/pi-mcp.service.ts');
        const { PiExtSystemService } = local('modules/pi-catalog/pi-ext-system.service.ts');
        const { PiResourceService } = local('modules/pi-workflows/pi-resource.service.ts');
        const { PiModelPolicyService } = local('modules/pi-workflows/pi-model-policy.service.ts');
        const { PiToolProxyService } = local('modules/pi-workflows/pi-tool-proxy.service.ts');
        const { PiWorkflowService } = local('modules/pi-workflows/pi-workflow.service.ts');
        const skills = new PiSkillService(repository('PiSkillEntity'), undefined, database);
        const mcp = new PiMcpService(repository('PiMcpServerEntity'));
        const ext = new PiExtSystemService(repository('PiExtSystemEntity'));
        const resources = new PiResourceService(repository('PiResourceEntity'), undefined, undefined, users, scopes);
        const models = new PiModelPolicyService({ effective: async () => ({ items: [{ displayName: 'worker-fixture', effective: true }] }) },
            { getUserQuota: async () => ({ status: 1, quota: 100, allocatedQuota: 100 }) });
        const service = new PiWorkflowService(database, repository('PiWorkflowEntity'), repository('PiRunEntity'),
            repository('PiRunEventEntity'), queue, resources, models, scopes,
            { workflowKeyFor: async () => ({ key: 'fixture-only' }) }, skills, mcp, ext,
            { getLimitedRoleIds: async id => id === 14 ? null : [] });
        const { TeachingAgentService } = local('modules/teaching-agent/teaching-agent.service.ts');
        const { TeachingAgentController } = local('modules/teaching-agent/teaching-agent.controller.ts');
        const { PharmacyAgentService } = local('modules/pharmacy-agent/pharmacy-agent.service.ts');
        const { PharmacyAgentController } = local('modules/pharmacy-agent/pharmacy-agent.controller.ts');
        const mediaBoundary = { getDownloadUrl: async () => 'http://media.invalid/fixture', exists: async () => false };
        const teaching = new TeachingAgentService(repository('TeachingTaskEntity'), repository('TeachingRuleEntity'),
            repository('TeachingOperationLogEntity'), repository('PiRunEntity'), mediaBoundary, resources, service, users);
        const pharmacy = new PharmacyAgentService(repository('PrescriptionEntity'), repository('PiRunEntity'), repository('PiRunEventEntity'), mediaBoundary, resources, service);
        const tools = new PiToolProxyService(repository('PiRunEntity'), repository('PiWorkflowEntity'), repository('PiRunEventEntity'), skills, mcp, ext);
        const { Module, ValidationPipe } = nestRequire('@nestjs/common');
        const { NestFactory, APP_GUARD } = nestRequire('@nestjs/core');
        const { FastifyAdapter } = nestRequire('@nestjs/platform-fastify');
        const { ConfigService } = nestRequire('@nestjs/config');
        const { PiWorkflowController } = local('modules/pi-workflows/pi-workflow.controller.ts');
        const { RbacGuard } = local('modules/auth/guards/rbac.guard.ts');
        const { AuthService } = local('modules/auth/auth.service.ts');
        const { PiRuntimeGuard } = local('modules/pi-workflows/pi-runtime.guard.ts');
        const runtimeToken = randomUUID();
        class IdentityBoundary {
            canActivate(context) {
                const request = context.switchToHttp().getRequest();
                const id = Number(request.headers['x-test-user']);
                if (id) request.user = { uid: id, roles: [id === 14 ? 'admin' : 'user'] };
                return true;
            }
        }
        class RecoveryTestModule {}
        Module({ controllers: [PiWorkflowController, TeachingAgentController, PharmacyAgentController], providers: [
            { provide: TeachingAgentService, useValue: teaching }, { provide: PharmacyAgentService, useValue: pharmacy },
            { provide: PiWorkflowService, useValue: service }, { provide: PiResourceService, useValue: resources },
            { provide: PiToolProxyService, useValue: tools }, PiRuntimeGuard,
            { provide: ConfigService, useValue: { get: key => key === 'gateway' ? { serviceTokens: { 'pi-runtime': runtimeToken } } : undefined } },
            { provide: AuthService, useValue: { getPermissionsCache: async id => id === 13 ? ['pi-workflow:view'] : ['pi-workflow:manage', 'pi-workflow:view', 'pi-workflow:run', 'pi-workflow:resume', 'agent-app:teaching:list', 'agent-app:teaching:resume', 'agent-app:pharmacy:list', 'agent-app:pharmacy:resume'] } },
            { provide: APP_GUARD, useClass: IdentityBoundary }, { provide: APP_GUARD, useClass: RbacGuard },
        ] })(RecoveryTestModule);
        app = await NestFactory.create(RecoveryTestModule, new FastifyAdapter(), { logger: false });
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
        await app.init();
        const api = async (path, user, body) => {
            const response = await app.inject({ method: body ? 'POST' : 'GET', url: `/pi-workflows/${path}`,
                headers: { 'x-test-user': String(user), ...(body ? { 'content-type': 'application/json' } : {}) },
                ...(body ? { payload: body } : {}) });
            return { status: response.statusCode, data: response.json() };
        };
        const runtime = async (runId, action, body) => {
            const response = await app.inject({ method: 'POST', url: `/pi-workflows/internal/runs/${runId}/${action}`,
                headers: { 'content-type': 'application/json', 'x-service-caller': 'pi-runtime', 'x-service-token': runtimeToken,
                    'x-runtime-user-id': '11', 'x-runtime-tenant-id': 'user:11' }, payload: body });
            return { status: response.statusCode, data: response.json() };
        };
        const definition = { name: 'recovery-api', description: 'Recovery API verification', systemPrompt: 'Call report_result',
            model: 'ollama/qwen3.6:35b', tools: ['read'], skills: [], mcpServers: [], externalSystems: [], allowedPaths: ['/workspace'], mounts: [],
            sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 60 } };
        assert.equal((await api('definitions', 11, { name: definition.name, description: definition.description, definition })).status, 201);
        const submitted = await api('runs', 11, { workflow: definition.name, task: 'resume acceptance', idempotency_key: randomUUID() });
        assert.equal(submitted.status, 201, JSON.stringify(submitted));
        const run = submitted.data;
        const job = (await queue.getJob(run.id)).data;
        const execution = randomUUID();
        assert.equal((await runtime(run.id, 'claim', { execution_id: execution, job })).status, 409,
            'a legacy Worker must never acquire a recovery job');
        assert.equal((await runtime(run.id, 'claim', { execution_id: execution, job, recovery_protocol: 1 })).data.acquired, true);
        const interrupted = await runtime(run.id, 'events', { execution_id: execution, event_key: randomUUID(), type: 'interrupted',
            payload: { code: 'WORKER_SHUTDOWN', runtimeStateRef: run.id, budget: { version: 1, elapsedMs: 1234, toolCalls: 1, modelGenerations: 1 } } });
        assert.equal(interrupted.status, 201, JSON.stringify(interrupted));
        assert.equal((await api(`runs/${run.id}`, 11)).data.status, 'interrupted');
        assert.equal((await api(`runs/${run.id}`, 11)).data.recovery.canResume, true);
        const requestId = randomUUID();
        const resumed = await api(`runs/${run.id}/resume`, 11, { request_id: requestId });
        assert.equal(resumed.status, 201, JSON.stringify(resumed));
        assert.equal(resumed.data.id, run.id);
        assert.equal(resumed.data.status, 'recovering');
        assert.equal(resumed.data.resumeCount, 1);
        const repeated = await api(`runs/${run.id}/resume`, 11, { request_id: requestId });
        assert.equal(repeated.data.resumeCount, 1, 'same action must not resume twice');
        const merged = await api(`runs/${run.id}/resume`, 11, { request_id: randomUUID() });
        assert.equal(merged.status, 201, 'concurrent independent continue actions merge into one execution');
        assert.equal(merged.data.resumeCount, 1);
        assert.equal((await api(`runs/${run.id}/resume`, 12, { request_id: randomUUID() })).status, 404);
        console.log('PASS: interrupted run continues via HTTP with same run ID and idempotent manual resume');
        const resumedJob = (await queue.getJob(`${run.id}:resume:1`)).data;
        const resumedExecution = randomUUID();
        assert.equal((await runtime(run.id, 'claim', { execution_id: resumedExecution, job: resumedJob, recovery_protocol: 1 })).data.acquired, true);
        assert.equal((await runtime(run.id, 'heartbeat', { execution_id: execution })).status, 409, 'previous Worker is fenced out');
        if (process.argv.includes('--skip-lease')) {
            await runtime(run.id, 'events', { execution_id: resumedExecution, event_key: randomUUID(), type: 'interrupted',
                payload: { code: 'WORKER_SHUTDOWN', runtimeStateRef: run.id } });
            console.log('NOTE: this invocation uses explicit interruption; run without --skip-lease for real lease expiry');
        } else {
            console.log('Waiting for the real 60-second execution lease to expire...');
            await new Promise(resolve => setTimeout(resolve, 61000));
            await service.recoverUndispatchedRuns();
            assert.equal((await api(`runs/${run.id}`, 11)).data.status, 'interrupted', 'lease expiry must preserve manual recovery');
            console.log('PASS: expired Worker lease preserves the run for manual recovery');
        }
        assert.equal((await runtime(run.id, 'cleanup-policy', { execution_id: resumedExecution })).data.removable, false,
            'an interruption must not trigger automatic sandbox destruction');
        console.log('PASS: interrupted sandbox is retained for reattachment');
        const cancelled = await api(`runs/${run.id}/cancel`, 11, {});
        assert.equal(cancelled.data.status, 'cancelled', 'an interrupted task can be explicitly cancelled');
        console.log('PASS: an interrupted task can be explicitly cancelled');
        await database.query("UPDATE platform.pi_runs SET updated_at = now() - interval '90 days' WHERE id=$1", [run.id]);
        await service.cleanupExpiredRuns();
        assert.equal((await api(`runs/${run.id}`, 11)).status, 200, 'recovery data has no automatic expiry, even after cancellation');
        console.log('PASS: recovery records survive the ordinary retention sweep');
        const rerunId = randomUUID();
        const rerun = await api(`runs/${run.id}/rerun`, 11, { request_id: rerunId });
        assert.equal(rerun.status, 201, JSON.stringify(rerun));
        assert.notEqual(rerun.data.id, run.id);
        assert.equal((await api(`runs/${run.id}/rerun`, 11, { request_id: rerunId })).data.id, rerun.data.id);
        assert.equal((await api(`runs/${run.id}`, 11)).data.status, 'cancelled');
        await api(`runs/${rerun.data.id}/cancel`, 11, {});
        console.log('PASS: rerun creates one new execution while preserving the old cancelled history');
        let effects = 0, loseToolResponse = false;
        toolServer = createServer((request, response) => {
            effects++;
            if (loseToolResponse) { request.socket.destroy(); return; }
            response.end(JSON.stringify({ receipt: 'saved-receipt' }));
        });
        await new Promise(resolve => toolServer.listen(0, '127.0.0.1', resolve));
        await ext.create({ code: 'receipt-service', name: 'Receipt fixture', egressAllowlist: ['127.0.0.1'],
            config: { callMode: 'http_api', baseUrl: `http://127.0.0.1:${toolServer.address().port}`, actions: [
                { code: 'write', name: 'Write receipt', kind: 'write', method: 'POST', path: '/receipt', params: [] }] } }, 'user:11', 11);
        const receiptDefinition = { ...definition, name: 'receipt-api', externalSystems: [{ system: 'receipt-service', actions: ['write'], writeConfirm: true }] };
        assert.equal((await api('definitions', 11, { name: receiptDefinition.name, description: 'Receipt fixture', definition: receiptDefinition })).status, 201);
        const receiptRun = (await api('runs', 11, { workflow: receiptDefinition.name, task: 'one receipt', idempotency_key: randomUUID() })).data;
        const receiptExecution = randomUUID();
        const receiptJob = (await queue.getJob(receiptRun.id)).data;
        assert.equal((await runtime(receiptRun.id, 'claim', { execution_id: receiptExecution, job: receiptJob, recovery_protocol: 1 })).data.acquired, true);
        const toolRequest = { execution_id: receiptExecution, tool: 'ext__receipt-service__write', logical_call_id: 'receipt-call-001', arguments: {} };
        const firstReceipt = await runtime(receiptRun.id, 'tool-call', toolRequest);
        assert.equal(firstReceipt.status, 201, JSON.stringify(firstReceipt));
        assert.equal((await runtime(receiptRun.id, 'tool-call', toolRequest)).data.text, firstReceipt.data.text);
        assert.equal(effects, 1, 'an HTTP response retry must reuse the saved external receipt');
        assert.equal((await runtime(receiptRun.id, 'tool-call', { ...toolRequest, arguments: { changed: true } })).status, 409);
        console.log('PASS: external tool response retries return the original receipt without repeating the operation');
        loseToolResponse = true;
        const uncertainRequest = { ...toolRequest, logical_call_id: 'uncertain-call' };
        assert.equal((await runtime(receiptRun.id, 'tool-call', uncertainRequest)).status, 409);
        assert.equal((await runtime(receiptRun.id, 'tool-call', uncertainRequest)).status, 409);
        assert.equal(effects, 2, 'an unconfirmed external write may never be automatically repeated');
        await runtime(receiptRun.id, 'events', { execution_id: receiptExecution, event_key: randomUUID(), type: 'interrupted',
            payload: { runtimeStateRef: receiptRun.id, code: 'RECOVERY_RECONCILIATION_REQUIRED' } });
        assert.equal((await api(`runs/${receiptRun.id}/resume`, 11, { request_id: randomUUID() })).status, 409);
        const denied = await api(`runs/${receiptRun.id}/resume`, 13, { request_id: randomUUID() });
        assert.equal(String(denied.data.code), local('constants/error-code.constant.ts').ErrorEnum.NO_PERMISSION.split(':')[0]);
        console.log('PASS: uncertain writes and users without the resume button permission are blocked');
        const administrative = async (id, user, action, requestId = randomUUID()) => api(`runs/${id}/recovery-data/${action}`, user, { request_id: requestId, confirm: action === 'purge' });
        const inspectRequest = randomUUID();
        const inspected = await administrative(run.id, 14, 'inspect', inspectRequest);
        assert.equal(inspected.status, 201, JSON.stringify(inspected));
        assert.equal(inspected.data.recoveryStorage.status, 'inspect_requested');
        assert.equal((await administrative(run.id, 14, 'inspect', inspectRequest)).status, 201);
        const purgeDenied = await administrative(run.id, 11, 'purge');
        assert.equal(String(purgeDenied.data.code), local('constants/error-code.constant.ts').ErrorEnum.NO_PERMISSION.split(':')[0]);
        assert.equal((await administrative(receiptRun.id, 14, 'purge')).status, 409, 'uncertain external writes prevent administrative deletion');
        console.log('PASS: recovery administration is permission-gated, idempotent and blocked by uncertain operations');
        await require('./recovery-business.cjs')({ app, api, runtime, queue, repository });
        const deliveryRun = (await api('runs', 11, { workflow: definition.name, task: 'saved report', idempotency_key: randomUUID() })).data;
        const deliveryExecution = randomUUID();
        await runtime(deliveryRun.id, 'claim', { execution_id: deliveryExecution, recovery_protocol: 1, job: (await queue.getJob(deliveryRun.id)).data });
        await runtime(deliveryRun.id, 'events', { execution_id: deliveryExecution, event_key: randomUUID(), type: 'completed', payload: { result: { summary: 'preserved', artifacts: [] } } });
        const rejectedDelivery = await api(`runs/${deliveryRun.id}/retry-delivery`, 11, { request_id: randomUUID() });
        assert.equal(rejectedDelivery.status, 409, 'attachment delivery requires the original export grant');
        if (!process.argv.includes('--skip-worker')) {
            // Full public boundary: Bull -> real Worker -> Docker/Shell -> HTTP -> manual resume.
            await app.listen(0, '127.0.0.1');
            const platformUrl = await app.getUrl();
            let shellReported;
            const shellCommitted = new Promise(resolve => { shellReported = resolve; });
            let hold = true;
            modelServer = createServer(async (request, response) => {
                const chunks = []; for await (const chunk of request) chunks.push(chunk);
                const body = JSON.parse(Buffer.concat(chunks).toString());
                const result = body.messages.find(message => message.role === 'tool');
                if (result && hold) { shellReported(); return; }
                const call = result ? { name: 'report_result', arguments: JSON.stringify({ summary: result.content, findings: [], artifacts: ['receipt'], data: { unifiedReport: { courseName: 'Recovery acceptance course' } } }) }
                    : { name: 'bash', arguments: JSON.stringify({ command: 'printf once >> /workspace/out/receipt; cat /workspace/out/receipt', timeout: 30 }) };
                const base = { id: 'worker-model', object: 'chat.completion.chunk', created: 1, model: 'worker-fixture' };
                response.writeHead(200, { 'content-type': 'text/event-stream' });
                response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: result ? 'report-call' : 'shell-call', type: 'function', function: call }] }, finish_reason: null }] })}\n\n`);
                response.end(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
            });
            await new Promise(resolve => modelServer.listen(0, '127.0.0.1', resolve));
            stateRoot = await mkdtemp(resolve(tmpdir(), 'pi-worker-acceptance-'));
            const workerDefinition = { ...definition, name: 'worker-acceptance', model: 'newapi/worker-fixture', tools: ['bash'], allowOutputExport: true };
            const healthListener = createServer();
            await new Promise(resolve => healthListener.listen(0, '127.0.0.1', resolve));
            const healthPort = String(healthListener.address().port);
            await new Promise(resolve => healthListener.close(resolve));
            assert.equal((await api('definitions', 11, { name: workerDefinition.name, description: 'Worker acceptance', definition: workerDefinition })).status, 201);
            const workerRun = (await api('runs', 11, { workflow: workerDefinition.name, task: 'write one receipt', idempotency_key: randomUUID(), allow_output_export: true })).data;
            workerRunId = workerRun.id;
            const course = await repository('TeachingTaskEntity').save({ runId: workerRun.id, title: 'Worker acceptance course', course: 'Worker acceptance course',
                teacher: 'Fixture', subject: 'Fixture', createdBy: 11, status: 'running', awaitingReview: false });
            const courseHttp = async (action, body) => {
                const response = await app.inject({ method: body ? 'POST' : 'GET', url: `/teaching-agent/tasks/${course.id}${action}`,
                    headers: { 'x-test-user': '14' }, ...(body ? { payload: body } : {}) });
                return { status: response.statusCode, data: response.json() };
            };
            const startWorker = () => {
                const child = fork(resolve(__dirname, '../src/worker.ts'), [], { silent: true, env: { ...process.env,
                    PI_RUNTIME_REDIS_URL: process.env.PI_TEST_REDIS_URL, PI_RUNTIME_PLATFORM_URL: platformUrl,
                    PI_RUNTIME_API_PREFIX: '', PI_RUNTIME_SERVICE_TOKEN: runtimeToken, PI_RUNTIME_QUEUE_PREFIX: queuePrefix,
                    PI_RUNTIME_STATE_ROOT: stateRoot, PI_RUNTIME_HEALTH_PORT: healthPort, PI_RUNTIME_CONCURRENCY: '1',
                    PI_RUNTIME_NEWAPI_BASE_URL: `http://127.0.0.1:${modelServer.address().port}/v1` } });
                workers.push(child); let logs = '';
                child.stderr.on('data', data => { logs = (logs + data).slice(-16000); });
                child.diagnostic = () => logs;
                child.on('exit', code => { if (code && code !== null) console.error('Worker diagnostic:', logs); });
                return child;
            };
            const firstWorker = startWorker();
            await Promise.race([shellCommitted, once(firstWorker, 'exit').then(() => { throw new Error('Worker exited before committing shell receipt'); }),
                new Promise((_, reject) => setTimeout(() => reject(new Error(`Worker did not execute the queued recovery task: ${firstWorker.diagnostic()}`)), 45000).unref())]);
            const killed = once(firstWorker, 'exit'); firstWorker.kill('SIGKILL'); await killed;
            console.log('Waiting for the killed real Worker lease to expire...');
            await new Promise(resolve => setTimeout(resolve, 61000));
            await service.recoverUndispatchedRuns();
            assert.equal((await api(`runs/${workerRunId}`, 11)).data.status, 'interrupted');
            assert.equal((await courseHttp('')).data.status, 'interrupted');
            assert.equal((await courseHttp('/resume', { request_id: randomUUID() })).status, 201);
            hold = false; startWorker();
            let completed;
            for (let attempt = 0; attempt < 100; attempt++) {
                completed = (await api(`runs/${workerRunId}`, 11)).data;
                if (completed.status === 'succeeded' || completed.status === 'failed') break;
                await new Promise(resolve => setTimeout(resolve, 300));
            }
            assert.equal(completed.status, 'succeeded', JSON.stringify(completed));
            assert.equal(completed.result.summary, 'once', 'Worker recovery never reruns the completed shell');
            assert.equal(completed.executionBudget.modelGenerations, 2, 'the resumed generation reuses its budget admission');
            assert.equal(completed.executionBudget.toolCalls, 1, 'the original bash call is counted once across attempts');
            assert.ok(completed.executionBudget.elapsedMs < 60000, 'manual lease-expiry waiting is excluded from execution time');
            const courseCompleted = (await courseHttp('')).data;
            assert.equal(courseCompleted.status, 'done', JSON.stringify(courseCompleted));
            assert.equal(courseCompleted.report.unifiedReport.courseName, 'Recovery acceptance course');
            console.log('PASS: real Bull Worker crash, lease expiry and manual continue preserve a single shell effect');
            const waitMaintenance = async expected => {
                let current;
                for (let attempt = 0; attempt < 100; attempt++) {
                    current = (await api(`runs/${workerRunId}`, 11)).data;
                    if ([expected, 'error'].includes(current.recoveryStorage?.status)) break;
                    await new Promise(resolve => setTimeout(resolve, 300));
                }
                assert.equal(current.recoveryStorage?.status, expected, JSON.stringify(current));
                assert.equal(current.status, 'succeeded', 'administration never changes the completed business outcome');
                assert.equal(current.result.summary, 'once');
                return current;
            };
            const retryId = randomUUID();
            const retry = await courseHttp('/retry-delivery', { request_id: retryId });
            assert.equal(retry.status, 201, JSON.stringify(retry));
            await waitMaintenance('delivered');
            assert.equal((await api(`runs/${workerRunId}/retry-delivery`, 11, { request_id: retryId })).status, 201);
            assert.equal((await api(`runs/${workerRunId}/artifacts`, 11)).data.length, 1, 'delivery retries do not duplicate attachments');
            console.log('PASS: successful runs retry only saved artifact delivery and preserve their successful outcome');
            await administrative(workerRunId, 14, 'inspect');
            const storage = await waitMaintenance('inspected');
            assert.ok(storage.recoveryStorage.sessionBytes > 0);
            assert.ok(storage.recoveryStorage.workspaceBytes > 0);
            await administrative(workerRunId, 14, 'purge');
            assert.equal((await waitMaintenance('purged')).recovery.available, false);
            console.log('PASS: real Worker measures and explicitly purges recovery data without changing the saved report');
        }
    } finally {
        for (const worker of workers) if (worker.exitCode === null && worker.signalCode === null) { const ended = once(worker, 'exit'); worker.kill('SIGKILL'); await ended; }
        modelServer?.closeAllConnections(); if (modelServer) await new Promise(resolve => modelServer.close(resolve));
        toolServer?.closeAllConnections(); if (toolServer) await new Promise(resolve => toolServer.close(resolve));
        if (workerRunId) {
            try { execFileSync('docker', ['rm', '-f', '-v', `pi-runtime-run-${workerRunId}`], { stdio: 'ignore' }); } catch {}
            const volumes = execFileSync('docker', ['volume', 'ls', '-q', '--filter', `label=pi-runtime.task-id=${workerRunId}`], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean);
            for (const volume of volumes) execFileSync('docker', ['volume', 'rm', volume], { stdio: 'ignore' });
        }
        if (stateRoot) await rm(stateRoot, { recursive: true, force: true });
        await app?.close(); await queue.obliterate({ force: true }); await queue.close(); await database.destroy();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
