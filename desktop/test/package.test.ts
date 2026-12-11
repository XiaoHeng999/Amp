import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { stageHost } from '../scripts/stage-host'

test('Host resource stage preserves runtime manifest and entry, excludes tests', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'amp-stage-'))
  const source = path.join(root, 'source')
  const target = path.join(root, 'target')
  try {
    await mkdir(path.join(source, 'dist/src'), { recursive: true })
    await mkdir(path.join(source, 'dist/test'), { recursive: true })
    await writeFile(path.join(source, 'package.json'), '{"type":"module"}')
    await writeFile(path.join(source, 'package-lock.json'), '{}')
    await writeFile(path.join(source, 'dist/src/main.js'), 'console.log("host")')
    await writeFile(path.join(source, 'dist/test/example.js'), 'test')
    await stageHost(source, target)
    assert.equal(await readFile(path.join(target, 'dist/src/main.js'), 'utf8'), 'console.log("host")')
    assert.equal(await readFile(path.join(target, 'package.json'), 'utf8'), '{"type":"module"}')
    await assert.rejects(access(path.join(target, 'dist/test')))
    await writeFile(path.join(target, 'stale'), 'old')
    await stageHost(source, target)
    await assert.rejects(access(path.join(target, 'stale')))
  } finally { await rm(root, { recursive: true, force: true }) }
}).catch((error: unknown) => { throw error })
