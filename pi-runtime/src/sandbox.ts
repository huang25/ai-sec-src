/**
 * 沙箱编排：每次运行一个容器，在 Harness 打开之前创建，在运行结束后销毁。
 * 容器就是隔离边界；pi 自身不提供任何隔离。
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import type { WorkflowConfig } from "./config.ts";
import { dockerBin } from "./docker-bin.ts";

const exec = promisify(execFile);

function provision(container: string, command: string[], content: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = execFile(dockerBin(), ["exec", "--interactive", "--user", "0", container, ...command],
            { timeout: 30000 }, error => error ? reject(error) : resolve());
        child.stdin?.on("error", reject);
        child.stdin?.end(content);
    });
}

export type Sandbox = {
    readonly container: string;
    readonly workspace: string;
    destroy(): Promise<void>;
};

const CONTAINER_PREFIX = "pi-runtime-run";

/**
 * 启动一个加固过的临时容器。
 *
 * 参数比镜像更重要：`--read-only` 配一个可写的 tmpfs 工作区，才让「重置 = 销毁容器」这件事可信。
 * 各参数实测效果见 docs/07。
 */
/** skill 在容器里的挂载根。每个 skill 挂到 `/skills/<name>`。 */
export const SKILLS_MOUNT_ROOT = "/skills";

/** 平台下发的技能内容：正文 + 附带文件，直接写进 /skills/<code>。文件按字节下发，允许二进制。 */
export type PlatformSkill = {
    readonly code: string;
    readonly content: string;
    readonly files: readonly { path: string; content: Buffer }[];
};

export async function startSandbox(workflow: WorkflowConfig, runId: string, platform: {
    files: readonly { name: string; content: Uint8Array }[];
    skills?: readonly PlatformSkill[];
    /** 由 MCP / 技能的出网名单决定：true 表示容器允许出网 */
    allowEgress?: boolean;
    /** 是否有 stdio MCP 要在容器内起进程；false 时不挂 /mcp（远程 MCP 由控制面代理，也用不到） */
    stdioMcp?: boolean;
    taskId?: string;
    executionId?: string;
    userId?: number;
    tenantId?: string | null;
    recovery?: boolean;
}): Promise<Sandbox> {
    const container = `${CONTAINER_PREFIX}-${runId}`.replace(/[^a-zA-Z0-9_.-]/g, "");
    const workspace = "/workspace";
    if ((workflow.mounts?.length ?? 0) > 0 || platform.files.length > 200
        || new Set(platform.files.map(file => file.name)).size !== platform.files.length
        || platform.files.reduce((sum, file) => sum + file.content.length, 0) > 200 * 1024 * 1024
        || platform.files.some(file => file.name.length > 400 || !/^[a-zA-Z0-9_.\/-]+$/.test(file.name)
            || file.name.split('/').some(part => !part || part === '.' || part === '..') || file.content.length > 200 * 1024 * 1024)) {
        throw new Error("invalid task resource snapshot");
    }

    if (platform.recovery) {
        const existing = await exec(dockerBin(), ["inspect", container], { timeout: 10000 }).catch(() => undefined);
        if (existing) {
            const record = JSON.parse(existing.stdout)[0];
            const labels = record.Config.Labels ?? {};
            if (labels['pi-runtime.task-id'] !== platform.taskId
                || labels['pi-runtime.user-id'] !== String(platform.userId ?? '')
                || labels['pi-runtime.tenant-id'] !== (platform.tenantId ?? '')) throw new Error('sandbox recovery identity mismatch');
            if (record.State.Running) return { container, workspace, async destroy() {
                await exec(dockerBin(), ["rm", "--force", "--volumes", container], { timeout: 60000 });
            } };
            // tmpfs inputs disappear on a daemon/host restart: rebuild from the
            // frozen snapshots, preserving named output volumes.
            await exec(dockerBin(), ["rm", "--force", container], { timeout: 60000 });
        }
    }
    const outputVolume = `pi-recovery-out-${createHash('sha256').update(runId).digest('hex').slice(0, 40)}`;
    const jobsVolume = `pi-recovery-jobs-${createHash('sha256').update(runId).digest('hex').slice(0, 40)}`;
    if (platform.recovery) {
        for (const volume of [outputVolume, jobsVolume]) {
        await exec(dockerBin(), ['volume', 'create', '--label', 'pi-runtime.recovery=true',
            '--label', `pi-runtime.task-id=${platform.taskId ?? runId}`, volume]);
        await exec(dockerBin(), ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
            '--security-opt', 'no-new-privileges', '--user', '0', '--memory', '32m', '--pids-limit', '16',
            '--mount', `type=volume,src=${volume},dst=/output,volume-nocopy`,
            workflow.sandbox.image, 'chmod', volume === jobsVolume ? '0700' : '0777', '/output'], { timeout: 30000 });
        const minimumMb = Number(process.env.PI_RUNTIME_RECOVERY_MIN_FREE_MB ?? 512);
        if (!Number.isSafeInteger(minimumMb) || minimumMb < 1 || minimumMb > 16777216) throw new Error('invalid recovery storage minimum');
        const free = await exec(dockerBin(), ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
            '--security-opt', 'no-new-privileges', '--user', '0', '--memory', '32m', '--pids-limit', '16',
            '--mount', `type=volume,src=${volume},dst=/output,readonly`, workflow.sandbox.image,
            'python3', '-c', "import os; s=os.statvfs('/output'); print(s.f_bavail*s.f_frsize)"], { timeout: 30000 });
        if (Number(free.stdout.trim()) < minimumMb * 1024 * 1024)
            throw Object.assign(new Error('沙箱恢复卷可用空间不足，请管理员处理'), { code: 'RECOVERY_STORAGE_FULL' });
        }
    }
    const args = [
        "run",
        "--detach",
        ...(platform.recovery ? [] : ["--rm"]),
        "--name",
        container,
        "--label", "pi-runtime.managed=true",
        ...(platform.recovery ? ["--label", "pi-runtime.recovery=true"] : []),
        "--label", `pi-runtime.task-id=${platform.taskId ?? ""}`,
        "--label", `pi-runtime.execution-id=${platform.executionId ?? ""}`,
        "--label", `pi-runtime.user-id=${platform.userId ?? ""}`,
        "--label", `pi-runtime.tenant-id=${platform.tenantId ?? ""}`,
        "--read-only",
        "--cap-drop",
        "ALL",
        // Only the root job supervisor may drop its child to the model UID.
        ...(platform.recovery ? ['--cap-add', 'SETUID', '--cap-add', 'SETGID', '--cap-add', 'KILL'] : []),
        "--security-opt",
        "no-new-privileges",
        "--network",
        // 出网由 MCP / 技能的名单决定：任一非空即打开，否则完全断网。
        // 注意打开后模型的 bash 也一并能出网，这是同一 netns 的必然结果。
        platform.allowEgress === true ? "bridge" : "none",
        "--pids-limit",
        "128",
        "--memory",
        `${workflow.sandbox.memoryMb}m`,
        "--memory-swap",
        `${workflow.sandbox.memoryMb}m`,
        "--cpus",
        String(workflow.sandbox.cpus),
        "--user", "65534:65534",
        "--tmpfs", "/inputs:rw,size=256m,noexec,nosuid,nodev,mode=0755",
        "--tmpfs", "/skills:rw,size=8m,nosuid,nodev,mode=0755",
        // stdio MCP 的工作目录：只有真的要在容器内起 MCP 进程时才挂。
        // 直接以 uid=10001、mode 0750 挂载，模型（65534）连目录都进不去，
        // 也就读不到 MCP 进程 /proc/<pid>/environ 里的明文凭据。
        // 不在容器内 chown：容器用 --cap-drop ALL，root 同样没有 CAP_CHOWN / CAP_FOWNER，
        // chown 会报 "Operation not permitted"。tmpfs 的 uid/gid 由宿主 daemon 生效，不受容器能力限制。
        ...(platform.stdioMcp === true ? [
            "--tmpfs", "/mcp:rw,size=128m,nosuid,nodev,uid=10001,gid=10001,mode=0750",
        ] : []),
        ...(platform.recovery
            ? ['--mount', `type=volume,src=${outputVolume},dst=/workspace/out,volume-nocopy`,
                '--mount', `type=volume,src=${jobsVolume},dst=/jobs,volume-nocopy`]
            : ["--tmpfs", "/workspace/out:rw,size=256m,nosuid,nodev,uid=65534,gid=65534,mode=0700"]),
        "--tmpfs",
        "/tmp:rw,size=64m",
        "--workdir",
        workspace,
        workflow.sandbox.image,
        "sleep",
        platform.recovery ? "infinity" : String(workflow.sandbox.timeoutSec + 120),
    ];
    await exec(dockerBin(), args, { timeout: 120_000 });
    try {
        for (const file of platform.files) {
            await exec(dockerBin(), ["exec", "--user", "0", container, "mkdir", "-p", `/inputs/${dirname(file.name)}`]);
            await provision(container, ["sh", "-c", 'cat > "$1"', "provision", `/inputs/${file.name}`], file.content);
        }
        // 平台运行的技能来自控制面下发的内容，不再依赖运行时本地目录；
        // code 与文件路径都在写入前校验，避免路径穿越。
        for (const skill of platform.skills ?? []) {
            if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,79}$/.test(skill.code)) throw new Error("unsupported platform skill name");
            const root = `${SKILLS_MOUNT_ROOT}/${skill.code}`;
            await exec(dockerBin(), ["exec", "--user", "0", container, "mkdir", "-p", root]);
            await provision(container, ["sh", "-c", 'cat > "$1"', "provision", `${root}/SKILL.md`], Buffer.from(skill.content, "utf8"));
            for (const file of skill.files) {
                if (!file.path || file.path.startsWith("/") || file.path.includes("\\")
                    || file.path.split("/").some(part => part === "" || part === "." || part === "..")) {
                    throw new Error("invalid platform skill file path");
                }
                const target = `${root}/${file.path}`;
                await exec(dockerBin(), ["exec", "--user", "0", container, "mkdir", "-p", dirname(target)]);
                await provision(container, ["sh", "-c", 'cat > "$1"', "provision", target], file.content);
            }
        }
        // /mcp 归 MCP 进程独占（属主与权限由上面的 tmpfs 挂载参数给定）：模型读不到，
        // 也就拿不到 env 里的明文凭据。容器 --cap-drop ALL，容器内 root 没有 CAP_CHOWN，
        // 所以这里不再 chown/chmod；/inputs 与 /skills 由 root 创建，root 即属主，chmod 合法。
        await exec(dockerBin(), ["exec", "--user", "0", container, "chmod", "-R", "a-w", "/inputs", "/skills"]);
    } catch (error) {
        await exec(dockerBin(), ["rm", "--force", "--volumes", container]).catch(() => {});
        throw error;
    }
    return {
        container,
        workspace,
        async destroy() {
            try {
                await exec(dockerBin(), ["rm", "--force", "--volumes", container], { timeout: 60_000 });
            } catch {
                // 已经不存在了；destroy 是幂等的。
            }
        },
    };
}

/** Docker CLI 与可用 daemon 都在时为真。 */
export async function dockerAvailable(): Promise<boolean> {
    try {
        await exec(dockerBin(), ["info", "--format", "{{.ServerVersion}}"]);
        return true;
    } catch {
        return false;
    }
}

/** 镜像缺失时创建它：alpine 加上内置工具需要的那几个命令。 */
export async function ensureImage(image: string, allowBuild = true): Promise<{ built: boolean }> {
    try {
        await exec(dockerBin(), ["image", "inspect", image], { timeout: 30_000 });
        return { built: false };
    } catch {
        if (!allowBuild) throw new Error("approved sandbox image is unavailable; preload it before starting workers");
        // 落到构建流程。
    }
    const dockerfile = fileURLToPath(new URL("../sandbox.Dockerfile", import.meta.url));
    const context = fileURLToPath(new URL("..", import.meta.url));
    await exec(dockerBin(), ["build", "--file", dockerfile, "--tag", image, context], {
        timeout: 600_000,
        env: { ...process.env, DOCKER_BUILDKIT: "0" },
    });
    return { built: true };
}
