import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

function register(child: ChildProcess, root: string): Promise<string> {
  const id = randomUUID()
  return new Promise((resolve,reject) => {
    const done = (error?: Error | null) => {
      clearTimeout(timer)
      child.off('message',receive)
      child.off('exit',closed)
      if (error) reject(error)
      else resolve(id)
    }
    const closed = () => done(new Error('工作区登记失败，请检查 Host 连接'))
    const receive = (message: unknown) => {
      if (message && typeof message === 'object' && 'type' in message && message.type === 'workspace.registered'
        && 'id' in message && message.id === id) done()
    }
    const timer = setTimeout(closed,5000)
    child.once('exit',closed)
    child.on('message',receive)
    child.send({type:'workspace.register',id,root},error => { if (error) done(error) })
  })
}

export class Workspaces {
  private readonly ids = new Map<string,string>()
  private readonly file: string

  constructor(private readonly child: ChildProcess, dataDir: string) {
    this.file = path.join(dataDir,'last-workspace.json')
  }

  id(root: string): string {
    const id = this.ids.get(root)
    if (!id) throw new Error('请重新选择工作区以确认目录访问权限')
    return id
  }

  // Only call for paths returned by the native folder picker.
  async select(selected: string): Promise<string> {
    const root = await realpath(selected)
    if (!(await stat(root)).isDirectory()) throw new Error('请选择文件夹')
    const id = this.ids.get(root) ?? await register(this.child,root)
    await writeFile(this.file,JSON.stringify(root),{mode:0o600})
    this.ids.set(root,id)
    return root
  }

  async restore(): Promise<string | undefined> {
    try {
      const root: unknown = JSON.parse(await readFile(this.file,'utf8'))
      if (typeof root !== 'string' || !path.isAbsolute(root) || await realpath(root) !== root || !(await stat(root)).isDirectory()) return
      this.ids.set(root,await register(this.child,root))
      return root
    } catch {
      // First launch, missing drive or unreadable preferences. Require a fresh pick.
      return undefined
    }
  }
}
