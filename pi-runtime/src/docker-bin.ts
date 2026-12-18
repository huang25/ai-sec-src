/**
 * docker 可执行文件解析（本地联调设备差异兼容层）。
 *
 * 优先级：
 *   1. PI_RUNTIME_DOCKER_BIN —— .env 里配置的绝对路径（与设备无关的推荐方式）；
 *   2. "docker" —— 回退到 PATH 查找（容器内/已装 Docker 的开发者机器）。
 *
 * 为什么需要它：Windows 本地联调常无 Docker Desktop，只放了一个 docker CLI
 * 静态包在任意目录；把该目录塞进系统 PATH 的做法受终端宿主继承、重启时机等
 * 影响（新开标签页可能读不到更新后的 PATH）。允许在 .env 里直接给出可执行
 * 文件绝对路径，spawn/execFile 用绝对路径调用则完全不依赖 PATH。
 */

let resolved: string | undefined

/** 解析后的 docker 可执行文件：优先 PI_RUNTIME_DOCKER_BIN，否则 "docker"。 */
export function dockerBin(): string {
	if (resolved === undefined) {
		const configured = process.env.PI_RUNTIME_DOCKER_BIN
		resolved = typeof configured === "string" && configured.trim() !== "" ? configured.trim() : "docker"
	}
	return resolved
}
