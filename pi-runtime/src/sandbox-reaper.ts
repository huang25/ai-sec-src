import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { PlatformClient, RuntimeJob } from "./platform-client.ts";
import { dockerBin } from "./docker-bin.ts";

const execute = promisify(execFile);

export async function reapExpiredSandboxes(platform: PlatformClient): Promise<number> {
	const { stdout } = await execute(dockerBin(), ["ps", "--all", "--filter", "label=pi-runtime.managed=true", "--format", "{{.ID}}"], { timeout: 10000 });
	const ids = stdout.trim().split(/\s+/).filter(Boolean).slice(0, 500);
	if (!ids.length) return 0;
	const inspection = await execute(dockerBin(), ["inspect", "--format", "{{.Id}} {{json .Config.Labels}}", ...ids], { timeout: 10000, maxBuffer: 2 * 1024 * 1024 });
	let removed = 0;
	for (const row of inspection.stdout.trim().split("\n")) {
		const separator = row.indexOf(" ");
		const id = row.slice(0, separator);
		const labels = JSON.parse(row.slice(separator + 1));
		const runId = labels["pi-runtime.task-id"];
		const executionId = labels["pi-runtime.execution-id"];
		if (!/^[a-f0-9-]{36}$/.test(runId ?? "") || !/^[a-f0-9-]{36}$/.test(executionId ?? "")) continue;
		try {
			const job = { runId, userId: Number(labels["pi-runtime.user-id"]), tenantId: labels["pi-runtime.tenant-id"] || null } as RuntimeJob;
			const policy = await platform.request<{ removable: boolean }>(job, "cleanup-policy", { execution_id: executionId });
				if (policy.removable) {
				await execute(dockerBin(), ["rm", "--force", "--volumes", id], { timeout: 30000 });
				removed++;
			}
		} catch {
			continue;
		}
	}
	return removed;
}
