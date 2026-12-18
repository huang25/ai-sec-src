// Run from the project root: node scripts/verify-pharmacy-browser.mjs
// Uses installed Chrome and front/dist; no automation dependency or server.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromePath = process.env.PHARMACY_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const index = path.join(root, 'front/dist/index.html');
assert.ok(existsSync(index), '先在 front 运行 npm run build');
const profile = mkdtempSync(path.join(tmpdir(), 'ai-sec-pharmacy-browser-'));
const evidence = path.join(root, 'deliverables/AI-SEC-开发交付-v0.2.4-20261103/evidence');
mkdirSync(evidence, { recursive: true });
const chrome = spawn(chromePath, [
  '--headless=new', '--no-first-run', '--disable-background-networking',
  '--disable-component-update', '--no-default-browser-check', '--allow-file-access-from-files',
  '--remote-debugging-pipe', `--user-data-dir=${profile}`,
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
let sequence = 0, buffer = '', session, closing = false;
const pending = new Map(), failures = [], checks = [];
const timeout = setTimeout(() => { console.error('浏览器验收超时'); chrome.kill(); process.exit(1); }, 90000);
chrome.on('error', error => { console.error(error.message); clearTimeout(timeout); process.exitCode = 1; });
chrome.on('exit', (code, signal) => {
  if (!closing) {
    for (const { reject } of pending.values()) reject(new Error(`Chrome exited: ${code || signal}`));
    pending.clear();
  }
});
chrome.stderr.on('data', () => {});
chrome.stdio[4].on('data', chunk => {
  buffer += chunk.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.method === 'Runtime.exceptionThrown') failures.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') failures.push(message.params.args.map(a => a.value || a.description).join(' '));
    const entry = pending.get(message.id);
    if (entry) { pending.delete(message.id); message.error ? entry.reject(new Error(JSON.stringify(message.error))) : entry.resolve(message.result); }
  }
});
function call(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + '\0');
  });
}
async function evaluate(fn, ...args) {
  const result = await call('Runtime.evaluate', { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(fn, ...args) {
  for (let i = 0; i < 100; i++) { if (await evaluate(fn, ...args)) return; await delay(60); }
  throw new Error(`等待页面状态超时: ${fn}; 参数: ${JSON.stringify(args)}`);
}
async function click(text, selector = 'button') {
  await evaluate((text, selector) => {
    const button = [...document.querySelectorAll(selector)].find(b =>
      !b.disabled && (b.getAttribute('aria-label')?.trim() || b.textContent.trim()) === text,
    );
    if (!button) throw new Error('未找到可用按钮: ' + text);
    button.click();
  }, text, selector);
  await delay(70);
}
async function input(selector, value) {
  await evaluate((selector, value) => {
    const input = document.querySelector(selector); if (!input) throw new Error('未找到输入框: ' + selector);
    input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, value);
  await delay(70);
}
async function screenshot(name) {
  // Allow the shared 180ms modal animation to finish before recording evidence.
  await delay(220);
  const image = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(evidence, name + '.png'), Buffer.from(image.data, 'base64'));
}
function pass(id, description) { checks.push({ id, description, passed: true }); console.log('PASS', id, description); }

try {
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' }, false);
  ({ sessionId: session } = await call('Target.attachToTarget', { targetId, flatten: true }, false));
  await call('Page.enable'); await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1000, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: pathToFileURL(index).href + '#pharmacy' });
  await wait(() => !!document.querySelector('.med-table'));
  assert.match(await evaluate(() => document.querySelector('.ay-breadcrumbs').textContent), /控制台.*智能体应用.*药房药品管理/);
  assert.equal(await evaluate(() => document.querySelectorAll('.med-table tbody tr').length), 4, '示例药品应有四行');
  assert.match(await evaluate(() => document.querySelector('.med-table thead').textContent), /药品名称.*文件页数.*识别状态.*审核节点.*操作/);
  const align = await evaluate(() => {
    const title = document.querySelector('.ay-console-title').getBoundingClientRect();
    const button = [...document.querySelectorAll('.ay-actions .ay-btn')].find(node => node.textContent.includes('导入 PDF')).getBoundingClientRect();
    return { sameRow: button.top < title.bottom && button.bottom > title.top, rightOf: button.left > title.right };
  });
  assert.equal(align.sameRow && align.rightOf, true, '导入 PDF 应位于标题同一行的右侧');
  await screenshot('pharmacy-list');
  pass('6.2', '药房药品管理默认进入药品列表，导入 PDF 与标题同行，列表字段与操作列齐全');

  await input('[aria-label="按识别状态筛选"]', '已识别');
  await wait(() => document.querySelectorAll('.med-table tbody tr').length === 2);
  await input('[aria-label="按审核节点筛选"]', '质检部');
  await wait(() => document.querySelectorAll('.med-table tbody tr').length === 1);
  await click('重置');
  await wait(() => document.querySelectorAll('.med-table tbody tr').length === 4);
  assert.equal(await evaluate(() => [...document.querySelectorAll('.med-table tbody tr')].some(row => row.textContent.includes('待识别') && row.querySelector('.med-row-actions .ay-link')?.disabled)), true, '未识别药品的字段核对应禁用');
  await click('字段核对 阿莫西林胶囊', '.med-row-actions .ay-link');
  await wait(() => !!document.querySelector('.med-review'));
  assert.match(await evaluate(() => document.querySelector('.med-review-title').textContent), /阿莫西林胶囊.*商品部/);
  assert.equal(await evaluate(() => document.querySelector('[aria-label="识别内容章节"] [role=tab][aria-selected=true]').textContent.trim()), '基本信息');
  assert.equal(await evaluate(() => document.querySelector('.med-form').textContent.includes('字段核对')), true);
  assert.equal(await evaluate(() => !!document.querySelector('.ay-console-heading')), false, '详情页不渲染页头');
  assert.ok(await evaluate(() => document.querySelectorAll('.med-form-row input, .med-form-row select, .med-radio, .med-switch').length >= 10));
  await click('批准与注册', '[role=tab]');
  await wait(() => document.querySelector('.med-chapter-body').textContent.includes('批准文号'));
  await screenshot('pharmacy-review');
  await click('通过');
  await wait(() => document.querySelector('.med-review-title').textContent.includes('质检部'));
  await click('← 返回药品列表', '.med-back');
  await wait(() => !!document.querySelector('.med-table'));
  await wait(() => [...document.querySelectorAll('.med-table tbody tr')].some(row => row.textContent.includes('阿莫西林胶囊') && row.textContent.includes('质检部')));
  pass('6.3', '列表筛选、字段核对进入详情、章节标签切换与通过后审核节点流转并回写列表');

  await call('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1000, deviceScaleFactor: 1, mobile: false });
  await delay(150);
  await click('字段核对 布洛芬缓释胶囊', '.med-row-actions .ay-link');
  await wait(() => !!document.querySelector('.med-review'));
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.med-review')).flexDirection), 'column');
  assert.equal(await evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await screenshot('pharmacy-review-1100');
  await call('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1000, deviceScaleFactor: 1, mobile: false });
  await delay(150);
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.med-review')).flexDirection), 'row');
  await screenshot('pharmacy-review-1366');
  await click('← 返回药品列表', '.med-back');
  await wait(() => !!document.querySelector('.med-table'));
  pass('5.2', '1100px 详情两栏折叠为单列且无横向溢出，1366px 恢复章节与表单并排');

  await evaluate(() => document.querySelector('.profile-button').click()); await click('切换为普通用户');
  await click('药房药品管理', '.sidebar nav button');
  await wait(() => !!document.querySelector('.med-table'));
  assert.equal(await evaluate(() => document.querySelectorAll('.med-table tbody tr').length), 4);
  await evaluate(() => document.querySelector('.profile-button').click()); await click('切换为管理员');
  await click('药房药品管理', '.sidebar nav button');
  await wait(() => !!document.querySelector('.med-table'));
  pass('6.1', '两种角色都能从侧栏「药房药品管理」进入同一药品列表');

  await click('数据源管理', '.sidebar nav button');
  await wait(() => location.hash === '#data-sources' && !!document.querySelector('.ds-table'));
  assert.match(await evaluate(() => document.querySelector('.ay-breadcrumbs').textContent), /控制台.*系统管理.*数据源管理/);
  const dsAlign = await evaluate(() => {
    const title = document.querySelector('.ay-console-title').getBoundingClientRect();
    const button = [...document.querySelectorAll('.ay-actions .ay-btn')].find(node => node.textContent.includes('导入业务基础数据')).getBoundingClientRect();
    return { sameRow: button.top < title.bottom && button.bottom > title.top, rightOf: button.left > title.right };
  });
  assert.equal(dsAlign.sameRow && dsAlign.rightOf, true, '导入业务基础数据应位于标题同一行的右侧');
  assert.equal(await evaluate(() => document.body.textContent.includes('Excel 在浏览器本地解析')), false, '页面顶部说明条已移除');
  const rowCount = await evaluate(() => document.querySelectorAll('.ds-table tbody tr').length);
  assert.ok(rowCount >= 2, '示例数据源应至少两行');
  assert.equal(await evaluate(() => !!document.querySelector('.ds-inline-input, .ds-table td.ds-editable')), false, '列表不再支持点击就地编辑');
  await click('编辑', '.ds-row-actions button');
  await wait(() => !!document.querySelector('.ds-dialog'));
  assert.match(await evaluate(() => document.querySelector('.ds-dialog').textContent), /编辑业务基础数据/);
  await input('[aria-label="数据源名称"]', '浏览器验收台账');
  await input('[aria-label="数据源描述"]', '浏览器验收描述');
  await input('[aria-label="添加标签"]', '验收标签');
  await evaluate(() => document.querySelector('[aria-label="添加标签"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  await wait(() => [...document.querySelectorAll('.ds-dialog .ds-tag')].some(node => node.textContent.includes('验收标签')));
  assert.equal(await evaluate(() => document.querySelector('[aria-label="添加标签"]').value), '', '回车后输入框清空');
  await screenshot('datasource-edit');
  await click('保存', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  await wait(() => [...document.querySelectorAll('.ds-table tbody tr td strong')].some(node => node.textContent === '浏览器验收台账'));
  assert.equal(await evaluate(() => document.body.textContent.includes('浏览器验收描述')), true);
  assert.equal(await evaluate(() => [...document.querySelectorAll('.ds-table tbody .ds-tag')].some(node => node.textContent.includes('验收标签'))), true, '标签回显到列表');
  await screenshot('datasource-list');
  await click('查看', '.ds-row-actions button');
  await wait(() => !!document.querySelector('.ds-grid'));
  await evaluate(() => {
    const cell = document.querySelector('.ds-grid tbody td input'); if (!cell) throw new Error('详情表格不可编辑');
    cell.value = '浏览器验收值'; cell.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait(() => document.querySelector('.ds-grid tbody td input')?.value === '浏览器验收值');
  await click('设置有效列');
  await wait(() => !!document.querySelector('.ds-switch'));
  const activeBefore = await evaluate(() => document.querySelectorAll('.ds-switch[aria-checked=true]').length);
  await evaluate(() => document.querySelector('.ds-switch[aria-checked=true]').click());
  await delay(120);
  assert.equal(await evaluate(() => document.querySelectorAll('.ds-switch[aria-checked=true]').length), activeBefore - 1);
  await click('完成');
  await wait(() => !document.querySelector('.ds-dialog'));
  // 表头 = 有效列 + 复选框列 + 行号列 + 操作列
  assert.equal(await evaluate(() => document.querySelectorAll('.ds-grid thead th').length), activeBefore + 2);
  await screenshot('datasource-detail');

  const rowCountBefore = await evaluate(() => document.querySelectorAll('.ds-grid tbody tr').length);
  for (let index = 0; index < 2; index++) {
    await evaluate(index => {
      const box = document.querySelectorAll('.ds-grid tbody tr .ds-grid-check input')[index];
      if (!box || box.disabled) throw new Error('数据行复选框不可用');
      box.click();
    }, index);
    await delay(80);
  }
  await wait(() => document.body.textContent.includes('已选 2 行'));
  await click('删除所选行');
  await wait(() => !!document.querySelector('.ds-dialog'));
  assert.match(await evaluate(() => document.querySelector('.ds-dialog').textContent), /确认删除所选 2 行/);
  await click('取消', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  assert.equal(await evaluate(() => document.querySelectorAll('.ds-grid tbody tr').length), rowCountBefore, '取消后行数不变');
  await screenshot('datasource-rows-selected');
  await click('删除所选行');
  await wait(() => !!document.querySelector('.ds-dialog'));
  await click('确认删除', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  await wait(count => document.querySelectorAll('.ds-grid tbody tr').length === count, rowCountBefore - 2);
  assert.equal(await evaluate(() => document.body.textContent.includes('已选 2 行')), false, '删除后清空勾选');

  // 行尾「删除」按钮：逐行删除同样二次确认
  await evaluate(() => document.querySelector('.ds-grid tbody tr .ds-grid-action .ay-link').click());
  await wait(() => !!document.querySelector('.ds-dialog'));
  assert.match(await evaluate(() => document.querySelector('.ds-dialog').textContent), /确认删除第 1 行/);
  await click('取消', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  await wait(count => document.querySelectorAll('.ds-grid tbody tr').length === count, rowCountBefore - 2);
  await evaluate(() => document.querySelector('.ds-grid tbody tr .ds-grid-action .ay-link').click());
  await wait(() => !!document.querySelector('.ds-dialog'));
  await click('确认删除', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  await wait(count => document.querySelectorAll('.ds-grid tbody tr').length === count, rowCountBefore - 3);
  await click('返回列表', '.ay-actions button');
  await wait(() => !!document.querySelector('.ds-table'));
  await click('删除', '.ds-row-actions button');
  await wait(() => !!document.querySelector('.ds-dialog'));
  await click('取消', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  assert.equal(await evaluate(() => document.querySelectorAll('.ds-table tbody tr').length), rowCount);

  // 重新导入：覆盖列与数据，保留名称 / 描述 / 标签
  const { createRequire } = await import('node:module');
  const xlsx = createRequire(path.join(root, 'front/package.json'))('xlsx');
  const reimportSheet = xlsx.utils.aoa_to_sheet([['编码', '名称'], ['A1', '浏览器验收药品']]);
  const reimportPath = path.join(profile, 'reimport.xlsx');
  writeFileSync(reimportPath, xlsx.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: reimportSheet } }, { type: 'buffer', bookType: 'xlsx' }));
  await click('重新导入', '.ds-row-actions button');
  const { root: reimportRoot } = await call('DOM.getDocument');
  const { nodeId: reimportNode } = await call('DOM.querySelector', { nodeId: reimportRoot.nodeId, selector: '.ds-reimport-input' });
  await call('DOM.setFileInputFiles', { nodeId: reimportNode, files: [reimportPath] });
  await wait(() => !!document.querySelector('.ds-dialog') && document.body.textContent.includes('重新导入业务基础数据'));
  assert.match(await evaluate(() => document.querySelector('.ds-dialog').textContent), /1 行 × 2 列/);
  await screenshot('datasource-reimport-confirm');
  await click('取消', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  assert.equal(await evaluate(() => [...document.querySelectorAll('.ds-table tbody tr')][0].textContent.includes('5')), true, '取消覆盖后仍是原 5 行');
  await click('重新导入', '.ds-row-actions button');
  const { root: reimportRoot2 } = await call('DOM.getDocument');
  const { nodeId: reimportNode2 } = await call('DOM.querySelector', { nodeId: reimportRoot2.nodeId, selector: '.ds-reimport-input' });
  await call('DOM.setFileInputFiles', { nodeId: reimportNode2, files: [reimportPath] });
  await wait(() => !!document.querySelector('.ds-dialog') && document.body.textContent.includes('重新导入业务基础数据'));
  await click('确认覆盖', '.ds-dialog-footer button');
  await wait(() => !document.querySelector('.ds-dialog'));
  await wait(() => document.body.textContent.includes('已重新导入'));
  await wait(() => [...document.querySelectorAll('.ds-table tbody tr')][0].textContent.includes('/ 有效 2'));
  assert.equal(await evaluate(() => [...document.querySelectorAll('.ds-table tbody tr')][0].textContent.includes('浏览器验收台账')), true, '重新导入保留名称');
  assert.equal(await evaluate(() => [...document.querySelectorAll('.ds-table tbody tr')][0].textContent.includes('验收标签')), true, '重新导入保留标签');
  await screenshot('datasource-reimported');

  // 导出：有效列生成 xlsx 并落盘
  await call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: profile }, false);
  await click('导出', '.ds-row-actions button');
  await wait(() => document.body.textContent.includes('已导出'));
  for (let i = 0; i < 20 && !readdirSync(profile).some(name => name.endsWith('.xlsx')); i++) await delay(150);
  assert.ok(readdirSync(profile).some(name => name.endsWith('.xlsx')), '导出应生成 xlsx 文件');
  await screenshot('datasource-exported');

  pass('7.2', '数据源改名/描述/标签、重新导入（覆盖与取消）、导出 xlsx、查看详情、单元格编辑、有效列联动、批量与单行删除（均二次确认）');

  for (const { name, route, selector, evidenceName } of [
    { name: '数据概览', route: '#dashboard', selector: '.ay-stat-strip.overview-stats .ay-stat', evidenceName: 'regression-dashboard' },
    { name: '团队文件', route: '#team-space', selector: '.doc-file-list-panel [role="treegrid"][aria-label="团队文件树"]', evidenceName: 'regression-files' },
    { name: 'AI课程测评', route: '#teaching', selector: '.teaching-workbench .teach-task-panel', evidenceName: 'regression-teaching' },
  ]) {
    await click(name, '.sidebar nav button');
    await wait((route, selector) => location.hash === route && !!document.querySelector(selector), route, selector);
    assert.equal(await evaluate(() => document.querySelector('.ay-console-title')?.textContent.trim()), name === 'AI课程测评' ? '让每一堂课的教学改进有据可依' : name);
    await screenshot(evidenceName);
    assert.deepEqual(failures, [], `${name} 浏览器异常`);
    console.log('PASS 回归', name);
  }
  assert.deepEqual(failures, []);
  pass('6.4', '数据概览、文件中心、AI课程测评点击回归，无浏览器异常');
  writeFileSync(path.join(evidence, 'browser-verification.json'), JSON.stringify({ date: new Date().toISOString(), checks, errors: failures, passed: true }, null, 2));
  console.log('浏览器验收通过，证据目录:', evidence);
} catch (error) {
  let diagnostics = null;
  try {
    diagnostics = await evaluate(() => ({
      url: location.href,
      selectedFiles: document.querySelectorAll('.med-file-row input[type=checkbox]:checked').length,
      files: [...document.querySelectorAll('.med-file-row')].map(row => ({
        name: row.querySelector('strong')?.textContent,
        selected: row.querySelector('input')?.checked,
        status: row.querySelector('.ay-tag')?.textContent.trim(),
      })),
      notice: document.querySelector('.toast')?.textContent,
      viewport: { width: innerWidth, pageWidth: document.documentElement.scrollWidth },
      text: document.body.innerText,
    }));
    await screenshot('browser-failure');
  } catch (diagnosticError) { console.error('无法保存页面诊断:', diagnosticError.message); }
  writeFileSync(path.join(evidence, 'browser-verification.json'), JSON.stringify({ date: new Date().toISOString(), checks, diagnostics, errors: [...failures, error.stack], passed: false }, null, 2));
  console.error(error); process.exitCode = 1;
} finally {
  closing = true; clearTimeout(timeout); chrome.kill();
}
