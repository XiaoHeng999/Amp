import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { launchHost } from '../electron/host-process'

const entry = path.resolve(__dirname, '../../../host/dist/src/main.js')

test('Desktop owns distinct Host children', { timeout: 10000 }, async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'amp-desktop-'))
  const first = launchHost({ executable: process.execPath, entry, dataDir })
  const second = launchHost({ executable: process.execPath, entry, dataDir })
  try {
    assert.ok(first.pid)
    assert.ok(second.pid)
    assert.notEqual(first.pid, second.pid)
    assert.equal(first.spawnargs[1], entry)
  } finally {
    const exits = [once(first, 'exit'), once(second, 'exit')]
    first.kill(); second.kill()
    await Promise.all(exits)
    await rm(dataDir, { recursive: true, force: true })
  }
}).catch((error: unknown) => { throw error })

import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { waitForHost } from '../electron/host-process'

test('delayed startup stays pending, then health confirms the child PID', { timeout: 10000 }, async () => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `await new Promise(r => setTimeout(r, 200)); await import(${JSON.stringify(pathToFileURL(entry).href)})`], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const exited = once(child, 'exit')
  try {
    let connected = false
    const ready = waitForHost(child).then(value => { connected = true; return value })
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(connected, false)
    const health = await ready
    assert.equal(health.pid, child.pid)
    assert.equal(health.service, 'amp-host')
  } finally { child.kill(); await exited }
}).catch((error: unknown) => { throw error })

test('startup failure rejects promptly', async () => {
  const child = spawn(process.execPath, ['-e', 'process.exit(1)'], { stdio: ['ignore', 'pipe', 'pipe'] })
  await assert.rejects(waitForHost(child), /exit/)
}).catch((error: unknown) => { throw error })
