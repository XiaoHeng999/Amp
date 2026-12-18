import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { observeCuaWindow, captureCuaResult, getCuaObservation } from '../src/domains/cua/cua-observations.js'
import { CuaWindow } from '../src/domains/cua/cua-workflow.js'

// Only these two temporary windows receive focus. Never type into a user's application.
const fixture = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$a=New-Object System.Windows.Forms.Form
$b=New-Object System.Windows.Forms.Form
$a.Text=$env:AMP_TITLE
$b.Text=$a.Text+' Other'
$x=New-Object System.Windows.Forms.TextBox
$y=New-Object System.Windows.Forms.TextBox
$x.Width=260
$a.Controls.Add($x)
$b.Controls.Add($y)
$x.add_TextChanged({[IO.File]::WriteAllText($env:AMP_FIXTURE+'\text',$x.Text)})
$y.add_TextChanged({[IO.File]::WriteAllText($env:AMP_FIXTURE+'\other',$y.Text)})
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=75
$timer.add_Tick({
  $file=$env:AMP_FIXTURE+'\command'
  if([IO.File]::Exists($file)){
    $cmd=[IO.File]::ReadAllText($file)
    [IO.File]::Delete($file)
    if($cmd -eq 'other'){$b.Show(); $b.Activate(); $y.Focus()}
    if($cmd -eq 'readonly'){$a.Activate(); $x.Focus(); $x.ReadOnly=$true}
    if($cmd -eq 'password'){$a.Activate(); $x.Focus(); $x.ReadOnly=$false; $x.PasswordChar='*'}
    if($cmd -eq 'duplicate'){$b.Text=$a.Text}
    [IO.File]::WriteAllText($env:AMP_FIXTURE+'\'+$cmd+'.ready','1')
  }
})
$a.add_Shown({$a.Show(); $a.Activate(); $x.Focus(); [IO.File]::WriteAllText($env:AMP_FIXTURE+'\ready','1')})
$timer.Start()
[System.Windows.Forms.Application]::Run($a)
`

await test('Windows bound edit, screenshot, cancellation, lost focus and protected input', {
  skip: process.platform !== 'win32' || process.env.AMP_TEST_WINDOWS_CUA !== '1',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-cua-'))
  const db = openDatabase(dir)
  const title = 'Amp-' + randomUUID()
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const child = spawn(shell, ['-NoProfile','-STA','-Command',fixture], {
    env:{...process.env, AMP_TITLE:title, AMP_FIXTURE:dir}, windowsHide:false, stdio:'ignore',
  })
  const exit = once(child,'exit')
  async function wait(file:string) {
    for(let i=0;i<100&&!existsSync(join(dir,file));i++) await delay(70)
    assert.ok(existsSync(join(dir,file)),file)
  }
  async function command(cmd:string) {
    writeFileSync(join(dir,'command'),cmd)
    await wait(cmd+'.ready')
  }
  try {
    await wait('ready')
    const cua=new CuaWindow()
    assert.equal(cua.bind(title).title,title)
    cua.focusBoundWindow()
    assert.throws(()=>cua.typeText('denied',false),/CUA_INPUT_NOT_AUTHORIZED/)
    const {taskId}=createTask(db,dir,'window','Windows desktop')
    const {runId}=startRun(db,dir,taskId,'fixture')
    const {before}=observeCuaWindow(db,runId,cua)
    assert.equal(before.subarray(1,4).toString(),'PNG')
    let n=0
    const text='Amp 中文 $5'
    assert.deepEqual(cua.runSequence([text,'cancelled'],true,()=>++n>1),[text])
    await wait('text')
    assert.equal(readFileSync(join(dir,'text'),'utf8'),text)
    const {after}=captureCuaResult(db,runId,cua)
    assert.ok(after)
    assert.notDeepEqual(after,before)
    const saved=getCuaObservation(db,runId)
    assert.deepEqual(saved?.before,before)
    assert.deepEqual(saved?.after,after)
    await command('other')
    assert.throws(()=>cua.typeText('wrong',true),/CUA_WINDOW_LOST_FOCUS/)
    assert.ok(cua.isPaused())
    assert.throws(()=>cua.capture(),/CUA_WINDOW_LOST_FOCUS/)
    assert.ok(!existsSync(join(dir,'other')))
    await command('readonly')
    cua.focusBoundWindow()
    assert.throws(()=>cua.typeText('protected',true),/CUA_INPUT_PROTECTED/)
    await command('password')
    cua.focusBoundWindow()
    assert.throws(()=>cua.typeText('protected',true),/CUA_INPUT_PROTECTED/)
    assert.equal(readFileSync(join(dir,'text'),'utf8'),text)
    await command('duplicate')
    assert.throws(()=>cua.bind(title),/WINDOW_AMBIGUOUS/)
    assert.throws(()=>cua.getBinding(),/WINDOW_NOT_BOUND/)
  } finally {
    db.close()
    child.kill()
    await exit
    rmSync(dir,{recursive:true,force:true,maxRetries:5})
  }
})
