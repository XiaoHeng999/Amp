import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

await test('standalone entry reports its PID', () => {
  const output = execFileSync(process.execPath, [fileURLToPath(new URL('../src/main.js', import.meta.url))], { encoding: 'utf8' })
  const record: unknown = JSON.parse(output.trim())
  assert.ok(typeof record === 'object' && record !== null && 'pid' in record)
  assert.ok(typeof record.pid === 'number' && record.pid > 0)
  assert.ok('piVersion' in record)
  assert.equal(record.piVersion, '1.9.1')
})
