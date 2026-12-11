import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareConfig, resolveModelCredential } from '../src/config.js'

await test('data directory is absolute, persistent and repeatable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'amp-config-'))
  try {
    const first = await prepareConfig(['--data-dir', 'data'], root)
    const second = await prepareConfig(['--data-dir', 'data'], root)
    assert.equal(first.dataDir, join(root, 'data'))
    assert.deepEqual(first, second)
    assert.ok((await stat(first.dataDir)).isDirectory())
    await assert.rejects(prepareConfig(['--data-dir'], root))
    await assert.rejects(prepareConfig(['--unknown'], root))
    await assert.rejects(prepareConfig(['--port', '65536'], root))
  } finally { await rm(root, { recursive: true, force: true }) }
})

await test('model credentials are resolved only through provider references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'amp-model-config-'))
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-secret-value'
  try {
    const config = await prepareConfig(['--data-dir', 'data', '--model-provider', 'openai', '--model-id', 'gpt-4.1-mini', '--credential-ref', 'OPENAI_API_KEY'], root)
    assert.equal(config.model?.credentialRef, 'OPENAI_API_KEY')
    assert.equal(config.model && resolveModelCredential(config.model), 'test-secret-value')
    assert.doesNotMatch(JSON.stringify(config), /test-secret-value/)
    await assert.rejects(prepareConfig(['--model-provider', 'openai', '--model-id', 'gpt-4.1-mini', '--credential-ref', 'OTHER_KEY'], root), /INVALID_CREDENTIAL_REF/)
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
    await rm(root, { recursive: true, force: true })
  }
})
