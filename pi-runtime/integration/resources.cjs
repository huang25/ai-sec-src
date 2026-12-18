const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { Readable } = require('node:stream');

module.exports = async ({ nestRoot, database, scopes }) => {
  const { PiResourceService } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-resource.service.ts'));
  const { PiResourceEntity } = require(resolve(nestRoot, 'src/modules/pi-workflows/pi-resource.entity.ts'));
  const objects = new Map();
  const put = (key, content, uploader = '11') => objects.set(key, {
    content: Buffer.from(content),
    metaData: { 'x-amz-meta-uploader-id': uploader },
  });
  put('netdisk/users/11/input.txt', 'owned verification input');
  const minio = {
    tryStat: async key => {
      const object = objects.get(key);
      return object ? { size: object.content.length, metaData: object.metaData } : null;
    },
    getObject: async key => {
      const object = objects.get(key);
      if (!object) throw new Error('not found');
      return Readable.from([object.content]);
    },
    exists: async key => objects.has(key),
    put: async (key, content, _size, options) => {
      if (options.ifNoneMatch === '*' && objects.has(key)) throw new Error('precondition failed');
      put(key, content, options.userMetadata['uploader-id']);
    },
  };
  const permissions = {
    getLimitedRoleIds: async () => [],
    resolvePermission: async () => null,
  };
  const users = { findUserById: async userId => [11, 12].includes(userId) ? { id: userId } : undefined };
  const service = new PiResourceService(database.getRepository(PiResourceEntity), minio, permissions, users, scopes);
  const grant = await service.register('netdisk/users/11/input.txt', 11);
  assert.match(grant.name, /^[a-f0-9-]+\.txt$/);
  assert.deepEqual(await service.authorize([grant.id, grant.id], 11), [grant]);
  await assert.rejects(service.authorize([grant.id], 12));
  await assert.rejects(service.read(grant, 12));
  await assert.rejects(service.register('../input.txt', 11));
  await assert.rejects(service.register('unsafe\\input.txt', 11));

  const repository = Buffer.from(JSON.stringify({ files: [
    { path: 'src/index.ts', content: 'export const value = 1' },
    { path: 'README.md', content: 'snapshot' },
  ] }));
  put('netdisk/users/11/repository.json', repository);
  const repositoryGrant = await service.register('netdisk/users/11/repository.json', 11, 'repository-snapshot');
  const repositoryData = await service.read(repositoryGrant, 11);
  assert.deepEqual(repositoryData.files.map(file => file.name.slice(repositoryGrant.id.length + 1)), ['src/index.ts', 'README.md']);

  const output = Buffer.from([0, 255, 128]);
  assert.equal((await service.writeOutput('pi-output/11/run/result.bin', output, 11)).objectKey, 'pi-output/11/run/result.bin');
  await assert.rejects(service.writeOutput('pi-output/11/run/result.bin', output, 11));
  await assert.rejects(service.writeOutput('pi-output/12/result', output, 11));
  await assert.rejects(service.writeOutput('pi-output/11/../input', output, 11));
  await assert.rejects(service.writeOutput('pi-output/11/result', Buffer.alloc(200 * 1024 * 1024 + 1), 11));

  objects.get('netdisk/users/11/input.txt').content = Buffer.from('tampered');
  await assert.rejects(service.read(grant, 11));
  console.log(JSON.stringify({ passed: true, fixture: 'real PiResourceService + PostgreSQL + MinIO adapter fixture', checks: [
    'ownership', 'cross-user-denied', 'path-validation', 'repository-snapshot-expansion',
    'insert-only-owned-output', 'output-destination-restriction', 'hash-verification',
  ] }, null, 2));
};
