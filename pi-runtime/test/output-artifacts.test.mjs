import assert from 'node:assert/strict';
import test from 'node:test';
import { collectOutputArtifacts, outputPath } from '../src/output-artifacts.ts';

test('output paths accept only bounded regular-file paths beneath the output directory', () => {
  assert.equal(outputPath('/workspace/out/nested/file'), 'nested/file');
  assert.equal(outputPath('nested/binary.bin'), 'nested/binary.bin');
  // 模型常按 cwd（/workspace）上报 out/...，容器内等价于 /workspace/out/...（回归：产物导出报 'out' 不存在）。
  assert.equal(outputPath('out/case01/draft.json'), 'case01/draft.json');
  assert.equal(outputPath('./out/case01/draft.json'), 'case01/draft.json');
  // 已有 /workspace/out 前缀时不再二次剥离，保留 out/ 作为真实子目录。
  assert.equal(outputPath('/workspace/out/out/file'), 'out/file');
  // 路径长度上限已放宽到 1024 字节（见 output-artifacts.ts 注释），边界用例随之校准。
  assert.equal(outputPath('a'.repeat(1024)), 'a'.repeat(1024));
  for (const path of ['', '.', '..', '../private', 'out/../private', '/etc/passwd', 'nested/../private', 'nested//file', 'a\\b', 'file\0', 'a'.repeat(1025)])
    assert.throws(() => outputPath(path));
});

test('empty exports avoid Docker and excessive declarations fail before any process starts', async () => {
  assert.deepEqual(await collectOutputArtifacts('not-a-container', []), new Map());
  await assert.rejects(collectOutputArtifacts('not-a-container', Array.from({ length: 11 }, () => 'same')));
  await assert.rejects(collectOutputArtifacts('not-a-container', ['../escape']));
});
