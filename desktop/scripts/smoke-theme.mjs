import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const out = process.env.AMP_EVAL_EVIDENCE
if (!out) throw new Error('Set AMP_EVAL_EVIDENCE')
const profile = mkdtempSync(join(tmpdir(),'amp-theme-'))
const workspace = mkdtempSync(join(homedir(),'.amp-theme-'))
let app
const report = { passed:false, samples:[] }
try {
  const env = {...process.env}
  delete env.AMP_DESKTOP_LIVE
  delete env.DEEPSEEK_API_KEY
  app = await _electron.launch({ executablePath:resolve('desktop/release/linux-unpacked/amp-desktop'),
    args:['--user-data-dir='+profile,'--no-sandbox'], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1366,850))
  const media = colorScheme => page.emulateMedia({colorScheme,reducedMotion:'reduce'})
  const expectTheme = value => page.locator('html[data-theme='+value+']').waitFor()
  writeFileSync(join(workspace,'schedule.txt'),'春季工作坊 · 14:00 开场')
  await page.evaluate(async ([root,content]) => {
    const {taskId} = await window.amp.createTask(root,'fixture:write:schedule.txt:'+content,crypto.randomUUID())
    localStorage.setItem('amp.recentTaskId',taskId)
    await window.amp.sendCommand(root,'task.start',{taskId})
  },[workspace,Buffer.from('春季工作坊 · 14:30 开场').toString('base64')])
  await page.reload()
  await page.locator('.proposal .primary:enabled').waitFor()
  for (const value of ['dark','light']) {
    await media(value)
    await expectTheme(value)
  }
  const goal = page.getByLabel('目标',{exact:true})
  await goal.fill('整理下一场工作坊的议程')
  for (const theme of ['light','dark']) {
    await page.locator('.settings summary').click()
    await page.getByLabel('界面主题').selectOption(theme)
    await page.keyboard.press('Escape')
    await media(theme === 'dark' ? 'light' : 'dark')
    await expectTheme(theme)
    for (const mode of ['助手','工作台','创作室']) {
      await page.getByRole('button',{name:mode,exact:true}).click()
      await page.locator('.proposal .primary').click({trial:true})
      assert.equal(await goal.inputValue(),'整理下一场工作坊的议程')
      await page.mouse.move(1,1)
      await page.screenshot({path:join(out,theme+'-'+mode+'.png')})
      await page.locator('.proposal .danger').focus()
      await page.keyboard.press('Tab')
      const sample = await page.evaluate(() => {
        const ctx = document.createElement('canvas').getContext('2d',{willReadFrequently:true})
        const pixel = color => {
          ctx.clearRect(0,0,1,1)
          ctx.fillStyle = color
          ctx.fillRect(0,0,1,1)
          return [...ctx.getImageData(0,0,1,1).data]
        }
        const luminance = color => {
          const [r,g,b] = pixel(color).map(v => v/255).map(c => c<=0.04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
          return .2126*r+.7152*g+.0722*b
        }
        const ratio = (fg,node) => {
          while (!pixel(getComputedStyle(node).backgroundColor)[3]) node=node.parentElement
          const a=luminance(fg)+.05, b=luminance(getComputedStyle(node).backgroundColor)+.05
          return Math.max(a,b)/Math.min(a,b)
        }
        const selector = 'h1,.proposal button,.proposal small,.pill.waiting,.comparison pre,.switch button,.tasks button[aria-pressed=true],.host,.new-task button'
        const ratios = [...document.querySelectorAll(selector)].filter(n=>n.offsetWidth).map(n=>ratio(getComputedStyle(n).color,n))
        const active = document.querySelector('.proposal .primary:focus-visible')
        const style = getComputedStyle(active)
        return {min:Math.min(...ratios),count:ratios.length,focus:style.outlineStyle==='none'?0:ratio(style.outlineColor,active.parentElement),
          background:pixel(getComputedStyle(document.body).backgroundColor)}
      })
      report.samples.push({theme,mode,...sample})
      assert.deepEqual(sample.background,[...Array(3).fill(theme==='dark'?0:255),255])
      assert.ok(sample.count>=12 && sample.min>=4.5 && sample.focus>=3,JSON.stringify(sample))
    }
  }
  await page.reload()
  await expectTheme('dark')
  // Interrupt a write before dispatch and also interrupt its verification read.
  const approve = page.locator('.proposal .primary:enabled')
  await approve.waitFor()
  await app.evaluate(() => {
    const request = globalThis.fetch
    globalThis.commands = 0
    globalThis.fetch = async (...args) => {
      const url = String(args[0])
      if (url.endsWith('/commands')) {
        globalThis.commands++
        globalThis.offline = true
        throw Error('发送中断')
      }
      if (globalThis.offline && /\/tasks\/[^/]+$/.test(url)) throw Error('状态读取中断')
      return request(...args)
    }
    globalThis.restore = () => { globalThis.fetch = request }
  })
  await approve.evaluate(button => { button.click(); button.click() })
  const verify = page.getByRole('button',{name:'重新核实状态'})
  await verify.waitFor()
  assert.ok(await page.locator('.proposal .primary').isDisabled())
  await app.evaluate(() => globalThis.restore())
  await verify.click()
  await approve.waitFor()
  assert.equal(await app.evaluate(() => globalThis.commands),1)
  assert.equal(readFileSync(join(workspace,"schedule.txt"),"utf8"),"春季工作坊 · 14:00 开场")
  report.recovered=true
  // Place a multibyte character across the first base64 chunk boundary.
  const original = 'a\n'.repeat(24575)+'📝'+ '变更\n'.repeat(1000)+'尾行'
  writeFileSync(join(workspace,'long.txt'),original)
  await goal.fill('fixture:write:long.txt:bmV3')
  await page.getByRole('button',{name:'创建任务'}).click()
  await page.getByRole('button',{name:'开始任务'}).click()
  const expand = page.getByRole('button',{name:'加载完整提案后审阅'})
  await expand.waitFor()
  assert.ok(await page.locator('.proposal .primary').isDisabled())
  await expand.click()
  await approve.waitFor()
  const pre = page.locator('.comparison pre').first()
  assert.equal(await pre.textContent(),'− '+original.replaceAll('\n','\n− ')+'\n')
  assert.equal(await pre.locator('*').count(),0)
  report.longLines=25576
  for (const width of [900,800,640,420]) {
    await app.evaluate(({BrowserWindow},w) => BrowserWindow.getAllWindows()[0].setContentSize(w,720),width)
    await page.waitForFunction(w => innerWidth===w,width)
    for (const control of await page.locator(".bar button:visible,.bar summary:visible").all()) {
      await control.click({trial:true})
      const box = await control.boundingBox()
      assert.ok(box.y >= 0 && box.y + box.height <= 60)
    }
  }
  report.passed=true
} finally {
  writeFileSync(join(out,'theme.json'),JSON.stringify(report,null,2))
  await app?.close()
  for (const dir of [profile,workspace]) rmSync(dir,{recursive:true,force:true})
}
