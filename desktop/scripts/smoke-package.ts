import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir, release } from 'node:os'
import path from 'node:path'
import type { AmpBridge } from '../shared/host-status'

async function main(): Promise<void> {
  const executable = process.argv[2]
  const output = process.argv[3]
  if (!executable || !output) throw new Error('Usage: npm run smoke:package -- <absolute executable> <report.json>')
  const cwd = await mkdtemp(path.join(tmpdir(), 'amp-package-smoke-'))
  const report: Record<string, unknown> = {
    timestamp: new Date().toISOString(), platform: process.platform, osRelease: release(),
    executable: path.resolve(executable), cwd,
    buildCommand: process.platform === 'win32' ? 'npm run pack:win' : 'npm run pack:linux',
    passed: false,
  }
  const app = await _electron.launch({
    executablePath: path.resolve(executable), cwd,
    args: [`--user-data-dir=${path.join(cwd, 'profile')}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    timeout: 30000,
  })
  let closed = false
  let hostPid: number | undefined
  try {
    const runtime = await app.evaluate(({ app }) => ({ isPackaged: app.isPackaged, dataDir: app.getPath('userData'), versions: process.versions }))
    report.runtime = runtime
    assert.equal(runtime.isPackaged, true)
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.getByRole('status').filter({ hasText: 'Host 已连接' }).waitFor({ timeout: 20000 })
    const status = await page.evaluate(async () => {
      const bridge: AmpBridge = window.amp
      return bridge.getHostStatus()
    })
    assert.equal(status.state, 'ready')
    if (status.state !== 'ready') throw new Error('Host did not become ready')
    hostPid = status.health.pid
    report.health = await (await fetch(`${status.health.url}/health`)).json()
    assert.deepEqual(report.health, { service: 'amp-host', version: status.health.version, piVersion: status.health.piVersion, pid: status.health.pid })
    report.status = status
    assert.deepEqual(errors, [])
    const data = await app.evaluate(({ app }) => app.getPath('userData'))
    assert.equal(path.resolve(data), path.join(cwd, 'profile'))
    await app.close()
    closed = true
    assert.throws(() => process.kill(status.health.pid, 0))
    await assert.rejects(fetch(`${status.health.url}/health`))
    report.hostAbsentAfterQuit = true
    report.rendererErrors = errors
    report.passed = true
  } catch (error: unknown) {
    report.error = String(error)
    throw error
  } finally {
    if (!closed) await app.close()
    if (hostPid !== undefined) {
      try { process.kill(hostPid, 0); report.hostAbsentAfterQuit = false }
      catch { report.hostAbsentAfterQuit = true }
    }
    await mkdir(path.dirname(path.resolve(output)), { recursive: true })
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`)
    await rm(cwd, { recursive: true, force: true })
  }
  console.log(`Package acceptance passed: ${path.resolve(output)}`)
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
