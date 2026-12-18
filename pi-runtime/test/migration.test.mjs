import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { applyMigration, migrationPlan } from '../migrate.mjs';

test('migration preview requires reviewed sources and rejects escaping paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pi-migration-'));
  try {
    const definition = JSON.parse(await readFile(new URL('../platform-workflows/repo-review.json', import.meta.url), 'utf8'));
    await writeFile(join(root, 'definition.json'), JSON.stringify(definition));
    const manifest = { approved: true, workflows: [{ file: 'definition.json', approved: true }] };
    const path = join(root, 'manifest.json');
    const save = () => writeFile(path, JSON.stringify(manifest));
    await save();
    const plan = await migrationPlan(path);
    assert.equal(plan.workflows[0].name, definition.name);
    assert.equal(plan.history, undefined);
    manifest.workflows[0].approved = false;
    await save();
    await assert.rejects(migrationPlan(path));
    manifest.workflows[0].approved = true;
    manifest.workflows[0].file = '../';
    await save();
    await assert.rejects(migrationPlan(path), /escapes/);
    await assert.rejects(applyMigration(plan, 'http://external.example/api', 'token'), /HTTPS/);
    await assert.rejects(applyMigration(plan, 'https://external.example/api', ''), /PI_MIGRATION_JWT/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('migration comparison does not preserve removed export privileges', async (context) => {
  const definition = { name: 'review', mounts: [], model: 'newapi/review' };
  let prior = { name: 'review', description: 'review', version: 1, definition: { ...definition, allowOutputExport: true } };
  let publications = 0;
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    if (options.method === 'GET') return Response.json({ data: [prior] });
    publications++;
    const requested = JSON.parse(options.body);
    prior = { ...requested, version: prior.version + 1 };
    return Response.json({ data: prior });
  });
  const plan = { workflows: [{ name: 'review', description: 'review', definition }] };
  const result = await applyMigration(plan, 'https://platform.example/api', 'authorized-token');
  assert.equal(result.published[0].version, 2);
  assert.equal(publications, 1);
  await applyMigration(plan, 'https://platform.example/api', 'authorized-token');
  assert.equal(publications, 1);
});
