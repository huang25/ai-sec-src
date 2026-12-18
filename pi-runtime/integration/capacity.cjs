const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');

module.exports = async ({ queue, service, definition }) => {
  if (process.env.PI_TEST_CAPACITY !== '100') throw new Error('Explicitly set PI_TEST_CAPACITY=100; this test starts 100 isolated Docker containers');
  const { ensureImage, startSandbox } = await import(pathToFileURL(resolve(__dirname, '../src/sandbox.ts')));
  const execute = promisify(execFile);
  // The Windows acceptance host reaches Docker through SSH. Bound transport
  // connections without reducing the 100 simultaneously running sandboxes.
  let transports = 0;
  const waiting = [];
  const transport = async operation => {
    if (transports >= 8) await new Promise(resolve => waiting.push(resolve));
    else transports++;
    try { return await operation(); }
    finally { const next = waiting.shift(); if (next) next(); else transports--; }
  };
  const workflow = { ...definition, name: 'capacity', sandbox: { ...definition.sandbox, timeoutSec: 300 } };
  await ensureImage(workflow.sandbox.image);
  await service.publishWorkflow({ name: 'capacity', description: 'capacity infrastructure verification', definition: workflow }, 11);
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let allActive;
  const reached = new Promise(resolve => { allActive = resolve; });
  let active = 0;
  let peak = 0;
  let failures = 0;
  const latencies = [];
  const sandboxes = new Set();
  const startedAt = Date.now();
  let finished = 0;
  let completed;
  const done = new Promise(resolve => { completed = resolve; });
  queue.process(100, async job => {
    const executionId = randomUUID();
    let sandbox;
    let heartbeat;
    try {
      assert.equal((await service.claimRun(job.data.runId, executionId, job.data)).acquired, true);
      heartbeat = setInterval(() => void service.heartbeat(job.data.runId, executionId).catch(() => {}), 2000);
      sandbox = await transport(() => startSandbox(workflow, `capacity-${randomUUID()}`, { files: [] }));
      sandboxes.add(sandbox);
      active++;
      peak = Math.max(peak, active);
      latencies.push(Date.now() - startedAt);
      if (active === 100) allActive();
      await barrier;
      const result = await transport(() => execute('docker', ['exec', sandbox.container, 'sh', '-c', 'printf capacity > /workspace/out/result; cat /workspace/out/result']));
      assert.equal(result.stdout, 'capacity');
      await service.recordRuntimeEvent(job.data.runId, { execution_id: executionId, event_key: randomUUID(), type: 'completed', payload: { result: { summary: result.stdout } } }, { userId: 11, tenantId: job.data.tenantId });
    } catch (error) {
      failures++;
      console.error('Capacity diagnostic:', error.message);
      throw error;
    } finally {
      clearInterval(heartbeat);
      if (sandbox) {
        active--;
        await transport(() => sandbox.destroy());
        sandboxes.delete(sandbox);
      }
      finished++;
      if (finished === 120) completed();
    }
  });
  const timer = setTimeout(() => release(), 120000);
  try {
    const runs = await Promise.all(Array.from({ length: 120 }, () => service.submit({ workflow: 'capacity', task: 'bounded sandbox scheduling test', idempotency_key: randomUUID() }, 11)));
    await Promise.race([reached, new Promise((_, reject) => setTimeout(() => reject(new Error(`100 active sandboxes not reached; peak=${peak}`)), 110000).unref())]);
    await new Promise(resolve => setTimeout(resolve, 1000));
    const counts = await queue.getJobCounts();
    assert.equal(counts.active, 100);
    assert.equal(counts.waiting, 20);
    const resourceInfo = JSON.parse((await execute('docker', ['info', '--format', '{{json .}}'])).stdout);
    release();
    await Promise.race([done, new Promise((_, reject) => setTimeout(() => reject(new Error('capacity completion timed out')), 120000).unref())]);
    assert.equal(peak, 100);
    assert.equal(failures, 0);
    for (const run of runs) assert.equal((await service.getRun(run.id, 11)).status, 'succeeded');
    latencies.sort((first, second) => first - second);
    const durationMs = Date.now() - startedAt;
    console.log(JSON.stringify({ passed: true, scope: 'real PostgreSQL claims + Bull concurrency + 100 real hardened Docker sandboxes; deterministic shell workload, NOT model inference/full worker benchmark', tasks: 120, peakActiveSandboxes: peak, queuedAtPeak: counts.waiting, failures, durationMs,
      throughputTasksPerSecond: 120000 / durationMs, startLatencyP50Ms: latencies[59], startLatencyP95Ms: latencies[113],
      sandboxLimit: workflow.sandbox, dockerCpus: resourceInfo.NCPU, dockerMemoryBytes: resourceInfo.MemTotal, processMemory: process.memoryUsage() }, null, 2));
  } finally {
    release();
    clearTimeout(timer);
    await queue.pause(true);
    await Promise.all([...sandboxes].map(sandbox => sandbox.destroy()));
  }
};
