/**
 * 拦截插件。MVP 给一次运行加的所有东西都写在这里，以 durable extension 的形式注入，
 * 因此不需要修改 pi 的任何源码。
 *
 * 用到两种机制：
 * - `wrapTool` 替换工具的 `execute`：用于 read/write/edit/bash 的路径约束。它能看到解析后的参数，
 *   能在工具真正碰到沙箱之前就拒绝。
 * - `hook(ToolTask, { beforeTool })` 按名字拦截：作为第二道防线，同时覆盖工作流没有选中的工具，
 *   这样 codemode 脚本也调不到它们。
 */
import type { Extension, JsonObject, PromptSection, ToolRegistration } from "@earendil-works/pi-durable";
import { defineExtension, defineTool, hook, section, ToolTask } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { outputPath } from "./output-artifacts.ts";

/** report_result 引用文件的单体上限：业务报告（如课程评测 unifiedReport）通常 10-30KB，
 *  2MiB 足够容纳全字段又能挡住异常膨胀；比产物限额 64MiB 紧得多。 */
const REPORT_DATAFILE_LIMIT_BYTES = 2 * 1024 * 1024;

// ─── 路径策略 ─────────────────────────────────────────────────────────────

/**
 * 归一化为容器内绝对路径，并折叠 `..`。
 *
 * 路径越出基准时返回 undefined：相对路径不允许爬到 `cwd` 之上，绝对路径不允许爬到 `/` 之上。
 * 这里逐段检查，而不是拼接后再归一化，所以 `../etc` 会被直接拒绝，而不是悄悄变成 `/etc`。
 */
export function normalizeContainerPath(input: string, cwd: string): string | undefined {
	const base = input.startsWith("/") ? "/" : cwd.replace(/\/+$/, "") || "/";
	const parts = input.startsWith("/") ? [] : base.split("/").filter((segment) => segment !== "");
	for (const segment of input.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return undefined;
			parts.pop();
			continue;
		}
		parts.push(segment);
	}
	return `/${parts.join("/")}`;
}

export function isUnder(path: string, prefix: string): boolean {
	const normalizedPrefix = prefix.replace(/\/+$/, "") || "/";
	if (normalizedPrefix === "/") return true;
	return path === normalizedPrefix || path.startsWith(`${normalizedPrefix}/`);
}

/**
 * 每个内置工具里表示文件路径的参数名。`bash` 是特例：它的命令字符串会被检查绝对路径与 `..` 穿越，
 * 这只是尽力而为的守卫，不是真正的边界——真正的边界是容器。
 */
const PATH_FIELDS: Record<string, readonly string[]> = {
	read: ["path"],
	write: ["path"],
	edit: ["path"],
};

/**
 * bash 命令里允许出现在白名单之外的字符设备。
 *
 * 这些是 shell 惯用写法（`2>/dev/null`、`>/dev/stderr`）的目标，断开沙箱也碰不到宿主机数据，
 * 若不单独放行，脚本会因为一条重定向整体被拒绝。
 */
const BENIGN_DEVICE_PATHS = new Set(["/dev/null", "/dev/zero", "/dev/stdout", "/dev/stderr", "/dev/tty"]);

function isBenignDevicePath(path: string): boolean {
	return BENIGN_DEVICE_PATHS.has(path) || path.startsWith("/dev/fd/");
}

/** 从 shell 命令里提取绝对路径，包含常见重定向之后的路径。 */
function absolutePathsIn(command: string): string[] {
	const found: string[] = [];
	for (const match of command.matchAll(/(?:^|[\s"'=<>|;&(])(\/[^\s"'|;&)<>]*)/g)) found.push(match[1]);
	return found;
}

/**
 * 提取路径前先剔除两类「看起来像绝对路径、其实是字符串片段」的内容，
 * 否则 `base + "/parse/sync"`、`curl "http://host/p"` 这类会整体被误拒：
 * - URL 字面量（含 http/https/ws 等带 scheme 的完整地址）；
 * - 紧跟在 `+` 之后的字符串字面量（URL 拼接的第一段）。
 * 这只是降低误报，不是安全边界；真正的隔离仍由容器负责。
 */
function scrubNonPathLiterals(command: string): string {
	return command
		.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`]+/gi, " ")
		.replace(/\+\s*(['"])\/[^'"]*\1/g, " ");
}

export type PathPolicy = {
	/** 本次运行可触碰的容器内绝对路径前缀。为空表示完全没有文件系统访问。 */
	readonly allowedPaths: readonly string[];
	readonly cwd: string;
};

/**
 * 把文件系统工具限制在 `allowedPaths` 之内。这是一个插件：它返回包装过的工具对象，
 * durable 本身不受影响。
 */
export function createPathGuard(policy: PathPolicy): Extension {
	const refusal = (path: string): string =>
		`Refused: ${path} is outside this workflow's allowed paths (${policy.allowedPaths.join(", ") || "none"}). ` +
		`Work only inside ${policy.cwd}.`;

	const guard = (tool: ToolRegistration): ToolRegistration => {
		const fields = PATH_FIELDS[tool.name];
		return {
			...tool,
			async execute(args, api, context) {
				if (fields !== undefined) {
					const record = args as unknown as Record<string, unknown>;
					for (const field of fields) {
						const raw = record[field];
						if (typeof raw !== "string") continue;
						const resolved = normalizeContainerPath(raw, policy.cwd);
						if (resolved === undefined || !policy.allowedPaths.some((prefix) => isUnder(resolved, prefix))) {
							return { output: [{ type: "text", text: refusal(raw) }], isError: true };
						}
					}
				}
				if (tool.name === "bash") {
					const record = args as unknown as { command?: unknown };
					const command = typeof record.command === "string" ? record.command : "";
					const outside = absolutePathsIn(scrubNonPathLiterals(command)).filter((path) => {
						const resolved = normalizeContainerPath(path, policy.cwd) ?? path;
						if (isBenignDevicePath(resolved)) return false;
						return !policy.allowedPaths.some((prefix) => isUnder(resolved, prefix));
					});
					if (outside.length > 0) {
						return {
							output: [{ type: "text", text: refusal(outside.join(", ")) }],
							isError: true,
						};
					}
				}
				return tool.execute(args, api, context);
			},
		};
	};

	// `wrapTool` 只按名字匹配；包装函数收到的是真正注册的那个工具对象。
	return defineExtension({
		name: "mvp.path-guard",
		wraps: ["read", "write", "edit", "bash"].map((name) => ({
			tool: name,
			wrap: guard,
		})),
	});
}

// ─── 读图守卫 ─────────────────────────────────────────────────────────────

/**
 * `read` 命中这些扩展名时，内容会作为多模态输入发给模型。
 * 纯文本模型收到图片时渠道直接返回 400（`... is not a multimodal model`），整次运行失败。
 */
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".ico", ".avif"]);

/**
 * 拦住 `read` 打开图片。技能里的脚本（OCR、图像检测）才是取图中信息的正规入口，
 * 模型自己「看一眼」在纯文本模型上只有失败一种结果，所以直接拒绝并指回去。
 */
export function createMediaGuard(modelId: string): Extension {
	const guard = (tool: ToolRegistration): ToolRegistration => ({
		...tool,
		async execute(args, api, context) {
			const record = args as unknown as { path?: unknown };
			const raw = typeof record.path === "string" ? record.path : "";
			const extension = raw.slice(raw.lastIndexOf(".")).toLowerCase();
			if (raw !== "" && IMAGE_EXTENSIONS.has(extension)) {
				return {
					output: [{
						type: "text",
						text: `Refused: ${raw} is an image and model ${modelId} does not accept image input; `
							+ "reading it fails the whole run. Get the content from the skill's OCR/extraction scripts "
							+ "(for example ocr_cli.py, extract_codes.py) and read their JSON output instead.",
					}],
					isError: true,
				};
			}
			return tool.execute(args, api, context);
		},
	});

	return defineExtension({
		name: "platform.media-guard",
		wraps: [{ tool: "read", wrap: guard }],
	});
}

// ─── 工具白名单 ───────────────────────────────────────────────────────────

/**
 * 拒绝工作流没有选中的一切工具。`wrapTool` 只能包装已存在的工具，所以白名单必须在 hook 上执行，
 * 因为 hook 能看到每一次调用，包括 codemode 发起的嵌套调用。
 *
 * 有两类始终放行，因为它们是运行自身的管道，而不是工作流主动选择的能力：
 * MCP 工具（工作流选的是 *server*，它的工具随之而来）和收尾用的 `report_result`。
 */
export function createToolAllowlist(allowed: readonly string[]): Extension {
	const permitted = new Set(allowed);
	return defineExtension({
		name: "mvp.tool-allowlist",
		hooks: [
			hook(ToolTask, {
				beforeTool: (call) => {
					if (permitted.has(call.name)) return undefined;
					if (call.name.startsWith("mcp__")) return undefined;
					if (call.name === "report_result") return undefined;
					return { block: `tool "${call.name}" is not enabled for this workflow` };
				},
			}),
		],
	});
}

// ─── 运行预算 ─────────────────────────────────────────────────────────────

/**
 * 限制模型轮次上限。单次运行也会一直循环到模型不再调用工具为止，所以无界循环是真实的成本风险。
 * 计数器放在每次运行的闭包里；extension 对象每次运行创建一次，这也是每次运行都重建 registry 的原因。
 */
export function createTurnBudget(maxTurns: number, admit?: (taskId: string) => boolean): Extension {
	let turns = 0;
	return defineExtension({
		name: "mvp.turn-budget",
		hooks: [
			hook(ToolTask, {
				beforeTool: (call, api) => {
					// report_result 是收尾动作，必须始终放行，否则预算耗尽后就无法正常结束。
					if (call.name === "report_result") return undefined;
					// 粗略近似：把每次工具调用当作预算必须覆盖的一次往返。
					if (admit ? admit(String(api.taskId)) : turns++ < maxTurns * 4) return undefined;
					return { block: `工具调用预算已用尽，请立即调用 report_result 汇总已有结果，不要再继续执行工具（预算约 ${maxTurns} 轮）` };
				},
			}),
		],
	});
}

// ─── 提示词段落 ───────────────────────────────────────────────────────────

/**
 * 收尾要求：无论工作流自己怎么写提示词，模型都必须以 report_result 结束。
 * 平台运行在缺少结构化结果时会直接判失败，所以这条要求属于运行管道，而不是工作流可选项。
 */
export const REPORT_COMPLETION_INSTRUCTION = [
	"收尾要求（必须遵守）：",
	"1. 任务已完成——用户请求的目标已经达到（已得到答案、已生成所需文件，或已确认无需继续操作）时，立即调用一次 report_result 作为最后一个动作，不要为了“再检查一下”继续调用工具。",
	"2. 任务受阻——缺少必要输入或权限、目标不存在、同一操作连续失败两次，或工具预算即将用尽时，也立即调用 report_result，在 findings 中说明阻塞原因和已完成部分；不要反复重试或空转。",
	"3. 本任务是一次性执行，无法与用户继续对话：不要以提问、请求确认或等待补充信息结束；信息不足时按现有信息尽力完成，并在 summary 中说明假设与缺口。",
	"4. 到达上述任一条件就必须收尾；不要用普通文本直接结束，未调用 report_result 的运行会被判为失败。",
    "5. 参数：summary 用一段话概述做了什么；findings 逐条列出发现、结果或阻塞原因；artifacts 只列实际创建或修改的文件路径，且相对于 /workspace/out（没有就传空数组）；data 为可选的业务结果对象，若工作流要求上报结构化业务结果（如评测报告），把完整 JSON 对象直接写入 data 的对应子字段（不要序列化成字符串）。",
].join("\n");

/** 把收尾要求追加到工作流提示词末尾；工作流未写提示词时也能得到完整指引。 */
export function withReportInstruction(systemPrompt: string): string {
	const trimmed = systemPrompt.trim();
	return trimmed === "" ? REPORT_COMPLETION_INSTRUCTION : `${trimmed}\n\n${REPORT_COMPLETION_INSTRUCTION}`;
}

/**
 * 声明可用的 skill：只给名字、描述与目录路径，**不内联正文**。
 *
 * 这是 Agent Skills 规范的分层加载：目录已只读挂进容器，模型需要时用 `read` 打开
 * `/skills/<name>/SKILL.md` 即可，正文不必占用上下文。路径必须写明，否则模型会按
 * `scripts/xxx.sh` 这类相对路径去找然后失败。
 */
export function createSkillsSection(
	skills: readonly { name: string; description: string }[],
	mountRoot = "/skills",
): Extension {
	const render: PromptSection["render"] = () => {
		if (skills.length === 0) return undefined;
		const blocks = skills.map(
			(skill) =>
				`- **${skill.name}** — ${skill.description}\n` +
				`  目录：\`${mountRoot}/${skill.name}/\`（只读）。需要时用 read 打开 ` +
				`\`${mountRoot}/${skill.name}/SKILL.md\`，其中的脚本用绝对路径调用，` +
				`例如 \`sh ${mountRoot}/${skill.name}/scripts/<脚本>\`。`,
		);
		return `下列 skill 在需要时再打开，不要凭名字猜测内容。\n\n${blocks.join("\n")}`;
	};
	return defineExtension({ name: "mvp.skills", sections: [section("skills", render)] });
}

// ─── 沙箱事实 ─────────────────────────────────────────────────────────────

/**
 * 告诉模型它在哪儿、每个目录能做什么。
 *
 * 容器根文件系统只读；平台运行只额外挂载 `/workspace/out` 为可写，
 * 本地运行则整个 `/workspace` 都是可写 tmpfs。这里按实际挂载描述权限，
 * 避免模型把产物写到只读的 `/workspace` 根下。
 */
export function createSandboxSection(
	workspace: string,
	allowedPaths: readonly string[],
	options: { workspaceWritable?: boolean, outputExportEnabled?: boolean } = {},
): Extension {
	const workspaceWritable = options.workspaceWritable === true;
	const outputExportEnabled = options.outputExportEnabled === true;
	const cwd = workspace.replace(/\/+$/, "") || "/";
	const paths = [...new Set(allowedPaths.map(path => path.replace(/\/+$/, "") || "/"))];
	const outPath = `${cwd}/out`;
	const permissionOf = (path: string): string => {
		if (path === outPath) {
			return outputExportEnabled
				? "可写输出目录；需要交付或导出的文件必须写在这里，report_result.artifacts 只接受这里的相对路径"
				: "可写输出目录；本次运行未开启产物导出，写入这里的文件不会上传";
		}
		if (path === "/inputs") return "只读任务输入（平台提供的文件）";
		if (path === "/skills" || path.startsWith("/skills/")) return "只读技能目录（SKILL.md 与脚本）";
		if (path === cwd) return workspaceWritable ? "可读写工作目录（cwd）" : "只读工作目录（cwd，容器根文件系统只读）";
		if (path.startsWith(`${cwd}/`)) return workspaceWritable ? "可读写（位于可写工作目录内）" : "只读（容器根文件系统只读）";
		return "只读（权限由容器挂载决定）";
	};
	return defineExtension({
		name: "mvp.sandbox",
		sections: [
			section(
				"sandbox",
				() => {
					const lines = [
						`工作目录（cwd）：${cwd}`,
						"可访问路径及权限：",
						`- ${cwd}：${permissionOf(cwd)}`,
						...paths.filter(path => path !== cwd).map(path => `- ${path}：${permissionOf(path)}`),
					];
					if (!workspaceWritable && !paths.includes(outPath)) {
						lines.push("注意：本次运行没有可写目录，不要尝试创建或修改文件。");
					} else if (!workspaceWritable) {
						lines.push(`注意：只有 ${outPath} 可写；写入其他路径会被拒绝。`);
					}
					lines.push("允许访问的路径之外一律拒绝；不要尝试访问宿主机、外网或未授权数据。");
					return lines.join("\n");
				},
				{ tag: false },
			),
		],
	});
}

// ─── 结果上报 ─────────────────────────────────────────────────────────────

/**
 * 收尾工具，模型把它作为最后一个动作调用，于是运行结束时不再多发一次模型请求（`terminate: true`）。
 * 它的 `structuredOutput` 会成为 MCP 调用的 `structuredContent`。
 *
 * `data` 与 `dataFile` 二选一：
 * - `data`：直接写 JSON 对象（小结果）。适合参数体本身不大的收尾。
 * - `dataFile`：引用 `/workspace/out` 下的业务报告 JSON 文件路径，由 runner 侧的
 *   `loadFile` 回调读文件、解析后注入 `data`。适合大体量报告（如课程评测
 *   unifiedReport）：模型分段落盘后只传一个路径，最终轮的 decode 体量从
 *   15-20k token 降到约百 token，避免"一次性吐全量报告"撞上单轮 TTFT 长尾。
 *   同时给了 `data` 又给了 `dataFile` 时拒绝（isError），强制二选一。
 */
export function createReportTool(
	options: {
		/** 按 dataFile 相对路径读取文件内容；不传则 dataFile 不可用（报错提示改用 data）。 */
		loadFile?: (relativePath: string) => Promise<string | undefined>;
	} = {},
): Extension {
	const loadFile = options.loadFile;
	const report = defineTool({
		// 工具名与参数名保持英文：它们是代码契约，白名单与结果解析都按名字匹配。
		name: "report_result",
		description:
			"返回本次工作流的最终结果。请把它作为最后一个动作，且只调用一次，带上已完成的工作内容。",
		parameters: Type.Object({
			summary: Type.String({ description: "一段话概述做了什么或发现了什么。" }),
			findings: Type.Array(Type.String(), { description: "具体发现，一条一项。" }),
			artifacts: Type.Array(Type.String(), { description: "创建或修改的文件路径，相对于输出目录 /workspace/out（例如 case01/draft.json）；没有则传空数组。" }),
			// 平台级通用通道：业务工作流可以在这里回传任意结构化结果对象，运行管道原样透传。
			// 不限定形状（Type.Any）因为它由各业务自定义；模型直接写嵌套 JSON，不要序列化成字符串。
			data: Type.Optional(
				Type.Any({
					description:
					"可选：本次工作流的业务结构化结果，直接以 JSON 对象形式填写（不要转成字符串）。没有则省略。",
				}),
			),
			// 大体量报告走文件引用：runner 读文件解析成 data 注入，避免单轮巨型 decode。
			// 路径为 /workspace/out 下的相对路径；与 data 互斥，同时填写会被拒绝。
			dataFile: Type.Optional(
				Type.String({
					description:
					"可选：业务报告 JSON 文件路径（/workspace/out 下的相对路径）。报告体量大时用它代替 data：文件由评分脚本生成并校验，runner 读取后作为 data 注入。与 data 互斥。",
				}),
			),
		}),
		structuredOutputSchema: Type.Object({
			summary: Type.String(),
			findings: Type.Array(Type.String()),
			artifacts: Type.Array(Type.String()),
			data: Type.Optional(Type.Any()),
		}),
		replay: "safe",
		async execute(args) {
			// data 与 dataFile 互斥：双源会给下游归一化（如 teaching-agent 的 coerceUnifiedReport）
			// 带来歧义。只允许一种来源，且 dataFile 缺少注入通道时也是明确的错误而不是静默丢弃。
			const hasData = "data" in args && args.data !== undefined && args.data !== null;
			const rawFile = "dataFile" in args ? (args as { dataFile?: unknown }).dataFile : undefined;
			if (hasData && typeof rawFile === "string" && rawFile.trim() !== "") {
				return {
					output: [{ type: "text", text: "data 与 dataFile 只能二选一，同时填写被拒绝。请只保留其中一个（报告体量大时用 dataFile）。" }],
					isError: true,
				};
			}
			let data = hasData ? args.data : undefined;
			if (typeof rawFile === "string" && rawFile.trim() !== "") {
				const relativePath = rawFile.trim();
				if (loadFile === undefined) {
					return {
						output: [{ type: "text", text: "本次运行不支持 dataFile 引用（未接入文件注入通道），请把报告内容直接写入 data。" }],
						isError: true,
					};
				}
				// 路径安全性在读取前先校验：outputPath 抛错即拒绝（拒绝 /workspace/out 之外、
				// 穿越段、控制字符等），避免把 loadFile 当成任意读通道。
				let safePath: string;
				try {
					safePath = outputPath(relativePath);
				} catch (error) {
					return {
						output: [{ type: "text", text: `dataFile 路径不合法（必须是 /workspace/out 下的相对路径）：${error instanceof Error ? error.message : String(error)}` }],
						isError: true,
					};
				}
				let content: string | undefined;
				try {
					content = await loadFile(safePath);
				} catch (error) {
					return {
						output: [{ type: "text", text: `dataFile 读取失败（${safePath}）：${error instanceof Error ? error.message : String(error)}` }],
						isError: true,
					};
				}
				if (content === undefined || content.trim() === "") {
					return {
						output: [{ type: "text", text: `dataFile 指向的文件不存在或为空（${safePath}）。请先生成报告文件，或改用 data 直接填写。` }],
						isError: true,
					};
				}
				if (Buffer.byteLength(content, "utf8") > REPORT_DATAFILE_LIMIT_BYTES) {
					return {
						output: [{ type: "text", text: `dataFile 文件超过 2MiB 上限（${safePath}）。报告应远小于此，请检查内容是否异常膨胀。` }],
						isError: true,
					};
				}
				// 文件内容必须是合法 JSON 且为对象：解析失败把原因还给模型，
				// 由脚本/模型修正后重试（replay: safe 保证重放安全）。
				try {
					const parsed = JSON.parse(content) as unknown;
					if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
						return {
							output: [{ type: "text", text: `dataFile 内容必须是 JSON 对象（${safePath}），当前解析结果不是对象。` }],
							isError: true,
						};
					}
					data = parsed;
				} catch (error) {
					return {
						output: [{ type: "text", text: `dataFile 内容不是合法 JSON（${safePath}）：${error instanceof Error ? error.message : String(error)}。请用生成脚本重新产出报告文件。` }],
						isError: true,
					};
				}
			}
			const value = {
				summary: args.summary,
				findings: args.findings,
				artifacts: args.artifacts,
				// 透传业务结果对象；未传时省略字段而不是写 undefined，避免 JSON.stringify 丢键后形状不稳定。
				...(data !== undefined ? { data } : {}),
			};
			// 文本形式就是机器可读的结果：durable 把 `structuredOutput` 存在 task 记录上而不是转录本里，
			// 所以调用方读的是这段 JSON。
			return {
				output: [{ type: "text", text: JSON.stringify(value) }],
				structuredOutput: value as unknown as JsonObject,
				control: { terminate: true },
			};
		},
	});
	return defineExtension({ name: "mvp.report", tools: [report] });
}
