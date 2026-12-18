import assert from 'node:assert/strict'
import test from 'node:test'
import { isScannable, scanText } from './secrets.mjs'

// 伪造凭据一律用拼接构造，避免本文件自己触发扫描。

test('识别私钥块与云厂商 AccessKey', () => {
  const privateKey = '-----BEGIN ' + 'RSA PRIVATE KEY-----'
  assert.deepEqual(scanText(privateKey).map((f) => f.rule), ['private-key'])

  const aws = 'AKIA' + 'ABCDEFGHIJKLMNOP'
  assert.deepEqual(scanText(`aws_key: ${aws}`).map((f) => f.rule), ['aws-access-key-id'])
})

test('识别带口令的连接串与常见 token', () => {
  const dbUrl = 'postgres' + '://' + 'app' + ':' + 'S3cretPass' + '@db.local:5432/app'
  assert.deepEqual(scanText(dbUrl).map((f) => f.rule), ['db-url-with-password'])

  const github = 'ghp' + '_' + 'a'.repeat(36)
  assert.deepEqual(scanText(github).map((f) => f.rule), ['github-token'])

  const jwt = 'eyJ' + 'a'.repeat(12) + '.' + 'eyJ' + 'b'.repeat(12) + '.' + 'c'.repeat(12)
  assert.deepEqual(scanText(jwt).map((f) => f.rule), ['jwt'])
})

test('识别形似口令的赋值，忽略占位符与环境变量引用', () => {
  const real = 'password' + ' = ' + '"N0tAPlaceholder"'
  assert.deepEqual(scanText(real).map((f) => f.rule), ['credential-assignment'])

  const envStyle = 'MINIO_SECRET_KEY' + '=' + 'S3cr3tValueXyz'
  assert.deepEqual(scanText(envStyle).map((f) => f.rule), ['credential-assignment'])

  const db = 'DB_PASSWORD' + '=' + 'S3cr3tValueXyz'
  assert.deepEqual(scanText(db).map((f) => f.rule), ['credential-assignment'])

  const fromEnv = 'api_key' + ': ' + 'process.env.API_KEY'
  assert.deepEqual(scanText(fromEnv), [])

  const fromConfig = 'accessKey' + ': ' + 'this.config.accessKey'
  assert.deepEqual(scanText(fromConfig), [])

  const placeholder = 'secret' + ' = ' + '${DB_SECRET}'
  assert.deepEqual(scanText(placeholder), [])

  const dummy = 'token' + ' = ' + '"changeme"'
  assert.deepEqual(scanText(dummy), [])

  const lookalike = 'tokenizer_path' + ' = ' + '"/usr/share/tokenizers"'
  assert.deepEqual(scanText(lookalike), [])
})

test('行号从 1 开始，干净文本无命中', () => {
  const text = ['const a = 1', 'password' + ' = ' + '"N0tAPlaceholder"', 'const b = 2'].join('\n')
  const findings = scanText(text)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].line, 2)
  assert.deepEqual(scanText('npm run verify 通过'), [])
})

test('跳过依赖、锁文件与二进制', () => {
  assert.equal(isScannable('nest-admin/src/main.ts'), true)
  assert.equal(isScannable('node_modules/foo/index.js'), false)
  assert.equal(isScannable('web-2/pnpm-lock.yaml'), false)
  assert.equal(isScannable('docs/logo.png'), false)
})
