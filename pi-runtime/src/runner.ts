/**
 * 一次平台工作流运行：按控制面下发的定义装配 agent、拉起沙箱、跑完一次 durable 会话，返回结构化结果。
 *
 * 所有与工作流相关的东西都以 durable extension 的形式注入；pi 的源码不受影响。
 * 工作流定义、技能内容、工具清单与模型授权全部来自控制面，运行时不读取本地配置目录。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { isModelQuotaError, openRunSession } from "./recovery-session.ts";
import { checkPendingShellJobs, createRecoverableShell } from "./recovery-tools.ts";
import { collectOutputArtifacts } from "./output-artifacts.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { loadModels, taskGatewayProvider } from "./models-config.ts";
import { createRegistry, defineExtension, defineTool, GenerationTask, ToolTask, Harness, hook, watchEvents, type HarnessSettings } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { DockerExecutionEnv } from "./docker-env.ts";
import { acceptsImageInput, effectivePaths, type WorkflowConfig } from "./config.ts";
import { StdioMcpClient } from "./mcp-stdio.ts";
import {
    createMediaGuard,
    createPathGuard,
    createReportTool,
    createSandboxSection,
    createSkillsSection,
    withReportInstruction,
    createToolAllowlist,
    createTurnBudget,
} from "./plugins.ts";
import { dockerAvailable, ensureImage, SKILLS_MOUNT_ROOT, startSandbox, type Sandbox } from "./sandbox.ts";
import { createLogger, fmtDuration, type Logger } from "./logger.ts";

/**
 * 控制面工具代理的返回形状：`{ text, structured, isError }`。
 * 早期这里按 `{ content }` 取值，字段对不上时拿到 undefined，
 * 再被当作 text 交给模型，最终在下游 `text.length` 处炸成
 * "Cannot read properties of undefined (reading 'length')"。
 */
export type PlatformToolCallResult = {
    readonly text?: unknown;
    readonly structured?: unknown;
    readonly isError?: boolean;
    /** 兼容旧实现的字段名 */
    readonly content?: unknown;
};

/** 工具结果转成模型可读文本：保证永远是字符串，绝不把 undefined 往下传。 */
function platformToolText(result: PlatformToolCallResult): string {
    const text = typeof result.text === "string" ? result.text : "";
    if (text.trim() !== "") return text;
    const fallback = result.structured !== undefined ? result.structured : result.content;
    if (fallback === undefined || fallback === null) return "(工具没有返回内容)";
    if (typeof fallback === "string") return fallback;
    try {
        return JSON.stringify(fallback) ?? String(fallback);
    } catch {
        return String(fallback);
    }
}

/**
 * 运行记录要在每次工具调用上看到入参与结果。pi 已在 Harness 层把输出 bounded 到
 * 2000 行 / 50 KiB，并把截断提示写进 diagnostics；这里只做「事件载体」的体积控制，
 * 超限时显式标记，避免控制面脱敏器再无声切一刀。
 */
const EVENT_TEXT_LIMIT = 8000
const EVENT_ARG_TEXT_LIMIT = 2000

function clipEventText(value: string, limit = EVENT_TEXT_LIMIT): { text: string, clipped: boolean } {
    if (value.length <= limit) return { text: value, clipped: false }
    return { text: `${value.slice(0, limit)}…[已截断 ${value.length - limit} 字符]`, clipped: true }
}

/** 事件去重比较用：忽略空白，避免流式输出与回放消息因排版差异被当成两条。 */
function normalizeEventText(text: string): string {
    return text.replace(/\s+/g, "").trim()
}

/** 保留入参结构（控制面按字段名脱敏），只裁剪超长字符串值。 */
function boundedArgs(value: unknown): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return { value: value ?? null }
    const result: Record<string, unknown> = {}
    for (const [name, item] of Object.entries(value as Record<string, unknown>).slice(0, 50))
        result[name] = typeof item === 'string' ? clipEventText(item, EVENT_ARG_TEXT_LIMIT).text : item
    return result
}

type DiagnosticView = { severity: string, code?: string, message: string }

type ToolOutcomeView = {
    isError: boolean
    output: string
    outputClipped: boolean
    truncated: boolean
    diagnostics: DiagnosticView[]
    durationMs?: number
    code?: string
    error?: { code: string, category: string, message: string }
}

function diagnosticViews(value: unknown): DiagnosticView[] {
    if (!Array.isArray(value)) return []
    return value.map((item) => {
        const record = (item ?? {}) as Record<string, unknown>
        return {
            severity: typeof record.severity === 'string' ? record.severity : 'info',
            message: typeof record.message === 'string' ? record.message : '',
            ...(typeof record.code === 'string' ? { code: record.code } : {}),
        }
    })
}

/**
 * 从 tool_execution_end 还原工具结果：正文在 entry.model[0].content[]，
 * 结构化错误在 entry.data.diagnostics（不受输出窗口截断影响），耗时在 entry.model[0].durationMs。
 * 工具任务 faulted/orphaned 时 entry 缺席，退到嵌套调用结果 result。
 */
function toolOutcome(entry: unknown, nested: unknown): ToolOutcomeView {
    const record = (entry ?? {}) as {
        model?: readonly {
            isError?: boolean
            durationMs?: number
            content?: readonly { type?: string, text?: string }[]
            details?: { truncation?: { truncated?: boolean } }
        }[]
        data?: { diagnostics?: unknown }
    }
    const message = record.model?.[0]
    const nestedResult = (nested ?? {}) as {
        isError?: boolean
        durationMs?: number
        diagnostics?: unknown
        structuredOutput?: unknown
    }
    let diagnostics = diagnosticViews(record.data?.diagnostics)
    if (diagnostics.length === 0) diagnostics = diagnosticViews(nestedResult.diagnostics)
    let rawOutput = (message?.content ?? [])
        .filter(block => block.type === 'text')
        .map(block => block.text ?? '')
        .join('')
    if (rawOutput === '' && nestedResult.structuredOutput !== undefined) {
        const structured = nestedResult.structuredOutput
        rawOutput = typeof structured === 'string' ? structured : JSON.stringify(structured) ?? ''
    }
    const clipped = clipEventText(rawOutput)
    const errorDiagnostics = diagnostics.filter(item => item.severity === 'error')
    const isError = message?.isError === true || nestedResult.isError === true || errorDiagnostics.length > 0
    const truncated = diagnostics.some(item => item.code === 'truncated' || item.code === 'full_output')
        || message?.details?.truncation?.truncated === true
    const code = errorDiagnostics.find(item => item.code)?.code
        ?? (truncated ? 'truncated' : undefined)
    const error = isError ? {
        code: code ?? 'TOOL_ERROR',
        category: 'tool',
        message: errorDiagnostics.map(item => item.message).filter(Boolean).join('\n') || clipped.text,
    } : undefined
    const durationMs = message?.durationMs ?? nestedResult.durationMs
    return {
        isError,
        output: clipped.text,
        outputClipped: clipped.clipped,
        truncated,
        diagnostics,
        ...(typeof durationMs === 'number' ? { durationMs } : {}),
        ...(code !== undefined ? { code } : {}),
        ...(error !== undefined ? { error } : {}),
    }
}

export type RunRequest = {
    readonly workflow: string;
    readonly task: string;
    /** 平台调用方传入的幂等键。 */
    readonly requestId?: string;
    /** Opt-in until platform leases, persistent volumes and manual resume are wired together. */
    readonly recovery?: { readonly stateRoot: string; readonly budget?: Record<string, unknown> | null };
    /** 已绑定 runId / executionId 的运行日志；缺省时退化为 module 级 logger（integration 直跑场景）。 */
    readonly log?: Logger;
    readonly platform: {
        readonly userId: number;
        readonly tenantId: string | null;
        readonly workflowVersion: number;
        readonly executionId?: string;
        readonly model: { readonly provider: string; readonly modelId: string };
        readonly workflow: WorkflowConfig;
        readonly onEvent?: (type: string, payload: Record<string, unknown>, eventKey: string) => Promise<void>;
        readonly signal?: AbortSignal;
        readonly files?: readonly { name: string; content: Uint8Array }[];
        readonly allowOutputExport?: boolean;
        readonly saveArtifact?: (path: string, content: Uint8Array) => Promise<void>;
        readonly authorizeModel?: () => Promise<void | { apiKey?: string }>;
        /**
         * 平台下发的动态能力：MCP 工具与外部系统动作。
         * 运行时只用名字与 schema，真正的调用经 callTool 回到控制面执行——
         * 服务地址与凭据从不进入运行时进程。
         */
        readonly loadTools?: () => Promise<{
            readonly tools: readonly {
                name: string;
                description: string;
                inputSchema: Record<string, unknown>;
                kind: string;
                system: string;
                target: string;
                requiresApproval: boolean;
            }[];
            readonly skills: readonly {
                code: string;
                description: string;
                content: string;
                /** 文件内容为 base64，运行时解码后写入 /skills/<code>/ */
                files: readonly { path: string; content: string }[];
                /** 非空表示该技能需要出网 */
                egressAllowlist?: readonly string[];
            }[];
            /** stdio 型 MCP：工具由运行时本地发现，连接参数只到这里 */
            readonly stdioServers?: readonly {
                server: string;
                command: string;
                args: readonly string[];
                env: Readonly<Record<string, string>>;
                cwd: string;
                allowedTools: readonly string[];
                /** 非空表示该 stdio MCP 需要出网 */
                egressAllowlist: readonly string[];
                timeoutSec: number;
            }[];
        }>;
        readonly callTool?: (tool: string, args: Record<string, unknown>, logicalCallId?: string) => Promise<PlatformToolCallResult>;
    };
};

export type RunResult =
    | {
    readonly ok: true;
    readonly runId: string;
    readonly workflow: string;
    readonly model: string;
    readonly result: unknown;
    readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number };
    readonly turns: number;
    readonly durationMs: number;
    readonly recoveryBudget?: Record<string, unknown>;
}
    | {
    readonly ok: false;
    readonly reason: string;
    readonly detail?: unknown;
    /** 结构化错误：进入运行记录终态事件，供前端定位报错节点。 */
    readonly code?: string;
    readonly category?: string;
    readonly stack?: string;
    readonly failingNodeId?: string;
    readonly recoveryBudget?: Record<string, unknown>;
};

export async function runWorkflow(request: RunRequest): Promise<RunResult> {
    const startedAt = Date.now();
    const platform: RunRequest['platform'] = { ...request.platform, ...(request.platform.onEvent ? {
        onEvent: async (type: string, payload: Record<string, unknown>, eventKey: string) => {
            try { await request.platform.onEvent!(type, payload, eventKey); }
            catch (error) {
                if (request.recovery) throw Object.assign(new Error('平台事件交付中断，保留检查点等待继续', { cause: error }), { code: 'RECOVERY_SUSPENDED' });
                throw error;
            }
        },
    } : {}) };
    const runLog = request.log ?? createLogger("runner");
    runLog.info("run started", {
        workflow: platform.workflow.name,
        model: `${platform.model.provider}/${platform.model.modelId}`,
        files: platform.files?.length ?? 0,
        taskBytes: Buffer.byteLength(request.task),
    });
    if (platform.signal?.aborted) return { ok: false, reason: "cancelled" };

    const workflow = platform.workflow;
    const recoveryLimit = (key: string, fallback: number) => {
        const value = request.recovery?.budget?.[key];
        return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : fallback;
    };
    const maxDurationMs = recoveryLimit('maxDurationMs', workflow.sandbox.timeoutSec * 1000);
    const maxToolCalls = recoveryLimit('maxToolCalls', 200);
    // 与平台 MODEL_GENERATIONS_PER_SEGMENT 保持一致：首段没有下发 budget，用的是这里的兜底值
    const maxModelGenerations = recoveryLimit('maxModelGenerations', 200);
    const paths = effectivePaths(workflow, workflow.allowedPaths);
    if (paths.length === 0) return { ok: false, reason: "workflow grants no filesystem access" };

    if (!(await dockerAvailable())) return { ok: false, reason: "docker is not available" };

    // 镜像是平台产物：worker 只校验，缺失时直接失败，不在运行时构建。
    await ensureImage(workflow.sandbox.image, false);

    if (request.recovery && !request.requestId) return { ok: false, reason: "recovery requires a platform run ID" };
    const runId = request.recovery ? request.requestId! : `${workflow.name}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const storageDir = request.recovery ? undefined : await mkdtemp(join(tmpdir(), "pi-runtime-state-"));
    let sandbox: Sandbox | undefined;
    // stdio MCP 进程随运行起停，必须在 finally 里统一回收
    const stdioClients: StdioMcpClient[] = [];
    let eventStream: Awaited<ReturnType<typeof watchEvents>> | undefined;
    let removeAbortListener = () => {};
    let harnessForClose: Harness | undefined;
    let recoverySession: Awaited<ReturnType<typeof openRunSession>> | undefined;
    let activity: { stop: () => void } | undefined;
    let recoveryTimeout: NodeJS.Timeout | undefined;
    let budgetExpired = false;
    // 最近一次失败的工具调用：终态事件据此把用户直接带到报错的节点。
    let lastFailedToolCallId: string | undefined;
    // 已经通过 assistant_progress 推给前端的文本：会话结束时不再重复回放同样的消息。
    const reportedAssistantTexts = new Set<string>();

    try {
        // 工具清单与技能内容由控制面下发
        const manifest = platform.loadTools === undefined ? undefined : await platform.loadTools();
        // 技能文件以 base64 下发，这里解码成字节写进沙箱，二进制附件也能原样保存
        const platformSkills = (manifest?.skills ?? []).map(skill => ({
            code: skill.code,
            description: skill.description,
            content: skill.content,
            files: skill.files.map(file => ({ path: file.path, content: Buffer.from(file.content, "base64") })),
        }));
        // 出网决策来自各能力自身的名单：MCP 与技能任一非空即打开容器网络。
        // 远程 MCP 由控制面代理，不需要容器出网，因此只看 stdio 与技能。
        const needsEgress = (manifest?.stdioServers ?? []).some(server => server.egressAllowlist.length > 0)
            || (manifest?.skills ?? []).some(skill => (skill.egressAllowlist ?? []).length > 0);

        const loaded = await loadModels();
        const models = loaded.models;
        const modelRef = platform.model;
        if (modelRef.provider === "newapi") {
            const credential = await platform.authorizeModel?.().catch(error => {
                if (request.recovery && isModelQuotaError(error))
                    throw Object.assign(new Error('账号额度不足，补充额度后可继续原任务。'), { code: 'RECOVERY_QUOTA_EXHAUSTED' });
                throw error;
            });
            if (!credential?.apiKey) throw new Error("workflow model credentials are unavailable");
            models.setProvider(await taskGatewayProvider(modelRef.modelId, credential.apiKey));
        }
        const registry = createRegistry();
        const systemPrompt = withReportInstruction(workflow.systemPrompt);
        let accessiblePaths: string[] = [];
        const settings: HarnessSettings = {
            extensions: undefined,
            toolExecution: "sequential",
            retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
            ...(request.requestId === undefined ? {} : {
                stream: { headers: { "X-Session-Id": request.requestId } },
            }),
        };
        const harnessOptions = {
            models, registry, settings,
            env: () => new DockerExecutionEnv({
                container: sandbox!.container, cwd: sandbox!.workspace, allowedPaths: accessiblePaths,
            }),
        };
        if (request.recovery) {
            // Acquire ownership and validate frozen state before creating/attaching
            // a sandbox. No scheduler starts until the complete registry is installed.
            recoverySession = await openRunSession({
                stateRoot: request.recovery.stateRoot, runId, options: harnessOptions,
                agent: { model: modelRef, thinkingLevel: "off", cwd: "/workspace", instructions: systemPrompt },
                contract: {
                    workflow, version: platform.workflowVersion,
                    tools: manifest?.tools ?? [], skills: manifest?.skills ?? [],
                    stdioServers: (manifest?.stdioServers ?? []).map(({ env, ...server }) => ({
                        ...server, environmentHash: createHash("sha256").update(JSON.stringify(env)).digest("hex"),
                    })),
                    files: (platform.files ?? []).map(file => ({ name: file.name,
                        hash: createHash("sha256").update(file.content).digest("hex") })),
                },
            });
        }

        const sandboxStartedAt = Date.now();
        try {
            sandbox = await startSandbox(workflow, runId, {
                files: platform.files ?? [], skills: platformSkills, allowEgress: needsEgress,
                // 只有 stdio MCP 才需要容器内的 /mcp 工作目录
                stdioMcp: (manifest?.stdioServers ?? []).length > 0,
                taskId: request.requestId, executionId: platform.executionId,
                userId: platform.userId, tenantId: platform.tenantId,
                recovery: request.recovery !== undefined,
            });
        } catch (error) {
            runLog.warn("sandbox start failed", { image: workflow.sandbox.image, reason: error instanceof Error ? error.message : String(error) });
            throw error;
        }
        runLog.info("sandbox created", { container: sandbox.container, image: workflow.sandbox.image, duration: fmtDuration(Date.now() - sandboxStartedAt) });
        platform.signal?.throwIfAborted();

        const skills = (manifest?.skills ?? []).map(skill => ({ name: skill.code, description: skill.description, body: skill.content }));
        // skill 目录已只读挂进容器，模型需要能读到 SKILL.md 与脚本。
        // 它不来自密钥授权，而是工作流自带的资源，所以作为只读附加路径并入可访问范围。
        const skillPaths = skills.map((skill) => `${SKILLS_MOUNT_ROOT}/${skill.name}`);
        // 去重：/workspace/out 可能同时来自工作流允许路径和导出开关。
        accessiblePaths = [...new Set([
            ...paths,
            ...skillPaths,
            "/inputs",
            ...(platform.allowOutputExport ? [`${sandbox.workspace}/out`] : []),
        ])];

        // 工作流提示词统一追加收尾要求：平台运行必须以 report_result 结束。
        // 只通过 conversation 的 instructions 段落下发一次，避免与扩展段落重复。
        registry.install(CodingTools);
        if (request.recovery) registry.install(createRecoverableShell({
            block: reason => recoverySession!.block(reason),
            observe: (id, start, end) => recoverySession!.observeActivity(`shell:${id}`, start, end),
            remainingSeconds: () => Math.max(0, (maxDurationMs - recoverySession!.elapsedMs()) / 1000),
        }));
        // 只传名字与描述：正文由模型按需 read，目录已挂进容器。
        registry.install(
            createSkillsSection(
                skills.map((skill) => ({ name: skill.name, description: skill.description })),
                SKILLS_MOUNT_ROOT,
            ),
        );
        registry.install(createSandboxSection(sandbox.workspace, accessiblePaths, {
            workspaceWritable: false,
            outputExportEnabled: platform.allowOutputExport === true,
        }));
        // 拦截逻辑，全部以 extension 形式注入。
        registry.install(createPathGuard({ allowedPaths: accessiblePaths, cwd: sandbox.workspace }));
        // 纯文本模型读图必然以 400 失败，直接在工具层拒绝，而不是让整次运行挂掉
        if (!acceptsImageInput(modelRef))
            registry.install(createMediaGuard(`${modelRef.provider}/${modelRef.modelId}`));
        registry.install(createToolAllowlist([
            ...workflow.tools,
            "report_result",
            ...(manifest?.tools.map(tool => tool.name) ?? []),
        ]));
        if (!recoverySession) registry.install(createTurnBudget(maxModelGenerations));
        else registry.install(defineExtension({ name: 'platform.tool-budget', hooks: [hook(ToolTask, {
            beforeTool: async (call, api, context) => {
                if (call.name !== 'report_result' && !recoverySession!.admit('tool', String(api.taskId), maxToolCalls))
                    await recoverySession!.suspend('RECOVERY_BUDGET_EXHAUSTED', '本段执行的工具次数已用尽，可继续原任务。', context.abortSignal);
                return undefined;
            },
        })] }));
        if (recoverySession) registry.install(defineExtension({ name: 'platform.model-budget', hooks: [hook(GenerationTask, {
            beforeRequest: async (_request, api, context) => {
                recoverySession!.assertProgressAllowed();
                if (!recoverySession!.admit('model', String(api.taskId), maxModelGenerations))
                    await recoverySession!.suspend('RECOVERY_BUDGET_EXHAUSTED', '本段执行的模型轮次已用尽，可继续原任务。', context.abortSignal);
                return undefined;
            },
        })] }));
        // dataFile 注入通道：report_result 引用 /workspace/out 下的报告文件时，
        // runner 从容器读取、解析后注入 data。复用产物采集（同一路径白名单与
        // 普通文件/非硬链接校验），但走单文件直读，避免误入产物导出语义。
        registry.install(createReportTool({
            loadFile: async (relativePath) => {
                if (sandbox === undefined) throw new Error("sandbox is not running");
                const files = await collectOutputArtifacts(sandbox.container, [relativePath]);
                const content = files.get(relativePath);
                return content === undefined ? undefined : content.toString("utf8");
            },
        }));
        if (platform.authorizeModel) {
            const authorize = platform.authorizeModel;
            registry.install(defineExtension({ name: "platform-model-policy", hooks: [hook(GenerationTask, {
                    beforeRequest: async (_request, _api, context) => {
                        try { await authorize(); }
                        catch (error) {
                            if (recoverySession && isModelQuotaError(error))
                                await recoverySession.suspend('RECOVERY_QUOTA_EXHAUSTED', '账号额度不足，补充额度后可继续原任务。', context.abortSignal);
                            throw error;
                        }
                        return undefined;
                    },
                })] }));
        }
        // stdio 型 MCP：在运行容器内以独立 UID 起进程，工具由运行时本地发现。
        // 控制面只知道「有哪些工具」之外的信息不存在，因此清单必须在这里拉。
        const stdioTools: {
            name: string;
            description: string;
            inputSchema: Record<string, unknown>;
            client: StdioMcpClient;
            target: string;
        }[] = [];

        for (const server of manifest?.stdioServers ?? []) {
            const client = new StdioMcpClient(sandbox.container, {
                server: server.server,
                command: server.command,
                args: server.args,
                env: server.env,
                cwd: server.cwd,
                allowedTools: server.allowedTools,
                timeoutSec: server.timeoutSec,
            });
            await client.start();
            stdioClients.push(client);
            await client.initialize();
            for (const tool of await client.listTools()) {
                if (server.allowedTools.length > 0 && !server.allowedTools.includes(tool.name)) continue;
                stdioTools.push({
                    name: runtimeToolName("mcp", server.server, tool.name),
                    description: tool.description || tool.name,
                    inputSchema: tool.inputSchema,
                    client,
                    target: tool.name,
                });
            }
        }

        // 平台动态工具：远程工具的名字与 schema 来自控制面，执行回到控制面；
        // stdio 工具的名字与 schema 在本进程发现，执行在本进程。
        // 模型看到的两种工具没有差别。
        if (manifest !== undefined) {
            const callTool = platform.callTool;
            const definitions = [
                ...manifest.tools
                    .filter(entry => entry.kind !== "stdio")
                    .map(entry => defineTool({
                        name: entry.name,
                        description: entry.description || `${entry.system}/${entry.target}`,
                        parameters: piJsonSchema(entry.inputSchema),
                        ...(recoverySession ? { replay: 'safe' as const } : {}),
                        async execute(args, api) {
                            if (callTool === undefined)
                                return { output: [{ type: "text" as const, text: "远程工具通道不可用" }], isError: true };
                            const toolStartedAt = Date.now();
                            let result: PlatformToolCallResult;
                            try { result = await callTool(entry.name, args as Record<string, unknown>, String(api.taskId)); }
                            catch (error) {
                                recoverySession?.block('远程工具结果未确认，需核对原操作');
                                throw error;
                            }
                            runLog.debug("remote tool call", { tool: entry.name, ok: result.isError !== true, duration: fmtDuration(Date.now() - toolStartedAt) });
                            return {
                                output: [{ type: "text" as const, text: platformToolText(result) }],
                                isError: result.isError === true,
                            };
                        },
                    })),
                ...stdioTools.map(tool => defineTool({
                    name: tool.name,
                    description: tool.description,
                    parameters: piJsonSchema(tool.inputSchema),
                    async execute(args) {
                        const toolStartedAt = Date.now();
                        const result = await tool.client.callTool(tool.target, args as Record<string, unknown>);
                        runLog.debug("stdio tool call", { tool: tool.name, ok: result.isError !== true, duration: fmtDuration(Date.now() - toolStartedAt) });
                        return {
                            output: [{ type: "text" as const, text: result.text }],
                            isError: result.isError,
                        };
                    },
                })),
            ];
            if (definitions.length > 0)
                registry.install(defineExtension({ name: "platform.tools", tools: definitions }));
        }

        const harness = recoverySession?.harness ?? await Harness.open(
            await openNodeSqliteStorage(join(storageDir!, "run.sqlite")), harnessOptions, BACKGROUND_CONTEXT);
        const conversation = recoverySession?.conversation ?? await harness.createConversation({ ownership: { kind: "ownerless" } }, BACKGROUND_CONTEXT);
        harnessForClose = harness;
        if (recoverySession) await checkPendingShellJobs(harness, new DockerExecutionEnv({
            container: sandbox.container, cwd: sandbox.workspace, allowedPaths: accessiblePaths,
        }), (id, start, end) => recoverySession!.observeActivity(`shell:${id}`, start, end));
        if (recoverySession) {
            const remaining = maxDurationMs - recoverySession.elapsedMs();
            if (remaining <= 0) throw Object.assign(new Error('本段执行时间已用尽，可继续原任务。'), { code: 'RECOVERY_BUDGET_EXHAUSTED' });
            activity = recoverySession.startActivity();
            recoveryTimeout = setTimeout(() => {
                budgetExpired = true;
                void recoverySession!.suspend('RECOVERY_BUDGET_EXHAUSTED', '本段执行时间已用尽，可继续原任务。');
            }, remaining);
        }
        if (platform.onEvent) await platform.onEvent("session_started", {
            conversationId: conversation.id,
            workflowVersion: platform.workflowVersion,
        }, `session:${runId}:started`);
        let eventSequence = 0;
        let eventChain = Promise.resolve();
        let eventFailure: unknown;
        let interruptWait: (error: Error) => void = () => {};
        const interrupted = new Promise<never>((_, reject) => { interruptWait = reject; });
        void interrupted.catch(() => {});
        if (recoverySession) void recoverySession.interrupted.catch(error => interruptWait(error));
        const suspendDelivery = (error: unknown) => {
            if (recoverySession) interruptWait(Object.assign(new Error('平台事件交付中断，保留检查点等待继续', { cause: error }), { code: 'RECOVERY_SUSPENDED' }));
            else void conversation.abort(BACKGROUND_CONTEXT).catch(() => {});
        };
        let pendingEvents = 0;
        let pendingBytes = 0;
        if (platform.onEvent) {
            eventStream = await watchEvents(harness, conversation.id, BACKGROUND_CONTEXT);
            const emit = platform.onEvent;
            const enqueue = (type: string, payload: Record<string, unknown>): boolean => {
                if (eventFailure) return false;
                const bytes = Buffer.byteLength(JSON.stringify(payload));
                if (pendingEvents >= 1024 || pendingBytes + bytes > 2 * 1024 * 1024) {
                    eventFailure = new Error("platform event delivery backpressure exceeded");
                    suspendDelivery(eventFailure);
                    return false;
                }
                pendingEvents++;
                pendingBytes += bytes;
                const eventKey = `runtime:${runId}:${platform.executionId ?? 'local'}:${++eventSequence}`;
                eventChain = eventChain.then(() => eventFailure ? undefined : emit(type, payload, eventKey)).catch(error => {
                    eventFailure ??= error;
                    suspendDelivery(eventFailure);
                }).finally(() => {
                    pendingEvents--;
                    pendingBytes -= bytes;
                });
                return true;
            };
            let textBlocks = new Map<number, string>();
            let publishedText = "";
            const publishText = () => {
                const current = [...textBlocks.entries()].sort(([first], [second]) => first - second).map(([, text]) => text).join("");
                if (current !== publishedText) {
                    // 只发有内容的进度，避免事件流里出现大量空文本。
                    if (current.trim() !== "") {
                        // 只有真正进入事件队列才记为已展示；背压丢弃时仍由 session_message 回放兜底。
                        if (enqueue("assistant_progress", { text: current, mode: "replace", conversationId: conversation.id })) {
                            reportedAssistantTexts.add(normalizeEventText(current.slice(0, 12000)));
                        }
                    }
                    publishedText = current;
                }
            };
            const setMessage = (message: { content: readonly { type: string; text?: string }[] }) => {
                textBlocks = new Map(message.content.flatMap((block, index) => block.type === "text" ? [[index, block.text ?? ""] as const] : []));
                publishText();
            };
            eventStream.start(async (events) => {
                for (const event of events) {
                    if (event.type === "message_start" && event.message.role === "assistant") {
                        textBlocks.clear();
                        publishedText = "";
                        setMessage(event.message);
                    } else if (event.type === "message_update") {
                        for (const change of event.changes) {
                            if (change.type === "text_delta") textBlocks.set(change.contentIndex, (textBlocks.get(change.contentIndex) ?? "") + change.delta);
                            else if ((change.type === "text_start" || change.type === "block") && change.block.type === "text") textBlocks.set(change.contentIndex, change.block.text);
                            else if (change.type === "message") setMessage(change.message);
                        }
                        publishText();
                    } else if (event.type === "snapshot") {
                        enqueue("execution_snapshot", { entryCount: event.entries.length, toolCount: event.tools.length });
                        if (event.generation?.message) setMessage(event.generation.message);
                    } else if (event.type === "tool_execution_start") {
                        enqueue("tool_started", {
                            tool: event.toolName,
                            toolCallId: event.toolCallId,
                            argumentKeys: Object.keys(event.args ?? {}),
                            // 入参全文（保留结构，控制面按字段名脱敏；超长字符串已裁剪）
                            args: boundedArgs(event.args),
                        });
                    } else if (event.type === "tool_execution_end") {
                        // 旧实现从 entry.data.isError 取值，该字段并不存在，导致失败恒为 false。
                        // 正文在 entry.model[0].content，结构化错误在 entry.data.diagnostics。
                        const outcome = toolOutcome(event.entry, event.result);
                        if (outcome.isError) lastFailedToolCallId = event.toolCallId;
                        enqueue("tool_completed", {
                            tool: event.toolName,
                            toolCallId: event.toolCallId,
                            isError: outcome.isError,
                            output: outcome.output,
                            outputClipped: outcome.outputClipped,
                            truncated: outcome.truncated,
                            diagnostics: outcome.diagnostics,
                            ...(outcome.durationMs !== undefined ? { durationMs: outcome.durationMs } : {}),
                            ...(outcome.code !== undefined ? { code: outcome.code } : {}),
                            ...(outcome.error !== undefined ? { error: outcome.error } : {}),
                        });
                    } else if (event.type === "task_failed") {
                        enqueue("execution_error", {
                            code: "TASK_FAILED",
                            category: event.kind === "pi.tool" ? "tool" : "llm",
                            kind: event.kind,
                            taskId: String(event.taskId),
                            message: event.message,
                        });
                    } else if (event.type === "auto_retry_start") {
                        enqueue("execution_error", {
                            code: "MODEL_RETRY",
                            category: "llm",
                            attempt: event.attempt,
                            message: event.errorMessage,
                        });
                    }
                }
            });
        }
        if (!recoverySession) await conversation.configure(
            {
                model: modelRef,
                thinkingLevel: "off",
                cwd: sandbox.workspace,
                instructions: systemPrompt,
            },
            BACKGROUND_CONTEXT,
        );

        const submission = await conversation.submit(
            {
                type: "input",
                content: request.task,
                ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
            },
            BACKGROUND_CONTEXT,
        );
        // Closing the Harness stops invocations while retaining their checkpoints.
        // Conversation.abort is a durable cancellation and must be user-initiated.
        const abortConversation = () => {
            const kind = (platform.signal?.reason as { kind?: string } | undefined)?.kind;
            if (recoverySession && ['worker_shutdown', 'execution_lease_lost', 'execution_timeout'].includes(kind ?? '')) {
                interruptWait(Object.assign(new Error(kind === 'execution_timeout' ? '本段执行时间已用尽，可继续原任务。' : '执行已暂停，保留检查点等待继续'),
                    { code: kind === 'execution_timeout' ? 'RECOVERY_BUDGET_EXHAUSTED' : 'RECOVERY_SUSPENDED' }));
            } else void conversation.abort(BACKGROUND_CONTEXT).catch(() => {});
        };
        platform.signal?.addEventListener("abort", abortConversation, { once: true });
        removeAbortListener = () => platform.signal?.removeEventListener("abort", abortConversation);
        if (platform.signal?.aborted) abortConversation();
        const settled = await Promise.race([submission.wait(BACKGROUND_CONTEXT), interrupted]);
        recoverySession?.assertProgressAllowed();
        if (budgetExpired) throw Object.assign(new Error('本段执行时间已用尽，可继续原任务。'), { code: 'RECOVERY_BUDGET_EXHAUSTED' });
        platform.signal?.removeEventListener("abort", abortConversation);
        await new Promise<void>(resolve => setImmediate(resolve));
        await eventStream?.stop();
        await eventChain;
        if (eventFailure) throw eventFailure;
        // 模型有时会直接输出文本而不调用 report_result；只补一次明确的收尾提示，避免整次运行白跑。
        let result = await readReportedResult(conversation);
        if (settled.status === "done" && result === undefined && !platform.signal?.aborted) {
            platform.signal?.addEventListener("abort", abortConversation, { once: true });
            try {
                const nudge = await conversation.submit(
                    {
                        type: "input",
                        content:
                            "你尚未调用 report_result。请不要再执行任何工具，立即调用 report_result 汇总本次任务：" +
                            "summary 概述做了什么，findings 逐条列出结果或阻塞原因，artifacts 只列实际创建或修改的文件路径（没有就传空数组）。",
                        requestId: `${runId}:report-completion`,
                    },
                    BACKGROUND_CONTEXT,
                );
                await Promise.race([nudge.wait(BACKGROUND_CONTEXT), interrupted]);
                await new Promise<void>(resolve => setImmediate(resolve));
            }
            catch (error) {
                if ((error as { code?: string })?.code?.startsWith('RECOVERY_')) throw error;
                // 收尾提示失败时保留原始结果，由下方统一返回缺少 report_result
            }
            finally {
                platform.signal?.removeEventListener("abort", abortConversation);
            }
            result = await readReportedResult(conversation);
        }
        if (platform.onEvent) {
            let cursor: import("@earendil-works/pi-durable").Cursor | undefined;
            let retainedEntries = 0;
            do {
                const page = await conversation.entries({ order: "ascending" }, 200, cursor, BACKGROUND_CONTEXT);
                retainedEntries += page.items.length;
                for (const entry of page.items) {
                    const record = entry as { id: number; kind: string; model?: readonly { role: string; content?: string | readonly { type: string; text?: string; name?: string }[] }[] };
                    for (const [index, message] of (record.model ?? []).entries()) {
                        if (message.role !== "user" && message.role !== "assistant") continue;
                        const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content ?? [];
                        const text = blocks.filter(block => block.type === "text").map(block => block.text ?? "").join("").slice(0, 12000);
                        const toolNames = blocks.filter(block => block.type === "toolCall").map(block => block.name ?? "unknown");
                        if (text.trim() === "" && toolNames.length === 0) continue;
                        const normalized = normalizeEventText(text.slice(0, 12000));
                        // 回放的历史助手消息已经通过流式输出展示过，不再重复入库与推送。
                        if (message.role === "assistant" && reportedAssistantTexts.has(normalized)) continue;
                        // 任务输入已经在运行详情展示，事件流里不再重复一条同样的用户消息。
                        if (message.role === "user" && normalized === normalizeEventText(request.task.slice(0, 12000))) continue;
                        await platform.onEvent("session_message", {
                            conversationId: conversation.id, entryId: record.id, kind: record.kind, role: message.role,
                            text, toolNames,
                        }, `session:${runId}:${record.id}:${index}`);
                    }
                }
                cursor = page.next;
            } while (cursor);
            await platform.onEvent("session_finished", {
                conversationId: conversation.id, status: settled.status, retainedEntries,
            }, `session:${runId}:finished`);
        }

        // `usage` 在 Harness 上，不在 conversation 上。
        const usage = await harness.usage(BACKGROUND_CONTEXT);
        const totals = totalsOf(usage);
        const turns = await countAssistantEntries(conversation);

        if (settled.status !== "done") {
            const cancelled = platform.signal?.aborted === true || settled.reason === "aborted";
            if (cancelled) runLog.warn("run cancelled", { reason: settled.reason });
            else runLog.error("run failed", {
                code: settled.reason === "model_error" ? "MODEL_ERROR" : "SESSION_UNANSWERED",
                reason: settled.reason,
                ...(lastFailedToolCallId !== undefined ? { failingNodeId: lastFailedToolCallId } : {}),
            });
            return {
                ok: false,
                reason: cancelled ? "cancelled" : settled.reason,
                detail: settled.detail,
                code: cancelled ? "CANCELLED" : settled.reason === "model_error" ? "MODEL_ERROR" : "SESSION_UNANSWERED",
                category: cancelled ? "cancelled" : "llm",
                ...(lastFailedToolCallId !== undefined ? { failingNodeId: lastFailedToolCallId } : {}),
            };
        }

        if (result === undefined) {
            runLog.error("run failed", {
                code: "REPORT_MISSING",
                reason: "workflow finished without structured report_result",
                ...(lastFailedToolCallId !== undefined ? { failingNodeId: lastFailedToolCallId } : {}),
            });
            return {
                ok: false,
                reason: "workflow finished without structured report_result",
                code: "REPORT_MISSING",
                category: "internal",
                ...(lastFailedToolCallId !== undefined ? { failingNodeId: lastFailedToolCallId } : {}),
            };
        }
        // 产物导出与报告交付解耦：报告已通过 report_result 产出，产物收集/落库失败不应把整次运行判失败
        // （否则用户在详情页只看到「失败」，实际报告内容已经完好）。但也不能静默吞掉——
        // 逐文件导出并汇总失败原因，作为一条 execution_error 事件上报，让运行记录可查。
        if (platform.allowOutputExport && platform.saveArtifact && result && typeof result === "object") {
            const requested = (result as { artifacts?: unknown }).artifacts;
            const failures: string[] = [];
            if (!Array.isArray(requested) || requested.length > 10 || requested.some(path => typeof path !== "string")) {
                failures.push("artifacts must be an array of at most 10 string paths");
            }
            else {
                for (const path of requested as string[]) {
                    try {
                        for (const [name, content] of await collectOutputArtifacts(sandbox.container, [path]))
                            await platform.saveArtifact(name, content);
                    }
                    catch (error) {
                        failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
                    }
                }
            }
            if (failures.length > 0 && platform.onEvent) {
                runLog.warn("artifact export failed", { failures: failures.join(" | ") });
                await platform.onEvent("execution_error", {
                    code: "ARTIFACT_EXPORT_FAILED",
                    category: "internal",
                    message: `产物导出失败（报告不受影响）：${failures.join(" | ")}`,
                    phase: "artifact_export",
                    detail: { requested: Array.isArray(requested) ? requested : null, failures },
                }, `artifact-export:${runId}`).catch(() => {});
            }
        }
        runLog.info("run completed", {
            turns,
            inputTokens: totals.inputTokens,
            outputTokens: totals.outputTokens,
            duration: fmtDuration(Date.now() - startedAt),
        });
        return {
            ok: true,
            runId,
            workflow: workflow.name,
            model: `${modelRef.provider}/${modelRef.modelId}`,
            result,
            usage: totals,
            turns,
            durationMs: recoverySession?.elapsedMs() ?? Date.now() - startedAt,
            ...(recoverySession ? { recoveryBudget: recoverySession.budget(maxDurationMs, maxToolCalls, maxModelGenerations) } : {}),
        };
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        runLog.error("run failed", {
            code: typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : "RUNTIME_ERROR",
            reason,
            ...(error instanceof Error && error.stack !== undefined ? { stack: error.stack } : {}),
            ...(lastFailedToolCallId !== undefined ? { failingNodeId: lastFailedToolCallId } : {}),
        });
        return {
            ok: false,
            reason,
            code: typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : "RUNTIME_ERROR",
            category: "internal",
            ...(recoverySession ? { recoveryBudget: recoverySession.budget(maxDurationMs, maxToolCalls, maxModelGenerations) } : {}),
            ...(error instanceof Error && error.stack !== undefined ? { stack: error.stack } : {}),
            ...(lastFailedToolCallId !== undefined ? { failingNodeId: lastFailedToolCallId } : {}),
        };
    } finally {
        clearTimeout(recoveryTimeout);
        activity?.stop();
        removeAbortListener();
        await eventStream?.stop().catch(() => {});
        if (recoverySession) await recoverySession.close().catch(() => {});
        else await harnessForClose?.close(BACKGROUND_CONTEXT).catch(() => {});
        for (const client of stdioClients) {
            try {
                client.close();
            } catch {
                // 进程可能已经自行退出
            }
        }
        if (!request.recovery) {
            await sandbox?.destroy().catch(() => {});
            if (sandbox !== undefined) runLog.debug("sandbox destroyed", { container: sandbox.container });
            if (storageDir) await rm(storageDir, { recursive: true, force: true });
        }
    }
}

/**
 * 把 MCP / 动作的 JSON Schema 透传给 durable 的工具参数校验。
 * TypeBox 的 schema 本身就是 JSON Schema 子集，Unsafe 允许外部 schema 直接使用；
 * 无法识别时退化为任意参数，宁可放宽校验也不要让整次运行起不来。
 */
/**
 * 运行时动态工具名，必须与控制面 `piToolName` 完全一致：
 * `mcp__<server>__<tool>`，非 [A-Za-z0-9_-] 替换为下划线并截断 64。
 */
function runtimeToolName(kind: "mcp" | "ext", scope: string, name: string): string {
    const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, "_");
    return `${kind}__${safe(scope)}__${safe(name)}`.slice(0, 64);
}

function piJsonSchema(schema: Record<string, unknown>) {
    const unsafe = (Type as unknown as { Unsafe?: (value: unknown) => unknown }).Unsafe;
    if (unsafe === undefined || schema === null || Object.keys(schema).length === 0) return Type.Any() as never;
    try {
        return unsafe(schema) as never;
    } catch {
        return Type.Any() as never;
    }
}

type UsageTotals = { inputTokens: number; outputTokens: number; cost: number };

function totalsOf(state: {
    models: Record<string, { input?: number; output?: number; cost?: { total?: number } }>;
    tools: Record<string, { input?: number; output?: number; cost?: { total?: number } }>;
}): UsageTotals {
    let inputTokens = 0;
    let outputTokens = 0;
    let cost = 0;
    for (const bucket of [state.models, state.tools]) {
        for (const usage of Object.values(bucket)) {
            inputTokens += usage.input ?? 0;
            outputTokens += usage.output ?? 0;
            cost += usage.cost?.total ?? 0;
        }
    }
    return { inputTokens, outputTokens, cost };
}

/** 结构化结果由 report 工具的输出携带；平台运行不接受纯文本兜底。 */
async function readReportedResult(conversation: {
    entries(
        query: Record<string, never>,
        limit: number,
        cursor: undefined,
        context: typeof BACKGROUND_CONTEXT,
    ): Promise<{ items: readonly unknown[] }>;
}): Promise<unknown> {
    const page = await conversation.entries({}, 200, undefined, BACKGROUND_CONTEXT);
    const entries = [...page.items].reverse() as Array<{
        kind: string;
        data?: unknown;
        model?: readonly { role: string; content?: unknown }[];
    }>;
    for (const entry of entries) {
        if (entry.kind !== "pi.tool-result") continue;
        const message = entry.model?.[0] as
            | { content?: Array<{ type: string; text?: string }>; isError?: boolean; toolName?: string }
            | undefined;
        if (message === undefined || message.toolName !== "report_result" || message.isError === true) continue;
        const text = (message.content ?? []).map((block) => block.text ?? "").join("");
        try {
            return JSON.parse(text) as unknown;
        } catch {
            return { summary: text };
        }
    }
    return undefined;
}

async function countAssistantEntries(conversation: {
    entries(
        query: Record<string, never>,
        limit: number,
        cursor: undefined,
        context: typeof BACKGROUND_CONTEXT,
    ): Promise<{ items: readonly { kind: string }[] }>;
}): Promise<number> {
    const page = await conversation.entries({}, 500, undefined, BACKGROUND_CONTEXT);
    return page.items.filter((entry) => entry.kind === "pi.assistant").length;
}
