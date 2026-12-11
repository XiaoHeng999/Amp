import { spawnSync } from 'node:child_process'

export interface WindowBinding { id: string; title: string }
export interface CuaConfig { display: string; xdotool: string; libraryPath?: string }

export class CuaWindow {
  private binding: WindowBinding | null = null
  constructor(private readonly config: CuaConfig) {}

  private command(args: string[]): string {
    const result = spawnSync(this.config.xdotool, args, { encoding: 'utf8', timeout: 5000, env: { ...process.env, DISPLAY: this.config.display, ...(this.config.libraryPath ? { LD_LIBRARY_PATH: this.config.libraryPath } : {}) } })
    if (result.error || result.status !== 0) throw new Error(`CUA_COMMAND_FAILED:${result.error?.message ?? result.stderr ?? result.status}`)
    return result.stdout.trim()
  }

  bind(title: string): WindowBinding {
    if (!title.trim()) throw new Error('INVALID_WINDOW_TITLE')
    const ids = this.command(['search', '--name', title]).split(/\s+/)
    const id = ids.find(candidate => this.command(['getwindowname', candidate]) === title)
    if (!id) throw new Error('WINDOW_NOT_FOUND')
    this.binding = { id, title }
    return this.binding
  }
}
