import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'web-2/package.json'));
const vue = require('vue');
const { renderToString } = require('vue/server-renderer');
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
const ts = require('typescript');
const XLSX = require('xlsx');
const base = path.join(root, 'web-2/src/views/system/business-reference-data');
const cache = new Map();
const user = vue.reactive({ perms: [], userInfo: { id: 71, nickname: '验收用户' } });
const routeState = vue.reactive({ path: '/system/business-reference-data', name: '/system/business-reference-data', meta: { title: '业务基础数据' } });
const storage = new Map();
globalThis.localStorage = {
  getItem: key => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};

/**
 * 内存版假后端：契约与 nest-admin/src/modules/business-reference-data 保持一致，
 * 让页面状态层跑真实的异步流程（列表/详情/行编辑/重导入/引用/删除保护）。
 */
function createFakeApi() {
  const sources = new Map();
  const rows = new Map();
  const tags = new Map([['药品主数据', 3], ['基础台账', 2]]);
  // 从 100 起，避免与手工 seed 的 ds-1 冲突（否则新建会覆盖示例数据）
  let seq = 100;
  let failNextUpdate = false;
  const now = () => new Date().toISOString();
  const id = prefix => `${prefix}-${++seq}`;

  function seed() {
    const sourceId = 'ds-1';
    const columns = [
      { id: 'c-1', label: '药品编码', ord: 0, active: true, present: true },
      { id: 'c-2', label: '药品名称', ord: 1, active: true, present: true },
      { id: 'c-3', label: '规格', ord: 2, active: true, present: true },
      { id: 'c-4', label: '备注', ord: 3, active: false, present: true },
    ];
    sources.set(sourceId, {
      id: sourceId, name: '示例 · 药品基础台账', description: '原型示例数据', tags: ['药品主数据', '基础台账'],
      rowCount: 2, columnCount: 4, activeColumnCount: 3,
      fileName: 'demo-drug.xlsx', fileSize: 1024, createdAt: '2024-01-12T07:11:40.000Z', updatedAt: '2026-11-19T07:11:40.000Z',
      columns,
    });
    rows.set(sourceId, [
      { id: 'r-1', ord: 0, cells: { 'c-1': 'YP-0001', 'c-2': '示例阿莫西林胶囊', 'c-3': '0.25g×24粒', 'c-4': '基药' }, origin: 'file', manualColumns: [], updatedAt: now() },
      { id: 'r-2', ord: 1, cells: { 'c-1': 'YP-0002', 'c-2': '示例布洛芬缓释胶囊', 'c-3': '0.3g×20粒', 'c-4': '' }, origin: 'file', manualColumns: [], updatedAt: now() },
    ]);
  }
  seed();

  function columnResponse(source) {
    source.activeColumnCount = source.columns.filter(column => column.active).length;
    source.columnCount = source.columns.length;
    source.updatedAt = new Date(Date.parse(source.updatedAt) + 1000).toISOString();
    return source.columns.map(column => ({ ...column }));
  }

  function listSources({ page = 1, pageSize = 10, keyword } = {}) {
    const all = [...sources.values()].filter(item => !item.deleted);
    const filtered = keyword
      ? all.filter(item => [item.name, item.description, item.fileName, ...(item.tags || [])].some(text => String(text || '').includes(keyword)))
      : all;
    return { items: filtered.slice((page - 1) * pageSize, page * pageSize).map(item => ({ ...item })), total: filtered.length, page, pageSize };
  }

  return {
    get sources() { return sources; },
    get rowMap() { return rows; },
    columnBatchCalls: 0,
    /** 每个用例开始前重置内存数据，避免用例之间互相污染 */
    reset() {
      sources.clear();
      rows.clear();
      this.columnBatchCalls = 0;
      seed();
    },
    breakNextUpdate() { failNextUpdate = true; },
    list: async params => listSources(params),
    detail: async (sourceId) => {
      const source = sources.get(sourceId);
      if (!source) throw new Error('基础数据表不存在');
      return { ...source, columns: source.columns.map(column => ({ ...column })) };
    },
    create: async payload => {
      const sourceId = id('ds');
      const source = { id: sourceId, name: payload.name, description: payload.description || '', tags: payload.tags || [], status: 'active', rowCount: 0, columnCount: 0, fileName: '', fileSize: 0, createdAt: now(), updatedAt: now(), businessKeyColumnId: null, columns: [] };
      sources.set(sourceId, source);
      return source;
    },
    update: async (sourceId, payload) => {
      const source = sources.get(sourceId);
      if (!source) throw new Error('基础数据表不存在');
      if (!payload.name) throw new Error('基础数据表名称不能为空');
      Object.assign(source, { name: payload.name, description: payload.description ?? source.description, tags: payload.tags ?? source.tags, updatedAt: now() });
      for (const tag of source.tags) tags.set(tag, (tags.get(tag) || 0) + 1);
      return source;
    },
    remove: async (sourceId) => {
      const source = sources.get(sourceId);
      source.deleted = true;
      return { deleted: true };
    },
    importPreview: async (file) => ({ dryRun: true, name: file.name.replace(/\.[^.]+$/, ''), sheetName: 'Sheet1', columnCount: 2, rowCount: 1, columns: ['名称', '数量'], warnings: [], duplicateFile: false }),
    importCommit: async (file, _fileName, meta = {}) => {
      const sourceId = id('ds');
      const columns = [
        { id: `${sourceId}-c1`, label: '名称', ord: 0, active: true, present: true },
        { id: `${sourceId}-c2`, label: '数量', ord: 1, active: true, present: true },
      ];
      const source = { id: sourceId, name: meta.name || file.name, description: meta.description || '', tags: String(meta.tags || '').split(',').filter(Boolean), status: 'active', rowCount: 1, columnCount: 2, fileName: file.name, fileSize: file.size, createdAt: now(), updatedAt: now(), businessKeyColumnId: null, columns, currentVersion: { id: `${sourceId}-v1`, fileName: file.name, fileSize: file.size, checksum: 'b'.repeat(64), rowCount: 1, columnCount: 2, createdAt: now() }, versions: [] };
      sources.set(sourceId, source);
      rows.set(sourceId, [{ id: `${sourceId}-r1`, ord: 0, businessKey: '', cells: { [columns[0].id]: '甲', [columns[1].id]: '1' }, origin: 'file', manualColumns: [], status: 'active', updatedAt: now() }]);
      return source;
    },
    reimportPreview: async (sourceId, file, _fileName, includeIncremental = true) => ({
      dryRun: true, mode: 'reimport', sourceId, fileName: file.name, fileSize: file.size, sheetName: 'Sheet1',
      rowCount: 1, duplicateFile: false, warnings: [],
      summary: {
        existing: 2, duplicated: 1, added: 1, removed: 1, manualOverwritten: 1, duplicateInFile: 0, duplicateSamples: [],
        incrementalAvailable: 2, incrementalBring: includeIncremental ? 2 : 0,
      },
    }),
    reimportCommit: async (sourceId, file) => {
      const source = sources.get(sourceId);
      source.fileName = file.name;
      source.rowCount = 3;
      source.updatedAt = now();
      return { rowCount: 3, columnCount: 2, summary: { existing: 2, duplicated: 1, added: 1, removed: 1, manualOverwritten: 1 } };
    },
    appendPreview: async (sourceId, file) => ({
      dryRun: true, mode: 'append', sourceId, fileName: file.name, fileSize: file.size, sheetName: 'Sheet1',
      rowCount: 1, duplicateFile: false, warnings: [],
      summary: { existing: 2, duplicated: 0, added: 1, removed: 0, manualOverwritten: 0, duplicateInFile: 0, duplicateSamples: [] },
    }),
    appendCommit: async (sourceId) => {
      const source = sources.get(sourceId);
      const list = rows.get(sourceId) || [];
      list.push({ id: id('r'), ord: list.length, cells: { 'c-1': 'APPEND-1', 'c-2': '追加药品' }, origin: 'append', manualColumns: [], updatedAt: now() });
      rows.set(sourceId, list);
      source.rowCount += 1;
      return { rowCount: source.rowCount, columnCount: 2, added: 1, summary: { existing: 2, duplicated: 0, added: 1, removed: 0 } };
    },
    columns: async sourceId => sources.get(sourceId).columns,
    updateColumn: async (sourceId, columnId, payload) => {
      const source = sources.get(sourceId);
      const column = source.columns.find(item => item.id === columnId);
      if (!column) throw new Error('列不存在');
      Object.assign(column, payload);
      return columnResponse(source);
    },
    updateColumns: async (sourceId, changes) => {
      const source = sources.get(sourceId);
      state.api.columnBatchCalls += 1;
      (changes || []).forEach((change) => {
        const column = source.columns.find(item => item.id === change.columnId);
        if (column) column.active = change.active;
      });
      return columnResponse(source);
    },
    rows: async (sourceId, { page = 1, pageSize = 20, keyword } = {}) => {
      const list = (rows.get(sourceId) || []).filter(row => !row.deleted && (!keyword || Object.values(row.cells).some(value => String(value).includes(keyword))));
      return { items: list.slice((page - 1) * pageSize, page * pageSize).map(row => ({ ...row, cells: { ...row.cells } })), total: list.length, page, pageSize };
    },
    createRow: async (sourceId, cells) => {
      const list = rows.get(sourceId) || [];
      const row = { id: id('r'), ord: list.length, cells: { ...cells }, origin: 'manual', manualColumns: Object.keys(cells), updatedAt: now() };
      list.push(row);
      rows.set(sourceId, list);
      sources.get(sourceId).rowCount += 1;
      return { rowCount: list.length };
    },
    updateRow: async (sourceId, rowId, payload) => {
      if (failNextUpdate) {
        failNextUpdate = false;
        throw new Error('该行已被其他人修改，请刷新后重试');
      }
      const row = (rows.get(sourceId) || []).find(item => item.id === rowId);
      if (!row) throw new Error('数据行不存在');
      row.cells = { ...row.cells, ...(payload.changes || {}) };
      row.manualColumns = [...new Set([...row.manualColumns, ...Object.keys(payload.changes || {})])];
      row.updatedAt = now();
      return { ...row, cells: { ...row.cells } };
    },
    removeRow: async (sourceId, rowId) => {
      const row = (rows.get(sourceId) || []).find(item => item.id === rowId);
      row.deleted = true;
      sources.get(sourceId).rowCount -= 1;
      return { deleted: true, rowCount: sources.get(sourceId).rowCount };
    },
    batchRows: async (sourceId, ids) => {
      const list = rows.get(sourceId) || [];
      const removable = list.filter(row => ids.includes(row.id));
      removable.forEach((row) => { row.deleted = true; });
      sources.get(sourceId).rowCount -= removable.length;
      return { deleted: removable.length, rowCount: sources.get(sourceId).rowCount };
    },
    exportMatrix: async () => ({ fileName: '导出.xlsx', matrix: [['药品编码', '药品名称', '规格'], ['YP-0001', '示例阿莫西林胶囊', '0.25g×24粒']], columnCount: 3, rowCount: 1 }),
    tagSuggestions: async keyword => [...tags.entries()]
      .filter(([tag]) => !keyword || tag.includes(keyword))
      .map(([tag, usageCount]) => ({ tag, usageCount, lastUsedAt: now() })),
  };
}

// Compile the real route and its SFC children with Vue's own compiler.
// Only the login store, router, message service and HTTP api are replaced.
function load(file, { ssr = true } = {}) {
  // SSR 与客户端编译产物不同（ssrRender vs render），缓存键要区分，否则组件挂载不上去
  const cacheKey = ssr ? file : `${file}?client`;
  if (cache.has(cacheKey)) return cache.get(cacheKey).exports;
  const module = { exports: {} }; cache.set(cacheKey, module);
  let source = readFileSync(file, 'utf8');
  if (file.endsWith('.vue')) {
    const { descriptor, errors } = parse(source, { filename: file });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: file, inlineTemplate: true, templateOptions: { ssr } });
    source = script.content;
    if (!descriptor.scriptSetup) {
      const compiled = compileTemplate({ source: descriptor.template.content, filename: file, id: file, ssr, ssrCssVars: ssr ? [] : undefined, compilerOptions: { bindingMetadata: script.bindings } });
      assert.deepEqual(compiled.errors, []);
      source += '\n' + compiled.code;
    }
  }
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h', esModuleInterop: true } }).outputText;
  const localRequire = name => {
    if (name.includes('/basic/console-controls/') || name.startsWith('@kousum/semi-ui-vue/')) return { render() { return vue.h('span', this.$slots.default?.()) } };
    if (name.includes('/basic/console-dialog/')) return { props: ['open', 'visible', 'title'], render() {
      return this.open || this.visible ? vue.h(vue.Teleport, { to: 'body' }, [this.title, ...Object.values(this.$slots).flatMap(slot => slot())]) : null;
    } };
    if (name === 'vue') return vue;
    if (name === 'vue/server-renderer') return require('vue/server-renderer');
    if (name === '@/store/modules/user') return { useUserStore: () => user };
    if (name === 'vue-router') return { useRoute: () => routeState };
    if (name === '@/components/basic/title-i18n') return { TitleI18n: { props: ['title'], render() { return this.title } } };
    if (name.includes('basic/pro-config-provider')) return { render() { return this.$slots.default?.() } };
    if (name === '@/components/basic/icon') return { Icon: { render() { return null } } };
    if (name === '@/utils/dateUtil') return { formatToDateTime: value => require('dayjs')(value).format('YYYY-MM-DD HH:mm:ss') };
    if (name === '@/components/core/dynamic-table') return { useTable: () => [{ props: ['columns','dataSource'], render() {
      return vue.h('section', [this.$slots.toolbar?.(), vue.h('table', [
        vue.h('tr', this.columns.map(col => vue.h('th', col.title))),
        ...this.dataSource.map(record => vue.h('tr', this.columns.map(col => vue.h('td', [col.customRender({record})])))),
      ])]);
    } }] };
    if (name === 'ant-design-vue') return { Tag: 'span', Tooltip: {render() {return vue.h('span', {title:this.$attrs.title}, this.$slots.default?.())}}, Button: {render() {return vue.h('button', this.$slots.default?.())}}, Divider: 'span', message: { info() {}, error() {}, success() {} } };
    if (name === '@/api/backend/api/businessReferenceData') return { businessReferenceDataApi: state.api, BUSINESS_REFERENCE_DATA_PERMISSIONS: state.permissions, REFERENCE_EXPORT_REQUEST_TIMEOUT_MS: 40_000 };
    if (name === '@/utils/request') return { baseApiUrl: 'http://localhost:7001/api' };
    if (file.endsWith('routeHelper.tsx')) {
      if (name === '../asyncModules') {
        return {
          asyncRoutes: {
            'system/business-reference-data/index': () => Promise.resolve({ default: Route }),
            'system/data-source/index': () => Promise.resolve({ default: { name: 'DataSourcePage' } }),
          },
        };
      }
      if (name === '@/utils/urlUtils') return { uniqueSlash: value => value.replace(/\/{2,}/g, '/') };
      if (name === '@/utils/log') return { warn: value => assert.fail(value) };
      if (name === '@/components/basic/iframe-page' || name.startsWith('@/router')) return {};
    }
    if (name === 'xlsx') return XLSX;
    if (/\.(css|less)$/.test(name)) return {};
    const target = name.startsWith('@/') ? path.join(root, 'web-2/src', name.slice(2)) : path.resolve(path.dirname(file), name);
    const resolved = [target, `${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.mjs`, path.join(target, 'index.ts'), path.join(target, 'index.vue')].find(candidate => existsSync(candidate) && statSync(candidate).isFile());
    assert.ok(resolved, `Missing dependency: ${name} from ${file}`);
    return load(resolved);
  };
  new Function('require', 'module', 'exports', 'h', code)(localRequire, module, module.exports, vue.h);
  if (module.exports.ssrRender) module.exports.default.ssrRender = module.exports.ssrRender;
  return module.exports;
}

const state = { api: null, permissions: { list: 'system:business-reference-data:list', import: 'system:business-reference-data:import', update: 'system:business-reference-data:update', delete: 'system:business-reference-data:delete', export: 'system:business-reference-data:export' } };
state.api = createFakeApi();
const Route = load(path.join(base, 'index.vue')).default;
const View = load(path.join(base, 'components/BusinessReferenceDataView.vue')).default;
const { businessReferenceDataContextKey } = load(path.join(base, 'context.js'));
const { useBusinessReferenceData } = load(path.join(base, 'reference-table/useBusinessReferenceData.js'));
const { normalizeTags, checkTag } = load(path.join(base, 'reference-table/business-reference-data-state.mjs'));

const allPermissions = Object.values(state.permissions);

async function routeHtml(perms) {
  user.perms = perms;
  return renderToString(vue.createSSRApp(Route));
}

function setupState(options = {}) {
  state.api.reset();
  const notices = [];
  const context = vue.reactive({
    storageKey: 'ai-sec-data-sources-web2-71',
    toast: text => notices.push(text),
    perms: allPermissions,
    ...options,
  });
  let businessReferenceData;
  const renderer = vue.createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} });
  const app = renderer.createApp({ setup() { businessReferenceData = useBusinessReferenceData(context); return () => null; } });
  app.mount({});
  return { p: businessReferenceData, context, notices, unmount: () => app.unmount() };
}

async function flush() {
  await vue.nextTick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await vue.nextTick();
}

async function viewHtml(p) {
  const app = vue.createSSRApp(View);
  app.provide(businessReferenceDataContextKey, { businessReferenceData: p });
  const ssr = {};
  const html = await renderToString(app, ssr);
  return { html, teleports: ssr.teleports?.body || '' };
}

function workbookFile(name, matrix) {
  const sheet = XLSX.utils.aoa_to_sheet(matrix);
  const data = XLSX.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: sheet } }, { type: 'array', bookType: 'xlsx' });
  return new File([data], name);
}

test('菜单组件路径直达各自页面，历史兼容映射已移除', async () => {
  const { transformMenuToRoutes } = load(path.join(root, 'web-2/src/router/helper/routeHelper.tsx'));
  const { buildConsoleNavigation } = load(path.join(root, 'web-2/src/layout/shell/console-navigation.ts'));
  const { breadcrumbOf } = load(path.join(root, 'web-2/src/layout/shell/nav.ts'));
  const [system] = transformMenuToRoutes([{
    path: '/system', meta: { type: 0, title: '系统管理' },
    children: [
      { path: '/system/business-reference-data', meta: { type: 1, title: '业务基础数据' }, component: 'system/business-reference-data/index' },
      { path: '/system/data-source', meta: { type: 1, title: '数据源管理' }, component: 'system/data-source/index' },
    ],
  }]);
  const [brd, dataSource] = system.children;

  // 业务基础数据：组件即菜单里配置的 system/business-reference-data/index
  assert.equal((await brd.component()).default, Route);
  assert.equal(brd.path, '/system/business-reference-data');
  assert.equal(breadcrumbOf([system, brd]).at(-1).meta.title, '业务基础数据');

  // 数据源管理：不再被兼容分支改写成业务基础数据页面
  assert.equal((await dataSource.component()).default.name, 'DataSourcePage');
  assert.equal(dataSource.path, '/system/data-source');

  // 侧边栏白名单：系统管理下两项都出现，顺序与 console-navigation 一致
  assert.deepEqual(buildConsoleNavigation([system])[0].children.map(item => item.label), ['业务基础数据', '数据源管理']);
});

test('获准用户渲染基础数据表页面骨架，未授权用户拒绝访问', async () => {
  storage.clear();
  const granted = await routeHtml(allPermissions);
  assert.match(granted, /<table/);
  assert.match(granted, /导入数据表/);
  assert.match(granted, /aria-label="选择重新导入的文件"/);
  assert.match(granted, /刷新/, '列表工具栏可见');
  assert.doesNotMatch(granted, /本地演示数据/);
  assert.equal((granted.match(/<a-switch/g) || []).length, 0, '列表页不应出现有效列开关');

  const denied = await routeHtml([]);
  assert.match(denied, /未获得/);
  assert.doesNotMatch(denied, /ds-app|ds-table/);
  assert.doesNotMatch(denied, /选择 Excel 基础数据表文件/, '无权限时不渲染导入按钮');
});

test('列表渲染接口返回的基础数据表：标签、来源文件与操作入口', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    const { html } = await viewHtml(p);
    assert.match(html, /示例 · 药品基础台账/);
    assert.match(html, /brd-tags/);
    assert.match(html, /药品主数据/);
    assert.match(html, /demo-drug\.xlsx/);
    assert.match(html, /<th>创建时间<\/th>/);
    assert.match(html, /<td>2024[/-]0?1[/-]12/);
    assert.doesNotMatch(html, /<td>2026[/-]11[/-]19/);
    assert.match(html, /重新导入/);
    assert.match(html, /导出/);
    assert.match(html, /编辑信息/);
    assert.match(html, /管理数据/);
    assert.equal((html.match(/<a-switch/g) || []).length, 0, '列表页不出现有效列开关');
  } finally { unmount(); }
});

test('详情与有效列弹窗渲染，无效列在表格中可见且可维护', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    await p.openDetail('ds-1');
    const detail = await viewHtml(p);
    assert.match(detail.html, /class="ds-grid"/);
    assert.match(detail.html, /设置有效列/);
    assert.match(detail.html, /示例阿莫西林胶囊/);
    assert.match(detail.html, /全选数据行/);
    assert.match(detail.html, /删除所选行/);
    assert.doesNotMatch(detail.html, /行历史|恢复此行|恢复整批/);
    assert.match(detail.html, /新增行/);
    assert.match(detail.html, /有效 3 列（共 4 列）/);
    assert.match(detail.html, /有效列 3 \/ 共 4 列/);
    assert.match(detail.html, /ds-col-inactive/);
    assert.match(detail.html, /删除第 1 行/);

    p.openColumns();
    const dialog = await viewHtml(p);
    assert.match(dialog.teleports, /<a-switch/);
    assert.match(dialog.teleports, /设置有效列/);
    assert.match(dialog.teleports, /无效/);
    assert.doesNotMatch(dialog.teleports, /业务键/, '有效列弹窗不再出现业务键设置');
    assert.doesNotMatch(dialog.teleports, /删除列|确认删除/);
  } finally { unmount(); }
});

test('有效列开关合并提交，连续切换只发一次批量请求', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    await p.openDetail('ds-1');
    state.api.columnBatchCalls = 0;
    p.setColumnActive('ds-1', 'c-1', false);
    p.setColumnActive('ds-1', 'c-2', false);
    assert.equal(state.api.columnBatchCalls, 0, '防抖期内不发请求');
    await p.flushColumnChanges();
    assert.equal(state.api.columnBatchCalls, 1, '多次切换合并成一次请求');
    assert.equal(p.allColumns.find(column => column.id === 'c-1').active, false);
    assert.equal(p.allColumns.find(column => column.id === 'c-2').active, false);
    assert.equal(p.allColumns.find(column => column.id === 'c-3').active, true);
  } finally { unmount(); }
});

test('停用和启用列后，详情摘要和列表的列数、更新时间同步', async () => {
  const { p, unmount } = setupState();
  try {
    const sourceId = 'ds-1';
    await p.init();
    await p.openDetail(sourceId);

    for (const [active, count] of [[true, 4], [false, 3]]) {
      p.setColumnActive(sourceId, 'c-4', active);
      const pending = await viewHtml(p);
      assert.match(pending.html, new RegExp(`有效 ${count} 列（共 4 列）`));
      await p.flushColumnChanges();
      assert.equal(p.items[0].activeColumnCount, count);
      assert.equal(p.current.updatedAt, state.api.sources.get(sourceId).updatedAt);
      assert.equal(p.items[0].updatedAt, p.current.updatedAt);
    }

    assert.equal(p.current.columnCount, 4);

    await p.closeDetail();
    const list = await viewHtml(p);
    assert.match(list.html, /有效 3 列 \/ 共 4 列/);
    assert.equal(p.items[0].updatedAt, state.api.sources.get(sourceId).updatedAt);
  } finally { unmount(); }
});

test('有效列批量保存未完成时，后续切换串行提交，关闭等待保存', async () => {
  const { p, unmount } = setupState();
  const updateColumns = state.api.updateColumns;
  const requests = [];
  try {
    await p.init();
    await p.openDetail('ds-1');
    p.openColumns();
    state.api.updateColumns = (id, changes) => new Promise((resolve) => {
      requests.push({ changes, finish: () => resolve(updateColumns(id, changes)) });
    });

    p.setColumnActive('ds-1', 'c-1', false);
    const first = p.flushColumnChanges();
    await flush();
    assert.equal(requests.length, 1);

    p.setColumnActive('ds-1', 'c-1', true);
    p.setColumnActive('ds-1', 'c-2', false);
    const close = p.closeColumns();
    await flush();
    assert.equal(requests.length, 1);
    assert.equal(p.columnsOpen, true);

    requests[0].finish();
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(p.allColumns.find(column => column.id === 'c-1').active, true);
    assert.deepEqual(requests[1].changes, [
      { columnId: 'c-1', active: true },
      { columnId: 'c-2', active: false },
    ]);

    requests[1].finish();
    await close;
    assert.equal(await first, true);
    assert.equal(p.columnsOpen, false);
    assert.equal(p.allColumns.find(column => column.id === 'c-2').active, false);
  } finally { state.api.updateColumns = updateColumns; unmount(); }
});

test('编辑弹窗：标签历史联想、重复与超长校验、保存后刷新列表', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    p.openEdit('ds-1');
    await flush();
    assert.ok(p.tagSuggestions.some(item => item.tag === '药品主数据'), '历史标签应可联想');
    assert.equal(p.pickTag('药品主数据'), false, '已在标签中不应重复添加');
    assert.equal(p.pickTag('验收标签'), true);
    assert.deepEqual(p.editForm.tags, ['药品主数据', '基础台账', '验收标签']);
    assert.equal(p.removeTag('基础台账'), true);
    p.editForm.name = '  ';
    assert.equal(await p.saveEdit(), false);
    assert.match(p.editForm.error, /不能为空/);
    p.editForm.name = '  验收台账  ';
    assert.equal(await p.saveEdit(), true);
    assert.equal(p.editTarget, null);
    assert.ok(p.items.some(item => item.name === '验收台账'));
    assert.match(notices.at(-1), /已更新/);
    assert.match(p.items.find(item => item.id === 'ds-1').description, /原型示例数据/);

    p.openEdit('ds-1');
    p.editForm.tagDraft = '一二三四五六七八九十十一';
    assert.equal(p.addTag(), false);
    assert.match(notices.at(-1), /不超过/);
    assert.deepEqual(normalizeTags(['a', 'a', ' ', 'b']), ['a', 'b']);
    assert.match(checkTag([], '').error, /不能为空/);
  } finally { unmount(); }
});

test('导入：预览后确认落库，非法文件被前端拦下', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    const before = p.total;
    const file = workbookFile('新台账.xlsx', [['名称', '数量'], ['甲', 1]]);
    assert.equal(await p.previewImport(file), true);
    assert.equal(p.importPreview.rowCount, 1);
    assert.equal(p.importName, '新台账');
    assert.equal(await p.confirmImport(), true);
    await flush();
    assert.equal(p.total, before + 1);
    assert.equal(p.importPreview, null);
    assert.ok(p.items.some(item => item.name === '新台账'));
    assert.match(notices.at(-1), /导入成功/);

    assert.equal(await p.previewImport({ name: 'bad.txt', size: 10 }), false);
    assert.match(notices.at(-1), /仅支持/);
    assert.equal(await p.previewImport({ name: 'big.xlsx', size: 21 * 1024 * 1024 }), false);
    assert.match(notices.at(-1), /20 MB/);

    await p.importFiles([{ name: 'bad.txt', size: 10 }]);
    assert.match(notices.at(-1), /仅支持/);
  } finally { unmount(); }
});

test('导入：可点列标签取消/恢复、标签有历史备选，提交带取消列', async () => {
  const { p, unmount } = setupState();
  const originPreview = state.api.importPreview;
  const originCommit = state.api.importCommit;
  let previewMeta = null;
  let commitMeta = null;
  try {
    await p.init();
    state.api.importPreview = async (file, fileName, meta) => {
      previewMeta = meta;
      const excluded = meta.excludeColumns ? JSON.parse(meta.excludeColumns) : [];
      const fileColumns = ['名称', '数量', '备注'];
      return {
        dryRun: true, fileColumns, excludedColumns: excluded,
        columns: fileColumns.filter(column => !excluded.includes(column)),
        columnCount: fileColumns.length - excluded.length, rowCount: 2,
        sheetName: 'Sheet1', valid: true, errors: [], warnings: [], duplicateFile: false,
      };
    };
    state.api.importCommit = async (file, fileName, meta) => {
      commitMeta = meta;
      return originCommit(file, fileName, meta);
    };

    const file = workbookFile('新台账.xlsx', [['名称', '数量', '备注'], ['甲', 1, 'x']]);
    assert.equal(await p.previewImport(file), true);
    assert.deepEqual(p.importPreview.fileColumns, ['名称', '数量', '备注']);

    assert.equal(await p.toggleImportColumn('备注'), true);
    assert.deepEqual(JSON.parse(previewMeta.excludeColumns), ['备注']);
    assert.deepEqual(p.importPreview.excludedColumns, ['备注']);
    assert.equal(p.importPreview.columnCount, 2);

    assert.equal(await p.toggleImportColumn('备注'), true);
    assert.equal(previewMeta.excludeColumns, undefined, '再点一次恢复该列');

    await p.loadTagSuggestions('');
    assert.ok(p.tagSuggestions.some(item => item.tag === '药品主数据'), '历史标签备选可见');
    assert.equal(p.addImportTag('验收'), true);
    assert.equal(p.pickImportTag('药品主数据'), true);
    assert.deepEqual(p.importTags, ['验收', '药品主数据']);
    assert.equal(p.pickImportTag('验收'), false, '已选标签不重复添加');
    assert.equal(p.removeImportTag('验收'), true);
    assert.deepEqual(p.importTags, ['药品主数据']);

    assert.equal(await p.confirmImport(), true);
    assert.equal(commitMeta.tags, '药品主数据');
    await flush();
    assert.ok(p.items.some(item => item.name === '新台账'));
  } finally {
    state.api.importPreview = originPreview;
    state.api.importCommit = originCommit;
    unmount();
  }
});

test('重新导入：先 dryRun 看指纹差异，确认后替换当前数据', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    assert.equal(p.beginReimport('ds-1'), true);
    assert.equal(await p.selectReimportFile(workbookFile('新台账.xlsx', [['编码', '名称', '备注'], ['YP-0001', '阿莫西林', '基药']])), true);
    assert.equal(p.reimportPreview.summary.existing, 2, '原有行数');
    assert.equal(p.reimportPreview.summary.duplicated, 1, '按指纹判定重复');
    assert.equal(p.reimportPreview.summary.added, 1);
    assert.equal(p.reimportPreview.summary.removed, 1);
    assert.equal(p.reimportPreview.summary.manualOverwritten, 1, '人工改动会被覆盖');
    assert.equal(await p.confirmReimport(), true);
    await flush();
    assert.equal(p.reimportPreview, null);
    assert.match(notices.at(-1), /已重新导入：3 行 × 2 列/);
    assert.doesNotMatch(notices.at(-1), /v2/);
    assert.equal(p.items.find(item => item.id === 'ds-1').fileName, '新台账.xlsx');
    assert.match((await viewHtml(p)).html, /<td>2024[/-]0?1[/-]12/);

    p.beginReimport('ds-1');
    await p.selectReimportFile(workbookFile('再次.xlsx', [['列'], ['值']]));
    p.cancelReimport();
    assert.equal(p.reimportPreview, null);
    assert.equal(p.items.find(item => item.id === 'ds-1').fileName, '新台账.xlsx', '取消不更改最近导入文件');
  } finally { unmount(); }
});

test('重导入列结构不一致：只报一条错误，并能用同一文件直接新建表', async () => {
  const { p, unmount } = setupState();
  const originPreview = state.api.reimportPreview;
  try {
    await p.init();
    state.api.reimportPreview = async (sourceId, file) => ({
      dryRun: true, mode: 'reimport', sourceId, fileName: file.name, fileSize: file.size, sheetName: 'Sheet1',
      valid: false, columnMismatch: true, summary: null, duplicateFile: false, warnings: [],
      errors: [{ row: 1, reason: '列结构与当前基础数据表不一致：缺少「药品编码」' }],
      rowCount: 3, columnCount: 1, fileColumns: ['编码'], tableColumns: ['药品编码', '药品名称'],
    });

    p.beginReimport('ds-1');
    assert.equal(await p.selectReimportFile(workbookFile('跨表.xlsx', [['编码'], ['A'], ['B'], ['C']])), true);
    assert.equal(p.reimportPreview.columnMismatch, true);
    assert.equal(p.reimportPreview.errors.length, 1, '不应再有空行重复伪错误');
    assert.equal(p.reimportPreview.summary, null, '列结构不一致时不展示差异统计');
    assert.match((await viewHtml(p)).teleports, /用该文件新建基础数据表/);

    assert.equal(await p.newTableFromReimportFile(), true);
    assert.equal(p.reimportPreview, null, '重导入弹窗关闭');
    assert.ok(p.importPreview, '直接打开新建表预览');
    assert.equal(p.importName, '示例 · 药品基础台账（新）', '默认名称避免与原表重名');
    assert.equal(p.importPreview.sheetName, 'Sheet1', '沿用已选工作表');

    assert.equal(await p.confirmImport(), true);
    await flush();
    assert.ok(p.items.some(item => item.name === '示例 · 药品基础台账（新）'));
  } finally {
    state.api.reimportPreview = originPreview;
    unmount();
  }
});

test('重导入可取消带入增量数据', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    p.beginReimport('ds-1');
    assert.equal(await p.selectReimportFile(workbookFile('新台账.xlsx', [['编码', '名称'], ['YP-0001', '阿莫西林']])), true);
    assert.equal(p.reimportPreview.summary.incrementalAvailable, 2);
    assert.equal(p.reimportPreview.summary.incrementalBring, 2, '默认带入增量行');
    await p.setIncludeIncremental(false);
    assert.equal(p.reimportPreview.summary.incrementalBring, 0, '取消后不带入');
  } finally { unmount(); }
});

test('追加数据只新增行', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    const before = p.items.find(item => item.id === 'ds-1');
    p.beginReimport('ds-1', 'append');
    assert.equal(p.reimportMode, 'append');
    assert.equal(await p.selectReimportFile(workbookFile('追加.xlsx', [['编码', '名称'], ['APPEND-1', '追加药品']])), true);
    assert.equal(p.reimportPreview.mode, 'append');
    assert.equal(await p.confirmReimport(), true);
    await flush();
    const after = p.items.find(item => item.id === 'ds-1');
    assert.equal(after.rowCount, before.rowCount + 1);
    assert.match(notices.at(-1), /已追加 1 行，当前共 \d+ 行/);
  } finally { unmount(); }
});

test('单元格编辑失败保留输入并阻止离开，重试成功后落库', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    await p.openDetail('ds-1');
    p.editCell('r-1', 'c-3', '0.25g×48粒');
    assert.equal(p.rows[0].cells['c-3'], '0.25g×48粒', '本地即时响应');
    await p.flushEdits();
    assert.equal(state.api.rowMap.get('ds-1')[0].cells['c-3'], '0.25g×48粒');

    state.api.breakNextUpdate();
    p.editCell('r-1', 'c-3', '乱写');
    assert.equal(await p.flushEdits(), false);
    await flush();
    assert.equal(p.rows[0].cells['c-3'], '乱写', '失败后保留用户输入');
    assert.equal(state.api.rowMap.get('ds-1')[0].cells['c-3'], '0.25g×48粒', '失败未改动服务端');
    state.api.breakNextUpdate();
    assert.equal(await p.closeDetail(), false, '未保存时阻止离开详情');
    assert.equal(p.currentId, 'ds-1');
    assert.equal(await p.flushEdits(), true, '允许重试');
    assert.equal(state.api.rowMap.get('ds-1')[0].cells['c-3'], '乱写');
  } finally { unmount(); }
});

test('新增行、删除行与批量删除', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    await p.openDetail('ds-1');

    p.openAddRow();
    p.addRowForm = { 'c-1': 'YP-0003', 'c-2': '新增药' };
    assert.equal(await p.saveAddRow(), true);
    await flush();
    assert.equal(p.rowsTotal, 3);
    assert.match(notices.at(-1), /已新增 1 行/);

    p.editCell('r-1', 'c-3', '未保存的值');
    assert.equal(await p.askDeleteRow('r-1'), true);
    assert.equal(await p.confirmDeleteRow(), true, '删除当前行');
    assert.equal(await p.flushEdits(), true);
    await flush();
    assert.match(notices.at(-1), /已删除 1 行数据/);
    assert.equal(p.current.rowCount, 2);
    assert.equal(p.items.find(item => item.id === 'ds-1').rowCount, 2);
    assert.equal(state.api.rowMap.get('ds-1').find(row => row.id === 'r-1').deleted, true);

    p.toggleAllRows();
    assert.equal(p.askDeleteRows(), true);
    const deleted = await p.confirmDeleteRows();
    await flush();
    assert.equal(typeof deleted, 'number');
    assert.match(notices.at(-1), /已删除 \d+ 行数据/);
  } finally { unmount(); }
});

test('补录行保留弹窗中填写的无效列，重新启用时无需重新填写', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    await p.openDetail('ds-1');
    assert.equal(p.allColumns.find(column => column.id === 'c-4').active, false);
    p.openAddRow();
    p.addRowForm = { 'c-1': 'YP-INACTIVE', 'c-2': '补录测试', 'c-4': '无效列也必须保存' };
    assert.equal(await p.saveAddRow(), true);
    const saved = state.api.rowMap.get('ds-1').find(row => row.cells['c-1'] === 'YP-INACTIVE');
    assert.equal(saved.cells['c-4'], '无效列也必须保存');
  } finally { unmount(); }
});

test('删除基础数据表：软删除后从列表消失', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    p.askDelete('ds-1');
    assert.equal(await p.confirmDelete(), true, '删除基础数据表');
    await flush();
    assert.equal(p.items.some(item => item.id === 'ds-1'), false);
    assert.match(notices.at(-1), /基础数据表已删除/);
  } finally { unmount(); }
});

test('本地旧数据迁移：把浏览器数据转成 Excel 上传并清理本地键', async () => {
  const { p, notices, unmount } = setupState();
  try {
    storage.set('ai-sec-data-sources-web2-71', JSON.stringify({ schema: 1, sources: [{ id: 'x', name: '旧台账', description: '迁移用', tags: ['历史'], status: 'active', columns: [{ key: 'c0', label: '名称', active: true }], rows: [{ id: 'r1', cells: { c0: '甲' } }] }] }));
    await p.init();
    assert.equal(p.legacyCount, 1);
    assert.deepEqual(p.legacyNames, ['旧台账']);
    const migrated = await p.migrateLocal();
    assert.equal(migrated, 1);
    assert.equal(p.legacyCount, 0);
    assert.equal(storage.has('ai-sec-data-sources-web2-71'), false);
    assert.match(notices.at(-1), /已迁移 1 个本地基础数据表/);
  } finally { unmount(); }
});

test('服务端搜索与分页：关键词触发刷新、翻页取下一页', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    p.search = '不存在的关键字';
    await flush();
    assert.equal(p.total, 0);
    assert.equal(p.items.length, 0);
    p.search = '';
    await flush();
    assert.ok(p.total >= 1);
    p.page = 1;
    await p.refresh();
    assert.equal(p.currentPage, 1);
  } finally { unmount(); }
});

test('旧数据部分迁移后保留未成功条目及其他快照字段', async () => {
  const { p, unmount } = setupState();
  const key = 'ai-sec-data-sources-web2-71';
  const skipped = { name: '需要修复', columns: [], rows: [] };
  const valid = { name: '正常源', columns: [{ key: 'a', label: '名称' }], rows: [] };
  try {
    storage.set(key, JSON.stringify({ schema: 1, sources: [valid, skipped] }));
    assert.equal(await p.migrateLocal(), 1);
    assert.deepEqual(JSON.parse(storage.get(key)), { schema: 1, sources: [skipped] });
    assert.deepEqual(p.legacyNames, ['需要修复']);
  } finally { unmount(); }
});

test('翻页请求逆序完成时保留最近选择的页', async () => {
  const { p, unmount } = setupState();
  const original = state.api.rows;
  try {
    await p.init();
    await p.openDetail('ds-1');
    const pending = [];
    state.api.rows = () => new Promise(resolve => pending.push(resolve));
    const first = p.loadRows(1);
    const second = p.loadRows(2);
    pending[1]({ items: [{ id: 'second' }], page: 2, total: 2 });
    await second;
    pending[0]({ items: [{ id: 'first' }], page: 1, total: 2 });
    await first;
    assert.equal(p.rowsPage, 2);
    assert.equal(p.rows[0].id, 'second');
  } finally { state.api.rows = original; unmount(); }
});

test('基础数据表列表删空末页后自动回到有效页', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    state.api.create({ name: '待删表A' });
    state.api.create({ name: '待删表B' });
    p.size = 1;
    await flush();
    assert.equal(p.total, 3);
    p.page = 3;
    await flush();
    assert.equal(p.page, 3);
    assert.equal(p.items.length, 1);

    p.askDelete(p.items[0].id);
    assert.equal(await p.confirmDelete(), true);
    await flush();
    await flush();
    assert.equal(p.total, 2);
    assert.equal(p.page, 2, '末页删空后回到有效页');
    assert.equal(p.items.length, 1, '回退后仍有基础数据表可显示');
  } finally { unmount(); }
});

test('删空末页时自动回退到最后一个有效页，不会停在空页', async () => {
  const { p, notices, unmount } = setupState();
  try {
    await p.init();
    // 每页 1 行 → 2 行数据正好 2 页，复现「删除末页最后一行」
    p.rowsSize = 1;
    await p.openDetail('ds-1');
    assert.equal(p.rowsTotal, 2);
    await p.setRowPage(2);
    assert.equal(p.rowsPage, 2);
    assert.equal(p.rows.length, 1);

    const lastRowId = p.rows[0].id;
    assert.equal(p.askDeleteRow(lastRowId), true);
    assert.equal(await p.confirmDeleteRow(), true);
    assert.match(notices.at(-1), /已删除 1 行数据/);
    assert.equal(p.rowsTotal, 1);
    assert.equal(p.rowsPage, 1, '末页删空后回到有效页');
    assert.equal(p.rows.length, 1, '回退后仍有数据行可显示');
    assert.notEqual(p.rows[0].id, lastRowId);
  } finally { unmount(); }
});

test('删光所有数据行后页码归位到第 1 页并显示空态', async () => {
  const { p, unmount } = setupState();
  try {
    await p.init();
    p.rowsSize = 1;
    await p.openDetail('ds-1');
    await p.setRowPage(2);
    for (let i = 0; i < 2; i += 1) {
      assert.equal(p.askDeleteRow(p.rows[0].id), true);
      assert.equal(await p.confirmDeleteRow(), true);
    }
    assert.equal(p.rowsTotal, 0);
    assert.equal(p.rowsPage, 1, '没有数据时页码应回到第 1 页');
    assert.equal(p.rows.length, 0);
  } finally { unmount(); }
});

test('分页组件：父级页码越界时点击被 clamp 的页码仍回传纠正', async () => {
  const FrontPager = load(path.join(root, 'web-2/src/components/basic/front-pager/index.vue'), { ssr: false }).default;
  const noop = () => {};
  const emptyNode = () => ({});
  const renderer = vue.createRenderer({
    patchProp: noop,
    insert: noop,
    remove: noop,
    createElement: emptyNode,
    createText: emptyNode,
    createComment: emptyNode,
    setText: noop,
    setElementText: noop,
    parentNode: () => null,
    nextSibling: () => null,
    querySelector: () => null,
    setScopeId: noop,
    cloneNode: value => value,
    insertStaticContent: () => [emptyNode(), emptyNode()],
  });
  const emitted = [];
  // 受控父级：回传就把页码写回，模拟 state 层的 p.rowsPage
  const page = vue.ref(3);
  const app = renderer.createApp({
    render: () => vue.h(FrontPager, {
      modelValue: page.value,
      total: 40,
      size: 20,
      'onUpdate:modelValue': (value) => {
        emitted.push(value);
        page.value = value;
      },
    }),
  });
  const findVNode = (vnode, predicate) => {
    if (!vnode) return null;
    if (predicate(vnode)) return vnode;
    if (Array.isArray(vnode.children)) {
      for (const child of vnode.children) {
        const hit = findVNode(child, predicate);
        if (hit) return hit;
      }
    }
    return null;
  };
  try {
    app.mount({});
    // SemiPagination 是受控组件：拿到它收到的 props 就等于拿到组件的渲染输出
    const pager = app._instance.subTree.component;
    const paginationProps = () => findVNode(pager.subTree, vnode => typeof vnode.props?.onPageChange === 'function')?.props;
    await vue.nextTick();
    assert.ok(paginationProps(), '分页组件应渲染页码控件');
    assert.equal(paginationProps()['current-page'], 2, '越界页码被 clamp 显示为末页');
    assert.equal(paginationProps().total, 40);

    paginationProps().onPageChange(2);
    assert.deepEqual(emitted, [2], '点击 clamp 出来的页码要回传，父级才能纠正失效页码');
    await vue.nextTick();
    assert.equal(page.value, 2);
    assert.equal(paginationProps()['current-page'], 2);

    paginationProps().onPageChange(2);
    assert.deepEqual(emitted, [2], '已在当前页时不重复回传');
    paginationProps().onPageChange(1);
    assert.deepEqual(emitted, [2, 1]);
    paginationProps().onPageChange(3);
    assert.deepEqual(emitted, [2, 1], '超出真实页数的页码仍然忽略');
  } finally { app.unmount(); }
});

test('CSV 响应中途断开时提示失败且不保存部分文件', async () => {
  const { p, notices, unmount } = setupState();
  const originals = { window: globalThis.window, fetch: globalThis.fetch, createObjectURL: URL.createObjectURL };
  let saveCount = 0;
  let fetchCount = 0;
  try {
    globalThis.window = { location: { origin: 'http://localhost:7001' } };
    URL.createObjectURL = () => { saveCount += 1; return 'blob:unexpected'; };
    globalThis.fetch = async () => {
      fetchCount += 1;
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array([65, 10])); },
        pull(controller) { controller.error(new Error('连接中断')); },
      }), { headers: { 'content-type': 'text/csv; charset=utf-8' } });
    };
    state.api.sources.get('ds-1').rowCount = 5001;
    await p.init();
    assert.equal(await p.exportSource('ds-1'), false);
    assert.equal(fetchCount, 1);
    assert.equal(saveCount, 0);
    assert.equal(p.busy, false);
    assert.match(notices.at(-1), /导出失败或超时/);
  } finally {
    globalThis.window = originals.window;
    globalThis.fetch = originals.fetch;
    URL.createObjectURL = originals.createObjectURL;
    unmount();
  }
});
