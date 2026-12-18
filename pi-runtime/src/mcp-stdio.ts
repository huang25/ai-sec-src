import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";
import { execFile } from "node:child_process";

import { dockerBin } from "./docker-bin.ts";

const exec = promisify(execFile);

/** 平台下发的 stdio MCP 定义；env 里是明文凭据，只注入到 MCP 进程。 */
export type StdioServerSpec = {
	readonly server: string;
	readonly command: string;
	readonly args: readonly string[];
	readonly env: Readonly<Record<string, string>>;
	readonly cwd: string;
	readonly allowedTools: readonly string[];
	readonly timeoutSec: number;
};

export type StdioTool = {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: Record<string, unknown>;
};

export type StdioCallResult = {
	readonly text: string;
	readonly structured: unknown;
	readonly isError: boolean;
};

/** MCP stdio 传输：每条消息一行 JSON，不含内嵌换行。 */
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
const MAX_STDERR = 4096;

/**
 * 在运行容器内以独立 UID 起一个 stdio MCP 进程。
 *
 * 隔离要点：
 * - 用 `docker exec -u 10001` 启动，模型以 65534 运行，`/proc/<pid>/environ` 读不到；
 * - `/mcp/<server>` 属主 10001、权限 0750，模型连目录都进不去；
 * - 进程资源受执行容器整体限制，不额外配置。
 */
export class StdioMcpClient {
	// 注意：pi-runtime 由 node 的 strip-only 模式直接运行 .ts，
	// 不支持构造函数参数属性，字段必须显式声明与赋值。
	private readonly container: string;
	private readonly spec: StdioServerSpec;
	private child: ChildProcessWithoutNullStreams | undefined;
	private buffer = "";
	private nextId = 1;
	private protocolVersion = DEFAULT_PROTOCOL_VERSION;
	private stderrTail = "";
	private closed = false;
	private readonly pending = new Map<number, {
		resolve: (value: unknown) => void;
		reject: (error: Error) => void;
		timer: NodeJS.Timeout;
	}>();

	constructor(container: string, spec: StdioServerSpec) {
		this.container = container;
		this.spec = spec;
	}

	get server(): string {
		return this.spec.server;
	}

	async start(): Promise<void> {
		if (!/^\/mcp\/[a-zA-Z0-9_-]{1,80}$/.test(this.spec.cwd))
			throw new Error(`invalid stdio mcp cwd: ${this.spec.cwd}`);

		// /mcp 由沙箱以 uid=10001、mode 0750 挂载，子目录直接用 10001 创建即可，
		// 属主天然正确；容器 --cap-drop ALL，root 没有 CAP_CHOWN，不能靠 chown 补。
		await exec(
			dockerBin(),
			["exec", "--user", "10001:10001", this.container, "mkdir", "-p", "-m", "0750", this.spec.cwd],
			{ timeout: 10_000 },
		);

		const args = [
			"exec", "-i",
			"-u", "10001:10001",
			"-w", this.spec.cwd,
			// npx / pip 需要可写的缓存目录，/tmp 是容器内的公共 tmpfs
			"-e", "HOME=/tmp",
			...Object.entries(this.spec.env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
			this.container,
			this.spec.command,
			...this.spec.args,
		];

		const child = spawn(dockerBin(), args, { stdio: ["pipe", "pipe", "pipe"] });
		this.child = child;
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => this.onStdout(chunk));
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			this.stderrTail = (this.stderrTail + chunk).slice(-MAX_STDERR);
		});
		child.on("error", (error) => this.failAll(new Error(`stdio mcp spawn failed: ${error.message}`)));
		child.on("exit", (code) => this.failAll(new Error(
			`stdio mcp "${this.spec.server}" exited (code ${code ?? "unknown"})${this.stderrTail ? `: ${this.stderrTail.slice(-500)}` : ""}`,
		)));
	}

	async initialize(): Promise<void> {
		const result = await this.request("initialize", {
			protocolVersion: this.protocolVersion,
			capabilities: {},
			clientInfo: { name: "ai-sec-pi-runtime", version: "1.0.0" },
		}) as { protocolVersion?: unknown } | undefined;
		if (typeof result?.protocolVersion === "string" && result.protocolVersion !== "")
			this.protocolVersion = result.protocolVersion;
		this.notify("notifications/initialized");
	}

	async listTools(): Promise<StdioTool[]> {
		const tools: StdioTool[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < 50; page++) {
			const result = await this.request("tools/list", cursor ? { cursor } : {}) as {
				tools?: { name?: string; description?: string; inputSchema?: Record<string, unknown> }[];
				nextCursor?: string;
			};
			for (const tool of result?.tools ?? []) {
				if (typeof tool.name !== "string" || tool.name === "") continue;
				tools.push({
					name: tool.name,
					description: tool.description ?? "",
					inputSchema: tool.inputSchema ?? {},
				});
			}
			cursor = typeof result?.nextCursor === "string" && result.nextCursor !== "" ? result.nextCursor : undefined;
			if (!cursor) break;
		}
		return tools;
	}

	async callTool(name: string, args: Record<string, unknown>): Promise<StdioCallResult> {
		const result = await this.request("tools/call", { name, arguments: args }) as {
			content?: unknown;
			structuredContent?: unknown;
			isError?: boolean;
		};
		return {
			text: formatContent(result?.content),
			structured: result?.structuredContent ?? result?.content ?? null,
			isError: result?.isError === true,
		};
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.failAll(new Error("stdio mcp closed"));
		try {
			this.child?.stdin.end();
		} catch {
			// 进程可能已经退出
		}
		try {
			this.child?.kill();
		} catch {
			// 同上
		}
	}

	private timeoutMs(): number {
		// 单次请求超时不超过进程可用预算，最多 60 秒
		return Math.min(Math.max(this.spec.timeoutSec, 30) * 1000, 60_000);
	}

	private notify(method: string): void {
		const child = this.child;
		if (child === undefined || this.closed) return;
		try {
			child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
		} catch {
			// 写失败由 exit 事件统一处理
		}
	}

	private request(method: string, params: Record<string, unknown>): Promise<unknown> {
		const child = this.child;
		if (this.closed || child === undefined || !child.stdin.writable)
			return Promise.reject(new Error(`stdio mcp "${this.spec.server}" is not running`));

		const id = this.nextId++;
		return new Promise<unknown>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`stdio mcp ${method} timed out`));
			}, this.timeoutMs());
			this.pending.set(id, { resolve, reject, timer });
			try {
				child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
			} catch (error) {
				clearTimeout(timer);
				this.pending.delete(id);
				reject(new Error(`stdio mcp write failed: ${(error as Error).message}`));
			}
		});
	}

	private onStdout(chunk: string): void {
		this.buffer += chunk;
		let newline = this.buffer.indexOf("\n");
		while (newline >= 0) {
			const line = this.buffer.slice(0, newline).trim();
			this.buffer = this.buffer.slice(newline + 1);
			if (line !== "") this.handleLine(line);
			newline = this.buffer.indexOf("\n");
		}
	}

	private handleLine(line: string): void {
		let message: { id?: unknown; result?: unknown; error?: { message?: string } };
		try {
			message = JSON.parse(line) as typeof message;
		} catch {
			// 不少 server 会往 stdout 打日志，忽略非 JSON 行
			return;
		}
		if (typeof message.id !== "number") return;
		const pending = this.pending.get(message.id);
		if (pending === undefined) return;
		clearTimeout(pending.timer);
		this.pending.delete(message.id);
		if (message.error)
			pending.reject(new Error(message.error.message ?? "unknown error"));
		else
			pending.resolve(message.result);
	}

	private failAll(error: Error): void {
		for (const [id, pending] of this.pending) {
			clearTimeout(pending.timer);
			this.pending.delete(id);
			pending.reject(error);
		}
	}
}

/** 把 MCP 的 content[] 转成模型可读文本：图片/音频只给说明，避免 base64 灌进上下文。 */
function formatContent(content: unknown): string {
	if (!Array.isArray(content))
		return typeof content === "string" ? content : JSON.stringify(content ?? null);
	const parts: string[] = [];
	for (const block of content as Record<string, unknown>[]) {
		const type = block?.type;
		if (type === "text" && typeof block.text === "string") {
			parts.push(block.text);
		} else if (type === "image" || type === "audio") {
			const size = typeof block.data === "string" ? block.data.length : 0;
			parts.push(`[${type === "image" ? "图片" : "音频"} ${String(block.mimeType ?? "unknown")}, 约 ${size} 字节]`);
		} else if (type === "resource") {
			const resource = block.resource as Record<string, unknown> | undefined;
			const uri = String(resource?.uri ?? "");
			const text = typeof resource?.text === "string" ? resource.text : "";
			parts.push(text === "" ? `[资源 ${uri}]` : `[资源 ${uri}]\n${text}`);
		} else if (type === "resource_link") {
			parts.push(`[资源链接 ${String(block.uri ?? "")}]`);
		} else {
			parts.push(JSON.stringify(block));
		}
	}
	return parts.join("\n");
}
