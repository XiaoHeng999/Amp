import { app, BrowserWindow } from 'electron'
import path from 'node:path'

async function createWindow(): Promise<void> {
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
