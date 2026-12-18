#!/usr/bin/env node
// Default is read-only. Use --apply to register only the new pharmacy menu.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'nest-admin/package.json'));
const dotenv = require('dotenv');
const { Client } = require('pg');
const flags = process.argv.slice(2);
if (flags.some(flag => flag !== '--apply')) throw new Error('用法：node scripts/apply-pharmacy-drug-manager-menu.mjs [--apply]');

const dbKeys = ['DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_USERNAME', 'DB_PASSWORD'];
const inheritedKeys = dbKeys.filter(key => process.env[key] !== undefined);
const envFiles = ['进程环境变量', '.env.local', `.env.${process.env.NODE_ENV || 'development'}`, '.env'];

// Match Nest database.config.ts. Existing process variables retain precedence.
dotenv.config({ path: envFiles.slice(1).map(file => path.join(root, 'nest-admin', file)) });

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`缺少数据库配置 ${name}；请检查 nest-admin/.env.local、nest-admin/.env.development 或 nest-admin/.env`);
  return value;
}

function databaseTarget() {
  const host = required('DB_HOST');
  const port = Number(required('DB_PORT'));
  const database = required('DB_DATABASE');
  const user = required('DB_USERNAME');
  const password = required('DB_PASSWORD');
  const connectTimeoutMs = Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`DB_PORT 不是有效端口：${process.env.DB_PORT}`);
  if (!Number.isInteger(connectTimeoutMs) || connectTimeoutMs < 1) throw new Error(`DB_CONNECT_TIMEOUT_MS 不是有效毫秒数：${process.env.DB_CONNECT_TIMEOUT_MS}`);
  return { host, port, database, user, password, connectTimeoutMs };
}

function connectionHint(error, target) {
  const code = error.code || '';
  if (code === 'EPERM') return `当前执行环境禁止访问 ${target.host}:${target.port}（EPERM，不是数据库超时）。请在公司网络/VPN 下的普通终端重试。`;
  if (code === 'ETIMEDOUT' || /timeout/i.test(error.message)) return `连接 ${target.host}:${target.port} 超时（${target.connectTimeoutMs}ms）。请确认已连接公司网络/VPN，且 PostgreSQL 端口可达。`;
  if (['ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL'].includes(code)) return `当前网络无法到达 ${target.host}:${target.port}（${code}）。请检查网络、VPN 和主机地址。`;
  if (code === 'ECONNREFUSED') return `${target.host}:${target.port} 拒绝连接。请确认 PostgreSQL 已启动且端口映射正确。`;
  if (code === 'ENOTFOUND') return `无法解析数据库主机 ${target.host}。请检查 DB_HOST。`;
  if (code === '28P01') return `数据库用户 ${target.user} 认证失败。请检查 DB_USERNAME / DB_PASSWORD 是否与 ${target.database} 所在实例一致。`;
  if (code === '3D000') return `目标实例中不存在数据库 ${target.database}。请检查 DB_DATABASE 或先创建该库。`;
  if (code === '42501') return `数据库用户 ${target.user} 没有访问 ${target.database} 的权限。`;
  return `请核对目标 ${target.host}:${target.port}/${target.database}（用户 ${target.user}）及数据库服务状态。`;
}

const target = databaseTarget();
const db = new Client({
  host: target.host,
  port: target.port,
  database: target.database,
  user: target.user,
  password: target.password,
  connectionTimeoutMillis: target.connectTimeoutMs,
  application_name: 'ai-sec-pharmacy-menu',
});
const route = '/agent-app/pharmacy-drug-manager';
const view = 'agent-app:pharmacy-drug-manager:view';
const obsoleteFields = 'agent-app:pharmacy-drug-manager:fields';
const evidence = path.join(root, 'deliverables/AI-SEC-开发交付-v0.2.4-20261103/evidence');

async function menus() {
  return (await db.query("SELECT * FROM sys_menu WHERE path LIKE '/agent-app%' OR permission LIKE 'agent-app:%' ORDER BY id")).rows;
}

try {
  console.log('目标数据库:', JSON.stringify({ host: target.host, port: target.port, database: target.database, user: target.user, connectTimeoutMs: target.connectTimeoutMs }));
  console.log('配置优先级:', envFiles.join(' > '));
  if (inheritedKeys.length) console.log('进程环境变量覆盖字段:', inheritedKeys.join(', '));
  await db.connect();
  const identity = (await db.query(`
    SELECT current_database() AS database,
           current_user AS username,
           inet_server_addr()::text AS server_host,
           inet_server_port() AS server_port,
           current_setting('server_version') AS server_version
  `)).rows[0];
  assert.equal(identity.database, target.database, `实际数据库 ${identity.database} 与配置 ${target.database} 不一致`);
  assert.equal(identity.username, target.user, `实际用户 ${identity.username} 与配置 ${target.user} 不一致`);
  const schema = (await db.query(`
    SELECT to_regclass('public.sys_menu')::text AS menu,
           to_regclass('public.sys_role_menus')::text AS role_menus,
           to_regclass('public.sys_user')::text AS users
  `)).rows[0];
  assert.ok(schema.menu && schema.role_menus && schema.users, '目标数据库缺少 sys_menu / sys_role_menus / sys_user，可能不是 Nest 业务库');
  console.log('连接已校验:', JSON.stringify({ ...identity, schema }));
  const before = await menus();
  const parent = before.find(m => m.path === '/agent-app');
  assert.ok(parent && parent.type === 0 && parent.status === 1, '缺少启用的 /agent-app 目录；请先部署既有智能体应用菜单');
  const matching = before.filter(m => m.path === route || m.permission === view);
  assert.ok(matching.length <= 1, '路径或权限存在重复菜单，请先处理冲突');
  if (matching.length) {
    assert.equal(matching[0].path, route, '页面权限被其它路径占用，停止应用');
    assert.equal(matching[0].permission, view, '页面路径被其它权限占用，停止应用');
  }
  if (!flags.includes('--apply')) {
    console.log(JSON.stringify(before.map(({id,parent_id,path,name,permission,component}) => ({id,parent_id,path,name,permission,component})), null, 2));
    console.log('只读检查完成；使用 --apply 写入新菜单。');
  } else {
    mkdirSync(evidence, { recursive:true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    writeFileSync(path.join(evidence, `web2-menu-before-${stamp}.json`), JSON.stringify(before, null, 2) + '\n');
    const sql = readFileSync(path.join(root, 'nest-admin/deploy/sql/pharmacy-drug-manager-menu.sql'), 'utf8');
    await db.query(sql);
    const after = await menus();
    const page = after.find(m => m.permission === view);
    const staleField = after.find(m => m.permission === obsoleteFields);
    assert.equal(page?.path, route);
    assert.equal(page?.parent_id, parent.id);
    assert.equal(page?.component, 'agent-app/pharmacy-drug-manager/index');
    assert.equal(page?.active_menu, null, '页面必须以自己的路由作为选中菜单');
    assert.equal(staleField, undefined, '字段管理随迭代下线，其按钮权限应被清理');
    // Ensure all pre-existing unrelated agent application entries are unchanged.
    for (const entry of before.filter(m => ![view, obsoleteFields].includes(m.permission))) {
      assert.deepEqual(after.find(m => m.id === entry.id), entry);
    }
    await db.query(sql);
    const repeated = await menus();
    assert.deepEqual(repeated.map(({updated_at,...m}) => m), after.map(({updated_at,...m}) => m), '重复应用产生了额外菜单');
    const roleLinks = (await db.query('SELECT role_id,menu_id FROM sys_role_menus WHERE menu_id = ANY($1::int[]) ORDER BY role_id,menu_id', [[page.id]])).rows;
    const { password: _password, ...safeTarget } = target;
    writeFileSync(path.join(evidence, 'web2-menu-application.json'), JSON.stringify({ target:safeTarget, identity, schema, time:new Date().toISOString(), page, obsoleteFieldsRemoved:true, roleLinks, idempotent:true, existingMenusUnchanged:true }, null, 2)+'\n');
    console.log('PASS 菜单已登记，重复执行无额外条目，原有识别菜单保持不变。');
    console.log('请刷新 8089 页面或退出后重新登录；超级管理员自动拥有新菜单。');
    console.log('普通角色需在系统管理 → 角色管理中分配智能体应用目录及新页面。');
    console.log('验收证据:', path.join(evidence, 'web2-menu-application.json'));
  }
} catch (error) {
  // Connection errors are useful, credentials and connection strings are never printed.
  console.error('菜单处理失败:', error.message);
  console.error('排查:', connectionHint(error, target));
  process.exitCode = 1;
} finally {
  await db.end();
}
