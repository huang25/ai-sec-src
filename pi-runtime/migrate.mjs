import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const digest = content => createHash('sha256').update(content).digest('hex');
const canonical = value => JSON.stringify(value && typeof value === 'object'
  ? Array.isArray(value) ? value.map(item => JSON.parse(canonical(item))) : Object.fromEntries(Object.keys(value).sort().map(key => [key, JSON.parse(canonical(value[key]))]))
  : value);

export async function migrationPlan(manifestPath) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.approved !== true || !Array.isArray(manifest.workflows))
    throw new Error('a reviewed manifest with approved=true and a workflows array is required');
  const root = await realpath(resolve(dirname(manifestPath), manifest.sourceRoot ?? '.'));
  const readSource = async name => {
    if (typeof name !== 'string') throw new Error('source path must be a string');
    const path = await realpath(resolve(root, name));
    const pathWithin = relative(root, path);
    if (pathWithin === '..' || pathWithin.startsWith('../') || isAbsolute(pathWithin)) throw new Error('migration source escapes the explicitly selected sourceRoot');
    const bytes = await readFile(path);
    if (bytes.length > 200 * 1024 * 1024) throw new Error('migration source exceeds the 200 MiB limit');
    return bytes;
  };
  const workflows = [];
  for (const item of manifest.workflows) {
    if (item.approved !== true) throw new Error('each workflow must be explicitly reviewed');
    const definition = JSON.parse(await readSource(item.file));
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(definition.name) || !/^(ollama|newapi)\/.+/.test(definition.model ?? '')
      || definition.mounts?.length || definition.mcpServers?.length)
      throw new Error('legacy demo mounts/MCP/model defaults cannot be automatically promoted; use a reviewed platform workflow');
    if (workflows.some(workflow => workflow.name === definition.name)) throw new Error('duplicate workflow in migration plan');
    workflows.push({ name: definition.name, description: definition.description, definition });
  }
  return { workflows };
}

export async function applyMigration(plan, base, token) {
  const endpoint = new URL(base);
  if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
    throw new Error('migration requires HTTPS outside localhost');
  if (!token) throw new Error('set PI_MIGRATION_JWT to an authorized platform user token');
  const request = async (path, body) => {
    const response = await fetch(`${base.replace(/\/$/, '')}/pi-workflows/${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const envelope = await response.json();
    if (!response.ok || (envelope.code !== undefined && ![0, 200].includes(Number(envelope.code))))
      throw new Error(`migration request rejected: ${path} (HTTP ${response.status})`);
    return envelope.data ?? envelope;
  };
  const published = [];
  const current = await request('definitions');
  for (const workflow of plan.workflows) {
    const prior = current.find(item => item.name === workflow.name);
    const expected = { skills: [], mcpServers: [], externalSystems: [], ...workflow.definition, name: workflow.name, mounts: workflow.definition.mounts ?? [] };
    if (Array.isArray(expected.allowedPaths)) expected.allowedPaths = ['/workspace', '/workspace/out'];
    if (expected.allowOutputExport === false) delete expected.allowOutputExport;
    const identical = prior && prior.description === workflow.description
      && canonical({ skills: [], mcpServers: [], externalSystems: [], ...prior.definition }) === canonical(expected);
    published.push(identical ? prior : await request('definitions', workflow));
  }
  return { published: published.map(item => ({ name: item.name, version: item.version })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { manifest: { type: 'string' }, apply: { type: 'boolean', default: false }, base: { type: 'string', default: 'http://127.0.0.1:7001/api' } } });
    if (!values.manifest) throw new Error('usage: node migrate.mjs --manifest <reviewed.json> [--apply --base <platform-api>]');
    const plan = await migrationPlan(resolve(values.manifest));
    const result = values.apply ? await applyMigration(plan, values.base, process.env.PI_MIGRATION_JWT)
      : { dryRun: true, workflows: plan.workflows.map(item => ({ name: item.name, sha256: digest(canonical(item.definition)) })) };
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'migration failed');
    process.exitCode = 1;
  }
}
