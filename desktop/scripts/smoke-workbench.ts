import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

async function main(): Promise<void> {
  const executable = process.argv[2]
  const reportPath = process.argv[3]
  const fault = process.argv[4] === '--fault'
  if (!executable || !reportPath) throw new Error('Usage: smoke-workbench <executable> <report.json>')
  const dir = await mkdtemp(path.join(tmpdir(), 'amp-workbench-'))
  const workspace = await mkdtemp(path.join(homedir(), '.amp-workbench-'))
  const profile = path.join(dir, 'profile')
  const args = [`--user-data-dir=${profile}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
  const report: Record<string, unknown> = { executable, mode: fault ? 'write-fault-recovery' : 'pending-approval-restart', passed: false }
  let taskId = ''
  let actionId = ''
  try {
    const first = await _electron.launch({ executablePath: path.resolve(executable), args, env: { ...process.env, ...(fault ? { AMP_ENABLE_TEST_FAULTS: '1' } : {}) }, timeout: 30000 })
    try {
      const page = await first.firstWindow()
      await page.getByRole('status').filter({ hasText: 'Host 已连接' }).waitFor({ timeout: 20000 })
      await page.evaluate(value => { localStorage.setItem('amp.workspace', value) }, workspace)
      await page.reload()
      await page.getByText(`工作区：${workspace}`).waitFor()
      await page.getByLabel('目标').fill(`fixture:write:result.txt:${Buffer.from('approved').toString('base64')}`)
      await page.getByRole('button', { name: '创建任务' }).click()
      taskId = await page.locator('code').first().textContent() ?? ''
      await page.getByRole('button', { name: '开始任务' }).click()
      await page.getByRole('button', { name: '批准' }).waitFor({ timeout: 15000 })
      const db = new DatabaseSync(path.join(profile, 'amp.sqlite'))
      try { actionId = String(db.prepare('SELECT id FROM actions WHERE task_id = ?').get(taskId)?.id) }
      finally { db.close() }
      assert.match(actionId, /^[0-9a-f-]{36}$/)
      if (fault) {
        const faultDb = new DatabaseSync(path.join(profile, 'amp.sqlite'))
        try { faultDb.prepare('INSERT INTO fault_actions (action_id) VALUES (?)').run(actionId) }
        finally { faultDb.close() }
        await page.getByRole('button', { name: '批准' }).click()
        await page.getByRole('status').filter({ hasText: 'Host 连接失败' }).waitFor({ timeout: 15000 })
        assert.equal(await readFile(path.join(workspace, 'result.txt'), 'utf8'), 'approved')
      }
    } finally { await first.close() }
    if (!fault) assert.equal(await readFile(path.join(workspace, 'result.txt')).then(() => true).catch(() => false), false)
    const second = await _electron.launch({ executablePath: path.resolve(executable), args, timeout: 30000 })
    try {
      const page = await second.firstWindow()
      await page.getByRole('status').filter({ hasText: 'Host 已连接' }).waitFor({ timeout: 20000 })
      if (!fault) {
        await page.getByRole('button', { name: '批准' }).waitFor({ timeout: 15000 })
        await page.getByRole('button', { name: '批准' }).click()
      }
      await page.getByRole('button', { name: /版本 1 · result.txt/ }).waitFor({ timeout: 15000 })
      await page.getByRole('button', { name: /版本 1 · result.txt/ }).click()
      await page.getByText(`成果 ID：`, { exact: false }).waitFor()
      assert.equal(await readFile(path.join(workspace, 'result.txt'), 'utf8'), 'approved')
    } finally { await second.close() }
    const db = new DatabaseSync(path.join(profile, 'amp.sqlite'))
    try {
      const artifact = db.prepare('SELECT * FROM artifacts WHERE action_id = ?').get(actionId)
      assert.equal(artifact?.task_id, taskId)
      assert.equal(artifact?.version, 1)
      assert.equal(db.prepare('SELECT attempt_count FROM actions WHERE id = ?').get(actionId)?.attempt_count, 1)
      report.taskId = taskId
      report.actionId = actionId
      report.artifactId = artifact?.id
      report.passed = true
    } finally { db.close() }
  } finally {
    await writeFile(path.resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`)
    await rm(dir, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
  console.log(`Workbench acceptance passed: ${path.resolve(reportPath)}`)
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
