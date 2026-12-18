import { mkdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { Harness, GenerationTask, defineExtension, hook, watchEvents, type AgentChange, type HarnessOptions, type Registry } from '@earendil-works/pi-durable';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';

/** Only explicit balance/quota errors are recoverable; authentication and permission errors are not. */
export function isModelQuotaError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return /insufficient[_\s-]*(?:(?:user|token)[_\s-]*)?quota|quota[_\s-]*(?:exceeded|exhausted|insufficient)|(?:available|insufficient) balance|out of budget|billing[_\s-]*(?:hard[_\s-]*)?limit|余额不足|额度不足|配额(?:不可用或)?已用尽|额度已用尽|用户额度不足|令牌额度已用尽/i.test(message);
}

/** One platform run owns one durable root conversation and one idempotent input. */
export async function openRunSession(input: {
    stateRoot: string;
    runId: string;
    options: HarnessOptions & { registry: Registry };
    agent: AgentChange;
    /** Frozen workflow, skill contents, tool schemas and runtime policy versions. No credentials. */
    contract?: unknown;
}) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(input.runId)) throw new Error('invalid recovery run ID');
    const directory = join(input.stateRoot, input.runId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const minimumMb = Number(process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB ?? 512);
    if (!Number.isSafeInteger(minimumMb) || minimumMb < 1 || minimumMb > 16777216) throw new Error('invalid recovery storage minimum');
    const disk = await statfs(directory);
    if (disk.bavail * disk.bsize < minimumMb * 1024 * 1024)
        throw Object.assign(new Error('恢复存储可用空间不足，请管理员释放空间后继续；历史数据保持保留'), { code: 'RECOVERY_STORAGE_FULL' });
    // A dedicated rollback-journal database supplies a kernel-managed file lock.
    // It releases on process death; never delete/replace this file while a run exists.
    // The recovery volume must be a local filesystem shared by workers on one host.
    const owner = new DatabaseSync(join(directory, 'owner.sqlite'));
    try {
        owner.exec('PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;');
    } catch (error) {
        owner.close();
        if ((error as { errcode?: number }).errcode === 5) {
            throw Object.assign(new Error('another runtime owns this run'), { code: 'RECOVERY_BUSY' });
        }
        throw error;
    }
    let harness: Harness | undefined;
    try {
        owner.exec('CREATE TABLE IF NOT EXISTS lifecycle (id INTEGER PRIMARY KEY CHECK(id=1), purged INTEGER NOT NULL DEFAULT 0)');
        const lifecycle = owner.prepare('SELECT purged FROM lifecycle WHERE id=1').get() as { purged: number } | undefined;
        if (lifecycle?.purged) throw Object.assign(new Error('恢复数据已被人工清理'), { code: 'RECOVERY_PURGED' });
        const hash = createHash('sha256').update(canonical({ version: 'pi-durable/1.3.0/session/1', agent: input.agent, contract: input.contract ?? null })).digest('hex');
        owner.exec('CREATE TABLE IF NOT EXISTS contract (id INTEGER PRIMARY KEY CHECK (id = 1), hash TEXT NOT NULL)');
        const previous = owner.prepare('SELECT hash FROM contract WHERE id = 1').get() as { hash: string } | undefined;
        if (previous && previous.hash !== hash) {
            throw Object.assign(new Error('原任务的模型或执行契约已变化，不能直接继续'), { code: 'RECOVERY_INCOMPATIBLE' });
        }
        if (!previous) owner.prepare('INSERT INTO contract (id, hash) VALUES (1, ?)').run(hash);
        // EXCLUSIVE locking mode retains the file lock across commits.
        owner.exec('COMMIT; BEGIN EXCLUSIVE;');
        owner.exec('CREATE TABLE IF NOT EXISTS admissions (kind TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY (kind, task_id)); COMMIT; BEGIN EXCLUSIVE;');
        owner.exec('CREATE TABLE IF NOT EXISTS progress_block (id INTEGER PRIMARY KEY CHECK (id=1), reason TEXT NOT NULL); COMMIT; BEGIN EXCLUSIVE;');
        const assertProgressAllowed = () => {
            const blocked = owner.prepare('SELECT reason FROM progress_block WHERE id=1').get() as { reason: string } | undefined;
            if (blocked) throw Object.assign(new Error(blocked.reason), { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
        };
        assertProgressAllowed();
        owner.exec('CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, started REAL NOT NULL, ended REAL NOT NULL); COMMIT; BEGIN EXCLUSIVE;');
        const observeActivity = (id: string, started: number, ended: number) => {
            if (!Number.isFinite(started) || !Number.isFinite(ended) || started < 0 || ended < started || ended > Date.now() + 5000)
                throw new Error('invalid activity interval');
            owner.prepare(`INSERT INTO activity (id,started,ended) VALUES (?,?,?) ON CONFLICT(id)
                DO UPDATE SET started=min(started,excluded.started),ended=max(ended,excluded.ended)`).run(id, started, ended);
            owner.exec('COMMIT; BEGIN EXCLUSIVE;');
        };
        const elapsedMs = () => {
            const spans = owner.prepare('SELECT started,ended FROM activity ORDER BY started').all() as { started: number; ended: number }[];
            let total = 0, end = 0;
            for (const span of spans) { total += Math.max(0, span.ended - Math.max(end, span.started)); end = Math.max(end, span.ended); }
            return total;
        };
        const stops = new Set<() => void>();
        const startActivity = () => {
            const id = `worker:${randomUUID()}`, started = Date.now();
            observeActivity(id, started, started);
            const timer = setInterval(() => observeActivity(id, started, Date.now()), 250);
            timer.unref();
            const stop = () => { clearInterval(timer); if (stops.delete(stop)) observeActivity(id, started, Date.now()); };
            stops.add(stop);
            return { stop };
        };
        const storage = await openNodeSqliteStorage(join(directory, 'run.sqlite'));
        let interrupt: (error: Error) => void = () => {};
        const interrupted = new Promise<never>((_resolve, reject) => { interrupt = reject; });
        void interrupted.catch(() => {});
        // Wait inside a hook, before the engine commits failure/tool intent. Closing
        // the Harness cancels this invocation while preserving its original checkpoint.
        const suspend = (code: string, message: string, signal?: AbortSignal): Promise<never> => {
            interrupt(Object.assign(new Error(message), { code }));
            return new Promise<never>((_resolve, reject) => {
                if (signal?.aborted) reject(signal.reason);
                else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
            });
        };
        // Keep transient model errors at the engine's durable retry checkpoint.
        // A paused invocation must not make another request before manual resume.
        let modelPaused = false;
        input.options.registry.install(defineExtension({ name: 'platform.manual-model-recovery', hooks: [hook(GenerationTask, {
            afterResponse: async (message, _api, context) => {
                if (message.stopReason === 'error' && isModelQuotaError(message.errorMessage))
                    await suspend('RECOVERY_QUOTA_EXHAUSTED', '账号或上游额度不足，已保存进度；补充额度后可继续原任务。', context.abortSignal);
                if (isRetryableAssistantError(message) && !isContextOverflow(message)) modelPaused = true;
            },
            beforeRequest: async (_request, _api, context) => {
                if (modelPaused) await new Promise<never>((_resolve, reject) => {
                    const signal = context.abortSignal;
                    if (signal?.aborted) reject(signal.reason);
                    else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
                });
                return undefined;
            },
        })] }));
        harness = await Harness.open(storage, { ...input.options, settings: { ...input.options.settings,
            retry: { enabled: true, maxRetries: Number.MAX_SAFE_INTEGER, baseDelayMs: 1000, maxAgentDelayMs: 1000 },
        } }, BACKGROUND_CONTEXT);
        // Opening does not schedule work. Check persisted intent before submit/wait
        // can convert an unsafe interruption to an error and let the model proceed.
        const inspection = await harness.inspect(BACKGROUND_CONTEXT);
        const uncertain = inspection.tasks.filter(({ record }) => {
            const checkpoint = record.state.checkpoint as { phase?: string; replay?: string } | undefined;
            return record.kind === 'pi.tool' && checkpoint?.phase === 'execute' && checkpoint.replay !== 'safe';
        });
        if (uncertain.length > 0) {
            owner.prepare('INSERT OR REPLACE INTO progress_block (id,reason) VALUES (1,?)').run('工具执行结果不明，需核对原操作');
            owner.exec('COMMIT; BEGIN EXCLUSIVE;');
            throw Object.assign(new Error('工具执行结果不明，需核对原操作后才能继续任务'), {
                code: 'RECOVERY_RECONCILIATION_REQUIRED', taskIds: uncertain.map(item => item.record.id),
            });
        }
        const conversation = await harness.root(BACKGROUND_CONTEXT, { agent: input.agent });
        const modelEvents = await watchEvents(harness, conversation.id, BACKGROUND_CONTEXT);
        modelEvents.start(async (events) => {
            for (const event of events) if (event.type === 'auto_retry_start') {
                modelPaused = true;
                interrupt(Object.assign(new Error(`上游模型暂时不可用，已保存进度；服务恢复后可继续原任务。${event.errorMessage}`),
                    { code: 'RECOVERY_MODEL_UNAVAILABLE' }));
            }
        });
        const opened = harness;
        let closing: Promise<void> | undefined;
        return {
            harness, conversation, directory, interrupted, suspend,
            startActivity, observeActivity, elapsedMs,
            budget: (maxDurationMs: number, maxToolCalls: number, maxModelGenerations: number) => ({ version: 1, maxDurationMs, elapsedMs: Math.ceil(elapsedMs()),
                toolCalls: Number((owner.prepare("SELECT count(*) AS n FROM admissions WHERE kind='tool'").get() as { n: number }).n),
                modelGenerations: Number((owner.prepare("SELECT count(*) AS n FROM admissions WHERE kind='model'").get() as { n: number }).n),
                maxToolCalls, maxModelGenerations }),
            assertProgressAllowed,
            block: (reason: string) => {
                owner.prepare('INSERT OR REPLACE INTO progress_block (id,reason) VALUES (1,?)').run(reason);
                owner.exec('COMMIT; BEGIN EXCLUSIVE;');
            },
            admit: (kind: 'tool' | 'model', taskId: string, maximum: number): boolean => {
                if (!Number.isSafeInteger(maximum) || maximum < 1) throw new Error('invalid recovery budget');
                if (owner.prepare('SELECT 1 FROM admissions WHERE kind=? AND task_id=?').get(kind, taskId)) return true;
                const count = owner.prepare('SELECT count(*) AS total FROM admissions WHERE kind=?').get(kind) as { total: number };
                if (count.total >= maximum) return false;
                owner.prepare('INSERT INTO admissions (kind, task_id) VALUES (?, ?)').run(kind, taskId);
                owner.exec('COMMIT; BEGIN EXCLUSIVE;');
                return true;
            },
            submit: (content: string) => conversation.submit({ type: 'input', content, requestId: input.runId }, BACKGROUND_CONTEXT),
            close: () => closing ??= modelEvents.stop().then(() => opened.close(BACKGROUND_CONTEXT)).finally(() => { for (const stop of stops) stop(); owner.close(); }),
        };
    } catch (error) {
        await harness?.close(BACKGROUND_CONTEXT).finally(() => owner.close());
        if (!harness) owner.close();
        throw error;
    }
}

function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return `{${Object.keys(record).sort().filter(key => record[key] !== undefined)
            .map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
    }
    return JSON.stringify(value) ?? 'null';
}
