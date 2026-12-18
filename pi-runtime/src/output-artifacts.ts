import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { dockerBin } from "./docker-bin.ts";

const execute = promisify(execFile);

const collector = `import os, stat, json, base64
flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
root = os.open('/workspace/out', flags | os.O_DIRECTORY)
files = []
total = 0
for path in json.loads(__import__('sys').argv[1]):
    parent = os.dup(root)
    try:
        parts = path.split('/')
        for part in parts[:-1]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=parent)
            os.close(parent)
            parent = child
        descriptor = os.open(parts[-1], flags, dir_fd=parent)
        try:
            before = os.fstat(descriptor)
            if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > 67108864:
                raise ValueError('output must be a bounded regular file without hard links')
            content = bytearray()
            while True:
                chunk = os.read(descriptor, min(65536, 67108865 - len(content)))
                if not chunk:
                    break
                content.extend(chunk)
                if len(content) > 67108864:
                    raise ValueError('output file grew beyond limit')
            after = os.fstat(descriptor)
            if (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                raise ValueError('output changed during snapshot')
            total += len(content)
            if total > 134217728:
                raise ValueError('output exceeds total limit')
            files.append({'path':path,'content':base64.b64encode(content).decode('ascii')})
        finally:
            os.close(descriptor)
    finally:
        os.close(parent)
print(json.dumps(files))
`;

/**
 * 输出产物相对路径白名单。
 *
 * 接受三种写法并统一成相对 /workspace/out 的路径：
 * `/workspace/out/a.json`、`out/a.json`（模型按 cwd /workspace 上报）、`a.json`。
 *
 * 允许非 ASCII（课程评测等业务约定目录名含中文，如 `课程评测/课程名_时间戳/`），
 * 但必须排除可被用于越权或绕过的字符：
 * - 路径分隔符语义之外的控制字符（\u0000-\u001f、\u007f）
 * - Windows/Unix 下危险的字符：反斜杠、冒号、星号、问号、引号、尖括号、竖线
 * - 段级 `.` / `..`、空段、绝对路径开头
 * 容器侧 collector 另以 O_NOFOLLOW + O_DIRECTORY 逐段打开，硬链接与非普通文件也会被拒。
 */
export function outputPath(path: string): string {
	const stripped = path.replace(/^\/workspace\/out\/?/, "");
	// 模型常按 cwd（/workspace）上报 `out/...`，它在容器里就是 /workspace/out/...。
	// 只在没有 /workspace/out 前缀时归一化，避免把 /workspace/out/out/... 误读成根目录文件。
	const relative = stripped === path
		? stripped.replace(/^(?:\.\/)+/, "").replace(/^out\//, "")
		: stripped;
	if (!relative || relative.startsWith("/")) throw new Error("unsafe output path");
	if (/[\u0000-\u001f\u007f\\:*?"<>|]/.test(relative)) throw new Error("unsafe output path");
	const segments = relative.split("/");
	if (segments.some(part => !part || part === "." || part === "..")) throw new Error("unsafe output path");
	if (Buffer.byteLength(relative, "utf8") > 1024) throw new Error("unsafe output path");
	return relative;
}

/**
 * 运行时产物采集限额：与控制面 saveArtifact 的落库限额保持一致。
 * 单文件 64MiB、单任务合计 128MiB（2026-11-08 放宽，原 2MiB/10MiB 不足以容纳
 * 抽帧 zip 整包导出）。collector 内部字节数与本常量对应（67108864 / 134217728）。
 */
export const RUNTIME_OUTPUT_LIMITS = { singleFileBytes: 64 * 1024 * 1024, totalBytes: 128 * 1024 * 1024 } as const;

export async function collectOutputArtifacts(container: string, requested: readonly string[]): Promise<Map<string, Buffer>> {
	if (requested.length > 10) throw new Error("too many requested artifacts");
	const paths = [...new Set(requested.map(outputPath))];
	if (!paths.length) return new Map();
	// zip 整包 base64 后约放大 1.37 倍：128MiB 原始 → ~178MiB 文本，maxBuffer 给 200MiB 余量
	let stdout: string;
	try {
		({ stdout } = await execute(dockerBin(), ["exec", container, "/usr/bin/python3", "-I", "-c", collector, JSON.stringify(paths)], { encoding: "utf8", maxBuffer: 200 * 1024 * 1024, timeout: 120000 }));
	}
	catch (error) {
		// execFile 的默认消息会带上整段 docker 命令和 Python 源码；只保留最后一行 stderr 作为原因。
		const stderr = typeof (error as { stderr?: unknown }).stderr === "string" ? (error as { stderr: string }).stderr : "";
		const reason = stderr.trim().split("\n").filter(Boolean).pop()
			|| ((error as { killed?: unknown }).killed ? "docker exec timed out" : "docker exec failed");
		throw new Error(`artifact export failed for ${paths.join(", ")}: ${reason}`);
	}
	const files = JSON.parse(stdout) as { path: string; content: string }[];
	if (!Array.isArray(files) || files.length !== paths.length) throw new Error("invalid output snapshot");
	return new Map(files.map((file, index) => {
		if (file.path !== paths[index] || typeof file.content !== 'string') throw new Error("invalid output snapshot path");
		const content = Buffer.from(file.content, 'base64');
		if (content.length > RUNTIME_OUTPUT_LIMITS.singleFileBytes || content.length > RUNTIME_OUTPUT_LIMITS.totalBytes || content.toString('base64') !== file.content) throw new Error("invalid output snapshot content");
		return [file.path, content];
	}));
}
