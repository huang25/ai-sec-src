import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'

import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, IsNull, Repository } from 'typeorm'
import * as XLSX from 'xlsx'

import { assertDayRange, dayRangeBounds } from '~/common/utils/day-range'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { PiResourceGrant, PiResourceService } from '~/modules/pi-workflows/pi-resource.service'
import { PiRunEntity, PiRunStatus } from '~/modules/pi-workflows/pi-run.entity'
import { PiScopeService } from '~/modules/pi-workflows/pi-scope.service'
import { PiWorkflowService } from '~/modules/pi-workflows/pi-workflow.service'
import { DictItemService } from '~/modules/system/dict-item/dict-item.service'
import { UserService } from '~/modules/user/user.service'

import { DrugRecognizeMode } from './drug.dto'
import { PdfRenderService } from './pdf-render.service'
import { PharmacyDrugEntity } from './pharmacy-drug.entity'
import { MATERIAL_PAGE_CATEGORY } from './pharmacy-material.constants'
import { PharmacyMaterialEntity } from './pharmacy-material.entity'
import { PharmacyReviewLogEntity } from './pharmacy-review-log.entity'

/** 审核节点顺序：node 直接存角色编码（goods/quality/it）；stored 为入库终态编码（非审批角色） */
const REVIEW_NODES = ['goods', 'quality', 'it', 'stored'] as const

/** 节点显示名对应的数据字典类型编码（项 value=节点编码，项 label=显示名） */
const NODE_DICT_CODE = 'reviewNode'

/**
 * 导入去重口径：取文件名去掉 `.pdf`、去首尾空白、忽略大小写作为「药品名」比较键。
 * 只比文件名（导入时还没有识别结果），不做模糊匹配：`a b.pdf` 与 `a  b.pdf` 视为不同药品。
 */
export function normalizeImportFileName(fileName: string) {
  return fileName.replace(/\.pdf$/i, '').trim().toLowerCase()
}

/**
 * 节点显示名保底（数据字典未配置/查询失败时的显示口径，是节点中文名的唯一写死处）。
 * 界面展示默认取数据字典「核对节点」的项 label，字典缺失时才用这里的保底中文。
 */
const NODE_LABEL_FALLBACK: Record<string, string> = {
  goods: '商品部录入',
  quality: '质检部复核',
  it: 'IT部确认',
  stored: '数据库入库',
}

/** 首营药品信息提取工作流（工作流管理里发布，submit 自动取最新版本） */
const RECOGNIZE_WORKFLOW_NAME = 'First-Time_Drug_Information_Extraction'

/** 导入一次可上传任意多份 PDF，但每个识别工作流最多处理这么多份，超出按组提交 */
const RECOGNIZE_BATCH_SIZE = 5

/**
 * 恢复中（用户已点「继续」、正在派发/执行）停留超过这个时长仍无进展，就把药品判为「识别失败」。
 * 中断（interrupted）不走宽限：药品页没有「继续」入口，停在中转态只会让人以为还在识别。
 */
const RECOGNIZE_INTERRUPT_STALE_MS = 30 * 60 * 1000

/** 中断码 → 给用户看的失败原因；未知码回落到码本身，方便按码查日志 */
const INTERRUPTION_REASONS: Record<string, string> = {
  LEASE_EXPIRED: '执行进程已失联',
  RECOVERY_QUOTA_EXHAUSTED: '账号或上游额度不足',
  RECOVERY_BUDGET_EXHAUSTED: '执行时间或次数已用尽',
  RECOVERY_INCOMPATIBLE: '原执行契约已变化',
  RECOVERY_RECONCILIATION_REQUIRED: '工具结果不明，需人工核对',
  RECOVERY_DECLARATION_EXPIRED: '恢复声明已过期',
  WORKER_SHUTDOWN: '执行进程被停止',
  MODEL_TIMEOUT: '模型调用超时',
}

/**
 * 药品名称取「品名」（code = genericName）字段值。
 * 识别落库与人工核对暂存共用这一条口径：列表、页头标题、切换药品下拉、导入查重都读
 * pharmacy_drugs.name，只改 form_data 不改这里，页面就会继续显示建档时的旧名字。
 */
function drugNameFromFields(fields: Array<{ code: string, value: unknown }>): string {
  const hit = fields.find(item => item.code === 'genericName')
  const value = typeof hit?.value === 'string' ? hit.value.trim() : ''
  return value.slice(0, 300)
}

function interruptionReason(run: PiRunEntity): string {
  const code = run.interruptionCode || ''
  return INTERRUPTION_REASONS[code] || code || '原因未知'
}

/** 识别模式写入 task 的提示词行：技能正文据此在自适应(fast)/精准(precise)流程间切换 */
const RECOGNIZE_MODE_LINE: Record<DrugRecognizeMode, string> = {
  fast: '识别模式：fast',
  precise: '识别模式：precise',
}

/**
 * 「已核对」直接复用审核日志 `pharmacy_review_logs`：`review()` 通过时先流转节点再写日志，
 * 故日志 node 是「流转后的节点」——按此反推实际操作节点（quality 的通过日志来自 goods，依此类推）。
 * stored 不是审批角色，其 key 仅用于兼容历史入库日志。
 */
const ACTED_NODE_BY_LOG: Record<string, string> = { quality: 'goods', it: 'quality', stored: 'it' }

/** 「已核对」存在性条件：该药品在指定日志节点（流转后节点）上有通过记录 */
const REVIEWED_EXISTS_SQL = `EXISTS (SELECT 1 FROM public.pharmacy_review_logs rl WHERE rl.drug_id = d.id AND rl.action = :passAction AND rl.node IN (:...loggedNodes))`

/**
 * 「最后操作时间」排序：该药品在全部节点上最近一次任意动作（通过/驳回/暂存）的时间。
 * 注意与存在性条件的差别：队列归属只认「通过」，展示的时间按「最后一次操作」（与「操作记录」弹窗同源）。
 */
const LAST_ACTION_AT_SQL = `(SELECT MAX(rl.created_at) FROM public.pharmacy_review_logs rl WHERE rl.drug_id = d.id)`

@Injectable()
export class DrugService {
  private readonly logger = new Logger(DrugService.name)
  /** 同一页首次预览并发请求去重：<drugId>:<page> → 渲染任务 */
  private readonly pageRenderInflight = new Map<string, Promise<string>>()

  constructor(
    @InjectRepository(PharmacyDrugEntity) private readonly drugs: Repository<PharmacyDrugEntity>,
    @InjectRepository(PharmacyReviewLogEntity) private readonly reviewLogs: Repository<PharmacyReviewLogEntity>,
    @InjectRepository(PharmacyMaterialEntity) private readonly materials: Repository<PharmacyMaterialEntity>,
    private readonly scope: PiScopeService,
    private readonly minio: MinioService,
    private readonly pdfRender: PdfRenderService,
    private readonly dataSource: DataSource,
    private readonly resources: PiResourceService,
    private readonly workflows: PiWorkflowService,
    private readonly dictItems: DictItemService,
    private readonly users: UserService,
  ) {}

  /**
   * 全量节点显示名映射（node 编码 → 显示名）：数据字典「核对节点」(reviewNode)
   * 中 value=编码的启用项 label 优先，字典缺失/查询失败时回退 NODE_LABEL_FALLBACK。
   * 供列表/详情一并返回给前端展示（角色仅承担权限过滤，不再提供显示名）。
   */
  async nodeLabels(): Promise<Record<string, string>> {
    let labelByValue = new Map<string, string>()
    try {
      const dictRows = (await this.dictItems.listByCode(NODE_DICT_CODE)).filter(item => item.status === 1)
      labelByValue = new Map(dictRows.map(item => [item.value, item.label]))
    }
    catch (err) {
      this.logger.warn(`核对节点字典查询失败，使用保底显示名: ${err}`)
    }
    const labels: Record<string, string> = {}
    for (const node of REVIEW_NODES)
      labels[node] = labelByValue.get(node) || NODE_LABEL_FALLBACK[node] || node
    return labels
  }

  /** 单个节点的显示名（错误提示等场景；解析口径同 nodeLabels） */
  async nodeLabel(node: string): Promise<string> {
    const labels = await this.nodeLabels()
    return labels[node] || NODE_LABEL_FALLBACK[node] || node
  }

  /**
   * 分页列表（不按租户过滤），按列表口径分队列：
   * - 待核对（默认）：admin 查审核未结束的全部数据（排除已入库 stored）；部门角色只查当前审批节点
   *   为自己节点的数据（it 角色额外可见 stored 终态——终审节点，入库后仍归 IT 查询）。
   * - 已核对：admin 查被任一节点通过核对过的数据；部门角色只看自己节点通过核对过的数据
   *   （IT 为终审节点只能暂存、没有通过记录，已核对为空）。按最后操作时间倒序。
   * - 待入库 / 已入库（管理员 / IT 终审视角）：按 node 是否为 stored 区分。
   * - 全量（`scope: 'all'`）：不按队列/节点收敛，用于资料管理「切换药品」下拉等需要列全部药品的场景。
   * 「最后操作时间」= 该药品全部节点上最近一次任意动作（通过/驳回/暂存），与「操作记录」弹窗同源。
   */
  async paginate(userId: number, roles: string[] | undefined, dto: { search?: string, status?: string, node?: string, reviewState?: string, storeState?: string, scope?: 'queue' | 'all', startDate?: string, endDate?: string, page: number, pageSize: number }) {
    const qb = this.drugs.createQueryBuilder('d')
      .where('d.deletedAt IS NULL')
    if (dto.search) {
      qb.andWhere('(d.name ILIKE :kw OR d.source_file_name ILIKE :kw)', { kw: `%${dto.search}%` })
    }
    // 导入时间区间（含首尾两天，按北京时间切日）：对所有队列口径生效
    assertDayRange(dto.startDate, dto.endDate)
    const dayRange = dayRangeBounds(dto.startDate, dto.endDate)
    if (dayRange.start) {
      qb.andWhere('d.created_at >= :createdFrom', { createdFrom: dayRange.start })
    }
    if (dayRange.endExclusive) {
      qb.andWhere('d.created_at < :createdTo', { createdTo: dayRange.endExclusive })
    }

    const roleList = roles || []
    const isAdmin = roleList.includes('admin')
    const storeState = dto.storeState === 'inStore' || dto.storeState === 'toStore' ? dto.storeState : null
    const reviewed = !storeState && dto.reviewState === 'reviewed'
    // 审批节点直接用角色编码过滤（node 即角色 value）；stored 为终态非审批角色
    const myNodes = (REVIEW_NODES as readonly string[]).filter(node => node !== 'stored' && roleList.includes(node))
    // IT 部为终审节点：入库后的数据（stored）仍归 IT 角色查询
    if (myNodes.includes('it'))
      myNodes.push('stored')
    /** 只有审批节点会产生「通过」记录（stored 是终态）；IT 只能暂存，故其已核对为空 */
    const passNodes = myNodes.filter(node => node !== 'stored')
    const nodeLabels = await this.nodeLabels()

    if (dto.scope === 'all') {
      // 全量口径（资料管理「切换药品」下拉）：不按队列与审批节点收敛，只保留软删 + 状态筛选
      if (dto.status && dto.status !== 'all')
        qb.andWhere('d.status = :status', { status: dto.status })
      qb.orderBy('d.created_at', 'DESC')
    }
    else if (storeState) {
      // 入库队列：管理员看全部，部门角色仍限自己节点（IT 的 stored 归其查询）
      if (!isAdmin) {
        if (!myNodes.length)
          return { items: [], total: 0, page: dto.page, pageSize: dto.pageSize, nodeLabels }
        qb.andWhere('d.node IN (:...myNodes)', { myNodes })
      }
      qb.andWhere(storeState === 'inStore' ? `d.node = 'stored'` : `d.node <> 'stored'`)
      if (dto.status && dto.status !== 'all')
        qb.andWhere('d.status = :status', { status: dto.status })
      if (dto.node && dto.node !== 'all')
        qb.andWhere('d.node = :node', { node: dto.node })
      qb.orderBy(storeState === 'inStore' ? 'd.updated_at' : 'd.created_at', 'DESC')
    }
    else if (reviewed) {
      // 角色范围只认自己节点的通过记录；管理员不限（IT 只能暂存，命中范围为空）
      const actedNodes = isAdmin ? Object.values(ACTED_NODE_BY_LOG) : passNodes
      let loggedNodes = Object.keys(ACTED_NODE_BY_LOG).filter(node => actedNodes.includes(ACTED_NODE_BY_LOG[node]))
      // 已核对下节点下拉筛的是「核对节点」（=操作节点），换算成日志里的流转后节点
      if (isAdmin && dto.node && dto.node !== 'all')
        loggedNodes = loggedNodes.filter(node => ACTED_NODE_BY_LOG[node] === dto.node)
      if (!loggedNodes.length)
        return { items: [], total: 0, page: dto.page, pageSize: dto.pageSize, nodeLabels }
      qb.andWhere(REVIEWED_EXISTS_SQL, { passAction: 'pass', loggedNodes })
      if (dto.status && dto.status !== 'all')
        qb.andWhere('d.status = :status', { status: dto.status })
      qb.orderBy(LAST_ACTION_AT_SQL, 'DESC', 'NULLS LAST')
    }
    else {
      if (!isAdmin) {
        if (!myNodes.length)
          return { items: [], total: 0, page: dto.page, pageSize: dto.pageSize, nodeLabels }
        qb.andWhere('d.node IN (:...myNodes)', { myNodes })
      }
      else {
        // 管理员待核对 = 审核未结束（已入库终态不再出现在待办里）
        qb.andWhere(`d.node <> 'stored'`)
      }
      if (dto.status && dto.status !== 'all')
        qb.andWhere('d.status = :status', { status: dto.status })
      if (dto.node && dto.node !== 'all')
        qb.andWhere('d.node = :node', { node: dto.node })
      qb.orderBy('d.created_at', 'DESC')
    }
    qb.skip((dto.page - 1) * dto.pageSize).take(dto.pageSize)

    const [items, total] = await qb.getManyAndCount()
    await this.syncRecognition(items)

    // 附带每个药品的「药品分类」「生产企业」字段值（列表/资料管理药品切换器展示用）：
    // 从 form_data JSON 取（识不到则为空，不额外维护字段表）。生产企业用于区分同名药品——
    // 库里同名不同厂商是不同的药品，下拉只显示名字会让人无法分辨。
    const categories = new Map<string, string>()
    const manufacturers = new Map<string, string>()
    if (items.length) {
      const formRows = await this.drugs.find({
        where: { id: In(items.map(d => d.id)) },
        select: ['id', 'formData'],
      })
      for (const row of formRows) {
        const fields = (row.formData as { fields?: Array<{ code: string, value: unknown }> } | null)?.fields || []
        const hit = fields.find(f => ['drugCategory', 'category'].includes(f.code))
        if (hit?.value != null && String(hit.value).trim() !== '')
          categories.set(row.id, String(hit.value))
        const maker = fields.find(f => f.code === 'manufacturer')
        if (maker?.value != null && String(maker.value).trim() !== '')
          manufacturers.set(row.id, String(maker.value).trim())
      }
    }

    // 已核对 / 待入库 / 已入库：按审核日志批量取每个药品「最后操作」的节点与时间
    const reviewInfo = (storeState || reviewed)
      ? await this.loadReviewedInfo(items.map(drug => drug.id))
      : new Map<string, { reviewedNode: string | null, reviewedAt: string | null }>()

    return {
      items: items.map((drug) => {
        const review = reviewInfo.get(drug.id) || { reviewedNode: null, reviewedAt: null }
        return {
          ...drug,
          category: categories.get(drug.id) || '',
          manufacturer: manufacturers.get(drug.id) || '',
          ...review,
        }
      }),
      total,
      page: dto.page,
      pageSize: dto.pageSize,
      nodeLabels,
    }
  }

  /**
   * 批量取「最后操作时间」信息（操作节点 + 时间），与「操作记录」弹窗同源：
   * 查审核日志按「药品 + 日志节点 + 动作」聚合，再由日志节点反推操作节点（仅 pass 需要反推）。
   */
  private async loadReviewedInfo(drugIds: string[]) {
    const info = new Map<string, { reviewedNode: string | null, reviewedAt: string | null }>()
    if (!drugIds.length)
      return info
    const rows = await this.reviewLogs.createQueryBuilder('rl')
      .select('rl.drugId', 'drugId')
      .addSelect('rl.node', 'node')
      .addSelect('rl.action', 'action')
      .addSelect('MAX(rl.createdAt)', 'reviewedAt')
      .where('rl.drugId IN (:...drugIds)', { drugIds })
      .groupBy('rl.drugId')
      .addGroupBy('rl.node')
      .addGroupBy('rl.action')
      .getRawMany<{ drugId: string, node: string, action: string, reviewedAt: Date | string }>()
    return this.reviewedInfoFromRows(rows)
  }

  /** 审核日志聚合行 → 药品维度的最后操作节点/时间（纯函数，便于单测） */
  private reviewedInfoFromRows(rows: Array<{ drugId: string, node: string, action: string, reviewedAt: Date | string }>) {
    const info = new Map<string, { reviewedNode: string | null, reviewedAt: string | null }>()
    for (const row of rows) {
      // 只有「通过」会把节点往后流转，驳回/暂存的 node 已经是实际操作节点
      const actedNode = row.action === 'pass' ? (ACTED_NODE_BY_LOG[row.node] || row.node) : row.node
      const reviewedAt = new Date(row.reviewedAt).toISOString()
      const current = info.get(row.drugId)
      if (!current || reviewedAt > (current.reviewedAt || ''))
        info.set(row.drugId, { reviewedNode: actedNode, reviewedAt })
    }
    return info
  }

  /**
   * 导出药品列表（仅 admin / IT 角色）：
   * 固定筛选 识别状态=已识别、审核节点=it（不含 stored），行按创建时间倒序；
   * 列 = 字典 drugExportFields 的启用项（按 orderNo 升序），值取 form_data 单层 JSON。
   */
  async exportDrugs(roles: string[] | undefined): Promise<{ fileName: string, content: Buffer }> {
    const roleList = roles || []
    if (!roleList.includes('admin') && !roleList.includes('it'))
      throw new ForbiddenException(`仅管理员与${await this.nodeLabel('it')}角色可导出药品数据`)

    const items = (await this.dictItems.listByCode('drugExportFields')).filter(item => item.status === 1)
    if (!items.length)
      throw new BadRequestException('药品导出字段未配置或已全部停用')

    const drugs = await this.drugs.find({
      where: { status: '已识别', node: 'it', deletedAt: IsNull() },
      order: { createdAt: 'DESC' },
    })

    const rows: string[][] = [items.map(item => item.label)]
    for (const drug of drugs) {
      const fields = (drug.formData as { fields?: Array<{ code: string, value: unknown }> } | null)?.fields || []
      const byCode = new Map(fields.map(field => [field.code, field.value]))
      rows.push(items.map((item) => {
        const value = byCode.get(item.value)
        if (value == null)
          return ''
        return Array.isArray(value) ? value.map(v => String(v)).join('、') : String(value)
      }))
    }

    // 列宽按表头与内容自适应（中文按 2 个字符宽度计），避免打开后全部挤成默认窄列
    const visualLength = (text: string) => [...text].reduce((width, ch) => width + (ch.codePointAt(0)! > 255 ? 2 : 1), 0)
    const sheet = XLSX.utils.aoa_to_sheet(rows)
    sheet['!cols'] = items.map((item, index) => {
      const longest = Math.max(visualLength(item.label), ...rows.slice(1).map(row => visualLength(row[index])))
      return { wch: Math.min(Math.max(longest, 8), 50) }
    })
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, sheet, '药品导出')
    const content = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer

    const stamp = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date()).replace(/\D/g, '')
    return { fileName: `药品导出_${stamp}.xlsx`, content }
  }

  /** 详情：药品 + form_data JSON（字段定义/值/溯源）+ 每页图片代理 URL（前端从 JSON 动态构建表单） */
  async detail(userId: number, id: string) {
    const drug = await this.requireDrug(id)
    await this.syncRecognition([drug])

    const pages = drug.pages || 1
    const pageImages = Array.from({ length: pages }, (_, i) => ({
      page: i + 1,
      url: `/api/pharmacy-drug/${id}/page/${i + 1}`,
    }))

    return {
      ...drug,
      pageImages,
      formData: drug.formData,
      nodeLabels: await this.nodeLabels(),
    }
  }

  /** 导入权限：仅 admin / goods（商品部），与产品口径、前端按钮显隐同口径 */
  private async assertCanImport(roles: string[] | undefined) {
    const roleList = roles || []
    if (!roleList.includes('admin') && !roleList.includes('goods'))
      throw new ForbiddenException(`仅管理员与${await this.nodeLabel('goods')}角色可导入药品资料`)
  }

  /** 已占用的药品名：key 是去重口径（见 normalizeImportFileName），value 是库里存的原名 */
  private async existingDrugNames(): Promise<Map<string, string>> {
    const rows = await this.drugs.find({ where: { deletedAt: IsNull() }, select: { name: true } })
    return new Map(rows.map(row => [normalizeImportFileName(row.name || ''), row.name || '']))
  }

  /**
   * 导入前查重（只读、不落库）：前端选完文件后先调它，命中就弹确认框把「将跳过」提前告知。
   * 服务端导入时仍会再查一次——这里不承担最终去重职责，防并发与绕过。
   */
  async checkImportDuplicates(fileNames: string[], roles: string[] | undefined) {
    await this.assertCanImport(roles)
    const taken = await this.existingDrugNames()
    const duplicates = (fileNames || [])
      .map(fileName => ({ fileName, key: normalizeImportFileName(fileName || '') }))
      .filter(item => taken.has(item.key))
      .map(item => ({ fileName: item.fileName, existingName: taken.get(item.key)! }))
    return { duplicates }
  }

  /** 批量导入 PDF：仅 admin / goods（商品部）角色可导入；逐份上传/建档，再按 RECOGNIZE_BATCH_SIZE 份一组提交首营提取工作流 */
  async importPdf(files: { buffer: Buffer, fileName: string, mimetype: string, size: number }[], userId: number, roles: string[] | undefined, mode: DrugRecognizeMode = 'fast') {
    await this.assertCanImport(roles)
    if (!files.length)
      throw new BadRequestException('缺少 PDF 文件')

    const { tenantId } = await this.scope.resolve(userId)
    const created: { drugId: string, pageCount: number, entity: PharmacyDrugEntity }[] = []

    // 按文件名去重：与全平台未删除药品比较（药品台账共享，只比自己的会漏掉别人导过的同一份）。
    // 同一次导入里重复出现的文件名也只保留第一份。
    const takenNames = await this.existingDrugNames()
    const skipped: { fileName: string, reason: string }[] = []

    for (const file of files) {
      if (file.buffer.length === 0)
        throw new BadRequestException('上传文件为空')
      const ext = extname(file.fileName || '').toLowerCase()
      if (ext !== '.pdf')
        throw new BadRequestException('仅支持 PDF 文件')

      const nameKey = normalizeImportFileName(file.fileName || '')
      if (takenNames.has(nameKey)) {
        skipped.push({ fileName: file.fileName, reason: '已存在同名药品，已跳过（如需重新导入请先删除同名药品）' })
        continue
      }
      takenNames.set(nameKey, file.fileName.replace(/\.pdf$/i, '').trim())

      const drugId = randomUUID()

      // 1. 上传 PDF 原文件到 MinIO（netdisk/ 前缀复用 PI 资源注册）
      const fileKey = `netdisk/pharmacy/${userId}/${drugId}-original.pdf`
      await this.minio.put(fileKey, file.buffer, file.buffer.length, {
        userMetadata: { 'uploader-id': String(userId) },
        contentType: 'application/pdf',
      })

      // 2. 只读取页数（不渲染）：页面 PNG 交给首次预览懒生成，避免阻塞导入响应
      let pageCount = 1
      try {
        pageCount = await this.pdfRender.getPageCount(file.buffer)
      }
      catch (err) {
        this.logger.error(`PDF 页数读取失败，按 1 页建档: ${err}`)
      }

      // 4. 创建药品记录
      await this.drugs.insert({
        id: drugId,
        tenantId,
        name: file.fileName.replace(/\.pdf$/i, ''),
        status: '待识别',
        sourceFileName: file.fileName.slice(0, 500),
        createdBy: userId,
        fileSize: file.size,
        fileKey,
        pages: pageCount,
        node: 'goods',
      })

      // 4.1 记一条「导入」动作：列表「最后操作时间」与「操作记录」都以审核日志为准，
      // 不记的话刚导入的药品两处都是空。识别提交属机器动作，不计入人工操作记录。
      await this.reviewLogs.insert({
        tenantId,
        drugId,
        node: 'goods',
        action: 'import',
        operatorId: userId,
        comment: null,
        fieldSnapshot: null,
      })

      // 5. 登记资料附件：仅 PDF 原文件（每页 PNG 在首次预览时按需生成并补登记）
      const existingMaterial = await this.materials.findOne({
        where: { tenantId, drugId, name: file.fileName.slice(0, 400), deletedAt: IsNull() },
      })
      if (!existingMaterial) {
        await this.materials.insert({
          tenantId,
          drugId,
          name: file.fileName.slice(0, 400),
          extension: '.pdf',
          mimeType: 'application/pdf',
          sizeBytes: file.size,
          category: '',
          objectKey: fileKey,
          uploadedBy: userId,
        })
      }
      const saved = (await this.drugs.findOne({ where: { id: drugId, tenantId } }))!
      created.push({ drugId, pageCount, entity: saved })
    }

    // 6. 分组提交：每 RECOGNIZE_BATCH_SIZE 份一个工作流运行；某组失败只影响该组，其余照常提交
    const imported = created.map(({ drugId, pageCount }) => ({
      id: drugId,
      pages: pageCount,
      status: '待识别',
      runId: null as string | null,
      recognizeError: null as string | null,
    }))
    const byId = new Map(imported.map(item => [item.id, item]))

    for (let start = 0; start < created.length; start += RECOGNIZE_BATCH_SIZE) {
      const batch = created.slice(start, start + RECOGNIZE_BATCH_SIZE)
      try {
        const runId = await this.submitRecognitionMany(batch.map(item => item.entity), userId, mode)
        for (const { drugId } of batch) {
          const item = byId.get(drugId)!
          item.status = '识别中'
          item.runId = runId
        }
      }
      catch (error) {
        this.logger.error(`批量识别任务提交失败（第 ${start / RECOGNIZE_BATCH_SIZE + 1} 组，${batch.length} 份）: ${error}`)
        const reason = error instanceof Error ? error.message : '识别任务提交失败'
        for (const { drugId } of batch) {
          await this.drugs.update({ id: drugId, tenantId }, { ocrError: `识别任务提交失败：${reason}` })
          byId.get(drugId)!.recognizeError = reason
        }
      }
    }

    return { items: imported, skipped }
  }

  /**
   * 写入 AI 识别结果（form-data.v1 / draft.flat.json），更新药品状态为「已识别」。
   */
  async applyOcrResult(userId: number, drugId: string, draft: any) {
    const drug = await this.requireDrug(drugId)
    await this.applyDraftToDrug(drug, draft)
    return { id: drugId, status: drug.status }
  }

  /**
   * 识别结果落库核心（导入自动识别回填 / 人工接口共用，不依赖登录态）：
   * draft.flat.json（form-data.v1）整体存 form_data 列——字段定义+值+OCR 溯源打包在一个 jsonb；
   * 人工修改就地覆盖字段 value（evidence 永久保留）。原文另存 MinIO 一份留档。
   */
  private async applyDraftToDrug(drug: PharmacyDrugEntity, draft: any): Promise<void> {
    if (draft?.schema !== 'form-data.v1' || !Array.isArray(draft.fields))
      throw new Error('识别结果不是 form-data.v1 结构（draft.flat.json），拒绝入库')

    const owner = drug.createdBy ?? 0

    // 存储识别结果 JSON 到 MinIO 留档（key 带 runId，重新识别不覆盖历史）
    const draftJson = JSON.stringify(draft)
    const draftKey = `netdisk/pharmacy/${owner}/${drug.id}-draft-${drug.piRunId ?? randomUUID()}.json`
    await this.minio.put(draftKey, draftJson, Buffer.byteLength(draftJson), {
      contentType: 'application/json',
    })
    drug.ocrDraftKey = draftKey

    drug.formData = draft

    // 药品名称取通用名称
    const recognizedName = drugNameFromFields(draft.fields)
    if (recognizedName)
      drug.name = recognizedName

    drug.status = '已识别'
    drug.reviewHints = draft.review_hints || null
    drug.ocrError = null
    drug.recognizedAt = new Date()
    await this.drugs.save(drug)
  }

  /**
   * 提交首营信息提取工作流：PDF 对象注册为 PI 资源 → 异步运行。
   * 提交成功后药品置「识别中」并记录 pi_run_id。
   */
  private async submitRecognition(drug: PharmacyDrugEntity, userId: number, mode: DrugRecognizeMode): Promise<string> {
    return this.submitRecognitionMany([drug], userId, mode)
  }

  /**
   * 一次提交多份 PDF：资源按顺序注册，产物按 file-N 子目录区分。
   * 单份时沿用技能的固定路径约定，不额外下发目录指令。
   */
  private async submitRecognitionMany(drugs: PharmacyDrugEntity[], userId: number, mode: DrugRecognizeMode): Promise<string> {
    const resourceIds: string[] = []
    const inputs: string[] = []
    for (const drug of drugs) {
      if (!drug.fileKey)
        throw new BadRequestException('该药品未上传 PDF 原文件，无法识别')
      const grant = await this.resources.register(drug.fileKey, userId)
      resourceIds.push(grant.id)
      // 沙箱输入文件名即 grant.name（含资源 ID），技能以输入文件名去扩展名做子目录；
      // 输出目录直接用 grant.id 与技能约定一致，既不依赖资源顺序也不需要 file-N 序号。
      inputs.push(`- 输入 ${grant.name}（原始文件名：${drug.sourceFileName || drug.name}）→ 在该份的 out/case01/${grant.id}/ 下走技能第 1–8 步，产物写到 /workspace/out/case01/${grant.id}/draft.flat.json，report_result 的 artifacts 上报 case01/${grant.id}/draft.flat.json（路径相对 /workspace/out）`)
    }

    const task = [
      RECOGNIZE_MODE_LINE[mode],
      `提取工作区内的 ${drugs.length} 份首营药品资料（PDF），逐份按技能流程处理（不要调用 run_batch.py），每份单独产出一份 draft.flat.json（form-data.v1 结构）：`,
      ...inputs,
      '产物子目录以资源 ID 命名，不要使用 file-N 等序号目录；只上报上面列出的产物路径。',
    ].join('\n')

    const run = await this.workflows.submit({
      workflow: RECOGNIZE_WORKFLOW_NAME,
      task,
      idempotency_key: `pharmacy-drug:${drugs.length}:${drugs[0].id}:${randomUUID()}`,
      resource_ids: resourceIds,
      allow_output_export: true,
    }, userId)

    for (const drug of drugs) {
      drug.status = '识别中'
      drug.ocrError = null
      drug.piRunId = run.id
      drug.recognizedAt = null
      await this.drugs.save(drug)
    }
    return run.id
  }

  /** 重新识别：仅「待识别 / 识别失败」允许（识别中防并发重复提交、已识别不覆盖人工核对值） */
  async recognize(userId: number, drugId: string, mode: DrugRecognizeMode) {
    const drug = await this.requireDrug(drugId)
    if (drug.status !== '待识别' && drug.status !== '识别失败')
      throw new BadRequestException(`当前状态为「${drug.status}」，仅待识别/识别失败的药品可重新识别`)

    const runId = await this.submitRecognition(drug, userId, mode)
    return { id: drugId, status: drug.status, runId }
  }

  /**
   * 识别状态懒回填（列表/详情查询时触发）：「识别中」的药品查 PI 运行终态。
   *   succeeded → 读产物 draft.flat.json，按顶层 source 校验归属后落库置「已识别」；
   *               产物缺失或来源不匹配按识别失败处理
   *   failed / cancelled → 置「识别失败」写入原因（不自动重试，人工点重新识别）
   *   queued / running → 不动
   * 产物读取直查 pi_artifacts 并解密（系统级行为，不做运行归属校验，
   * 保证任何查看者刷新都能回填他人导入的药品）。
   */
  private async syncRecognition(drugs: PharmacyDrugEntity[]): Promise<void> {
    // 不带 piRunId 的「识别中」也要处理：它永远等不到回填，不放行「重新识别」就会永久卡住
    const pending = drugs.filter(d => d.status === '识别中')
    if (!pending.length)
      return

    const runIds = pending.map(d => d.piRunId).filter((id): id is string => !!id)
    const runs = runIds.length
      ? await this.dataSource.getRepository(PiRunEntity).find({ where: { id: In(runIds) } })
      : []
    const runById = new Map(runs.map(run => [run.id, run]))
    /** 同批多份草稿可能按 source 落到别的药品上;已完成的药品直接跳过,避免重复校验误判 */
    const settled = new Set<string>()
    const now = Date.now()

    for (const drug of pending) {
      if (settled.has(drug.id))
        continue
      if (!drug.piRunId) {
        await this.markRecognizeFailed(drug, '缺少识别任务记录，请重新识别')
        settled.add(drug.id)
        continue
      }
      const run = runById.get(drug.piRunId)
      if (!run) {
        await this.markRecognizeFailed(drug, '识别任务记录已丢失，请重新识别')
        settled.add(drug.id)
        continue
      }

      if (run.status === PiRunStatus.SUCCEEDED) {
        try {
          const draft = await this.loadRunDraft(drug.piRunId!, run, drug)
          if (!Array.isArray(draft?.fields))
            throw new Error('运行成功但结果中无 fields 字段')
          const target = await this.resolveDraftTarget(drug, draft, run)
          await this.applyDraftToDrug(target, draft)
          settled.add(target.id)
          if (target.id !== drug.id)
            settled.add(drug.id)
        }
        catch (error) {
          this.logger.error(`药品 ${drug.id} 识别结果落库失败: ${error}`)
          await this.markRecognizeFailed(drug, `识别结果处理失败：${error instanceof Error ? error.message : String(error)}`)
          settled.add(drug.id)
        }
      }
      else if (run.status === PiRunStatus.FAILED || run.status === PiRunStatus.CANCELLED) {
        await this.markRecognizeFailed(drug, run.error || (run.status === PiRunStatus.CANCELLED ? '识别任务已取消' : '识别任务失败'))
        settled.add(drug.id)
      }
      else if (run.status === PiRunStatus.INTERRUPTED || run.status === PiRunStatus.RECOVERING) {
        // 中断一律立即判失败：药品页没有「继续」入口，停在「识别中」只会让人以为还在识别。
        // 代价是「继续原任务」不会再回填本药品（用户在药品页重新识别即可），换来状态不误导。
        // 恢复中（用户已点继续、正在派发/执行）仍给阈值宽限，避免刚点的继续立刻被判失败。
        const stalled = now - new Date(run.interruptedAt ?? run.updatedAt ?? run.createdAt).getTime() > RECOGNIZE_INTERRUPT_STALE_MS
        if (run.status === PiRunStatus.RECOVERING) {
          if (stalled) {
            await this.markRecognizeFailed(drug, '识别任务恢复超过 30 分钟无进展，请重新识别')
            settled.add(drug.id)
          }
          continue
        }
        await this.markRecognizeFailed(drug, `识别任务已中断（${interruptionReason(run)}），请重新识别`)
        settled.add(drug.id)
      }
    }
  }

  /** 识别失败落库（列表/详情查询时的懒回填与运行异常共用） */
  private async markRecognizeFailed(drug: PharmacyDrugEntity, reason: string) {
    drug.status = '识别失败'
    drug.ocrError = reason
    await this.drugs.save(drug)
  }

  /**
   * 按 draft.flat.json 顶层 source 校验产物归属。
   * 合法 source 有两种（都不做繁简/NFKC/大小写归一化，避免把两个不同药品合成同一个）：
   *   1. 原始文件名（旧版技能产物、按 source 回退命中）：与 drug.sourceFileName 精确比对；
   *   2. 沙箱输入文件名（新版技能产物）：draft.source 写的是资源 grant.name（资源 ID 名，
   *      如 0a441462-….pdf）。此时按当前药品的 fileKey 在运行快照里定位它的 grant，
   *      source === grant.name 即归属本药品——loadRunDraft 已按 grant.id 锁定产物路径，
   *      再拿资源 ID 名去比原始文件名是错位校验。
   * source 为空（旧版产物）时跳过校验，直接按路径落库。
   * 两种都不匹配时，按同一 piRunId + sourceFileName 精确查目标药品：
   * 找到唯一目标则把草稿纠正落到它；找不到则拒绝入库，避免错配静默通过。
   */
  private async resolveDraftTarget(drug: PharmacyDrugEntity, draft: any, run?: PiRunEntity): Promise<PharmacyDrugEntity> {
    const source = typeof draft?.source === 'string' ? draft.source.trim() : ''
    if (!source)
      return drug

    const expected = (drug.sourceFileName || '').trim()
    if (source === expected)
      return drug

    // 新版技能把沙箱输入文件名（grant.name = 资源 ID 名）写进 source。
    // 按当前药品的 fileKey 定位它在本次运行的 grant，名字一致即归属本药品。
    const resources = (run?.authorizationSnapshot?.resources ?? []) as PiResourceGrant[]
    const grant = resources.find(resource => resource.objectKey === drug.fileKey)
    if (grant?.name && source === grant.name.trim())
      return drug

    const matched = await this.drugs.find({
      where: { piRunId: drug.piRunId, sourceFileName: source },
      order: { createdAt: 'ASC' },
    })
    if (matched.length !== 1)
      throw new Error(`识别结果的来源「${source.slice(0, 120)}」与当前药品不一致，且无法在本批次中唯一确定归属`)

    this.logger.warn(`药品 ${drug.id} 的产物来源指向 ${matched[0].id}，按 source 纠正归属`)
    return matched[0]
  }

  /**
   * 读取运行对应的 draft.flat.json 产物。
   * 首选按资源 ID 规则路径直读（历史单份仍读 case01/draft.flat.json）；
   * 规则路径读不到时，回退遍历运行上报的 result.artifacts，按草稿 source 精确匹配当前药品原始文件名——
   * 这样模型把产物写到 file-N 等非规则目录、但按 report_result 正常上报且 source 正确时仍算成功。
   * 回退只认 source 精确相等（trim），source 为空的产物不参与；不做繁简/NFKC 归一化，避免错配。
   * 与「工作流管理 → 运行记录」取产物同一口径（PiWorkflowService.readArtifactByPath）：
   * pi_artifacts 密文存储 → 解密并校验 size/sha256。
   */
  private async loadRunDraft(runId: string, run: PiRunEntity, drug: PharmacyDrugEntity): Promise<any> {
    const resources = (run.authorizationSnapshot.resources ?? []) as PiResourceGrant[]
    const grant = resources.find(resource => resource.objectKey === drug.fileKey)
    let path = 'case01/draft.flat.json'
    if (grant?.objectKey)
      path = `case01/${grant.id}/draft.flat.json`
    else if (resources.length > 1)
      throw new Error('批量任务快照缺少当前药品的输入资源映射，请重新识别')

    try {
      const artifact = await this.workflows.readArtifactByPath(runId, path)
      return JSON.parse(Buffer.from(artifact.content, 'base64').toString('utf8'))
    }
    catch (error) {
      if (!(error instanceof NotFoundException))
        throw error
      return this.loadDraftBySource(runId, run, drug, path)
    }
  }

  /** 规则路径缺失时的回退：从上报产物里按 source 精确匹配当前药品的草稿。 */
  private async loadDraftBySource(runId: string, run: PiRunEntity, drug: PharmacyDrugEntity, rulePath: string): Promise<any> {
    const artifacts = Array.isArray(run.result?.artifacts) ? run.result.artifacts as unknown[] : []
    const expected = (drug.sourceFileName || '').trim()
    for (const item of artifacts) {
      if (typeof item !== 'string' || !item.endsWith('.json') || item === rulePath)
        continue
      let draft: any
      try {
        const artifact = await this.workflows.readArtifactByPath(runId, item)
        draft = JSON.parse(Buffer.from(artifact.content, 'base64').toString('utf8'))
      }
      catch {
        // 单个产物缺失/损坏不阻断回退，继续找下一个
        continue
      }
      if (draft?.schema !== 'form-data.v1')
        continue
      const source = typeof draft.source === 'string' ? draft.source.trim() : ''
      if (expected && source === expected)
        return draft
    }
    throw new NotFoundException(`未找到药品「${drug.sourceFileName || drug.name}」对应的识别产物`)
  }

  /**
   * 暂存字段核对：人工修改值就地写入 form_data 对应字段（单层 JSON，不另存覆盖层），
   * 字段 source 标记 manual（evidence 不动），记录一次 save 审核日志。
   */
  async saveDraft(userId: number, roles: string[] | undefined, drugId: string, values: Record<string, unknown>) {
    const { tenantId } = await this.scope.resolve(userId)
    const drug = await this.requireDrug(drugId)
    if (drug.node === 'stored')
      throw new BadRequestException('已入库的药品不可再修改')
    if (!drug.formData)
      throw new BadRequestException('该药品无识别结果，先完成识别再核对字段')

    await this.assertNodeOperator(roles, drug)

    // 就地写入字段值：JSON 是唯一事实，人工修改直接覆盖 value 并标记来源
    const draftFields = (drug.formData as { fields: Array<{ code: string, value: unknown, source?: string }> }).fields
    for (const [code, next] of Object.entries(values)) {
      if (next == null)
        continue
      const field = draftFields.find(f => f.code === code)
      if (!field)
        continue
      field.value = next
      field.source = 'manual'
    }
    // 品名改了要同步成药品名称：列表、页头标题、切换药品下拉、导入查重都读 name
    const renamed = drugNameFromFields(draftFields)
    if (renamed)
      drug.name = renamed
    await this.drugs.save(drug)

    const snapshot = this.snapshotValues(drug)
    await this.reviewLogs.insert({
      tenantId,
      drugId,
      node: drug.node,
      action: 'save',
      operatorId: userId,
      comment: null,
      fieldSnapshot: snapshot,
    })

    const total = draftFields.length
    return { id: drugId, node: drug.node, savedAt: new Date().toISOString(), fields: total }
  }

  /** 全量字段值快照（form_data 当前值）：审核日志使用 */
  private snapshotValues(drug: PharmacyDrugEntity): Record<string, unknown> {
    const fields = (drug.formData as { fields: Array<{ code: string, value: unknown }> } | null)?.fields || []
    const snapshot: Record<string, unknown> = {}
    for (const field of fields)
      snapshot[field.code] = field.value
    return snapshot
  }

  /**
   * 审核操作：通过/驳回/暂存。
   * IT 部为终审节点：不再由审批流转入库（入库由后续独立流程控制），
   * 到达 IT 部后「通过」被拒绝，仅可暂存。
   */
  async review(userId: number, roles: string[] | undefined, drugId: string, action: 'pass' | 'reject' | 'save', comment: string | null) {
    const { tenantId } = await this.scope.resolve(userId)
    const drug = await this.requireDrug(drugId)

    if (drug.node === 'stored')
      throw new BadRequestException('该药品已入库，审核流程已结束')

    // 暂存/通过/驳回均要求当前用户具备该审批节点的角色（防止页面滞后或越权操作）
    await this.assertNodeOperator(roles, drug)

    if (action === 'pass') {
      if (drug.node === 'it')
        throw new BadRequestException(`${await this.nodeLabel('it')}为终审节点，仅可暂存，无需再审批；入库由入库流程另行处理`)
      const currentIndex = REVIEW_NODES.indexOf(drug.node as typeof REVIEW_NODES[number])
      drug.node = REVIEW_NODES[Math.min(currentIndex + 1, REVIEW_NODES.length - 1)]
    }
    else if (action === 'reject') {
      drug.node = 'goods'
    }

    await this.drugs.save(drug)

    // 记录审核日志（通过时附当前 form_data 全量字段值快照）
    const fieldSnapshot = this.snapshotValues(drug)

    await this.reviewLogs.insert({
      tenantId,
      drugId,
      node: drug.node,
      action,
      operatorId: userId,
      comment,
      fieldSnapshot: action === 'pass' ? fieldSnapshot : null,
    })

    return { id: drugId, node: drug.node, status: drug.status, action }
  }

  /**
   * 操作记录（药品管理列表「操作记录」弹窗，分页）：
   * `pass` 日志的 node 是流转后的节点，需反推成实际操作节点；驳回/暂存的 node 就是操作节点。
   * 操作人按「中文名优先、回退登录名」返回；不返回字段快照（体积大且弹窗不需要）。
   */
  async listReviewLogs(userId: number, drugId: string, page = 1, pageSize = 10) {
    await this.requireDrug(drugId)
    const [logs, total] = await this.reviewLogs.findAndCount({
      where: { drugId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: ['id', 'node', 'action', 'comment', 'operatorId', 'createdAt'],
    })
    if (!logs.length)
      return { items: [], total, page, pageSize }
    const names = await this.users.getDisplayNamesByIds(logs.map(log => log.operatorId))
    return {
      items: logs.map(log => ({
        id: log.id,
        // 只有「通过」会把节点往后流转，其余动作的 node 已经是实际操作节点
        node: log.action === 'pass' ? (ACTED_NODE_BY_LOG[log.node] || log.node) : log.node,
        action: log.action,
        comment: log.comment,
        operatorId: log.operatorId,
        operatorName: names.get(log.operatorId) || '',
        createdAt: log.createdAt,
      })),
      total,
      page,
      pageSize,
    }
  }

  /** 获取 PDF 原文件对象 key（后端代理转发流；id 为随机 UUID 不可枚举） */
  async getPdfKey(id: string) {
    const drug = await this.requireDrugById(id)
    if (!drug.fileKey)
      throw new NotFoundException('该药品未上传 PDF 原文件')
    return drug.fileKey
  }

  /**
   * 获取指定页图片对象 key：缓存未命中时按需渲染单页（首次预览懒生成）。
   * 同一页并发请求共享同一个渲染任务，避免重复下载 PDF 与重复写资料记录。
   */
  async getPageImageKey(drugId: string, pageNumber: number) {
    const drug = await this.requireDrugById(drugId)
    if (!drug.fileKey)
      throw new NotFoundException('该药品未上传 PDF 原文件')
    if (pageNumber < 1 || pageNumber > (drug.pages || 1))
      throw new NotFoundException(`第 ${pageNumber} 页图片不存在`)

    const key = this.pageKey(drug.fileKey, pageNumber)
    if (await this.minio.exists(key))
      return key

    const lockKey = `${drug.id}:${pageNumber}`
    let task = this.pageRenderInflight.get(lockKey)
    if (!task) {
      task = this.renderAndStorePage(drug, key, pageNumber)
      this.pageRenderInflight.set(lockKey, task)
    }
    try {
      return await task
    }
    finally {
      this.pageRenderInflight.delete(lockKey)
    }
  }

  /** 懒生成单页：下载原 PDF → 渲染该页 → 上传 PNG → 补写资料附件 */
  private async renderAndStorePage(drug: PharmacyDrugEntity, key: string, pageNumber: number): Promise<string> {
    const pdf = await this.minio.getBuffer(drug.fileKey!)
    const page = await this.pdfRender.renderPage(pdf, pageNumber, 2.0)
    await this.minio.put(key, page.buffer, page.buffer.length, { contentType: 'image/png' })

    const name = `page-${pageNumber}.png`
    const existing = await this.materials.findOne({
      where: { tenantId: drug.tenantId, drugId: drug.id, name, deletedAt: IsNull() },
    })
    if (!existing) {
      await this.materials.insert({
        tenantId: drug.tenantId,
        drugId: drug.id,
        name,
        extension: '.png',
        mimeType: 'image/png',
        sizeBytes: page.buffer.length,
        category: MATERIAL_PAGE_CATEGORY,
        objectKey: key,
        uploadedBy: drug.createdBy ?? 0,
      })
    }
    return key
  }

  /** 页面图对象 key：<fileKey minus .pdf>-page-N.png */
  private pageKey(fileKey: string, pageNumber: number) {
    return `${fileKey.replace(/\.pdf$/i, '')}-page-${pageNumber}.png`
  }

  /**
   * 审批节点角色校验：node 即角色编码（sys_role.value），暂存/通过/驳回要求当前用户具备该角色。
   * admin 放行；stored 为终态非审批角色，不在此拦截（上层已拦）。
   */
  private async assertNodeOperator(roles: string[] | undefined, drug: PharmacyDrugEntity) {
    const required = drug.node
    if (!required)
      return
    const list = roles || []
    if (required === 'stored')
      return
    if (list.includes('admin') || list.includes(required))
      return
    throw new ForbiddenException(`当前审核节点为「${await this.nodeLabel(required)}」，仅该节点对应角色可操作`)
  }

  /** 按 id 查找（不按租户；过滤软删；同 id 有多条时取最早创建的原始行） */
  private async requireDrug(id: string) {
    const drug = await this.drugs.findOne({ where: { id, deletedAt: IsNull() }, order: { createdAt: 'ASC' } })
    if (!drug)
      throw new NotFoundException('药品不存在')
    return drug
  }

  /** 图片/PDF 代理使用：id 为随机 UUID 不可枚举；过滤软删 */
  private async requireDrugById(id: string) {
    const drug = await this.drugs.findOne({ where: { id, deletedAt: IsNull() }, order: { createdAt: 'ASC' } })
    if (!drug)
      throw new NotFoundException('药品不存在')
    return drug
  }

  /**
   * 单条软删除药品：非 stored 的审批节点均可删，需具备该节点角色或 admin；stored 不可删。
   * 同批把该药品名下有效资料一并软删，字段表/审核日志/MinIO 对象保留供审计与回滚。
   */
  async remove(userId: number, roles: string[] | undefined, id: string) {
    const drug = await this.requireDrug(id)
    if (drug.node === 'stored')
      throw new BadRequestException('已入库的药品不可删除')
    // 角色校验沿用审核口径：当前用户需具备药品所在节点角色或 admin
    await this.assertNodeOperator(roles, drug)

    const now = new Date()
    const deleted = await this.drugs.update(
      { id, tenantId: drug.tenantId, deletedAt: IsNull() },
      { deletedAt: now, deletedBy: userId },
    )
    if (!deleted.affected)
      throw new NotFoundException('药品不存在或已被删除')

    // 同批软删该药品名下有效资料（PDF 原件、页面图、上传附件），保留对象存储文件供恢复
    await this.materials.update(
      { drugId: id, tenantId: drug.tenantId, deletedAt: IsNull() },
      { deletedAt: now, deletedBy: userId },
    )

    await this.reviewLogs.insert({
      tenantId: drug.tenantId,
      drugId: id,
      node: drug.node,
      action: 'delete',
      operatorId: userId,
      comment: null,
      fieldSnapshot: null,
    })
    return { id }
  }
}
