// Run from web-2: node scripts/check-window-tabs.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as vue from 'vue';
import * as pinia from 'pinia';
const store = pinia.createPinia();
pinia.setActivePinia(store);
const records = [
  ['dashboard-overview', '/dashboard/overview'], ['models', '/gateway/channel'],
  ['account', '/gateway/account'], ['files', '/netdisk/manage'], ['detail', '/detail/:id'],
].map(([name, path]) => ({ name, path, components: { default: { name: name + 'Page' } } }));
function makeRoute(fullPath, name = records.find(r => r.path === fullPath.split('?')[0])?.name || 'detail') {
  return { name, path: fullPath.split('?')[0], fullPath, meta: { title: name }, matched: [] };
}
const active = vue.reactive(makeRoute('/gateway/channel'));
const removed = [];
const router = {
  hasRoute: name => records.some(r => r.name === name),
  getRoutes: () => records,
  resolve: ({ name }) => makeRoute(records.find(r => r.name === name).path, name),
  currentRoute: { value: active },
  push: async path => Object.assign(active, makeRoute(path)),
};
const mod = { exports: {} };
const localRequire = name => ({
  vue, pinia,
  'vue-router': { useRoute: () => active },
  './keepAlive': { useKeepAliveStore: () => ({ remove: names => removed.push(...names) }) },
  '@/store': { store },
  '@/router': { default: router },
  '@/router/constant': { LOGIN_NAME: 'Login', REDIRECT_NAME: 'Redirect', PAGE_NOT_FOUND_NAME: 'NotFound' },
})[name];
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/store/modules/tabsView.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: mod, exports: mod.exports, require: localRequire });
const tabs = mod.exports.useTabsViewStore();
const paths = () => Array.from(tabs.getTabsList, t => t.fullPath);
assert.deepEqual(paths(), ['/dashboard/overview', '/gateway/channel']);
tabs.addTabs(makeRoute('/gateway/account'));
tabs.addTabs(makeRoute('/gateway/channel?model=a'));
assert.deepEqual(paths(), ['/dashboard/overview', '/gateway/channel?model=a', '/gateway/account']);
tabs.closeCurrentTab(tabs.getTabsList[0]);
assert.equal(tabs.getTabsList.length, 3, 'overview cannot be closed');
tabs.closeCurrentTab(tabs.getTabsList[1]);
await vue.nextTick();
assert.equal(active.path, '/gateway/account', 'closing active window opens the adjacent window');
assert.deepEqual(paths(), ['/dashboard/overview', '/gateway/account']);
tabs.addTabs(makeRoute('/netdisk/manage'));
tabs.closeLeftTabs(tabs.getTabsList.at(-1));
assert.deepEqual(paths(), ['/dashboard/overview', '/netdisk/manage'], 'closing left windows preserves overview');
tabs.addTabs(makeRoute('/gateway/account'));
tabs.closeOtherTabs(tabs.getTabsList.at(-1));
assert.deepEqual(paths(), ['/dashboard/overview', '/gateway/account'], 'closing other windows preserves overview');
tabs.closeRightTabs(tabs.getTabsList[0]);
assert.deepEqual(paths(), ['/dashboard/overview']);
tabs.addTabs(makeRoute('/dashboard/overview?scope=self'));
tabs.addTabs(makeRoute('/detail/1'));
tabs.addTabs(makeRoute('/detail/2'));
assert.deepEqual(paths(), ['/dashboard/overview?scope=self', '/detail/1', '/detail/2']);
const before = removed.length;
tabs.closeCurrentTab(tabs.getTabsList[1]);
assert.equal(removed.length, before, 'a remaining detail window keeps its shared component cache');
tabs.closeCurrentTab(makeRoute('/missing'));
assert.equal(tabs.getTabsList.length, 2, 'closing an absent window does not remove another one');
tabs.closeAllTabs();
assert.deepEqual(paths(), ['/dashboard/overview?scope=self']);
console.log('PASS: fixed overview, query reuse, separate details, adjacent close, all bulk close rules and shared cache.');
