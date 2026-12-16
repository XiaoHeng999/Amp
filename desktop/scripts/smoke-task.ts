import { acceptInParallel, checkAfterRestart } from './conversation-cases'
import { selectWorkspace } from './select-workspace'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

async function main(): Promise<void> {
  const executable = process.argv[2]
  const reportPath = process.argv[3]
  if (!executable || !reportPath) throw new Error('Usage: smoke-task <executable> <report.json>')
  const dir = await mkdtemp(path.join(tmpdir(), 'amp-task-smoke-'))
  const workspace = await mkdtemp(path.join(homedir(), '.amp-task-smoke-'))
  const profile = path.join(dir, 'profile')
  const report: Record<string, unknown> = { executable, passed: false }
  try {
    const args = [`--user-data-dir=${profile}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
    const first = await _electron.launch({ executablePath: path.resolve(executable), args, timeout: 30000 })
    let taskId = ''
    let conversationId = ''
    let eventText = ''
    try {
      const page = await first.firstWindow()
      await page.getByRole('status').filter({ hasText: 'Host 已连接' }).waitFor({ timeout: 20000 })
      await selectWorkspace(first,page,workspace)
      conversationId = await acceptInParallel(page,workspace)
      await page.getByLabel('目标').fill('打包重启恢复验收')
      await page.getByRole('button', { name: '创建任务' }).click()
      taskId = await page.locator('code').textContent({ timeout: 10000 }) ?? ''
      const event = page.getByText('最新事件 #1：', { exact: false })
      await event.waitFor({ timeout: 10000 })
      eventText = await event.innerText()
    } finally { await first.close() }
    const second = await _electron.launch({ executablePath: path.resolve(executable), args, timeout: 30000 })
    try {
      const page = await second.firstWindow()
      await page.getByRole('status').filter({ hasText: 'Host 已连接' }).waitFor({ timeout: 20000 })
      assert.equal(await page.locator('code').textContent({ timeout: 10000 }) ?? '', taskId)
      await page.getByText(eventText).waitFor({ timeout: 10000 })
      await checkAfterRestart(page,workspace,conversationId)
      report.conversationRestored = true
    } finally { await second.close() }
    // A pre-registration profile has a recent path but no main-process grant.
    await rm(path.join(profile,'last-workspace.json'))
    const upgrade = await _electron.launch({ executablePath:path.resolve(executable), args, timeout:30000 })
    try {
      const page = await upgrade.firstWindow()
      await page.getByText('请重新确认工作区').waitFor()
      await assert.rejects(page.evaluate(folder => window.amp.listTasks(folder),workspace),/确认目录访问权限/)
      await assert.rejects(page.evaluate(folder => window.amp.conversation(folder,{version:1,command:'conversation.list'}),workspace),/确认目录访问权限/)
      await selectWorkspace(upgrade,page,workspace,'重新选择目录')
      await page.getByText(eventText).waitFor({timeout:10000})
      report.reauthorized = true
    } finally { await upgrade.close() }
    const db = new DatabaseSync(path.join(profile, 'amp.sqlite'))
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE id = ?').get(taskId)?.count, 1)
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM task_events WHERE task_id = ?').get(taskId)?.count, 1)
      report.taskId = taskId
      report.event = eventText
      report.passed = true
    } finally { db.close() }
  } finally {
    await writeFile(path.resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`)
    await rm(dir, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
  console.log(`Task smoke passed: ${path.resolve(reportPath)}`)
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
