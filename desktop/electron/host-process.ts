import { spawn, type ChildProcess } from 'node:child_process'

export interface HostLaunch { executable: string; entry: string; dataDir: string }

export function launchHost(options: HostLaunch): ChildProcess {
  return spawn(options.executable, [options.entry, '--data-dir', options.dataDir, '--port', '0'], {
    cwd: options.dataDir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  })
}
