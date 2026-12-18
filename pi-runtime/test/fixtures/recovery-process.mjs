import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRegistry, defineExtension, defineTool } from '@earendil-works/pi-durable';
import { Type } from 'typebox';
import { taskGatewayProvider } from '../../src/models-config.ts';
import { createModels } from '@earendil-works/pi-ai/models';
import { openRunSession } from '../../src/recovery-session.ts';

const [stateRoot, endpoint, runId] = process.argv.slice(2);
process.env.PI_RUNTIME_NEWAPI_BASE_URL = endpoint;
const models = createModels();
models.setProvider(await taskGatewayProvider('recovery-fixture', 'fixture-only'));
const registry = createRegistry();
registry.install(defineExtension({
    name: 'recovery-fixture',
    tools: [defineTool({
        name: 'receipt',
        description: 'Create an external receipt exactly once.',
        parameters: Type.Object({}),
        async execute() {
            const response = await fetch(`${endpoint}/effect`, { method: 'POST' });
            return { output: [{ type: 'text', text: await response.text() }] };
        },
    })],
}));
const session = await openRunSession({
    stateRoot, runId, options: { models, registry },
    agent: { model: { provider: 'newapi', modelId: 'recovery-fixture' }, thinkingLevel: 'off' },
});
process.send?.({ type: 'opened', conversationId: session.conversation.id });
try {
    const submission = await session.submit('Create a receipt, then acknowledge it.');
    const result = await submission.wait(BACKGROUND_CONTEXT);
    const entries = await session.conversation.entries({}, 100, undefined, BACKGROUND_CONTEXT);
    process.send?.({ type: 'done', result, submissionId: submission.id,
        users: entries.items.filter(entry => entry.kind === 'pi.user').length });
} finally {
    await session.close();
    process.disconnect?.();
}
