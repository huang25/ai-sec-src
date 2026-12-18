const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async ({ app, api, runtime, queue, repository }) => {
    const http = async (url, user, body) => {
        const response = await app.inject({ url, method: body ? 'POST' : 'GET', headers: { 'x-test-user': String(user) }, ...(body ? { payload: body } : {}) });
        return { status: response.statusCode, data: response.json() };
    };
    const makeInterrupted = async () => {
        const run = (await api('runs', 11, { workflow: 'recovery-api', task: 'business recovery', idempotency_key: randomUUID() })).data;
        const executionId = randomUUID();
        await runtime(run.id, 'claim', { execution_id: executionId, recovery_protocol: 1, job: (await queue.getJob(run.id)).data });
        await runtime(run.id, 'events', { execution_id: executionId, event_key: randomUUID(), type: 'interrupted', payload: { runtimeStateRef: run.id, code: 'WORKER_SHUTDOWN' } });
        return run;
    };
    const courseRun = await makeInterrupted();
    const course = await repository('TeachingTaskEntity').save({ runId: courseRun.id, title: 'Recovery course', course: 'Recovery course',
        teacher: 'Fixture', subject: 'Fixture', createdBy: 11, status: 'running', awaitingReview: false });
    const detail = await http(`/teaching-agent/tasks/${course.id}`, 14);
    assert.equal(detail.data.status, 'interrupted');
    assert.equal(detail.data.recovery.canResume, true);
    const denied = await http(`/teaching-agent/tasks/${course.id}/resume`, 11, { request_id: randomUUID() });
    assert.equal(denied.status, 403, 'an uploader cannot resume a course without administrator eligibility');
    const resumed = await http(`/teaching-agent/tasks/${course.id}/resume`, 14, { request_id: randomUUID() });
    assert.equal(resumed.status, 201, JSON.stringify(resumed));
    assert.equal(resumed.data.runId, courseRun.id);
    const platformRun = (await api(`runs/${courseRun.id}`, 11)).data;
    assert.equal(platformRun.status, 'recovering');
    assert.equal(platformRun.userId, 11, 'administrative resume preserves the original execution identity');
    const events = (await api(`runs/${courseRun.id}/events`, 11)).data;
    assert.ok(events.some(event => event.type === 'recovering' && event.payload.actorId === 14 && event.payload.executionUserId === 11));
    const pharmacyRun = await makeInterrupted();
    const prescription = await repository('PrescriptionEntity').save({ runId: pharmacyRun.id, resourceId: randomUUID(), objectKey: 'fixture',
        createdBy: 11, status: 'running' });
    const drugDetail = await http(`/pharmacy-agent/prescriptions/${prescription.id}`, 11);
    assert.equal(drugDetail.data.status, 'interrupted');
    const drugResume = await http(`/pharmacy-agent/prescriptions/${prescription.id}/resume`, 11, { request_id: randomUUID() });
    assert.equal(drugResume.status, 201, JSON.stringify(drugResume));
    assert.equal(drugResume.data.runId, pharmacyRun.id);
    assert.equal((await http(`/pharmacy-agent/prescriptions/${prescription.id}/resume`, 12, { request_id: randomUUID() })).status, 404);
    console.log('PASS: course and pharmacy use the shared resume API, preserving identity, ownership and administrator eligibility');
    await api(`runs/${courseRun.id}/cancel`, 11, {});
    await api(`runs/${pharmacyRun.id}/cancel`, 11, {});
};
