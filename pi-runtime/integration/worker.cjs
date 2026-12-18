const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:net');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async ({ service, queue, base, runtimeToken, definition, request, userHeaders }) => {
  const portReservation = createServer();
  await new Promise(resolve => portReservation.listen(0, '127.0.0.1', resolve));
  const port = portReservation.address().port;
  await new Promise(resolve => portReservation.close(resolve));
  const worker = spawn(process.execPath, ['src/worker.ts'], {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, PI_RUNTIME_REDIS_URL: process.env.PI_TEST_REDIS_URL,
      PI_RUNTIME_QUEUE_PREFIX: queue.keyPrefix, PI_RUNTIME_PLATFORM_URL: base,
      PI_RUNTIME_SERVICE_TOKEN: runtimeToken, PI_RUNTIME_HEALTH_PORT: String(port), PI_RUNTIME_CONCURRENCY: '2' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let diagnostics = '';
  worker.stdout.on('data', data => { diagnostics = (diagnostics + data).slice(-8000); });
  worker.stderr.on('data', data => { diagnostics = (diagnostics + data).slice(-8000); });
  const until = async (predicate, timeout = 120000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (worker.exitCode !== null || worker.signalCode !== null) throw new Error(`worker exited: ${diagnostics}`);
      const value = await predicate();
      if (value) return value;
      await delay(100);
    }
    throw new Error(`worker verification timed out: ${diagnostics}`);
  };
  try {
    await until(async () => fetch(`http://127.0.0.1:${port}/health`).then(response => response.ok).catch(() => false), 15000);
    await service.publishWorkflow({ name: 'verify-worker', description: 'worker verification', definition: {
      ...definition, model: 'ollama/qwen3.6:35b', tools: ['read', 'bash'], allowOutputExport: true,
      systemPrompt: 'Follow the user task precisely. You MUST finish by calling report_result exactly once with the requested summary, findings and artifacts. A plain text response does not finish the task. Keep responses brief.',
      sandbox: { ...definition.sandbox, timeoutSec: 180 },
    } }, 11);
    const startedAt = Date.now();
    let run;
    let terminal;
    let streamText = '';
    let modelAttempts = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      modelAttempts++;
      run = await service.submit({ workflow: 'verify-worker', task: 'First write a short progress sentence. Use bash to run exactly: mkdir -p /workspace/out/verification && printf artifact-export-verified > /workspace/out/verification/result.txt . Then call report_result exactly once with summary "worker-ollama-verified", empty findings and artifacts containing only "verification/result.txt". Do not answer with the result in plain text. /no_think', idempotency_key: randomUUID(), allow_output_export: true }, 11);
      const response = await request(`runs/${run.id}/stream`, { headers: { ...userHeaders(11), accept: 'text/event-stream' }, signal: AbortSignal.timeout(210000) });
      const stream = response.text();
      terminal = await until(async () => {
        const current = await service.getRun(run.id, 11);
        return ['succeeded', 'failed', 'cancelled'].includes(current.status) && current;
      }, 210000);
      streamText = await stream;
      if (terminal.status === 'succeeded' && terminal.result?.result?.summary === 'worker-ollama-verified') break;
    }
    assert.equal(terminal.status, 'succeeded', JSON.stringify(terminal) + diagnostics);
    assert.equal(terminal.result.result.summary, 'worker-ollama-verified');
    assert.ok(streamText.includes('assistant_progress'));
    assert.ok(streamText.includes('tool_started'));
    assert.ok(streamText.includes('tool_completed'));
    assert.ok(streamText.includes('report_result'), 'report_result must be called, not replaced with a plain-text fallback');
    assert.ok(streamText.includes('succeeded'));
    const cancelled = await service.submit({ workflow: 'verify-worker', task: 'Use bash to run sleep 60, then report_result with summary done. /no_think', idempotency_key: randomUUID() }, 11);
    await until(async () => (await service.getRun(cancelled.id, 11)).status === 'running', 15000);
    await service.cancel(cancelled.id, 11);
    await until(async () => (await service.getRun(cancelled.id, 11)).status === 'cancelled', 15000);
    const history = await service.events(run.id, 11);
    assert.ok(history.some(event => event.type === 'authorization'));
    assert.ok(history.some(event => event.type === 'session_started'));
    assert.ok(history.some(event => event.type === 'session_message' && event.payload.role === 'user'));
    assert.ok(history.some(event => event.type === 'session_message' && event.payload.role === 'assistant'));
    assert.ok(history.some(event => event.type === 'session_finished'));
    assert.equal(history.filter(event => ['succeeded', 'failed', 'cancelled'].includes(event.type)).length, 1);
    const artifacts = await service.listArtifacts(run.id, 11);
    assert.equal(artifacts.length, 1);
    assert.equal(artifacts[0].path, 'verification/result.txt');
    const artifact = await service.downloadArtifact(run.id, artifacts[0].id, 11);
    assert.equal(Buffer.from(artifact.content, 'base64').toString().trim(), 'artifact-export-verified');
    console.log(JSON.stringify({ passed: true, scope: 'real worker process + Bull + HTTP internal protocol + PostgreSQL + Docker + Ollama + authenticated SSE', model: 'qwen3.6:35b', modelAttempts, durationMs: Date.now() - startedAt, checks: ['worker-health', 'model-policy-hook', 'streamed-progress', 'tool-audit', 'structured-result', 'running-cancellation', 'terminal-uniqueness'] }, null, 2));
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) {
      const exited = new Promise(resolve => worker.once('exit', resolve));
      worker.kill('SIGTERM');
      const timer = setTimeout(() => worker.kill('SIGKILL'), 15000);
      await exited;
      clearTimeout(timer);
    }
  }
};
