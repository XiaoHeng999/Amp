// Exercise task creation, cancellation and switching projects without a model.
import { _electron } from 'playwright-core'
import { mkdtempSync, rmSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { executablePath, profileArgs } from './packaged.mjs'

const profile = mkdtempSync(join(tmpdir(), 'amp-nav-'))
const project = () => realpathSync.native(mkdtempSync(join(process.env.AMP_TEST_WORKSPACE_PARENT || tmpdir(), '项目 A 空格-')))
const a = project(), b = project()
const env = { ...process.env }
delete env.DEEPSEEK_API_KEY
delete env.AMP_DESKTOP_LIVE
let app
try {
  app = await _electron.launch({ executablePath, args: profileArgs(profile), env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  await page.getByText('Host 已连接').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await selectWorkspace(app, page, a)
  const input = page.getByLabel('目标', {exact:true})
  const search = page.getByLabel('搜索任务')
  await input.fill('   \n')
  assert.ok(await button('创建任务').isDisabled())
  await input.fill('周报 Alpha')
  await button('创建任务').click()
  await button('开始任务').click()
  await page.getByLabel('回复', {exact:true}).waitFor()
  await button('取消任务').click()
  await page.locator('main').getByText('已取消', {exact:true}).waitFor()
  console.log('PASS blank validation and cancellation')
  await search.fill('alpha')
  await page.locator('.tasks button').waitFor()
  await search.fill('无此结果')
  await page.locator('.tasks button').waitFor({state:'hidden'})
  await page.getByText('未找到匹配的任务').waitFor()
  await button('清除搜索').click()
  assert.equal(await search.inputValue(), '')
  await page.locator('.tasks button').waitFor()
  await search.fill('alpha')
  await input.fill('独立草稿 A')
  await selectWorkspace(app, page, b, '选择工作区')
  assert.equal(await button('打开对话').count(), 1)
  assert.equal(await input.inputValue(), '')
  assert.equal(await search.inputValue(), '')
  assert.equal(await page.locator('.tasks button').count(), 0)
  await input.fill('独立草稿 B')
  await selectWorkspace(app, page, a, '选择工作区')
  assert.equal(await button('打开对话').count(), 1)
  await page.locator('.tasks button').waitFor()
  assert.equal(await input.inputValue(), '独立草稿 A')
  await selectWorkspace(app, page, b, '选择工作区')
  assert.equal(await button('打开对话').count(), 1)
  assert.equal(await input.inputValue(), '独立草稿 B')
  assert.deepEqual(errors, [])
  console.log('PASS search, task isolation, A-B-A-B draft recovery', a, b)
  if (process.env.AMP_EVAL_EVIDENCE) writeFileSync(join(process.env.AMP_EVAL_EVIDENCE, 'task-navigation.json'), JSON.stringify({passed:true,errors}))
} finally {
  await app?.close()
  for (const dir of [a,b,profile]) rmSync(dir, {recursive:true, force:true, maxRetries:5})
}
