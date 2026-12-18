/**
 * 读取 pi-ai 标准格式的 `models.json`，转换成 `Models`。
 *
 * 文件形状与 pi 的 coding agent 读的那份一致（`docs/models-configuration.md`）：`providers` 映射，
 * 键是 provider id，每项带 `baseUrl` / `api` / `apiKey` / `headers` 和一个 `models` 数组。
 * `providers` 下凡是内置 id 之外的键都会新增一个 provider，必须在 provider 或 model 级别给出 `api`。
 *
 * 为什么要自己写这一层：MVP 跑在 `@earendil-works/pi-durable` 上，它不带 coding agent 的配置加载器。
 * 与其复制一份加载器，不如读同一个文件，用 pi-ai 公开的 `createProvider` 加 `api/*` 子路径来构造
 * provider，这样 `openai-completions` 这类 `api` 字符串会解析到真实实现。
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { envApiKeyAuth } from "@earendil-works/pi-ai";
import { createModels, createProvider, type MutableModels, type Provider } from "@earendil-works/pi-ai/models";

// ─── 文件结构（MVP 支持的子集） ───────────────────────────────────────────

export type ModelsFile = {
    readonly $schema?: string;
    readonly providers: Record<string, ProviderConfig>;
    /** 密钥或工作流都没指定模型时使用的 `provider/modelId`。 */
    readonly default?: string;
};

export type ProviderConfig = {
    readonly name?: string;
    readonly baseUrl?: string;
    readonly api?: string;
    /** 字面值、`$ENV_NAME` 插值，或 `!command` 的输出。 */
    readonly apiKey?: string;
    readonly headers?: Record<string, string>;
    /** 是否把解析出的密钥作为 `Authorization: Bearer` 发送。 */
    readonly authHeader?: boolean;
    readonly models?: readonly ModelConfig[];
};

export type ModelConfig = {
    readonly id: string;
    readonly name?: string;
    readonly api?: string;
    readonly baseUrl?: string;
    readonly reasoning?: boolean;
    readonly input?: readonly ("text" | "image")[];
    readonly cost?: { readonly input: number; readonly output: number; readonly cacheRead: number; readonly cacheWrite: number };
    readonly contextWindow?: number;
    readonly maxTokens?: number;
    readonly headers?: Record<string, string>;
};

export type LoadedModels = {
    readonly models: MutableModels;
    readonly defaultModel: { readonly provider: string; readonly modelId: string } | undefined;
    /** 构造失败的 provider id 及原因。 */
    readonly problems: readonly { readonly provider: string; readonly reason: string }[];
};

export const MODELS_PATH = resolve(import.meta.dirname, "..", "models.json");

// ─── 取值解析（与 pi 的配置约定一致） ─────────────────────────────────────

/**
 * `$NAME` 或 `${NAME}` → 环境变量；`!command` → shell 输出；其余按字面值处理。
 * `!` 形式是刻意留的口子，当配置文件可能被租户修改时应当禁用它。
 */
export function resolveConfigValue(raw: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
    if (raw.startsWith("!")) {
        try {
            // 刻意用同步：provider 的构造过程是同步的。
            const { execSync } = require("node:child_process") as typeof import("node:child_process");
            const out = execSync(raw.slice(1), { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });
            return out.trim() === "" ? undefined : out.trim();
        } catch {
            return undefined;
        }
    }
    const interpolated = raw.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, a, b) => {
        const name = (a ?? b) as string;
        return env[name] ?? "";
    });
    return interpolated === "" ? undefined : interpolated;
}

function resolveHeaders(
    headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
    if (headers === undefined) return undefined;
    const out: Record<string, string> = {};
    for (const [key, raw] of Object.entries(headers)) {
        const value = resolveConfigValue(raw);
        if (value !== undefined) out[key] = value;
    }
    return Object.keys(out).length === 0 ? undefined : out;
}

// ─── 内置 provider ────────────────────────────────────────────────────────

/**
 * 内置 provider 的工厂，按 id 懒加载。`models.json` 里的内置 id 会 *修改* 该 provider
 * （追加模型、覆盖 baseUrl），而不是替换它——这与 pi 自带加载器的行为一致，能保留 provider
 * 自身的模型目录与认证默认值。
 */
const BUILTIN_FACTORIES: Record<string, () => Promise<{ default?: unknown } & Record<string, unknown>>> = {
    openai: () => import("@earendil-works/pi-ai/providers/openai"),
    anthropic: () => import("@earendil-works/pi-ai/providers/anthropic"),
    google: () => import("@earendil-works/pi-ai/providers/google"),
    azure: () => import("@earendil-works/pi-ai/providers/azure"),
};

/** 内置 id 对应的 provider；不是内置 id 时返回 undefined。 */
async function builtinProvider(id: string): Promise<Provider | undefined> {
    const loader = BUILTIN_FACTORIES[id];
    if (loader === undefined) return undefined;
    const module = await loader();
    const factory = (module[`${id}Provider`] ?? module[`${id.replace(/-/g, "")}Provider`]) as (() => Provider) | undefined;
    return factory === undefined ? undefined : factory();
}

// ─── api 实现 ─────────────────────────────────────────────────────────────

/**
 * `api` 字符串 → 对应实现，从专门的 `api/*` 子路径加载。
 *
 * 这里刻意不导入 `@earendil-works/pi-ai/compat` 或包根入口：两者都会把整个 legacy 面
 * （每个 provider 的 lazy wrapper、image 注册表、生成的模型目录）一并拉进来，重到会影响运行。
 * 走子路径则只加载用到的那一个实现。
 */
const API_LOADERS: Record<string, () => Promise<{ default?: unknown } & Record<string, unknown>>> = {
    "openai-completions": () => import("@earendil-works/pi-ai/api/openai-completions"),
    "openai-responses": () => import("@earendil-works/pi-ai/api/openai-responses"),
    "openai-codex-responses": () => import("@earendil-works/pi-ai/api/openai-codex-responses"),
    "azure-openai-responses": () => import("@earendil-works/pi-ai/api/azure-openai-responses"),
    "anthropic-messages": () => import("@earendil-works/pi-ai/api/anthropic-messages"),
    "google-generative-ai": () => import("@earendil-works/pi-ai/api/google-generative-ai"),
    "google-vertex": () => import("@earendil-works/pi-ai/api/google-vertex"),
    "mistral-conversations": () => import("@earendil-works/pi-ai/api/mistral-conversations"),
    "bedrock-converse-stream": () => import("@earendil-works/pi-ai/api/bedrock-converse-stream"),
    "pi-messages": () => import("@earendil-works/pi-ai/api/pi-messages"),
};

/** 已知的 api id，用于错误信息。 */
export const KNOWN_APIS = Object.keys(API_LOADERS);

/**
 * 取某个 api id 的实现；未知时返回 undefined。
 *
 * 每个 `api/*` 子路径直接导出 `stream` 与 `streamSimple`（不是工厂函数），这正是
 * `createProvider` 需要的 `ProviderStreams` 形状。
 */
async function apiImplementation(api: string): Promise<ProviderStreamsLike | undefined> {
    const loader = API_LOADERS[api];
    if (loader === undefined) return undefined;
    const module = (await loader()) as {
        stream?: unknown;
        streamSimple?: unknown;
    };
    if (typeof module.stream !== "function" || typeof module.streamSimple !== "function") return undefined;
    return { stream: module.stream, streamSimple: module.streamSimple } as ProviderStreamsLike;
}

type ProviderStreamsLike = NonNullable<NonNullable<Parameters<typeof createProvider>[0]>["api"]> extends infer T
    ? T extends Record<string, infer V>
        ? V
        : T
    : never;

// ─── 构造 provider ────────────────────────────────────────────────────────

async function buildProvider(id: string, config: ProviderConfig): Promise<Provider> {
    const models = (config.models ?? []).map((model) => {
        const api = model.api ?? config.api;
        if (api === undefined) throw new Error(`model ${id}/${model.id} has no api, and the provider sets none`);
        const configuredBaseUrl = model.baseUrl ?? config.baseUrl;
        const baseUrl = configuredBaseUrl === undefined
            ? undefined
            : resolveConfigValue(configuredBaseUrl) ?? (id === "ollama" ? "http://127.0.0.1:11434/v1" : undefined);
        if (baseUrl === undefined) throw new Error(`model ${id}/${model.id} has no baseUrl, and the provider sets none`);
        return {
            id: model.id,
            name: model.name ?? model.id,
            api,
            provider: id,
            baseUrl,
            reasoning: model.reasoning ?? false,
            input: [...(model.input ?? ["text" as const])],
            cost: model.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: model.contextWindow ?? 128_000,
            maxTokens: model.maxTokens ?? 16_384,
            ...(model.headers === undefined ? {} : { headers: resolveHeaders(model.headers) }),
        };
    });

    // 按 `model.api` 分派：该 provider 的模型用到几个 api，就准备几个实现。
    const apiMap: Record<string, ProviderStreamsLike> = {};
    for (const model of models) {
        if (apiMap[model.api] !== undefined) continue;
        const implementation = await apiImplementation(model.api);
        if (implementation === undefined) {
            throw new Error(`unknown api "${model.api}"; known: ${KNOWN_APIS.join(", ")}`);
        }
        apiMap[model.api] = implementation;
    }
    if (Object.keys(apiMap).length === 0) throw new Error("no models, so no api implementation");

    // 字面值（或 `$ENV` 解析后的值）直接用；没写时回退到 `<ID>_API_KEY` 环境变量。
    const literalKey = config.apiKey === undefined ? undefined : resolveConfigValue(config.apiKey);
    const envNames = [`${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`];

    return createProvider({
        id,
        name: config.name ?? id,
        auth: {
            // 有字面值就先用它；否则按命名环境变量解析。
            apiKey: literalKey === undefined
                ? envApiKeyAuth(config.name ?? id, envNames)
                : {
                    name: config.name ?? id,
                    login: async () => ({ type: "api_key", key: literalKey }),
                    resolve: async () => ({ auth: { apiKey: literalKey }, source: "models.json" }),
                },
        },
        headers: resolveHeaders(config.headers),
        models,
        api: apiMap as never,
    });
}

/** newapi 网关模型的输出预算；必须覆盖 报告本体峰值 + 上游思考 token，避免 report_result 参数 JSON 被截断。 */
const NEWAPI_DEFAULT_MAX_TOKENS = 32_768;

export async function taskGatewayProvider(modelId: string, apiKey: string): Promise<Provider> {
    const baseUrl = process.env.PI_RUNTIME_NEWAPI_BASE_URL;
    if (!baseUrl || !apiKey) throw new Error("new-api runtime inference credentials are not configured");
    // 可用环境变量覆盖输出预算：换成 max_output 更小的模型、或上游渠道限制输出时不必改代码。
    const rawMaxTokens = Number(process.env.PI_RUNTIME_NEWAPI_MAX_TOKENS);
    const maxTokens = Number.isFinite(rawMaxTokens) && rawMaxTokens > 0 ? Math.floor(rawMaxTokens) : NEWAPI_DEFAULT_MAX_TOKENS;
    return buildProvider("newapi", {
        baseUrl, apiKey, api: "openai-completions",
        // newapi 网关模型多为多模态（如 Qwen 系列）；标记 image 输入能力，
        // 否则沙箱 read 读图只会返回占位符文本，无法作为画面证据。
        // contextWindow 提到 128k：v3 链路需全量读 10-30 张拼图（20k+ tokens）+
        // 转录全文 + 提示词 + 评分写作，32768 会顶满导致读图时上下文超限中断。
        // maxTokens 默认 32768：报告本体实测 6-10k 字符（约 4-7k tokens），此前 16384
        // 在报告膨胀 + 上游思考共享输出预算时触发 finish_reason=length 截断
        // （Invalid arguments for report_result: Unterminated string）。
        models: [{ id: modelId, contextWindow: 128_000, input: ["text", "image"], maxTokens }],
    });
}

/**
 * 把 `models.json` 的配置叠加到内置 provider 上：额外模型追加，同 id 的替换内置模型，
 * `baseUrl` / `headers` 覆盖 provider 的对应字段。
 *
 * 保留 provider 自己的 `api` 实现，因为内置 provider 已经知道它的模型说哪种 API；
 * 模型条目仍可指定不同的 `api`，那时按它分派。
 */
async function applyOverrides(id: string, provider: Provider, config: ProviderConfig): Promise<Provider> {
    const baseUrl = config.baseUrl === undefined ? undefined : resolveConfigValue(config.baseUrl);
    const existing = provider.getModels();
    // 内置模型自带 api 与 baseUrl；新条目没写这两项时，从 provider 继承。
    const fallbackApi = existing[0]?.api ?? "openai-completions";
    const fallbackBaseUrl = baseUrl ?? provider.baseUrl ?? existing[0]?.baseUrl ?? "";

    const extra = (config.models ?? []).map((model) => {
        const resolvedBaseUrl = model.baseUrl === undefined ? fallbackBaseUrl : resolveConfigValue(model.baseUrl);
        return {
            id: model.id,
            name: model.name ?? model.id,
            api: model.api ?? fallbackApi,
            provider: id,
            baseUrl: resolvedBaseUrl,
            reasoning: model.reasoning ?? false,
            input: model.input ?? ["text"],
            cost: model.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: model.contextWindow ?? 128_000,
            maxTokens: model.maxTokens ?? 16_384,
            ...(model.headers === undefined ? {} : { headers: resolveHeaders(model.headers) }),
        };
    });

    const replaced = new Set(extra.map((model) => model.id));
    const merged = [...existing.filter((model) => !replaced.has(model.id)), ...extra];

    // 按每个模型的 api 分派，混合目录的 provider 需要这样。
    const apiMap: Record<string, ProviderStreamsLike> = {};
    for (const model of merged) {
        if (apiMap[model.api] !== undefined) continue;
        const implementation = await apiImplementation(model.api);
        if (implementation !== undefined) apiMap[model.api] = implementation;
    }
    if (Object.keys(apiMap).length === 0) {
        throw new Error("none of this provider's models has a known api implementation");
    }

    return createProvider({
        id,
        name: config.name ?? provider.name,
        baseUrl: baseUrl ?? provider.baseUrl,
        auth: provider.auth,
        headers: resolveHeaders(config.headers) ?? provider.headers,
        models: merged as never,
        api: apiMap as never,
    });
}

// ─── 加载 ─────────────────────────────────────────────────────────────────

export async function loadModels(path: string = MODELS_PATH): Promise<LoadedModels> {
    if (!existsSync(path)) {
        return { models: createModels(), defaultModel: undefined, problems: [{ provider: "*", reason: `no models file at ${path}` }] };
    }
    const raw = JSON.parse(await readFile(path, "utf8")) as ModelsFile;
    const models = createModels();
    const problems: { provider: string; reason: string }[] = [];

    for (const [id, config] of Object.entries(raw.providers ?? {})) {
        try {
            // 内置 id 修改已有 provider；其他 id 新增一个。
            const existing = await builtinProvider(id);
            if (existing !== undefined) {
                models.setProvider(await applyOverrides(id, existing, config));
                continue;
            }
            models.setProvider(await buildProvider(id, config));
        } catch (error) {
            problems.push({ provider: id, reason: error instanceof Error ? error.message : String(error) });
        }
    }

    const defaultModel = parseModelRef(raw.default);
    return { models, defaultModel, problems };
}

/** `provider/modelId` → `{ provider, modelId }`；按第一个斜杠切分，所以模型 id 里可以带斜杠。 */
export function parseModelRef(ref: string | undefined): { provider: string; modelId: string } | undefined {
    if (ref === undefined || ref.trim() === "") return undefined;
    const trimmed = ref.trim();
    const slash = trimmed.indexOf("/");
    if (slash <= 0 || slash === trimmed.length - 1) return undefined;
    return { provider: trimmed.slice(0, slash), modelId: trimmed.slice(slash + 1) };
}
