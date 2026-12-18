import { windowsAction } from './windows.js'
import { spawnSync } from 'node:child_process'

export interface WindowBinding { id: string; title: string }
export interface CuaConfig { display: string; xdotool: string; libraryPath?: string }

export class CuaWindow {
  private binding: WindowBinding | null = null
  private paused = false
  constructor(private readonly config: CuaConfig = { display: process.env.DISPLAY ?? '', xdotool: 'xdotool' }) {}

  private command(args: string[]): string {
    const result = spawnSync(this.config.xdotool, args, { encoding: 'utf8', timeout: 5000, env: { ...process.env, DISPLAY: this.config.display, ...(this.config.libraryPath ? { LD_LIBRARY_PATH: this.config.libraryPath } : {}) } })
    if (result.error || result.status !== 0) throw new Error(`CUA_COMMAND_FAILED:${result.error?.message ?? result.stderr ?? result.status}`)
    return result.stdout.trim()
  }

  bind(title: string): WindowBinding {
    this.binding = null
    this.paused = false
    if (!title.trim() || title.length >= 1023 || title.includes('\0')) throw new Error('INVALID_WINDOW_TITLE')
    if (process.platform === 'win32') {
      const id = windowsAction('bind', { title, id: '' })
      this.binding = { id, title }
      return this.getBinding()
    }
    const ids = this.command(['search', '--name', title]).split(/\s+/)
    const id = ids.find(candidate => this.command(['getwindowname', candidate]) === title)
    if (!id) throw new Error('WINDOW_NOT_FOUND')
    this.binding = { id, title }
    return { ...this.binding }
  }

  getBinding(): WindowBinding {
    if (!this.binding) throw new Error('WINDOW_NOT_BOUND')
    return { ...this.binding }
  }

  focusBoundWindow(): void {
    const binding = this.getBinding()
    if (process.platform === 'win32') {
      this.paused = true
      windowsAction('focus', binding)
      this.paused = false
      return
    }
    this.command(['windowfocus', '--sync', binding.id])
    this.paused = false
  }

  isPaused(): boolean { return this.paused }

  typeText(value: string, authorized: boolean): void {
    if (!authorized) throw new Error('CUA_INPUT_NOT_AUTHORIZED')
    if (this.paused) throw new Error('CUA_WINDOW_LOST_FOCUS')
    if (!value || value.includes('\0')) throw new Error('INVALID_CUA_INPUT')
    const binding = this.getBinding()
    if (process.platform === 'win32') {
      try { windowsAction('type', binding, value) }
      catch (error) { this.paused = true; throw error }
      return
    }
    if (this.command(['getwindowname', binding.id]) !== binding.title || this.command(['getwindowfocus']) !== binding.id) { this.paused = true; throw new Error('CUA_WINDOW_LOST_FOCUS') }
    this.command(['type', '--clearmodifiers', '--delay', '20', value])
  }

  runSequence(actions: string[], authorized: boolean, canceled: () => boolean): string[] {
    const executed: string[] = []
    for (const action of actions) {
      if (canceled()) break
      this.typeText(action, authorized)
      executed.push(action)
    }
    return executed
  }

  capture(): Buffer {
    if (!this.binding) throw new Error('WINDOW_NOT_BOUND')
    if (process.platform === 'win32') {
      if (this.paused) throw new Error('CUA_WINDOW_LOST_FOCUS')
      try { return Buffer.from(windowsAction('capture', this.binding), 'base64') }
      catch (error) { this.paused = true; throw error }
    }
    const result = spawnSync('import', ['-window', this.binding.id, 'png:-'], { timeout: 5000, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, DISPLAY: this.config.display } })
    if (result.error || result.status !== 0 || !result.stdout) throw new Error(`CUA_CAPTURE_FAILED:${result.error?.message ?? String(result.stderr)}`)
    return result.stdout
  }
}
