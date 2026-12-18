/**
 * DockerExecutionEnv —— 文件系统与 shell 都落在 Docker 容器内的 ExecutionEnv。
 *
 * MVP 的设计取舍：
 * - 文件读取是「打开即快照」：`openBinaryReader` / `openTextLineReader` / `openDirReader` 通过一次
 *   `docker exec` 把文件整体取回，之后从内存里服务读取。这样能把 `docker exec` 的次数压到很少
 *   （本机每次约 266ms），代价是已打开的 reader 看不到后续变更。
 * - 每个操作都是一次 `docker exec`。生产实现应当改成对常驻 daemon 保持一条 `docker exec -i` 长连接
 *   （见 docs/09-Docker原生性能实测.md）。
 * - 这里的任何方法本身都不是安全边界，容器才是。路径约束由容器的挂载保证，这里再检查一遍，
 *   是为了让模型拿到清晰的错误，而不是撞上一个意外的容器路径。
 */
import { spawn } from "node:child_process";
import { dockerBin } from "./docker-bin.ts";
import { startShellJob, waitShellJob, inspectShellJob } from "./shell-job.ts";
import type {
	BinaryReader,
	DirReader,
	ExecutionEnv,
	ExecutionError,
	FileError,
	FileInfo,
	FileKind,
	FileListing,
	FileWatcher,
	LineScan,
	ListFilesOptions,
	Result,
	ShellExecOptions,
	ShellExecResult,
	ShellOutputInfo,
	TextLine,
	TextLineReader,
	WatchChange,
	WatchTarget,
} from "@earendil-works/pi-durable/env";
import type { Context } from "@earendil-works/chord";

const ferr = (code: FileError["code"], message: string, path?: string): FileError => {
	const error = new Error(message) as FileError;
	error.name = "FileError";
	error.code = code;
	if (path !== undefined) error.path = path;
	return error;
};

const eerr = (code: ExecutionError["code"], message: string): ExecutionError => {
	const error = new Error(message) as ExecutionError;
	error.name = "ExecutionError";
	error.code = code;
	return error;
};

const bad = <T>(error: FileError): Result<T, FileError> => ({ ok: false, error });
const good = <T>(value: T): Result<T, FileError> => ({ ok: true, value });

export type DockerExecutionEnvOptions = {
	/** 运行中的容器名或 id。 */
	readonly container: string;
	/** 容器内的工作目录。 */
	readonly cwd: string;
	/**
	 * 工作流可触碰的路径前缀，容器内绝对路径。
	 * 空数组表示「不限制」（仅进程内兜底路径会这样用）。
	 */
	readonly allowedPaths?: readonly string[];
	/** 执行 shell 命令用的容器内二进制。默认 `sh`。 */
	readonly shell?: string;
	/** 每条命令额外注入的环境变量，会合并到容器自身的环境之上。 */
	readonly shellEnv?: Readonly<Record<string, string>>;
};

type RunResult = { code: number; stdout: Buffer; stderr: Buffer };

/** 执行一次 `docker exec`；宿主侧不做任何 shell 拼接。 */
function runDocker(args: readonly string[], stdin?: Buffer, signal?: AbortSignal): Promise<RunResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(dockerBin(), args as string[], { stdio: ["pipe", "pipe", "pipe"] });
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		const onAbort = () => {
			child.kill("SIGKILL");
			reject(eerr("aborted", "docker exec aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
		child.on("error", (error) => {
			signal?.removeEventListener("abort", onAbort);
			reject(eerr("spawn_error", `cannot run docker: ${error.message}`));
		});
		child.on("close", (code) => {
			signal?.removeEventListener("abort", onAbort);
			resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: Buffer.concat(err) });
		});
		if (stdin !== undefined) child.stdin.end(stdin);
		else child.stdin.end();
	});
}

/** 按 POSIX 规则为容器 shell 引用一个参数。 */
const shq = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

export class DockerExecutionEnv implements ExecutionEnv {
	readonly #options: DockerExecutionEnvOptions;
	readonly #allowed: readonly string[];
	cwd: string;

	constructor(options: DockerExecutionEnvOptions) {
		this.#options = options;
		this.cwd = options.cwd;
		this.#allowed = (options.allowedPaths ?? []).map((path) => path.replace(/\/+$/, "") || "/");
	}

	/** 相同 id 看到相同文件：一个容器一个 id，这是 Durable 文档的要求。 */
	get id(): string {
		return `docker:${this.#options.container}`;
	}

	// ─── 路径处理 ─────────────────────────────────────────────────────────────

	/** 解析成容器内绝对路径，并拒绝允许前缀之外的一切。 */
	#resolve(path: string): Result<string, FileError> {
		const absolute = path.startsWith("/") ? path : `${this.cwd.replace(/\/+$/, "")}/${path}`;
		const parts: string[] = [];
		for (const segment of absolute.split("/")) {
			if (segment === "" || segment === ".") continue;
			if (segment === "..") {
				if (parts.length === 0) return bad(ferr("invalid", `path escapes the container root: ${path}`, path));
				parts.pop();
				continue;
			}
			parts.push(segment);
		}
		const normalized = `/${parts.join("/")}`;
		if (this.#allowed.length === 0) return good(normalized);
		const allowed = this.#allowed.some(
			(prefix) => prefix === "/" || normalized === prefix || normalized.startsWith(`${prefix}/`),
		);
		if (!allowed) {
			return bad(
				ferr(
					"permission_denied",
					`path is outside the workflow's allowed paths (${this.#allowed.join(", ")}): ${normalized}`,
					normalized,
				),
			);
		}
		return good(normalized);
	}

	#docker(args: readonly string[], stdin?: Buffer, signal?: AbortSignal): Promise<RunResult> {
		return runDocker(["exec", "-i", this.#options.container, ...args], stdin, signal);
	}

	/** 在容器里跑一段 shell 脚本，把 stdout 当文本返回；非零退出码映射成 FileError。 */
	async #script(script: string, path: string | undefined, context: Context): Promise<Result<string, FileError>> {
		const result = await this.#docker(
			[this.#options.shell ?? "sh", "-c", script],
			undefined,
			context.abortSignal,
		);
		if (result.code !== 0) {
			const message = result.stderr.toString("utf8").trim() || `command failed with exit code ${result.code}`;
			const code: FileError["code"] = /No such file|cannot stat|not found/i.test(message)
				? "not_found"
				: /Permission denied/i.test(message)
					? "permission_denied"
					: /Not a directory/i.test(message)
						? "not_directory"
						: /Is a directory/i.test(message)
							? "is_directory"
							: "unknown";
			return bad(ferr(code, message, path));
		}
		return good(result.stdout.toString("utf8"));
	}

	// ─── FileSystem：简单操作 ─────────────────────────────────────────────────

	async absolutePath(path: string, context: Context): Promise<Result<string, FileError>> {
		return this.#resolve(path);
	}

	async joinPath(parts: string[], context: Context): Promise<Result<string, FileError>> {
		return this.#resolve(parts.join("/"));
	}

	async canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const result = await this.#script(`realpath ${shq(resolved.value)}`, resolved.value, context);
		return result.ok ? good(result.value.trim()) : result;
	}

	async exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const result = await this.#docker(
			[this.#options.shell ?? "sh", "-c", `test -e ${shq(resolved.value)} && echo yes || echo no`],
			undefined,
			context.abortSignal,
		);
		if (result.code !== 0) return bad(ferr("unknown", result.stderr.toString("utf8").trim(), resolved.value));
		return good(result.stdout.toString("utf8").trim() === "yes");
	}

	async fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		// 输出 name|kind|size|mtimeMs；用 stat，悬空符号链接回退到 lstat。
		const script =
			`p=${shq(resolved.value)}; ` +
			`if stat -c '%n|%F|%s|%Y' "$p" >/dev/null 2>&1; then ` +
			`stat -c '%n|%F|%s|%Y' "$p"; else lstat_out=$(stat -L -c '%n|%F|%s|%Y' "$p" 2>/dev/null || true); ` +
			`[ -n "$lstat_out" ] && echo "$lstat_out" || echo "ERR|missing|0|0"; fi`;
		const result = await this.#script(script, resolved.value, context);
		if (!result.ok) return result;
		const [name, kindText, size, seconds] = result.value.trim().split("|");
		if (kindText === "missing") return bad(ferr("not_found", `no such file or directory: ${resolved.value}`, resolved.value));
		const kind: FileKind = /directory/i.test(kindText) ? "directory" : /symbolic link/i.test(kindText) ? "symlink" : "file";
		return good({
			name: name.split("/").pop() ?? name,
			path: resolved.value,
			kind,
			size: Number(size) || 0,
			mtimeMs: (Number(seconds) || 0) * 1000,
		});
	}

	async listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const script =
			`cd ${shq(resolved.value)} 2>/dev/null || { echo "ERR:not a directory"; exit 0; }; ` +
			`for f in * .[!.]* ..?*; do [ -e "$f" ] || [ -L "$f" ] || continue; ` +
			`stat -c '%n|%F|%s|%Y' "$f" 2>/dev/null || true; done`;
		const result = await this.#script(script, resolved.value, context);
		if (!result.ok) return result;
		if (result.value.startsWith("ERR:")) return bad(ferr("not_directory", `not a directory: ${resolved.value}`, resolved.value));
		const entries: FileInfo[] = [];
		for (const line of result.value.split("\n")) {
			const trimmed = line.trim();
			if (trimmed === "") continue;
			const [name, kindText, size, seconds] = trimmed.split("|");
			entries.push({
				name,
				path: `${resolved.value.replace(/\/+$/, "")}/${name}`,
				kind: /directory/i.test(kindText) ? "directory" : /symbolic link/i.test(kindText) ? "symlink" : "file",
				size: Number(size) || 0,
				mtimeMs: (Number(seconds) || 0) * 1000,
			});
		}
		return good(entries);
	}

	async readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const result = await this.#script(`cat ${shq(resolved.value)}`, resolved.value, context);
		return result.ok ? good(result.value) : result;
	}

	async readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const result = await this.#docker(
			[this.#options.shell ?? "sh", "-c", `cat ${shq(resolved.value)}`],
			undefined,
			context.abortSignal,
		);
		if (result.code !== 0) {
			const message = result.stderr.toString("utf8").trim();
			return bad(ferr(/No such file/i.test(message) ? "not_found" : "unknown", message, resolved.value));
		}
		return good(new Uint8Array(result.stdout));
	}

	async readTextLines(
		path: string,
		options: { maxLines?: number } | undefined,
		context: Context,
	): Promise<Result<string[], FileError>> {
		const text = await this.readTextFile(path, context);
		if (!text.ok) return text;
		const lines = text.value.split("\n");
		if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
		const limited = options?.maxLines === undefined ? lines : lines.slice(0, options.maxLines);
		return good(limited);
	}

	async writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const dir = resolved.value.replace(/\/[^/]+$/, "");
		const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
		const result = await this.#docker(
			[
				this.#options.shell ?? "sh",
				"-c",
				`mkdir -p ${shq(dir)} && cat > ${shq(resolved.value)}`,
			],
			bytes,
			context.abortSignal,
		);
		if (result.code !== 0) return bad(ferr("unknown", result.stderr.toString("utf8").trim(), resolved.value));
		return good(undefined);
	}

	async appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const dir = resolved.value.replace(/\/[^/]+$/, "");
		const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
		const result = await this.#docker(
			[this.#options.shell ?? "sh", "-c", `mkdir -p ${shq(dir)} && cat >> ${shq(resolved.value)}`],
			bytes,
			context.abortSignal,
		);
		if (result.code !== 0) return bad(ferr("unknown", result.stderr.toString("utf8").trim(), resolved.value));
		return good(undefined);
	}

	async truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const result = await this.#script(`truncate -s ${Math.max(0, Math.floor(size))} ${shq(resolved.value)}`, resolved.value, context);
		return result.ok ? good(undefined) : result;
	}

	async flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const result = await this.#script(`sync ${shq(resolved.value)} 2>/dev/null || true`, resolved.value, context);
		return result.ok ? good(undefined) : result;
	}

	async renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>> {
		const from = this.#resolve(sourcePath);
		if (!from.ok) return from;
		const to = this.#resolve(destinationPath);
		if (!to.ok) return to;
		const result = await this.#script(`mv ${shq(from.value)} ${shq(to.value)}`, from.value, context);
		return result.ok ? good(undefined) : result;
	}

	async createDir(path: string, options: { recursive?: boolean } | undefined, context: Context): Promise<Result<void, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const flags = options?.recursive === false ? "" : "-p";
		const result = await this.#script(`mkdir ${flags} ${shq(resolved.value)}`, resolved.value, context);
		return result.ok ? good(undefined) : result;
	}

	async remove(
		path: string,
		options: { recursive?: boolean; force?: boolean } | undefined,
		context: Context,
	): Promise<Result<void, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const flags = `${options?.recursive === false ? "" : "-r"}${options?.force === false ? "" : "f"}`;
		const result = await this.#script(`rm ${flags} ${shq(resolved.value)}`, resolved.value, context);
		return result.ok ? good(undefined) : result;
	}

	async createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>> {
		const template = `${this.cwd.replace(/\/+$/, "")}/${prefix ?? "tmp"}-XXXXXX`;
		const result = await this.#script(`mktemp -d ${shq(template)}`, template, context);
		return result.ok ? good(result.value.trim()) : result;
	}

	async createTempFile(options: { prefix?: string; suffix?: string } | undefined, context: Context): Promise<Result<string, FileError>> {
		const base = `${this.cwd.replace(/\/+$/, "")}/${options?.prefix ?? "tmp"}-XXXXXX${options?.suffix ?? ""}`;
		const result = await this.#script(`mktemp ${shq(base)}`, base, context);
		return result.ok ? good(result.value.trim()) : result;
	}

	async cleanup(context: Context): Promise<void> {
		// 容器由编排器持有，不属于这个环境对象。
	}

	async watch(
		targets: readonly WatchTarget[],
		onChange: (change: WatchChange) => void,
		context: Context,
	): Promise<Result<FileWatcher, FileError>> {
		// 内置工具不需要它；报 `not_supported` 让调用方自行回退。
		return bad(ferr("not_supported", "watching is not supported in the Docker MVP environment"));
	}

	async listFiles(
		path: string,
		options: ListFilesOptions | undefined,
		context: Context,
	): Promise<Result<FileListing, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const maxEntries = options?.maxEntries ?? 50_000;
		const findArgs = ["find", shq(resolved.value), "-mindepth", "1"];
		if (options?.hidden === false) findArgs.push("-not", "-path", shq("*/.*"));
		for (const exclude of options?.exclude ?? []) findArgs.push("-not", "-path", shq(`*/${exclude}/*`));
		const script = `${findArgs.join(" ")} -printf '%y|%p\\n' 2>/dev/null | head -n ${maxEntries + 1}`;
		const result = await this.#script(script, resolved.value, context);
		if (!result.ok) return result;
		const entries = [];
		let truncated = false;
		for (const line of result.value.split("\n")) {
			const trimmed = line.trim();
			if (trimmed === "") continue;
			const [type, ...rest] = trimmed.split("|");
			const absolute = rest.join("|");
			entries.push({
				path: absolute.startsWith(`${resolved.value}/`) ? absolute.slice(resolved.value.length + 1) : absolute,
				kind: type === "d" ? ("directory" as const) : type === "l" ? ("symlink" as const) : ("file" as const),
			});
		}
		if (entries.length > maxEntries) {
			entries.length = maxEntries;
			truncated = true;
		}
		return good({ entries, truncated });
	}

	// ─── reader（打开即快照） ─────────────────────────────────────────────────

	async openBinaryReader(path: string, options: { noFollow?: boolean } | undefined, context: Context): Promise<Result<BinaryReader, FileError>> {
		const resolved = this.#resolve(path);
		if (!resolved.ok) return resolved;
		const info = await this.fileInfo(resolved.value, context);
		if (!info.ok) return info;
		if (info.value.kind === "directory") return bad(ferr("is_directory", `is a directory: ${resolved.value}`, resolved.value));
		if (info.value.kind !== "file") return bad(ferr("invalid", `not a regular file: ${resolved.value}`, resolved.value));
		const content = await this.readBinaryFile(resolved.value, context);
		if (!content.ok) return content;
		const bytes = content.value;
		const fileInfo: FileInfo = { ...info.value, size: bytes.byteLength };
		return good({
			async info() {
				return good(fileInfo);
			},
			async read(offset: number, length: number) {
				const start = Math.max(0, Math.floor(offset));
				const end = Math.min(bytes.byteLength, start + Math.max(0, Math.floor(length)));
				return good(bytes.subarray(start, end));
			},
			async scanLines(selection): Promise<Result<LineScan, FileError>> {
				return good(scanLinesOf(bytes, selection.startLine, selection.endLine));
			},
			async close() {},
		});
	}

	async openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
		const text = await this.readTextFile(path, context);
		if (!text.ok) return text;
		const lines = text.value.split("\n");
		if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
		let index = 0;
		return good({
			async readLine(): Promise<Result<TextLine | undefined, FileError>> {
				if (index >= lines.length) return good(undefined);
				const line = lines[index++];
				return good({ text: line, terminated: true });
			},
			async close() {},
		});
	}

	async openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
		const listing = await this.listDir(path, context);
		if (!listing.ok) return listing;
		let index = 0;
		return good({
			async next(maxEntries: number) {
				const slice = listing.value.slice(index, index + maxEntries);
				index += slice.length;
				return good({ entries: slice, done: index >= listing.value.length });
			},
			async close() {},
		});
	}

	// ─── Shell ───────────────────────────────────────────────────────────────

	async startShellJob(id: string, command: string, options: { timeout?: number } | undefined, context: Context): Promise<void> {
		context.abortSignal?.throwIfAborted();
		return startShellJob(this.#options.container, id, command, {
			cwd: this.cwd, timeout: options?.timeout ?? 1800, env: this.#options.shellEnv,
		});
	}

	inspectShellJob(id: string) { return inspectShellJob(this.#options.container, id); }
	async waitShellJob(id: string, context: Context) { return waitShellJob(this.#options.container, id, context); }

	async exec(
		command: string | readonly string[],
		options: ShellExecOptions | undefined,
		context: Context,
	): Promise<Result<ShellExecResult, ExecutionError>> {
		const cwd = options?.cwd ?? this.cwd;
		const resolvedCwd = this.#resolve(cwd);
		if (!resolvedCwd.ok) {
			return { ok: false, error: eerr("spawn_error", resolvedCwd.error.message) };
		}
		const env = { ...(this.#options.shellEnv ?? {}), ...(options?.inheritEnv === false ? {} : options?.env ?? {}) };
		const envArgs = Object.entries(env)
			.filter(([, value]) => value !== undefined)
			.flatMap(([key, value]) => ["-e", `${key}=${value}`]);
		const argv =
			typeof command === "string"
				? [this.#options.shell ?? "sh", "-c", command]
				: [command[0], ...command.slice(1)];
		const args = ["exec", "-i", ...envArgs, "-w", resolvedCwd.value, this.#options.container, ...argv];
		const timeoutSec = options?.timeout;
		const controller = new AbortController();
		const onAbort = () => controller.abort();
		context.abortSignal?.addEventListener("abort", onAbort, { once: true });
		let timedOut = false;
		// ShellExecOptions.timeout 的单位是「秒」（与 pi-durable 官方 env/node.js 契约一致，
		// bash 工具把模型传入的秒数原样透传）。此前误当作毫秒直接用于 setTimeout，
		// 导致 timeout=1800 只等 1.8 秒就强制中止，表现为「明明没到超时却报超时」。
		const timer = timeoutSec === undefined ? undefined : setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, timeoutSec * 1000);
		try {
			const result = await runDocker(args, undefined, controller.signal);
			const text = result.stdout.toString("utf8");
			const errText = result.stderr.toString("utf8");
			if (options?.onOutput !== undefined) {
				if (text !== "") options.onOutput(text, context, { stream: "stdout" } as ShellOutputInfo);
				if (errText !== "") options.onOutput(errText, context, { stream: "stderr" } as ShellOutputInfo);
			}
			if (timedOut) return { ok: false, error: eerr("timeout", `command timed out after ${timeoutSec} seconds`) };
			return { ok: true, value: { exitCode: result.code } };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { ok: false, error: eerr(timedOut ? "timeout" : "unknown", message) };
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			context.abortSignal?.removeEventListener("abort", onAbort);
		}
	}
}

/** 计算字节缓冲区里的行位置；对内置工具而言与 `BinaryReader.scanLines` 的语义足够接近。 */
function scanLinesOf(bytes: Uint8Array, startLine: number, endLine: number | undefined): LineScan {
	const newlineOffsets: number[] = [];
	for (let i = 0; i < bytes.byteLength; i++) if (bytes[i] === 0x0a) newlineOffsets.push(i);
	const totalLines = newlineOffsets.length + 1;
	const start = Math.max(0, Math.min(startLine, totalLines));
	const end = Math.max(start, Math.min(endLine ?? totalLines, totalLines));
	const lineStart = (line: number): number => (line === 0 ? 0 : newlineOffsets[line - 1] + 1);
	const lineEnd = (line: number): number => (line >= newlineOffsets.length ? bytes.byteLength : newlineOffsets[line]);
	const rangeStart = lineStart(start);
	const rangeEnd = lineEnd(end - 1 < 0 ? 0 : end - 1);
	const firstLineEnd = lineEnd(start);
	return {
		newlines: newlineOffsets.length,
		start: rangeStart,
		end: end <= start ? rangeStart : rangeEnd,
		firstLineEnd,
		lastLineStart: end <= start ? rangeStart : lineStart(end - 1),
		selectedBytes: end <= start ? 0 : rangeEnd - rangeStart,
		firstLineBytes: Math.max(0, firstLineEnd - rangeStart),
	};
}
