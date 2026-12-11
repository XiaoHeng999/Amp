import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { launchHost } from './host-process'
import type { ChildProcess } from 'node:child_process'

let host: ChildProcess | undefined

async function createWindow(): Promise<void> {
  host = launchHost({ executable: process.execPath, entry: path.resolve(__dirname, '../../../host/dist/src/main.js'), dataDir: app.getPath('userData') })
  host.on('error', (error: Error) => { console.error('Host 启动失败', error) })
  host.stdout?.on('data', (chunk: Buffer) => { console.log(chunk.toString()) })
  host.stderr?.on('data', (chunk: Buffer) => { console.error(chunk.toString()) })
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  if (app.isPackaged) {
    await window.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'))
  } else {
    await window.loadURL('http://127.0.0.1:5173')
  }
}

app.whenReady().then(createWindow).catch((error: unknown) => {
  console.error('Amp 窗口启动失败', error)
  app.exit(1)
})
app.on('window-all-closed', () => app.quit())

app.on('will-quit', () => { host?.kill() })
