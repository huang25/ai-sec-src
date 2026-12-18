#!/usr/bin/env node
/**
 * 把最新交付件的 source 同步到 front（原型工作副本）。
 *
 * 用法：
 *   node scripts/sync-front.mjs                 # 同步最新交付版本
 *   node scripts/sync-front.mjs v0.2.2          # 同步指定版本
 *   node scripts/sync-front.mjs --dry-run       # 只列出差异，不落盘
 *
 * 规则：deliverables/AI-SEC-开发交付-<version>/source 是唯一来源，
 * front 与其保持一致；node_modules / dist / .git / .DS_Store 不参与同步。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DELIVERABLES_DIR = path.join(ROOT, 'deliverables');
const TARGET_DIR = path.join(ROOT, 'front');

const IGNORED = new Set(['node_modules', 'dist', '.git', '.DS_Store']);
const DELIVERABLE_PATTERN = /^AI-SEC-开发交付-v(\d+\.\d+\.\d+)-\d{8}$/;

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const versionArg = argv.find((arg) => /^v?\d+\.\d+\.\d+$/.test(arg));
const wantedVersion = versionArg ? versionArg.replace(/^v/, '') : null;

function pickSource() {
  if (!existsSync(DELIVERABLES_DIR)) {
    fail(`未找到交付目录：${DELIVERABLES_DIR}`);
  }
  const candidates = readdirSync(DELIVERABLES_DIR)
    .filter((name) => !name.startsWith('.'))
    .map((name) => {
      const match = name.match(DELIVERABLE_PATTERN);
      if (!match) return null;
      const dir = path.join(DELIVERABLES_DIR, name, 'source');
      return existsSync(dir) ? { name, version: match[1], dir } : null;
    })
    .filter(Boolean);

  if (!candidates.length) fail('deliverables 下没有可用的 AI-SEC-开发交付-<version>-<date>/source');

  if (wantedVersion) {
    const exact = candidates.find((item) => item.version === wantedVersion);
    if (!exact) fail(`未找到版本 v${wantedVersion}，可选：${candidates.map((c) => c.version).join(', ')}`);
    return exact;
  }

  // 版本号降序优先（取最高版本），同版本取目录修改时间最新
  return candidates.sort((a, b) => {
    const byVersion = compareVersion(b.version, a.version);
    if (byVersion !== 0) return byVersion;
    return statSync(path.join(DELIVERABLES_DIR, b.name)).mtimeMs - statSync(path.join(DELIVERABLES_DIR, a.name)).mtimeMs;
  })[0];
}

function compareVersion(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function fail(message) {
  console.error(`[sync-front] ${message}`);
  process.exit(1);
}

function readFileComparison(from, to) {
  return readFileSync(from).equals(readFileSync(to));
}

function walk(dir, base = dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(absolute, base, found);
    else if (entry.isFile()) found.push(path.relative(base, absolute));
  }
  return found;
}

const source = pickSource();
const sourceFiles = walk(source.dir);
const targetFiles = existsSync(TARGET_DIR) ? walk(TARGET_DIR) : [];

const added = [];
const changed = [];
for (const rel of sourceFiles) {
  const from = path.join(source.dir, rel);
  const to = path.join(TARGET_DIR, rel);
  if (!existsSync(to)) {
    added.push(rel);
    continue;
  }
  const same =
    statSync(from).size === statSync(to).size &&
    readFileComparison(from, to);
  if (!same) changed.push(rel);
}

const sourceSet = new Set(sourceFiles);
const removed = targetFiles.filter((rel) => !sourceSet.has(rel));

console.log(`[sync-front] 来源：deliverables/${source.name}/source (v${source.version})`);
console.log(`[sync-front] 目标：front`);
console.log(`[sync-front] 新增 ${added.length} / 更新 ${changed.length} / 删除 ${removed.length}${dryRun ? '（dry-run）' : ''}`);
for (const rel of added) console.log(`  + ${rel}`);
for (const rel of changed) console.log(`  ~ ${rel}`);
for (const rel of removed) console.log(`  - ${rel}`);

if (!added.length && !changed.length && !removed.length) {
  console.log('[sync-front] front 已是最新，无需同步');
  process.exit(0);
}

if (dryRun) process.exit(0);

for (const rel of [...added, ...changed]) {
  const to = path.join(TARGET_DIR, rel);
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(path.join(source.dir, rel), to);
}
for (const rel of removed) {
  rmSync(path.join(TARGET_DIR, rel), { force: true });
}

console.log('[sync-front] 同步完成');
