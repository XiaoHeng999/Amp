import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

async function main(): Promise<void> {
  const executable = process.argv[2]
  const reportPath = process.argv[3]
  if (!executable || !reportPath) throw new Error('Usage: smoke-workbench-cases <executable> <report.json>')
  const dir = await mkdtemp(path.join(tmpdir(), 'amp-workbench-cases-'))
  const workspace = await mkdtemp(path.join(homedir(), '.amp-workbench-cases-'))
  const report: Record<string, unknown> = { executable, passed: false }
  try {
    const app = await _electron.launch({ executablePath: path.resolve(executable), args: [`--user-data-dir=${path.join(dir, 'profile')}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], timeout: 30000 })
    const evidence = process.env.AMP_EVAL_EVIDENCE
    const errors: string[] = []
    try {
      const page = await app.firstWindow()
      if (evidence) {
        await app.context().tracing.start({ screenshots: true, snapshots: true })
        page.on('pageerror', error => errors.push(error.message))
        page.on('console', message => {
          if (message.type() === 'error') errors.push(message.text())
        })
      }
      await page.getByRole('status').filter({ hasText: 'Host 已连接' }).waitFor({ timeout: 20000 })
      await page.evaluate(value => { localStorage.setItem('amp.workspace', value) }, workspace)
      await page.reload()
      await page.getByText(`工作区：${workspace}`).waitFor()
      const createAndStart = async (target: string, bytes: string): Promise<void> => {
        await page.getByLabel('目标').fill(`fixture:write:${target}:${Buffer.from(bytes).toString('base64')}`)
        await page.getByRole('button', { name: '创建任务' }).click()
        await page.getByRole('button', { name: '开始任务' }).click()
        await page.getByRole('button', { name: '批准' }).waitFor({ timeout: 15000 })
      }
      await writeFile(path.join(workspace, 'reject.txt'), 'original')
      await createAndStart('reject.txt', 'proposal')
      if (evidence) {
        const modes = ['助手', '工作台', '创作室'] as const
        const modeButton = (name: string) => page.getByRole('button', { name, exact:true })
        const draft = page.getByLabel('目标',{exact:true})
        await draft.fill('保留这份草稿')
        const taskId = await page.locator('code').textContent()
        if (!taskId) throw new Error('Missing task')
        const before = await page.evaluate(({workspace, taskId}) => window.amp.getTask(workspace,taskId), {workspace,taskId})
        for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [2560, 1440]] as const) {
          await app.evaluate(({ BrowserWindow }, size) => {
            BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height)
          }, { width, height })
          await page.waitForFunction(w => window.innerWidth === w, width, { timeout: 5000 })
          for (const [i,name] of modes.entries()) {
            await modeButton(name).click()
            const decision = page.getByRole('button', { name: '批准' })
            await decision.click({ trial: true })
            assert.equal(await decision.count(),1)
            await page.screenshot({ path: path.join(evidence, 'approval-' + width + (i ? '-' + i : '') + '.png') })
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
          }
        }
        const samples = await page.evaluate(async () => {
          const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.switch button'))
          const times: number[] = []
          for (let i=0;i<30;i++) {
            const start = performance.now()
            const button = buttons[i%3]
            if (!button) throw new Error('Missing mode')
            button.click()
            await new Promise(requestAnimationFrame)
            if (button.getAttribute('aria-pressed') !== 'true') throw new Error('Mode not applied')
            times.push(performance.now()-start)
          }
          return times.sort((a,b) => a-b)
        })
        report.switchMs = { count:samples.length, p50:samples[14], p95:samples[28], max:samples[29] }
        await page.keyboard.press('Control+1')
        await page.locator('[data-mode=assistant]').waitFor()
        assert.equal(await draft.inputValue(),'保留这份草稿')
        assert.deepEqual(await page.evaluate(({workspace,taskId}) => window.amp.getTask(workspace,taskId), {workspace,taskId}),before)
        assert.equal(await readFile(path.join(workspace,'reject.txt'),'utf8'),'original')
        report.layouts = 12
        await page.locator('.settings summary').click()
        await page.getByLabel('界面主题').selectOption('dark')
        await page.getByLabel('收起侧栏').check()
        await page.keyboard.press('Escape')
        await page.getByRole('button', {name:'任务导航'}).click()
        await page.keyboard.press('Escape')
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '任务导航')
        await page.reload()
        await page.locator('html[data-theme=dark] [data-mode=assistant][data-compact=true]').waitFor()
        await page.locator('.settings summary').click()
        await page.getByRole('button',{name:'重置当前布局'}).click()
        await page.getByLabel('界面主题').selectOption('system')
        await page.keyboard.press('Escape')
        report.preferencesRestored = true
      }
      await page.getByRole('button', { name: '拒绝' }).click()
      await page.getByText('处理结果：user_rejected').waitFor({ timeout: 15000 })
      assert.equal(await readFile(path.join(workspace, 'reject.txt'), 'utf8'), 'original')
      report.reject = 'file unchanged'

      await writeFile(path.join(workspace, 'conflict.txt'), 'original')
      await createAndStart('conflict.txt', 'proposal')
      await writeFile(path.join(workspace, 'conflict.txt'), 'manual')
      await page.getByRole('button', { name: '批准' }).click()
      await page.getByText('处理结果：preflight_conflict').waitFor({ timeout: 15000 })
      assert.equal(await readFile(path.join(workspace, 'conflict.txt'), 'utf8'), 'manual')
      report.conflict = 'manual edit retained'

      await createAndStart('versions.txt', 'version one')
      await page.getByRole('button', { name: '批准' }).click()
      await page.getByRole('button', { name: /版本 1 · versions.txt/ }).waitFor({ timeout: 15000 })
      await page.getByRole('button', { name: '再次运行' }).click()
      await page.getByRole('button', { name: '批准' }).waitFor({ timeout: 15000 })
      await page.getByRole('button', { name: /版本 1 · versions.txt/ }).click()
      await page.getByText('成果 ID：', { exact: false }).waitFor()
      assert.equal(await page.getByRole('button', { name: '批准' }).count(), 0)
      await page.getByRole('button', { name: '返回待审批提案' }).click()
      await page.getByRole('button', { name: '批准' }).evaluate(button => {
        if (!(button instanceof HTMLButtonElement)) throw new Error('Missing decision')
        button.click()
        button.click()
      })
      await page.getByRole('button', { name: /版本 2 · versions.txt/ }).waitFor({ timeout: 15000 })
      await page.getByRole('button', { name: /版本 1 · versions.txt/ }).click()
      await page.getByText('成果 ID：', { exact: false }).waitFor()
      await page.getByRole('button', { name: /版本 2 · versions.txt/ }).click()
      await page.getByText('成果 ID：', { exact: false }).waitFor()
      const id = await page.locator('code').textContent()
      if (!id) throw new Error('Missing task ID')
      const versions = await page.evaluate(({workspace,id}) => window.amp.listArtifacts(workspace,id),{workspace,id})
      assert.equal(versions.length,2)
      const current = versions.find(item => item.version === 2)
      assert.ok(current)
      assert.equal(await page.evaluate(({workspace,actionId}) => window.amp.getAction(workspace,actionId).then(a => a?.attemptCount), {workspace,actionId:current.actionId}),1)
      report.versions = 2
      report.historyProtected = true
      assert.deepEqual(errors,[])
      report.passed = true
    } finally {
      try {
        if (evidence) {
          report.errors = errors
          await app.windows()[0]?.screenshot({ path: path.join(evidence, report.passed ? 'versions.png' : 'failure.png'), timeout: 3000 }).catch(() => undefined)
          await app.context().tracing.stop({ path: path.join(evidence, 'trace.zip') })
        }
      } finally { await app.close() }
    }
  } finally {
    await writeFile(path.resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`)
    await rm(dir, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
  console.log(`Workbench cases passed: ${path.resolve(reportPath)}`)
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
