import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { PlatformClient, PlatformRejected, positiveInteger, verifyTask } from '../src/platform-client.ts';

test('signed declarations reject payload changes and malformed signatures', () => {
  const payload = { runId: randomUUID(), userId: 11, tenantId: null, authorization: { resources: [] } };
  const job = { ...payload, signature: createHmac('sha256', 'test-secret').update(JSON.stringify(payload)).digest('hex') };
  assert.equal(verifyTask(job, 'test-secret'), true);
  assert.equal(verifyTask({ ...job, userId: 12 }, 'test-secret'), false);
  assert.equal(verifyTask({ ...job, signature: 'invalid' }, 'test-secret'), false);
  assert.equal(verifyTask({ ...job, signature: '' }, 'test-secret'), false);
});

test('worker capacity supports 100 slots but rejects invalid values', () => {
  assert.equal(positiveInteger('100', 2, 100), 100);
  assert.equal(positiveInteger(undefined, 2, 100), 2);
  for (const value of ['0', '-1', 'NaN', '1.5', 'Infinity', '101']) {
    assert.throws(() => positiveInteger(value, 2, 100));
  }
});

test('platform client handles Nest envelopes, empty prefixes and retry-stable bodies', async () => {
  const calls = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ path: request.url, body: Buffer.concat(chunks).toString(), headers: request.headers });
    if (calls.length === 1) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 200, data: { accepted: true } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = new PlatformClient(`http://127.0.0.1:${server.address().port}/`, 'service-secret', '');
    const job = { runId: 'run-id', userId: 11, tenantId: null };
    const result = await client.request(job, 'events', { event_key: 'stable', payload: {} });
    assert.deepEqual(result, { accepted: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body, calls[1].body);
    assert.equal(calls[0].path, '/pi-workflows/internal/runs/run-id/events');
    assert.equal(calls[0].headers['x-service-caller'], 'pi-runtime');
    assert.equal(calls[0].headers['x-service-token'], 'service-secret');
    assert.equal(calls[0].headers['x-runtime-user-id'], '11');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('authorization rejection is never retried', async () => {
  let calls = 0;
  const server = createServer((_request, response) => { calls++; response.writeHead(403).end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = new PlatformClient(`http://127.0.0.1:${server.address().port}`, 'test');
    await assert.rejects(client.request({ runId: 'run', userId: 11, tenantId: null }, 'claim', {}), PlatformRejected);
    assert.equal(calls, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
