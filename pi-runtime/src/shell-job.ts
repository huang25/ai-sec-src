import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Context } from '@earendil-works/chord';
import { dockerBin } from './docker-bin.ts';

const execute = promisify(execFile);
export type ShellJobResult = {
    status: 'starting' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'unknown';
    stdout: string;
    stderr: string;
    exitCode?: number;
    requestHash?: string;
    startedAt?: number;
    observedAt?: number;
    finishedAt?: number;
    bootId?: string;
    timeoutSec?: number;
};
const directory = (id: string) => `/jobs/${createHash('sha256').update(id).digest('hex')}`;

// The supervisor lives inside the sandbox, independent of the Worker and its
// docker CLI connection. mkdir is the atomic start claim. An incomplete claim
// is never replayed: without a durable receipt it requires reconciliation.
const SUPERVISOR = String.raw`
import base64, json, os, selectors, signal, subprocess, sys, time
cfg = json.loads(base64.b64decode(sys.argv[1]))
root = cfg['directory']
try: os.mkdir(root, 0o700)
except FileExistsError: sys.exit(0)
def save(state):
    state['observedAt'] = int(time.time() * 1000)
    target = root + '/state.json'
    with open(target + '.tmp', 'w') as f:
        json.dump(state, f); f.flush(); os.fsync(f.fileno())
    os.replace(target + '.tmp', target)
    fd = os.open(root, os.O_RDONLY); os.fsync(fd); os.close(fd)
def birth(pid):
    with open('/proc/%s/stat' % pid) as f: return f.read().rsplit(')', 1)[1].split()[19]
state = dict(status='starting', stdout='', stderr='', requestHash=cfg['hash'],
    supervisor=os.getpid(), birth=birth(os.getpid()), startedAt=int(time.time() * 1000),
    bootId=open('/proc/sys/kernel/random/boot_id').read().strip(), timeoutSec=cfg['timeout'])
save(state)
try:
    def model_identity():
        os.setgroups([]); os.setgid(65534); os.setuid(65534)
    child = subprocess.Popen(['sh', '-c', cfg['command']], cwd=cfg['cwd'], env={**os.environ, **cfg['env']},
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True,
        preexec_fn=model_identity)
    state.update(status='running', pid=child.pid); save(state)
    selector = selectors.DefaultSelector()
    selector.register(child.stdout, selectors.EVENT_READ, 'stdout')
    selector.register(child.stderr, selectors.EVENT_READ, 'stderr')
    started = time.monotonic(); timed_out = False; last_save = started
    while selector.get_map() or child.poll() is None:
        if not timed_out and time.monotonic() - started >= cfg['timeout']:
            timed_out = True
            try: os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError: pass
        for key, _ in selector.select(0.1):
            chunk = os.read(key.fileobj.fileno(), 8192)
            if chunk: state[key.data] = (state[key.data] + chunk.decode('utf-8', errors='replace'))[-65536:]
            else: selector.unregister(key.fileobj); key.fileobj.close()
        if time.monotonic() - last_save >= 1:
            save(state); last_save = time.monotonic()
    code = child.wait()
    state.update(status='timed_out' if timed_out else 'succeeded' if code == 0 else 'failed', exitCode=code, finishedAt=int(time.time() * 1000))
    save(state)
except BaseException as error:
    state.update(status='unknown', stderr=str(error)); save(state)
`;

const QUERY = String.raw`
import json, os, sys
try:
    with open(sys.argv[1] + '/state.json') as f: state = json.load(f)
except FileNotFoundError: state = dict(status='unknown', stdout='', stderr='No durable job receipt')
if state['status'] in ('starting', 'running'):
    try:
        with open('/proc/%s/stat' % state['supervisor']) as f: current = f.read().rsplit(')', 1)[1].split()[19]
        boot = open('/proc/sys/kernel/random/boot_id').read().strip()
        if current != state['birth'] or boot != state.get('bootId'): state['status'] = 'unknown'
    except (FileNotFoundError, KeyError): state['status'] = 'unknown'
print(json.dumps(state))
`;

export async function inspectShellJob(container: string, id: string): Promise<ShellJobResult> {
    const result = await execute(dockerBin(), ['exec', '--user', '0', container, 'python3', '-c', QUERY, directory(id)], { timeout: 10000 });
    return JSON.parse(result.stdout);
}

export async function startShellJob(container: string, id: string, command: string,
    options: { cwd: string; timeout: number; env?: Readonly<Record<string, string>> }): Promise<void> {
    const hash = createHash('sha256').update(JSON.stringify({ command, ...options })).digest('hex');
    const config = Buffer.from(JSON.stringify({ ...options, env: options.env ?? {}, command, hash, directory: directory(id) })).toString('base64');
    await execute(dockerBin(), ['exec', '--detach', '--user', '0', container, 'python3', '-c', SUPERVISOR, config], { timeout: 10000 });
    // Detached exec returns before Python has claimed the job. Await its receipt,
    // but never launch again to compensate for a missing/unknown receipt.
    for (let attempt = 0; attempt < 50; attempt++) {
        const result = await inspectShellJob(container, id);
        if (result.requestHash) {
            if (result.requestHash !== hash) throw Object.assign(new Error('shell job ID reused with another command'), { code: 'SHELL_JOB_CONFLICT' });
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Object.assign(new Error('shell job start outcome is unknown'), { code: 'RECOVERY_RECONCILIATION_REQUIRED' });
}

export async function waitShellJob(container: string, id: string, context: Context): Promise<ShellJobResult> {
    for (;;) {
        context.abortSignal?.throwIfAborted();
        const result = await inspectShellJob(container, id);
        if (result.status !== 'starting' && result.status !== 'running') return result;
        await new Promise(resolve => setTimeout(resolve, 250));
    }
}
