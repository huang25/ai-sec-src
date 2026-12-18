import type { FastifyInstance } from 'fastify'
import { Injectable } from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'

export const PI_WORKFLOW_CORS_HEADERS = ['Last-Event-ID']

@Injectable()
export class PiArtifactHttpPolicy {
  constructor(adapters: HttpAdapterHost) {
    const server = adapters.httpAdapter.getInstance() as FastifyInstance
    server.addHook('onRoute', (route) => {
      if ((route.config as Record<string, unknown> | undefined)?.piRuntimeArtifact === true)
        // 产物上传接口：base64 后体积约为原始 1.37 倍，64MiB 原文 → ~90MiB 文本，给 96MiB 上限
        route.bodyLimit = 96 * 1024 * 1024
    })
  }
}
