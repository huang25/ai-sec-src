import assert from 'node:assert/strict';
import test from 'node:test';
import { createMediaGuard, createPathGuard } from '../src/plugins.ts';

/** 取出 bash 的包装后工具，按命令字符串跑一遍守卫。 */
function bashGuard(allowedPaths = ['/workspace', '/workspace/out']) {
  const extension = createPathGuard({ allowedPaths, cwd: '/workspace' });
  const entry = extension.wraps.find((item) => item.tool === 'bash');
  assert.ok(entry, 'bash 应被包装');
  const tool = entry.wrap({
    name: 'bash',
    execute: async () => ({ output: [{ type: 'text', text: 'ok' }] }),
  });
  return (command) => tool.execute({ command }, {}, {});
}

test('bash 守卫放行 /dev/null 等字符设备重定向', async () => {
  const run = bashGuard();
  for (const command of [
    'ls /workspace 2>/dev/null',
    'python check_env.py > /dev/null 2>&1',
    'echo hi 1>/dev/null 2>/dev/stderr',
    'sh script.sh >/dev/fd/2',
    'echo x > /dev/zero',
  ]) {
    const result = await run(command);
    assert.notEqual(result.isError, true, `应放行：${command}`);
  }
});

test('bash 守卫不把 URL 片段当成文件系统路径', async () => {
  const run = bashGuard();
  for (const command of [
    'curl -s "http://192.168.1.93:18000/v1/parse/sync"',
    'python3 -c \'base = "http://192.168.1.93:18000/v1"; requests.post(base+"/parse/sync")\'',
    'requests.post(base + "/parse/sync", timeout=300)',
  ]) {
    const result = await run(command);
    assert.notEqual(result.isError, true, `应放行：${command}`);
  }
});

test('bash 守卫仍然拒绝白名单外的真实路径', async () => {
  const run = bashGuard();
  for (const command of ['cat /etc/passwd', 'cp /workspace/a /tmp/b', 'ls /root 2>/dev/null']) {
    const result = await run(command);
    assert.equal(result.isError, true, `应拒绝：${command}`);
  }
});

test('bash 守卫放行白名单内路径与白名单前缀陷阱', async () => {
  const run = bashGuard();
  assert.notEqual((await run('python /workspace/out/check.sh')).isError, true);
  // /workspace-evil 与 /workspace 前缀相同但不是其子目录，必须拒绝。
  assert.equal((await run('ls /workspace-evil')).isError, true);
});

/** 取出 read 的包装后工具，按路径跑一遍读图守卫。 */
function readGuard(modelId = 'newapi/deepseek-v4-flash') {
  const extension = createMediaGuard(modelId);
  const entry = extension.wraps.find((item) => item.tool === 'read');
  assert.ok(entry, 'read 应被包装');
  const tool = entry.wrap({
    name: 'read',
    execute: async () => ({ output: [{ type: 'text', text: 'ok' }] }),
  });
  return (path) => tool.execute({ path }, {}, {});
}

test('读图守卫拒绝图片，并指回技能里的脚本', async () => {
  const run = readGuard();
  for (const path of ['out/case/pages/p008.png', '/workspace/out/A1.PNG', 'x/preview_small.jpeg', 'pic.bmp']) {
    const result = await run(path);
    assert.equal(result.isError, true, `应拒绝：${path}`);
    assert.match(result.output[0].text, /does not accept image input/);
    assert.match(result.output[0].text, /ocr_cli\.py|extract_codes\.py/);
  }
});

test('读图守卫放行文本、脚本与无扩展名的路径', async () => {
  const run = readGuard();
  for (const path of ['ocr.json', 'scripts/ocr_cli.py', 'out/case/report.md', 'Makefile', 'pages.png.txt']) {
    assert.notEqual((await run(path)).isError, true, `应放行：${path}`);
  }
});
