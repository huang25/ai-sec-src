import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

/** 级别数值越小越严重；PI_RUNTIME_LOG_LEVEL 之上全部过滤。 */
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 } as const;
export type LogLevel = keyof typeof LEVELS;

/** 单次执行的链路上下文：child() 绑定后自动附加到每条日志。 */
export interface LogContext {
	/** 控制面运行记录主键，中括号段全值输出。 */
	runId?: string;
	/** worker 本地执行 id，截前 8 位作 trace=，对应平台事件 execution_id / eventKey。 */
	executionId?: string;
}

export interface Logger {
	error(message: string, fields?: Record<string, unknown>): void;
	warn(message: string, fields?: Record<string, unknown>): void;
	info(message: string, fields?: Record<string, unknown>): void;
	debug(message: string, fields?: Record<string, unknown>): void;
	child(context: LogContext): Logger;
}

/** 文件模式单文件上限与保留历史份数（>上限轮转为 .1/.2/.3）。 */
export const LOG_ROTATE_BYTES = 50 * 1024 * 1024;
export const LOG_KEEP_FILES = 3;

const LEVEL_WIDTH = 5;
const FIELD_TEXT_LIMIT = 200;

const pad2 = (value: number) => String(value).padStart(2, "0");

function timestamp(): string {
	const now = new Date();
	return `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
}

/** 耗时人类格式：820ms / 4.1s / 1m20s；时钟跳变（WSL NTP 校正）可能出现负值，收敛为 0ms。 */
export function fmtDuration(ms: number): string {
	if (ms <= 0) return "0ms";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
	return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
}

/** 字段值渲染：token 安全字符原样，其余 JSON 序列化并截断，避免空格破坏单行结构。 */
function renderField(value: unknown): string {
	const text = typeof value === "number" || typeof value === "boolean"
		? String(value)
		: typeof value === "string" ? value : JSON.stringify(value) ?? "undefined";
	const truncated = text.length > FIELD_TEXT_LIMIT ? `${text.slice(0, FIELD_TEXT_LIMIT)}…` : text;
	return /^[A-Za-z0-9_./:@+-]+$/.test(truncated) ? truncated : JSON.stringify(truncated);
}

/** 行渲染（纯函数，供单测）。定稿格式：`<time> <LEVEL> [module] [<runId>] trace=<8位> <message> <k=v...>` */
export function renderLine(level: LogLevel, module: string, context: LogContext | undefined, message: string, fields?: Record<string, unknown>): string {
	const parts = [timestamp(), level.toUpperCase().padEnd(LEVEL_WIDTH), `[${module}]`];
	if (context?.runId) parts.push(`[${context.runId}]`);
	if (context?.executionId) parts.push(`trace=${context.executionId.slice(0, 8)}`);
	parts.push(message);
	if (fields) {
		for (const [key, value] of Object.entries(fields)) {
			if (value === undefined) continue;
			parts.push(`${key}=${renderField(value)}`);
		}
	}
	return parts.join(" ");
}

function readLevelEnv(): LogLevel {
	const raw = process.env.PI_RUNTIME_LOG_LEVEL;
	return raw && raw in LEVELS ? raw as LogLevel : "info";
}

function rotateLogFile(path: string): void {
	for (let index = LOG_KEEP_FILES - 1; index >= 1; index--) {
		try {
			renameSync(index === 1 ? path : `${path}.${index - 1}`, `${path}.${index}`);
		} catch {
			// 前序历史不存在时直接跳过
		}
	}
}

/** 追加一行到文件，超过上限先轮转；任何 fs 失败都返回 false，由调用方降级。 */
function appendToLogFile(path: string, text: string, rotateBytes: number): boolean {
	try {
		try {
			if (statSync(path).size + Buffer.byteLength(`${text}\n`) > rotateBytes) rotateLogFile(path);
		} catch {
			// 文件尚不存在，直接创建
		}
		mkdirSync(dirname(path), { recursive: true });
		appendFileSync(path, `${text}\n`);
		return true;
	} catch {
		return false;
	}
}

export function createLogger(module: string, context: LogContext = {}, options: { level?: LogLevel; file?: string; rotateBytes?: number } = {}): Logger {
	const level = options.level ?? readLevelEnv();
	const file = options.file ?? process.env.PI_RUNTIME_LOG_FILE;
	const rotateBytes = options.rotateBytes ?? LOG_ROTATE_BYTES;
	let fileBroken = false;
	const emit = (lvl: LogLevel, message: string, fields?: Record<string, unknown>) => {
		if (LEVELS[lvl] > LEVELS[level]) return;
		let text = renderLine(lvl, module, context, message, fields);
		const stack = lvl === "error" && typeof fields?.stack === "string" ? fields.stack : undefined;
		if (stack) text += `\n${stack.split("\n").map(row => `    ${row}`).join("\n")}`;
		process.stdout.write(`${text}\n`);
		if (file && !fileBroken && !appendToLogFile(file, text, rotateBytes)) {
			fileBroken = true;
			process.stderr.write(`pi-runtime log file unavailable, keeping stdout only: ${file}\n`);
		}
	};
	return {
		error: (message, fields) => emit("error", message, fields),
		warn: (message, fields) => emit("warn", message, fields),
		info: (message, fields) => emit("info", message, fields),
		debug: (message, fields) => emit("debug", message, fields),
		child: extra => createLogger(module, { ...context, ...extra }, { level, file, rotateBytes }),
	};
}
