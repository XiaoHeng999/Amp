// Deterministic history for layout, selection and clipboard checks. No model credentials.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../host/dist/src/storage/database.js'
import { getConversation } from '../../host/dist/src/conversations/store.js'
import { writeConversation } from '../../host/dist/src/conversations/commands.js'
import { startAnswer,finishAnswer } from '../../host/dist/src/conversations/stream.js'

const root=mkdtempSync(join(tmpdir(),'amp-reader-'))
const workspace=realpathSync.native(mkdtempSync(join(process.env.AMP_TEST_WORKSPACE_PARENT || tmpdir(),'Amp 会话-')))
const db=openDatabase(root)
let app
try {
  const {conversation}=writeConversation(db,workspace,{version:1,command:'conversation.create',requestId:'first',title:'阅读记录'})
  const source='const a = 1\r\n\r\nconst b = 2\r\n'
  for (let i=0;i<53;i++) {
    const c=getConversation(db,workspace,conversation.id)
    const {accepted}=writeConversation(db,workspace,{version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,
      expectedHead:c.headMessageId,revision:c.revision,requestId:'q'+i,intent:'chat',parts:[{kind:'text',text:i?'问题 '+i:'定位很早的消息'}]})
    const text=i!==52?'记录 '+i:'|a|b|\n|---|---|\n|1|2|\n\n![未加载](https://example.invalid/image)\n\n<script>window.bad=true</script>\n\n~~~js\r\n'+source+'~~~'
    finishAnswer(db,startAnswer(db,accepted.turnId),{status:'done',outcome:'answered',text})
  }
  const env={...process.env}
  delete env.DEEPSEEK_API_KEY
  delete env.AMP_DESKTOP_LIVE
  app=await _electron.launch({executablePath,args:profileArgs(root),env})
  const page=await app.firstWindow()
  page.setDefaultTimeout(6000)
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  await click('打开对话')
  await page.locator('.chat table').waitFor()
  assert.equal(await page.locator('.chat img,.chat script').count(),0)
  await click('复制代码')
  await page.getByText('已复制',{exact:true}).waitFor()
  assert.equal(await app.evaluate(({clipboard})=>clipboard.readText()),source)
  await click('置顶')
  await page.getByText('已置顶',{exact:true}).waitFor()
  await click('重命名')
  await page.getByLabel('对话标题').fill('历史 A')
  await click('保存')
  await button('历史 A').waitFor()
  const field=page.getByLabel('对话输入')
  await field.fill('草稿 A')
  await field.press('Shift+Enter')
  await field.press('Control+Shift+Enter')
  await click('收起')
  await field.press('Control+Home')
  await field.press('ArrowRight')
  await field.press('Shift+ArrowRight')
  await field.press('Shift+ArrowRight')
  await page.waitForTimeout(150)
  await click('新建对话')
  await page.locator('.chat-empty').waitFor()
  assert.equal(await field.inputValue(),'')
  await field.fill('草稿 B')
  await click('后退')
  await page.locator('.chat table').waitFor()
  assert.equal(await field.inputValue(),'草稿 A\n')
  assert.deepEqual(await field.evaluate(el=>[el.selectionStart,el.selectionEnd]),[1,3])
  await click('前进')
  await page.locator('.chat-empty').waitFor()
  assert.equal(await field.inputValue(),'草稿 B')
  await page.getByLabel('搜索对话').fill('定位很早')
  await click('定位很早的消息')
  await page.locator('.chat-log article:focus').waitFor()
  await click('返回最新 ↓')
  await click('归档')
  await page.locator('.chat-empty').waitFor()
  await click('查看归档')
  await click('恢复 · 历史 A')
  await page.locator('.chat table').waitFor()
  await page.locator('.chat-composer input[type=file]').setInputFiles({name:'说明.txt',mimeType:'text/plain',buffer:Buffer.from('待审阅文本')})
  await click('插入草稿')
  assert.ok((await field.inputValue()).includes('待审阅文本'))
  const contrast={}
  for (const theme of ['light','dark']) {
    await page.emulateMedia({colorScheme:theme,reducedMotion:'reduce'})
    await page.locator('html[data-theme='+theme+']').waitFor()
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,780),theme==='light'?630:1120)
    const sample=await page.evaluate(()=>{
      const context=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      const brightness=color=>{
        context.fillStyle=color
        context.fillRect(0,0,1,1)
        const [r,g,b]=Array.from(context.getImageData(0,0,1,1).data,v=>v/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
        return .2126*r+.7152*g+.0722*b+.05
      }
      const ratio=(fg,bg)=>{
        const a=brightness(fg),b=brightness(bg)
        return Math.max(a,b)/Math.min(a,b)
      }
      const body=document.querySelector('.chat')
      const primary=getComputedStyle(body.querySelector('button.primary'))
      const panel=getComputedStyle(body).backgroundColor
      return {
        text:ratio(getComputedStyle(body).color,panel),
        button:ratio(primary.color,primary.backgroundColor),
        focus:ratio(getComputedStyle(document.documentElement).getPropertyValue('--focus'),panel),
        overflow:body.scrollWidth-body.clientWidth
      }
    })
    console.log(theme,sample)
    contrast[theme]=sample
    assert.ok(sample.text>=4.5 && sample.button>=4.5 && sample.focus>=3 && sample.overflow<=1)
  }
  await page.getByLabel('打开项目时进入对话').check()
  await page.reload()
  await page.locator('.chat table').waitFor()
  assert.ok((await field.inputValue()).includes('待审阅文本'))
  const other=app.waitForEvent('window')
  await app.evaluate(async({BrowserWindow,app})=>{
    const first=BrowserWindow.getAllWindows()[0]
    const second=new BrowserWindow({webPreferences:{preload:app.getAppPath()+'/dist-electron/electron/preload.js',contextIsolation:true,sandbox:true}})
    await second.loadURL(first.webContents.getURL())
  })
  const second=await other
  const otherInput=second.getByLabel('对话输入')
  assert.equal(await otherInput.inputValue({timeout:5000}),'')
  await otherInput.fill('另一个窗口的草稿')
  await second.waitForTimeout(200)
  assert.ok((await field.inputValue()).includes('待审阅文本'))
  await second.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')}})
  await otherInput.fill('仅保留在内存')
  await second.getByText('本机存储不可用',{exact:false}).waitFor({timeout:3000})
  assert.equal(await otherInput.inputValue(),'仅保留在内存')
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls').get().n,0)
  if (process.env.AMP_EVAL_EVIDENCE) writeFileSync(join(process.env.AMP_EVAL_EVIDENCE,'chat-ui.json'),JSON.stringify({passed:true,contrast,messages:106,modelCalls:0},null,2))
  console.log('PASS history paging, search, archives, draft selection, text import, Markdown and clipboard')
} finally {
  await app?.close()
  db.close()
  for (const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
