import { spawn, type ChildProcess } from 'node:child_process'

export interface HostLaunch { executable: string; entry: string; dataDir: string; token?: string; workspaceRoot?: string; desktopWorkspaces?: boolean }

export function launchHost(options: HostLaunch): ChildProcess {
  const live = process.env.AMP_DESKTOP_LIVE === 'deepseek' && Boolean(process.env.DEEPSEEK_API_KEY?.trim())
  const modelArgs = live ? ['--model-provider', 'deepseek', '--model-id', 'deepseek-flash', '--credential-ref', 'DEEPSEEK_API_KEY', '--model-max-turns', '5'] : []
  const env = { ...process.env }
  if (!live) delete env.DEEPSEEK_API_KEY
  return spawn(options.executable, [options.entry, ...(options.desktopWorkspaces ? ["--desktop-workspaces"] : []), ...modelArgs, '--data-dir', options.dataDir, '--port', '0', ...(options.workspaceRoot ? ['--workspace-root', options.workspaceRoot] : [])], {
    cwd: options.dataDir,
    env: { ...env, ELECTRON_RUN_AS_NODE: '1', AMP_HOST_TOKEN: options.token },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  })
}

import type { HostHealth } from '../shared/host-status'

export function waitForHost(child: ChildProcess, timeoutMs = 15000): Promise<HostHealth> {
  return new Promise((resolve, reject) => {
    let buffer = ''
    let checking = false
    const cleanup = (): void => {
      clearTimeout(timer)
      child.removeListener('error', fail)
      child.removeListener('exit', onExit)
      child.stdout?.removeListener('data', onData)
    }
    const fail = (error: Error): void => { cleanup(); reject(error) }
    const onExit = (): void => { fail(new Error('Host exited before readiness')) }
    const verify = async (line: string): Promise<void> => {
      const record: unknown = JSON.parse(line)
      if (typeof record !== 'object' || record === null || !('url' in record) || typeof record.url !== 'string' || !('pid' in record) || record.pid !== child.pid) throw new Error('Invalid Host startup record')
      const url = new URL(record.url)
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid Host loopback URL')
      const response = await fetch(`${url.origin}/health`, { signal: AbortSignal.timeout(timeoutMs) })
      const body: unknown = await response.json()
      if (!response.ok || typeof body !== 'object' || body === null || !('service' in body) || body.service !== 'amp-host' || !('pid' in body) || body.pid !== child.pid || !('version' in body) || typeof body.version !== 'string' || !('piVersion' in body) || typeof body.piVersion !== 'string' || typeof body.pid !== 'number') throw new Error('Invalid Host health response')
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Host exited during health check')
      cleanup()
      resolve({ service: 'amp-host', pid: body.pid, version: body.version, piVersion: body.piVersion, url: url.origin })
    }
    const onData = (chunk: Buffer): void => {
      if (checking) return
      buffer += chunk.toString('utf8')
      if (buffer.length > 65536) { fail(new Error('Host startup record too large')); return }
      const end = buffer.indexOf('\n')
      if (end < 0) return
      checking = true
      verify(buffer.slice(0, end)).catch((error: unknown) => { fail(error instanceof Error ? error : new Error(String(error))) })
    }
    const timer = setTimeout(() => { fail(new Error('Host readiness timeout')) }, timeoutMs)
    child.once('error', fail)
    child.once('exit', onExit)
    child.stdout?.on('data', onData)
    if (child.exitCode !== null || child.signalCode !== null) onExit()
  })
}

const stopping = new WeakMap<ChildProcess, Promise<void>>()

export function stopHost(child: ChildProcess, graceMs = 3000): Promise<void> {
  const existing = stopping.get(child)
  if (existing) return existing
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return Promise.resolve()
  const result = new Promise<void>((resolve, reject) => {
    let deadline: ReturnType<typeof setTimeout> | undefined
    const finish = (): void => { clearTimeout(timer); clearTimeout(deadline); resolve() }
    child.once('exit', finish)
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      deadline = setTimeout(() => { child.removeListener('exit', finish); reject(new Error('Host did not exit after forced termination')) }, 3000)
    }, graceMs)
    if (child.connected) {
      child.send('shutdown', (error) => { if (error && child.exitCode === null && child.signalCode === null) child.kill() })
    } else child.kill()
  })
  stopping.set(child, result)
  return result
}
