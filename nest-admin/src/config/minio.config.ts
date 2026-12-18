import { ConfigType, registerAs } from '@nestjs/config'

import { env, envBoolean, envNumber } from '~/global/env'

export const minioRegToken = 'minio'

/** 解析 MINIO_ENDPOINT，兼容 http://host:port 与 host:port 两种写法 */
function parseEndpoint(raw: string) {
  const value = /^https?:\/\//.test(raw) ? raw : `http://${raw}`
  const url = new URL(value)
  return {
    endPoint: url.hostname,
    port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
    useSSL: url.protocol === 'https:',
  }
}

export const MinioConfig = registerAs(minioRegToken, () => {
  const endpoint = parseEndpoint(env('MINIO_ENDPOINT', '127.0.0.1:9000'))

  return {
    /** S3 API 地址（注意不是 9001 控制台端口） */
    endPoint: endpoint.endPoint,
    port: endpoint.port,
    useSSL: envBoolean('MINIO_SECURE', endpoint.useSSL),
    accessKey: env('MINIO_ACCESS_KEY'),
    secretKey: env('MINIO_SECRET_KEY'),
    bucket: env('MINIO_BUCKET', 'ai-sec'),
    region: env('MINIO_REGION', 'us-east-1'),
    /** 分片大小，流式上传时单分片内存占用上限 */
    partSize: envNumber('MINIO_PART_SIZE_MB', 16) * 1024 * 1024,
    /** 对象访问域名（nginx 反代/CDN），留空则使用预签名 URL */
    publicDomain: env('MINIO_PUBLIC_DOMAIN'),
    /** 文件访问预签名有效期（秒），默认 12 小时 */
    presignExpire: envNumber('MINIO_PRESIGN_TTL_SEC', 12 * 60 * 60),
    /** 单文件大小上限（byte），默认 100MB */
    maxFileSize: envNumber('MINIO_MAX_FILE_SIZE', 100 * 1024 * 1024),
  }
})

export type IMinioConfig = ConfigType<typeof MinioConfig>
