import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CuaWindow } from '../src/domains/cua/cua-workflow.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { captureCuaResult, getCuaObservation, observeCuaWindow } from '../src/domains/cua/cua-observations.js'

const xdotool = join(process.cwd(), '..', '.tools/cua/usr/bin/xdotool')
const libraryPath = join(process.cwd(), '..', '.tools/cua/usr/lib/x86_64-linux-gnu')
const pause = async (ms: number): Promise<void> => { await new Promise<void>(resolve => { setTimeout(resolve, ms) }) }

async function fixture(outputPath?: string): Promise<{ display: string; desktop: ChildProcess; window: ChildProcess; close: () => void }> {
  const display = `:${100 + process.pid % 500}`
  const desktop = spawn('Xvfb', [display, '-screen', '0', '800x600x24', '-nolisten', 'tcp'], { stdio: 'ignore' })
  await pause(200)
  const script = "import tkinter as tk, sys; from pathlib import Path; root=tk.Tk(); root.title(sys.argv[2]); entry=tk.Entry(root); entry.pack(); entry.bind('<KeyRelease>', lambda e: Path(sys.argv[1]).write_text(entry.get()) if sys.argv[1] != '-' else None); root.after(100, entry.focus_set); root.mainloop()"
  const window = spawn('python3', ['-u', '-c', script, outputPath ?? '-', 'Amp CUA Fixture'], { env: { ...process.env, DISPLAY: display }, stdio: 'ignore' })
  await pause(300)
  return { display, desktop, window, close: () => { window.kill(); desktop.kill() } }
}

await test('08.17 focus change pauses input before the new window receives text', { skip: !existsSync(xdotool) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-cua-focus-'))
  const otherOutput = join(dir, 'other.txt')
  const sample = await fixture()
  const otherScript = "import tkinter as tk, sys; from pathlib import Path; root=tk.Tk(); root.title('Other Window'); entry=tk.Entry(root); entry.pack(); entry.bind('<KeyRelease>', lambda e: Path(sys.argv[1]).write_text(entry.get())); root.after(100, entry.focus_set); root.mainloop()"
  const other = spawn('python3', ['-u', '-c', otherScript, otherOutput], { env: { ...process.env, DISPLAY: sample.display }, stdio: 'ignore' })
  try {
    await pause(300)
    const cua = new CuaWindow({ display: sample.display, xdotool, libraryPath })
    cua.bind('Amp CUA Fixture')
    cua.focusBoundWindow()
    const otherId = spawnSync(xdotool, ['search', '--name', 'Other Window'], { encoding: 'utf8', env: { ...process.env, DISPLAY: sample.display, LD_LIBRARY_PATH: libraryPath } }).stdout.trim()
    spawnSync(xdotool, ['windowfocus', '--sync', otherId], { env: { ...process.env, DISPLAY: sample.display, LD_LIBRARY_PATH: libraryPath } })
    assert.throws(() => cua.typeText('blocked', true), /CUA_WINDOW_LOST_FOCUS/)
    assert.equal(cua.isPaused(), true)
    assert.equal(existsSync(otherOutput), false)
  } finally { other.kill(); sample.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.18 cancellation stops later input actions', { skip: !existsSync(xdotool) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-cua-cancel-'))
  const output = join(dir, 'entry.txt')
  const sample = await fixture(output)
  try {
    const cua = new CuaWindow({ display: sample.display, xdotool, libraryPath })
    cua.bind('Amp CUA Fixture')
    cua.focusBoundWindow()
    let checks = 0
    const result = cua.runSequence(['hello', 'world'], true, () => ++checks > 1)
    assert.deepEqual(result, ['hello'])
    for (let attempt = 0; attempt < 20 && (!existsSync(output) || readFileSync(output, 'utf8') !== 'hello'); attempt++) await pause(50)
    assert.equal(readFileSync(output, 'utf8'), 'hello')
  } finally { sample.close(); rmSync(dir, { recursive: true, force: true }) }
})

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

await test('08.16 authorized text reaches the bound entry', { skip: !existsSync(xdotool) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-cua-input-'))
  const output = join(dir, 'entry.txt')
  const sample = await fixture(output)
  try {
    const cua = new CuaWindow({ display: sample.display, xdotool, libraryPath })
    cua.bind('Amp CUA Fixture')
    cua.focusBoundWindow()
    cua.typeText('hello', true)
    await pause(200)
    assert.equal(readFileSync(output, 'utf8'), 'hello')
  } finally { sample.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.15 pre-input screenshot is readable from its Run', { skip: !existsSync(xdotool) }, async () => {
  const sample = await fixture()
  const dir = mkdtempSync(join(tmpdir(), 'amp-cua-'))
  const db = openDatabase(dir)
  try {
    const { taskId } = createTask(db, dir, 'cua-observe', 'observe window')
    const run = startRun(db, dir, taskId, 'fixture')
    const cua = new CuaWindow({ display: sample.display, xdotool, libraryPath })
    cua.bind('Amp CUA Fixture')
    const observation = observeCuaWindow(db, run.runId, cua)
    assert.ok(observation.before.length > 100)
    assert.deepEqual(getCuaObservation(db, run.runId)?.before, observation.before)
  } finally { sample.close(); db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.19 one Run retains before and after screenshots', { skip: !existsSync(xdotool) }, async () => {
  const sample = await fixture()
  const dir = mkdtempSync(join(tmpdir(), 'amp-cua-result-'))
  const db = openDatabase(dir)
  try {
    const { taskId } = createTask(db, dir, 'cua-result', 'input window')
    const run = startRun(db, dir, taskId, 'fixture')
    const cua = new CuaWindow({ display: sample.display, xdotool, libraryPath })
    cua.bind('Amp CUA Fixture')
    const before = observeCuaWindow(db, run.runId, cua)
    cua.focusBoundWindow()
    cua.typeText('hello', true)
    const after = captureCuaResult(db, run.runId, cua)
    assert.ok(after.afterId)
    assert.equal(after.beforeId, before.beforeId)
    assert.notEqual(after.afterId, before.beforeId)
  } finally { sample.close(); db.close(); rmSync(dir, { recursive: true, force: true }) }
})
