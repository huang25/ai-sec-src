import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { AssistantEntry, defineExtension, type Harness, type Extension, type ToolRegistration } from '@earendil-works/pi-durable';
import { DockerExecutionEnv } from './docker-env.ts';

/** Replay means attach to a durable job ID, never re-execute arbitrary shell. */
export function createRecoverableShell(options: {
    block?: (reason: string) => void;
    observe?: (id: string, started: number, ended: number) => void;
    remainingSeconds?: () => number;
} = {}): Extension {
    return defineExtension({ name: 'platform.recoverable-shell', wraps: [{ tool: 'bash', wrap: (tool: ToolRegistration): ToolRegistration => ({
        ...tool, replay: 'safe',
        async execute(args, api, context) {
            if (!(api.env instanceof DockerExecutionEnv)) throw new Error('recoverable shell requires Docker');
            const { command, timeout } = args as { command: string; timeout?: number };
            if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0)) throw new Error('invalid shell timeout');
            const remaining = options.remainingSeconds?.();
            const prior = await api.env.inspectShellJob(String(api.taskId));
            const effectiveTimeout = prior.timeoutSec ?? (remaining === undefined ? timeout : Math.max(0.01, Math.min(timeout ?? 1800, remaining)));
            try { await api.env.startShellJob(String(api.taskId), command, { timeout: effectiveTimeout }, context); }
            catch (error) {
                options.block?.('脚本启动结果未确认，需核对原操作');
                throw error;
            }
            const result = await api.env.waitShellJob(String(api.taskId), context);
            if (result.startedAt && (result.finishedAt ?? result.observedAt)) options.observe?.(String(api.taskId), result.startedAt, result.finishedAt ?? result.observedAt!);
            if (result.status === 'unknown') {
                options.block?.('脚本结果不明，需核对原操作');
                throw Object.assign(new Error('脚本结果不明，需核对'), { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
            }
            const text = result.stdout + result.stderr;
            return {
                output: [{ type: 'text', text }],
                structuredOutput: { output: text, truncated: text.length >= 65536, exitCode: result.exitCode ?? -1 },
                isError: result.status !== 'succeeded',
            };
        },
    }) }] });
}

/** Validate in-flight job receipts while scheduling is still paused. */
export async function checkPendingShellJobs(harness: Harness, environment: DockerExecutionEnv,
    observe?: (id: string, started: number, ended: number) => void): Promise<void> {
    const inspection = await harness.inspect(BACKGROUND_CONTEXT);
    for (const { record } of inspection.tasks) {
        const checkpoint = record.state.checkpoint as { phase?: string } | undefined;
        if (record.kind !== 'pi.tool' || checkpoint?.phase !== 'execute') continue;
        const input = record.input as { kind: string; assistant?: number; callId?: string; call?: { name: string } };
        let name = input.call?.name;
        if (input.kind === 'model') {
            const conversation = await harness.conversation(record.conversationId, BACKGROUND_CONTEXT);
            const assistant = await conversation?.commit(tx => tx.entry(AssistantEntry, input.assistant as never), BACKGROUND_CONTEXT);
            const blocks = assistant?.model?.[0]?.content;
            if (Array.isArray(blocks)) {
                const call = blocks.find(block => block.type === 'toolCall' && block.id === input.callId);
                if (call?.type === 'toolCall') name = call.name;
            }
        }
        if (name !== 'bash') continue;
        const result = await environment.inspectShellJob(String(record.id));
        if (result.startedAt && (result.finishedAt ?? result.observedAt)) observe?.(String(record.id), result.startedAt, result.finishedAt ?? result.observedAt!);
        if (result.status === 'unknown') {
            throw Object.assign(new Error('原脚本进程已消失且未保存结果，需核对后继续'), { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
        }
    }
}
