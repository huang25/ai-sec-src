import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLogger, fmtDuration, renderLine } from '../src/logger.ts';

const RUN_ID = 'r-1a2b3c4d-e5f6-4789-a012-3456789abcde';
const EXECUTION_ID = 'e9f8c1d2-3456-4789-a012-3456789abcde';

function captureStdout(callback) {
	const chunks = [];
	const write = process.stdout.write.bind(process.stdout);
	process.stdout.write = chunk => { chunks.push(chunk); return true; };
	try {
		callback();
	} finally {
		process.stdout.write = write;
	}
	return chunks;
}

function withLevelEnv(level, callback) {
	const original = process.env.PI_RUNTIME_LOG_LEVEL;
	try {
		if (level === undefined) delete process.env.PI_RUNTIME_LOG_LEVEL; else process.env.PI_RUNTIME_LOG_LEVEL = level;
		return callback();
	} finally {
		if (original === undefined) delete process.env.PI_RUNTIME_LOG_LEVEL; else process.env.PI_RUNTIME_LOG_LEVEL = original;
	}
}

test('line format: fixed columns, bracketed runId, trace prefix, rendered fields', () => {
	const line = renderLine('info', 'runner', { runId: RUN_ID, executionId: EXECUTION_ID },
		'sandbox created', { container: 'pi-sb-x8f', durationMs: 820, ok: true });
	assert.match(line, /^\d{2}-\d{2} \d{2}:\d{2}:\d{2} INFO {2}\[runner\] \[r-1a2b3c4d-e5f6-4789-a012-3456789abcde\] trace=e9f8c1d2 sandbox created container=pi-sb-x8f durationMs=820 ok=true$/);
});

test('lines without run context omit the bracketed id and trace segments', () => {
	const line = renderLine('warn', 'reaper', undefined, 'orphan sandbox reaped', { container: 'pi-sb-3fa2' });
	assert.doesNotMatch(line, /trace=/);
	assert.match(line, /^\d{2}-\d{2} \d{2}:\d{2}:\d{2} WARN {2}\[reaper\] orphan sandbox reaped container=pi-sb-3fa2$/);
});

test('field values with spaces or quotes are JSON-quoted and long values truncated', () => {
	const line = renderLine('error', 'runner', { runId: RUN_ID }, 'run failed',
		{ code: 'SANDBOX_START', reason: 'image "pi-runtime-sandbox:latest" not found locally' });
	assert.match(line, /reason="image \\"pi-runtime-sandbox:latest\\" not found locally"$/);
	const long = renderLine('info', 'runner', undefined, 'payload', { blob: 'x'.repeat(300) });
	assert.match(long, /blob="x{200}…"$/);
});

test('undefined fields are skipped', () => {
	const line = renderLine('info', 'worker', undefined, 'run claimed', { attempt: 1, failingNodeId: undefined });
	assert.doesNotMatch(line, /failingNodeId/);
	assert.match(line, /attempt=1$/);
});

test('level filter honours PI_RUNTIME_LOG_LEVEL (default info drops debug)', () => {
	withLevelEnv(undefined, () => {
		const chunks = captureStdout(() => {
			const log = createLogger('t');
			log.debug('debug line');
			log.info('info line');
			log.warn('warn line');
		});
		assert.ok(!chunks.some(text => text.includes('debug line')), 'debug hidden at default info level');
		assert.ok(chunks.some(text => text.includes('info line')));
		assert.ok(chunks.some(text => text.includes('warn line')));
	});
	withLevelEnv('debug', () => {
		const chunks = captureStdout(() => createLogger('t').debug('debug visible'));
		assert.ok(chunks.some(text => text.includes('debug visible')));
	});
});

test('invalid PI_RUNTIME_LOG_LEVEL falls back to info', () => {
	withLevelEnv('chatty', () => {
		const chunks = captureStdout(() => {
			createLogger('t').info('kept');
			createLogger('t').debug('dropped');
		});
		assert.ok(chunks.some(text => text.includes('kept')));
		assert.ok(!chunks.some(text => text.includes('dropped')));
	});
});

test('error stack is emitted as indented continuation lines', () => {
	const chunks = captureStdout(() => {
		createLogger('runner').error('run failed', { code: 'SANDBOX_START', stack: 'Error: boom\n    at run (src/runner.ts:1:1)' });
	});
	assert.ok(chunks.some(text => text.includes('    at run (src/runner.ts:1:1)')));
});

test('child merges context: runId kept, executionId overridden', () => {
	const chunks = captureStdout(() => {
		const log = createLogger('runner', { runId: RUN_ID, executionId: EXECUTION_ID });
		log.info('parent');
		log.child({ executionId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeffff0000' }).info('child');
	});
	const parent = chunks.find(text => text.includes('parent'));
	const child = chunks.find(text => text.includes('child'));
	assert.match(parent ?? '', /trace=e9f8c1d2/);
	assert.match(child ?? '', /trace=aaaaaaaa/);
	assert.match(child ?? '', /\[r-1a2b3c4d-e5f6-4789-a012-3456789abcde\]/);
});

test('file sink appends and rotates at size cap keeping bounded history', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'pi-runtime-log-'));
	const path = join(dir, 'worker.log');
	try {
		captureStdout(() => {
			const log = createLogger('t', {}, { level: 'info', file: path, rotateBytes: 64 });
			log.info('first');
			log.info('second');
			// 64 字节上限：两条日志后第三条触发轮转，worker.log 只保留最新内容
		});
		captureStdout(() => createLogger('t', {}, { level: 'info', file: path, rotateBytes: 64 }).info('third'));
		assert.match(await readFile(path, 'utf8'), /third/);
		assert.match(await readFile(`${path}.1`, 'utf8'), /second/);
		const entries = await readdir(dir);
		assert.ok(entries.length <= 3, `unexpected history files: ${entries.join(', ')}`);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test('unwritable log file degrades to stdout without throwing', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'pi-runtime-log-'));
	const readOnly = join(dir, 'read-only');
	// A file cannot be used as a parent directory on Windows or by Linux root.
	// chmod(000) alone does not create a permission failure in those environments.
	await writeFile(readOnly, 'not a directory');
	const chunks = [];
	const errors = [];
	const write = process.stdout.write.bind(process.stdout);
	const errWrite = process.stderr.write.bind(process.stderr);
	process.stdout.write = chunk => { chunks.push(chunk); return true; };
	process.stderr.write = chunk => { errors.push(chunk); return true; };
	try {
		const log = createLogger('t', {}, { level: 'info', file: join(readOnly, 'worker.log') });
		log.info('still logged');
		log.info('and again');
	} finally {
		process.stdout.write = write;
		process.stderr.write = errWrite;
		await rm(dir, { recursive: true, force: true });
	}
	assert.ok(chunks.some(text => text.includes('still logged')));
	assert.ok(chunks.some(text => text.includes('and again')));
	assert.equal(errors.length, 1, 'fallback notice written exactly once');
});

test('fmtDuration renders compact human units', () => {
	assert.equal(fmtDuration(820), '820ms');
	assert.equal(fmtDuration(4123), '4.1s');
	assert.equal(fmtDuration(80000), '1m20s');
	assert.equal(fmtDuration(-290), '0ms', 'negative durations (clock jumps) clamp to 0ms');
});
