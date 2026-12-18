// @napi-rs/canvas 提供 createCanvas / loadImage
import { createCanvas } from '@napi-rs/canvas'

/**
 * PDF 转图片服务：使用 pdfjs-dist + @napi-rs/canvas 将 PDF 每页渲染为 PNG。
 *
 * 依赖：
 *   pnpm add pdfjs-dist @napi-rs/canvas
 *
 * 安装命令（需关闭代理后在终端执行）：
 *   cd nest-admin && pnpm add pdfjs-dist @napi-rs/canvas
 */
import { Injectable, Logger } from '@nestjs/common'

// pdfjs-dist legacy build（兼容 Node.js 环境）
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'

interface RenderedPage {
  pageNumber: number
  buffer: Buffer
  width: number
  height: number
}

@Injectable()
export class PdfRenderService {
  private readonly logger = new Logger(PdfRenderService.name)

  /**
   * 将 PDF Buffer 渲染为每页 PNG Buffer。
   * @param pdfBuffer PDF 文件二进制
   * @param scale 渲染缩放比例（默认 2.0，即 2x 分辨率）
   * @returns 每页的 PNG Buffer 和尺寸
   */
  async renderPages(pdfBuffer: Buffer, scale = 2.0): Promise<RenderedPage[]> {
    const pages: RenderedPage[] = []

    // pdfjs-dist 在 Node.js 中需要禁用 worker（使用 fake worker）
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(pdfBuffer),
      // Node.js 环境下使用主线程渲染
      disableWorker: true,
      isEvalSupported: false,
    } as any)

    const doc = await loadingTask.promise
    const numPages = doc.numPages

    for (let i = 1; i <= numPages; i++) {
      try {
        pages.push(await this.renderDocPage(doc, i, scale))
      }
      catch (err) {
        this.logger.error(`渲染第 ${i} 页失败: ${err}`)
        throw new Error(`PDF 第 ${i} 页渲染失败`)
      }
    }

    try {
      await (loadingTask as any).destroy()
    }
    catch {
      /* ignore */
    }

    return pages
  }

  /**
   * 只渲染指定页（首次预览懒生成用）：加载一次 PDF、渲染一页后立即释放。
   */
  async renderPage(pdfBuffer: Buffer, pageNumber: number, scale = 2.0): Promise<RenderedPage> {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(pdfBuffer),
      disableWorker: true,
      isEvalSupported: false,
    } as any)

    const doc = await loadingTask.promise
    try {
      if (pageNumber < 1 || pageNumber > doc.numPages)
        throw new Error(`页码 ${pageNumber} 超出范围（共 ${doc.numPages} 页）`)
      return await this.renderDocPage(doc, pageNumber, scale)
    }
    finally {
      try {
        await (loadingTask as any).destroy()
      }
      catch {
        /* ignore */
      }
    }
  }

  /** 单页渲染核心（renderPages / renderPage 共用，避免两处逻辑漂移） */
  private async renderDocPage(doc: pdfjs.PDFDocumentProxy, pageNumber: number, scale: number): Promise<RenderedPage> {
    const page = await doc.getPage(pageNumber)
    const viewport = page.getViewport({ scale })

    const canvas = createCanvas(viewport.width, viewport.height)
    const ctx = canvas.getContext('2d')

    // 白色背景（PDF 默认透明，渲染为白底）
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, viewport.width, viewport.height)

    await page.render({
      canvasContext: ctx as any,
      viewport,
    } as any).promise

    const buffer = canvas.toBuffer('image/png')
    page.cleanup()
    return { pageNumber, buffer, width: viewport.width, height: viewport.height }
  }

  /** 获取 PDF 页数（不渲染） */
  async getPageCount(pdfBuffer: Buffer): Promise<number> {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(pdfBuffer),
      disableWorker: true,
      isEvalSupported: false,
    } as any)
    const doc = await loadingTask.promise
    const count = doc.numPages
    try {
      await (loadingTask as any).destroy()
    }
    catch {
      /* ignore */
    }
    return count
  }
}
