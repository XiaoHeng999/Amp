import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { hostEntry } from './host-paths'
import { launchHost, waitForHost, stopHost } from './host-process'
import type { ChildProcess } from 'node:child_process'

import type { HostStatus } from '../shared/host-status'

let status: HostStatus = { state: 'starting' }
ipcMain.handle('amp:host-status', () => status)

let host: ChildProcess | undefined

async function createWindow(): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  host = launchHost({ executable: process.execPath, entry: hostEntry({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, mainDir: __dirname }), dataDir: app.getPath('userData') })
  host.on('error', (error: Error) => { console.error('Host 启动失败', error) })
  host.stdout?.on('data', (chunk: Buffer) => { console.log(chunk.toString()) })
  host.stderr?.on('data', (chunk: Buffer) => { console.error(chunk.toString()) })
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const publish = (value: HostStatus): void => {
    status = value
    if (!window.isDestroyed()) window.webContents.send('amp:host-status', value)
  }
  host.once('exit', () => {
    if (!quitting && status.state === 'ready') publish({ state: 'failed', message: 'Host 已退出，请重启应用' })
  })
  waitForHost(host).then(health => { publish({ state: 'ready', health }) }).catch((error: unknown) => {
    publish({ state: 'failed', message: String(error) })
    host?.kill()
  })

  if (app.isPackaged) {
    await window.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'))
  } else {
    await window.loadURL('http://127.0.0.1:5173')
  }
}

app.whenReady().then(createWindow).catch((error: unknown) => {
  console.error('Amp 窗口启动失败', error)
  process.exitCode = 1
  app.quit()
})
app.on('window-all-closed', () => app.quit())

let quitting = false
let canQuit = false
app.on('before-quit', (event) => {
  if (!host || canQuit) return
  event.preventDefault()
  if (quitting) return
  quitting = true
  stopHost(host).then(() => { canQuit = true; app.quit() }).catch((error: unknown) => {
    console.error('Host 退出失败', error)
    app.exit(1)
  })
})
