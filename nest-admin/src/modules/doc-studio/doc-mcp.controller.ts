import { Body, Controller, Headers, Post, UnauthorizedException } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Bypass } from '~/common/decorators/bypass.decorator'
import { Timeout } from '~/common/decorators/timeout.decorator'
import { env } from '~/global/env'
import { Public } from '../auth/decorators/public.decorator'
import { DOC_MCP_CONTEXT_HEADER, verifyDocMcpContext } from '../pi-workflows/doc-mcp-context'
import { DocExecutionService } from './doc-execution.service'
import { DOC_TEMPLATE_COMPILE_WORKFLOW_NAME, DocTemplateCompileWorkflowService } from './doc-template-compile-workflow.service'

const CONTENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fields'],
  properties: {
    fields: { type: 'object', description: '键严格对应模板字段；文本是字符串，动态表是行对象数组。人工字段不传。' },
    evidence: { type: 'object', description: '必填字段来源：{字段键:[{materialId,locator,quote?}]}；必须引用read_material返回的真实定位。' },
  },
}
const noArgs = { type: 'object', additionalProperties: false, properties: {} }
const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fields'],
  properties: {
    fields: {
      type: 'array',
      maxItems: 1000,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key'],
        properties: {
          key: { type: 'string', maxLength: 100 },
          label: { type: 'string', maxLength: 100 },
          hint: { type: 'string', maxLength: 1000 },
          guide: { type: 'string', maxLength: 2000 },
          policy: { type: 'string', enum: ['required', 'optional', 'manual'] },
          tick: { type: 'boolean' },
          columns: {
            type: 'array',
            maxItems: 50,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['key'],
              properties: {
                key: { type: 'string', maxLength: 100 },
                label: { type: 'string', maxLength: 100 },
                required: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
    sections: {
      type: 'array',
      maxItems: 200,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['heading'],
        properties: {
          heading: { type: 'string', maxLength: 200 },
          guide: { type: 'string', maxLength: 2000 },
          policy: { type: 'string', enum: ['required', 'optional', 'manual'] },
        },
      },
    },
    notes: { type: 'string', maxLength: 2000 },
  },
}
export const DOC_MCP_TOOLS = [
  { name: 'analyze_template', description: '读取当前运行已授权模板的确定性解析结果：候选字段、写入类型、勾选项、章节与警告。只读，不试渲染、不生成版本。', inputSchema: noArgs },
  { name: 'apply_template_review', description: '提交 AI 对候选字段的语义审阅：只允许调整 label/hint/guide/policy、勾选默认值、动态表列名与必填性，以及章节填写指南。不能新增字段、修改写入类型或地址。', inputSchema: REVIEW_SCHEMA },
  { name: 'compile_template', description: '定稿当前运行已授权的模板批次：合并已提交的 AI 语义建议，执行确定性试渲染、静态验收并生成不可变版本。模型不能指定模板、对象键、字段映射或用户身份。', inputSchema: noArgs },
  { name: 'get_template_contract', description: '读取当前文档任务锁定的模板版本、字段规则、用户指定值与素材清单。不能选择其他任务或模板。', inputSchema: noArgs },
  { name: 'extract_materials', description: '按当前任务授权清单增量提取素材，返回每份素材的状态和页段数。只读原件，后续通过read_material读取缓存。', inputSchema: noArgs },
  { name: 'read_material', description: '分页读取已提取素材及来源定位。先调用extract_materials。offset/limit为字符偏移，继续读取nextOffset直到null。', inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['materialId'],
    properties: {
      materialId: { type: 'string' },
      offset: { type: 'integer', minimum: 0, default: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 20000, default: 12000 },
    },
  } },
  { name: 'check_document_content', description: '检查结构化内容的必填字段、用户指定值、人工区、动态表和素材来源证据；返回真实缺项与错误，不生成文件。', inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['content'],
    properties: { content: CONTENT_SCHEMA },
  } },
  { name: 'render_document', description: '自动填充当前锁定模板并执行内容与OOXML静态验收；通过后保存DOCX并返回可信resultId。缺项返回needs_input，不交付。不要在artifacts传远程路径。', inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['content'],
    properties: { content: CONTENT_SCHEMA },
  } },
]

const COMPILE_TOOLS = new Set(['analyze_template', 'apply_template_review', 'compile_template'])
const GENERATION_TOOLS = new Set(['get_template_contract', 'extract_materials', 'read_material', 'check_document_content', 'render_document'])
const TOOL_SCOPE_HINT = '模板编制只需要 analyze_template / apply_template_review / compile_template；文档生成只需要 get_template_contract / extract_materials / read_material / check_document_content / render_document'

interface RpcRequest {
  jsonrpc: string
  id?: string | number
  method: string
  params?: { name?: string, arguments?: Record<string, unknown> }
}

/** Private HTTP MCP adapter; only discovery is anonymous. Data calls require signed run scope. */
@ApiTags('Doc Studio MCP')
@Controller('doc-studio')
export class DocMcpController {
  constructor(
    private readonly executions: DocExecutionService,
    private readonly templateCompilations: DocTemplateCompileWorkflowService,
  ) {}

  @Public()
  @Bypass()
  @Timeout(120000)
  @Post('mcp')
  async mcp(@Body() body: RpcRequest, @Headers(DOC_MCP_CONTEXT_HEADER) token?: string) {
    if (!body || Array.isArray(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string')
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }
    const reply = (result: unknown) => ({ jsonrpc: '2.0', ...(body.id !== undefined ? { id: body.id } : {}), result })
    if (body.method === 'initialize')
      return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'doc-engine', version: '1.0.0' } })
    if (body.method === 'notifications/initialized')
      return reply({})
    if (body.method === 'tools/list')
      return reply({ tools: DOC_MCP_TOOLS })
    if (body.method !== 'tools/call')
      return { jsonrpc: '2.0', id: body.id ?? null, error: { code: -32601, message: 'Method not found' } }
    let context: ReturnType<typeof verifyDocMcpContext>
    try {
      context = verifyDocMcpContext(token, env('PI_RUNTIME_TASK_SECRET', ''))
    }
    catch { throw new UnauthorizedException('缺少有效的文档运行授权') }
    const name = body.params?.name
    const args = body.params?.arguments ?? {}
    if (!args || typeof args !== 'object' || Array.isArray(args))
      return { jsonrpc: '2.0', id: body.id ?? null, error: { code: -32602, message: 'arguments must be an object' } }
    // 两个工作流共用同一 MCP 端点，但工具权限互斥：编制流程不能用文档生成工具，
    // 反之亦然。这里先按运行的工作流派发，避免模型拿到与工作流无关的授权错误。
    const allowedTools = context.workflowName === DOC_TEMPLATE_COMPILE_WORKFLOW_NAME ? COMPILE_TOOLS : GENERATION_TOOLS
    if (name === undefined || (!COMPILE_TOOLS.has(name) && !GENERATION_TOOLS.has(name)))
      return { jsonrpc: '2.0', id: body.id ?? null, error: { code: -32602, message: 'Unknown document tool' } }
    if (!allowedTools.has(name))
      return reply({ content: [{ type: 'text', text: `工具 ${name} 不适用于当前工作流 ${context.workflowName}；${TOOL_SCOPE_HINT}` }], isError: true })
    try {
      let result: unknown
      switch (name) {
        case 'analyze_template': {
          result = await this.templateCompilations.analyze(context)
          break
        }
        case 'apply_template_review': {
          result = await this.templateCompilations.applyReview(context, args)
          break
        }
        case 'compile_template': {
          result = await this.templateCompilations.execute(context)
          break
        }
        case 'get_template_contract': {
          result = await this.executions.getContract(context)
          break
        }
        case 'extract_materials': {
          result = await this.executions.extract(context)
          break
        }
        case 'read_material': {
          result = await this.executions.readMaterial(context, String(args.materialId ?? ''), (args.offset ?? 0) as number, (args.limit ?? 12000) as number)
          break
        }
        case 'check_document_content': {
          result = await this.executions.checkContent(context, args.content)
          break
        }
        case 'render_document': {
          result = await this.executions.render(context, args.content)
          break
        }
        default: return { jsonrpc: '2.0', id: body.id ?? null, error: { code: -32602, message: 'Unknown document tool' } }
      }
      return reply({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false })
    }
    catch (error: any) {
      // No stack, credentials, object paths or untrusted exception objects are exposed to the model.
      const message = error?.getStatus?.() && error.getStatus() < 500
        ? String(error.message)
        : '文档工具执行失败，请查看平台日志或重新提交'
      return reply({ content: [{ type: 'text', text: message }], isError: true })
    }
  }
}
