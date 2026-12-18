import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { Harness, createRegistry } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { dockerBin } from './docker-bin.ts';
import { collectOutputArtifacts } from './output-artifacts.ts';

const execute = promisify(execFile);
const probe = String.raw`
import json, os
root='/data'
size=0; states=[]
def fail(error): raise error
for parent, dirs, files in os.walk(root, followlinks=False, onerror=fail):
    if parent != root and 'state.json' not in files: states.append('unknown')
    for name in files:
        path=os.path.join(parent,name)
        if os.path.islink(path): continue
        size+=os.stat(path).st_size
        if name=='state.json':
            try:
                with open(path) as f: states.append(json.load(f).get('status','unknown'))
            except Exception: states.append('unknown')
print(json.dumps(dict(bytes=size,states=states)))
`;

/** Local-disk administration shares the same process lock as execution. */
export async function manageRecoveryData(input: { stateRoot: string; runId: string; userId: number; action: 'inspect' | 'purge' }) {
    if (!/^[a-f0-9-]{36}$/.test(input.runId)) throw new Error('invalid recovery run ID');
    const directory = join(input.stateRoot, input.runId);
    const owner = new DatabaseSync(join(directory, 'owner.sqlite'));
    try {
        try { owner.exec('PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;'); }
        catch { throw Object.assign(new Error('执行进程仍持有恢复数据'), { code: 'RECOVERY_BUSY' }); }
        owner.exec('CREATE TABLE IF NOT EXISTS lifecycle (id INTEGER PRIMARY KEY CHECK(id=1), purged INTEGER NOT NULL DEFAULT 0);');
        const lifecycle = owner.prepare('SELECT purged FROM lifecycle WHERE id=1').get() as { purged: number } | undefined;
        if (lifecycle?.purged === 1) return { purged: true, sessionBytes: 0, workspaceBytes: 0, jobBytes: 0 };
        if (lifecycle?.purged === 2 && input.action !== 'purge') throw new Error('恢复数据正在清理，请重试原清理操作');
        if (input.action === 'purge' && lifecycle?.purged !== 2) {
            // Inspect persisted intent without submitting/waiting or installing tools.
            // A crash may precede the first resume that would set progress_block.
            const storage = await openNodeSqliteStorage(join(directory, 'run.sqlite'));
            const harness = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, BACKGROUND_CONTEXT);
            try {
                const inspection = await harness.inspect(BACKGROUND_CONTEXT);
                if (inspection.tasks.some(({ record }) => {
                    const checkpoint = record.state.checkpoint as { phase?: string; replay?: string } | undefined;
                    return record.kind === 'pi.tool' && checkpoint?.phase === 'execute' && checkpoint.replay !== 'safe';
                })) throw Object.assign(new Error('工具执行结果未确认，不能清理恢复数据'), { code: 'RECOVERY_DATA_BUSY' });
            } finally { await harness.close(BACKGROUND_CONTEXT); }
        }
        const container = `pi-runtime-run-${input.runId}`;
        const current = await execute(dockerBin(), ['inspect', container], { timeout: 10000 }).catch(() => undefined);
        if (current) {
            const labels = JSON.parse(current.stdout)[0].Config.Labels ?? {};
            if (labels['pi-runtime.task-id'] !== input.runId || labels['pi-runtime.user-id'] !== String(input.userId))
                throw new Error('recovery data identity mismatch');
        }
        const suffix = createHash('sha256').update(input.runId).digest('hex').slice(0, 40);
        const names = [`pi-recovery-out-${suffix}`, `pi-recovery-jobs-${suffix}`];
        const usage: { bytes: number; states: string[] }[] = [];
        for (const name of names) {
            const found = await execute(dockerBin(), ['volume', 'inspect', name], { timeout: 10000 }).catch(() => undefined);
            if (!found) { usage.push({ bytes: 0, states: [] }); continue; }
            const labels = JSON.parse(found.stdout)[0].Labels ?? {};
            if (labels['pi-runtime.task-id'] !== input.runId) throw new Error('recovery volume identity mismatch');
            const result = await execute(dockerBin(), ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
                '--security-opt', 'no-new-privileges', '--user', name === names[1] ? '0' : '65534:65534', '--memory', '32m', '--pids-limit', '16',
                '--mount', `type=volume,src=${name},dst=/data,readonly`, 'pi-runtime-sandbox:latest', 'python3', '-c', probe], { timeout: 30000 });
            usage.push(JSON.parse(result.stdout));
        }
        let sessionBytes = 0;
        for (const name of await readdir(directory)) { const item = await stat(join(directory, name)); if (item.isFile()) sessionBytes += item.size; }
        if (input.action === 'inspect') return { purged: false, sessionBytes, workspaceBytes: usage[0].bytes, jobBytes: usage[1].bytes };
        const blockedTable = owner.prepare("SELECT 1 FROM sqlite_master WHERE name='progress_block'").get();
        const blocked = blockedTable && owner.prepare('SELECT 1 FROM progress_block LIMIT 1').get();
        if (blocked || usage[1].states.some(state => !['succeeded', 'failed', 'timed_out'].includes(state)))
            throw Object.assign(new Error('存在活动或结果未确认的操作，不能清理'), { code: 'RECOVERY_DATA_BUSY' });
        // Keep the lock file and an irreversible tombstone, including across retries.
        owner.prepare('INSERT OR REPLACE INTO lifecycle(id,purged) VALUES (1,2)').run();
        owner.exec('COMMIT; BEGIN EXCLUSIVE;');
        if (current) await execute(dockerBin(), ['rm', '--force', container], { timeout: 30000 });
        for (const name of names) {
            const exists = await execute(dockerBin(), ['volume', 'inspect', name], { timeout: 10000 }).catch(() => undefined);
            if (exists) await execute(dockerBin(), ['volume', 'rm', name], { timeout: 30000 });
        }
        for (const name of ['run.sqlite', 'run.sqlite-wal', 'run.sqlite-shm']) await unlink(join(directory, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        owner.prepare('INSERT OR REPLACE INTO lifecycle(id,purged) VALUES (1,1)').run();
        owner.exec('COMMIT;');
        return { purged: true, sessionBytes: 0, workspaceBytes: 0, jobBytes: 0 };
    } finally { owner.close(); }
}

/** Re-deliver only the frozen report's attachments, without opening a Harness/model. */
export async function deliverRecoveryArtifacts(input: {
    stateRoot: string; runId: string; userId: number; paths: string[];
    save: (path: string, content: Buffer) => Promise<void>;
}) {
    if (!/^[a-f0-9-]{36}$/.test(input.runId) || !Array.isArray(input.paths)
        || input.paths.length > 10 || input.paths.some(path => typeof path !== 'string')) throw new Error('invalid delivery request');
    const owner = new DatabaseSync(join(input.stateRoot, input.runId, 'owner.sqlite'));
    const probeName = `pi-delivery-${randomUUID()}`;
    let created = false;
    try {
        try { owner.exec('PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;'); }
        catch { throw Object.assign(new Error('执行进程仍持有恢复数据'), { code: 'RECOVERY_BUSY' }); }
        const lifecycle = owner.prepare('SELECT purged FROM lifecycle WHERE id=1').get() as { purged: number } | undefined;
        if (lifecycle?.purged) throw new Error('恢复数据已清理，无法补交附件');
        const volume = `pi-recovery-out-${createHash('sha256').update(input.runId).digest('hex').slice(0, 40)}`;
        const found = JSON.parse((await execute(dockerBin(), ['volume', 'inspect', volume], { timeout: 10000 })).stdout)[0];
        if (found.Labels?.['pi-runtime.task-id'] !== input.runId) throw new Error('recovery volume identity mismatch');
        await execute(dockerBin(), ['run', '--detach', '--name', probeName, '--label', 'pi-runtime.delivery=true',
            '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
            '--user', '65534:65534', '--memory', '256m', '--pids-limit', '16',
            '--mount', `type=volume,src=${volume},dst=/workspace/out,readonly`,
            'pi-runtime-sandbox:latest', 'sleep', '600'], { timeout: 30000 });
        created = true;
        for (const path of input.paths) {
            for (const [name, content] of await collectOutputArtifacts(probeName, [path])) await input.save(name, content);
        }
    } finally {
        if (created) await execute(dockerBin(), ['rm', '--force', probeName], { timeout: 30000 }).catch(() => {});
        owner.close();
    }
}
