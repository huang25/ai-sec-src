import { createDecipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";

export function decryptTaskInput(text: string, secret: string): string {
	const prefix = "pi-sealed:v1:";
	if (!text.startsWith(prefix)) throw new Error("unencrypted execution input is not permitted");
	const bytes = Buffer.from(text.slice(prefix.length), "base64url");
	if (bytes.length < 28) throw new Error("invalid execution input");
	const key = createHash("sha256").update(`pi-runtime/execution-input/v1:${secret}`).digest();
	const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
	decipher.setAuthTag(bytes.subarray(12, 28));
	return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

export type RuntimeJob = {
	runId: string;
	userId: number;
	tenantId: string | null;
	workflowName: string;
	workflowVersion: number;
	task: string;
	model: string;
	definition: Record<string, unknown>;
	authorization: Record<string, unknown>;
	recovery?: { version: number; attempt: number; runtimeStateRef: string; budget: Record<string, unknown> | null };
	maintenance?: { action: 'inspect' | 'purge' | 'delivery'; requestId: string; paths?: string[] };
	signature: string;
};

export function verifyTask(job: RuntimeJob, secret: string): boolean {
	if (!job || typeof job.signature !== "string" || !/^[a-f0-9]{64}$/.test(job.signature)) return false;
	const { signature, ...payload } = job;
	const expected = createHmac("sha256", secret).update(JSON.stringify(payload)).digest();
	const actual = Buffer.from(signature, "hex");
	return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function positiveInteger(raw: string | undefined, fallback: number, maximum: number): number {
	const value = raw === undefined ? fallback : Number(raw);
	if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error("invalid positive integer configuration");
	return value;
}

export class PlatformClient {
	private readonly baseUrl: string;
	private readonly token: string;
	private readonly prefix: string;

	constructor(baseUrl: string, token: string, prefix = "api") {
		this.baseUrl = baseUrl;
		this.token = token;
		this.prefix = prefix;
	}

	async request<Output>(job: RuntimeJob, action: string, body: Record<string, unknown>, options: { timeoutMs?: number } = {}): Promise<Output> {
		const path = [this.prefix.replace(/^\/+|\/+$/g, ""), "pi-workflows/internal/runs", encodeURIComponent(job.runId), action].filter(Boolean).join("/");
		const timeoutMs = options.timeoutMs ?? 5000;
		for (let attempt = 0; ; attempt++) {
			try {
				const response = await fetch(`${this.baseUrl.replace(/\/+$/, "")}/${path}`, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"x-service-caller": "pi-runtime",
						"x-service-token": this.token,
						"x-runtime-user-id": String(job.userId),
						...(job.tenantId === null ? {} : { "x-runtime-tenant-id": job.tenantId }),
					},
					body: JSON.stringify(body),
					signal: AbortSignal.timeout(timeoutMs),
				});
				if (!response.ok) {
					// 4xx 是平台明确拒绝，不重试；带上平台返回的业务文案，否则只剩状态码无从排查
					if (response.status < 500) throw new PlatformRejected(response.status, await describeRejection(response), action);
					throw new Error(`platform unavailable (${response.status})`);
				}
				const result = await response.json() as { data?: Output };
				return Object.hasOwn(result, "data") ? result.data! : result as Output;
			} catch (error) {
				if (error instanceof PlatformRejected || attempt >= 3) throw error;
				await new Promise(resolve => setTimeout(resolve, 200 * 2 ** attempt));
			}
		}
	}
}

export class PlatformRejected extends Error {
	readonly status: number;
	readonly detail: string;
	readonly action: string;

	constructor(status: number, detail = "", action = "") {
		super(`platform rejected runtime request (${status})${action ? ` [${action}]` : ""}${detail ? `: ${detail}` : ""}`);
		this.status = status;
		this.detail = detail;
		this.action = action;
	}
}

/** 读取平台错误响应里的业务文案（ResOp 的 message 字段），失败时退回原始文本。 */
async function describeRejection(response: Response): Promise<string> {
	let text = "";
	try {
		text = await response.text();
	}
	catch {
		return "";
	}
	if (!text)
		return "";
	try {
		const parsed = JSON.parse(text) as { message?: unknown };
		if (typeof parsed.message === "string" && parsed.message)
			return parsed.message.slice(0, 300);
	}
	catch {
		// 非 JSON：直接用截断后的原文
	}
	return text.slice(0, 300);
}
