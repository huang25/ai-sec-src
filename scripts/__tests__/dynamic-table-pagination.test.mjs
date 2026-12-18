import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'web-2/package.json'));
const ts = require('typescript');

/**
 * 直接加载纯函数模块（无框架依赖），避免为了测一段分页判定去挂载整个 DynamicTable。
 */
function loadPureModule(file) {
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    () => assert.fail('分页判定模块不应有运行时依赖'),
    module,
    module.exports,
  );
  return module.exports;
}

const { isServerPaged, nextPaginationFromData, resolveResultTotal } = loadPureModule(
  path.join(root, 'web-2/src/components/core/dynamic-table/src/hooks/pagination-sync.ts'),
);

test('isServerPaged：auto 按显式 total 推断，client/server 强制覆盖', () => {
  // auto：调用方传了数字 total，说明它自己维护分页
  assert.equal(isServerPaged('auto', { current: 2, pageSize: 10, total: 35 }), true);
  assert.equal(isServerPaged(undefined, { total: 0 }), true);
  // auto：没有 total 的 data-source 是客户端分页
  assert.equal(isServerPaged('auto', { current: 1, pageSize: 10 }), false);
  assert.equal(isServerPaged('auto', false), false);
  assert.equal(isServerPaged('auto', undefined), false);
  // 显式声明优先于推断
  assert.equal(isServerPaged('client', { total: 35 }), false);
  assert.equal(isServerPaged('server', false), true);
});

test('nextPaginationFromData：服务端分页不回写 total/current', () => {
  const serverResult = nextPaginationFromData({
    mode: 'server',
    pagination: { current: 2, pageSize: 10, total: 35 },
    current: 2,
    pageSize: 10,
    dataLength: 10,
    defaultPageSize: 10,
  });
  assert.equal(serverResult, null, '第 2 页只有 10 条，也不能把 total 改成 10、页码夹回 1');

  const autoServerResult = nextPaginationFromData({
    mode: 'auto',
    pagination: { current: 2, pageSize: 10, total: 35 },
    current: 2,
    pageSize: 10,
    dataLength: 10,
    defaultPageSize: 10,
  });
  assert.equal(autoServerResult, null);
});

test('nextPaginationFromData：客户端分页按条数回写并夹取页码', () => {
  assert.deepEqual(
    nextPaginationFromData({
      mode: 'auto',
      pagination: { current: 1, pageSize: 10 },
      current: 1,
      pageSize: 10,
      dataLength: 35,
      defaultPageSize: 10,
    }),
    { total: 35, current: 1 },
  );

  // 数据变少（如搜索后）时页码收敛到最后一页，而不是停在越界页
  assert.deepEqual(
    nextPaginationFromData({
      mode: 'client',
      pagination: { current: 1, pageSize: 10 },
      current: 5,
      pageSize: 10,
      dataLength: 23,
      defaultPageSize: 10,
    }),
    { total: 23, current: 3 },
  );

  // 空数据仍保留第 1 页，避免出现 current=0
  assert.deepEqual(
    nextPaginationFromData({ mode: 'client', pagination: {}, current: 4, pageSize: 10, dataLength: 0, defaultPageSize: 10 }),
    { total: 0, current: 1 },
  );

  // pageSize 非法（0/NaN）时退回默认值，不出现除零
  assert.deepEqual(
    nextPaginationFromData({ mode: 'client', pagination: {}, current: 2, pageSize: 0, dataLength: 5, defaultPageSize: 10 }),
    { total: 5, current: 1 },
  );
  assert.deepEqual(
    nextPaginationFromData({ mode: 'client', pagination: {}, current: undefined, pageSize: Number.NaN, dataLength: 5, defaultPageSize: 10 }),
    { total: 5, current: 1 },
  );
});

test('resolveResultTotal：显式 totalField 优先，其次兼容 { items, total }', () => {
  // 既有内置请求接口：{ items, meta: { totalItems } }
  assert.equal(resolveResultTotal({ items: [], meta: { totalItems: 12, itemCount: 0 } }, 'meta.totalItems'), 12);
  // 新接口形状：{ items, total }
  assert.equal(resolveResultTotal({ items: [], total: 7 }, 'meta.totalItems'), 7);
  // 数组响应按长度
  assert.equal(resolveResultTotal([1, 2, 3], 'meta.totalItems'), 3);
  // 两种形状都没有：返回 NaN，由调用方沿用「按 0 处理」的兜底
  assert.ok(Number.isNaN(resolveResultTotal({ items: [] }, 'meta.totalItems')));
  // 显式配置的字段有值时不看 total，避免两个字段冲突时口径漂移
  assert.equal(resolveResultTotal({ meta: { totalItems: 3 }, total: 99 }, 'meta.totalItems'), 3);
});
