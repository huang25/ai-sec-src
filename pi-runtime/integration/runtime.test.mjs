import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { promisify } from "node:util";
import { ensureImage, startSandbox } from "../src/sandbox.ts";
import { runWorkflow } from "../src/runner.ts";
import { collectOutputArtifacts } from "../src/output-artifacts.ts";

const execute = promisify(execFile);
const workflow = {
	name: "runtime-verification", description: "Runtime verification",
	systemPrompt: "Follow the task, use tools when requested, and finish by calling report_result exactly once. Keep responses brief.",
	skills: [], mcpServers: [], tools: ["read", "bash"], allowedPaths: ["/workspace"], mounts: [],
	sandbox: { image: "pi-runtime-sandbox:latest", memoryMb: 128, cpus: 0.1, timeoutSec: 180 },
};

test("platform sandbox enforces isolated, non-root, read-only inputs and writable outputs", async () => {
	await ensureImage(workflow.sandbox.image);
	const sandbox = await startSandbox(workflow, randomUUID(), { files: [
		{ name: "sample.txt", content: Buffer.from("isolated resource") },
		{ name: "large.txt", content: Buffer.alloc(2 * 1024 * 1024, 65) },
	] });
	try {
		const command = (script) => execute("docker", ["exec", sandbox.container, "sh", "-c", script]);
		assert.equal((await command("id -u")).stdout.trim(), "65534");
		assert.equal((await command("cat /inputs/sample.txt")).stdout, "isolated resource");
		assert.equal((await command("wc -c < /inputs/large.txt")).stdout.trim(), String(2 * 1024 * 1024));
		await assert.rejects(command("echo modified >> /inputs/sample.txt"));
		await assert.rejects(command("echo forbidden > /workspace/no.txt"));
		await assert.rejects(command("echo forbidden > /inputs/extra.txt"));
		assert.equal((await command("printf output > /workspace/out/result.txt; cat /workspace/out/result.txt")).stdout, "output");
		const inspection = JSON.parse((await execute("docker", ["inspect", sandbox.container])).stdout)[0];
		assert.equal(inspection.HostConfig.NetworkMode, "none");
		assert.equal(inspection.HostConfig.ReadonlyRootfs, true);
		assert.deepEqual(inspection.HostConfig.CapDrop, ["ALL"]);
	} finally {
		await sandbox.destroy();
	}
	await assert.rejects(execute("docker", ["inspect", sandbox.container]));
});

test("platform resources reject traversal and arbitrary host mounts", async () => {
	await assert.rejects(startSandbox(workflow, randomUUID(), { files: [{ name: "../escape", content: Buffer.from("x") }] }));
	await assert.rejects(startSandbox({ ...workflow, mounts: [{ hostPath: "/etc", containerPath: "/workspace" }] }, randomUUID(), { files: [] }));
});

test('output export preserves binary snapshots and rejects links and oversized output', async () => {
	const sandbox = await startSandbox(workflow, randomUUID(), { files: [{ name: 'source', content: Buffer.from('private input') }] });
	const command = script => execute('docker', ['exec', sandbox.container, 'sh', '-c', script]);
	try {
		await command("mkdir -p /workspace/out/nested; printf '\\000\\377\\300\\200' > /workspace/out/nested/binary; touch /workspace/out/empty");
		const files = await collectOutputArtifacts(sandbox.container, ['nested/binary', '/workspace/out/empty']);
		assert.deepEqual(files.get('nested/binary'), Buffer.from([0, 255, 192, 128]));
		assert.equal(files.get('empty').length, 0);
		// 模型按 cwd /workspace 上报 out/... 时也能定位到 /workspace/out 下的文件。
		const cwdRelative = await collectOutputArtifacts(sandbox.container, ['out/nested/binary']);
		assert.deepEqual(cwdRelative.get('nested/binary'), Buffer.from([0, 255, 192, 128]));
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['../source']));
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['missing']));
		await command('ln -s /inputs/source /workspace/out/link');
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['link']));
		await command('ln -s /inputs /workspace/out/input-directory');
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['input-directory/source']));
		await command('ln /workspace/out/nested/binary /workspace/out/hard-link');
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['hard-link']));
		await command('rm /workspace/out/link; mkfifo /workspace/out/pipe');
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['pipe']));
		await command('rm /workspace/out/pipe; truncate -s 68157440 /workspace/out/large');
		await assert.rejects(collectOutputArtifacts(sandbox.container, ['large']));
		assert.equal(JSON.parse((await execute('docker', ['inspect', sandbox.container])).stdout)[0].State.Paused, false);
	} finally {
		await sandbox.destroy();
	}
});

test("real Ollama produces streamed text, tool audit and structured result", { skip: process.env.PI_TEST_OLLAMA !== "1", timeout: 240000 }, async () => {
	const startedAt = Date.now();
	const events = [];
	let policyChecks = 0;
	const result = await runWorkflow({
		workflow: workflow.name,
		task: "First write a short plain-text progress sentence. Then use read to inspect /inputs/sample.txt. Finally call report_result with the exact file text as summary, empty findings and empty artifacts. Do not write or modify files. /no_think",
		platform: {
			userId: 11, tenantId: null, workflowVersion: 1, workflow,
			model: { provider: "ollama", modelId: "qwen3.6:35b" },
			files: [{ name: "sample.txt", content: Buffer.from("runtime-ollama-verified") }],
			signal: AbortSignal.timeout(210000),
			authorizeModel: async () => { policyChecks++; },
			onEvent: async (type, payload, key) => { events.push({ type, payload, key, elapsedMs: Date.now() - startedAt }); },
		},
	});
	assert.equal(result.ok, true, JSON.stringify(result));
	assert.equal(result.result.summary, "runtime-ollama-verified");
	assert.ok(events.some(event => event.type === "assistant_progress"));
	assert.ok(events.some(event => event.type === "tool_started" && event.payload.tool === "read"));
	assert.ok(events.some(event => event.type === "tool_completed" && event.payload.tool === "report_result"));
	assert.ok(policyChecks >= 2);
	console.log(JSON.stringify({ model: result.model, durationMs: result.durationMs, usage: result.usage, policyChecks,
		progressEvents: events.filter(event => event.type === "assistant_progress").length,
		firstProgressMs: events.find(event => event.type === "assistant_progress")?.elapsedMs,
		toolEvents: events.filter(event => event.type.startsWith("tool_")).map(event => ({ type: event.type, ...event.payload })),
	}, null, 2));
});
