// Run from desktop after building Host and Desktop. No model task is started.
import { _electron } from 'playwright-core'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'amp-roots-ui-')))
const workspace = join(root,'project')
mkdirSync(join(workspace, 'src/sub'), {recursive:true})
const server = await preview({preview:{host:'127.0.0.1',port:0}})
let app
try {
  app = await _electron.launch({ args:['.',...profileArgs(join(root,'profile'))], env:{
    ...process.env, AMP_DEV_PORT:String(server.httpServer.address().port),
    AMP_DESKTOP_LIVE:'deepseek', DEEPSEEK_API_KEY:'offline-test',
  } })
  const page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  await page.evaluate(async workspace=>{
    const send = fields => window.amp.conversation(workspace,{version:1,...fields})
    const {conversation:c}=await send({command:'conversation.create',requestId:'create',title:'目录测试'})
    await send({command:'turn.submit',requestId:'plan',conversationId:c.id,branchId:c.branchId,
      revision:c.revision,expectedHead:c.headMessageId,intent:'plan',parts:[{kind:'text',text:'计划'}],
      steps:[{goal:'核对配置',target:'report.md',after:0},{goal:'独立任务',target:'summary.md',after:0}]})
  },workspace)
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('打开对话').click()
  await button('编辑新版本').click()
  async function add() {
    await button('选择只读目录 1').click()
    const grant=button('授权当前目录只读')
    assert.ok(await grant.isDisabled())
    await button('src').click()
    await grant.click()
  }
  await add()
  await button('移除只读目录 src').click()
  await add()
  await button('保存计划版本').click()
  const roots = page.locator('.work-plan li .plan-roots')
  await roots.first().waitFor()
  await page.reload()
  await button('打开对话').click()
  await roots.first().waitFor()
  assert.equal(await roots.count(),1)
  assert.equal(await roots.innerText(),'只读目录（含子目录） src')
  await page.getByLabel('选择步骤 1').check()
  await button('确认创建所选任务').click()
  await button('启动此任务').waitFor()
  assert.match(await page.locator('.work-goal').innerText(),/只读目录.*\["src"\]/)
  console.log('PASS directory grant, removal, persistence, isolation and launch summary')
} finally {
  await app?.close()
  await server.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
