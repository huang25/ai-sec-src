import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'web-2/package.json'));
const vue = require('vue');
const { renderToString } = require('vue/server-renderer');
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
const ts = require('typescript');
const base = path.join(root, 'web-2/src/views/agent-app/pharmacy-drug-manager');
const cache = new Map();
const viewPermission = 'agent-app:pharmacy-drug-manager:view';
const user = vue.reactive({ perms: [], userInfo: { id: 71, nickname: '验收用户' } });
const routeState = vue.reactive({ path: '/agent-app/pharmacy-drug-manager', name: '/agent-app/pharmacy-drug-manager', meta: { title: '药房药品管理' } });
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };

// Compile the real route and its SFC children with Vue's own compiler.
// Only the login store and message service are replaced.
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} }; cache.set(file, module);
  let source = readFileSync(file, 'utf8');
  if (file.endsWith('.vue')) {
    const { descriptor, errors } = parse(source, { filename: file });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: file, inlineTemplate: true, templateOptions: { ssr: true } });
    source = script.content;
    if (!descriptor.scriptSetup) {
      const compiled = compileTemplate({ source: descriptor.template.content, filename: file, id: file, ssr: true, ssrCssVars: [], compilerOptions: { bindingMetadata: script.bindings } });
      assert.deepEqual(compiled.errors, []);
      source += '\n' + compiled.code;
    }
  }
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const localRequire = name => {
    if (name === 'vue') return vue;
    if (name === 'vue/server-renderer') return require('vue/server-renderer');
    if (name === '@/store/modules/user') return { useUserStore: () => user };
    if (name === 'vue-router') return { useRoute: () => routeState };
    if (name === '@/components/basic/title-i18n') return { TitleI18n: { props: ['title'], render() { return this.title } } };
    if (name === 'ant-design-vue') return { message: { info() {} } };
    if (/\.(css|less)$/.test(name)) return {};
    const target = name.startsWith('@/') ? path.join(root, 'web-2/src', name.slice(2)) : path.resolve(path.dirname(file), name);
    const resolved = [target, `${target}.ts`, `${target}.js`, `${target}.mjs`].find(candidate => existsSync(candidate));
    assert.ok(resolved, `Missing dependency: ${name} from ${file}`);
    return load(resolved);
  };
  new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
  if (module.exports.ssrRender) module.exports.default.ssrRender = module.exports.ssrRender;
  return module.exports;
}

const Route = load(path.join(base, 'index.vue')).default;
const View = load(path.join(base, 'components/PharmacyView.vue')).default;
const { prototypeContextKey } = load(path.join(base, 'context.js'));
const { usePharmacy } = load(path.join(base, 'pharmacy/usePharmacy.js'));
const { STORAGE_KEY } = load(path.join(base, 'pharmacy/pharmacy-state.mjs'));

async function routeHtml(perms) {
  user.perms = perms; storage.clear();
  return renderToString(vue.createSSRApp(Route));
}
function setupState(options = {}) {
  const notices = [];
  const context = vue.reactive({ storageKey: 'web2-pharmacy-user', toast: text => notices.push(text), ...options });
  let pharmacy;
  const renderer = vue.createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} });
  const app = renderer.createApp({ setup() { pharmacy = usePharmacy(context); return () => null; } });
  app.mount({});
  return { p: pharmacy, context, notices, unmount: () => app.unmount() };
}
async function viewHtml(p) {
  const app = vue.createSSRApp(View);
  app.provide(prototypeContextKey, { pharmacy: p });
  const ssr = {};
  const html = await renderToString(app, ssr);
  return { html, teleports: ssr.teleports?.body || '' };
}
const pdf = name => new File([new Uint8Array(2048)], name, { type: 'application/pdf' });

test('获准用户渲染药品列表，页头标题与导入按钮同行，未授权用户拒绝访问', async () => {
  const granted = await routeHtml([viewPermission]);
  assert.match(granted, /med-table/);
  assert.match(granted, /导入 PDF/);
  assert.match(granted, /阿莫西林胶囊/);
  assert.match(granted, /商品部/);
  assert.match(granted, /字段核对/);
  assert.match(granted, /ay-console-heading page-heading/, '页面自己渲染页头');
  assert.match(granted, /ay-console-title[^>]*>.*药房药品管理/s);
  assert.doesNotMatch(granted, /药品资料管理|归档清单|med-tab-/, '资料管理已下线');
  assert.doesNotMatch(granted, /本地演示数据/, '页头已有演示数据标记，不重复');
  const denied = await routeHtml([]);
  assert.match(denied, /未获得/);
  assert.doesNotMatch(denied, /med-app|med-table/);
  assert.doesNotMatch(denied, /选择 PDF 文件/, '无权限时不渲染导入按钮');
});

test('列表支持按识别状态与审核节点筛选，未识别药品的字段核对禁用', async () => {
  storage.clear();
  const { p, unmount } = setupState();
  try {
    p.statusFilter = '已识别';
    const filtered = await viewHtml(p);
    assert.equal((filtered.html.match(/字段核对/g) || []).length >= 2, true);
    assert.doesNotMatch(filtered.html, /板蓝根颗粒/);
    p.statusFilter = 'all';
    const all = await viewHtml(p);
    assert.match(all.html, /板蓝根颗粒/);
    assert.match(all.html, /disabled[^>]*>字段核对/, '未识别药品不可进入核对');
  } finally { unmount(); }
});

test('字段核对详情渲染章节标签与四类控件，通过后推进审核节点', async () => {
  storage.clear();
  const { p, notices, unmount } = setupState();
  try {
    assert.equal(p.openReview('demo-1'), true);
    const detail = await viewHtml(p);
    assert.match(detail.html, /识别内容章节/);
    assert.match(detail.html, /基本信息/);
    assert.match(detail.html, /上一个/);
    assert.match(detail.html, /下一个/);
    assert.match(detail.html, /med-form-row/);
    assert.match(detail.html, /type="radio"/);
    assert.match(detail.html, /aria-checked="true"/);
    assert.match(detail.html, /暂存/);
    p.chapter = 'maker';
    assert.match(p.currentChapterText, /生产企业：示例制药有限公司/);
    assert.equal(p.approve(), true);
    assert.equal(p.current.node, '质检部');
    assert.match(notices.at(-1), /质检部/);
    assert.equal(p.saveDraft(), true);
    await vue.nextTick();
    const saved = JSON.parse(storage.get('web2-pharmacy-user'));
    assert.equal(saved.drugs.find(drug => drug.id === 'demo-1').node, '质检部');
    assert.equal(storage.has(STORAGE_KEY), false, 'Web-2 不写原型默认 key');
  } finally { unmount(); }
});

test('未识别药品不能进入核对；导入 PDF 自动识别后可核对并受必填限制', async () => {
  storage.clear();
  const { p, notices, unmount } = setupState();
  try {
    assert.equal(p.openReview('demo-3'), false);
    assert.match(notices.at(-1), /仅已识别/);
    await p.importFiles([pdf('新药品.pdf'), { name: '图片.jpg', size: 100 }]);
    assert.equal(p.rejected.length, 1);
    const imported = p.drugs.find(drug => drug.fileName === '新药品.pdf');
    assert.equal(imported.status, '已识别');
    assert.equal(p.openReview(imported.id), true);
    assert.equal(p.approve(), false);
    assert.match(notices.at(-1), /必填/);
  } finally { unmount(); }
});

test('审核节点与字段改动写入按用户隔离的存储，损坏数据回落示例', async () => {
  storage.clear();
  storage.set('web2-pharmacy-user', '{bad json');
  const { p, unmount } = setupState();
  try {
    assert.equal(p.fallback, true);
    assert.equal(p.drugs.length, 4);
    p.openReview('demo-2');
    p.setValue('storage', '冷藏保存');
    p.approve();
    await vue.nextTick();
    const saved = JSON.parse(storage.get('web2-pharmacy-user'));
    assert.equal(saved.drugs.find(drug => drug.id === 'demo-2').node, 'IT部');
    assert.equal(saved.drugs.find(drug => drug.id === 'demo-2').values.storage.value, '冷藏保存');
  } finally { unmount(); }
});
