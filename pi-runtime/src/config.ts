/**
 * 工作流定义。
 *
 * 定义由平台控制面下发并随任务签名，运行时不再读取本地 `workflows/`、`skills/`
 * 或内置 demo 密钥——这些本地形态只服务于已移除的 CLI / MCP 入口。
 */

export type WorkflowConfig = {
    /** MCP 工具名的后缀，必须是合法的工具名片段。 */
    readonly name: string;
    /** 展示给 MCP 客户端的工具描述。 */
    readonly description: string;
    /** 本次运行的基础系统提示词。 */
    readonly systemPrompt: string;
    /** `skills/` 下的 skill 目录名。 */
    readonly skills: readonly string[];
    /** agent 可调用的 MCP server，按配置键名指定。 */
    readonly mcpServers: readonly string[];
    /** 提供给模型的工具。durable 的内置编码工具是 `read`/`write`/`edit`/`bash`。 */
    readonly tools: readonly string[];
    /** 沙箱规格与镜像。 */
    readonly sandbox: {
        readonly image: string;
        readonly memoryMb: number;
        readonly cpus: number;
        /** 秒；超时后编排器会杀掉容器。 */
        readonly timeoutSec: number;
    };
    /** 工作流可读写的容器内绝对路径。为空表示没有。 */
    readonly allowedPaths: readonly string[];
    /**
     * 宿主目录到容器路径的只读挂载，用来把「已授权文件」送进沙箱。
     * 平台运行拒绝这一形态（输入走 `/inputs`），保留字段只为在定义校验时明确拒绝。
     */
    readonly mounts?: readonly { readonly hostPath: string; readonly containerPath: string }[];
};

/**
 * 工作流允许的路径与平台授权取交集。
 *
 * 平台运行的授权来源就是工作流自身的 `allowedPaths`；保留交集计算是为了让运行侧
 * 仍只有一处「本次可访问路径」的出口，避免后续接入更细粒度授权时改跑两套逻辑。
 */
export function effectivePaths(workflow: WorkflowConfig, granted: readonly string[]): string[] {
    const grantedPrefixes = granted.map((path) => path.replace(/\/+$/, "") || "/");
    const allowed = workflow.allowedPaths.map((path) => path.replace(/\/+$/, "") || "/");
    const result: string[] = [];
    for (const path of allowed) {
        const covered = grantedPrefixes.some(
            (prefix) => prefix === "/" || path === prefix || path.startsWith(`${prefix}/`),
        );
        if (covered) result.push(path);
    }
    return result;
}

/**
 * 接受图片输入的模型（`PI_RUNTIME_VISION_MODELS`，逗号分隔，写 `provider/modelId` 或 `modelId`）。
 *
 * 不在此列的模型一律按纯文本处理：`read` 打开图片会被拦下。理由是纯文本模型收到图片时
 * 渠道直接返回 400，整次运行失败，重试也不会成功。换视觉模型时把它的标识加进来即可。
 */
export function visionModels(env: NodeJS.ProcessEnv = process.env): string[] {
    return (env.PI_RUNTIME_VISION_MODELS ?? "")
        .split(",")
        .map(item => item.trim())
        .filter(item => item !== "");
}

export function acceptsImageInput(
    model: { readonly provider: string, readonly modelId: string },
    env: NodeJS.ProcessEnv = process.env,
): boolean {
    const names = visionModels(env);
    return names.includes(`${model.provider}/${model.modelId}`) || names.includes(model.modelId);
}
