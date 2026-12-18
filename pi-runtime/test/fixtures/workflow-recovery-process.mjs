import { runWorkflow } from '../../src/runner.ts';

const [stateRoot, endpoint, runId, mode] = process.argv.slice(2);
process.env.PI_RUNTIME_NEWAPI_BASE_URL = endpoint;
const controller = new AbortController();
process.on('message', message => {
    if (message?.type === 'suspend') controller.abort(Object.assign(new Error('worker shutting down'), { kind: 'worker_shutdown' }));
});
const result = await runWorkflow({
    workflow: 'recovery-verification', task: 'Create one receipt, then report success.', requestId: runId,
    recovery: { stateRoot },
    platform: {
        signal: controller.signal,
        userId: 11, tenantId: null, workflowVersion: 1,
        model: { provider: 'newapi', modelId: 'recovery-fixture' },
        workflow: { name: 'recovery-verification', description: 'Recovery acceptance test',
            systemPrompt: 'Create a receipt then call report_result.', tools: mode === 'shell' ? ['bash'] : [], skills: [], mcpServers: [],
            allowedPaths: ['/workspace'], mounts: [],
            sandbox: { image: 'pi-runtime-sandbox:latest', memoryMb: 128, cpus: 0.1, timeoutSec: 180 } },
        authorizeModel: async () => ({ apiKey: 'fixture-only' }),
        loadTools: async () => ({ skills: [], tools: [{ name: 'receipt', description: 'Create a receipt',
            inputSchema: { type: 'object', properties: {} }, kind: 'mcp', system: 'fixture', target: 'receipt', requiresApproval: false }] }),
        callTool: async () => ({ text: await (await fetch(`${endpoint}/effect`, { method: 'POST' })).text() }),
        onEvent: async (type, payload) => {
            if (type === 'session_started') process.send?.({ type: 'opened', ...payload });
            if (mode === 'deliveryfail' && type === 'session_finished') throw new Error('report delivery interrupted');
        },
    },
});
process.send?.({ type: 'done', result });
process.disconnect?.();
