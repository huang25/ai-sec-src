const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');

module.exports = async ({ nestRoot, nestRequire, database, queue, service, tools, runs, events, scopes, definition, name }) => {
  const local = path => require(resolve(nestRoot, 'src', path));
  const { NestFactory, APP_GUARD, APP_INTERCEPTOR } = nestRequire('@nestjs/core');
  const { Module, ValidationPipe } = nestRequire('@nestjs/common');
  const { FastifyAdapter } = nestRequire('@nestjs/platform-fastify');
  const { JwtService } = nestRequire('@nestjs/jwt');
  const { PiWorkflowController } = local('modules/pi-workflows/pi-workflow.controller.ts');
  const { PiWorkflowService } = local('modules/pi-workflows/pi-workflow.service.ts');
  const { PiResourceService } = local('modules/pi-workflows/pi-resource.service.ts');
  const { PiToolProxyService } = local('modules/pi-workflows/pi-tool-proxy.service.ts');
  const { ConfigService } = nestRequire('@nestjs/config');
  const { PiRuntimeGuard } = local('modules/pi-workflows/pi-runtime.guard.ts');
  const { PiStreamGuard } = local('modules/pi-workflows/pi-stream.guard.ts');
  const { PiScopeService } = local('modules/pi-workflows/pi-scope.service.ts');
  const { PiArtifactHttpPolicy, PI_WORKFLOW_CORS_HEADERS } = local('modules/pi-workflows/pi-artifact-http-policy.ts');
  const { JwtAuthGuard } = local('modules/auth/guards/jwt-auth.guard.ts');
  const { RbacGuard } = local('modules/auth/guards/rbac.guard.ts');
  const { JwtStrategy } = local('modules/auth/strategies/jwt.strategy.ts');
  const { AuthService } = local('modules/auth/auth.service.ts');
  const { TokenService } = local('modules/auth/services/token.service.ts');
  const { REDIS_CLIENT } = local('common/decorators/inject-redis.decorator.ts');
  const { TransformInterceptor } = local('common/interceptors/transform.interceptor.ts');
  const { TimeoutInterceptor } = local('common/interceptors/timeout.interceptor.ts');
  const { SecurityConfig, AppConfig, GatewayConfig } = local('config/index.ts');
  const jwtSecret = randomUUID();
  const runtimeToken = randomUUID();
  const otherToken = randomUUID();
  class VerificationModule {}
  Module({
    controllers: [PiWorkflowController],
    providers: [
      { provide: PiWorkflowService, useValue: service },
      { provide: PiToolProxyService, useValue: tools },
      { provide: ConfigService, useValue: { get: key => key === 'gateway' ? { serviceTokens: { 'pi-runtime': runtimeToken, 'other-service': otherToken } } : undefined } },
      { provide: PiResourceService, useValue: {} },
      { provide: PiScopeService, useValue: scopes },
      { provide: SecurityConfig.KEY, useValue: { jwtSecret } },
      { provide: AppConfig.KEY, useValue: { multiDeviceLogin: true } },
      { provide: GatewayConfig.KEY, useValue: { serviceTokens: { 'pi-runtime': runtimeToken, 'other-service': otherToken } } },
      { provide: REDIS_CLIENT, useValue: queue.client },
      { provide: AuthService, useValue: {
        getPasswordVersionByUid: async () => '1',
        getPermissionsCache: async uid => uid === 13 ? [] : ['pi-workflow:view', 'pi-workflow:run', 'pi-workflow:manage'],
      } },
      { provide: TokenService, useValue: { checkAccessToken: async () => true } },
      JwtStrategy, PiRuntimeGuard, PiStreamGuard, PiArtifactHttpPolicy,
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RbacGuard },
      { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
      { provide: APP_INTERCEPTOR, useFactory: () => new TimeoutInterceptor(6000) },
    ],
  })(VerificationModule);
  const app = await NestFactory.create(VerificationModule, new FastifyAdapter(), { logger: false });
  app.enableCors({ origin: 'https://platform.example', allowedHeaders: ['Content-Type', 'Authorization', 'Accept', ...PI_WORKFLOW_CORS_HEADERS] });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const jwt = new JwtService({ secret: jwtSecret });
  const userHeaders = uid => ({ authorization: `Bearer ${jwt.sign({ uid, pv: 1, roles: ['user'] }, { expiresIn: '5m' })}` });
  const runtimeHeaders = { 'content-type': 'application/json', 'x-service-caller': 'pi-runtime', 'x-service-token': runtimeToken, 'x-runtime-user-id': '11', 'x-runtime-tenant-id': 'user:11' };
  const request = (path, options = {}) => fetch(`${base}/api/pi-workflows/${path}`, options);
  try {
    const preflight = await request('runs', { method: 'OPTIONS', headers: { origin: 'https://platform.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization,last-event-id' } });
    assert.equal(preflight.status, 204);
    const corsHeaders = preflight.headers.get('access-control-allow-headers').toLowerCase();
    assert.ok(corsHeaders.includes('last-event-id'));
    assert.equal((await request('definitions')).status, 401);
    assert.equal(String((await (await request('definitions', { headers: userHeaders(13) })).json()).code), '1102');
    const publication = await request('definitions', { method: 'POST', headers: { ...userHeaders(11), 'content-type': 'application/json' }, body: JSON.stringify({ name: 'verify', description: 'HTTP verification', definition }) });
    assert.equal(publication.status, 201, await publication.text());
    const { applyMigration, migrationPlan } = await import('../migrate.mjs');
    const candidate = await migrationPlan(resolve(__dirname, '../migration.example.json'));
    const plan = { workflows: [{ name: 'verify', description: 'HTTP verification', definition }, ...candidate.workflows] };
    const migration = await applyMigration(plan, `${base}/api`, userHeaders(11).authorization.slice(7));
    assert.equal(migration.published[0].version, 1);
    const repeatedMigration = await applyMigration(plan, `${base}/api`, userHeaders(11).authorization.slice(7));
    assert.ok(repeatedMigration.published.every(item => item.version === 1));
    const submitted = await request('runs', { method: 'POST', headers: { ...userHeaders(11), 'content-type': 'application/json' }, body: JSON.stringify({ workflow: 'verify', task: 'http task', idempotency_key: randomUUID(), allow_output_export: true }) });
    assert.equal(submitted.status, 201);
    const run = (await submitted.json()).data;
    assert.equal((await request(`runs/${run.id}`, { headers: userHeaders(12) })).status, 404);
    assert.equal((await request(`runs/${run.id}/stream`, { headers: { ...userHeaders(12), accept: 'text/event-stream' } })).status, 404);
    assert.equal((await request(`runs/${run.id}/stream`, { headers: { ...userHeaders(11), accept: 'text/event-stream', 'last-event-id': '-1' } })).status, 400);
    const executionId = randomUUID();
    const job = (await queue.getJob(run.id)).data;
    const claimBody = JSON.stringify({ execution_id: executionId, job });
    assert.equal((await request(`internal/runs/${run.id}/claim`, { method: 'POST', headers: { ...runtimeHeaders, 'x-service-token': 'wrong' }, body: claimBody })).status, 401);
    assert.equal((await request(`internal/runs/${run.id}/claim`, { method: 'POST', headers: { ...runtimeHeaders, 'x-service-caller': 'other-service', 'x-service-token': otherToken }, body: claimBody })).status, 403);
    assert.equal((await request(`internal/runs/${run.id}/claim`, { method: 'POST', headers: runtimeHeaders, body: claimBody })).status, 201);
    const modelPolicyResponse = await request(`internal/runs/${run.id}/model-policy`, { method: 'POST', headers: runtimeHeaders, body: JSON.stringify({ execution_id: executionId }) });
    assert.equal(modelPolicyResponse.status, 201);
    assert.equal(modelPolicyResponse.headers.get('cache-control'), 'no-store');
    const artifactBody = JSON.stringify({ execution_id: executionId, path: 'reports/result.txt', content: Buffer.from('authorized output').toString('base64') });
    assert.equal((await request(`internal/runs/${run.id}/artifacts`, { method: 'POST', headers: runtimeHeaders, body: artifactBody })).status, 201);
    const maximumArtifact = Buffer.alloc(3 * 1024 * 1024, 255);
    const maximumBody = JSON.stringify({ execution_id: executionId, path: 'reports/maximum.bin', content: maximumArtifact.toString('base64') });
    const maximumResponse = await request(`internal/runs/${run.id}/artifacts`, { method: 'POST', headers: runtimeHeaders, body: maximumBody });
    assert.equal(maximumResponse.status, 201, await maximumResponse.text());
    assert.equal((await app.inject({ url: `/api/pi-workflows/internal/runs/${run.id}/artifacts`, method: 'POST', headers: runtimeHeaders, payload: JSON.stringify({ execution_id: executionId, path: 'too-large', content: 'A'.repeat(96 * 1024 * 1024) }) })).statusCode, 413);
    assert.equal((await app.inject({ url: `/api/pi-workflows/internal/runs/${run.id}/events`, method: 'POST', headers: runtimeHeaders, payload: maximumBody })).statusCode, 413);
    assert.equal((await request(`internal/runs/${run.id}/artifacts`, { method: 'POST', headers: runtimeHeaders, body: JSON.stringify({ execution_id: executionId, path: '../secret', content: 'eA==' }) })).status, 400);
    assert.equal((await request(`internal/runs/${run.id}/artifacts`, { method: 'POST', headers: runtimeHeaders, body: JSON.stringify({ execution_id: randomUUID(), path: 'foreign.txt', content: 'eA==' }) })).status, 409);
    await service.publishWorkflow({ name: 'verify', description: 'HTTP verification', definition: { ...definition, allowOutputExport: false } }, 11);
    const deniedExport = await service.submit({ workflow: 'verify', task: 'export denied', idempotency_key: randomUUID(), allow_output_export: true }, 12);
    assert.equal((await queue.getJob(deniedExport.id)).data.authorization.allowOutputExport, false);
    await service.cancel(deniedExport.id, 12);
    const listedArtifacts = await request(`runs/${run.id}/artifacts`, { headers: userHeaders(11) });
    assert.equal(listedArtifacts.status, 200);
    const artifactList = (await listedArtifacts.json()).data;
    const artifact = artifactList.find(item => item.path === 'reports/result.txt');
    const maximum = artifactList.find(item => item.path === 'reports/maximum.bin');
    assert.ok(maximum);
    const maximumDownload = await request(`runs/${run.id}/artifacts/${maximum.id}`, { headers: userHeaders(11) });
    assert.deepEqual(Buffer.from((await maximumDownload.json()).data.content, 'base64'), maximumArtifact);
    assert.equal(artifact.path, 'reports/result.txt');
    const downloadedArtifact = await request(`runs/${run.id}/artifacts/${artifact.id}`, { headers: userHeaders(11) });
    assert.equal(downloadedArtifact.headers.get('cache-control'), 'private, no-store');
    assert.equal(Buffer.from((await downloadedArtifact.json()).data.content, 'base64').toString(), 'authorized output');
    assert.equal((await request(`runs/${run.id}/artifacts`, { headers: userHeaders(12) })).status, 404);
    const streamResponse = await request(`runs/${run.id}/stream`, { headers: { ...userHeaders(11), accept: 'text/event-stream' }, signal: AbortSignal.timeout(15000) });
    assert.equal(streamResponse.status, 200);
    const reader = streamResponse.body.getReader();
    let received = '';
    let liveEvent;
    const receiving = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += Buffer.from(value).toString();
        if (received.includes('http-live-progress')) liveEvent?.();
      }
    })();
    await new Promise(resolve => setTimeout(resolve, 6500));
    const postEvent = async (type, payload) => {
      const response = await request(`internal/runs/${run.id}/events`, { method: 'POST', headers: runtimeHeaders, body: JSON.stringify({ execution_id: executionId, event_key: randomUUID(), type, payload }) });
      assert.equal(response.status, 201, await response.text());
    };
    const progress = new Promise(resolve => { liveEvent = resolve; });
    await postEvent('assistant_progress', { text: 'http-live-progress' });
    await Promise.race([progress, new Promise((_, reject) => setTimeout(() => reject(new Error('SSE live delivery timed out')), 5000).unref())]);
    const cursor = (await service.events(run.id, 11)).at(-1).id;
    await postEvent('completed', { result: { summary: 'http-complete' } });
    await receiving;
    assert.ok(received.includes('event: assistant_progress'));
    assert.ok(received.includes('event: succeeded'));
    assert.ok(!received.includes('"code":200'));
    const replay = await request(`runs/${run.id}/stream`, { headers: { ...userHeaders(11), accept: 'text/event-stream', 'last-event-id': String(cursor) }, signal: AbortSignal.timeout(10000) });
    const replayText = await replay.text();
    assert.ok(replayText.includes('http-complete'));
    assert.ok(!replayText.includes('http-live-progress'));
    const peer = new PiWorkflowService(database, service.workflowRepository, runs, events, queue, service.resources, service.models, scopes, service.keys);
    assert.equal((await peer.events(run.id, 11, String(cursor))).length, 1);
    if (process.env.PI_TEST_OLLAMA === '1') {
      process.env.PI_RUNTIME_ALLOW_LOCAL_MODEL = 'true';
      const { PiModelPolicyService } = local('modules/pi-workflows/pi-model-policy.service.ts');
      service.models = new PiModelPolicyService({}, {});
      await require('./worker.cjs')({ service, queue, base, runtimeToken, definition, request, userHeaders });
    }
    console.log(JSON.stringify({ passed: true, fixture: 'real Nest controllers/JWT/RBAC/interceptors; identity cache fixture', checks: ['JWT-required', 'RBAC', 'owner-isolation', 'SSE-auth', 'SSE-cursor', 'service-token', 'service-caller', 'live-SSE', 'idle-heartbeat', 'terminal-close', 'Last-Event-ID', 'database-cross-instance-replay', 'maximum-binary-artifact-http-roundtrip', 'artifact-route-body-limit', 'unchanged-default-body-limit'] }, null, 2));
  } finally {
    await app.close();
  }
};
