import { ConfigType, registerAs } from '@nestjs/config'

import { env, envNumber } from '~/global/env'

export const piToolsRegToken = 'pi-tools'

/**
 * 内置 MCP 工具配置（原 tools/tool-ocr 独立服务的 env 迁移而来）。
 *
 * 内置工具以 MCP StreamableHTTP 形态暴露在 /api/pi-tools/:code/mcp，
 * 注册进 pi_mcp_servers 后走控制面代理，链路与外部 MCP 一致。
 */
export const PiToolsConfig = registerAs(piToolsRegToken, () => ({
  ocr: {
    /** OXR 解析服务地址（compose 内网为 http://oxr:8000，本地联调为服务器映射端口） */
    baseUrl: env('OXR_BASE_URL', 'http://127.0.0.1:18000').replace(/\/+$/, ''),
    /** OXR api_key（当前 OXR 未启用强校验，接入网关后由部署侧更新） */
    apiKey: env('OXR_API_KEY', 'platform'),
    /** OXR 请求超时（OXR 冷启动首请求约 16s，留足余量） */
    timeoutMs: envNumber('OXR_TIMEOUT_MS', 90_000),
    /** 允许访问的对象键前缀（白名单，与平台网盘域一致） */
    keyPrefix: env('OXR_TOOL_KEY_PREFIX', 'netdisk/'),
    /** 单文件大小上限（与 pi_resources 的 2 MiB 限制对齐） */
    maxFileBytes: envNumber('OXR_TOOL_MAX_FILE_BYTES', 2 * 1024 * 1024),
  },
  speechTranscribe: {
    /** 语音转录服务地址（本地部署端口 8600） */
    baseUrl: env('STS_BASE_URL', 'http://127.0.0.1:8600').replace(/\/+$/, ''),
    /** 轮询总超时（转录任务可能耗时较长，默认 10 分钟） */
    timeoutMs: envNumber('STS_TIMEOUT_MS', 600_000),
    /** 轮询间隔（毫秒） */
    pollIntervalMs: envNumber('STS_POLL_INTERVAL_MS', 3_000),
    /** 允许访问的对象键前缀（白名单，与平台网盘域一致） */
    keyPrefix: env('STS_TOOL_KEY_PREFIX', 'netdisk/'),
    /** 单文件大小上限（视频/音频文件较大，默认 500 MiB） */
    maxFileBytes: envNumber('STS_TOOL_MAX_FILE_BYTES', 500 * 1024 * 1024),
  },
  videoFrame: {
    /** 视频抽帧服务地址（本地部署端口 8700） */
    baseUrl: env('VFS_BASE_URL', 'http://127.0.0.1:8700').replace(/\/+$/, ''),
    /** 轮询总超时（抽帧任务可能耗时较长，默认 10 分钟） */
    timeoutMs: envNumber('VFS_TIMEOUT_MS', 600_000),
    /** 轮询间隔（毫秒） */
    pollIntervalMs: envNumber('VFS_POLL_INTERVAL_MS', 3_000),
    /** 允许访问的对象键前缀（白名单，与平台网盘域一致） */
    keyPrefix: env('VFS_TOOL_KEY_PREFIX', 'netdisk/'),
    /** 单文件大小上限（视频文件较大，默认 500 MiB） */
    maxFileBytes: envNumber('VFS_TOOL_MAX_FILE_BYTES', 500 * 1024 * 1024),
    /** zip 解压安全限制：最大条目数 */
    maxZipEntries: envNumber('VFS_TOOL_MAX_ZIP_ENTRIES', 500),
    /** zip 解压安全限制：单文件最大解压大小（MiB） */
    maxZipEntrySize: envNumber('VFS_TOOL_MAX_ZIP_ENTRY_MB', 20),
  },
}))

export type IPiToolsConfig = ConfigType<typeof PiToolsConfig>
