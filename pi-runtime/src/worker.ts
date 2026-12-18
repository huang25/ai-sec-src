import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import Bull from "bull";
import type { WorkflowConfig } from "./config.ts";
import { decryptTaskInput, PlatformClient, positiveInteger, verifyTask, type RuntimeJob } from "./platform-client.ts";
import { runWorkflow } from "./runner.ts";
import { reapExpiredSandboxes } from "./sandbox-reaper.ts";
import { deliverRecoveryArtifacts, manageRecoveryData } from './recovery-data.ts';

/** 报错只回显结构（键名），不回显取值，避免把凭据写进日志。 */
function describeShape(value: unknown): string {
	if (typeof value === "string") return JSON.stringify(value);
	if (value === null || typeof value !== "object") return String(value);
	return `{ ${Object.keys(value as Record<string, unknown>).join(", ")} }`;
}

const queueName = "pi:workflow-runs";
const redisUrl = process.env.PI_RUNTIME_REDIS_URL;
const serviceToken = process.env.PI_RUNTIME_SERVICE_TOKEN;
const platformUrl = process.env.PI_RUNTIME_PLATFORM_URL;
const taskSecret = process.env.PI_RUNTIME_TASK_SECRET;
if (!redisUrl || !serviceToken || !platformUrl || !taskSecret) {
	throw new Error("PI_RUNTIME_REDIS_URL, PI_RUNTIME_SERVICE_TOKEN, PI_RUNTIME_PLATFORM_URL and PI_RUNTIME_TASK_SECRET are required");
}
const concurrency = positiveInteger(process.env.PI_RUNTIME_CONCURRENCY, 2, 100);
const healthPort = positiveInteger(process.env.PI_RUNTIME_HEALTH_PORT, 8788, 65535);
const platform = new PlatformClient(platformUrl, serviceToken, process.env.PI_RUNTIME_API_PREFIX ?? "api");
const active = new Set<AbortController>();
let stopping = false;
let reaping = false;
const queue = new Bull<RuntimeJob>(queueName, redisUrl, {
	prefix: process.env.PI_RUNTIME_QUEUE_PREFIX ?? "platform:pi-workflow",
	settings: { lockDuration: 60000, stalledInterval: 30000, maxStalledCount: 1 },
});

const healthServer = createServer(async (request, response) => {
	if (request.url !== "/health") {
		response.writeHead(404).end();
		return;
	}
	try {
		if (stopping) throw new Error("draining");
		await Promise.race([queue.client.ping(), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000).unref())]);
		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify({ status: "ok", concurrency, active: active.size }));
	} catch {
		response.writeHead(503).end();
	}
});
healthServer.listen(healthPort, "127.0.0.1");

queue.process('recovery-maintenance', concurrency, async bullJob => {
	const job = bullJob.data;
	if (!verifyTask(job, taskSecret) || !job.maintenance || !process.env.PI_RUNTIME_STATE_ROOT)
		throw new Error('invalid recovery maintenance task');
	const executionId = randomUUID();
	const claim = await platform.request<{ acquired: boolean }>(job, 'maintenance-claim', { execution_id: executionId, job });
	if (!claim.acquired) return { skipped: true };
	let result: Record<string, unknown>;
	try {
		const input = { stateRoot: process.env.PI_RUNTIME_STATE_ROOT, runId: job.runId, userId: job.userId };
		if (job.maintenance.action === 'delivery') {
			await deliverRecoveryArtifacts({ ...input, paths: job.maintenance.paths ?? [], save: async (path, content) => {
				await platform.request(job, 'artifacts', { execution_id: executionId, path, content: content.toString('base64') }, { timeoutMs: 300000 });
			} });
			result = { delivered: true };
		} else result = await manageRecoveryData({ ...input, action: job.maintenance.action });
	} catch (error) {
		result = { error: error instanceof Error ? error.message : String(error) };
	}
	await platform.request(job, 'maintenance-result', { execution_id: executionId, request_id: job.maintenance.requestId, result });
	return { runId: job.runId };
});

queue.process(concurrency, async (bullJob) => {
	const job = bullJob.data;
	if (!verifyTask(job, taskSecret)) throw new Error("invalid platform task signature");
	const executionId = randomUUID();
	if (job.recovery && (job.recovery.version !== 1 || job.recovery.runtimeStateRef !== job.runId
		|| !process.env.PI_RUNTIME_STATE_ROOT)) throw new Error('recovery protocol or persistent state root unavailable');
	const claim = await platform.request<{ acquired: boolean; terminal: boolean }>(job, "claim", {
		execution_id: executionId, job, recovery_protocol: 1,
	});
	if (!claim.acquired) {
		if (claim.terminal) return { skipped: true };
		throw new Error("task is already executing or has a pending cancellation");
	}
	const controller = new AbortController();
	const abort = (kind: string) => controller.abort(Object.assign(new Error(kind), { kind }));
	const abortKind = () => (controller.signal.reason as { kind?: string } | undefined)?.kind ?? "execution_aborted";
	active.add(controller);
	const emit = (type: string, payload: Record<string, unknown>, eventKey = `${executionId}:${type}`) =>
		platform.request(job, "events", { execution_id: executionId, event_key: eventKey, type, payload }).then(() => {});
	let heartbeatBusy = false;
	let leaseConfirmedAt = Date.now();
	const heartbeat = setInterval(() => {
		if (heartbeatBusy) return;
		heartbeatBusy = true;
		void platform.request<{ cancelRequested: boolean }>(job, "heartbeat", { execution_id: executionId })
			.then(result => {
				leaseConfirmedAt = Date.now();
				if (result.cancelRequested) abort("user_cancelled");
			})
			.catch(() => {
				if (Date.now() - leaseConfirmedAt >= 40000) abort("execution_lease_lost");
			})
			.finally(() => { heartbeatBusy = false; });
	}, 2000);
	let timeout: NodeJS.Timeout | undefined;
	try {
		const raw = job.definition as unknown as WorkflowConfig & Record<string, unknown>;
		if (raw.name !== job.workflowName || !Array.isArray(raw.tools) || !raw.sandbox
			|| (raw.mounts?.length ?? 0) > 0) {
			throw new Error("workflow contains unsupported execution policy");
		}
		// 平台只接受「引用」形态的 MCP 配置：{ server }。
		// 工具白名单由 MCP 服务自身的 allowedTools 决定，旧定义里残留的 tools 字段忽略即可，不再强制。
		// command / url / headers / env / args 属于运行时直连，平台链路一律拒绝，避免凭据被带进沙箱侧。
		// 兼容旧定义的纯字符串写法（["fetch"]）：这些引用随后会被丢弃，不影响隔离。
		const directMcpFields = ["command", "url", "headers", "env", "args"];
		const rawMcp = raw.mcpServers;
		if (rawMcp !== undefined) {
			if (!Array.isArray(rawMcp))
				throw new Error("workflow contains unsupported mcp configuration: mcpServers must be an array");
			for (const item of rawMcp) {
				const ref: unknown = typeof item === "string" ? { server: item } : item;
				if (ref === null || typeof ref !== "object" || Array.isArray(ref))
					throw new Error(`workflow contains unsupported mcp configuration: invalid reference ${describeShape(item)}`);
				const record = ref as Record<string, unknown>;
				const server = record.server;
				if (typeof server !== "string" || server === "")
					throw new Error(`workflow contains unsupported mcp configuration: invalid reference ${describeShape(record)}`);
				const leaked = directMcpFields.filter(field => field in record);
				if (leaked.length > 0) {
					// 只报字段名，不回显凭据值
					throw new Error(`workflow contains unsupported mcp configuration: server "${server}" carries direct-connection fields (${leaked.join(", ")})`);
				}
			}
		}
		// 平台运行不读本地 MCP 目录，引用改由控制面代理
		const workflow: WorkflowConfig = { ...raw, mcpServers: [] };
		const slash = job.model.indexOf("/");
		if (slash < 1 || slash === job.model.length - 1) throw new Error("model must use provider/modelId syntax");
		const durationMs = Number(job.recovery?.budget?.maxDurationMs ?? workflow.sandbox.timeoutSec * 1000);
		const elapsedMs = Number(job.recovery?.budget?.elapsedMs ?? 0);
		timeout = setTimeout(() => abort("execution_timeout"), Math.max(1, durationMs - elapsedMs));
		const files: { name: string; content: Uint8Array }[] = [];
		const grants = job.authorization.resources as { id: string; name: string; size: number; kind: string }[];
		if (!Array.isArray(grants) || grants.length > 10) throw new Error("invalid resource grants");
		for (const grant of grants) {
			controller.signal.throwIfAborted();
			const file = await platform.request<{ name: string; content: string; sha256: string; files?: { name: string; content: string; sha256: string }[] }>(job, `resources/${encodeURIComponent(grant.id)}`, { execution_id: executionId });
			const content = Buffer.from(file.content, "base64");
			if (file.name !== grant.name || content.length !== grant.size || content.length > 200 * 1024 * 1024
				|| createHash("sha256").update(content).digest("hex") !== file.sha256) throw new Error("resource integrity failure");
			if (grant.kind === 'repository-snapshot') {
				if (!file.files || file.files.length > 200) throw new Error("invalid repository snapshot");
				let size = 0;
				for (const entry of file.files) {
					const bytes = Buffer.from(entry.content, "base64");
					size += bytes.length;
					if (!entry.name.startsWith(`${grant.id}/`) || createHash("sha256").update(bytes).digest("hex") !== entry.sha256 || size > 200 * 1024 * 1024) throw new Error("invalid repository snapshot entry");
					files.push({ name: entry.name, content: bytes });
				}
			} else files.push({ name: file.name, content });
		}
		const result = await runWorkflow({
			workflow: job.workflowName, task: decryptTaskInput(job.task, taskSecret), requestId: job.runId,
			...(job.recovery ? { recovery: { stateRoot: process.env.PI_RUNTIME_STATE_ROOT!, budget: job.recovery.budget } } : {}),
			platform: {
				userId: job.userId, tenantId: job.tenantId, workflowVersion: job.workflowVersion, executionId,
				model: { provider: job.model.slice(0, slash), modelId: job.model.slice(slash + 1) },
				workflow, onEvent: emit, signal: controller.signal, files,
				allowOutputExport: job.authorization.allowOutputExport === true,
				saveArtifact: async (path, content) => {
					// 产物单文件上限 64MiB（base64 后 ~90MiB 请求体）：超时须与控制面
					// artifact 路由的 @Timeout(300s) 对齐，避免大 zip 上传被提前掐断
					await platform.request(job, 'artifacts', { execution_id: executionId, path, content: Buffer.from(content).toString('base64') }, { timeoutMs: 300000 });
				},
				authorizeModel: () => platform.request<{ apiKey?: string }>(job, "model-policy", { execution_id: executionId }),
				loadTools: () => platform.request(job, "tool-manifest", { execution_id: executionId }, { timeoutMs: 20000 }),
				// 转录/抽帧工具最长 600s：客户端超时须与控制面代理（createMcpClient 660s 上限）
				// 及 pi-tools @Timeout(660_000) 对齐，否则早于服务端超时中止并触发重试风暴
				callTool: (tool, args, logicalCallId) => platform.request(job, "tool-call", {
					execution_id: executionId, tool, arguments: args,
					...(logicalCallId ? { logical_call_id: logicalCallId } : {}),
				}, { timeoutMs: 660000 }),
			},
		});
		if (job.recovery && ((!result.ok && /^RECOVERY_/.test(result.code ?? ''))
			|| (controller.signal.aborted && ['worker_shutdown', 'execution_lease_lost', 'execution_timeout'].includes(abortKind())))) {
			await emit('interrupted', { runtimeStateRef: job.runId,
				...(result.recoveryBudget ? { budget: result.recoveryBudget } : {}),
				code: abortKind() === 'execution_timeout' ? 'RECOVERY_BUDGET_EXHAUSTED' : !result.ok ? result.code : 'WORKER_INTERRUPTED',
				message: !result.ok ? result.reason : abortKind() });
		} else if (controller.signal.aborted) {
			const kind = abortKind();
			await emit(kind === "user_cancelled" ? "cancelled" : "failed", {
				error: {
					code: kind === "user_cancelled" ? "CANCELLED" : kind === "execution_timeout" ? "TIMEOUT" : "LEASE_LOST",
					category: "cancelled",
					message: kind,
					phase: "worker",
				},
			});
		} else if (!result.ok) {
			await emit("failed", {
				error: {
					code: result.code ?? "RUNTIME_FAILED",
					category: result.category ?? "internal",
					message: result.reason,
					...(result.detail !== undefined ? { detail: result.detail } : {}),
					...(result.stack !== undefined ? { stack: result.stack } : {}),
				},
				...(result.failingNodeId !== undefined ? { failingNodeId: result.failingNodeId } : {}),
			});
		} else {
			await emit("completed", { result: result.result, model: result.model, usage: result.usage, turns: result.turns, durationMs: result.durationMs,
				...(result.recoveryBudget ? { budget: result.recoveryBudget } : {}) });
		}
		return { runId: job.runId };
	} catch (error) {
		// 终态错误保留完整文案、堆栈与阶段，交由运行记录展示；不再截断或静默吞掉上报失败。
		const reason = controller.signal.aborted ? abortKind() : (error instanceof Error ? error.message : String(error));
		const cancelled = controller.signal.aborted && abortKind() === "user_cancelled";
		if (job.recovery && ((controller.signal.aborted && ['worker_shutdown', 'execution_lease_lost', 'execution_timeout'].includes(abortKind()))
			|| String((error as { code?: string })?.code ?? '').startsWith('RECOVERY_'))) {
			await emit('interrupted', { runtimeStateRef: job.runId,
				code: abortKind() === 'execution_timeout' ? 'RECOVERY_BUDGET_EXHAUSTED' : (error as { code?: string })?.code ?? 'RECOVERY_SUSPENDED', message: reason }).catch(() => {});
			return { runId: job.runId, interrupted: true };
		}
		await emit(cancelled ? "cancelled" : "failed", {
			error: {
				code: cancelled ? "CANCELLED" : controller.signal.aborted ? "LEASE_LOST" : "WORKER_ERROR",
				category: cancelled ? "cancelled" : "internal",
				message: reason,
				phase: "worker",
				...(error instanceof Error && error.stack !== undefined ? { stack: error.stack } : {}),
			},
		}).catch((emitError: unknown) => {
			process.stderr.write(`runtime job ${job.runId} could not report terminal error: ${emitError instanceof Error ? emitError.message : String(emitError)}\n`);
		});
		throw error;
	} finally {
		clearInterval(heartbeat);
		clearTimeout(timeout);
		active.delete(controller);
	}
});

queue.on("failed", (job, error) => process.stderr.write(`runtime job ${job?.id ?? "unknown"} failed: ${error?.message ?? "unknown error"}\n`));
queue.on("error", () => process.stderr.write("runtime queue unavailable\n"));
const reaper = setInterval(() => {
	if (reaping || stopping) return;
	reaping = true;
	void reapExpiredSandboxes(platform).catch(() => process.stderr.write("sandbox cleanup check unavailable\n"))
		.finally(() => { reaping = false; });
}, 15000);
reaper.unref();
const shutdown = async () => {
	if (stopping) return;
	stopping = true;
	clearInterval(reaper);
	healthServer.close();
	const forcedExit = setTimeout(() => process.exit(0), 25000);
	forcedExit.unref();
	for (const controller of active) controller.abort(Object.assign(new Error("worker shutting down"), { kind: 'worker_shutdown' }));
	await queue.close();
	clearTimeout(forcedExit);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
process.stderr.write(`pi-runtime worker listening on ${queueName} with concurrency=${concurrency}\n`);
