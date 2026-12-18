const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');

module.exports = async ({ nestRoot, service, database, queue, definition }) => {
  const { assertPiSubmissionAllowed } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-rollout.ts'));
  assertPiSubmissionAllowed({});
  assert.throws(() => assertPiSubmissionAllowed({ NODE_ENV: 'production' }));
  assertPiSubmissionAllowed({ NODE_ENV: 'production', PI_RUNTIME_SUBMISSIONS_ENABLED: 'true' });
  assertPiSubmissionAllowed({ PI_RUNTIME_ENABLED_USER_IDS: '11,12' });
  assert.throws(() => assertPiSubmissionAllowed({ PI_RUNTIME_SUBMISSIONS_ENABLED: 'maybe' }));
  await service.publishWorkflow({ name: 'verify', description: 'rollout', definition }, 11);
  const run = await service.submit({ workflow: 'verify', task: 'migration verification', idempotency_key: randomUUID() }, 11);
  process.env.PI_RUNTIME_SUBMISSIONS_ENABLED = 'false';
  try {
    await assert.rejects(service.submit({ workflow: 'verify', task: 'denied', idempotency_key: randomUUID() }, 11));
    assert.equal((await service.getRun(run.id, 11)).status, 'queued');
    const job = (await queue.getJob(run.id)).data;
    await database.query('UPDATE platform.pi_runs SET task=$2 WHERE id=$1', [run.id, 'legacy private input']);
    await assert.rejects(service.claimRun(run.id, randomUUID(), job), /任务声明与租户范围不一致/);
    await service.cancel(run.id, 11);
    assert.equal((await service.getRun(run.id, 11)).status, 'cancelled');
  } finally {
    delete process.env.PI_RUNTIME_SUBMISSIONS_ENABLED;
  }
  console.log(JSON.stringify({ passed: true, checks: ['production-default-deny', 'no-user-allowlist', 'submission-kill-switch', 'read-and-cancel-during-drain', 'legacy-plaintext-claim-refused'] }, null, 2));
};
