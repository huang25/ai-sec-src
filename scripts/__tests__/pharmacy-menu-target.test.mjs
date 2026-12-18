import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('菜单脚本在连接前打印目标库，并始终隐藏密码', () => {
  const password = 'do-not-print-this-password';
  const result = spawnSync(process.execPath, ['scripts/apply-pharmacy-drug-manager-menu.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      DB_HOST: '127.0.0.1',
      DB_PORT: '1',
      DB_DATABASE: 'nest_admin',
      DB_USERNAME: 'newapi',
      DB_PASSWORD: password,
      DB_CONNECT_TIMEOUT_MS: '200',
    },
    encoding: 'utf8',
    timeout: 5000,
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /^目标数据库: /m);
  assert.match(result.stdout, /"host":"127\.0\.0\.1"/);
  assert.match(result.stdout, /"port":1/);
  assert.match(result.stdout, /"database":"nest_admin"/);
  assert.match(result.stdout, /"user":"newapi"/);
  assert.match(result.stdout, /进程环境变量覆盖字段: .*DB_PASSWORD/);
  assert.match(result.stderr, /菜单处理失败:/);
  assert.match(result.stderr, /排查:/);
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(password));
});
