import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { CuaWindow } from '../src/tasks/cua-workflow.js'

const xdotool = join(process.cwd(), '..', '.tools/cua/usr/bin/xdotool')
const libraryPath = join(process.cwd(), '..', '.tools/cua/usr/lib/x86_64-linux-gnu')
const pause = async (ms: number): Promise<void> => { await new Promise<void>(resolve => { setTimeout(resolve, ms) }) }

async function fixture(): Promise<{ display: string; desktop: ChildProcess; window: ChildProcess; close: () => void }> {
  const display = `:${100 + process.pid % 500}`
  const desktop = spawn('Xvfb', [display, '-screen', '0', '800x600x24', '-nolisten', 'tcp'], { stdio: 'ignore' })
  await pause(200)
  const window = spawn('python3', ['-u', '-c', "import tkinter as tk; root=tk.Tk(); root.title('Amp CUA Fixture'); entry=tk.Entry(root); entry.pack(); root.mainloop()"], { env: { ...process.env, DISPLAY: display }, stdio: 'ignore' })
  await pause(300)
  return { display, desktop, window, close: () => { window.kill(); desktop.kill() } }
}

await test('08.14 binds the user selected test window', { skip: !existsSync(xdotool) }, async () => {
  const sample = await fixture()
  try {
    const cua = new CuaWindow({ display: sample.display, xdotool, libraryPath })
    const binding = cua.bind('Amp CUA Fixture')
    assert.equal(binding.title, 'Amp CUA Fixture')
    assert.match(binding.id, /^\d+$/)
    assert.equal(spawnSync(xdotool, ['getwindowname', binding.id], { encoding: 'utf8', env: { ...process.env, DISPLAY: sample.display, LD_LIBRARY_PATH: libraryPath } }).stdout.trim(), binding.title)
  } finally { sample.close() }
})
