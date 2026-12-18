import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptsImageInput, visionModels } from '../src/config.ts';

const deepseek = { provider: 'newapi', modelId: 'deepseek-v4-flash' };

test('未声明 PI_RUNTIME_VISION_MODELS 时所有模型都按纯文本处理', () => {
  assert.deepEqual(visionModels({}), []);
  assert.equal(acceptsImageInput(deepseek, {}), false);
});

test('名单支持 provider/modelId 与裸 modelId，空白项被丢弃', () => {
  const env = { PI_RUNTIME_VISION_MODELS: ' newapi/qwen-vl , other-model ,, ' };
  assert.deepEqual(visionModels(env), ['newapi/qwen-vl', 'other-model']);
  assert.equal(acceptsImageInput({ provider: 'newapi', modelId: 'qwen-vl' }, env), true);
  assert.equal(acceptsImageInput({ provider: 'any', modelId: 'other-model' }, env), true);
  assert.equal(acceptsImageInput(deepseek, env), false);
});
