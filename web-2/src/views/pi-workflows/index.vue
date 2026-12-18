<template>
  <div class="pi-console-page">
    <section class="ay-panel resource-panel">
      <div class="ay-panel-inner">
        <div v-if="!canView" class="info-strip">
          <Icon class="icon" icon="ant-design:lock-outlined" />
          <span>当前账号未获得工作流查看权限，请联系管理员分配菜单与权限。</span>
        </div>

        <template v-else>
          <div class="tabs ay-tabs" role="tablist" aria-label="工作流">
            <button
              v-for="item in tabs"
              :key="item.id"
              role="tab"
              type="button"
              :aria-selected="state.tab === item.id"
              :tabindex="state.tab === item.id ? 0 : -1"
              :class="{ active: state.tab === item.id }"
              @click="switchTab(item.id)"
            >
              {{ item.label }}<span>{{ item.count }}</span>
            </button>
          </div>

          <p v-if="state.error" class="error" role="alert">{{ state.error }}</p>
          <p v-else-if="state.notice" class="muted">{{ state.notice }}</p>

          <!-- 工作流 -->
          <template v-if="state.tab === 'workflows'">
            <div class="table-toolbar">
              <div class="filters">
                <ConsoleSearch class="search-input" v-model="workflowQuery" placeholder="工作流标识" aria-label="工作流筛选" />
              </div>
              <div class="ay-actions">
                <button class="ay-btn ay-btn-small" type="button" @click="refreshWorkflows">
                  <Icon class="icon" icon="ant-design:reload-outlined" />刷新
                </button>
                <button
                  v-if="canManage"
                  class="ay-btn ay-btn-small ay-btn-primary"
                  type="button"
                  @click="pi.editWorkflow()"
                >
                  <Icon class="icon" icon="ant-design:plus-outlined" />发布工作流
                </button>
                <button
                  v-if="canRun"
                  class="ay-btn ay-btn-small"
                  type="button"
                  :disabled="!state.workflows.length"
                  @click="pi.showSubmit()"
                >
                  <Icon class="icon" icon="ant-design:play-circle-outlined" />提交任务
                </button>
              </div>
            </div>

            <div class="table-scroll">
              <table v-table-actions class="ay-table pi-workflow-table">
                <colgroup>
                  <col style="width: 18%" />
                  <col style="width: 6%" />
                  <col style="width: 16%" />
                  <col style="width: 13%" />
                  <col style="width: 16%" />
                  <col style="width: 14%" />
                  <col style="width: 17%" />
                </colgroup>
                <thead>
                  <tr>
                    <th>工作流</th>
                    <th>版本</th>
                    <th>模型引用</th>
                    <th>已授权能力</th>
                    <th>沙箱限额</th>
                    <th>创建时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in workflowRows" :key="item.id">
                    <td>
                      <strong>{{ item.name }}</strong>
                      <div class="pi-cell-sub">{{ item.description || '—' }}</div>
                    </td>
                    <td><span class="badge">v{{ item.version }}</span></td>
                    <td class="pi-wrap">{{ modelText(item) }}</td>
                    <td class="pi-wrap">{{ capabilityText(item) }}</td>
                    <td>{{ sandboxText(item) }}</td>
                    <td>{{ dateLabel(item.createdAt) }}</td>
                    <td>
                      <div class="review-row-actions">
                        <button class="ay-link" type="button" @click="openDefinition(item)">
                          查看定义
                        </button>
                        <button
                          v-if="canManage"
                          class="ay-link"
                          type="button"
                          @click="pi.editWorkflow(item)"
                        >
                          发布下一版本
                        </button>
                        <button
                          v-if="canRun"
                          class="ay-link"
                          type="button"
                          @click="pi.showSubmit(item.name)"
                        >
                          运行
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr v-if="!workflowRows.length">
                    <td colspan="7" class="empty">
                      {{
                        state.loading
                          ? '加载中…'
                          : workflowQuery.trim()
                            ? '没有匹配的工作流'
                            : '当前账号暂无工作流；管理员发布后即可执行。'
                      }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <FrontPager
              :model-value="state.workflowPage"
              :size="state.workflowPageSize"
              :total="state.workflowTotal"
              label="工作流"
              @update:model-value="onWorkflowPage"
              @update:size="onWorkflowPageSize"
            />

            <div class="info-strip">
              <Icon class="icon" icon="ant-design:safety-certificate-outlined" />
              <span>独立 Runtime 执行；菜单权限不代表 worker 已启动或生产准入已开放。</span>
            </div>
          </template>

          <!-- 运行记录 -->
          <template v-else>
            <div class="table-toolbar">
              <div class="filters">
                <span class="muted">{{ pi.canManageRuns.value ? '全部用户的运行记录' : '本人的运行记录' }}，按创建时间倒序</span>
              </div>
              <div class="ay-actions">
                <button class="ay-btn ay-btn-small" type="button" @click="pi.loadRuns()">
                  <Icon class="icon" icon="ant-design:reload-outlined" />刷新记录
                </button>
              </div>
            </div>

            <div class="table-scroll">
              <table v-table-actions class="ay-table pi-run-table">
                <colgroup>
                  <col style="width: 240px" />
                  <col style="width: 190px" />
                  <col style="width: 90px" />
                  <col style="width: 110px" />
                  <col style="width: 150px" />
                  <col style="width: 170px" />
                </colgroup>
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>工作流</th>
                    <th>用户</th>
                    <th>状态</th>
                    <th>创建时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in runRows" :key="item.id">
                    <td><code class="pi-code">{{ item.id }}</code></td>
                    <td>{{ item.workflowName }} v{{ item.workflowVersion }}</td>
                    <td>{{ item.userName || '未记录用户名称' }}</td>
                    <td>
                      <span class="status" :class="statusClass(item.status)">
                        <i class="dot" />{{ statusLabels[item.status] }}
                      </span>
                    </td>
                    <td>{{ dateLabel(item.createdAt) }}</td>
                    <td>
                      <div class="review-row-actions">
                        <button class="ay-link" type="button" @click="pi.openRun(item.id)">
                          详情与进度
                        </button>
                        <button
                          v-if="pi.canCancel(item)"
                          class="ay-link danger-text"
                          type="button"
                          @click="confirmCancel(item)"
                        >
                          取消
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr v-if="!runRows.length">
                    <td colspan="6" class="empty">
                      {{ state.loading ? '加载中…' : '当前账号暂无可见运行记录。' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <FrontPager
              :model-value="state.page"
              :size="state.pageSize"
              :total="state.total"
              label="运行记录"
              @update:model-value="pi.loadRuns"
              @update:size="changePageSize"
            />
          </template>
        </template>
      </div>
    </section>

    <!-- 工作流定义 -->
    <ConsoleDialog drawer root-class-name="workflow-drawer"
      :open="definitionOpen"
      :title="definitionTarget?.name ? `工作流定义 · ${definitionTarget.name}` : '工作流定义'"
      :width="720"
      @close="definitionOpen = false"
    >
      <FrontScope class="workflow-surface">
        <table v-if="definitionTarget" class="ay-table pi-definition-table">
          <tbody>
            <tr><th>版本</th><td>v{{ definitionTarget.version }} · 最新不可变版本</td></tr>
            <tr><th>说明</th><td>{{ definitionTarget.description || '—' }}</td></tr>
            <tr><th>模型引用</th><td>{{ modelText(definitionTarget) }}</td></tr>
            <tr>
              <th>导出策略</th>
              <td>
                {{
                  definitionTarget.definition.allowOutputExport
                    ? '允许（仍需任务授权与写回确认）'
                    : '禁止'
                }}
              </td>
            </tr>
            <tr><th>内置工具</th><td>{{ definitionTarget.definition.tools.join(', ') || '无' }}</td></tr>
            <tr><th>技能</th><td>{{ definitionTarget.definition.skills?.join(', ') || '无' }}</td></tr>
            <tr>
              <th>MCP 服务</th>
              <td>
                {{
                  (definitionTarget.definition.mcpServers ?? []).map((ref) => ref.server).join(', ') ||
                    '无'
                }}
              </td>
            </tr>
            <tr><th>外部系统</th><td>{{ externalText(definitionTarget) }}</td></tr>
            <tr>
              <th>允许路径</th>
              <td>{{ definitionTarget.definition.allowedPaths.join(', ') || '无' }}</td>
            </tr>
            <tr><th>沙箱限额</th><td>{{ sandboxText(definitionTarget) }}；禁止宿主挂载</td></tr>
          </tbody>
        </table>
        <div v-if="definitionTarget" class="pi-prompt">
          <div class="pi-prompt-label">系统提示词</div>
          <pre class="pi-pre">{{ definitionTarget.definition.systemPrompt }}</pre>
        </div>
      </FrontScope>
    </ConsoleDialog>

    <!-- 发布工作流 -->
    <ConsoleDialog wrap-class-name="workflow-dialog"
      v-model:open="state.publishOpen"
      title="发布不可变工作流版本"
      width="760px"
      :confirm-loading="state.saving"
      :mask-closable="false"
      :ok-button-props="{ disabled: !canManage }"
      ok-text="发布"
      @ok="pi.publish"
    >
      <FrontScope class="workflow-surface">

        <a-form layout="vertical" class="pi-form">
          <a-row :gutter="16">
            <a-col :span="12">
              <a-form-item
                label="工作流标识"
                required
                :validate-status="state.publishErrors.name ? 'error' : undefined"
                :help="state.publishErrors.name || undefined"
              >
                <a-input
                  v-model:value="state.publishForm.name"
                  :maxlength="80"
                  placeholder="security-review"
                />
              </a-form-item>
            </a-col>
            <a-col :span="12">
              <a-form-item
                label="模型引用"
                required
                :validate-status="state.publishErrors.model ? 'error' : undefined"
                :help="state.publishErrors.model || undefined"
              >
                <a-select
                  v-model:value="state.publishForm.model"
                  :options="modelOptions"
                  :loading="state.modelsLoading"
                  show-search
                  option-filter-prop="label"
                  placeholder="从模型目录中选择"
                  :not-found-content="
                    state.models.length
                      ? '无匹配模型'
                      : '模型目录为空，请先在「模型服务 → 我的模型」配置模型并授权'
                  "
                />
              </a-form-item>
            </a-col>
          </a-row>
          <a-form-item
            label="说明"
            required
            :validate-status="state.publishErrors.description ? 'error' : undefined"
            :help="state.publishErrors.description || undefined"
          >
            <a-input v-model:value="state.publishForm.description" :maxlength="240" />
          </a-form-item>
          <a-form-item
            label="系统提示词"
            required
            extra="使用业务基础数据时，请写明要查询的表、匹配条件和要填入的业务字段。"
            :validate-status="state.publishErrors.prompt ? 'error' : undefined"
            :help="state.publishErrors.prompt || undefined"
          >
            <a-textarea
              v-model:value="state.publishForm.prompt"
              :rows="4"
              :maxlength="12000"
              placeholder="描述执行目标、约束与报告方式"
            />
          </a-form-item>
          <p v-if="state.capabilitiesFailed" class="error" role="alert">
            能力目录加载失败：技能 / MCP / 外部系统暂时不可选，请确认 pi-catalog 接口正常后刷新。
          </p>
          <a-form-item
            label="内置工具"
            :validate-status="state.publishErrors.tools ? 'error' : undefined"
            :help="state.publishErrors.tools || undefined"
          >
            <a-checkbox-group v-model:value="state.publishForm.tools" :options="toolOptions" />
          </a-form-item>
          <a-form-item label="技能">
            <a-select
              v-model:value="state.publishForm.skills"
              mode="multiple"
              allow-clear
              placeholder="不选则不加载技能"
              :options="skillOptions"
              :not-found-content="'还没有技能，请先在「工作流 → skill管理」上传技能包'"
            />
          </a-form-item>
          <a-form-item label="MCP 服务">
            <a-select
              v-model:value="mcpServerCodes"
              mode="multiple"
              allow-clear
              placeholder="不选则不启用 MCP；工具白名单由服务自身配置决定"
              :options="mcpOptions"
              :not-found-content="'还没有 MCP 服务，请先在「工作流 → mcp管理」登记'"
            />
          </a-form-item>
          <a-form-item label="外部系统">
            <a-tree-select
              :value="extSelections"
              multiple
              allow-clear
              show-search
              tree-node-filter-prop="title"
              tree-default-expand-all
              :tree-data="extTreeData"
              placeholder="点击系统节点选择整个系统，点击动作节点选择具体动作"
              :not-found-content="'还没有外部系统，请先在「外部系统管理」登记'"
              @change="onExtChange"
            />
          </a-form-item>
          <a-row :gutter="16">
            <a-col :span="8">
              <a-form-item
                label="内存（128–4096 MB）"
                required
                :validate-status="state.publishErrors.memoryMb ? 'error' : undefined"
                :help="state.publishErrors.memoryMb || undefined"
              >
                <a-input-number
                  v-model:value="state.publishForm.memoryMb"
                  :min="128"
                  :max="4096"
                  :precision="0"
                  style="width: 100%"
                />
              </a-form-item>
            </a-col>
            <a-col :span="8">
              <a-form-item
                label="CPU（0.1–4）"
                required
                :validate-status="state.publishErrors.cpus ? 'error' : undefined"
                :help="state.publishErrors.cpus || undefined"
              >
                <a-input-number
                  v-model:value="state.publishForm.cpus"
                  :min="0.1"
                  :max="4"
                  :step="0.1"
                  style="width: 100%"
                />
              </a-form-item>
            </a-col>
            <a-col :span="8">
              <a-form-item
                label="超时（10–3600 秒）"
                required
                :validate-status="state.publishErrors.timeoutSec ? 'error' : undefined"
                :help="state.publishErrors.timeoutSec || undefined"
              >
                <a-input-number
                  v-model:value="state.publishForm.timeoutSec"
                  :min="10"
                  :max="3600"
                  :precision="0"
                  style="width: 100%"
                />
              </a-form-item>
            </a-col>
          </a-row>
          <!-- 放进 form-item：antdv 的 checkbox 根节点是 <label>，
               直接挂在 <form> 下会被 front 样式 `form>label{display:block}` 拆行 -->
          <a-form-item>
            <a-checkbox v-model:checked="state.publishForm.exportOutput">
              允许生成输出产物；下载或写回仍受后端授权约束
            </a-checkbox>
          </a-form-item>
          </a-form>
      </FrontScope>
    </ConsoleDialog>

    <!-- 提交任务 -->
    <ConsoleDialog wrap-class-name="workflow-dialog"
      v-model:open="state.submitOpen"
      title="提交 PI 任务"
      width="680px"
      :confirm-loading="state.saving"
      :mask-closable="false"
      :ok-button-props="{ disabled: !canRun }"
      ok-text="提交"
      @ok="pi.submit"
    >
      <FrontScope class="workflow-surface">
        <a-form layout="vertical" class="pi-form" :disabled="state.saving">
          <a-form-item
            label="工作流（最新版本）"
            required
            :validate-status="state.submitErrors.workflow ? 'error' : undefined"
            :help="state.submitErrors.workflow || undefined"
          >
            <a-select
              v-model:value="state.workflowName"
              :options="
                state.workflows.map((item) => ({ value: item.name, label: `${item.name} v${item.version}` }))
              "
            />
          </a-form-item>
          <a-form-item
            label="任务内容"
            required
            :validate-status="state.submitErrors.task ? 'error' : undefined"
            :help="state.submitErrors.task || undefined"
          >
            <a-textarea v-model:value="state.task" :rows="5" :maxlength="16000" />
          </a-form-item>
          <a-form-item
            label="输入文件（最多 10 个，每个最多 200 MiB）"
            :validate-status="state.submitErrors.resource ? 'error' : undefined"
            :help="state.submitErrors.resource || undefined"
          >
            <div class="pi-resource-row">
              <a-input
                v-model:value="state.resourceInput"
                placeholder="网盘相对路径，如 docs/report.txt"
                @press-enter="pi.addResource(state.resourceInput)"
              />
              <button
                class="ay-btn ay-btn-small"
                type="button"
                @click="pi.addResource(state.resourceInput)"
              >
                添加路径
              </button>
              <button
                v-if="user.perms.includes('netdisk:manage:list')"
                class="ay-btn ay-btn-small"
                type="button"
                @click="pi.browseFiles()"
              >
                浏览网盘
              </button>
            </div>
            <div v-if="state.resourceKeys.length" class="pi-resource-tags">
              <span v-for="key in state.resourceKeys" :key="key" class="badge">
                {{ key }}
                <button class="pi-tag-close" type="button" aria-label="移除" @click="removeResource(key)">
                  ×
                </button>
              </span>
            </div>

          </a-form-item>
          <a-form-item v-if="selectedWorkflow?.definition.allowOutputExport">
            <a-checkbox v-model:checked="state.exportOutput">
              我明确同意此任务导出输出产物；写回网盘另行确认。
            </a-checkbox>
          </a-form-item>
          </a-form>

      </FrontScope>
    </ConsoleDialog>

    <!-- 选择网盘输入文件 -->
    <ConsoleDialog wrap-class-name="workflow-dialog" v-model:open="state.fileOpen" title="选择网盘输入文件" width="620px" :footer="null">
      <FrontScope class="workflow-surface">
        <div class="table-toolbar pi-file-toolbar">
          <div class="filters">
            <button
              class="ay-btn ay-btn-small"
              type="button"
              :disabled="!state.filePath"
              @click="parentFolder"
            >
              上一级
            </button>
            <span class="muted">/{{ state.filePath }}</span>
          </div>
          <span class="pi-file-hint">单个文件不超过 {{ resourceSizeLimitLabel }}，最多选 {{ MAX_RESOURCE_COUNT }} 个</span>
        </div>
        <p v-if="state.fileError" class="error" role="alert">{{ state.fileError }}</p>
        <div class="table-scroll pi-file-scroll">
          <table v-table-actions class="ay-table">
            <thead>
              <tr><th style="width: 52px">类型</th><th>名称</th><th style="width: 88px">大小</th><th style="width: 64px">操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="file in state.files" :key="`${file.type}-${file.name}`">
                <td>{{ file.type === 'dir' ? '目录' : '文件' }}</td>
                <td class="pi-wrap">
                  {{ file.name }}
                  <span v-if="resourceBlockReason(file)" class="pi-file-block">{{ resourceBlockReason(file) }}</span>
                </td>
                <td :class="['pi-file-size', { 'is-over': isOversize(file) }]">{{ fileSizeLabel(file) }}</td>
                <td>
                  <button
                    class="ay-link"
                    type="button"
                    :disabled="!!resourceBlockReason(file)"
                    :title="resourceBlockReason(file) || undefined"
                    @click="chooseFile(file)"
                  >
                    {{ file.type === 'dir' ? '打开' : '选择' }}
                  </button>
                </td>
              </tr>
              <tr v-if="!state.files.length">
                <td colspan="4" class="empty">
                  {{ state.fileLoading ? '加载中…' : '此目录为空或没有可见文件。' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <button
          v-if="state.fileMarker"
          class="ay-btn ay-btn-small pi-file-more"
          type="button"
          :disabled="state.fileLoading"
          @click="pi.browseFiles(state.filePath, true)"
        >
          下一页（最多保留最近 500 条）
        </button>
      </FrontScope>
    </ConsoleDialog>

    <!-- 运行详情 -->
    <ConsoleDialog drawer root-class-name="workflow-drawer"
      :open="state.detailOpen"
      title="运行详情 · 会话 / 工具 / 授权"
      :width="820"
      @close="pi.closeDetail"
    >
      <FrontScope class="workflow-surface">
        <p v-if="state.detailError" class="error" role="alert">{{ state.detailError }}</p>
        <template v-if="state.activeRun">
          <div class="table-toolbar pi-detail-toolbar">
            <div class="filters">
              <span class="status" :class="statusClass(state.activeRun.status)">
                <i class="dot" />{{ statusLabels[state.activeRun.status] }}
              </span>
              <span class="muted">{{ state.streamStatus }}</span>
            </div>
            <div class="ay-actions">
              <PiRecoveryActions :status="state.activeRun.status" :available="!!state.activeRun.recovery?.canResume"
                :permitted="pi.canResume.value" :reason="state.activeRun.recovery?.reason" :notice="state.activeRun.recovery?.notice"
                :resume="() => pi.resume(state.activeRun!)" :can-deliver="!!state.activeRun.recovery?.canDeliver"
                :delivery-permitted="pi.canRun.value" :delivery="() => pi.retryDelivery(state.activeRun!)" />
              <button v-if="pi.canRun.value && pi.canAccessRun(state.activeRun) && ['succeeded', 'failed', 'cancelled'].includes(state.activeRun.status)" class="ay-btn ay-btn-small" type="button" @click="confirmRerun(state.activeRun)">重新运行</button>
              <template v-if="pi.canManageRecovery.value && state.activeRun.recovery?.available && !['queued', 'running', 'recovering'].includes(state.activeRun.status)">
                <button class="ay-btn ay-btn-small" type="button" @click="requestRecoverySize(state.activeRun)">统计恢复数据占用</button>
                <button v-if="state.activeRun.recoveryStorage?.status === 'inspected'" class="ay-btn ay-btn-small" type="button" @click="confirmPurge(state.activeRun)">清理恢复数据</button>
              </template>
              <button class="ay-btn ay-btn-small" type="button" @click="pi.refreshDetail()">
                刷新详情
              </button>
              <button
                v-if="pi.canCancel(state.activeRun)"
                class="ay-btn ay-btn-small"
                type="button"
                @click="confirmCancel(state.activeRun)"
              >
                取消任务
              </button>
            </div>
          </div>

          <p v-if="state.activeRun.recoveryStorage" class="muted" role="status">
            恢复存储：会话 {{ state.activeRun.recoveryStorage.sessionBytes ?? '未统计' }} 字节；
            文件 {{ state.activeRun.recoveryStorage.workspaceBytes ?? '未统计' }} 字节；
            脚本回执 {{ state.activeRun.recoveryStorage.jobBytes ?? '未统计' }} 字节。
            <span v-if="['inspect_requested', 'purge_requested', 'delivery_requested', 'working'].includes(state.activeRun.recoveryStorage.status || '')">操作已受理，稍后刷新详情查看结果。</span>
            <span v-if="state.activeRun.recoveryStorage.purged">恢复数据已清理，原报告和已上传附件保留。</span>
            <span v-if="state.activeRun.recoveryStorage.error" role="alert">{{ state.activeRun.recoveryStorage.error }}</span>
          </p>



          <table class="ay-table pi-definition-table">
            <tbody>
              <tr><th>任务</th><td>{{ state.activeRun.id }} · {{ state.activeRun.userName || '未记录用户名称' }}</td></tr>
              <tr>
                <th>工作流</th>
                <td>{{ state.activeRun.workflowName }} v{{ state.activeRun.workflowVersion }}</td>
              </tr>
              <tr><th>模型</th><td>{{ state.activeRun.modelRef }}</td></tr>
              <tr><th>输入</th><td><pre class="pi-pre">{{ state.activeRun.task }}</pre></td></tr>
              <tr>
                <th>结果</th>
                <td>
                  <pre class="pi-pre">{{
                    piResultSummary(state.activeRun.result) ||
                      (isActivePiRun(state.activeRun) ? '等待执行结果' : '请查看事件及产物')
                  }}</pre>
                </td>
              </tr>
              <tr v-if="state.activeRun.error">
                <th>终态错误</th>
                <td>{{ state.activeRun.error }}</td>
              </tr>
            </tbody>
          </table>

          <div v-if="failure && state.activeRun?.status === 'failed'" class="pi-failure-card" role="alert">
            <div class="pi-failure-head">
              <span class="status failed"><i class="dot" />运行失败</span>
              <span class="pi-code">{{ failure.code }} · {{ failure.category }}</span>
              <button
                v-if="failure.failingNodeId"
                class="ay-btn ay-btn-small"
                type="button"
                @click="locateFailure(failure.failingNodeId)"
              >
                定位报错节点
              </button>
            </div>
            <pre class="pi-pre">{{ failure.message }}</pre>
            <pre v-if="failure.detail" class="pi-pre">上下文：{{ failure.detail }}</pre>
            <pre v-if="failure.stack && canManage" class="pi-pre">堆栈：{{ failure.stack }}</pre>
          </div>

          <h3 class="pi-section-title">执行事件</h3>

          <div class="pi-event-filters">
            <button
              v-for="item in filterOptions"
              :key="item.value"
              class="pi-event-filter"
              :class="{ active: eventFilter === item.value }"
              type="button"
              @click="eventFilter = item.value"
            >
              {{ item.label }}<span>{{ item.count }}</span>
            </button>
          </div>
          <div class="pi-event-scroll">
            <div v-if="!filteredRows.length" class="empty">当前筛选下没有事件。</div>
            <div
              v-for="row in filteredRows"
              :key="row.id"
              class="pi-timeline-item"
              :class="{ 'is-error': row.isError, 'is-message': isMessageRow(row) }"
            >
              <div class="pi-timeline-time">{{ timeLabel(row.createdAt) }}</div>
              <div class="pi-timeline-marker" :class="toneClass(row.tone)">
                <i class="dot" />
              </div>
              <div class="pi-timeline-content">
                <div class="pi-timeline-head">
                  <span class="status pi-timeline-label" :class="toneClass(row.tone)">{{ row.label }}</span>
                  <span
                    v-if="isToolRow(row) && row.detail"
                    class="pi-tool-state"
                    :class="{ failed: row.isError, running: !row.isError && row.detail === '执行中' }"
                  >
                    {{ row.detail }}
                  </span>
                  <span v-if="row.code" class="pi-timeline-code">{{ row.code }}</span>
                  <span class="pi-timeline-meta">
                    <template v-if="row.durationMs !== undefined">{{ durationLabel(row) }}</template>
                    <button
                      v-if="needsDetail(row)"
                      class="ay-link pi-timeline-detail"
                      type="button"
                      @click="openDetailRow(row)"
                    >
                      详情 ›
                    </button>
                  </span>
                </div>
                <template v-if="isMessageRow(row)">
                  <div class="pi-timeline-message">{{ detailPreview(row) }}</div>
                </template>
                <template v-else-if="isToolRow(row)">
                  <div v-if="row.input" class="pi-timeline-line pi-code pi-timeline-ellipsis">入参 {{ oneLine(row.input) }}</div>
                  <div v-if="row.output" class="pi-timeline-line pi-code pi-timeline-ellipsis">结果 {{ oneLine(row.output) }}</div>
                  <div v-if="row.truncated || row.outputClipped" class="pi-timeline-line pi-truncated pi-timeline-ellipsis">
                    {{ row.truncated ? 'pi 已截断输出（2000 行 / 50 KiB）' : '' }}{{ row.outputClipped ? ' · 事件载体已截断' : '' }}
                  </div>
                </template>
                <template v-else>
                  <div v-if="row.detail" class="pi-timeline-line">{{ detailPreview(row) }}</div>
                  <div v-if="row.errorMessage" class="pi-timeline-line pi-failure-text">{{ oneLine(row.errorMessage) }}</div>
                </template>
              </div>
            </div>
          </div>
          <button
            v-if="state.eventsMore"
            class="ay-btn ay-btn-small pi-file-more"
            type="button"
            @click="pi.refreshDetail()"
          >
            继续加载事件历史
          </button>

          <h3 class="pi-section-title">输出产物</h3>
          <div class="table-scroll">
            <table v-table-actions class="ay-table">
              <thead>
                <tr><th>产物</th><th style="width: 100px">大小</th><th style="width: 160px">操作</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in state.artifacts" :key="item.id">
                  <td class="pi-wrap">
                    {{ item.path }}
                    <div class="pi-cell-sub">SHA-256 {{ item.sha256 }}</div>
                    <div v-if="state.writebackResults[item.id]" class="muted">
                      {{ state.writebackResults[item.id] }}
                    </div>
                  </td>
                  <td>{{ item.size }} B</td>
                  <td>
                    <div class="review-row-actions">
                      <button class="ay-link" type="button" @click="pi.download(item)">下载</button>
                      <button
                        v-if="canWriteback"
                        class="ay-link"
                        type="button"
                        :disabled="
                          state.writing.includes(item.id) || !!state.writebackResults[item.id]
                        "
                        @click="confirmWriteback(item)"
                      >
                        写回网盘
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="!state.artifacts.length">
                  <td colspan="3" class="empty">暂无已授权输出产物。</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </FrontScope>
    </ConsoleDialog>

    <ConsoleDialog
      v-model:open="detailRowOpen"
      wrap-class-name="workflow-dialog"
      :title="detailRowTitle"
      width="860px"
      :footer="null"
      destroy-on-close
    >
      <FrontScope>
        <div v-if="detailRow" class="pi-detail-body">
          <div class="pi-detail-summary">
            <span class="status pi-event-status" :class="toneClass(detailRow.tone)">
              <i class="dot" />{{ detailRow.label }}
            </span>
            <span class="pi-detail-meta">{{ dateLabel(detailRow.createdAt) }}</span>
            <span v-if="detailRow.durationMs !== undefined" class="pi-detail-meta">
              {{ detailRow.durationMs < 1000 ? `${detailRow.durationMs} ms` : `${(detailRow.durationMs / 1000).toFixed(1)} s` }}
            </span>
            <span v-if="detailRow.code" class="pi-detail-code">{{ detailRow.code }} · {{ detailRow.category || '—' }}</span>
          </div>

          <div v-if="detailRow.detail" class="pi-detail-section">
            <div class="pi-detail-label">概要</div>
            <pre class="pi-detail-pre">{{ detailRow.detail }}</pre>
          </div>

          <div v-if="detailRow.errorMessage" class="pi-detail-section pi-detail-error">
            <div class="pi-detail-label">错误</div>
            <pre class="pi-detail-pre">{{ detailRow.errorMessage }}</pre>
          </div>

          <div v-if="detailRow.errorDetail" class="pi-detail-section">
            <div class="pi-detail-label">上下文</div>
            <pre class="pi-detail-pre">{{ detailRow.errorDetail }}</pre>
          </div>

          <div v-if="detailRow.errorStack && canManage" class="pi-detail-section">
            <div class="pi-detail-label">堆栈</div>
            <pre class="pi-detail-pre">{{ detailRow.errorStack }}</pre>
          </div>

          <div v-if="detailRow.input" class="pi-detail-section">
            <div class="pi-detail-label">入参（脱敏后）</div>
            <pre class="pi-detail-pre">{{ detailRow.input }}</pre>
          </div>

          <div v-if="detailRow.output" class="pi-detail-section">
            <div class="pi-detail-label">结果</div>
            <div v-if="detailRow.truncated || detailRow.outputClipped" class="pi-cell-sub pi-truncated">
              {{ detailRow.truncated ? 'pi 已截断输出（2000 行 / 50 KiB）' : '' }}{{ detailRow.outputClipped ? ' · 事件载体已截断' : '' }}
            </div>
            <pre class="pi-detail-pre">{{ detailRow.output }}</pre>
          </div>
        </div>
      </FrontScope>
    </ConsoleDialog>
  </div>
</template>

<script lang="ts" setup>
import PiRecoveryActions from '@/components/business/pi-recovery/PiRecoveryActions.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import type { PiArtifact, PiFile, PiRun, PiWorkflow } from '@/api/backend/api/piWorkflow';
  import type { PiEventRow } from './usePiConsole';
  import { computed, onMounted, ref, watch } from 'vue';
  import { Modal } from 'ant-design-vue';
  import { Icon } from '@/components/basic/icon';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import FrontScope from '@/components/basic/front-scope/index.vue';
  import { useUserStore } from '@/store/modules/user';
  import { formatSizeUnits } from '@/utils';
  import {
    isActivePiRun,
    PI_TOOLS,
    piEventRows,
    piFailure,
    piResultSummary,
    usePiConsole,
  } from './usePiConsole';

  /**
   * PI 工作流控制台
   *
   * UI 按 web-2 的 front 风格落地：panel / ay-table / tabs / 按钮组；
   * 弹层与抽屉沿用 antdv，内容用 FrontScope 补回 `.ay-scope`（弹层会 teleport 到 body），
   * 业务逻辑全部来自 usePiConsole。
   */
  defineOptions({
    name: 'PiWorkflows',
  });

  type TabId = 'workflows' | 'runs';

  const user = useUserStore();
  const pi = usePiConsole({
    has: (permission) => user.perms.includes(permission),
    userId: () => user.userInfo.id,
  });
  const { state, canView, canRun, canManage, canWriteback, selectedWorkflow } = pi;

  const statusLabels: Record<PiRun['status'], string> = {
    queued: '排队中',
    running: '执行中',
    interrupted: '已中断',
    recovering: '恢复中',
    succeeded: '成功',
    failed: '失败',
    cancelled: '已取消',
  };

  const workflowQuery = ref('');
  const definitionOpen = ref(false);
  const definitionTarget = ref<PiWorkflow>();

  const eventRows = computed(() => piEventRows(state.events, { task: state.activeRun?.task }));
  const failure = computed(() => piFailure(state.events));
  /** 表格只显示单行摘要；完整入参、结果与错误由弹窗展示，避免撑宽表格。 */
  const LINE_LIMIT = 120;
  const detailRow = ref<PiEventRow>();
  const detailRowOpen = computed({
    get: () => detailRow.value !== undefined,
    set: (open: boolean) => {
      if (!open) {
        detailRow.value = undefined;
      }
    },
  });
  const detailRowTitle = computed(() => detailRow.value ? `事件详情 · ${detailRow.value.label}` : '事件详情');

  type EventFilter = 'all' | 'tool' | 'error' | 'message' | 'system';
  const MESSAGE_LIMIT = 500;
  const eventFilter = ref<EventFilter>('all');

  function oneLine(text: string) {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length <= LINE_LIMIT ? flat : `${flat.slice(0, LINE_LIMIT)}…`;
  }
  function isMessageRow(row: PiEventRow) {
    return row.type === 'session_message' || row.type === 'assistant_progress';
  }
  function isToolRow(row: PiEventRow) {
    return !!row.toolCallId;
  }
  function isErrorRow(row: PiEventRow) {
    return row.isError === true || row.type === 'execution_error' || row.type === 'failed';
  }
  function needsDetail(row: PiEventRow) {
    // 消息 500 字符内已在列表完整展示，超出才需要弹窗；其余行有结构化内容或长文本时可查看。
    if (isMessageRow(row)) {
      return row.detail.length > MESSAGE_LIMIT;
    }
    if (isToolRow(row)) {
      return true;
    }
    return !!(row.input || row.output || row.errorMessage || row.errorDetail || row.errorStack || row.code
      || row.detail.length > MESSAGE_LIMIT);
  }
  function matchesFilter(row: PiEventRow, filter: EventFilter) {
    if (filter === 'all') {
      return true;
    }
    if (filter === 'tool') {
      return isToolRow(row);
    }
    if (filter === 'error') {
      return isErrorRow(row);
    }
    if (filter === 'message') {
      return isMessageRow(row);
    }
    return !isToolRow(row) && !isMessageRow(row) && !isErrorRow(row);
  }
  const filterOptions = computed(() => {
    const counts = { all: 0, tool: 0, error: 0, message: 0, system: 0 };
    for (const row of eventRows.value) {
      counts.all += 1;
      if (isToolRow(row)) {
        counts.tool += 1;
      }
      if (isErrorRow(row)) {
        counts.error += 1;
      }
      if (isMessageRow(row)) {
        counts.message += 1;
      }
      if (!isToolRow(row) && !isMessageRow(row) && !isErrorRow(row)) {
        counts.system += 1;
      }
    }
    return [
      { value: 'all' as const, label: '全部', count: counts.all },
      { value: 'tool' as const, label: '工具', count: counts.tool },
      { value: 'error' as const, label: '错误', count: counts.error },
      { value: 'message' as const, label: '对话', count: counts.message },
      { value: 'system' as const, label: '系统', count: counts.system },
    ];
  });
  const filteredRows = computed(() => eventFilter.value === 'all'
    ? eventRows.value
    : eventRows.value.filter(row => matchesFilter(row, eventFilter.value)));

  function timeLabel(value?: string) {
    if (!value) {
      return '—';
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString([], { hour12: false });
  }
  function durationLabel(row: PiEventRow) {
    if (row.durationMs === undefined) {
      return '';
    }
    return row.durationMs < 1000 ? `${row.durationMs} ms` : `${(row.durationMs / 1000).toFixed(1)} s`;
  }
  function detailPreview(row: PiEventRow) {
    return row.detail.length <= MESSAGE_LIMIT ? row.detail : `${row.detail.slice(0, 200)}…`;
  }
  function openDetailRow(row: PiEventRow) {
    detailRow.value = row;
  }
  function locateFailure(nodeId: string) {
    const row = eventRows.value.find(item => item.toolCallId === nodeId);
    if (row) {
      eventFilter.value = 'all';
      detailRow.value = row;
    }
  }

  const tabs = computed(() => [
    { id: 'workflows' as TabId, label: '工作流', count: state.workflowTotal },
    { id: 'runs' as TabId, label: '运行记录', count: state.total },
  ]);

  /** 列表由后端按关键字分页，这里直接使用当前页数据。 */
  const workflowRows = computed(() => state.workflows);

  let workflowSearchTimer: ReturnType<typeof setTimeout> | undefined;
  watch(workflowQuery, () => {
    clearTimeout(workflowSearchTimer);
    workflowSearchTimer = setTimeout(() => {
      void pi.loadWorkflows(1, workflowQuery.value.trim());
    }, 300);
  });

  function refreshWorkflows() {
    void pi.loadWorkflows(state.workflowPage, workflowQuery.value.trim());
  }
  function onWorkflowPage(page: number) {
    void pi.loadWorkflows(page, workflowQuery.value.trim());
  }
  function onWorkflowPageSize(size: number) {
    state.workflowPageSize = size;
    void pi.loadWorkflows(1, workflowQuery.value.trim());
  }

  const runRows = computed(() => state.runs);

  /** 模型下拉选项：取自「模型服务 → 我的模型」（只列 enabled）。 */
  const modelOptions = computed(() => {
    const options = state.models.map((item) => ({
      value: `newapi/${item.displayName}`,
      label: item.channel_names?.length
        ? `${item.displayName} · ${item.channel_names.join(' / ')}`
        : item.displayName,
    }));
    const current = state.publishForm.model;
    if (current && !options.some((option) => option.value === current)) {
      options.unshift({ value: current, label: `${current}（不在模型目录中）` });
    }
    return options;
  });

  /** 内置工具选项：能力目录优先，加载失败时退化为常量。 */
  const toolOptions = computed(() => {
    const tools = state.capabilities.builtinTools.length
      ? state.capabilities.builtinTools
      : PI_TOOLS.map((code) => ({ code, label: code }));
    return tools.map((tool) => ({ label: `${tool.label}（${tool.code}）`, value: tool.code }));
  });

  const skillOptions = computed(() =>
    state.capabilities.skills.map((skill) => ({
      value: skill.code,
      label: `${skill.name}（${skill.code}）`,
    })),
  );

  const mcpOptions = computed(() =>
    state.capabilities.mcpServers.map((server) => ({
      value: server.code,
      label: `${server.name}（${server.code}）· ${server.type === 'sse' ? 'SSE' : server.type === 'stdio' ? 'stdio' : 'HTTP'}`,
    })),
  );

  /** 已按动作选择的系统，用于决定 MCP 历史动作是否回显 */
  const extSelectedActions = computed(() =>
    new Set(
      state.publishForm.externalSystems
        .filter((ref) => ref.all !== true && (ref.actions ?? []).length > 0)
        .map((ref) => ref.system),
    ),
  );

  /**
   * 树形选择：系统节点本身代表“整个系统”，其下子节点是具体动作。
   * - 点系统节点 → `all:<system>`；
   * - 点动作节点 → `<system>::<action>`；
   * - 同一系统内两种值同时存在时，以“最后一次点击”为准。
   */
  const extTreeData = computed(() =>
    state.capabilities.externalSystems.map((system) => {
      const isMcp = system.callMode === 'mcp';
      const actionsSelected = extSelectedActions.value.has(system.code);
      const node: {
        title: string
        value: string
        disabled?: boolean
        children?: { title: string, value: string }[]
      } = {
        title: isMcp
          ? `${system.name}（${system.code}） · MCP ${system.mcpTransport === 'sse' ? 'SSE' : 'HTTP'}`
          : system.actions.length > 0
            ? `${system.name}（${system.code}）（${system.actions.length} 个动作）`
            : `${system.name}（${system.code}）（0 个动作，请先登记动作）`,
        value: `all:${system.code}`,
        // HTTP 型没有动作时整选没有意义；MCP 型不依赖动作目录
        disabled: !isMcp && system.actions.length === 0,
      };
      // HTTP 型展开动作；MCP 型仅在编辑历史定义时回显已有动作
      if (!isMcp || actionsSelected) {
        node.children = system.actions.map((action) => ({
          title: `${action.name || action.code}（${action.kind === 'write' ? '写' : '读'}）${isMcp ? ' · 历史动作' : ''}`,
          value: `${system.code}::${action.code}`,
        }));
      }
      return node;
    }),
  );

  const mcpServerCodes = computed({
    get: () => state.publishForm.mcpServers.map((ref) => ref.server),
    set: (value: string[] | undefined) => {
      state.publishForm.mcpServers = (value ?? []).map((server) => ({ server }));
    },
  });

  const extSelections = computed(() =>
    state.publishForm.externalSystems.flatMap((ref) =>
      ref.all
        ? [`all:${ref.system}`]
        : (ref.actions ?? []).map((action) => `${ref.system}::${action}`),
    ),
  );

  /**
   * 树形选择变化：以本次点击的节点（extra.triggerValue）为准解决同系统冲突。
   * 点系统节点 → 丢弃该系统动作；点动作节点 → 丢弃整系统引用。
   */
  function onExtChange(
    value: string[] | undefined,
    _labels: unknown,
    extra?: { triggerValue?: unknown, selected?: boolean },
  ) {
    const whole = new Set<string>();
    const grouped = new Map<string, string[]>();
    for (const key of value ?? []) {
      if (key.startsWith('all:')) {
        const system = key.slice(4);
        if (system !== '') whole.add(system);
        continue;
      }
      const separator = key.indexOf('::');
      if (separator <= 0) continue;
      const system = key.slice(0, separator);
      const action = key.slice(separator + 2);
      if (action === '') continue;
      grouped.set(system, [...(grouped.get(system) ?? []), action]);
    }

    if (extra?.selected !== false && extra?.triggerValue !== undefined) {
      const clicked = String(extra.triggerValue);
      if (clicked.startsWith('all:')) {
        grouped.delete(clicked.slice(4));
      }
      else if (clicked.includes('::')) {
        const separator = clicked.indexOf('::');
        if (separator > 0) whole.delete(clicked.slice(0, separator));
      }
    }

    // writeConfirm 固定为 true：工作流只能收紧，不能放宽系统级的写审批
    state.publishForm.externalSystems = [
      ...[...whole].map((system) => ({ system, all: true, actions: [], writeConfirm: true })),
      ...[...grouped.entries()]
        .filter(([system]) => !whole.has(system))
        .map(([system, actions]) => ({ system, actions, all: false, writeConfirm: true })),
    ];
  }

  function switchTab(id: TabId) {
    state.tab = id;
  }

  function dateLabel(value?: string) {
    return value ? new Date(value).toLocaleString() : '—';
  }

  function modelText(item: PiWorkflow) {
    return item.definition.model || '—';
  }

  function sandboxText(item: PiWorkflow) {
    const { memoryMb, cpus, timeoutSec } = item.definition.sandbox;
    return `${memoryMb} MB · ${cpus} CPU · ${timeoutSec} 秒`;
  }

  function externalText(item: PiWorkflow) {
    const refs = item.definition.externalSystems ?? [];
    if (!refs.length) return '无';
    return refs
      .map((ref) => `${ref.system}：${ref.all ? '整系统' : (ref.actions ?? []).join(' / ')}`)
      .join('；');
  }

  function capabilityText(item: PiWorkflow) {
    const { tools, skills, mcpServers, externalSystems } = item.definition;
    const parts = [
      tools.length ? `工具 ${tools.length}` : '',
      skills?.length ? `技能 ${skills.length}` : '',
      mcpServers?.length ? `MCP ${mcpServers.length}` : '',
      externalSystems?.length ? `外部系统 ${externalSystems.length}` : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : '无';
  }

  function statusClass(status: PiRun['status']) {
    if (status === 'succeeded') return 'ok';
    if (status === 'failed') return 'failed';
    if (status === 'running') return 'running';
    return 'disabled';
  }

  function toneClass(tone: string) {
    if (tone === 'green') return 'ok';
    if (tone === 'red') return 'failed';
    if (tone === 'blue') return 'running';
    return 'disabled';
  }

  function openDefinition(item: PiWorkflow) {
    definitionTarget.value = item;
    definitionOpen.value = true;
  }

  function removeResource(key: string) {
    state.resourceKeys = state.resourceKeys.filter((item) => item !== key);
  }

  function changePageSize(size: number) {
    state.pageSize = size;
    void pi.loadRuns(1);
  }

  /** 与后端 pi_resources 的单文件上限一致（nest-admin pi-resource.service.ts 的 MAX_RESOURCE_SIZE）。 */
  const MAX_RESOURCE_BYTES = 200 * 1024 * 1024;
  const MAX_RESOURCE_COUNT = 10;
  const resourceSizeLimitLabel = formatSizeUnits(MAX_RESOURCE_BYTES);

  function isOversize(file: PiFile) {
    return file.type === 'file' && Number(file.fsize || 0) > MAX_RESOURCE_BYTES;
  }

  function resourceBlockReason(file: PiFile) {
    if (file.type !== 'file') return '';
    if (isOversize(file)) return `超过单文件 ${resourceSizeLimitLabel} 上限`;
    if (state.resourceKeys.length >= MAX_RESOURCE_COUNT) return `已选满 ${MAX_RESOURCE_COUNT} 个文件`;
    return '';
  }

  function fileSizeLabel(file: PiFile) {
    return file.type === 'dir' ? '—' : formatSizeUnits(Number(file.fsize || 0));
  }

  function chooseFile(file: PiFile) {
    if (file.type === 'dir') {
      void pi.browseFiles(`${state.filePath}${file.name}/`);
    } else {
      pi.addResource(`${state.filePath}${file.name}`);
    }
  }

  function parentFolder() {
    void pi.browseFiles(state.filePath.replace(/[^/]+\/$/, ''));
  }

  function confirmCancel(run: PiRun) {
    Modal.confirm({
      maskClosable: false,
      title: '确认取消任务？',
      content: '运行中任务会在安全检查点停止。',
      okText: '取消任务',
      okType: 'danger',
      cancelText: '返回',
      onOk: () => pi.cancel(run, true),
    });
  }
  function confirmRerun(run: PiRun) {
    Modal.confirm({ title: '重新运行并创建新任务？',
      content: '将重新校验当前授权，使用最新工作流创建新运行；原任务、报告与附件保留。',
      okText: '创建新任务', cancelText: '返回', onOk: () => pi.rerun(run),
    })
  }

  async function requestRecoverySize(run: PiRun) {
    try { await pi.recoveryData(run, 'inspect') }
    catch (error) { state.detailError = error instanceof Error ? error.message : '占用统计请求失败' }
  }
  function confirmPurge(run: PiRun) {
    Modal.confirm({
      title: '永久清理此任务的恢复数据？',
      content: `会话 ${run.recoveryStorage?.sessionBytes ?? 0} 字节，文件 ${run.recoveryStorage?.workspaceBytes ?? 0} 字节，脚本回执 ${run.recoveryStorage?.jobBytes ?? 0} 字节。清理不可撤销，之后无法继续或补交附件。原报告和已上传附件保留。`,
      okText: '确认永久清理', okType: 'danger', cancelText: '保留数据',
      onOk: () => pi.recoveryData(run, 'purge', true),
    })
  }

  function confirmWriteback(artifact: PiArtifact) {
    Modal.confirm({
      maskClosable: false,
      title: '确认将此产物写回个人网盘？',
      content: '不会覆盖已有文件；不确定的写入不会自动重试。',
      okText: '写回',
      cancelText: '取消',
      onOk: () => pi.writeback(artifact, true),
    });
  }

  watch(
    () => selectedWorkflow.value?.definition.allowOutputExport,
    () => {
      state.exportOutput = false;
    },
  );

  watch(
    () => [user.token, user.perms.join(',')],
    () => {
      if (canView.value) {
        void pi.initialize();
      } else {
        pi.reset();
      }
    },
  );

  onMounted(pi.initialize);
</script>

<style lang="less">
  .ay-scope {
    .pi-wrap {
      overflow-wrap: anywhere;
      white-space: normal;
    }

    .pi-cell-sub {
      margin-top: 2px;
      font-size: 12px;
      color: var(--muted);
      overflow-wrap: anywhere;
    }

    .pi-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      overflow-wrap: anywhere;
    }

    .pi-workflow-table td,
    .pi-run-table td {
      vertical-align: top;
    }

    .status.ok {
      color: var(--ui-success);
    }

    .status.failed {
      color: var(--ui-danger);
    }

    .status.running {
      color: var(--ui-accent);
    }

    .pi-modal-strip {
      margin: 0 0 14px;
    }

    .pi-modal-note {
      margin: 10px 0 0;
    }

    .pi-form .ant-form-item {
      margin-bottom: 14px;
    }

    .pi-resource-row {
      display: flex;
      gap: 8px;
      align-items: center;
      width: 100%;
    }

    .pi-resource-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
    }

    .pi-tag-close {
      padding: 0;
      border: 0;
      margin-left: 4px;
      font-size: 12px;
      color: inherit;
      background: transparent;
      cursor: pointer;
    }

    .pi-definition-table th {
      width: 132px;
      vertical-align: top;
      font-weight: 500;
      color: var(--muted);
      white-space: nowrap;
    }

    .pi-definition-table td {
      vertical-align: top;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .pi-prompt {
      margin-top: 16px;
    }

    .pi-prompt-label {
      margin-bottom: 6px;
      font-size: 12px;
      color: var(--muted);
    }

    .pi-pre {
      max-height: 260px;
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.7;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      overflow: auto;
    }

    /* 弹层内不沿用页面级的工具栏内边距 */
    .pi-detail-toolbar,
    .pi-file-toolbar {
      padding: 0 0 14px;
    }

    .pi-section-title {
      margin: 26px 0 6px;
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
    }

    .pi-section-note {
      margin: 0 0 10px;
    }

    .pi-event-scroll {
      max-height: 420px;
      padding-right: 2px;
      overflow: auto;
    }

    .pi-event-filters {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 10px;
    }

    .pi-event-filter {
      padding: 3px 10px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: #fff;
      color: var(--muted);
      font-size: 12px;
      line-height: 20px;

      span {
        margin-left: 4px;
        opacity: 0.7;
      }

      &.active {
        border-color: var(--ui-warning);
        background: #fff4eb;
        color: var(--ui-warning);
      }
    }

    .pi-timeline-item {
      display: grid;
      grid-template-columns: 62px 12px minmax(0, 1fr);
      gap: 8px;
      align-items: start;
      padding: 8px 8px 8px 4px;
      border-bottom: 1px solid #f0f2f5;
      border-left: 2px solid transparent;

      &:last-child {
        border-bottom: 0;
      }

      &.is-error {
        border-left-color: var(--ui-danger);
        background: #fff8f8;
      }
    }

    .pi-timeline-time {
      padding-top: 2px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: var(--muted);
      white-space: nowrap;
    }

    .pi-timeline-marker {
      display: flex;
      justify-content: center;
      padding-top: 6px;

      .dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: currentColor;
      }

      &.ok {
        color: var(--ui-success);
      }

      &.failed {
        color: var(--ui-danger);
      }

      &.running {
        color: var(--ui-accent);
      }

      &.disabled {
        color: var(--ui-muted);
      }
    }

    .pi-timeline-content {
      min-width: 0;
    }

    .pi-timeline-head {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 10px;
      align-items: baseline;
    }

    .pi-timeline-label {
      font-size: 12px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .pi-tool-state {
      padding: 0 6px;
      border-radius: 4px;
      background: color-mix(in srgb, var(--ui-success) 10%, transparent);
      color: var(--ui-success);
      font-size: 12px;
      line-height: 16px;

      &.failed {
        background: color-mix(in srgb, var(--ui-danger) 10%, transparent);
        color: var(--ui-danger);
      }

      &.running {
        background: #eef4ff;
        color: var(--ui-accent);
      }
    }

    .pi-timeline-code {
      padding: 0 6px;
      border-radius: 4px;
      background: color-mix(in srgb, var(--ui-danger) 10%, transparent);
      color: var(--ui-danger);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }

    .pi-timeline-meta {
      display: inline-flex;
      gap: 10px;
      align-items: baseline;
      margin-left: auto;
      font-size: 12px;
      color: var(--muted);
      white-space: nowrap;
    }

    .pi-timeline-detail {
      padding: 0;
      background: transparent;
      font-size: 12px;
    }

    .pi-timeline-line {
      margin-top: 4px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--ui-secondary);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .pi-timeline-ellipsis {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .pi-timeline-message {
      margin-top: 5px;
      font-size: 12px;
      line-height: 1.65;
      color: var(--ui-text);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .pi-detail-body {
      max-height: 62vh;
      padding-right: 4px;
      overflow: auto;
    }

    .pi-detail-summary {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
      align-items: center;
      padding: 10px 12px;
      border-radius: 6px;
      background: #f6f8fb;
    }

    .pi-detail-meta {
      font-size: 12px;
      color: var(--muted);
    }

    .pi-detail-code {
      padding: 1px 7px;
      border-radius: 4px;
      background: color-mix(in srgb, var(--ui-danger) 10%, transparent);
      color: var(--ui-danger);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }

    .pi-detail-section {
      margin-top: 16px;
    }

    .pi-detail-label {
      margin-bottom: 6px;
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
    }

    .pi-detail-pre {
      max-height: 240px;
      margin: 0;
      padding: 10px 12px;
      border: 1px solid #e8eaf0;
      border-radius: 6px;
      background: #fbfcfe;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.7;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      overflow: auto;
    }

    .pi-detail-error .pi-detail-pre {
      border-color: var(--ui-danger);
      background: color-mix(in srgb, var(--ui-danger) 10%, transparent);
    }

    .pi-failure-card {
      margin: 16px 0 0;
      padding: 12px 14px;
      border: 1px solid var(--ui-danger);
      border-radius: 6px;
      background: color-mix(in srgb, var(--ui-danger) 10%, transparent);

      .pi-failure-head {
        display: flex;
        gap: 10px;
        align-items: center;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }

      .pi-pre {
        max-height: 180px;
        margin-top: 6px;
      }
    }

    .pi-failure-text {
      color: var(--ui-danger);
    }

    .pi-truncated {
      color: var(--ui-warning);
    }

    .pi-file-scroll {
      max-height: 320px;
    }

    /* 原型基线的 .ay-link 没有禁用态：不补这条，被禁用的「选择」看起来仍可点。 */
    .ay-link:disabled,
    .ay-link:disabled:hover {
      color: var(--ay-muted);
      cursor: not-allowed;
      text-decoration: none;
    }

    .pi-file-hint {
      font-size: 12px;
      color: var(--muted);
    }

    .pi-file-block {
      display: block;
      margin-top: 2px;
      font-size: 11px;
      color: #b23b3b;
    }

    .pi-file-size {
      font-size: 12px;
      color: var(--muted);
      white-space: nowrap;

      &.is-over {
        color: #b23b3b;
      }
    }

    .pi-file-more {
      margin-top: 12px;
    }
  }
</style>
