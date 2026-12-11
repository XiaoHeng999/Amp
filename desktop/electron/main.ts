import { app, BrowserWindow } from 'electron'
import path from 'node:path'

function createWindow(): void {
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
    void window.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'))
  } else {
    void window.loadURL('http://127.0.0.1:5173')
  }
}

app.whenReady().then(createWindow)
app.on('window-all-closed', () => app.quit())
